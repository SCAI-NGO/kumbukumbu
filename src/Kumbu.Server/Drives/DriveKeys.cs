// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using MongoDB.Driver;

namespace Kumbu.Server.Drives;

/// <summary>One of a person's keys for kept versions and the record, by its id, which is stored in the clear beside what it
/// seals.</summary>
internal sealed record DriveKey(string Id, byte[] Key)
{
    public override string ToString() => $"DriveKey {{ Id = {Id} }}";
}

/// <summary>A person's keys for kept versions and the record, the newest last, which seals all that comes.</summary>
internal sealed class DriveKeyring(IReadOnlyList<DriveKey> keys, byte[]? stored = null)
{
    /// <summary>The list as the user document holds it: what is sealed under it is written only while it is there.</summary>
    public byte[]? Stored { get; } = stored;

    public IReadOnlyList<DriveKey> Keys { get; } = keys;

    public DriveKey Current => Keys[^1];

    public byte[]? Find(string id) => Keys.FirstOrDefault(k => k.Id == id)?.Key;
}

/// <summary>The keys don't open. What they sealed can't be read, and nothing new is written: a fresh list would lose the
/// kept versions for good.</summary>
public sealed class DriveKeysUnreadableException() : Exception("The key of your kept versions doesn't open, so Kumbu² changes nothing on your drives.");

/// <summary>
/// The keys of a person's kept versions and of the record of writes (writing to drives design §7, ADR 0211): random, not a
/// drive's, so they outlive every drive; a list sealed on the user document under a key derived from the user key, which
/// only a web session holds. A rotation of the user key seals the list again and adds a key for all that comes
/// (<see cref="Rotated"/>). A list that doesn't open is never replaced.
/// </summary>
public sealed class DriveKeys(IMongoDatabase db)
{
    private const string Label = "kumbu/v1/drive-keys";
    private const int Attempts = 3;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users").WithWriteConcern(WriteConcern.WMajority);

    /// <summary>The person's keys, none before the first write.</summary>
    internal async Task<DriveKeyring> ReadAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var stored = await Users.Find(u => u.Id == userId).Project(u => u.DriveKeys).FirstOrDefaultAsync(ct);
        return stored is null ? new DriveKeyring([]) : Open(userId, userKey, stored) ?? throw new DriveKeysUnreadableException();
    }

    /// <summary>The person's keys with at least one to seal with, made now if there is none; only under the user key in force
    /// (<see cref="CredentialsChangedException"/> if not).</summary>
    internal async Task<DriveKeyring> ForWritingAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var f = Builders<UserDocument>.Filter;
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            var ring = await ReadAsync(userId, userKey, ct);
            if (ring.Keys.Count > 0) return ring;
            ring = new DriveKeyring([NewKey()]);
            ring = new DriveKeyring(ring.Keys, Seal(userId, userKey, ring));
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, UserCatalog.KeyId(userKey, userId)) & f.Eq(u => u.DriveKeys, null),
                Builders<UserDocument>.Update.Set(u => u.DriveKeys, ring.Stored),
                cancellationToken: ct);
            if (written.MatchedCount == 1) return ring;
        }

        throw new CredentialsChangedException();
    }

    /// <summary>A new <see cref="UserDocument.DriveTurn"/>.</summary>
    internal static byte[] NewTurn() => RandomNumberGenerator.GetBytes(8);

    /// <summary>In the transaction that writes something sealed under <paramref name="ring"/>: the user document, touched, so that the write
    /// conflicts with the account's deletion and any change of the user key, the keys or the days kept, and only while the
    /// user key and this very list are in force; else what is sealed would open for nobody.</summary>
    internal static async Task<UserDocument> InForceAsync(IMongoDatabase db, IClientSessionHandle s, DriveOwner owner, DriveKeyring ring, CancellationToken ct)
    {
        var f = Builders<UserDocument>.Filter;
        return await db.GetCollection<UserDocument>("users").FindOneAndUpdateAsync(
            s, f.Eq(u => u.Id, owner.UserId) & f.Eq(u => u.KeyId, UserCatalog.KeyId(owner.UserKey, owner.UserId)) & f.Eq(u => u.DriveKeys, ring.Stored),
            Builders<UserDocument>.Update.Set(u => u.DriveTurn, NewTurn()), cancellationToken: ct) ?? throw new CredentialsChangedException();
    }

    /// <summary>The list for a new user key: its keys and a new one, sealed under it; null if it doesn't open.</summary>
    internal static byte[]? Rotated(string userId, byte[] oldUserKey, byte[] newUserKey, byte[] stored) =>
        Open(userId, oldUserKey, stored) is { } ring ? Seal(userId, newUserKey, new DriveKeyring([.. ring.Keys, NewKey()])) : null;

    internal static DriveKeyring? Open(string userId, byte[] userKey, byte[] stored)
    {
        try
        {
            var keys = JsonSerializer.Deserialize<DriveKey[]>(VaultCrypto.Open(SealingKey(userId, userKey), stored, Context(userId)));
            return keys is { Length: > 0 } ? new DriveKeyring(keys, stored) : null;
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    private static byte[] Seal(string userId, byte[] userKey, DriveKeyring ring) =>
        VaultCrypto.Seal(SealingKey(userId, userKey), JsonSerializer.SerializeToUtf8Bytes(ring.Keys), Context(userId));

    private static DriveKey NewKey() => new(Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8)), VaultCrypto.NewKey());

    private static byte[] SealingKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, Label, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"drive-keys:{userId}";
}
