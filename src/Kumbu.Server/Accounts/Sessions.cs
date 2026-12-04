// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>
/// The discreet vaults' state of a web session (discreet vaults design, Decision 1): whether the PIN shows them now,
/// <c>RevealUntil</c>, the user's sealed list of discreet vault ids (<see cref="DiscreetVaults"/>), and the open
/// discreet note a late save may still reach. <c>RevealUntil</c>: when the last reveal ends; null for a reveal until
/// the session ends or the vaults are hidden, and when there was none. <c>Revealed</c> alone says whether the vaults
/// are shown now: a timed reveal that has run out keeps its <c>RevealUntil</c> (the late save reads it).
/// </summary>
/// <summary>A live session in the user's list: its slot's id, its device (<see cref="Sessions.DeviceOf"/>), its last use
/// (to the minute, <see cref="Sessions.ResolveAsync"/>) and whether it is the caller's own.</summary>
public sealed record SessionEntry(string Id, string? Device, DateTime LastActiveAt, bool Current);

public sealed record SessionDiscreet(bool Revealed, DateTime? RevealUntil, byte[]? SealedList, byte[]? LateSave)
{
    /// <summary>When the reveal shown now ends; null if the vaults aren't shown, or are until the session ends.</summary>
    public DateTime? ShownUntil => Revealed ? RevealUntil : null;
}

/// <summary>
/// Web sessions (accounts design, "Sessions"): a random secret in the browser's cookie and, in
/// <c>user_slots</c>, a <c>session</c> slot with the user key wrapped under a key derived from that secret. The
/// server keeps neither the secret nor the user key, so a request can only use the user key if it brings the
/// secret, and a restart signs nobody out.
/// </summary>
public sealed class Sessions(IMongoDatabase db, TimeProvider time)
{
    /// <summary>The limits of a normal session, and of the normal window inside a remembered one.</summary>
    public static readonly TimeSpan IdleTimeout = TimeSpan.FromMinutes(30);
    public static readonly TimeSpan AbsoluteTimeout = TimeSpan.FromHours(12);

    /// <summary>The limits of a remembered session ("keep me signed in").</summary>
    public static readonly TimeSpan RememberedIdleTimeout = TimeSpan.FromDays(7);
    public static readonly TimeSpan RememberedAbsoluteTimeout = TimeSpan.FromDays(30);

    /// <summary>A burst of requests shouldn't write on each; the idle clock may therefore run up to this much early.</summary>
    private static readonly TimeSpan LastUsedGranularity = TimeSpan.FromMinutes(1);

    private const int SecretBytes = 32;
    private const string LookupLabel = "kumbu/v1/session-lookup";
    private const string KekLabel = "kumbu/v1/session-kek";

    private volatile bool _ready;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private IMongoCollection<UserSlotDocument> Slots { get; } = db.GetCollection<UserSlotDocument>("user_slots");

    /// <summary>Now, by this service's clock (the late save's grace in <see cref="Auth.CallerMiddleware"/> reads it too).</summary>
    internal DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>
    /// Starts a session for a user just signed in and returns its secret (Base64Url) for the cookie.
    /// <paramref name="userKey"/> must come from a verified credential (<see cref="UserCatalog.TrySignInAsync"/>):
    /// nothing here checks it, and the session would hand on whatever key it got. <paramref name="credentialReadAt"/>
    /// is when that credential was read, before Argon2; it becomes the session's <c>createdAt</c>, so a password
    /// change that lands while the sign-in is still in Argon2 refuses the session too.
    /// <see cref="CredentialsChangedException"/> if the user no longer exists (deleted meanwhile), is inactive, or has
    /// another user key now (rotated meanwhile). A <paramref name="remember"/>ed session lasts longer and opens its
    /// normal window with the password just given. <paramref name="device"/>: its name in the session list
    /// (<see cref="DeviceOf"/>).
    /// </summary>
    public async Task<string> StartAsync(User user, byte[] userKey, DateTime credentialReadAt, CancellationToken ct, bool remember = false, string? device = null)
    {
        await EnsureReadyAsync(ct);
        var secret = RandomNumberGenerator.GetBytes(SecretBytes);
        var keyId = UserCatalog.KeyId(userKey, user.Id);
        var now = Now;
        var slot = new UserSlotDocument
        {
            User = user.Id,
            Kind = UserSlotDocument.Session,
            Lookup = Lookup(secret),
            Wrapped = VaultCrypto.Seal(Kek(secret, user.Id), userKey, SlotContext(user.Id)),
            CreatedAt = credentialReadAt,
            ExpiresAt = now + (remember ? RememberedAbsoluteTimeout : AbsoluteTimeout),
            LastUsedAt = now,
            Device = device,
        };
        if (remember)
        {
            slot.Remembered = true;
            slot.ConfirmedAt = slot.WindowUsedAt = now;
        }

        using (var session = await db.Client.StartSessionAsync(cancellationToken: ct))
        {
            await session.RunTransactionAsync(
                async (s, token) =>
                {
                    // A real write to the user's document, as for a new vault: a deletion of the account at the same
                    // time conflicts with it, so no session slot is left behind for a user who is gone. And only for the
                    // user key in force: a sign-in that read the password slot just before a rotation committed holds
                    // the old key, which opens no vault any more (UserKeyRotation).
                    var current = await Users.UpdateOneAsync(
                        s, u => u.Id == user.Id && u.Active && u.KeyId == keyId, Builders<UserDocument>.Update.Inc(u => u.SessionsStarted, 1), cancellationToken: token);
                    if (current.MatchedCount == 0) throw new CredentialsChangedException();
                    await Slots.InsertOneAsync(s, slot, cancellationToken: token);
                    return true;
                },
                cancellationToken: ct);
        }

        return Base64Url.EncodeToString(secret);
    }

    /// <summary>
    /// The user, their user key, when the session's credential was read (its <c>createdAt</c>) and whether its normal
    /// window is open, or null if the session is unknown, ended, idle too long, past its absolute limit, older than the
    /// user's last password change or recovery, or the user is inactive. A normal session ends after 30 minutes idle
    /// and 12 hours at most, and its window is always open; a remembered one ends after 7 days idle and 30 days at
    /// most, and its window is open for 30 minutes idle and 12 hours at most since the password was last given
    /// (<see cref="OpenWindowAsync"/>). Without <paramref name="touch"/> the request doesn't count as the session's use
    /// and moves no clock: only a person's requests do (<see cref="Auth.SessionUse"/>). The first touching request
    /// after 30 minutes without one (only a remembered session lives that long) begins a visit: the user's
    /// <c>lastSignInAt</c> moves to now, and the returned user carries it. <c>Discreet</c> says whether the session
    /// shows the user's discreet vaults now.
    /// </summary>
    public async Task<(User User, byte[] UserKey, DateTime CredentialReadAt, bool WindowOpen, SessionDiscreet Discreet)?> ResolveAsync(string secret, CancellationToken ct, bool touch = true)
    {
        if (Decode(secret) is not { } bytes) return null;
        if (await LiveAsync(Lookup(bytes), ct) is not var (slot, user, now, lastUsedAt)) return null;

        byte[] userKey;
        try
        {
            userKey = VaultCrypto.Open(Kek(bytes, user.Id), slot.Wrapped, SlotContext(user.Id));
        }
        catch (CryptographicException)
        {
            return null;
        }

        // Once closed, the window stays closed until the password is given again: using the session doesn't reopen it.
        var windowOpen = !slot.Remembered
            || (slot.ConfirmedAt is { } confirmedAt && slot.WindowUsedAt is { } windowUsedAt
                && now < confirmedAt + AbsoluteTimeout && now - windowUsedAt <= IdleTimeout);

        if (touch && now - lastUsedAt >= LastUsedGranularity)
        {
            // Conditional on the exact value read, so of concurrent requests only one writes, and only that one can
            // begin a visit.
            var update = Builders<UserSlotDocument>.Update.Set(s => s.LastUsedAt, now);
            if (slot.Remembered && windowOpen) update = update.Set(s => s.WindowUsedAt, now);
            var touched = await Slots.UpdateOneAsync(s => s.Id == slot.Id && s.LastUsedAt == lastUsedAt, update, cancellationToken: ct);
            if (touched.ModifiedCount > 0 && now - lastUsedAt > IdleTimeout)
            {
                user.PreviousSignInAt = user.LastSignInAt;
                user.LastSignInAt = now;
                await Users.UpdateOneAsync(
                    u => u.Id == user.Id,
                    Builders<UserDocument>.Update.Set(u => u.LastSignInAt, now).Set(u => u.PreviousSignInAt, user.PreviousSignInAt),
                    cancellationToken: ct);
            }
        }

        return (user.ToUser(), userKey, slot.CreatedAt, windowOpen, new SessionDiscreet(Revealed(slot, now), slot.RevealUntil, user.DiscreetVaults, slot.LateSave));
    }

    /// <summary>
    /// The sync socket's name for the session of <paramref name="secret"/> (collab design §9.1): its lookup value, which
    /// the database holds anyway, in hex; it finds the session's slot, but opens nothing. Null for a malformed secret.
    /// </summary>
    public static string? SubjectOf(string secret) => Decode(secret) is { } bytes ? Convert.ToHexStringLower(Lookup(bytes)) : null;

    /// <summary>
    /// The user of the session <paramref name="subject"/> (<see cref="SubjectOf"/>) if it is alive by the same rules as
    /// <see cref="ResolveAsync"/>, else null. Never touches it: an open sync socket is no use of the session, so a tab
    /// left open doesn't keep it alive, and its socket closes once the session's idle time is up.
    /// </summary>
    public async Task<string?> AliveAsync(string subject, CancellationToken ct) => (await SocketStateAsync(subject, ct)).UserId;

    /// <summary>
    /// The user of the session <paramref name="subject"/>, whether it shows the discreet vaults now, by the rules of
    /// <see cref="ResolveAsync"/>, and until when if it does (null for a reveal until the session ends); no user (and
    /// not revealed) if the session isn't alive. Touches nothing, as <see cref="AliveAsync"/>.
    /// </summary>
    public async Task<(string? UserId, bool Revealed, DateTime? RevealUntil)> SocketStateAsync(string subject, CancellationToken ct)
    {
        byte[] lookup;
        try
        {
            lookup = Convert.FromHexString(subject);
        }
        catch (FormatException)
        {
            return (null, false, null);
        }

        if (await LiveAsync(lookup, ct) is not var (slot, user, now, _)) return (null, false, null);
        var revealed = Revealed(slot, now);
        return (user.Id, revealed, revealed ? slot.RevealUntil : null);
    }

    /// <summary>
    /// The session slot of <paramref name="lookup"/> and its user, if the session is alive: not ended, idle too long,
    /// past its absolute limit or older than the user's last password change or recovery, and the user active. A slot
    /// found dead is deleted. Touches nothing.
    /// </summary>
    private async Task<(UserSlotDocument Slot, UserDocument User, DateTime Now, DateTime LastUsedAt)?> LiveAsync(byte[] lookup, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var slot = await Slots.Find(s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup).FirstOrDefaultAsync(ct);
        if (slot is null) return null;

        // The TTL index removes expired slots only eventually (MongoDB's sweep runs once a minute), and idle
        // ones not at all before their absolute limit, so the times are checked here.
        var now = Now;
        if (slot.ExpiresAt is not { } expiresAt || slot.LastUsedAt is not { } lastUsedAt || now >= expiresAt || now - lastUsedAt > IdleLimit(slot))
        {
            await Slots.DeleteOneAsync(s => s.Id == slot.Id, ct);
            return null;
        }

        var user = await Users.Find(u => u.Id == slot.User).FirstOrDefaultAsync(ct);
        // A password change or recovery deletes the sessions after it sets the new password; this catches the
        // ones a crash in between would have left behind, and those of a sign-in that read the old password.
        // At most equal, not only earlier: MongoDB keeps milliseconds, so a read just before the change can
        // carry the change's very time; a sign-in in the same millisecond merely has to sign in again.
        if (user is null || !user.Active || slot.CreatedAt <= user.CredentialsChangedAt)
        {
            await Slots.DeleteOneAsync(s => s.Id == slot.Id, ct);
            return null;
        }

        return (slot, user, now, lastUsedAt);
    }

    /// <summary>
    /// Opens the normal window of a remembered session again, with both its clocks from now; a normal session's
    /// window is always open, so nothing is written for one. Callers have resolved the session of
    /// <paramref name="secret"/> for this request and verified the user's password; the filter still matches only a
    /// remembered slot within both its limits, so a session that lapsed in between isn't brought back.
    /// </summary>
    public async Task OpenWindowAsync(string secret, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return;
        var lookup = Lookup(bytes);
        var now = Now;
        var idleSince = now - RememberedIdleTimeout;
        await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.Remembered && s.ExpiresAt > now && s.LastUsedAt >= idleSince,
            Builders<UserSlotDocument>.Update.Set(s => s.ConfirmedAt, now).Set(s => s.WindowUsedAt, now).Set(s => s.LastUsedAt, now).Unset(s => s.WrongPasswords),
            cancellationToken: ct);
    }

    /// <summary>Signs out: the session's slot is deleted, so its secret opens nothing any more. Answers the user of the
    /// slot it deleted, or null if there was none.</summary>
    public async Task<string?> EndAsync(string secret, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return null;
        var lookup = Lookup(bytes);
        var ended = await Slots.FindOneAndDeleteAsync(s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup, cancellationToken: ct);
        return ended?.User;
    }

    /// <summary>Ends every session of the user, except the one of <paramref name="exceptSecret"/> if given.</summary>
    public async Task EndAllAsync(string userId, string? exceptSecret, CancellationToken ct)
    {
        var filter = Builders<UserSlotDocument>.Filter;
        var sessions = filter.Eq(s => s.User, userId) & filter.Eq(s => s.Kind, UserSlotDocument.Session);
        if (exceptSecret is not null && Decode(exceptSecret) is { } bytes) sessions &= filter.Ne(s => s.Lookup, Lookup(bytes));
        await Slots.DeleteManyAsync(sessions, ct);
    }

    /// <summary>
    /// The user's live sessions by the rules of <see cref="ResolveAsync"/>, the most recently used first, with the one of
    /// <paramref name="currentSecret"/> marked. Touches nothing and deletes nothing: a dead slot is left to the next
    /// resolve or the TTL index.
    /// </summary>
    public async Task<IReadOnlyList<SessionEntry>> ListAsync(string userId, string? currentSecret, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var user = await Users.Find(u => u.Id == userId).FirstOrDefaultAsync(ct);
        if (user is null || !user.Active) return [];
        var current = currentSecret is not null && Decode(currentSecret) is { } bytes ? Lookup(bytes) : null;
        var now = Now;
        var slots = await Slots.Find(s => s.User == userId && s.Kind == UserSlotDocument.Session).ToListAsync(ct);
        return
        [
            .. slots
                .Where(s => s.ExpiresAt is { } expiresAt && now < expiresAt && s.LastUsedAt is { } lastUsed && now - lastUsed <= IdleLimit(s) && !(s.CreatedAt <= user.CredentialsChangedAt))
                .OrderByDescending(s => s.LastUsedAt)
                .Select(s => new SessionEntry(s.Id.ToString(), s.Device, s.LastUsedAt!.Value, current is not null && s.Lookup is { } lookup && lookup.AsSpan().SequenceEqual(current))),
        ];
    }

    /// <summary>Signs out one other session of the user, by its id from <see cref="ListAsync"/>. False if there is no such
    /// session of hers, or it is the one of <paramref name="currentSecret"/>, which signs out as any other (<see cref="EndAsync"/>).</summary>
    public async Task<bool> EndOneAsync(string userId, string id, string? currentSecret, CancellationToken ct)
    {
        if (!ObjectId.TryParse(id, out var slotId)) return false;
        var filter = Builders<UserSlotDocument>.Filter;
        var match = filter.Eq(s => s.Id, slotId) & filter.Eq(s => s.User, userId) & filter.Eq(s => s.Kind, UserSlotDocument.Session);
        if (currentSecret is not null && Decode(currentSecret) is { } bytes) match &= filter.Ne(s => s.Lookup, Lookup(bytes));
        return (await Slots.DeleteOneAsync(match, ct)).DeletedCount > 0;
    }

    private static readonly (string Mark, string Name)[] Browsers = [("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Safari/", "Safari")];

    private static readonly (string[] Marks, string Name)[] Systems =
    [
        (["Android"], "Android"), (["iPhone", "iPad"], "iOS"), (["Mac OS X", "Macintosh"], "macOS"), (["Windows"], "Windows"), (["CrOS"], "ChromeOS"), (["Linux"], "Linux"),
    ];

    /// <summary>
    /// A session's name in the list, "Firefox on Linux", by the same rules as the web app's name for a device's offline
    /// copy (<c>web/src/offline/deviceLabel.ts</c>); "A browser" for one not recognised, null without a User-Agent. Only
    /// the name is kept, never the header: it tells the sessions apart, and says no more about the device.
    /// </summary>
    internal static string? DeviceOf(string? userAgent)
    {
        if (string.IsNullOrWhiteSpace(userAgent)) return null;
        var browser = Browsers.FirstOrDefault(b => userAgent.Contains(b.Mark, StringComparison.Ordinal)).Name ?? "A browser";
        var system = Systems.FirstOrDefault(s => s.Marks.Any(m => userAgent.Contains(m, StringComparison.Ordinal))).Name;
        return system is null ? browser : $"{browser} on {system}";
    }

    /// <summary>Ends every session of the user inside the caller's transaction (deactivating the user).</summary>
    internal Task EndAllAsync(IClientSessionHandle session, string userId, CancellationToken ct) =>
        Slots.DeleteManyAsync(session, s => s.User == userId && s.Kind == UserSlotDocument.Session, cancellationToken: ct);

    /// <summary>
    /// Shows the discreet vaults in the session of <paramref name="secret"/> from now, for <paramref name="duration"/> or,
    /// if null, until the session ends or they are hidden again, and forgets the note a late save could reach. Callers
    /// have resolved the session for this request and checked the PIN; the filter still matches only a slot within both
    /// its limits, as <see cref="OpenWindowAsync"/>. Answers whether it revealed, false if the session ended meanwhile
    /// (by a concurrent tenth PIN entry, say), and the end written.
    /// </summary>
    public async Task<(bool Revealed, DateTime? Until)> RevealAsync(string secret, TimeSpan? duration, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return (false, null);
        var lookup = Lookup(bytes);
        // In whole milliseconds, as MongoDB keeps them, so the end answered is the end stored.
        var now = Now;
        now = now.AddTicks(-(now.Ticks % TimeSpan.TicksPerMillisecond));
        var until = now + duration;
        var idleSince = now - IdleTimeout;
        var rememberedIdleSince = now - RememberedIdleTimeout;
        var update = Builders<UserSlotDocument>.Update.Set(s => s.RevealedAt, now).Unset(s => s.LateSave).Unset(s => s.LateSaveRetried);
        update = until is { } end ? update.Set(s => s.RevealUntil, end) : update.Unset(s => s.RevealUntil);
        var revealed = await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.ExpiresAt > now
                && ((s.Remembered && s.LastUsedAt >= rememberedIdleSince) || (!s.Remembered && s.LastUsedAt >= idleSince)),
            update,
            cancellationToken: ct);
        return revealed.MatchedCount > 0 ? (true, until) : (false, null);
    }

    /// <summary>Hides the discreet vaults in the session of <paramref name="secret"/> again, revealed or not, and forgets
    /// the note a late save could reach.</summary>
    public async Task HideAsync(string secret, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return;
        var lookup = Lookup(bytes);
        await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup,
            Builders<UserSlotDocument>.Update.Unset(s => s.RevealedAt).Unset(s => s.RevealUntil).Unset(s => s.LateSave).Unset(s => s.LateSaveRetried),
            cancellationToken: ct);
    }

    /// <summary>
    /// Records <paramref name="sealedMarker"/> (<see cref="Api.LateSave"/>) as the discreet note open in the session of
    /// <paramref name="secret"/>, or forgets it for null; only while the session has a reveal, so a hide that came first
    /// isn't undone.
    /// </summary>
    public async Task SetLateSaveAsync(string secret, byte[]? sealedMarker, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return;
        var lookup = Lookup(bytes);
        var update = sealedMarker is null
            ? Builders<UserSlotDocument>.Update.Unset(s => s.LateSave)
            : Builders<UserSlotDocument>.Update.Set(s => s.LateSave, sealedMarker);
        await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.RevealedAt != null, update.Unset(s => s.LateSaveRetried), cancellationToken: ct);
    }

    /// <summary>Takes the late save's marker of the session of <paramref name="secret"/>, conditional on its exact bytes
    /// and on the reveal that ended at <paramref name="revealUntil"/>, so of concurrent requests only one gets it, and
    /// none after a new reveal. Answers whether this one did.</summary>
    public async Task<bool> TakeLateSaveAsync(string secret, byte[] expected, DateTime revealUntil, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return false;
        var lookup = Lookup(bytes);
        var taken = await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.LateSave == expected && s.RevealedAt != null && s.RevealUntil == revealUntil,
            Builders<UserSlotDocument>.Update.Unset(s => s.LateSave),
            cancellationToken: ct);
        return taken.ModifiedCount > 0;
    }

    /// <summary>Forgets the late save's marker of the session of <paramref name="secret"/> once its grace is over, if
    /// it is still <paramref name="expected"/>.</summary>
    public async Task ForgetLateSaveAsync(string secret, byte[] expected, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return;
        var lookup = Lookup(bytes);
        await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.LateSave == expected,
            Builders<UserSlotDocument>.Update.Unset(s => s.LateSave).Unset(s => s.LateSaveRetried),
            cancellationToken: ct);
    }

    /// <summary>
    /// Puts back a marker taken for a late save that didn't succeed (ruling 10), so the tab may try once more: once, only
    /// if no marker has been recorded since and the session's reveal is still the one that ended at
    /// <paramref name="revealUntil"/> (a hide or a new reveal since forgot the marker for good).
    /// </summary>
    public async Task PutBackLateSaveAsync(string secret, byte[] sealedMarker, DateTime revealUntil, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return;
        var lookup = Lookup(bytes);
        await Slots.UpdateOneAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.LateSave == null && !s.LateSaveRetried
                && s.RevealedAt != null && s.RevealUntil == revealUntil,
            Builders<UserSlotDocument>.Update.Set(s => s.LateSave, sealedMarker).Set(s => s.LateSaveRetried, true),
            cancellationToken: ct);
    }

    /// <summary>A reveal without an end lasts as long as the session; one with an end, until just before it.</summary>
    private static bool Revealed(UserSlotDocument slot, DateTime now) => slot.RevealedAt is not null && (slot.RevealUntil is not { } until || now < until);

    private static TimeSpan IdleLimit(UserSlotDocument slot) => slot.Remembered ? RememberedIdleTimeout : IdleTimeout;

    private static byte[]? Decode(string secret)
    {
        // Checked first: TryDecodeFromChars throws, rather than returning false, on a character outside Base64Url.
        if (secret.Length != Base64Url.GetEncodedLength(SecretBytes) || !Base64Url.IsValid(secret)) return null;
        var bytes = new byte[SecretBytes];
        return Base64Url.TryDecodeFromChars(secret, bytes, out var written) && written == SecretBytes ? bytes : null;
    }

    /// <summary>Finds the slot of a secret without storing the secret; HKDF suffices, as the secret is random.</summary>
    private static byte[] Lookup(byte[] secret) => VaultCrypto.Derive(secret, LookupLabel, []);

    private static byte[] Kek(byte[] secret, string userId) => VaultCrypto.Derive(secret, KekLabel, Encoding.UTF8.GetBytes(userId));

    /// <summary>The same associated data as the user's other slots: it opens only as this user's session slot.</summary>
    private static string SlotContext(string userId) => $"user:{userId}:{UserSlotDocument.Session}";

    /// <summary>Creates the indexes once per process; lazy, so the server starts before MongoDB is reachable.</summary>
    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var keys = Builders<UserSlotDocument>.IndexKeys;
        await Slots.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<UserSlotDocument>(
                    keys.Ascending(s => s.Lookup),
                    new CreateIndexOptions<UserSlotDocument>
                    {
                        Unique = true,
                        PartialFilterExpression = Builders<UserSlotDocument>.Filter.Eq(s => s.Kind, UserSlotDocument.Session)
                            & Builders<UserSlotDocument>.Filter.Exists(s => s.Lookup),
                    }),

                // MongoDB deletes a slot once its expiresAt has passed; only sessions have one.
                new CreateIndexModel<UserSlotDocument>(keys.Ascending(s => s.ExpiresAt), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
            ],
            ct);
        _ready = true;
    }

    /// <summary>
    /// For a rotation of the user key (<see cref="UserKeyRotation"/>): the session of <paramref name="secret"/>, its slot
    /// sealed again under the same secret with <paramref name="newUserKey"/>. Writes nothing. Null if the secret is no
    /// live session of this user (ended, expired or refused meanwhile): then no session is kept. The rotation moves the
    /// kept slot's <c>createdAt</c> past its stamp, so a session already refused must not be kept, or it would come back.
    /// </summary>
    internal static async Task<KeptSession?> PrepareKeepAsync(IMongoDatabase db, string userId, string secret, byte[] newUserKey, DateTime now, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return null;
        var lookup = Lookup(bytes);
        var slot = await db.GetCollection<UserSlotDocument>("user_slots")
            .Find(s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.User == userId).FirstOrDefaultAsync(ct);
        var user = await db.GetCollection<UserDocument>("users").Find(u => u.Id == userId).FirstOrDefaultAsync(ct);
        if (slot is null || user is null || slot.CreatedAt <= user.CredentialsChangedAt || !(now < slot.ExpiresAt) || slot.LastUsedAt is not { } lastUsed || now - lastUsed > IdleLimit(slot))
        {
            return null;
        }

        return new KeptSession(slot.Id, slot.Wrapped, VaultCrypto.Seal(Kek(bytes, userId), newUserKey, SlotContext(userId)));
    }

    /// <summary>The wrong passwords in a row that end a remembered session (<see cref="PasswordWrongAsync"/>).</summary>
    public const int WrongPasswordLimit = 5;

    /// <summary>The wrong passwords in all that end a remembered session, right ones between them or not.</summary>
    public const int WrongPasswordTotalLimit = 10;

    /// <summary>
    /// Counts a wrong password given through the remembered session of <paramref name="secret"/>; the
    /// <see cref="WrongPasswordLimit"/>th in a row or the <see cref="WrongPasswordTotalLimit"/>th in all ends it (its
    /// slot deleted) and answers its user's id. Without this a stolen cookie would be a password-guessing oracle for 30
    /// days at the rate of password checks; with it, it is good for at most <see cref="WrongPasswordLimit"/> guesses in
    /// a row and <see cref="WrongPasswordTotalLimit"/> in all, however often a right one, which resets only the first
    /// count, comes between. A normal session counts nothing: its own limits are short, and the rate limit bounds it as
    /// a sign-in.
    /// </summary>
    public async Task<string?> PasswordWrongAsync(string secret, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return null;
        var lookup = Lookup(bytes);
        // Atomic, and decided on the count it returns: of concurrent wrong passwords, each sees its own.
        var slot = await Slots.FindOneAndUpdateAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup && s.Remembered,
            Builders<UserSlotDocument>.Update.Inc(s => s.WrongPasswords, 1).Inc(s => s.WrongPasswordsTotal, 1),
            new FindOneAndUpdateOptions<UserSlotDocument> { ReturnDocument = ReturnDocument.After },
            ct);
        if (slot is null || (slot.WrongPasswords < WrongPasswordLimit && slot.WrongPasswordsTotal < WrongPasswordTotalLimit)) return null;
        var ended = await Slots.DeleteOneAsync(s => s.Id == slot.Id, ct);
        return ended.DeletedCount > 0 ? slot.User : null;
    }

    /// <summary>The PIN entries, right or wrong, that end a session (<see cref="PinEnteredAsync"/>).</summary>
    public const int PinEntryLimit = 10;

    /// <summary>
    /// Counts a PIN entered through the session of <paramref name="secret"/>, right or wrong; the
    /// <see cref="PinEntryLimit"/>th ends it (its slot deleted). Every session counts, normal or remembered, and nothing
    /// resets the count, so a stolen cookie is good for at most nine guesses, whatever the rate limit allows. Callers
    /// have resolved the session for this request and branch on <c>Ended</c> alone: it is also true for an entry past
    /// the limit and for a session gone meanwhile. Only the entry that deleted the slot answers its user's id.
    /// </summary>
    public async Task<(bool Ended, string? UserId)> PinEnteredAsync(string secret, CancellationToken ct)
    {
        if (Decode(secret) is not { } bytes) return (true, null);
        var lookup = Lookup(bytes);
        // Atomic, and decided on the count it returns: of concurrent entries, each sees its own.
        var slot = await Slots.FindOneAndUpdateAsync(
            s => s.Kind == UserSlotDocument.Session && s.Lookup == lookup,
            Builders<UserSlotDocument>.Update.Inc(s => s.PinEntries, 1),
            new FindOneAndUpdateOptions<UserSlotDocument> { ReturnDocument = ReturnDocument.After },
            ct);
        if (slot is null) return (true, null);
        if (slot.PinEntries < PinEntryLimit) return (false, null);
        var ended = await Slots.DeleteOneAsync(s => s.Id == slot.Id, ct);
        return (true, ended.DeletedCount > 0 ? slot.User : null);
    }
}
