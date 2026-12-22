// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Drives;

/// <summary>A kept version's head (collection <c>drive_versions</c>): it exists once this does, and goes when
/// <see cref="ExpiresAt"/> has passed. In the clear are whose it is, the drive's id, the size and the times.</summary>
[BsonIgnoreExtraElements]
public sealed class KeptVersionDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("drive")]
    public string Drive { get; set; } = "";

    [BsonElement("at")]
    public DateTime At { get; set; }

    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }

    [BsonElement("size")]
    public long Size { get; set; }

    [BsonElement("chunks")]
    public int Chunks { get; set; }

    /// <summary>Set while the write it was kept for may still be under way: until then it can't be deleted.</summary>
    [BsonElement("busyUntil"), BsonIgnoreIfNull]
    public DateTime? BusyUntil { get; set; }

    /// <summary>The restores that read it, each until when: it can't be deleted then either. Apart from <see cref="BusyUntil"/>, so that none ends
    /// another's hold or the write's.</summary>
    [BsonElement("restores"), BsonIgnoreIfNull]
    public List<KeptRestore>? Restores { get; set; }

    /// <summary>Which of the person's keys sealed <see cref="Blob"/>.</summary>
    [BsonElement("key")]
    public string Key { get; set; } = "";

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];
}

public sealed class KeptRestore
{
    [BsonElement("id")]
    public string Id { get; set; } = "";

    [BsonElement("until")]
    public DateTime Until { get; set; }
}

/// <summary>A part of a kept version's content (collection <c>drive_version_chunks</c>), sealed under the version's own key.
/// It never expires itself: the sweep takes it once its head is gone.</summary>
[BsonIgnoreExtraElements]
public sealed class KeptChunkDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("head")]
    public ObjectId Head { get; set; }

    [BsonElement("n")]
    public int N { get; set; }

    [BsonElement("at")]
    public DateTime At { get; set; }

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];
}

/// <summary>The drives a session's discreet vaults leave out of the versions and the record. <see cref="All"/> is for a discreet list that
/// doesn't open: then nothing is shown.</summary>
public sealed class HiddenDrives
{
    public static readonly HiddenDrives None = new([]), All = new(null);

    private readonly IReadOnlyCollection<string>? _ids;

    private HiddenDrives(IReadOnlyCollection<string>? ids) => _ids = ids;

    public static HiddenDrives Of(IReadOnlyCollection<string> ids) => new(ids);

    internal FilterDefinition<T> Shown<T>(System.Linq.Expressions.Expression<Func<T, string>> drive) =>
        _ids is null ? Builders<T>.Filter.In(drive, []) : Builders<T>.Filter.Nin(drive, _ids);
}

/// <summary>What a kept version is of: the drive's name and the file's path as they were.</summary>
public sealed record KeptVersionInfo(string Id, string Drive, string DriveName, string Path, DateTime At, DateTime ExpiresAt, long Size, DateTimeOffset? Modified, bool Deletable);

/// <summary>A person, as a web session has them: the only caller who can keep, read or delete versions.</summary>
public sealed record DriveOwner(string UserId, byte[] UserKey)
{
    public override string ToString() => $"DriveOwner {{ UserId = {UserId} }}";
}

/// <summary>
/// What writes to a drive replaced or deleted, kept for the person's chosen days (writing to drives design §7, ADR 0211).
/// The content is sealed in chunks under a random key of the version's own, which its head holds, sealed under the
/// person's key in force; the head is written last, so a version is whole or doesn't exist. Only the head expires, by a TTL
/// index; <see cref="SweepAsync"/> takes chunks a day old without one, longer than a keep may take
/// (<see cref="WebDavClient.KeepDeadline"/>). Versions count against the person's storage. They are the person's, not the
/// drive's, and stay when it is removed.
/// </summary>
public sealed class KeptVersions(IMongoDatabase db, DriveKeys keys, StorageQuota quota, TimeProvider time)
{
    public const string CollectionName = "drive_versions", ChunksName = "drive_version_chunks";

    public const int MinDays = 30, MaxDays = 90;

    internal const int ChunkBytes = 4 * 1024 * 1024;

    /// <summary>How long a version can't be deleted unless its write is known to be made: longer than the write may wait to begin
    /// (<see cref="KeptVersion.Holds"/>) and take (<see cref="WebDavClient.KeptWrite"/>), and for a server that finishes late.</summary>
    public static readonly TimeSpan Busy = TimeSpan.FromMinutes(15);

    /// <summary>How long a restore holds a version from a read, or from just before its write, on: longer than sending it and looking at what
    /// became of it can take. Its end shortens that.</summary>
    internal static readonly TimeSpan Restoring = TimeSpan.FromHours(6);

    private static readonly TimeSpan Grace = TimeSpan.FromDays(1);

    // A server that lost its last second must not have lost what it said it kept: the write goes out only after this.
    private readonly IMongoCollection<KeptVersionDocument> _heads = db.GetCollection<KeptVersionDocument>(CollectionName).WithWriteConcern(WriteConcern.WMajority);
    private readonly IMongoCollection<KeptChunkDocument> _chunks = db.GetCollection<KeptChunkDocument>(ChunksName).WithWriteConcern(WriteConcern.WMajority);
    private readonly IMongoCollection<UserDocument> _users = db.GetCollection<UserDocument>("users").WithWriteConcern(WriteConcern.WMajority);
    private volatile bool _ready;

    /// <summary>For tests: runs before the head is written, when every chunk is.</summary>
    internal Func<Task>? BeforeHead { get; set; }

    /// <summary>For tests: runs between looking for what to delete and deleting it.</summary>
    internal Func<Task>? BeforeDelete { get; set; }

    private DateTime Now => Milliseconds(time);

    /// <summary>Now, cut to what MongoDB stores, as the time is part of what a document is sealed with.</summary>
    internal static DateTime Milliseconds(TimeProvider time) => DateTimeOffset.FromUnixTimeMilliseconds(time.GetUtcNow().ToUnixTimeMilliseconds()).UtcDateTime;

    private sealed record Head(byte[] Key, byte[] Sha256, string DriveName, string Path, DateTimeOffset? Modified);

    /// <summary>The one maker of kept versions: its content is stored.</summary>
    private sealed class Kept(WholeFile file, ObjectId id, long since) : KeptVersion(file.Address, file.State.Path, file.State.StrongETag!, id, since);

    /// <summary>
    /// Stores <paramref name="file"/> and answers the proof that it did. <paramref name="basedOn"/>: the SHA-256 of the content a change was made
    /// from; other content is refused as changed, whatever its ETag says. Anything that goes wrong stores nothing.
    /// </summary>
    public async Task<KeptVersion> KeepAsync(DriveOwner owner, string drive, string driveName, WholeFile file, byte[]? basedOn, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var state = file.State;
        var size = state.Size!.Value;
        var ring = await keys.ForWritingAsync(owner.UserId, owner.UserKey, ct);

        // Known before the first byte, so a full storage refuses the whole file and not its last part.
        if (await quota.LimitAsync(owner.UserId, ct) is not null && await quota.UsageAsync(owner.UserId, ct) is null)
        {
            throw new DriveException(DriveException.NotKept, "Kumbu² can't tell right now whether your storage has room for a copy of this file, so it changed nothing. Try again in a few minutes.");
        }

        var reservation = quota.RequireOf(owner.UserId, size);
        var id = ObjectId.GenerateNewId();
        var (stored, committing) = (false, false);
        try
        {
            var key = VaultCrypto.NewKey();
            var (count, sha) = await StoreAsync(owner.UserId, id, key, size, file.Content, ct);
            if (basedOn is not null && !CryptographicOperations.FixedTimeEquals(sha, basedOn)) throw WebDavClient.Changed();
            if (BeforeHead is { } hook) await hook();
            var since = System.Diagnostics.Stopwatch.GetTimestamp();
            committing = true;
            await PutHeadAsync(owner, ring, drive, id, size, count, new Head(key, sha, driveName, state.Path, state.Modified), ct);
            stored = true;
            if (reservation is not null) quota.Commit(reservation);
            return new Kept(file, id, since);
        }
        catch (CredentialsChangedException)
        {
            committing = false;
            throw;
        }
        finally
        {
            quota.Release(reservation);
            if (!stored)
            {
                // A head whose commit failed here may be there all the same: it then counts, and its chunks are the sweep's to judge.
                quota.Recount(owner.UserId);
                if (!committing) await DropAsync(id);
            }
        }
    }

    private async Task<(int Chunks, byte[] Sha256)> StoreAsync(string userId, ObjectId id, byte[] key, long size, Stream content, CancellationToken ct)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[(int)Math.Min(ChunkBytes, Math.Max(1, size))];
        var (left, n) = (size, 0);
        do
        {
            var length = (int)Math.Min(buffer.Length, left);
            await content.ReadExactlyAsync(buffer.AsMemory(0, length), ct);
            left -= length;
            hash.AppendData(buffer, 0, length);
            await _chunks.InsertOneAsync(
                new KeptChunkDocument
                {
                    Id = ObjectId.GenerateNewId(), User = userId, Head = id, N = n, At = Now,
                    Blob = VaultCrypto.Seal(key, buffer.AsSpan(0, length), ChunkContext(userId, id, n, left == 0)),
                },
                cancellationToken: ct);
            n++;
        }
        while (left > 0);

        // To its end: only there does the client know that the server sent neither more nor less than it said.
        if (await content.ReadAsync(buffer.AsMemory(0, 1), ct) != 0) throw WebDavClient.Changed();
        return (n, hash.GetHashAndReset());
    }

    /// <summary>The head, in one transaction with a write to the user document: that conflicts with a change of the days kept
    /// (<see cref="SetDaysAsync"/>), so no version misses it, and with the account's deletion and a change of the user key.</summary>
    private async Task PutHeadAsync(DriveOwner owner, DriveKeyring ring, string drive, ObjectId id, long size, int count, Head head, CancellationToken ct)
    {
        var key = ring.Current;
        using var session = await db.Client.StartSessionAsync(cancellationToken: ct);
        await session.RunTransactionAsync(
            async (s, token) =>
            {
                var user = await DriveKeys.InForceAsync(db, s, owner, ring, token);
                if (await _chunks.CountDocumentsAsync(s, c => c.Head == id, cancellationToken: token) != count) throw new InvalidOperationException("Part of a version went before its head was written.");
                var now = Now;
                var doc = new KeptVersionDocument
                {
                    Id = id, User = owner.UserId, Drive = drive, At = now, ExpiresAt = now.AddDays(user.KeptDays ?? MinDays), Size = size, Chunks = count,
                    BusyUntil = now + Busy, Key = key.Id,
                };
                doc.Blob = VaultCrypto.Seal(key.Key, JsonSerializer.SerializeToUtf8Bytes(head), HeadContext(doc));
                await _heads.InsertOneAsync(s, doc, cancellationToken: token);
                return true;
            },
            new TransactionOptions(writeConcern: WriteConcern.WMajority), ct);
    }

    /// <summary>What a keep stored that failed before its head; what this can't take, the sweep does.</summary>
    private async Task DropAsync(ObjectId id)
    {
        try
        {
            await _chunks.DeleteManyAsync(c => c.Head == id, CancellationToken.None);
        }
        catch (MongoException)
        {
        }
    }

    /// <summary>What became of the write it was kept for. Once made, the version may be deleted again; one not made so far may still be, by
    /// a server that finishes late, so its version waits for <see cref="Busy"/> to pass.</summary>
    public Task SettledAsync(KeptVersion kept, string outcome, CancellationToken ct) => outcome != DriveOutcome.Done
        ? Task.CompletedTask
        : _heads.UpdateOneAsync(h => h.Id == kept.Id, Builders<KeptVersionDocument>.Update.Unset(h => h.BusyUntil), cancellationToken: ct);

    /// <summary>Deletes a version whose write was never sent: nothing was changed that it would bring back.</summary>
    internal async Task ForgetAsync(KeptVersion kept)
    {
        var head = await _heads.FindOneAndDeleteAsync(h => h.Id == kept.Id);
        await _chunks.DeleteManyAsync(c => c.Head == kept.Id);
        if (head is not null) quota.Recount(head.User);
    }

    /// <summary>The person's versions, the newest first: of one drive, or of all but the drives <paramref name="hidden"/>.</summary>
    public async Task<IReadOnlyList<KeptVersionInfo>> ListAsync(DriveOwner owner, string? drive, HiddenDrives hidden, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var ring = await keys.ReadAsync(owner.UserId, owner.UserKey, ct);
        var docs = await _heads.Find(Of(owner.UserId, drive, hidden)).SortByDescending(h => h.At).ToListAsync(ct);
        return [.. docs.Select(d => OpenHead(ring, d) is { } head ? Info(d, head) : null).OfType<KeptVersionInfo>()];
    }

    /// <summary>The versions of <see cref="ListAsync"/>, none of which expires before another day is over, so that they can be read one
    /// after the other; and how many there are besides that don't open.</summary>
    public async Task<(IReadOnlyList<KeptVersionInfo> Versions, int Unreadable)> HoldAsync(DriveOwner owner, string? drive, HiddenDrives hidden, CancellationToken ct)
    {
        var now = Now;
        await _heads.UpdateManyAsync(
            Of(owner.UserId, drive, hidden) & Builders<KeptVersionDocument>.Filter.Gt(h => h.ExpiresAt, now),
            Builders<KeptVersionDocument>.Update.Max(h => h.ExpiresAt, now + Grace), cancellationToken: ct);
        var ring = await keys.ReadAsync(owner.UserId, owner.UserKey, ct);
        var docs = await _heads.Find(Of(owner.UserId, drive, hidden) & Builders<KeptVersionDocument>.Filter.Gt(h => h.ExpiresAt, now)).SortByDescending(h => h.At).ToListAsync(ct);
        List<KeptVersionInfo> open = [.. docs.Select(d => OpenHead(ring, d) is { } head ? Info(d, head) : null).OfType<KeptVersionInfo>()];
        return (open, docs.Count - open.Count);
    }

    /// <summary>One version and its content, checked against its hash as it ends; null for one that is gone, another person's or a
    /// hidden drive's. One about to expire is given another day, so it doesn't go while it is read; for a
    /// <paramref name="restore"/> (an id of its own), each part read holds it undeletable (<see cref="HoldAsync(string, string, CancellationToken)"/>), until
    /// <see cref="RestoredAsync"/>.</summary>
    public async Task<(KeptVersionInfo Info, Stream Content)?> OpenAsync(DriveOwner owner, string id, HiddenDrives hidden, CancellationToken ct, string? restore = null)
    {
        if (!ObjectId.TryParse(id, out var oid)) return null;
        var f = Builders<KeptVersionDocument>.Filter;
        var now = Now;
        // Past its time and not yet taken by MongoDB is gone all the same.
        var doc = await _heads.FindOneAndUpdateAsync(
            Of(owner.UserId, null, hidden) & f.Eq(h => h.Id, oid) & f.Gt(h => h.ExpiresAt, now),
            Builders<KeptVersionDocument>.Update.Max(h => h.ExpiresAt, now + Grace),
            new FindOneAndUpdateOptions<KeptVersionDocument> { ReturnDocument = ReturnDocument.After }, ct);
        if (doc is null) return null;
        var head = OpenHead(await keys.ReadAsync(owner.UserId, owner.UserKey, ct), doc) ?? throw new DriveKeysUnreadableException();
        return (Info(doc, head), new KeptStream(_chunks, doc, head.Key, head.Sha256, restore is null ? null : token => HoldAsync(oid, restore, Restoring, token)));
    }

    /// <summary>Holds a version for another <see cref="Restoring"/> for one restore of it; false once it is gone.</summary>
    public Task<bool> HoldAsync(string id, string restore, CancellationToken ct) => HoldAsync(ObjectId.Parse(id), restore, Restoring, ct);

    private async Task<bool> HoldAsync(ObjectId id, string restore, TimeSpan span, CancellationToken ct)
    {
        var others = new BsonDocument("$filter", new BsonDocument
        {
            { "input", new BsonDocument("$ifNull", new BsonArray { "$restores", new BsonArray() }) },
            { "cond", new BsonDocument("$and", new BsonArray { new BsonDocument("$ne", new BsonArray { "$$this.id", restore }), new BsonDocument("$gt", new BsonArray { "$$this.until", Now }) }) },
        });
        var mine = new BsonArray { new BsonDocument { { "id", restore }, { "until", Now + span } } };
        var hold = Builders<KeptVersionDocument>.Update.Pipeline(new BsonDocument[] { new("$set", new BsonDocument("restores", new BsonDocument("$concatArrays", new BsonArray { others, mine }))) });
        return (await _heads.UpdateOneAsync(h => h.Id == id, hold, cancellationToken: ct)).MatchedCount == 1;
    }

    /// <summary>The restore <paramref name="restore"/> of <see cref="OpenAsync"/> is over. It holds the version no longer, or for another
    /// <see cref="Busy"/> where its write <paramref name="mayStillLand"/>. A hold the database doesn't let go of now runs out by itself.</summary>
    public async Task RestoredAsync(string id, string restore, bool mayStillLand)
    {
        try
        {
            if (mayStillLand)
            {
                await HoldAsync(ObjectId.Parse(id), restore, Busy, CancellationToken.None);
                return;
            }

            await _heads.UpdateOneAsync(h => h.Id == ObjectId.Parse(id), Builders<KeptVersionDocument>.Update.PullFilter(h => h.Restores, r => r.Id == restore));
        }
        catch (Exception e) when (e is MongoException or TimeoutException)
        {
        }
    }

    /// <summary>Deletes one version now; false for one that is gone, not hers, a hidden drive's, or whose write may still be under
    /// way.</summary>
    public async Task<bool> DeleteOneAsync(DriveOwner owner, string id, HiddenDrives hidden, CancellationToken ct) =>
        ObjectId.TryParse(id, out var oid) && await DeleteAsync(owner, Builders<KeptVersionDocument>.Filter.Eq(h => h.Id, oid), hidden, ct) == 1;

    /// <summary>Deletes every version now, but those of hidden drives and those whose write may still be under way; how many went.</summary>
    public Task<int> DeleteAllAsync(DriveOwner owner, HiddenDrives hidden, CancellationToken ct) =>
        DeleteAsync(owner, Builders<KeptVersionDocument>.Filter.Empty, hidden, ct);

    private async Task<int> DeleteAsync(DriveOwner owner, FilterDefinition<KeptVersionDocument> which, HiddenDrives hidden, CancellationToken ct)
    {
        var f = Builders<KeptVersionDocument>.Filter;
        var now = Now;
        var filter = Of(owner.UserId, null, hidden) & (f.Eq(h => h.BusyUntil, null) | f.Lte(h => h.BusyUntil, now)) & !f.ElemMatch(h => h.Restores, r => r.Until > now) & which;
        var ids = await _heads.Find(filter).Project(h => h.Id).ToListAsync(ct);
        if (ids.Count == 0) return 0;
        if (BeforeDelete is { } hook) await hook();
        var gone = (int)(await _heads.DeleteManyAsync(filter & f.In(h => h.Id, ids), ct)).DeletedCount;
        // Without its head a version is gone, whatever happens to the request now; one held since it was looked for keeps its chunks.
        var stay = await _heads.Find(f.In(h => h.Id, ids)).Project(h => h.Id).ToListAsync(CancellationToken.None);
        await _chunks.DeleteManyAsync(Builders<KeptChunkDocument>.Filter.In(c => c.Head, ids.Except(stay)), CancellationToken.None);
        quota.Recount(owner.UserId);
        return gone;
    }

    /// <summary>How long the person's versions are kept, in days.</summary>
    public async Task<int> DaysAsync(string userId, CancellationToken ct) =>
        await _users.Find(u => u.Id == userId).Project(u => u.KeptDays).FirstOrDefaultAsync(ct) ?? MinDays;

    /// <summary>Sets how long versions are kept. More days hold for those already kept as well; fewer only for new ones, as no
    /// setting takes back a promise.</summary>
    public async Task SetDaysAsync(string userId, int days, CancellationToken ct)
    {
        if (days is < MinDays or > MaxDays) throw new ArgumentOutOfRangeException(nameof(days));
        var longer = new BsonDocument("$dateAdd", new BsonDocument { { "startDate", "$at" }, { "unit", "day" }, { "amount", days } });
        var extend = Builders<KeptVersionDocument>.Update.Pipeline(new BsonDocument[] { new("$set", new BsonDocument("expiresAt", new BsonDocument("$max", new BsonArray { "$expiresAt", longer }))) });
        using var session = await db.Client.StartSessionAsync(cancellationToken: ct);
        // In one transaction, with a write to the user document as every head's (PutHeadAsync), so no head comes in between.
        await session.RunTransactionAsync(
            async (s, token) =>
            {
                await _users.UpdateOneAsync(s, u => u.Id == userId, Builders<UserDocument>.Update.Set(u => u.KeptDays, days).Set(u => u.DriveTurn, DriveKeys.NewTurn()), cancellationToken: token);
                await _heads.UpdateManyAsync(s, h => h.User == userId, extend, cancellationToken: token);
                return true;
            },
            new TransactionOptions(writeConcern: WriteConcern.WMajority), ct);
    }

    /// <summary>One round of the sweep: chunks a day old whose head is gone, or never came.</summary>
    public async Task<long> SweepAsync(CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var c = Builders<KeptChunkDocument>.Filter;
        var old = c.Lt(d => d.At, Now - Grace);
        long gone = 0;
        // Through a cursor: one answer of all their ids would outgrow a document one day, and the sweep stop for good.
        using var heads = await _chunks.Aggregate(new AggregateOptions { BatchSize = 1000 }).Match(old).Group(d => d.Head, g => g.Key).ToCursorAsync(ct);
        while (await heads.MoveNextAsync(ct))
        {
            var some = heads.Current.ToList();
            var held = await _heads.Find(Builders<KeptVersionDocument>.Filter.In(h => h.Id, some)).Project(h => h.Id).ToListAsync(ct);
            var headless = some.Except(held).ToList();
            if (headless.Count > 0) gone += (await _chunks.DeleteManyAsync(old & c.In(d => d.Head, headless), ct)).DeletedCount;
        }

        return gone;
    }

    /// <summary>What each person's versions take, for their storage figure.</summary>
    internal static async Task<Dictionary<string, long>> BytesByUserAsync(IMongoDatabase db, IReadOnlyList<string> userIds, CancellationToken ct)
    {
        var rows = await db.GetCollection<KeptVersionDocument>(CollectionName).Aggregate()
            .Match(Builders<KeptVersionDocument>.Filter.In(h => h.User, userIds))
            .Group(h => h.User, g => new { User = g.Key, Bytes = g.Sum(h => h.Size) }).ToListAsync(ct);
        return rows.ToDictionary(r => r.User, r => r.Bytes, StringComparer.Ordinal);
    }

    /// <summary>For an account's deletion, in its transaction: the heads, without which nothing opens. The chunks follow by
    /// <see cref="DeleteChunksOfUserAsync"/>, as gigabytes of them would weigh on one transaction.</summary>
    internal static Task DeleteOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct) =>
        db.GetCollection<KeptVersionDocument>(CollectionName).DeleteManyAsync(s, h => h.User == userId, cancellationToken: ct);

    internal static Task DeleteChunksOfUserAsync(IMongoDatabase db, string userId, CancellationToken ct) =>
        db.GetCollection<KeptChunkDocument>(ChunksName).DeleteManyAsync(c => c.User == userId, ct);

    internal async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var h = Builders<KeptVersionDocument>.IndexKeys;
        await _heads.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<KeptVersionDocument>(h.Ascending(d => d.User).Descending(d => d.At)),
                new CreateIndexModel<KeptVersionDocument>(h.Ascending(d => d.ExpiresAt), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
            ],
            ct);
        var c = Builders<KeptChunkDocument>.IndexKeys;
        await _chunks.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<KeptChunkDocument>(c.Ascending(d => d.Head).Ascending(d => d.N), new CreateIndexOptions { Unique = true }),
                new CreateIndexModel<KeptChunkDocument>(c.Ascending(d => d.At).Ascending(d => d.Head)),
                new CreateIndexModel<KeptChunkDocument>(c.Ascending(d => d.User)),
            ],
            ct);
        _ready = true;
    }

    private static FilterDefinition<KeptVersionDocument> Of(string userId, string? drive, HiddenDrives hidden)
    {
        var f = Builders<KeptVersionDocument>.Filter;
        var filter = f.Eq(h => h.User, userId) & hidden.Shown<KeptVersionDocument>(h => h.Drive);
        return drive is null ? filter : filter & f.Eq(h => h.Drive, drive);
    }

    private KeptVersionInfo Info(KeptVersionDocument d, Head h) => new(d.Id.ToString(), d.Drive, h.DriveName, h.Path, d.At, d.ExpiresAt, d.Size, h.Modified, (d.BusyUntil is null || d.BusyUntil <= Now) && d.Restores?.Any(r => r.Until > Now) != true);

    private static Head? OpenHead(DriveKeyring ring, KeptVersionDocument doc)
    {
        if (ring.Find(doc.Key) is not { } key) return null;
        try
        {
            return JsonSerializer.Deserialize<Head>(VaultCrypto.Open(key, doc.Blob, HeadContext(doc)));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    private static string HeadContext(KeptVersionDocument d) => $"drive-version:{d.User}:{d.Drive}:{d.Id}:{new DateTimeOffset(d.At).ToUnixTimeMilliseconds()}:{d.Size}:{d.Chunks}";

    private static string ChunkContext(string userId, ObjectId head, int n, bool last) => $"drive-version-chunk:{userId}:{head}:{n}:{(last ? "last" : "more")}";

    /// <summary>A version's content, one chunk in memory at a time. It ends only if every chunk opened in its place and all of
    /// them have the version's hash; else it throws.</summary>
    private sealed class KeptStream(IMongoCollection<KeptChunkDocument> chunks, KeptVersionDocument doc, byte[] key, byte[] sha256, Func<CancellationToken, Task<bool>>? hold) : Stream
    {
        private readonly IncrementalHash _hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        private byte[] _chunk = [];
        private int _offset, _next;

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => doc.Size;
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            if (buffer.Length == 0) return 0;
            while (_offset == _chunk.Length)
            {
                if (_next == doc.Chunks) return 0;
                _chunk = await NextAsync(cancellationToken);
                _offset = 0;
            }

            var n = Math.Min(buffer.Length, _chunk.Length - _offset);
            _chunk.AsMemory(_offset, n).CopyTo(buffer);
            _offset += n;
            return n;
        }

        private async Task<byte[]> NextAsync(CancellationToken ct)
        {
            var (n, last) = (_next, _next == doc.Chunks - 1);
            if (hold is not null && !await hold(ct)) throw Damaged();
            var chunk = await chunks.Find(c => c.Head == doc.Id && c.N == n).FirstOrDefaultAsync(ct) ?? throw Damaged();
            byte[] bytes;
            try
            {
                bytes = VaultCrypto.Open(key, chunk.Blob, ChunkContext(doc.User, doc.Id, n, last));
            }
            catch (CryptographicException)
            {
                throw Damaged();
            }

            _hash.AppendData(bytes);
            if (last && !CryptographicOperations.FixedTimeEquals(_hash.GetHashAndReset(), sha256)) throw Damaged();
            _next++;
            return bytes;
        }

        private static InvalidDataException Damaged() => new("This kept version is damaged.");

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) => ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
        public override int Read(byte[] buffer, int offset, int count) => ReadAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing) _hash.Dispose();
            base.Dispose(disposing);
        }
    }
}

/// <summary>Runs <see cref="KeptVersions.SweepAsync"/> once an hour.</summary>
public sealed class KeptVersionSweeper(KeptVersions versions, TimeProvider time, ILogger<KeptVersionSweeper> log) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, time);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                if (await versions.SweepAsync(stoppingToken) is > 0 and var gone) log.LogInformation("Deleted {Count} parts of drive versions that expired or were never finished", gone);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning("Could not sweep the kept versions of drives ({Error})", e.GetType().Name);
            }
        }
    }
}
