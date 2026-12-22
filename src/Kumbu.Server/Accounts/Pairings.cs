// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Kumbu.Server.Accounts;

/// <summary>A code to show, as <c>XXXX-XXXX</c>, and when it stops working.</summary>
public sealed record PairingCode(string Code, DateTime ExpiresAt);

/// <summary>The key a code was exchanged for (shown to the device once), its vault and its name.</summary>
public sealed record RedeemedKey(string Key, string Vault, string KeyName);

/// <summary>
/// Pairing codes (sync spec §4): the web app shows a short code, Obsidian exchanges it once for a device key with
/// write on one vault, and no person ever sees the key. Making a key needs the user key and the time the session read
/// the password (<see cref="ApiKeys.CreateAsync"/>), so a code's record holds a copy of the session's user key. It
/// lives in this process's memory only: 40 bits guard it well enough for ten minutes online, rate-limited, but not
/// against an offline guess, so it is never written to MongoDB or a log, and the copy is zeroed when the record goes
/// (redeemed, expired, replaced, dropped with the user's other codes by <see cref="DropAll"/>, found with its session
/// gone at a redeem, or the process ends).
/// </summary>
public sealed class Pairings : IDisposable
{
    private readonly ApiKeys keys;
    private readonly Sessions sessions;
    private readonly TimeProvider time;
    private readonly ILogger<Pairings> log;
    private readonly ITimer _sweeper;
    private readonly Lock _creating = new();

    public Pairings(ApiKeys keys, Sessions sessions, TimeProvider time, ILogger<Pairings> log)
    {
        this.keys = keys;
        this.sessions = sessions;
        this.time = time;
        this.log = log;
        // An expired record goes within a minute, with its copy of the user key, whether or not anyone pairs again.
        _sweeper = time.CreateTimer(_ => Sweep(), null, SweepInterval, SweepInterval);
    }

    /// <summary>The person signed out somewhere, or was signed out: what else holds a copy of her key drops it as well
    /// (<see cref="Ai.Documents.DocumentJobRunner"/>). By the person, not by the session, so no way out is forgotten.</summary>
    public event Action<string>? SignedOut;

    private static readonly TimeSpan SweepInterval = TimeSpan.FromMinutes(1);

    /// <summary>The longest a key name may be (<see cref="WriterNames"/>), with room for a number " 20".</summary>
    private const int MaxName = 64 - 3;

    private const string Infix = " – Obsidian ";

    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);

    /// <summary>Crockford's Base32: no I, L, O or U, so a code read aloud or off a phone isn't misread.</summary>
    internal const string Alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    private const int Length = 8;
    private const int MaxDevice = 32;
    private const int MaxNumber = 20;

    private readonly ConcurrentDictionary<string, Record> _records = new(StringComparer.Ordinal);

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>For tests: how many records are held.</summary>
    internal int Count => _records.Count;

    /// <summary>For tests: whether the code is open now (made, not used, not expired).</summary>
    internal bool IsOpen(string code) => _records.TryGetValue(Normalise(code), out var r) && Now < r.ExpiresAt;

    /// <summary>
    /// A new code for the user's vault, made by the session <paramref name="session"/> (<see cref="Sessions.SubjectOf"/>),
    /// replacing the open one of the same user and vault. <paramref name="userKey"/> is taken over (a copy the caller
    /// doesn't use again) and zeroed when the record goes. The expiry is checked now, as <see cref="ApiKeys.CreateAsync"/>
    /// would check it, so a wrong one fails in the web app, not on the device.
    /// </summary>
    public PairingCode Create(User user, byte[] userKey, DateTime credentialReadAt, string session, string vaultId, string vaultName, int? expiresInDays)
    {
        if (expiresInDays is { } days && !ApiKeys.ExpiryDays.Contains(days))
        {
            CryptographicOperations.ZeroMemory(userKey);
            throw new ArgumentException($"A key expires after {string.Join(", ", ApiKeys.ExpiryDays.Order())} days, or never.", nameof(expiresInDays));
        }

        Sweep();
        var record = new Record(user, userKey, credentialReadAt, session, vaultId, vaultName, expiresInDays, Now + Lifetime);
        string raw;
        // Replacing and adding in one step: of two codes made at once for a vault, one stays open.
        lock (_creating)
        {
            foreach (var (code, open) in _records)
            {
                if (open.User.Id == user.Id && open.VaultId == vaultId && _records.TryRemove(code, out var replaced)) replaced.Drop();
            }

            do raw = NewCode();
            while (!_records.TryAdd(raw, record));
        }

        return new PairingCode(Format(raw), record.ExpiresAt);
    }

    /// <summary>
    /// Drops every open code of the user, each with its copy of the user key: on sign-out, a sign-in over a session,
    /// a session ended by wrong passwords, a password change, a recovery, a re-encryption of the account or of a vault,
    /// ending the other sessions, a deactivation or a deletion. Such a code could no longer be redeemed anyway (or
    /// wasn't meant to be), but its copy of the user key would stay in memory until it expired. Also when the user
    /// renamed a vault of hers: a code holds the vault's name, and would hand a device one that no longer finds it.
    /// </summary>
    /// <param name="signedOut">False where nobody signed out: a sign-in over an old session of the same person, a vault renamed or re-encrypted.</param>
    public void DropAll(string userId, bool signedOut = true)
    {
        if (signedOut) SignedOut?.Invoke(userId);
        foreach (var (code, open) in _records)
        {
            if (open.User.Id == userId && _records.TryRemove(code, out var dropped)) dropped.Drop();
        }
    }

    /// <summary>
    /// The key for a code, made once: null for a code that is unknown, used, expired, made before the user's
    /// credentials or user key changed, or whose session is no longer alive (<see cref="Sessions.AliveAsync"/>). A bad
    /// device name throws <see cref="ArgumentException"/> before the code is taken, so a corrected retry still works. A
    /// name taken up to " 20" throws <see cref="ApiKeyNameTakenException"/>.
    /// <paramref name="check"/> is given the code's vault before the code is taken, and refuses by throwing: the code
    /// then stays open for a retry that passes it.
    /// </summary>
    public async Task<RedeemedKey?> RedeemAsync(string code, string device, CancellationToken ct, Func<string, CancellationToken, Task>? check = null)
    {
        var clean = Device(device);
        Sweep();
        var normal = Normalise(code);
        if (!_records.TryGetValue(normal, out var peeked)) return null;
        // Name() makes every vault name and device name of 1 to 32 characters fit, so this refuses nothing in practice;
        // if it ever does, the code stays for a corrected retry, as for a bad device name.
        var baseName = Name(peeked.VaultName, clean);
        WriterNames.Check(peeked.User, baseName, "A device key");
        if (Now >= peeked.ExpiresAt) return null;
        // Only while the session that made it lives: one that ended or timed out takes its code with it, before the
        // check, which would keep the code for a retry.
        if (await sessions.AliveAsync(peeked.Session, ct) != peeked.User.Id)
        {
            if (_records.TryRemove(new KeyValuePair<string, Record>(normal, peeked))) peeked.Drop();
            return null;
        }

        if (check is not null) await check(peeked.VaultId, ct);
        // Taken out before use: of two redeems at once, only one gets the record.
        if (!_records.TryRemove(normal, out var record)) return null;
        var keep = false;
        try
        {
            if (Now >= record.ExpiresAt) return null;
            for (var n = 1; n <= MaxNumber; n++)
            {
                var name = n == 1 ? baseName : $"{baseName} {n.ToString(CultureInfo.InvariantCulture)}";
                try
                {
                    // Maintain: a device is the person themself in Obsidian, so it may change the vault's structure too.
                    var (key, info) = await keys.CreateAsync(
                        record.User, record.UserKey, record.CredentialReadAt, name, new Dictionary<string, KeyRight> { [record.VaultId] = KeyRight.Maintain }, ct,
                        record.ExpiresInDays, ApiKeyKind.Device, writerName: clean);
                    log.LogInformation("User {UserId} paired a device as API key {KeyId}", record.User.Id, info.Id);
                    return new RedeemedKey(key, record.VaultName, info.Name);
                }
                catch (ApiKeyNameTakenException) when (n < MaxNumber)
                {
                }
            }

            throw new ApiKeyNameTakenException(baseName);
        }
        catch (CredentialsChangedException)
        {
            // A password change, recovery or user key rotation since the code was made: it may not outlive them.
            return null;
        }
        catch (ArgumentException)
        {
            // The vault no longer opens with the copy of the user key: it was deleted, or the user key rotated.
            return null;
        }
        catch (Exception e) when (e is Vaults.VaultBusyException or MongoDB.Driver.MongoException && Now < record.ExpiresAt)
        {
            // Being re-encrypted, or MongoDB failing just now: the device retries, and its code must still be there.
            keep = _records.TryAdd(normal, record);
            throw;
        }
        finally
        {
            if (!keep) record.Drop();
        }
    }

    /// <summary>Upper case, without spaces and dashes, with I and L read as 1 and O as 0.</summary>
    public static string Normalise(string code)
    {
        var text = new StringBuilder(code.Length);
        foreach (var c in code.ToUpperInvariant())
        {
            switch (c)
            {
                case ' ' or '-':
                    break;
                case 'I' or 'L':
                    text.Append('1');
                    break;
                case 'O':
                    text.Append('0');
                    break;
                default:
                    text.Append(c);
                    break;
            }
        }

        return text.ToString();
    }

    /// <summary>"&lt;vault&gt; – Obsidian &lt;device&gt;", the vault's name shortened with "…" so that the whole stays within
    /// <see cref="MaxName"/>: every device name of 1 to 32 characters fits, however long the vault's name is. What a key
    /// name can't hold and a vault name can is changed: brackets for parentheses (" (" would end the writer's name in
    /// the history), invisible formatting and control characters left out.</summary>
    private static string Name(string vault, string device)
    {
        vault = new string([.. vault.Replace('(', '[').Replace(')', ']').Where(c => !char.IsControl(c) && char.GetUnicodeCategory(c) != UnicodeCategory.Format)]);
        var room = MaxName - Infix.Length - device.Length;
        if (vault.Length > room)
        {
            var cut = room - 1;
            if (char.IsHighSurrogate(vault[cut - 1])) cut--;
            vault = vault[..cut] + "…";
        }

        return vault + Infix + device;
    }

    public static string Format(string raw) => raw.Length == Length ? $"{raw[..4]}-{raw[4..]}" : raw;

    /// <summary>1 to 32 characters after trimming, nothing invisible, no parentheses (" (" would end the writer's name in the history).</summary>
    private static string Device(string device)
    {
        var clean = device.Normalize(NormalizationForm.FormC).Trim();
        if (clean.Length is 0 or > MaxDevice) throw new ArgumentException($"A device name has 1 to {MaxDevice} characters.", nameof(device));
        if (clean.Any(c => char.IsControl(c) || char.GetUnicodeCategory(c) == UnicodeCategory.Format))
        {
            throw new ArgumentException("A device name can't contain control or invisible formatting characters.", nameof(device));
        }

        // No parentheses at all, as the plugin asks: a leading "(" would put " (" into the key's name, which would then
        // be refused only for a code that exists.
        if (clean.Contains('(') || clean.Contains(')')) throw new ArgumentException("A device name can't contain parentheses.", nameof(device));
        return clean;
    }

    /// <summary>40 random bits, 5 per character.</summary>
    private static string NewCode()
    {
        var bytes = RandomNumberGenerator.GetBytes(5);
        ulong bits = 0;
        foreach (var b in bytes) bits = (bits << 8) | b;
        var chars = new char[Length];
        for (var i = Length - 1; i >= 0; i--, bits >>= 5) chars[i] = Alphabet[(int)(bits & 31)];
        return new string(chars);
    }

    private void Sweep()
    {
        var now = Now;
        foreach (var (code, record) in _records)
        {
            if (now >= record.ExpiresAt && _records.TryRemove(code, out var expired)) expired.Drop();
        }
    }

    public void Dispose()
    {
        _sweeper.Dispose();
        foreach (var code in _records.Keys)
        {
            if (_records.TryRemove(code, out var record)) record.Drop();
        }
    }

    private sealed class Record(User user, byte[] userKey, DateTime credentialReadAt, string session, string vaultId, string vaultName, int? expiresInDays, DateTime expiresAt)
    {
        public User User { get; } = user;

        public byte[] UserKey { get; } = userKey;

        public DateTime CredentialReadAt { get; } = credentialReadAt;

        /// <summary>The session that made the code (<see cref="Sessions.SubjectOf"/>): it must still be alive at redeem.</summary>
        public string Session { get; } = session;

        public string VaultId { get; } = vaultId;

        public string VaultName { get; } = vaultName;

        public int? ExpiresInDays { get; } = expiresInDays;

        public DateTime ExpiresAt { get; } = expiresAt;

        public void Drop() => CryptographicOperations.ZeroMemory(UserKey);
    }
}
