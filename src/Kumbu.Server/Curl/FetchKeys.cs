// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Curl;

/// <summary>
/// A person's fetch key (fetch keys at rest design §2, §3): 32 random bytes that seal her sites (<see cref="FetchSites"/>),
/// stored only wrapped, under a key derived from her user key and in a slot on each API key and connection of hers that may
/// fetch, wrapped to that app's public key as a member slot is: P-256 and ML-KEM-768 together (ADR 0149), P-256 alone only
/// for an app whose hybrid key isn't recorded yet, until its next fetch or token refresh. The recorded public key is in the
/// clear, so a slot is wrapped only to one her fetch key vouches for, by a pin written where the server held both (ADR 0155).
/// An API key's key pair is derived from the key;
/// a connection's private key is carried in its token records (<see cref="OAuthTokens"/>). So her sessions open it with the
/// user key and each app with its own credential, and nothing the server keeps on its own opens it.
/// </summary>
public sealed class FetchKeys(IMongoDatabase db, FetchSites sites, CurlKey curlKey, IOptions<KumbuOptions> options, ILogger<FetchKeys> log)
{
    private const string Label = "kumbu/v1/fetch-key";
    private const string SlotInfo = "kumbu/v1/fetch-slot";
    private const string ApiKeyLabel = "kumbu/v1/api-key-fetch";
    private const string ApiKeyKemLabel = "kumbu/v1/api-key-fetch-kem";
    private const string TokenLabel = "kumbu/v1/oauth-fetch";
    private const string PinLabel = "kumbu/v1/fetch-pin";
    internal const string KeyKind = "key";
    internal const string ConnectionKind = "connection";

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private IMongoCollection<ApiKeyDocument> Keys { get; } = db.GetCollection<ApiKeyDocument>(ApiKeys.CollectionName);

    private IMongoCollection<ConnectionDocument> ConnectionDocs { get; } = db.GetCollection<ConnectionDocument>(Connections.CollectionName);

    private IMongoCollection<OAuthTokenDocument> Tokens { get; } = db.GetCollection<OAuthTokenDocument>(ConnectionRevocation.TokensCollection);

    /// <summary>Her fetch key, opened with <paramref name="userKey"/>; null for none, or one that doesn't open (logged by the
    /// exception's type only).</summary>
    public async Task<byte[]?> OpenAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var sealedKey = await Users.Find(u => u.Id == userId).Project(u => u.FetchKey).FirstOrDefaultAsync(ct);
        var key = Open(userId, userKey, sealedKey, out var failure);
        if (failure is not null) log.LogWarning("The fetch key of user {UserId} does not open: {Reason}", userId, failure);
        return key;
    }

    /// <summary>Her fetch key, made if she has none; only while <paramref name="userKey"/> is the one in force
    /// (<see cref="CredentialsChangedException"/> otherwise), as for her TensorX key. Two made at once: the second reads the first's.
    /// A fetch key that doesn't open (only after tampering with the database) is replaced, and every slot of the old one goes;
    /// no pin of the old one vouches for anything under the new one (ADR 0155).</summary>
    public async Task<byte[]> EnsureAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var stored = await Users.Find(u => u.Id == userId).Project(u => u.FetchKey).FirstOrDefaultAsync(ct);
        if (Open(userId, userKey, stored, out _) is { } key) return key;
        var made = VaultCrypto.NewKey();
        var f = Builders<UserDocument>.Filter;
        var written = await Users.UpdateOneAsync(
            f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, UserCatalog.KeyId(userKey, userId)) & f.Eq(u => u.FetchKey, stored),
            Builders<UserDocument>.Update.Set(u => u.FetchKey, Seal(userId, userKey, made)),
            cancellationToken: ct);
        if (written.MatchedCount == 0) return await OpenAsync(userId, userKey, ct) ?? throw new CredentialsChangedException();
        if (stored is not null)
        {
            log.LogWarning("The fetch key of user {UserId} did not open and was replaced", userId);
            await Keys.UpdateManyAsync(k => k.User == userId, Builders<ApiKeyDocument>.Update.Unset(k => k.FetchSlot), cancellationToken: ct);
            await ConnectionDocs.UpdateManyAsync(c => c.User == userId, Builders<ConnectionDocument>.Update.Unset(c => c.FetchSlot), cancellationToken: ct);
        }

        return made;
    }

    /// <summary>
    /// The fetch key as this request's caller opens it: a session with the user key; an API key or a connection through
    /// its slot, with its key pair; null for every other caller, for an app without a slot, and for a slot that doesn't
    /// open. An app records its own public key here when the one recorded differs or is missing, for the next settling to
    /// wrap its slot to, if a pin vouches for it (design §2 #7, ADR 0155); one that opens its slot pins its key, and an API key
    /// whose slot is P-256 alone moves it to hybrid, holding the fetch key it just opened (ADR 0149); only where neither
    /// changed meanwhile.
    /// </summary>
    public async Task<byte[]?> ForCallerAsync(RequestCaller caller, CancellationToken ct)
    {
        if (caller.User is not { } user) return null;
        if (caller.Kind == CallerKind.Session) return caller.UserKey is { } userKey ? await OpenAsync(user.Id, userKey, ct) : null;
        switch (caller.Credential)
        {
            case ApiKeyCredential { Device: false } key:
            {
                var doc = await Keys.Find(k => k.Id == key.KeyId && k.User == user.Id && k.RevokedAt == null).Project(k => new { k.FetchPublicKey, k.FetchSlot, k.FetchPin, k.FetchShown }).FirstOrDefaultAsync(ct);
                if (doc is null) return null;
                using var pair = ApiKeyPair(key.KeyId, key.Secret);
                var opened = OpenSlot(pair, doc.FetchSlot, user.Id, KeyKind, key.KeyId);
                var publicKey = pair.PublicKey;
                var moveSlot = opened is not null && MemberSlotCrypto.AlgorithmOf(doc.FetchSlot) == MemberSlotCrypto.P256;
                var shown = Shown(user.Id, KeyKind, key.KeyId, publicKey);
                if (moveSlot || doc.FetchPublicKey is null || !doc.FetchPublicKey.AsSpan().SequenceEqual(publicKey)
                    || (opened is not null && !Vouches(doc.FetchPin, opened, user.Id, KeyKind, key.KeyId, publicKey)) || !SameTag(doc.FetchShown, shown))
                {
                    var f = Builders<ApiKeyDocument>.Filter;
                    var update = Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, publicKey).Set(k => k.FetchShown, shown);
                    if (moveSlot) update = update.Set(k => k.FetchSlot, Wrap(publicKey, opened!, user.Id, KeyKind, key.KeyId));
                    if (opened is not null) update = update.Set(k => k.FetchPin, Pin(opened, user.Id, KeyKind, key.KeyId, publicKey));
                    await Keys.UpdateOneAsync(
                        f.Eq(k => k.Id, key.KeyId) & f.Eq(k => k.FetchPublicKey, doc.FetchPublicKey) & f.Eq(k => k.FetchSlot, doc.FetchSlot),
                        update,
                        cancellationToken: ct);
                }

                return opened;
            }

            case ConnectionCredential connection:
            {
                var sealedPrivate = await Tokens.Find(t => t.Id == connection.TokenId).Project(t => t.FetchPrivate).FirstOrDefaultAsync(ct);
                if (OpenPrivate(connection.TokenId, connection.Secret, sealedPrivate) is not { } fetchPrivate) return null;
                var doc = await ConnectionDocs.Find(c => c.Id == connection.ConnectionId && c.User == user.Id && c.RevokedAt == null)
                    .Project(c => new { c.FetchPublicKey, c.FetchSlot, c.FetchPin, c.FetchShown }).FirstOrDefaultAsync(ct);
                if (doc is null) return null;
                using var pair = PairOf(fetchPrivate);
                var opened = OpenSlot(pair, doc.FetchSlot, user.Id, ConnectionKind, connection.ConnectionId);
                var publicKey = pair.PublicKey;
                var shown = Shown(user.Id, ConnectionKind, connection.ConnectionId, publicKey);
                if (doc.FetchPublicKey is null || !doc.FetchPublicKey.AsSpan().SequenceEqual(publicKey)
                    || (opened is not null && !Vouches(doc.FetchPin, opened, user.Id, ConnectionKind, connection.ConnectionId, publicKey)) || !SameTag(doc.FetchShown, shown))
                {
                    var f = Builders<ConnectionDocument>.Filter;
                    var update = Builders<ConnectionDocument>.Update.Set(c => c.FetchPublicKey, publicKey).Set(c => c.FetchShown, shown);
                    if (opened is not null) update = update.Set(c => c.FetchPin, Pin(opened, user.Id, ConnectionKind, connection.ConnectionId, publicKey));
                    await ConnectionDocs.UpdateOneAsync(
                        f.Eq(c => c.Id, connection.ConnectionId) & f.Eq(c => c.FetchPublicKey, doc.FetchPublicKey) & f.Eq(c => c.FetchSlot, doc.FetchSlot),
                        update,
                        cancellationToken: ct);
                }

                return opened;
            }

            default:
                return null;
        }
    }

    /// <summary>
    /// Brings her fetch keys up to date in a session (design §2 #5, §4): the preview's sites move under her fetch key
    /// (made for them), and every API key and connection of hers that may fetch and whose public key is known, but has no
    /// slot, gets one, if a pin of her fetch key vouches for that key (ADR 0155); when the preview's sites move, the keys her
    /// apps recorded until then are pinned first. Returns her fetch key, null if she has none. Never fails its caller, a
    /// sign-in among them: a failure is logged by its type, and the next visit tries again.
    /// </summary>
    public async Task<byte[]?> SettleAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        if (!options.Value.Curl.Enabled) return null;
        try
        {
            var key = await OpenAsync(userId, userKey, ct);
            var hadKey = key is not null;
            var preview = await Users.Find(u => u.Id == userId && u.PreviewFetchSites != null && u.FetchSitesSealed == null).AnyAsync(ct);
            if (preview && await sites.MoveAsync(userId, key ??= await EnsureAsync(userId, userKey, ct), ct))
            {
                log.LogInformation("The fetch sites of user {UserId} moved under her fetch key", userId);
                // Only for the move from 0.8.0, which comes before any fetch key: a preview copy put back later (a rollback)
                // trusts nothing.
                if (!hadKey) await PinRecordedAsync(userId, key, ct);
            }

            if (key is null) return null;

            var keys = await Keys.Find(k => k.User == userId && k.RevokedAt == null && k.MayFetch && k.FetchPublicKey != null && k.FetchSlot == null)
                .Project(k => new { k.Id, k.FetchPublicKey, k.FetchPin, k.FetchShown }).ToListAsync(ct);
            foreach (var k in keys)
            {
                if (SlotFor(key, userId, KeyKind, k.Id, k.FetchPublicKey!, k.FetchPin, k.FetchShown) is not { } wrapped)
                {
                    Unvouched(userId, KeyKind, k.Id);
                    continue;
                }

                await Keys.UpdateOneAsync(
                    d => d.Id == k.Id && d.MayFetch && d.FetchPublicKey == k.FetchPublicKey && d.FetchPin == k.FetchPin && d.FetchSlot == null,
                    Builders<ApiKeyDocument>.Update.Set(d => d.FetchSlot, wrapped.Slot).Set(d => d.FetchPin, wrapped.Pin),
                    cancellationToken: ct);
            }

            var connections = await ConnectionDocs.Find(c => c.User == userId && c.RevokedAt == null && c.MayFetch && c.FetchPublicKey != null && c.FetchSlot == null)
                .Project(c => new { c.Id, c.FetchPublicKey, c.FetchPin, c.FetchShown }).ToListAsync(ct);
            foreach (var c in connections)
            {
                if (SlotFor(key, userId, ConnectionKind, c.Id, c.FetchPublicKey!, c.FetchPin, c.FetchShown) is not { } wrapped)
                {
                    Unvouched(userId, ConnectionKind, c.Id);
                    continue;
                }

                await ConnectionDocs.UpdateOneAsync(
                    d => d.Id == c.Id && d.MayFetch && d.FetchPublicKey == c.FetchPublicKey && d.FetchPin == c.FetchPin && d.FetchSlot == null,
                    Builders<ConnectionDocument>.Update.Set(d => d.FetchSlot, wrapped.Slot).Set(d => d.FetchPin, wrapped.Pin),
                    cancellationToken: ct);
            }

            return key;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning("The fetch keys of user {UserId} weren't settled: {Exception}", userId, e.GetType().Name);
            return null;
        }
    }

    /// <summary>
    /// Pins the public keys recorded on her API keys and connections as they are now (ADR 0155), when the 0.8.0 preview's
    /// sites move: the one moment they are trusted as found, anchored in the preview's copy of her sites, which only the
    /// curl key seals and the move removes. A record already pinned keeps its pin. An app that may fetch but hasn't shown
    /// its key yet (design §2 #7) gets the pin of no key: the key it records first is trusted.
    /// </summary>
    private async Task PinRecordedAsync(string userId, byte[] fetchKey, CancellationToken ct)
    {
        var keys = await Keys.Find(k => k.User == userId && k.RevokedAt == null && (k.FetchPublicKey != null || k.MayFetch))
            .Project(k => new { k.Id, k.FetchPublicKey, k.FetchPin }).ToListAsync(ct);
        foreach (var k in keys.Where(k => !Vouches(k.FetchPin, fetchKey, userId, KeyKind, k.Id, k.FetchPublicKey ?? [])))
        {
            await Keys.UpdateOneAsync(
                d => d.Id == k.Id && d.FetchPublicKey == k.FetchPublicKey,
                Builders<ApiKeyDocument>.Update.Set(d => d.FetchPin, Pin(fetchKey, userId, KeyKind, k.Id, k.FetchPublicKey ?? [])),
                cancellationToken: ct);
        }

        var connections = await ConnectionDocs.Find(c => c.User == userId && c.RevokedAt == null && (c.FetchPublicKey != null || c.MayFetch))
            .Project(c => new { c.Id, c.FetchPublicKey, c.FetchPin }).ToListAsync(ct);
        foreach (var c in connections.Where(c => !Vouches(c.FetchPin, fetchKey, userId, ConnectionKind, c.Id, c.FetchPublicKey ?? [])))
        {
            await ConnectionDocs.UpdateOneAsync(
                d => d.Id == c.Id && d.FetchPublicKey == c.FetchPublicKey,
                Builders<ConnectionDocument>.Update.Set(d => d.FetchPin, Pin(fetchKey, userId, ConnectionKind, c.Id, c.FetchPublicKey ?? [])),
                cancellationToken: ct);
        }

        log.LogInformation("The fetch keys recorded for the apps of user {UserId} were pinned", userId);
    }

    /// <summary>
    /// Her "May fetch: on" for an app no pin vouches for (from before pins, or whose connection's key pair was lost): its
    /// recorded key goes and it gets the pin of no key, so the next key the app itself shows, at its next fetch, is trusted
    /// and the next settling wraps its slot to it (ADR 0155). Her fetch key is made if she has none.
    /// </summary>
    public async Task TrustNextKeyAsync(string userId, byte[] userKey, string kind, string id, CancellationToken ct)
    {
        var key = await EnsureAsync(userId, userKey, ct);
        if (kind == KeyKind)
        {
            var doc = await Keys.Find(k => k.Id == id && k.User == userId && k.RevokedAt == null).Project(k => new { k.FetchPublicKey, k.FetchPin }).FirstOrDefaultAsync(ct);
            if (doc is null || (doc.FetchPublicKey is { } recorded && Vouched(key, userId, kind, id, recorded, doc.FetchPin))) return;
            await Keys.UpdateOneAsync(
                d => d.Id == id && d.FetchPublicKey == doc.FetchPublicKey && d.FetchPin == doc.FetchPin,
                Builders<ApiKeyDocument>.Update.Unset(d => d.FetchPublicKey).Unset(d => d.FetchSlot).Set(d => d.FetchPin, Pin(key, userId, kind, id, [])),
                cancellationToken: ct);
        }
        else
        {
            var doc = await ConnectionDocs.Find(c => c.Id == id && c.User == userId && c.RevokedAt == null).Project(c => new { c.FetchPublicKey, c.FetchPin }).FirstOrDefaultAsync(ct);
            if (doc is null || (doc.FetchPublicKey is { } recorded && Vouched(key, userId, kind, id, recorded, doc.FetchPin))) return;
            await ConnectionDocs.UpdateOneAsync(
                d => d.Id == id && d.FetchPublicKey == doc.FetchPublicKey && d.FetchPin == doc.FetchPin,
                Builders<ConnectionDocument>.Update.Unset(d => d.FetchPublicKey).Unset(d => d.FetchSlot).Set(d => d.FetchPin, Pin(key, userId, kind, id, [])),
                cancellationToken: ct);
        }
    }

    private void Unvouched(string userId, string kind, string id) =>
        log.LogWarning("The public key recorded for {Kind} {Id} of user {UserId} isn't pinned by her fetch key: no slot is wrapped to it", kind, id, userId);

    /// <summary>The pin of an app's public key (ADR 0155): HMAC-SHA256 under a key derived from her fetch key, over the
    /// slot's associated data and the key, so it vouches for this key of this app of hers and nothing else. Written only
    /// where the server holds the genuine key and her fetch key together.</summary>
    internal static byte[] Pin(byte[] fetchKey, string userId, string kind, string id, ReadOnlySpan<byte> publicKey)
    {
        var key = VaultCrypto.Derive(fetchKey, PinLabel, Encoding.UTF8.GetBytes(userId));
        try
        {
            return HMACSHA256.HashData(key, Message(userId, kind, id, publicKey));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    private static byte[] Message(string userId, string kind, string id, ReadOnlySpan<byte> publicKey) =>
        [.. Encoding.UTF8.GetBytes(SlotContext(userId, kind, id)), 0, .. publicKey];

    private static bool Vouches(byte[]? pin, byte[] fetchKey, string userId, string kind, string id, ReadOnlySpan<byte> publicKey) =>
        pin is not null && CryptographicOperations.FixedTimeEquals(pin, Pin(fetchKey, userId, kind, id, publicKey));

    /// <summary>Her fetch key wrapped to <paramref name="publicKey"/> if <paramref name="pin"/> vouches for it, with the pin
    /// to keep; null if not. A hybrid key whose P-256 half was pinned alone (recorded before ADR 0149, its ML-KEM half added
    /// since at the app's own fetch or refresh, with no slot to open) gets a hybrid slot, which needs that P-256 private key
    /// as well; so does the first key of an app pinned without one, which is pinned from then on. A P-256 key gets a P-256
    /// slot only where that key itself was pinned, never as the first bytes of a pinned hybrid key.</summary>
    private (byte[] Slot, byte[] Pin)? SlotFor(byte[] fetchKey, string userId, string kind, string id, byte[] publicKey, byte[]? pin, byte[]? shown)
    {
        if (pin is null) return null;
        if (Vouched(fetchKey, userId, kind, id, publicKey, pin)) return (Wrap(publicKey, fetchKey, userId, kind, id), pin);
        return publicKey.Length == MemberSlotCrypto.HybridPublicKeySize && Vouches(pin, fetchKey, userId, kind, id, [])
            && SameTag(shown, Shown(userId, kind, id, publicKey))
            ? (Wrap(publicKey, fetchKey, userId, kind, id), Pin(fetchKey, userId, kind, id, publicKey))
            : null;
    }

    /// <summary>The tag of a public key an app showed itself (ADR 0155): a MAC under a key derived from the curl key, which
    /// isn't in the database, so a key written there alone carries none that verifies.</summary>
    private byte[] Shown(string userId, string kind, string id, byte[] publicKey)
    {
        var key = curlKey.ForShownKeys(userId);
        try
        {
            return HMACSHA256.HashData(key, Message(userId, kind, id, publicKey));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    private static bool SameTag(byte[]? stored, byte[] expected) => stored is not null && CryptographicOperations.FixedTimeEquals(stored, expected);

    /// <summary>Whether <paramref name="pin"/> vouches for <paramref name="publicKey"/> itself, or for the P-256 half of a hybrid key.</summary>
    private static bool Vouched(byte[] fetchKey, string userId, string kind, string id, byte[] publicKey, byte[]? pin) =>
        Vouches(pin, fetchKey, userId, kind, id, publicKey)
        || (publicKey.Length == MemberSlotCrypto.HybridPublicKeySize && Vouches(pin, fetchKey, userId, kind, id, publicKey.AsSpan(0, MemberSlotCrypto.PublicKeySize)));

    /// <summary>The key pairs of an API key, derived from it with its id as salt: HKDF read as a P-256 scalar, derived again
    /// with a counter in the label in the rare case (below 2⁻³²) that it isn't one; and 64 bytes of HKDF under their own
    /// label as the ML-KEM-768 seed, which every value is.</summary>
    internal static SlotKeyPair ApiKeyPair(string keyId, string apiKey)
    {
        var salt = Encoding.UTF8.GetBytes(keyId);
        var seed = new byte[MemberSlotCrypto.KemSeedSize];
        HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(apiKey), seed, salt, Encoding.UTF8.GetBytes(ApiKeyKemLabel));
        try
        {
            for (var i = 0; ; i++)
            {
                var scalar = VaultCrypto.Derive(apiKey, i == 0 ? ApiKeyLabel : $"{ApiKeyLabel}/{i}", salt);
                try
                {
                    if (MemberSlotCrypto.IsScalar(scalar)) return new SlotKeyPair(MemberSlotCrypto.FromPrivate(scalar), MemberSlotCrypto.KemFromSeed(seed));
                }
                finally
                {
                    CryptographicOperations.ZeroMemory(scalar);
                }
            }
        }
        finally
        {
            CryptographicOperations.ZeroMemory(seed);
        }
    }

    /// <summary>The public key of an API key's key pairs, hybrid, for its record at creation.</summary>
    internal static byte[] ApiKeyPublic(string keyId, string apiKey)
    {
        using var pair = ApiKeyPair(keyId, apiKey);
        return pair.PublicKey;
    }

    /// <summary>A new private key for a connection's token family: the P-256 scalar and the ML-KEM-768 seed, 96 bytes.</summary>
    internal static byte[] NewPrivate()
    {
        using var ec = MemberSlotCrypto.NewKeyPair();
        using var kem = MemberSlotCrypto.NewKemKeyPair();
        var scalar = MemberSlotCrypto.PrivateOf(ec);
        var seed = MemberSlotCrypto.KemSeedOf(kem);
        try
        {
            return [.. scalar, .. seed];
        }
        finally
        {
            CryptographicOperations.ZeroMemory(scalar);
            CryptographicOperations.ZeroMemory(seed);
        }
    }

    /// <summary>A private key with an ML-KEM seed: as it is, or a scalar from before 1.0.0 with a new seed added (ADR 0149).</summary>
    internal static byte[] WithKem(byte[] fetchPrivate)
    {
        if (fetchPrivate.Length != ScalarSize) return fetchPrivate;
        using var kem = MemberSlotCrypto.NewKemKeyPair();
        var seed = MemberSlotCrypto.KemSeedOf(kem);
        try
        {
            return [.. fetchPrivate, .. seed];
        }
        finally
        {
            CryptographicOperations.ZeroMemory(seed);
        }
    }

    /// <summary>A connection's private key sealed under one of its tokens, for that token's record.</summary>
    internal static byte[] SealPrivate(string tokenId, string token, byte[] fetchPrivate) =>
        VaultCrypto.Seal(VaultCrypto.Derive(token, TokenLabel, Encoding.UTF8.GetBytes(tokenId)), fetchPrivate, TokenContext(tokenId));

    /// <summary>The private key a token's record carries: a P-256 scalar and an ML-KEM seed, or the scalar alone for a token from
    /// before ADR 0149; null for none (a token from before 1.0.0) or one that doesn't open.</summary>
    internal static byte[]? OpenPrivate(string tokenId, string token, byte[]? sealedPrivate)
    {
        if (sealedPrivate is null) return null;
        try
        {
            var fetchPrivate = VaultCrypto.Open(VaultCrypto.Derive(token, TokenLabel, Encoding.UTF8.GetBytes(tokenId)), sealedPrivate, TokenContext(tokenId));
            return fetchPrivate.Length is ScalarSize or ScalarSize + MemberSlotCrypto.KemSeedSize && MemberSlotCrypto.IsScalar(fetchPrivate.AsSpan(0, ScalarSize)) ? fetchPrivate : null;
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    /// <summary>The key pairs of a private key from <see cref="OpenPrivate"/>: without an ML-KEM half for a scalar alone.</summary>
    internal static SlotKeyPair PairOf(byte[] fetchPrivate) =>
        new(MemberSlotCrypto.FromPrivate(fetchPrivate.AsSpan(0, ScalarSize)), fetchPrivate.Length > ScalarSize ? MemberSlotCrypto.KemFromSeed(fetchPrivate.AsSpan(ScalarSize)) : null);

    /// <summary>The public key of a private key: hybrid with an ML-KEM seed, P-256 alone without.</summary>
    internal static byte[] PublicOf(byte[] fetchPrivate)
    {
        using var pair = PairOf(fetchPrivate);
        return pair.PublicKey;
    }

    /// <summary>
    /// A connection's slot moved to its new public key at a token refresh that adds an ML-KEM seed (ADR 0149): the slot,
    /// P-256 alone, opened with the old private key the refresh holds, wrapped to the hybrid key of the new one, with that
    /// key's pin (ADR 0155). Null when it doesn't open (the slot then goes, as before).
    /// </summary>
    internal static (byte[] Slot, byte[] Pin)? Rewrap(byte[] oldPrivate, byte[] newPrivate, byte[] slot, string userId, string connectionId)
    {
        using var old = PairOf(oldPrivate);
        if (OpenSlot(old, slot, userId, ConnectionKind, connectionId) is not { } fetchKey) return null;
        try
        {
            var publicKey = PublicOf(newPrivate);
            return (Wrap(publicKey, fetchKey, userId, ConnectionKind, connectionId), Pin(fetchKey, userId, ConnectionKind, connectionId, publicKey));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(fetchKey);
        }
    }

    private const int ScalarSize = 32;

    /// <summary>The fetch key in <paramref name="sealedKey"/>; null for none, and null with <paramref name="failure"/> naming
    /// the exception's type when it doesn't open.</summary>
    internal static byte[]? Open(string userId, byte[] userKey, byte[]? sealedKey, out string? failure)
    {
        failure = null;
        if (sealedKey is null) return null;
        try
        {
            return VaultCrypto.Open(SealKey(userId, userKey), sealedKey, Context(userId));
        }
        catch (CryptographicException e)
        {
            failure = e.GetType().Name;
            return null;
        }
    }

    internal static byte[] Seal(string userId, byte[] userKey, byte[] fetchKey) => VaultCrypto.Seal(SealKey(userId, userKey), fetchKey, Context(userId));

    /// <summary>A slot of the fetch key wrapped to an app's public key: hybrid for a hybrid key; P-256 alone only for an app whose
    /// recorded key is from before ADR 0149 (an API key not used since, a connection not refreshed since), until it comes by.</summary>
    internal static byte[] Wrap(byte[] publicKey, byte[] fetchKey, string userId, string kind, string id) =>
        publicKey.Length == MemberSlotCrypto.HybridPublicKeySize
            ? MemberSlotCrypto.WrapHybridFor(SlotInfo, publicKey, fetchKey, SlotContext(userId, kind, id))
            : MemberSlotCrypto.WrapP256PendingFor(SlotInfo, publicKey, fetchKey, SlotContext(userId, kind, id));

    private static byte[]? OpenSlot(SlotKeyPair pair, byte[]? slot, string userId, string kind, string id)
    {
        if (slot is null) return null;
        try
        {
            return MemberSlotCrypto.UnwrapFor(SlotInfo, pair, slot, SlotContext(userId, kind, id));
        }
        catch (CryptographicException)
        {
            // Wrapped to a key pair the app no longer holds (a connection's family replaced meanwhile): as none.
            return null;
        }
    }

    private static byte[] SealKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, Label, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"fetch-key:{userId}";

    private static string SlotContext(string userId, string kind, string id) => $"fetch-slot:{userId}:{kind}:{id}";

    private static string TokenContext(string tokenId) => $"oauth-fetch:{tokenId}";
}
