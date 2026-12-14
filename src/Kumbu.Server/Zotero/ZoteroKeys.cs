// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.OAuth;
using Kumbu.Server.Vaults;
using MongoDB.Driver;

namespace Kumbu.Server.Zotero;

/// <summary>Her Zotero API key and what it reaches, as Zotero answered when she connected it.</summary>
public sealed record ZoteroConnection(string ApiKey, ZoteroKey Info)
{
    /// <summary>Without the key, so that no log or exception message ever carries it.</summary>
    private bool PrintMembers(System.Text.StringBuilder builder)
    {
        builder.Append("Info = ").Append(Info);
        return true;
    }
}

/// <summary>
/// A person's Zotero connection at rest (Zotero items design §5.1), sealed as her fetch key seals her sites
/// (<see cref="FetchKeys"/>, ADR 0071, 0149, 0155): her API key under a Zotero key of its own, 32 random bytes, stored only
/// wrapped, under a key derived from her user key and in a slot on each API key and connection of hers, wrapped to the
/// app's public key that a pin of her fetch key vouches for. Its own key, never the fetch key, so that an app given Zotero
/// reaches none of her saved sites. Every app of hers gets a slot while she is connected: unlike fetching, Zotero needs no
/// switch of its own, as agents only read her library with it (§5.1). Her sessions open it with the user key and each app
/// with its own credential; nothing the server keeps on its own opens it.
/// </summary>
public sealed class ZoteroKeys(IMongoDatabase db, FetchKeys fetchKeys, ILogger<ZoteroKeys> log)
{
    private const string Label = "kumbu/v1/zotero-key";
    private const string SlotInfo = "kumbu/v1/zotero-slot";

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private IMongoCollection<ApiKeyDocument> Keys { get; } = db.GetCollection<ApiKeyDocument>(ApiKeys.CollectionName);

    private IMongoCollection<ConnectionDocument> ConnectionDocs { get; } = db.GetCollection<ConnectionDocument>(Connections.CollectionName);

    private IMongoCollection<OAuthTokenDocument> Tokens { get; } = db.GetCollection<OAuthTokenDocument>(ConnectionRevocation.TokensCollection);

    /// <summary>Keeps <paramref name="apiKey"/>, which Zotero answered with <paramref name="info"/>, under a new Zotero key,
    /// and gives each of her apps a slot of it; only while <paramref name="userKey"/> is the one in force
    /// (<see cref="CredentialsChangedException"/> otherwise). The slots of a key it replaces go.</summary>
    public async Task SetAsync(string userId, byte[] userKey, string apiKey, ZoteroKey info, CancellationToken ct)
    {
        var key = VaultCrypto.NewKey();
        try
        {
            var f = Builders<UserDocument>.Filter;
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, UserCatalog.KeyId(userKey, userId)),
                Builders<UserDocument>.Update
                    .Set(u => u.ZoteroKey, Seal(userId, userKey, key))
                    .Set(u => u.Zotero, VaultCrypto.Seal(key, JsonSerializer.SerializeToUtf8Bytes(new ZoteroConnection(apiKey, info)), Context(userId))),
                cancellationToken: ct);
            if (written.MatchedCount == 0) throw new CredentialsChangedException();
            await UnsetSlotsAsync(userId, ct);
            await GiveSlotsAsync(userId, userKey, key, ct);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    /// <summary>Forgets her Zotero connection: the key, and every slot of it.</summary>
    public async Task ClearAsync(string userId, CancellationToken ct)
    {
        await Users.UpdateOneAsync(u => u.Id == userId, Builders<UserDocument>.Update.Unset(u => u.ZoteroKey).Unset(u => u.Zotero), cancellationToken: ct);
        await UnsetSlotsAsync(userId, ct);
    }

    /// <summary>Her connection, opened with <paramref name="userKey"/>; null for none, or one that doesn't open (logged by the
    /// exception's type only).</summary>
    public async Task<ZoteroConnection?> ConnectionAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var doc = await Users.Find(u => u.Id == userId).Project(u => new { u.ZoteroKey, u.Zotero }).FirstOrDefaultAsync(ct);
        if (OpenKey(userId, userKey, doc?.ZoteroKey, out var failure) is not { } key)
        {
            if (failure is not null) log.LogWarning("The Zotero key of user {UserId} does not open: {Reason}", userId, failure);
            return null;
        }

        return Read(userId, key, doc!.Zotero);
    }

    /// <summary>Her Zotero API key, for her session.</summary>
    public async Task<string?> ForSessionAsync(string userId, byte[] userKey, CancellationToken ct) => (await ConnectionAsync(userId, userKey, ct))?.ApiKey;

    /// <summary>Her Zotero API key as this request's caller opens it: a session with the user key; an API key or a connection
    /// through its slot, with its key pair; null for every other caller, for an app without a slot, and for a slot that
    /// doesn't open.</summary>
    public async Task<string?> ForCallerAsync(RequestCaller caller, CancellationToken ct)
    {
        if (caller.User is not { } user) return null;
        if (caller.Kind == CallerKind.Session) return caller.UserKey is { } userKey ? await ForSessionAsync(user.Id, userKey, ct) : null;
        byte[]? key;
        switch (caller.Credential)
        {
            case ApiKeyCredential { Device: false } apiKey:
            {
                var slot = await Keys.Find(k => k.Id == apiKey.KeyId && k.User == user.Id && k.RevokedAt == null).Project(k => k.ZoteroSlot).FirstOrDefaultAsync(ct);
                using var pair = FetchKeys.ApiKeyPair(apiKey.KeyId, apiKey.Secret);
                key = OpenSlot(pair, slot, user.Id, FetchKeys.KeyKind, apiKey.KeyId);
                break;
            }

            case ConnectionCredential connection:
            {
                var sealedPrivate = await Tokens.Find(t => t.Id == connection.TokenId).Project(t => t.FetchPrivate).FirstOrDefaultAsync(ct);
                if (FetchKeys.OpenPrivate(connection.TokenId, connection.Secret, sealedPrivate) is not { } fetchPrivate) return null;
                var slot = await ConnectionDocs.Find(c => c.Id == connection.ConnectionId && c.User == user.Id && c.RevokedAt == null).Project(c => c.ZoteroSlot).FirstOrDefaultAsync(ct);
                using var pair = FetchKeys.PairOf(fetchPrivate);
                key = OpenSlot(pair, slot, user.Id, FetchKeys.ConnectionKind, connection.ConnectionId);
                break;
            }

            default:
                return null;
        }

        if (key is null) return null;
        var sealedConnection = await Users.Find(u => u.Id == user.Id).Project(u => u.Zotero).FirstOrDefaultAsync(ct);
        return Read(user.Id, key, sealedConnection)?.ApiKey;
    }

    /// <summary>Gives every API key and connection of hers without a slot one, where a pin of her fetch key vouches for its
    /// public key (ADR 0155): after a new key or connection, at a consent, and at her visits, for a connection whose key
    /// pair changed at a refresh that couldn't carry its slot. Never fails its caller: a failure is logged by its type,
    /// and the next visit tries again.</summary>
    public async Task SettleAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        try
        {
            var stored = await Users.Find(u => u.Id == userId).Project(u => u.ZoteroKey).FirstOrDefaultAsync(ct);
            if (OpenKey(userId, userKey, stored, out _) is not { } key) return;
            try
            {
                await GiveSlotsAsync(userId, userKey, key, ct);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(key);
            }
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning("The Zotero slots of user {UserId} weren't settled: {Exception}", userId, e.GetType().Name);
        }
    }

    private async Task GiveSlotsAsync(string userId, byte[] userKey, byte[] key, CancellationToken ct)
    {
        if (await fetchKeys.OpenAsync(userId, userKey, ct) is not { } fetchKey) return;
        var keys = await Keys.Find(k => k.User == userId && k.RevokedAt == null && k.FetchPublicKey != null && k.ZoteroSlot == null)
            .Project(k => new { k.Id, k.FetchPublicKey, k.FetchPin }).ToListAsync(ct);
        foreach (var k in keys.Where(k => FetchKeys.Vouched(fetchKey, userId, FetchKeys.KeyKind, k.Id, k.FetchPublicKey!, k.FetchPin)))
        {
            await Keys.UpdateOneAsync(
                d => d.Id == k.Id && d.FetchPublicKey == k.FetchPublicKey && d.ZoteroSlot == null,
                Builders<ApiKeyDocument>.Update.Set(d => d.ZoteroSlot, Wrap(k.FetchPublicKey!, key, userId, FetchKeys.KeyKind, k.Id)),
                cancellationToken: ct);
        }

        var connections = await ConnectionDocs.Find(c => c.User == userId && c.RevokedAt == null && c.FetchPublicKey != null && c.ZoteroSlot == null)
            .Project(c => new { c.Id, c.FetchPublicKey, c.FetchPin }).ToListAsync(ct);
        foreach (var c in connections.Where(c => FetchKeys.Vouched(fetchKey, userId, FetchKeys.ConnectionKind, c.Id, c.FetchPublicKey!, c.FetchPin)))
        {
            await ConnectionDocs.UpdateOneAsync(
                d => d.Id == c.Id && d.FetchPublicKey == c.FetchPublicKey && d.ZoteroSlot == null,
                Builders<ConnectionDocument>.Update.Set(d => d.ZoteroSlot, Wrap(c.FetchPublicKey!, key, userId, FetchKeys.ConnectionKind, c.Id)),
                cancellationToken: ct);
        }
    }

    private async Task UnsetSlotsAsync(string userId, CancellationToken ct)
    {
        await Keys.UpdateManyAsync(k => k.User == userId && k.ZoteroSlot != null, Builders<ApiKeyDocument>.Update.Unset(k => k.ZoteroSlot), cancellationToken: ct);
        await ConnectionDocs.UpdateManyAsync(c => c.User == userId && c.ZoteroSlot != null, Builders<ConnectionDocument>.Update.Unset(c => c.ZoteroSlot), cancellationToken: ct);
    }

    /// <summary>A connection's slot moved to its new public key at a token refresh that changes it (as
    /// <see cref="FetchKeys.Rewrap"/>): opened with the old private key the refresh holds, wrapped to the new one; null when
    /// it doesn't open.</summary>
    internal static byte[]? Rewrap(byte[] oldPrivate, byte[] newPrivate, byte[] slot, string userId, string connectionId)
    {
        using var old = FetchKeys.PairOf(oldPrivate);
        if (OpenSlot(old, slot, userId, FetchKeys.ConnectionKind, connectionId) is not { } key) return null;
        try
        {
            return Wrap(FetchKeys.PublicOf(newPrivate), key, userId, FetchKeys.ConnectionKind, connectionId);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    private ZoteroConnection? Read(string userId, byte[] key, byte[]? sealedConnection)
    {
        if (sealedConnection is null) return null;
        try
        {
            return JsonSerializer.Deserialize<ZoteroConnection>(VaultCrypto.Open(key, sealedConnection, Context(userId)));
        }
        catch (CryptographicException e)
        {
            log.LogWarning("The Zotero connection of user {UserId} does not open: {Reason}", userId, e.GetType().Name);
            return null;
        }
    }

    /// <summary>Her Zotero key in <paramref name="sealedKey"/>; null for none, or one that doesn't open.</summary>
    internal static byte[]? OpenKey(string userId, byte[] userKey, byte[]? sealedKey) => OpenKey(userId, userKey, sealedKey, out _);

    private static byte[]? OpenKey(string userId, byte[] userKey, byte[]? sealedKey, out string? failure)
    {
        failure = null;
        if (sealedKey is null) return null;
        try
        {
            return VaultCrypto.Open(SealKey(userId, userKey), sealedKey, KeyContext(userId));
        }
        catch (CryptographicException e)
        {
            failure = e.GetType().Name;
            return null;
        }
    }

    internal static byte[] Seal(string userId, byte[] userKey, byte[] key) => VaultCrypto.Seal(SealKey(userId, userKey), key, KeyContext(userId));

    private static byte[] Wrap(byte[] publicKey, byte[] key, string userId, string kind, string id) => FetchKeys.Wrap(SlotInfo, publicKey, key, SlotContext(userId, kind, id));

    internal static byte[]? OpenSlot(SlotKeyPair pair, byte[]? slot, string userId, string kind, string id) => FetchKeys.Unwrap(SlotInfo, pair, slot, SlotContext(userId, kind, id));

    private static byte[] SealKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, Label, Encoding.UTF8.GetBytes(userId));

    private static string KeyContext(string userId) => $"zotero-key:{userId}";

    private static string Context(string userId) => $"zotero:{userId}";

    private static string SlotContext(string userId, string kind, string id) => $"zotero-slot:{userId}:{kind}:{id}";
}
