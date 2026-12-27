// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Encodings.Web;
using System.Text.Json;
using Kumbu.Core.Notes;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Vaults;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Proposals;

/// <summary>The states of a proposal (ADR 0171): open until a person approves or rejects it, the agent withdraws it, or it expires.</summary>
public static class ProposalStates
{
    public const string Open = "open";
    public const string Approved = "approved";
    public const string Rejected = "rejected";
    public const string Withdrawn = "withdrawn";
    public const string Expired = "expired";
}

/// <summary>
/// An agent's proposal (collection <c>proposals</c>, ADR 0171). In the clear only what MongoDB and the lists need: whose it
/// is (the user and the credential), the vault's id, its state, how many notes, the times. Its content (the agent's name,
/// its writer in the vault, and the notes with their paths) is sealed under the vault key while it is open, and deleted
/// once it isn't. Gone at <see cref="DeleteAt"/> (a TTL index).
/// </summary>
[BsonIgnoreExtraElements]
public sealed class ProposalDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    /// <summary><c>key:{id}</c> or <c>connection:{id}</c>: the agent's own proposals are those of its credential.</summary>
    [BsonElement("credential")]
    public string Credential { get; set; } = "";

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("state")]
    public string State { get; set; } = ProposalStates.Open;

    [BsonElement("notes")]
    public int Notes { get; set; }

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; }

    [BsonElement("updatedAt")]
    public DateTime UpdatedAt { get; set; }

    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }

    [BsonElement("deleteAt")]
    public DateTime DeleteAt { get; set; }

    /// <summary>Raised on every write, for compare-and-swap.</summary>
    [BsonElement("rev")]
    public long Revision { get; set; }

    [BsonElement("blob"), BsonIgnoreIfNull]
    public byte[]? Blob { get; set; }
}

/// <summary>One note of a proposal as it is sealed: its path as the vault stores it (never a member's alias). With
/// <see cref="Source"/>, an external note the agent added or updated (external notes design §7): fetched when proposed,
/// its content composed from it, and written by the source when approved; an article's update also with
/// <see cref="BaseFull"/>, the <see cref="ArticleNote.FullVersion"/> it was based on (null in a proposal sealed before that was kept).</summary>
public sealed record SealedProposalNote(string Path, string? BaseVersion, string? BaseContent, string Content, string? Message, NoteSource? Source = null, string? BaseFull = null)
{
    /// <summary>Whether <paramref name="current"/> isn't the state any more this change was based on.</summary>
    public bool IsStale(StoredNote current) =>
        BaseVersion is not null && (current.Version != BaseVersion || (BaseFull is not null && ArticleNote.FullVersion(current) != BaseFull));
}

/// <summary>
/// What a proposal seals: the agent's name, as its person knows it; the writer label and reference its writes carry in
/// the vault (as the agent's caller had them), which an approval writes under; and its notes.
/// </summary>
public sealed record ProposalContent(string Agent, string WriterLabel, bool RefOwner, string RefKind, string? RefId, string? RefWriter, IReadOnlyList<SealedProposalNote> Notes)
{
    public WriterRef Reference => RefOwner ? WriterRef.ForOwner(RefKind, RefId) : WriterRef.ForMember(RefWriter!, RefKind);
}

/// <summary>A proposal changed by someone else between reading and writing it: the call is tried again.</summary>
public sealed class ProposalConflictException() : Exception("The proposal changed meanwhile.");

/// <summary>The agents' proposals (ADR 0171): kept sealed, listed only for their person and their agent, deleted when decided or expired.</summary>
public sealed class Proposals(IMongoDatabase db, TimeProvider time)
{
    public const string CollectionName = "proposals";

    /// <summary>The HKDF purpose of the key a proposal is sealed under, derived from the vault key.</summary>
    public const string Purpose = "kumbu/v1/proposals";

    /// <summary>A proposal is deleted this long after it was made, unless decided before.</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(7);

    /// <summary>How long a decided proposal's state stays, without its content, for the agent to see.</summary>
    public static readonly TimeSpan DecidedKept = TimeSpan.FromDays(7);

    /// <summary>The most notes one proposal holds: a person reviews each, and a sealed document stays well below MongoDB's 16 MB.</summary>
    public const int MaxNotes = 50;

    /// <summary>The most a proposal's content takes, as serialised before sealing: an external note brings its text in
    /// every stored language, and a sealed document stays below MongoDB's 16 MB.</summary>
    public const int MaxBytes = 12 * 1024 * 1024;

    /// <summary>A proposal's content as it is sealed, and measured against <see cref="MaxBytes"/>: with its text as UTF-8,
    /// not escaped as for HTML, which writes a Cyrillic or CJK letter in six bytes rather than two or three and would refuse
    /// such an article within the store's limits. The blob is sealed and read back as JSON, never put into a page; the
    /// default encoder's blobs read the same.</summary>
    internal static byte[] Serialised(ProposalContent content) => JsonSerializer.SerializeToUtf8Bytes(content, Sealing);

    private static readonly JsonSerializerOptions Sealing = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>The most open proposals one credential has at once: an agent that runs away fills nobody's database.</summary>
    public const int MaxOpen = 20;

    /// <summary>The most open proposals one person has at once, of all her keys and connections: keys are many, and her
    /// open proposals are stored outside her storage quota.</summary>
    public const int MaxOpenOfPerson = 50;

    /// <summary>The most content one person's open proposals hold together, of all her keys and connections.</summary>
    public const long MaxBytesOfPerson = 64L * 1024 * 1024;

    /// <summary>What an agent is told when its person's open proposals are at <see cref="MaxOpenOfPerson"/> or
    /// <see cref="MaxBytesOfPerson"/>.</summary>
    internal const string PersonFull =
        "Too many changes are waiting for your user's approval already, from all of her agents: ask your user to look at them first (sh untrusted ls)";

    /// <summary>An open proposal TTL-deleted this long after it expired, should nothing have read it meanwhile.</summary>
    private static readonly TimeSpan Backstop = TimeSpan.FromDays(1);

    private bool _ready;

    internal IMongoCollection<ProposalDocument> Docs => db.GetCollection<ProposalDocument>(CollectionName);

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    private static string Aad(ProposalDocument doc) => $"proposal:{doc.Vault}:{doc.Id}";

    internal async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var keys = Builders<ProposalDocument>.IndexKeys;
        await Docs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<ProposalDocument>(keys.Ascending(d => d.User).Ascending(d => d.State)),
                new CreateIndexModel<ProposalDocument>(keys.Ascending(d => d.Credential).Ascending(d => d.Vault).Ascending(d => d.State)),
                new CreateIndexModel<ProposalDocument>(keys.Ascending(d => d.DeleteAt), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
            ],
            ct);
        _ready = true;
    }

    public static ProposalContent Open(UnlockedVault vault, ProposalDocument doc) =>
        JsonSerializer.Deserialize<ProposalContent>(vault.OpenProposal(doc.Blob ?? throw new InvalidOperationException("A decided proposal has no content"), Aad(doc)))!;

    /// <summary>Open proposals past their time become expired: their content goes now.</summary>
    private async Task ExpireDueAsync(FilterDefinition<ProposalDocument> scope, CancellationToken ct)
    {
        var f = Builders<ProposalDocument>.Filter;
        var now = Now;
        await Docs.UpdateManyAsync(
            scope & f.Eq(d => d.State, ProposalStates.Open) & f.Lte(d => d.ExpiresAt, now),
            Builders<ProposalDocument>.Update.Set(d => d.State, ProposalStates.Expired).Unset(d => d.Blob).Set(d => d.DeleteAt, now + DecidedKept).Inc(d => d.Revision, 1),
            cancellationToken: ct);
    }

    /// <summary>The open proposal a write of this credential into this vault joins now: one added to within the agent
    /// changeset's idle time (<see cref="Changeset.Idle"/>); null if a new one starts.</summary>
    internal async Task<ProposalDocument?> JoinableAsync(string credential, string vaultId, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        await ExpireDueAsync(f.Eq(d => d.Credential, credential), ct);
        return await Docs.Find(
                f.Eq(d => d.Credential, credential) & f.Eq(d => d.Vault, vaultId) & f.Eq(d => d.State, ProposalStates.Open)
                & f.Gte(d => d.UpdatedAt, Now - Changeset.Idle))
            .SortByDescending(d => d.UpdatedAt).FirstOrDefaultAsync(ct);
    }

    /// <summary>How many open proposals <paramref name="credential"/> has.</summary>
    internal async Task<long> OpenCountAsync(string credential, CancellationToken ct) =>
        await Docs.CountDocumentsAsync(d => d.Credential == credential && d.State == ProposalStates.Open, cancellationToken: ct);

    /// <summary>Whether the open proposals of <paramref name="person"/>, with <paramref name="current"/> (a new one if null)
    /// holding <paramref name="bytes"/>, stay within <see cref="MaxOpenOfPerson"/> and <see cref="MaxBytesOfPerson"/>.</summary>
    internal async Task<bool> WithinPersonAsync(string person, ProposalDocument? current, long bytes, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        await ExpireDueAsync(f.Eq(d => d.User, person), ct);
        var others = f.Eq(d => d.User, person) & f.Eq(d => d.State, ProposalStates.Open);
        if (current is not null) others &= f.Ne(d => d.Id, current.Id);
        var total = await Docs.Aggregate().Match(others)
            .Group(new BsonDocument
            {
                { "_id", BsonNull.Value },
                { "count", new BsonDocument("$sum", 1) },
                { "bytes", new BsonDocument("$sum", new BsonDocument("$binarySize", "$blob")) },
            })
            .FirstOrDefaultAsync(ct);
        return (total?["count"].ToInt32() ?? 0) < MaxOpenOfPerson && (total?["bytes"].ToInt64() ?? 0) + bytes <= MaxBytesOfPerson;
    }

    /// <summary>Stores <paramref name="content"/> as a new proposal (<paramref name="current"/> null), or in place of the
    /// content of <paramref name="current"/> if it is still as read. Returns the stored document.</summary>
    internal async Task<ProposalDocument> SaveAsync(
        ProposalDocument? current, string user, string credential, UnlockedVault vault, ProposalContent content, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var now = Now;
        var doc = current ?? new ProposalDocument
        {
            Id = ObjectId.GenerateNewId(),
            User = user,
            Credential = credential,
            Vault = vault.Id,
            CreatedAt = now,
            ExpiresAt = now + Lifetime,
            DeleteAt = now + Lifetime + Backstop,
        };
        var blob = vault.SealProposal(Serialised(content), Aad(doc));
        if (current is null)
        {
            doc.UpdatedAt = now;
            doc.Notes = content.Notes.Count;
            doc.Blob = blob;
            await Docs.InsertOneAsync(doc, cancellationToken: ct);
            return doc;
        }

        var f = Builders<ProposalDocument>.Filter;
        var result = await Docs.UpdateOneAsync(
            f.Eq(d => d.Id, doc.Id) & f.Eq(d => d.Revision, doc.Revision) & f.Eq(d => d.State, ProposalStates.Open),
            Builders<ProposalDocument>.Update.Set(d => d.Blob, blob).Set(d => d.Notes, content.Notes.Count).Set(d => d.UpdatedAt, now).Inc(d => d.Revision, 1),
            cancellationToken: ct);
        if (result.MatchedCount != 1) throw new ProposalConflictException();
        doc.Blob = blob;
        doc.Notes = content.Notes.Count;
        doc.UpdatedAt = now;
        doc.Revision++;
        return doc;
    }

    /// <summary>The open proposals of <paramref name="user"/>, newest first.</summary>
    internal async Task<IReadOnlyList<ProposalDocument>> OpenOfUserAsync(string user, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        await ExpireDueAsync(f.Eq(d => d.User, user), ct);
        return await Docs.Find(f.Eq(d => d.User, user) & f.Eq(d => d.State, ProposalStates.Open)).SortByDescending(d => d.UpdatedAt).ToListAsync(ct);
    }

    /// <summary>The vault of each open proposal of <paramref name="user"/>: a count needs none of their contents.</summary>
    internal async Task<IReadOnlyList<string>> OpenVaultsOfUserAsync(string user, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        await ExpireDueAsync(f.Eq(d => d.User, user), ct);
        return await Docs.Find(f.Eq(d => d.User, user) & f.Eq(d => d.State, ProposalStates.Open)).Project(d => d.Vault).ToListAsync(ct);
    }

    /// <summary>One open proposal of <paramref name="user"/>; null for one of someone else, as for one that doesn't exist.</summary>
    internal async Task<ProposalDocument?> OpenOfUserAsync(string user, string id, CancellationToken ct)
    {
        if (!ObjectId.TryParse(id, out var oid)) return null;
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        await ExpireDueAsync(f.Eq(d => d.Id, oid), ct);
        return await Docs.Find(f.Eq(d => d.Id, oid) & f.Eq(d => d.User, user) & f.Eq(d => d.State, ProposalStates.Open)).FirstOrDefaultAsync(ct);
    }

    /// <summary>The proposals of <paramref name="credential"/>: open ones first, then the decided ones still kept, newest first.</summary>
    internal async Task<IReadOnlyList<ProposalDocument>> OfCredentialAsync(string credential, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        await ExpireDueAsync(f.Eq(d => d.Credential, credential), ct);
        var open = await Docs.Find(f.Eq(d => d.Credential, credential) & f.Eq(d => d.State, ProposalStates.Open)).SortByDescending(d => d.UpdatedAt).ToListAsync(ct);
        var decided = await Docs.Find(f.Eq(d => d.Credential, credential) & f.Ne(d => d.State, ProposalStates.Open)).SortByDescending(d => d.UpdatedAt).Limit(200).ToListAsync(ct);
        return [.. open, .. decided];
    }

    /// <summary>Moves an open proposal to <paramref name="state"/> and deletes its content; false if it wasn't open (or
    /// not as read, given <paramref name="revision"/>). Only the given user's, or the given credential's.</summary>
    internal async Task<bool> DecideAsync(ObjectId id, string state, CancellationToken ct, string? user = null, string? credential = null, long? revision = null)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        var filter = f.Eq(d => d.Id, id) & f.Eq(d => d.State, ProposalStates.Open);
        if (user is not null) filter &= f.Eq(d => d.User, user);
        if (credential is not null) filter &= f.Eq(d => d.Credential, credential);
        if (user is null && credential is null) throw new ArgumentException("A decision is the person's or the agent's");
        if (revision is { } rev) filter &= f.Eq(d => d.Revision, rev);
        var now = Now;
        var result = await Docs.UpdateOneAsync(
            filter,
            Builders<ProposalDocument>.Update.Set(d => d.State, state).Unset(d => d.Blob).Set(d => d.DeleteAt, now + DecidedKept).Set(d => d.UpdatedAt, now).Inc(d => d.Revision, 1),
            cancellationToken: ct);
        return result.MatchedCount == 1;
    }

    /// <summary>
    /// The notes of the vault's open proposals that carry a source of <paramref name="type"/> go (Zotero items design §6: a
    /// Zotero item's proposal may hold private parts, which leave a vault the moment it is shared); a proposal left with
    /// none is withdrawn, its content deleted. Each as it was read; false if one changed meanwhile every time it was tried.
    /// </summary>
    internal async Task<bool> DropSourceNotesAsync(UnlockedVault vault, string type, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<ProposalDocument>.Filter;
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var clean = true;
            foreach (var doc in await Docs.Find(f.Eq(d => d.Vault, vault.Id) & f.Eq(d => d.State, ProposalStates.Open)).ToListAsync(ct))
            {
                var content = Open(vault, doc);
                List<SealedProposalNote> kept = [.. content.Notes.Where(n => n.Source?.Type != type)];
                if (kept.Count == content.Notes.Count) continue;
                var now = Now;
                var update = kept.Count == 0
                    ? Builders<ProposalDocument>.Update.Set(d => d.State, ProposalStates.Withdrawn).Unset(d => d.Blob).Set(d => d.DeleteAt, now + DecidedKept)
                    : Builders<ProposalDocument>.Update.Set(d => d.Blob, vault.SealProposal(Serialised(content with { Notes = kept }), Aad(doc))).Set(d => d.Notes, kept.Count);
                var result = await Docs.UpdateOneAsync(
                    f.Eq(d => d.Id, doc.Id) & f.Eq(d => d.Revision, doc.Revision) & f.Eq(d => d.State, ProposalStates.Open),
                    update.Set(d => d.UpdatedAt, now).Inc(d => d.Revision, 1), cancellationToken: ct);
                clean &= result.MatchedCount == 1;
            }

            if (clean) return true;
        }

        return false;
    }

    /// <summary>Opens a proposal an approval took again, with the notes it didn't reach: a write in between stopped it.
    /// False if it was already gone (expired meanwhile).</summary>
    internal async Task<bool> ReopenAsync(ProposalDocument doc, UnlockedVault vault, ProposalContent rest, CancellationToken ct)
    {
        var f = Builders<ProposalDocument>.Filter;
        var result = await Docs.UpdateOneAsync(
            f.Eq(d => d.Id, doc.Id) & f.Eq(d => d.State, ProposalStates.Approved),
            Builders<ProposalDocument>.Update.Set(d => d.State, ProposalStates.Open)
                .Set(d => d.Blob, vault.SealProposal(Serialised(rest), Aad(doc)))
                .Set(d => d.Notes, rest.Notes.Count).Set(d => d.DeleteAt, doc.ExpiresAt + Backstop).Inc(d => d.Revision, 1),
            cancellationToken: ct);
        return result.MatchedCount == 1;
    }

    /// <summary>For a re-keying's finish, in its transaction: every proposal of the vault goes. Its content is sealed under
    /// the old key, and the agents' slots on the vault are revoked by the re-key anyway (ADR 0171).</summary>
    internal static Task DropForVaultAsync(IMongoDatabase db, IClientSessionHandle s, string vaultId, CancellationToken ct) =>
        db.GetCollection<ProposalDocument>(CollectionName).DeleteManyAsync(s, Builders<ProposalDocument>.Filter.Eq(d => d.Vault, vaultId), cancellationToken: ct);

    /// <summary>For a vault's deletion, in its transaction: its proposals go with it.</summary>
    internal static Task DeleteOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct) =>
        db.GetCollection<ProposalDocument>(CollectionName).DeleteManyAsync(s, Builders<ProposalDocument>.Filter.In(d => d.Vault, vaultIds), cancellationToken: ct);

    /// <summary>For an account's deletion, in its transaction: every proposal waiting for the person, or kept after her
    /// decision, goes; nothing is left that names her (ADR 0171).</summary>
    internal static Task DeleteOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct) =>
        db.GetCollection<ProposalDocument>(CollectionName).DeleteManyAsync(s, Builders<ProposalDocument>.Filter.Eq(d => d.User, userId), cancellationToken: ct);
}
