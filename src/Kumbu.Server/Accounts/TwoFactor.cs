// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>
/// RFC 6238 codes as every common authenticator app makes them by default: HMAC-SHA-1, 6 digits, 30-second steps
/// (ADR 0135). The secret is 20 random bytes (RFC 4226's recommended length), written in Base32 for the apps.
/// </summary>
public static class Totp
{
    public const int Digits = 6;
    public const int PeriodSeconds = 30;
    public const int SecretBytes = 20;

    /// <summary>The steps either side of now that are still accepted: a phone's clock a little off, a code typed late.</summary>
    public const int Drift = 1;

    private const string Base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public static long Step(DateTimeOffset at) => at.ToUnixTimeSeconds() / PeriodSeconds;

    /// <summary>The code of <paramref name="step"/> (RFC 4226 §5.3, dynamic truncation).</summary>
    public static string Code(byte[] secret, long step)
    {
        Span<byte> counter = stackalloc byte[8];
        BinaryPrimitives.WriteInt64BigEndian(counter, step);
        var hash = HMACSHA1.HashData(secret, counter);
        var offset = hash[^1] & 0x0f;
        var value = BinaryPrimitives.ReadInt32BigEndian(hash.AsSpan(offset, 4)) & 0x7fffffff;
        return (value % 1_000_000).ToString("D6", System.Globalization.CultureInfo.InvariantCulture);
    }

    /// <summary>The step whose code is <paramref name="code"/>, within <see cref="Drift"/> of now; null for none. Every
    /// candidate is compared, in constant time, so the answer's timing doesn't tell which step matched.</summary>
    public static long? Match(byte[] secret, string code, DateTimeOffset now)
    {
        if (code.Length != Digits || !code.All(char.IsAsciiDigit)) return null;
        var given = Encoding.ASCII.GetBytes(code);
        var current = Step(now);
        long? matched = null;
        for (var step = current - Drift; step <= current + Drift; step++)
        {
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Code(secret, step)), given)) matched ??= step;
        }

        return matched;
    }

    public static string ToBase32(ReadOnlySpan<byte> bytes)
    {
        var text = new StringBuilder((bytes.Length * 8 + 4) / 5);
        int buffer = 0, bits = 0;
        foreach (var b in bytes)
        {
            buffer = (buffer << 8) | b;
            bits += 8;
            while (bits >= 5)
            {
                text.Append(Base32Alphabet[(buffer >> (bits - 5)) & 31]);
                bits -= 5;
            }
        }

        if (bits > 0) text.Append(Base32Alphabet[(buffer << (5 - bits)) & 31]);
        return text.ToString();
    }

    /// <summary>The bytes of a Base32 text, any case, spaces and padding ignored; null if it isn't Base32.</summary>
    public static byte[]? FromBase32(string text)
    {
        var bytes = new List<byte>(text.Length * 5 / 8);
        int buffer = 0, bits = 0;
        foreach (var c in text.ToUpperInvariant())
        {
            if (c is ' ' or '=') continue;
            var value = Base32Alphabet.IndexOf(c, StringComparison.Ordinal);
            if (value < 0) return null;
            buffer = ((buffer << 5) | value) & 0xfff;
            bits += 5;
            if (bits >= 8)
            {
                bytes.Add((byte)(buffer >> (bits - 8)));
                bits -= 8;
            }
        }

        return [.. bytes];
    }

    /// <summary>The <c>otpauth://</c> URI an app reads from the QR code: the issuer both as the label's prefix and as a
    /// parameter, as Google's key URI format asks, and the defaults spelled out for apps that need them.</summary>
    public static string Uri(string issuer, string account, string secretBase32)
    {
        var label = $"{System.Uri.EscapeDataString(issuer)}:{System.Uri.EscapeDataString(account)}";
        return $"otpauth://totp/{label}?secret={secretBase32}&issuer={System.Uri.EscapeDataString(issuer)}&algorithm=SHA1&digits={Digits}&period={PeriodSeconds}";
    }
}

/// <summary>A user's second factor (collection <c>users</c>, field <c>twoFactor</c>).</summary>
[BsonIgnoreExtraElements]
public sealed class TwoFactorDocument
{
    /// <summary>The TOTP secret, sealed under a key derived from the user key (<see cref="TwoFactor"/>, ADR 0135).</summary>
    [BsonElement("secret")]
    public byte[] Secret { get; set; } = [];

    /// <summary>SHA-256 of each recovery code not yet used.</summary>
    [BsonElement("recoveryCodes")]
    public List<byte[]> RecoveryCodes { get; set; } = [];

    /// <summary>The step of the last accepted code: only a later one is accepted, so a code works once.</summary>
    [BsonElement("lastStep")]
    public long LastStep { get; set; }

    [BsonElement("enabledAt")]
    public DateTime EnabledAt { get; set; }

    /// <summary>The latest wrong codes, at most <see cref="TwoFactor.MaxFailures"/>: the throttle, kept with the user so
    /// that it holds across processes and restarts.</summary>
    [BsonElement("failures"), BsonIgnoreIfNull]
    public List<DateTime>? Failures { get; set; }
}

/// <summary>Signing in or recovering needs the code of the second factor; nothing was started.</summary>
public sealed class TwoFactorRequiredException() : Exception("Enter the code from your authenticator app.");

/// <summary>The code of the second factor was wrong, used already, or not a code.</summary>
public sealed class TwoFactorWrongException() : Exception("The code is wrong.");

/// <summary>Too many wrong codes lately: every code is refused until <see cref="RetryAfter"/> has passed.</summary>
public sealed class TwoFactorThrottledException(TimeSpan retryAfter)
    : Exception($"Too many wrong codes; try again in {Math.Max(1, (int)Math.Ceiling(retryAfter.TotalMinutes))} minutes.")
{
    public TimeSpan RetryAfter { get; } = retryAfter;
}

/// <summary>A second factor is on already; a new one needs the old one turned off first.</summary>
public sealed class TwoFactorExistsException() : Exception("Two-factor sign-in is on already; turn it off first.");

/// <summary>What a sensitive action is confirmed with (ADR 0136): the password, or with a second factor on, a current
/// code instead. The code wins when both are given.</summary>
public sealed record StepUp(string? Password, string? Code = null)
{
    /// <summary>A password alone, as every such check took before codes.</summary>
    public static implicit operator StepUp(string password) => new(password);

    public bool UsesCode => !string.IsNullOrWhiteSpace(Code);

    public bool IsEmpty => string.IsNullOrEmpty(Password) && !UsesCode;

    /// <summary>The sentence of a refusal, naming what was wrong.</summary>
    public string Wrong(string password = "The password is wrong.") => UsesCode ? "The code is wrong." : password;
}

/// <summary>
/// The second factor of an account (two-factor design, ADR 0135): a TOTP secret sealed under the user key, so the
/// server opens it only once the password, the recovery key or a session has given that key; recovery codes as
/// SHA-256 hashes; the last accepted step against replay; the latest wrong codes as the throttle.
/// </summary>
public sealed class TwoFactor(IMongoDatabase db, TimeProvider time)
{
    public const int RecoveryCodeCount = 10;

    /// <summary>Wrong codes within <see cref="FailureWindow"/> after which every code is refused.</summary>
    public const int MaxFailures = 5;

    public static readonly TimeSpan FailureWindow = TimeSpan.FromMinutes(15);

    public const string Issuer = "Kumbu²";

    private const string Label = "kumbu/v1/two-factor-secret";

    /// <summary>No 0, O, 1 or I, which read alike: 32 letters, 5 bits each, 50 bits a code.</summary>
    private const string RecoveryAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

    private const int RecoveryCodeLength = 10;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>A new secret, in Base32, for the browser to show and send back with the first code.</summary>
    public static string NewSecret() => Totp.ToBase32(RandomNumberGenerator.GetBytes(Totp.SecretBytes));

    /// <summary>
    /// Turns the second factor on with <paramref name="secretBase32"/> once <paramref name="code"/> is its current code,
    /// and returns the recovery codes, shown once. <see cref="ArgumentException"/> for a secret that isn't 20 bytes of
    /// Base32, <see cref="TwoFactorWrongException"/> for a wrong code, <see cref="TwoFactorExistsException"/> if one is
    /// on already, <see cref="CredentialsChangedException"/> if <paramref name="userKey"/> is no longer the user's.
    /// </summary>
    public async Task<IReadOnlyList<string>> EnableAsync(string userId, byte[] userKey, string secretBase32, string code, CancellationToken ct)
    {
        if (Totp.FromBase32(secretBase32 ?? "") is not { Length: Totp.SecretBytes } secret) throw new ArgumentException("The secret isn't one this server made.", nameof(secretBase32));
        if (Totp.Match(secret, Normalise(code), time.GetUtcNow()) is not { } step) throw new TwoFactorWrongException();

        var (codes, hashes) = NewRecoveryCodes();
        var f = Builders<UserDocument>.Filter;
        var doc = new TwoFactorDocument { Secret = Seal(userId, userKey, secret), RecoveryCodes = hashes, LastStep = step, EnabledAt = Now };
        var written = await Users.UpdateOneAsync(
            f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, UserCatalog.KeyId(userKey, userId)) & f.Eq(u => u.TwoFactor, null),
            Builders<UserDocument>.Update.Set(u => u.TwoFactor, doc).Unset(u => u.TwoFactorRemovedAt),
            cancellationToken: ct);
        if (written.MatchedCount == 1) return codes;
        if (await Users.Find(u => u.Id == userId && u.TwoFactor != null).AnyAsync(ct)) throw new TwoFactorExistsException();
        throw new CredentialsChangedException();
    }

    /// <summary>Whether it is on, how many recovery codes are left and since when; null if the user doesn't exist.</summary>
    public async Task<(bool Enabled, int RecoveryCodesLeft, DateTime? EnabledAt)?> StatusAsync(string userId, CancellationToken ct)
    {
        var user = await Users.Find(u => u.Id == userId).Project(u => new { u.TwoFactor }).FirstOrDefaultAsync(ct);
        if (user is null) return null;
        return user.TwoFactor is { } on ? (true, on.RecoveryCodes.Count, on.EnabledAt) : (false, 0, null);
    }

    /// <summary>
    /// Whether <paramref name="code"/> is a current code of the user's second factor not used before, or, with
    /// <paramref name="recoveryCode"/>, one of the recovery codes (used up by it). A wrong one counts towards the throttle;
    /// <see cref="TwoFactorThrottledException"/> while it holds, before anything is checked. False if no second factor is on.
    /// </summary>
    public async Task<bool> CheckAsync(string userId, byte[] userKey, string code, bool recoveryCode, CancellationToken ct)
    {
        var now = Now;
        var f = Builders<UserDocument>.Filter;
        var u = Builders<UserDocument>.Update;

        // Every check is counted as a failure before the code is looked at, in one conditional write that only
        // matches while fewer than MaxFailures lie in the window; a right code then clears the count. Reading the
        // count first and writing the failure after the check would let requests in flight together pass it (S10-01).
        var recentFailures = new BsonDocument("$size", new BsonDocument("$filter", new BsonDocument
        {
            { "input", new BsonDocument("$ifNull", new BsonArray { "$twoFactor.failures", new BsonArray() }) },
            { "cond", new BsonDocument("$gt", new BsonArray { "$$this", now - FailureWindow }) },
        }));
        var reserved = await Users.UpdateOneAsync(
            f.Eq(d => d.Id, userId) & f.Ne(d => d.TwoFactor, null) & new BsonDocument("$expr", new BsonDocument("$lt", new BsonArray { recentFailures, MaxFailures })),
            u.PushEach(d => d.TwoFactor!.Failures, [now], slice: -MaxFailures),
            cancellationToken: ct);
        if (reserved.MatchedCount == 0)
        {
            var held = await Users.Find(d => d.Id == userId).Project(d => d.TwoFactor).FirstOrDefaultAsync(ct);
            if (held is null) return false;
            var inWindow = (held.Failures ?? []).Where(t => now - t < FailureWindow).Order().ToList();
            throw new TwoFactorThrottledException(inWindow.Count >= MaxFailures ? inWindow[^MaxFailures] + FailureWindow - now : TimeSpan.FromSeconds(1));
        }

        var state = await Users.Find(d => d.Id == userId).Project(d => d.TwoFactor).FirstOrDefaultAsync(ct);
        if (state is null) return false;

        var given = Normalise(code);
        if (given.Length == Totp.Digits && Open(userId, userKey, state.Secret) is { } secret && Totp.Match(secret, given, time.GetUtcNow()) is { } step)
        {
            // Conditional on the step kept: of two requests with one code, only the first passes.
            return (await Users.UpdateOneAsync(
                f.Eq(d => d.Id, userId) & f.Lt(d => d.TwoFactor!.LastStep, step),
                u.Set(d => d.TwoFactor!.LastStep, step).Unset(d => d.TwoFactor!.Failures),
                cancellationToken: ct)).ModifiedCount == 1;
        }

        if (recoveryCode && given.Length == RecoveryCodeLength)
        {
            var hash = SHA256.HashData(Encoding.ASCII.GetBytes(given));
            return (await Users.UpdateOneAsync(
                f.Eq(d => d.Id, userId) & f.AnyEq(d => d.TwoFactor!.RecoveryCodes, hash),
                u.Pull(d => d.TwoFactor!.RecoveryCodes, hash).Unset(d => d.TwoFactor!.Failures),
                cancellationToken: ct)).ModifiedCount == 1;
        }

        return false;
    }

    /// <summary>Ten new recovery codes in place of the old ones; null if no second factor is on.</summary>
    public async Task<IReadOnlyList<string>?> NewRecoveryCodesAsync(string userId, CancellationToken ct)
    {
        var (codes, hashes) = NewRecoveryCodes();
        var written = await Users.UpdateOneAsync(
            u => u.Id == userId && u.TwoFactor != null,
            Builders<UserDocument>.Update.Set(u => u.TwoFactor!.RecoveryCodes, hashes),
            cancellationToken: ct);
        return written.MatchedCount == 1 ? codes : null;
    }

    /// <summary>Turns it off; false if it wasn't on. <paramref name="byAdmin"/>: an admin removed it, which the user is told at
    /// their next sign-in (<see cref="TakeRemovalNoticeAsync"/>); never the primary admin's, as nobody but she acts on her
    /// (L10-03).</summary>
    public async Task<bool> DisableAsync(string userId, bool byAdmin, CancellationToken ct)
    {
        var filter = Builders<UserDocument>.Filter.Where(u => u.Id == userId && u.TwoFactor != null);
        var update = Builders<UserDocument>.Update.Unset(u => u.TwoFactor);
        if (byAdmin)
        {
            if (await Users.Find(u => u.Id == userId && u.Role == Roles.PrimaryAdmin).AnyAsync(ct))
            {
                throw new NotPermittedException("The primary admin's two-factor sign-in can't be removed.");
            }

            filter &= Builders<UserDocument>.Filter.Where(u => u.Role != Roles.PrimaryAdmin);
            update = update.Set(u => u.TwoFactorRemovedAt, Now);
        }

        return (await Users.UpdateOneAsync(filter, update, cancellationToken: ct)).ModifiedCount == 1;
    }

    /// <summary>When an admin removed the user's second factor, if one did since they last signed in; read once, then gone.</summary>
    public async Task<DateTime?> TakeRemovalNoticeAsync(string userId, CancellationToken ct)
    {
        var before = await Users.FindOneAndUpdateAsync(
            u => u.Id == userId && u.TwoFactorRemovedAt != null,
            Builders<UserDocument>.Update.Unset(u => u.TwoFactorRemovedAt),
            cancellationToken: ct);
        return before?.TwoFactorRemovedAt;
    }

    /// <summary>The secret, or null when it doesn't open (another user key, a damaged value).</summary>
    internal static byte[]? Open(string userId, byte[] userKey, byte[] sealedSecret)
    {
        try
        {
            return VaultCrypto.Open(SealKey(userId, userKey), sealedSecret, Context(userId));
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    internal static byte[] Seal(string userId, byte[] userKey, byte[] secret) => VaultCrypto.Seal(SealKey(userId, userKey), secret, Context(userId));

    private static byte[] SealKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, Label, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"two-factor-secret:{userId}";

    /// <summary>What was typed, without spaces and dashes, upper case: "123 456", "abcde-fghij".</summary>
    private static string Normalise(string? code) =>
        new([.. (code ?? "").Where(c => c is not (' ' or '-' or ' ')).Select(char.ToUpperInvariant)]);

    private static (IReadOnlyList<string> Codes, List<byte[]> Hashes) NewRecoveryCodes()
    {
        var codes = new List<string>(RecoveryCodeCount);
        var hashes = new List<byte[]>(RecoveryCodeCount);
        for (var i = 0; i < RecoveryCodeCount; i++)
        {
            var code = RandomNumberGenerator.GetString(RecoveryAlphabet, RecoveryCodeLength);
            hashes.Add(SHA256.HashData(Encoding.ASCII.GetBytes(code)));
            codes.Add($"{code[..5]}-{code[5..]}");
        }

        return (codes, hashes);
    }
}
