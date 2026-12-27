// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json;
using Kumbu.Core.Ai;
using Kumbu.Core.Crypto;
using Kumbu.Server.Drives;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Ai.Documents;

/// <summary>The states of a job (understanding documents spec §3.3). A waiting or running one that no runner holds was cut
/// off by a restart and reads as paused.</summary>
public static class DocumentStates
{
    public const string Waiting = "waiting", Running = "running", Paused = "paused", Done = "done", Saved = "saved", Failed = "failed";

    internal static readonly string[] Active = [Waiting, Running];
}

/// <summary>Why a job is paused or failed.</summary>
public static class DocumentReasons
{
    /// <summary>Of a pause. <c>model</c>: none she can use reads pictures at this level; <c>untold</c>: the rest would go to a
    /// provider she wasn't told of (<see cref="AiApi.UntoldCode"/>); <c>fault</c>: the server's own.</summary>
    public const string Budget = "budget", Provider = "provider", Model = "model", Untold = "untold", Restarted = "restarted", SignedOut = "signed-out", Fault = "fault";

    /// <summary>Of a failure.</summary>
    public const string Unreadable = "unreadable", Gone = "gone", NotForAi = "not-for-ai", Refused = "refused";
}

/// <summary>A job (collection <c>document_jobs</c>). In the clear are whose it is, the vault, the state, page numbers and
/// times.</summary>
[BsonIgnoreExtraElements]
internal sealed class DocumentJobDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("state")]
    public string State { get; set; } = "";

    [BsonElement("reason"), BsonIgnoreIfNull]
    public string? Reason { get; set; }

    /// <summary>For the reason <see cref="DocumentReasons.Budget"/>: when the next one starts.</summary>
    [BsonElement("until"), BsonIgnoreIfNull]
    public DateTime? Until { get; set; }

    [BsonElement("first")]
    public int First { get; set; }

    [BsonElement("last")]
    public int Last { get; set; }

    /// <summary>How many of its pages are read.</summary>
    [BsonElement("read")]
    public int Read { get; set; }

    [BsonElement("at")]
    public DateTime At { get; set; }

    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }

    /// <summary>A <see cref="DocumentDetails"/>, sealed under the job's key.</summary>
    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];
}

/// <summary>What was written of some pages (collection <c>document_parts</c>), sealed under the job's key.</summary>
[BsonIgnoreExtraElements]
internal sealed class DocumentPartDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("job")]
    public string Job { get; set; } = "";

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("first")]
    public int First { get; set; }

    [BsonElement("last")]
    public int Last { get; set; }

    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];
}

/// <summary>What a job is about: the PDF by its path in the vault and its version, the level, the figures its analysis found, and
/// where its draft is being saved, once that has begun.</summary>
public sealed record DocumentDetails(string Path, string Version, string Level, IReadOnlyList<DocumentFigure> Figures, DocumentSaving? Saving = null);

/// <summary>A draft on its way into the vault: as one note or as a folder with one per chapter, the folder it goes to (empty for the
/// vault's own level) and the name it has there; <paramref name="Result"/>: the note to open, once all is written. Paths are
/// the vault's own, without its name.</summary>
public sealed record DocumentSaving(bool Chapters, string Folder, string Name, string? Result = null);

/// <summary>What was written of the pages <paramref name="First"/> to <paramref name="Last"/>; <paramref name="Unread"/>: the page
/// couldn't be read, and the text says so.</summary>
public sealed record DocumentPart(int First, int Last, string Text, bool Unread);

/// <summary>A job as its person sees it.</summary>
internal sealed record DocumentJob(DocumentJobDocument Document, DocumentDetails Details, byte[] Key, string State, string? Reason)
{
    public string Id => Document.Id;
}

/// <summary>
/// The jobs that turn PDFs into notes, as stored (understanding documents spec §3.3, ADR 0219). Each is sealed under a random
/// key of its own, which lies in the person's sealed AI state: a change of her key seals it again, and once the job is gone
/// it goes at her next start. Both collections expire by a TTL index and go with the account and the vault.
/// </summary>
public sealed class DocumentJobs(IMongoDatabase db, AiStore store, TimeProvider time)
{
    public const string CollectionName = "document_jobs", PartsName = "document_parts";

    /// <summary>How long a draft, or a job that could go on, is kept, and one that is over.</summary>
    public static readonly TimeSpan Kept = TimeSpan.FromDays(30), KeptOver = TimeSpan.FromDays(7);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly IMongoCollection<DocumentJobDocument> _jobs = db.GetCollection<DocumentJobDocument>(CollectionName);
    private readonly IMongoCollection<DocumentPartDocument> _parts = db.GetCollection<DocumentPartDocument>(PartsName);
    private volatile bool _ready;

    /// <summary>One start at a time, so that a PDF asked for twice at once is one job.</summary>
    internal SemaphoreSlim Starting { get; } = new(1, 1);

    /// <summary>The jobs whose draft is being saved now.</summary>
    internal ConcurrentDictionary<string, byte> Saving { get; } = new(StringComparer.Ordinal);

    private static FilterDefinitionBuilder<DocumentJobDocument> F => Builders<DocumentJobDocument>.Filter;

    private static UpdateDefinitionBuilder<DocumentJobDocument> U => Builders<DocumentJobDocument>.Update;

    private DateTime Now => KeptVersions.Milliseconds(time);

    internal static string NewId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));

    /// <summary>Stores a waiting job. Within <see cref="Starting"/>, as the keys of jobs that are gone are dropped here.</summary>
    internal async Task AddAsync(string id, string userId, byte[] userKey, string vaultId, int first, int last, DocumentDetails details, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var stored = (await _jobs.Find(F.Eq(j => j.User, userId)).Project(j => j.Id).ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);
        var key = RandomNumberGenerator.GetBytes(32);
        await store.ChangeAsync(userId, userKey, s =>
        {
            foreach (var gone in s.DocumentKeys.Keys.Where(k => !stored.Contains(k)).ToList()) s.DocumentKeys.Remove(gone);
            s.DocumentKeys[id] = Convert.ToBase64String(key);
        }, ct);
        await _jobs.InsertOneAsync(
            new DocumentJobDocument
            {
                Id = id, User = userId, Vault = vaultId, State = DocumentStates.Waiting, First = first, Last = last, At = Now, ExpiresAt = Now + Kept, Blob = Seal(id, key, details),
            },
            cancellationToken: ct);
    }

    /// <summary>The person's jobs that open, the latest first; <paramref name="id"/>: only that one. <paramref name="held"/>
    /// says whether a runner has one.</summary>
    internal async Task<IReadOnlyList<DocumentJob>> ListAsync(string userId, byte[] userKey, Func<string, bool> held, string? id, CancellationToken ct)
    {
        var filter = F.Eq(j => j.User, userId) & F.Gt(j => j.ExpiresAt, Now);
        if (id is not null) filter &= F.Eq(j => j.Id, id);
        var stored = await _jobs.Find(filter).SortByDescending(j => j.At).ToListAsync(ct);
        if (stored.Count == 0) return [];
        var keys = (await store.ReadAsync(userId, userKey, ct)).DocumentKeys;
        var jobs = new List<DocumentJob>();
        foreach (var doc in stored)
        {
            if (!keys.TryGetValue(doc.Id, out var text)) continue;
            var key = Convert.FromBase64String(text);
            if (Open<DocumentDetails>(key, doc.Blob, JobContext(doc.Id)) is not { } details) continue;
            var cut = DocumentStates.Active.Contains(doc.State) && !held(doc.Id);
            jobs.Add(new DocumentJob(doc, details, key, cut ? DocumentStates.Paused : doc.State, cut ? DocumentReasons.Restarted : doc.Reason));
        }

        return jobs;
    }

    internal async Task<IReadOnlyList<DocumentPart>> PartsAsync(DocumentJob job, CancellationToken ct)
    {
        var parts = await _parts.Find(p => p.Job == job.Id).SortBy(p => p.First).ToListAsync(ct);
        return [.. parts.Select(p => Open<DocumentPart>(job.Key, p.Blob, PartContext(job.Id, p.First, p.Last)) ?? throw new CryptographicException("A part of a document job doesn't open."))];
    }

    /// <summary>Stores what was written of some pages; false if the job isn't running any more, and nothing is stored then.</summary>
    internal async Task<bool> AddPartAsync(DocumentJob job, DocumentPart part, CancellationToken ct)
    {
        var expires = Now + Kept;
        var doc = new DocumentPartDocument
        {
            Id = ObjectId.GenerateNewId(), Job = job.Id, User = job.Document.User, Vault = job.Document.Vault, First = part.First, Last = part.Last, ExpiresAt = expires,
            Blob = VaultCrypto.Seal(job.Key, JsonSerializer.SerializeToUtf8Bytes(part, Json), PartContext(job.Id, part.First, part.Last)),
        };
        // The part first: a job never counts pages whose text isn't there. Without its job it goes again.
        await _parts.InsertOneAsync(doc, cancellationToken: CancellationToken.None);
        var updated = await _jobs.UpdateOneAsync(
            F.Eq(j => j.Id, job.Id) & F.Eq(j => j.State, DocumentStates.Running),
            U.Set(j => j.Read, part.Last - job.Document.First + 1).Set(j => j.ExpiresAt, expires),
            cancellationToken: CancellationToken.None);
        if (updated.MatchedCount == 1) return true;
        await _parts.DeleteOneAsync(p => p.Id == doc.Id, CancellationToken.None);
        return false;
    }

    /// <summary>Moves a job on from one of <paramref name="from"/>; false if it is in none of them.</summary>
    internal async Task<bool> MoveAsync(string id, IReadOnlyList<string> from, string to, string? reason, DateTime? until, CancellationToken ct)
    {
        var expires = Now + (to is DocumentStates.Failed or DocumentStates.Saved ? KeptOver : Kept);
        var moved = await _jobs.UpdateOneAsync(
            F.Eq(j => j.Id, id) & F.In(j => j.State, from),
            U.Set(j => j.State, to).Set(j => j.Reason, reason).Set(j => j.Until, until).Set(j => j.ExpiresAt, expires),
            cancellationToken: ct);
        if (moved.MatchedCount == 0) return false;
        // What was written isn't needed any more once it is saved, or can't go on.
        if (to is DocumentStates.Failed or DocumentStates.Saved) await _parts.DeleteManyAsync(p => p.Job == id, ct);
        else await _parts.UpdateManyAsync(p => p.Job == id, Builders<DocumentPartDocument>.Update.Set(p => p.ExpiresAt, expires), cancellationToken: ct);
        return true;
    }

    /// <summary>Notes how far the saving of a draft is.</summary>
    internal Task SetSavingAsync(DocumentJob job, DocumentSaving saving, CancellationToken ct) =>
        _jobs.UpdateOneAsync(j => j.Id == job.Id, U.Set(j => j.Blob, Seal(job.Id, job.Key, job.Details with { Saving = saving })), cancellationToken: ct);

    internal async Task DeleteAsync(string id, CancellationToken ct)
    {
        await _jobs.DeleteOneAsync(j => j.Id == id, ct);
        await _parts.DeleteManyAsync(p => p.Job == id, ct);
    }

    private static byte[] Seal(string id, byte[] key, DocumentDetails details) =>
        VaultCrypto.Seal(key, JsonSerializer.SerializeToUtf8Bytes(details, Json), JobContext(id));

    private static T? Open<T>(byte[] key, byte[] blob, string context)
        where T : class
    {
        try
        {
            return JsonSerializer.Deserialize<T>(VaultCrypto.Open(key, blob, context), Json);
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    private static string JobContext(string id) => $"document-job:{id}";

    private static string PartContext(string id, int first, int last) => $"document-part:{id}:{first}-{last}";

    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var atOnce = new CreateIndexOptions { ExpireAfter = TimeSpan.Zero };
        await _jobs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<DocumentJobDocument>(Builders<DocumentJobDocument>.IndexKeys.Ascending(j => j.User)),
                new CreateIndexModel<DocumentJobDocument>(Builders<DocumentJobDocument>.IndexKeys.Ascending(j => j.Vault)),
                new CreateIndexModel<DocumentJobDocument>(Builders<DocumentJobDocument>.IndexKeys.Ascending(j => j.ExpiresAt), atOnce),
            ],
            ct);
        await _parts.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<DocumentPartDocument>(Builders<DocumentPartDocument>.IndexKeys.Ascending(p => p.Job).Ascending(p => p.First)),
                new CreateIndexModel<DocumentPartDocument>(Builders<DocumentPartDocument>.IndexKeys.Ascending(p => p.User)),
                new CreateIndexModel<DocumentPartDocument>(Builders<DocumentPartDocument>.IndexKeys.Ascending(p => p.Vault)),
                new CreateIndexModel<DocumentPartDocument>(Builders<DocumentPartDocument>.IndexKeys.Ascending(p => p.ExpiresAt), atOnce),
            ],
            ct);
        _ready = true;
    }

    /// <summary>For the deletion of an account, in its transaction.</summary>
    internal static async Task DeleteOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct)
    {
        await db.GetCollection<DocumentJobDocument>(CollectionName).DeleteManyAsync(s, j => j.User == userId, cancellationToken: ct);
        await db.GetCollection<DocumentPartDocument>(PartsName).DeleteManyAsync(s, p => p.User == userId, cancellationToken: ct);
    }

    /// <summary>For the deletion of vaults, in its transaction.</summary>
    internal static async Task DeleteOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct)
    {
        await db.GetCollection<DocumentJobDocument>(CollectionName).DeleteManyAsync(s, Builders<DocumentJobDocument>.Filter.In(j => j.Vault, vaultIds), cancellationToken: ct);
        await db.GetCollection<DocumentPartDocument>(PartsName).DeleteManyAsync(s, Builders<DocumentPartDocument>.Filter.In(p => p.Vault, vaultIds), cancellationToken: ct);
    }
}
