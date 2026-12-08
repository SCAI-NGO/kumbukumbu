// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Notes;

/// <summary>
/// The cursors of <c>history &lt;folder&gt; --since last</c> (ADR 0129), collection <c>history_cursors</c>: per API key,
/// connection or WebDAV share and path, the time of its previous call. A path is stored as its keyed id in the vault
/// (<see cref="UnlockedVault.PathId"/>), the root as <c>/</c>: nothing names a note or folder. A re-keyed vault's ids
/// change, so its cursors start again. Sessions and the dev token keep none.
/// </summary>
internal sealed class HistoryCursors(IMongoDatabase db, RequestCaller caller, EncryptedNoteStore store) : IHistoryCursors
{
    public const string CollectionName = "history_cursors";

    private static FilterDefinitionBuilder<HistoryCursorDocument> F => Builders<HistoryCursorDocument>.Filter;

    private IMongoCollection<HistoryCursorDocument> Docs => db.GetCollection<HistoryCursorDocument>(CollectionName);

    private static bool _ready;

    public async Task<HistoryCursor> MoveAsync(VaultPath path, DateTime now, CancellationToken ct)
    {
        if (caller.Kind is not (CallerKind.ApiKey or CallerKind.Connection or CallerKind.DavShare) || caller.User is null || caller.Reference.Id is not { } credential)
        {
            return new HistoryCursor(false, null);
        }

        string? vault = null;
        var scope = "/";
        if (!path.IsRoot)
        {
            // The command checked that the path is below a vault the caller has.
            var access = (await store.UsedVaultsAsync(path, ct)).First();
            vault = access.Vault.Id;
            scope = Convert.ToBase64String(access.Vault.PathId(access.ToVault(path)));
        }

        await EnsureReadyAsync(ct);
        var previous = await Docs.FindOneAndUpdateAsync(
            F.Eq(d => d.Credential, credential) & F.Eq(d => d.Vault, vault) & F.Eq(d => d.Scope, scope),
            Builders<HistoryCursorDocument>.Update.Set(d => d.At, now).SetOnInsert(d => d.User, caller.User.Id),
            new FindOneAndUpdateOptions<HistoryCursorDocument> { IsUpsert = true, ReturnDocument = ReturnDocument.Before },
            ct);
        return new HistoryCursor(true, previous?.At);
    }

    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var keys = Builders<HistoryCursorDocument>.IndexKeys;
        await Docs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<HistoryCursorDocument>(keys.Ascending(d => d.Credential).Ascending(d => d.Vault).Ascending(d => d.Scope), new CreateIndexOptions { Unique = true }),
                new CreateIndexModel<HistoryCursorDocument>(keys.Ascending(d => d.User)),
                new CreateIndexModel<HistoryCursorDocument>(keys.Ascending(d => d.Vault)),
                // A cursor untouched for a year is forgotten: the next call is a first one.
                new CreateIndexModel<HistoryCursorDocument>(keys.Ascending(d => d.At), new CreateIndexOptions { ExpireAfter = TimeSpan.FromDays(365) }),
            ],
            ct);
        _ready = true;
    }

    /// <summary>For the deletion of an account, in its transaction.</summary>
    internal static Task DeleteOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct) =>
        db.GetCollection<HistoryCursorDocument>(CollectionName).DeleteManyAsync(s, F.Eq(d => d.User, userId), cancellationToken: ct);

    /// <summary>For the deletion of vaults, in its transaction.</summary>
    internal static Task DeleteOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct) =>
        db.GetCollection<HistoryCursorDocument>(CollectionName).DeleteManyAsync(s, F.In(d => d.Vault, vaultIds), cancellationToken: ct);
}

[BsonIgnoreExtraElements]
internal sealed class HistoryCursorDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    /// <summary>The API key's, connection's or WebDAV share's id.</summary>
    [BsonElement("credential")]
    public string Credential { get; set; } = "";

    /// <summary>The vault's id; null for the root.</summary>
    [BsonElement("vault")]
    public string? Vault { get; set; }

    [BsonElement("scope")]
    public string Scope { get; set; } = "";

    [BsonElement("at")]
    public DateTime At { get; set; }
}
