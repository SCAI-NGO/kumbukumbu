// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text.Json;
using Kumbu.Core.Crypto;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Drives;

public static class DriveAction
{
    public const string Create = "create", Replace = "replace", Delete = "delete", Restore = "restore";
}

/// <summary>What became of a write. <see cref="Unknown"/> is where each begins, so a crash leaves the truth.</summary>
public static class DriveOutcome
{
    public const string Done = "done", NotWritten = "not-written", Unknown = "unknown";

    /// <summary>In a list only: the entry doesn't open.</summary>
    public const string Unreadable = "unreadable";
}

/// <summary>One write as the record tells it. <see cref="Agent"/>: the name of the agent that asked for it, null for the person;
/// <see cref="ApprovedBy"/>: who approved an agent's; <see cref="Version"/>: the kept version, null for a new file.</summary>
public sealed record DriveWriteDetails(string DriveName, string Path, string Action, string Outcome, string? Agent, string? ApprovedBy, string? Version, long? Size);

public sealed record DriveWriteEntry(string Id, string Drive, DateTime At, DriveWriteDetails Details);

/// <summary>An entry of the record (collection <c>drive_writes</c>). In the clear are only the person, the drive's id, the time
/// and the attempt, by which a write cut off by a restart is found without a key.</summary>
[BsonIgnoreExtraElements]
public sealed class DriveWriteDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("drive")]
    public string Drive { get; set; } = "";

    [BsonElement("at")]
    public DateTime At { get; set; }

    [BsonElement("attempt"), BsonIgnoreIfNull]
    public string? Attempt { get; set; }

    [BsonElement("key")]
    public string Key { get; set; } = "";

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];
}

/// <summary>
/// The record of what Kumbu² wrote to a person's drives (writing to drives design §8, ADR 0211): one entry per write, made
/// before the request leaves and settled after it, sealed under the person's own keys as the kept versions are, so that no
/// admin reads it. It outlives versions and drives and goes with the account.
/// </summary>
public sealed class DriveRecord(IMongoDatabase db, DriveKeys keys, TimeProvider time)
{
    public const string CollectionName = "drive_writes";

    /// <summary>The most entries one list gives.</summary>
    public const int MaxList = 200;

    private readonly IMongoCollection<DriveWriteDocument> _docs = db.GetCollection<DriveWriteDocument>(CollectionName).WithWriteConcern(WriteConcern.WMajority);
    private volatile bool _ready;

    /// <summary>For tests: runs before the entry is written, its key known.</summary>
    internal Func<Task>? BeforeEntry { get; set; }

    /// <summary>An entry made and not settled yet.</summary>
    public sealed class Open
    {
        internal Open(DriveWriteDocument doc, byte[] key, DriveWriteDetails details) => (Doc, Key, Details) = (doc, key, details);

        internal DriveWriteDocument Doc { get; }

        internal byte[] Key { get; }

        internal DriveWriteDetails Details { get; }
    }

    /// <summary>Makes the entry, as <see cref="DriveOutcome.Unknown"/>, before the write is sent. <paramref name="alongside"/> runs in
    /// the same transaction and stops it by throwing: an approved proposal asks there whether it is still this attempt's.</summary>
    public async Task<Open> BeginAsync(
        DriveOwner owner, string drive, DriveWriteDetails details, string? attempt, Func<IClientSessionHandle, CancellationToken, Task>? alongside, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var ring = await keys.ForWritingAsync(owner.UserId, owner.UserKey, ct);
        var key = ring.Current;
        details = details with { Outcome = DriveOutcome.Unknown };
        var doc = new DriveWriteDocument { Id = ObjectId.GenerateNewId(), User = owner.UserId, Drive = drive, At = KeptVersions.Milliseconds(time), Attempt = attempt, Key = key.Id };
        doc.Blob = Seal(doc, key.Key, details);
        if (BeforeEntry is { } hook) await hook();
        using var session = await db.Client.StartSessionAsync(cancellationToken: ct);
        await session.RunTransactionAsync(
            async (s, token) =>
            {
                await DriveKeys.InForceAsync(db, s, owner, ring, token);
                if (alongside is not null) await alongside(s, token);
                await _docs.InsertOneAsync(s, doc, cancellationToken: token);
                return true;
            },
            new TransactionOptions(writeConcern: WriteConcern.WMajority), ct);
        return new Open(doc, key.Key, details);
    }

    /// <summary>What became of the write.</summary>
    public Task SettleAsync(Open entry, string outcome, CancellationToken ct) =>
        _docs.UpdateOneAsync(
            d => d.Id == entry.Doc.Id,
            Builders<DriveWriteDocument>.Update.Set(d => d.Blob, Seal(entry.Doc, entry.Key, entry.Details with { Outcome = outcome })),
            cancellationToken: ct);

    /// <summary>Whether an attempt got as far as its entry, so that its write may have been sent.</summary>
    public Task<bool> BegunAsync(string attempt, CancellationToken ct) => _docs.Find(d => d.Attempt == attempt).AnyAsync(ct);

    /// <summary>The person's entries before <paramref name="before"/> (an entry's id; null: the newest), the newest first, those of the
    /// drives <paramref name="hidden"/> left out. One that doesn't open is <see cref="DriveOutcome.Unreadable"/>: it isn't
    /// left out without a word.</summary>
    public async Task<IReadOnlyList<DriveWriteEntry>> ListAsync(DriveOwner owner, string? drive, HiddenDrives hidden, string? before, int limit, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var ring = await keys.ReadAsync(owner.UserId, owner.UserKey, ct);
        var f = Builders<DriveWriteDocument>.Filter;
        var filter = f.Eq(d => d.User, owner.UserId) & hidden.Shown<DriveWriteDocument>(d => d.Drive);
        if (drive is not null) filter &= f.Eq(d => d.Drive, drive);
        if (ObjectId.TryParse(before, out var id)) filter &= f.Lt(d => d.Id, id);
        var docs = await _docs.Find(filter).SortByDescending(d => d.Id).Limit(Math.Clamp(limit, 1, MaxList)).ToListAsync(ct);
        return [.. docs.Select(d => new DriveWriteEntry(d.Id.ToString(), d.Drive, d.At, Details(ring, d) ?? new("", "", "", DriveOutcome.Unreadable, null, null, null, null)))];
    }

    internal static Task DeleteOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct) =>
        db.GetCollection<DriveWriteDocument>(CollectionName).DeleteManyAsync(s, d => d.User == userId, cancellationToken: ct);

    internal async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var k = Builders<DriveWriteDocument>.IndexKeys;
        await _docs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<DriveWriteDocument>(k.Ascending(d => d.User).Descending(d => d.Id)),
                new CreateIndexModel<DriveWriteDocument>(k.Ascending(d => d.Attempt), new CreateIndexOptions { Sparse = true }),
            ],
            ct);
        _ready = true;
    }

    private static byte[] Seal(DriveWriteDocument doc, byte[] key, DriveWriteDetails details) => VaultCrypto.Seal(key, JsonSerializer.SerializeToUtf8Bytes(details), Context(doc));

    private static DriveWriteDetails? Details(DriveKeyring ring, DriveWriteDocument doc)
    {
        if (ring.Find(doc.Key) is not { } key) return null;
        try
        {
            return JsonSerializer.Deserialize<DriveWriteDetails>(VaultCrypto.Open(key, doc.Blob, Context(doc)));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    private static string Context(DriveWriteDocument d) => $"drive-write:{d.User}:{d.Drive}:{d.Id}:{new DateTimeOffset(d.At).ToUnixTimeMilliseconds()}:{d.Attempt}";
}
