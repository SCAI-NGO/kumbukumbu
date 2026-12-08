// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Kumbu.Core.Crypto;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>A watched note (<see cref="Watches.Note"/>) or folder (<see cref="Watches.Folder"/>) of one vault, by its path
/// inside the vault (<c>projects/plan.md</c>, <c>projects</c>). <c>Seen</c>: changes up to then are seen. A folder's
/// <c>NotesSeen</c>: its notes seen one by one since, by their path inside the vault.</summary>
public sealed record Watch(
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("path")] string Path,
    [property: JsonPropertyName("seen")] DateTime Seen,
    [property: JsonPropertyName("notesSeen"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Dictionary<string, DateTime>? NotesSeen = null);

/// <summary>
/// What a person watches (ADR 0139), collection <c>watches</c>: one document per person and vault, the vault's id in the
/// clear and the watches sealed under a key derived from her user key, as her favourites are (<see cref="Favourites"/>).
/// Personal, so never in the vault's Markdown, and nothing in the database names a note. After a rotation of the user key
/// they no longer open and are gone.
/// </summary>
public sealed class Watches(IMongoDatabase db, ILogger<Watches> log)
{
    public const string CollectionName = "watches";
    public const string Note = "note";
    public const string Folder = "folder";

    /// <summary>How many a person watches in one vault: a watch is read on every look at What's on.</summary>
    public const int Cap = 50;

    /// <summary>How many notes of a folder are remembered as seen one by one; the oldest go first.</summary>
    internal const int NotesSeenCap = 500;

    private const string SealedLabel = "kumbu/v1/watches";

    private static FilterDefinitionBuilder<WatchesDocument> F => Builders<WatchesDocument>.Filter;

    private IMongoCollection<WatchesDocument> Docs => db.GetCollection<WatchesDocument>(CollectionName);

    private static bool _ready;

    /// <summary>The vaults she watches anything in, by id.</summary>
    public async Task<IReadOnlyList<string>> VaultsAsync(string userId, CancellationToken ct) =>
        await Docs.Find(F.Eq(d => d.User, userId)).Project(d => d.Vault).ToListAsync(ct);

    /// <summary>Her watches in <paramref name="vaultId"/>; none when they don't open (logged).</summary>
    public async Task<IReadOnlyList<Watch>> ReadAsync(string userId, byte[] userKey, string vaultId, CancellationToken ct)
    {
        var doc = await Docs.Find(F.Eq(d => d.User, userId) & F.Eq(d => d.Vault, vaultId)).FirstOrDefaultAsync(ct);
        return doc is null ? [] : Open(userId, userKey, vaultId, doc.Sealed);
    }

    /// <summary>
    /// Changes her watches in <paramref name="vaultId"/> by <paramref name="change"/>, which may be called again when another
    /// request wrote in between. An empty list removes the document. Answers the list as written. More than <see cref="Cap"/>
    /// throws <see cref="WatchesFullException"/>.
    /// </summary>
    public async Task<IReadOnlyList<Watch>> UpdateAsync(
        string userId, byte[] userKey, string vaultId, Func<List<Watch>, List<Watch>> change, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var filter = F.Eq(d => d.User, userId) & F.Eq(d => d.Vault, vaultId);
        for (var attempt = 0; ; attempt++)
        {
            var doc = await Docs.Find(filter).FirstOrDefaultAsync(ct);
            var before = doc is null ? [] : Open(userId, userKey, vaultId, doc.Sealed);
            var after = change([.. before]);
            if (after.Count > Cap) throw new WatchesFullException();
            if (doc is null && after.Count == 0) return after;

            bool written;
            if (after.Count == 0)
            {
                written = (await Docs.DeleteOneAsync(filter & F.Eq(d => d.Revision, doc!.Revision), ct)).DeletedCount == 1;
            }
            else if (doc is null)
            {
                try
                {
                    await Docs.InsertOneAsync(new WatchesDocument { User = userId, Vault = vaultId, Sealed = Seal(userId, userKey, vaultId, after), Revision = 1 }, cancellationToken: ct);
                    written = true;
                }
                catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
                {
                    written = false;
                }
            }
            else
            {
                written = (await Docs.UpdateOneAsync(
                    filter & F.Eq(d => d.Revision, doc.Revision),
                    Builders<WatchesDocument>.Update.Set(d => d.Sealed, Seal(userId, userKey, vaultId, after)).Inc(d => d.Revision, 1),
                    cancellationToken: ct)).ModifiedCount == 1;
            }

            if (written) return after;
            if (attempt == 4) throw new WatchesConflictException();
        }
    }

    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var keys = Builders<WatchesDocument>.IndexKeys;
        await Docs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<WatchesDocument>(keys.Ascending(d => d.User).Ascending(d => d.Vault), new CreateIndexOptions { Unique = true }),
                new CreateIndexModel<WatchesDocument>(keys.Ascending(d => d.Vault)),
            ],
            ct);
        _ready = true;
    }

    private List<Watch> Open(string userId, byte[] userKey, string vaultId, byte[] sealedList)
    {
        try
        {
            if (JsonSerializer.Deserialize<List<Watch>>(VaultCrypto.Open(Key(userId, userKey), sealedList, Context(userId, vaultId))) is { } list
                && list.All(w => w is not null))
                return list;
            log.LogWarning("The watches of user {UserId} do not open: {Reason}; they are gone", userId, nameof(JsonException));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            log.LogWarning("The watches of user {UserId} do not open: {Reason}; they are gone", userId, e.GetType().Name);
        }

        return [];
    }

    private static byte[] Seal(string userId, byte[] userKey, string vaultId, List<Watch> watches) =>
        VaultCrypto.Seal(Key(userId, userKey), JsonSerializer.SerializeToUtf8Bytes(watches), Context(userId, vaultId));

    private static byte[] Key(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, SealedLabel, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId, string vaultId) => $"watches:{userId}:{vaultId}";

    /// <summary>For the deletion of an account, in its transaction.</summary>
    internal static Task DeleteOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct) =>
        db.GetCollection<WatchesDocument>(CollectionName).DeleteManyAsync(s, F.Eq(d => d.User, userId), cancellationToken: ct);

    /// <summary>For the deletion of vaults, in its transaction.</summary>
    internal static Task DeleteOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct) =>
        db.GetCollection<WatchesDocument>(CollectionName).DeleteManyAsync(s, F.In(d => d.Vault, vaultIds), cancellationToken: ct);
}

[BsonIgnoreExtraElements]
internal sealed class WatchesDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("sealed")]
    public byte[] Sealed { get; set; } = [];

    /// <summary>For compare-and-swap: a note opened in two tabs at once marks it seen in both.</summary>
    [BsonElement("rev")]
    public long Revision { get; set; }
}

/// <summary>A write would keep more than <see cref="Watches.Cap"/> watches in a vault; nothing was written.</summary>
public sealed class WatchesFullException() : Exception($"You watch {Watches.Cap} notes and folders in this vault already; stop watching one first.");

/// <summary>The watches kept changing while being written; nothing was written.</summary>
public sealed class WatchesConflictException() : Exception("Your watches changed elsewhere; try again.");
