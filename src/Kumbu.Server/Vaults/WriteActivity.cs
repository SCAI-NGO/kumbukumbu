// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Notes;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Vaults;

/// <summary>Who a counted write is by, as the chart tells writers apart: a person's own (by hand, in the web app or
/// Obsidian), keyed by <see cref="WriteActivity.PersonTag"/>, or an agent's (an API key, a connection, a WebDAV share),
/// whoever's it is.</summary>
public readonly record struct CountedWrite(string? Person)
{
    public bool IsAgent => Person is null;
}

/// <summary>One day of a vault as one viewer sees it: her own writes, other people's, and agents'.</summary>
public sealed record ActivityDay(DateOnly Day, int You, int Others, int Agents);

/// <summary>
/// How much was written into each vault, per hour (activity chart design §3): one document per vault and UTC day in
/// <c>write_activity</c>, counted up with <c>$inc</c> after each write commits. No content, no paths, no names: only
/// counts, under the hour they fell in, an agents' count and one per person, keyed <c>o</c> for the owner and, for a
/// member, by a hash of her writer id (<see cref="PersonTag"/>), so that the random id sealed in her membership is never in
/// the clear. A document expires a day more than <see cref="Days"/> after its day (a viewer's local day reaches into the UTC
/// day before it) (<c>KUMBU_ACTIVITY_DAYS</c>), through a TTL index on
/// <c>expires</c>, so a changed setting applies to the days counted from then on, and a read never shows more than it.
/// Counting is best effort: the write it follows stands whether or not its count does.
/// </summary>
public sealed class WriteActivity(IMongoDatabase db, int days, ILogger log)
{
    public const string CollectionName = "write_activity";

    /// <summary>The key of the owner's own writes in a day's counts.</summary>
    public const string OwnerTag = "o";

    private const string AgentsKey = "a";

    private const string HashLabel = "kumbu/v1/write-activity:";

    private bool _ready;

    private IMongoCollection<BsonDocument> Docs => db.GetCollection<BsonDocument>(CollectionName);

    /// <summary>Days kept, today included.</summary>
    public int Days { get; } = days;

    /// <summary>The key of a person's writes in a vault's counts: <see cref="OwnerTag"/> for its owner, else a hash of her
    /// writer id on the vault; null for one without (her writes are refused).</summary>
    public static string? PersonTag(bool owner, string? writerId) =>
        owner ? OwnerTag
        : writerId is null ? null
        : Base64Url(SHA256.HashData(Encoding.UTF8.GetBytes(HashLabel + writerId)).AsSpan(0, 12));

    /// <summary>What a write by <paramref name="reference"/> counts as, or null when it isn't counted: the server's own
    /// writes (the seed, an import, the welcome vault, folder markers) and references only ever read.</summary>
    public static CountedWrite? Of(WriterRef? reference) => reference switch
    {
        null or { IsLegacy: true } or { IsUnknown: true } or { Kind: WriterRef.ServerKind } => null,
        { Kind: WriterRef.Agent } => new CountedWrite(null),
        { Kind: WriterRef.Session or WriterRef.Device } r => PersonTag(r.Owner, r.Writer) is { } tag ? new CountedWrite(tag) : null,
        _ => null,
    };

    /// <summary>Counts <paramref name="writes"/> into <paramref name="vaultId"/>'s hour of <paramref name="at"/>; one
    /// upsert. A failure is logged, never thrown: the write it counts has committed.</summary>
    public async Task RecordAsync(string vaultId, IReadOnlyCollection<CountedWrite> writes, DateTime at, CancellationToken ct = default)
    {
        if (writes.Count == 0) return;
        try
        {
            await EnsureReadyAsync(ct);
            var day = at.Date;
            var hour = at.Hour.ToString("00", CultureInfo.InvariantCulture);
            var inc = new BsonDocument();
            foreach (var group in writes.GroupBy(w => w.Person ?? ""))
            {
                inc[$"c.{hour}.{(group.Key == "" ? AgentsKey : group.Key)}"] = group.Count();
            }

            await Docs.UpdateOneAsync(
                new BsonDocument("_id", Id(vaultId, day)),
                new BsonDocument
                {
                    { "$inc", inc },
                    { "$setOnInsert", new BsonDocument { { "vault", vaultId }, { "day", day }, { "expires", day.AddDays(Days + 1) } } },
                },
                new UpdateOptions { IsUpsert = true },
                ct);
        }
        catch (Exception e) when (e is MongoException or TimeoutException)
        {
            log.LogWarning(e, "A write's count for the activity chart was lost");
        }
    }

    /// <summary>
    /// The last <see cref="Days"/> days of <paramref name="vaultId"/>, today last, in <paramref name="zone"/>'s days: each
    /// hour's counts fall on the local day they began in. <paramref name="you"/> is the viewer's own key
    /// (<see cref="PersonTag"/>); every other person's writes are "others". Days without a write are there, as zeros.
    /// </summary>
    public async Task<IReadOnlyList<ActivityDay>> DaysAsync(string vaultId, string? you, TimeZoneInfo zone, DateTime now, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(now, zone));
        var first = today.AddDays(-(Days - 1));
        // A day of the zone overlaps up to two UTC days on either side.
        var from = first.ToDateTime(TimeOnly.MinValue).AddDays(-1);
        var docs = await Docs.Find(new BsonDocument { { "vault", vaultId }, { "day", new BsonDocument("$gte", from) } }).ToListAsync(ct);

        var totals = new Dictionary<DateOnly, (int You, int Others, int Agents)>();
        foreach (var doc in docs)
        {
            var day = DateTime.SpecifyKind(doc["day"].ToUniversalTime(), DateTimeKind.Utc);
            if (!doc.TryGetValue("c", out var hours)) continue;
            foreach (var hour in hours.AsBsonDocument)
            {
                if (!int.TryParse(hour.Name, NumberStyles.None, CultureInfo.InvariantCulture, out var h)) continue;
                var local = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(day.AddHours(h), zone));
                if (local < first || local > today) continue;
                var (y, o, a) = totals.GetValueOrDefault(local);
                foreach (var count in hours[hour.Name].AsBsonDocument)
                {
                    var n = count.Value.ToInt32();
                    if (count.Name == AgentsKey) a += n;
                    else if (count.Name == you) y += n;
                    else o += n;
                }

                totals[local] = (y, o, a);
            }
        }

        return [.. Enumerable.Range(0, Days).Select(i =>
        {
            var d = first.AddDays(i);
            var (y, o, a) = totals.GetValueOrDefault(d);
            return new ActivityDay(d, y, o, a);
        })];
    }

    /// <summary>For the deletion of vaults, in its transaction: their counts go with them.</summary>
    internal static Task DeleteOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct) =>
        db.GetCollection<BsonDocument>(CollectionName).DeleteManyAsync(s, new BsonDocument("vault", new BsonDocument("$in", new BsonArray(vaultIds))), cancellationToken: ct);

    private static string Id(string vaultId, DateTime day) => $"{vaultId}/{day:yyyy-MM-dd}";

    private static string Base64Url(ReadOnlySpan<byte> bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        await Docs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<BsonDocument>(new BsonDocument("expires", 1), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
                new CreateIndexModel<BsonDocument>(new BsonDocument { { "vault", 1 }, { "day", 1 } }),
            ],
            ct);
        _ready = true;
    }
}
