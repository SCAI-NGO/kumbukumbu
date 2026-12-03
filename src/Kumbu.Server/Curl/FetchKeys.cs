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
/// fetch, wrapped to that app's P-256 public key with the member slots' DHKEM. An API key's key pair is derived from the key;
/// a connection's private key is carried in its token records (<see cref="OAuthTokens"/>). So her sessions open it with the
/// user key and each app with its own credential, and nothing the server keeps on its own opens it.
/// </summary>
public sealed class FetchKeys(IMongoDatabase db, FetchSites sites, IOptions<KumbuOptions> options, ILogger<FetchKeys> log)
{
    private const string Label = "kumbu/v1/fetch-key";
    private const string SlotInfo = "kumbu/v1/fetch-slot";
    private const string ApiKeyLabel = "kumbu/v1/api-key-fetch";
    private const string TokenLabel = "kumbu/v1/oauth-fetch";
    private const string KeyKind = "key";
    private const string ConnectionKind = "connection";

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
    /// A fetch key that doesn't open (only after tampering with the database) is replaced, and every slot of the old one goes.</summary>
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
    /// open. An API key from before 1.0.0 leaves its public key here, at its first fetch, for the next settling to wrap
    /// its slot to (design §2 #7).
    /// </summary>
    public async Task<byte[]?> ForCallerAsync(RequestCaller caller, CancellationToken ct)
    {
        if (caller.User is not { } user) return null;
        if (caller.Kind == CallerKind.Session) return caller.UserKey is { } userKey ? await OpenAsync(user.Id, userKey, ct) : null;
        switch (caller.Credential)
        {
            case ApiKeyCredential { Device: false } key:
            {
                var doc = await Keys.Find(k => k.Id == key.KeyId && k.User == user.Id && k.RevokedAt == null).Project(k => new { k.FetchPublicKey, k.FetchSlot }).FirstOrDefaultAsync(ct);
                if (doc is null) return null;
                using var pair = ApiKeyPair(key.KeyId, key.Secret);
                if (doc.FetchPublicKey is null)
                {
                    await Keys.UpdateOneAsync(
                        k => k.Id == key.KeyId && k.FetchPublicKey == null,
                        Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, MemberSlotCrypto.PublicOf(pair)),
                        cancellationToken: ct);
                }

                return OpenSlot(pair, doc.FetchSlot, user.Id, KeyKind, key.KeyId);
            }

            case ConnectionCredential connection:
            {
                var sealedPrivate = await Tokens.Find(t => t.Id == connection.TokenId).Project(t => t.FetchPrivate).FirstOrDefaultAsync(ct);
                if (OpenPrivate(connection.TokenId, connection.Secret, sealedPrivate) is not { } scalar) return null;
                var slot = await ConnectionDocs.Find(c => c.Id == connection.ConnectionId && c.User == user.Id && c.RevokedAt == null).Project(c => c.FetchSlot).FirstOrDefaultAsync(ct);
                using var pair = MemberSlotCrypto.FromPrivate(scalar);
                return OpenSlot(pair, slot, user.Id, ConnectionKind, connection.ConnectionId);
            }

            default:
                return null;
        }
    }

    /// <summary>
    /// Brings her fetch keys up to date in a session (design §2 #5, §4): the preview's sites move under her fetch key
    /// (made for them), and every API key and connection of hers that may fetch and whose public key is known, but has no
    /// slot, gets one. Returns her fetch key, null if she has none. Never fails its caller, a sign-in among them: a failure
    /// is logged by its type, and the next visit tries again.
    /// </summary>
    public async Task<byte[]?> SettleAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        if (!options.Value.Curl.Enabled) return null;
        try
        {
            var key = await OpenAsync(userId, userKey, ct);
            var preview = await Users.Find(u => u.Id == userId && u.PreviewFetchSites != null && u.FetchSitesSealed == null).AnyAsync(ct);
            if (preview && await sites.MoveAsync(userId, key ??= await EnsureAsync(userId, userKey, ct), ct))
                log.LogInformation("The fetch sites of user {UserId} moved under her fetch key", userId);
            if (key is null) return null;

            var keys = await Keys.Find(k => k.User == userId && k.RevokedAt == null && k.MayFetch && k.FetchPublicKey != null && k.FetchSlot == null)
                .Project(k => new { k.Id, k.FetchPublicKey }).ToListAsync(ct);
            foreach (var k in keys)
            {
                await Keys.UpdateOneAsync(
                    d => d.Id == k.Id && d.MayFetch && d.FetchPublicKey == k.FetchPublicKey && d.FetchSlot == null,
                    Builders<ApiKeyDocument>.Update.Set(d => d.FetchSlot, Wrap(k.FetchPublicKey!, key, userId, KeyKind, k.Id)),
                    cancellationToken: ct);
            }

            var connections = await ConnectionDocs.Find(c => c.User == userId && c.RevokedAt == null && c.MayFetch && c.FetchPublicKey != null && c.FetchSlot == null)
                .Project(c => new { c.Id, c.FetchPublicKey }).ToListAsync(ct);
            foreach (var c in connections)
            {
                await ConnectionDocs.UpdateOneAsync(
                    d => d.Id == c.Id && d.MayFetch && d.FetchPublicKey == c.FetchPublicKey && d.FetchSlot == null,
                    Builders<ConnectionDocument>.Update.Set(d => d.FetchSlot, Wrap(c.FetchPublicKey!, key, userId, ConnectionKind, c.Id)),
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

    /// <summary>The key pair of an API key, derived from it: HKDF with its id as salt, read as a P-256 scalar, derived again
    /// with a counter in the label in the rare case (below 2⁻³²) that it isn't one.</summary>
    internal static ECDiffieHellman ApiKeyPair(string keyId, string apiKey)
    {
        var salt = Encoding.UTF8.GetBytes(keyId);
        for (var i = 0; ; i++)
        {
            var scalar = VaultCrypto.Derive(apiKey, i == 0 ? ApiKeyLabel : $"{ApiKeyLabel}/{i}", salt);
            if (MemberSlotCrypto.IsScalar(scalar)) return MemberSlotCrypto.FromPrivate(scalar);
        }
    }

    /// <summary>The public key of an API key's key pair, for its record at creation.</summary>
    internal static byte[] ApiKeyPublic(string keyId, string apiKey)
    {
        using var pair = ApiKeyPair(keyId, apiKey);
        return MemberSlotCrypto.PublicOf(pair);
    }

    /// <summary>A connection's private key sealed under one of its tokens, for that token's record.</summary>
    internal static byte[] SealPrivate(string tokenId, string token, byte[] scalar) =>
        VaultCrypto.Seal(VaultCrypto.Derive(token, TokenLabel, Encoding.UTF8.GetBytes(tokenId)), scalar, TokenContext(tokenId));

    /// <summary>The private key a token's record carries; null for none (a token from before 1.0.0) or one that doesn't open.</summary>
    internal static byte[]? OpenPrivate(string tokenId, string token, byte[]? sealedPrivate)
    {
        if (sealedPrivate is null) return null;
        try
        {
            var scalar = VaultCrypto.Open(VaultCrypto.Derive(token, TokenLabel, Encoding.UTF8.GetBytes(tokenId)), sealedPrivate, TokenContext(tokenId));
            return MemberSlotCrypto.IsScalar(scalar) ? scalar : null;
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    /// <summary>The public key of a private scalar.</summary>
    internal static byte[] PublicOf(byte[] scalar)
    {
        using var pair = MemberSlotCrypto.FromPrivate(scalar);
        return MemberSlotCrypto.PublicOf(pair);
    }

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

    internal static byte[] Wrap(byte[] publicKey, byte[] fetchKey, string userId, string kind, string id) =>
        MemberSlotCrypto.WrapFor(SlotInfo, publicKey, fetchKey, SlotContext(userId, kind, id));

    private static byte[]? OpenSlot(ECDiffieHellman pair, byte[]? slot, string userId, string kind, string id)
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
