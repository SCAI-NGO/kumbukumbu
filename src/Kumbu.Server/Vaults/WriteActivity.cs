// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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
/// How much was written into each vault, per hour (activity chart design §3, ADR 0078): one document per vault in
/// <c>write_counts</c>, its counts sealed under a key from the vault key, so that the database shows no timeline of the
/// vault's writing. Inside the seal: per UTC hour, an agents' count and one per person, keyed <c>o</c> for the owner and,
/// for a member, by a hash of her writer id (<see cref="PersonTag"/>). No content, no paths, no names. In the clear only
/// the vault id, a revision and the sealed bytes, padded to steps of <see cref="PadBytes"/>; hours more than a day older
/// than <see cref="Days"/> (<c>KUMBU_ACTIVITY_DAYS</c>; a viewer's local day reaches into the UTC day before it) are
/// dropped at each count. Counted under the vault's gate after a write commits, so that nothing else changes the
/// document meanwhile and a re-keying (which holds the gate) never meets a count under the old key. Counting is best
/// effort: the write it follows stands whether or not its count does.
/// </summary>
public sealed class WriteActivity(IMongoDatabase db, int days, ILogger log)
{
    public const string CollectionName = "write_counts";

    /// <summary>Where 0.9.0 kept the counts in the clear; dropped once per process (ADR 0078).</summary>
    internal const string LegacyCollectionName = "write_activity";

    /// <summary>The purpose of the key the counts are sealed under, derived from the vault key with the vault id.</summary>
    internal const string Purpose = "kumbu/v1/write-activity";

    /// <summary>The key of the owner's own writes in a day's counts.</summary>
    public const string OwnerTag = "o";

    /// <summary>The sealed counts are padded to a multiple of this, so their size says little about how busy the vault was.</summary>
    internal const int PadBytes = 4096;

    private const string AgentsKey = "a";

    private const string HashLabel = "kumbu/v1/write-activity:";

    private const string HourFormat = "yyyy-MM-dd'T'HH";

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

    /// <summary>Counts <paramref name="writes"/> into <paramref name="vault"/>'s hour of <paramref name="at"/>: one read
    /// and one write of the vault's document, under the vault's gate, which the caller holds. A failure is logged, never
    /// thrown: the write it counts has committed. Counts that no longer open are started afresh.</summary>
    internal async Task RecordAsync(UnlockedVault vault, IReadOnlyCollection<CountedWrite> writes, DateTime at, CancellationToken ct = default)
    {
        if (writes.Count == 0) return;
        try
        {
            await EnsureReadyAsync(ct);
            var doc = await Docs.Find(new BsonDocument("_id", vault.Id)).FirstOrDefaultAsync(ct);
            var revision = doc?["rev"].ToInt64() ?? 0;
            var counts = doc is null ? [] : Open(vault, doc) ?? [];
            var hour = at.ToString(HourFormat, CultureInfo.InvariantCulture);
            var keep = at.Date.AddDays(-(Days + 1)).ToString(HourFormat, CultureInfo.InvariantCulture);
            foreach (var old in counts.Keys.Where(k => string.CompareOrdinal(k, keep) < 0).ToList()) counts.Remove(old);
            var inHour = counts.TryGetValue(hour, out var known) ? known : counts[hour] = [];
            foreach (var group in writes.GroupBy(w => w.Person ?? AgentsKey))
            {
                inHour[group.Key] = inHour.GetValueOrDefault(group.Key) + group.Count();
            }

            var next = new BsonDocument { { "_id", vault.Id }, { "rev", revision + 1 }, { "blob", Seal(vault, revision + 1, counts) } };
            if (doc is null) await Docs.InsertOneAsync(next, cancellationToken: ct);
            else if ((await Docs.ReplaceOneAsync(new BsonDocument { { "_id", vault.Id }, { "rev", revision } }, next, cancellationToken: ct)).MatchedCount != 1)
            {
                log.LogWarning("A write's count for the activity chart was lost: the vault's counts changed meanwhile");
            }
        }
        catch (Exception e) when (e is MongoException or TimeoutException)
        {
            log.LogWarning(e, "A write's count for the activity chart was lost");
        }
    }

    /// <summary>
    /// The last <see cref="Days"/> days of <paramref name="vault"/>, today last, in <paramref name="zone"/>'s days: each
    /// hour's counts fall on the local day they began in. <paramref name="you"/> is the viewer's own key
    /// (<see cref="PersonTag"/>); every other person's writes are "others". Days without a write are there, as zeros.
    /// </summary>
    internal async Task<IReadOnlyList<ActivityDay>> DaysAsync(UnlockedVault vault, string? you, TimeZoneInfo zone, DateTime now, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(now, zone));
        var first = today.AddDays(-(Days - 1));
        var doc = await Docs.Find(new BsonDocument("_id", vault.Id)).FirstOrDefaultAsync(ct);
        var counts = doc is null ? [] : Open(vault, doc) ?? [];

        var totals = new Dictionary<DateOnly, (int You, int Others, int Agents)>();
        foreach (var (key, hour) in counts)
        {
            if (!DateTime.TryParseExact(key, HourFormat, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var at)) continue;
            var local = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(at, DateTimeKind.Utc), zone));
            if (local < first || local > today) continue;
            var (y, o, a) = totals.GetValueOrDefault(local);
            foreach (var (person, n) in hour)
            {
                if (person == AgentsKey) a += n;
                else if (person == you) y += n;
                else o += n;
            }

            totals[local] = (y, o, a);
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
        db.GetCollection<BsonDocument>(CollectionName).DeleteManyAsync(s, new BsonDocument("_id", new BsonDocument("$in", new BsonArray(vaultIds))), cancellationToken: ct);

    /// <summary>
    /// For the finish of a re-keying, in its transaction: the vault's counts sealed again under the new key, with their
    /// revision. Counts that open under neither key are dropped, as they could never be read again; it is a chart.
    /// </summary>
    internal static async Task ResealInAsync(IMongoDatabase db, IClientSessionHandle s, string vaultId, byte[] oldKey, byte[] newKey, CancellationToken ct)
    {
        var docs = db.GetCollection<BsonDocument>(CollectionName);
        var doc = await docs.Find(s, new BsonDocument("_id", vaultId)).FirstOrDefaultAsync(ct);
        if (doc is null) return;
        var aad = Aad(vaultId, doc["rev"].ToInt64());
        var blob = doc["blob"].AsByteArray;
        byte[] plain;
        try
        {
            plain = VaultCatalog.OpenForVault(oldKey, vaultId, Purpose, blob, aad);
        }
        catch (CryptographicException)
        {
            if (Opens(newKey)) return;
            await docs.DeleteOneAsync(s, new BsonDocument("_id", vaultId), cancellationToken: ct);
            return;
        }

        await docs.UpdateOneAsync(
            s, new BsonDocument("_id", vaultId), new BsonDocument("$set", new BsonDocument("blob", VaultCatalog.SealForVault(newKey, vaultId, Purpose, plain, aad))), cancellationToken: ct);

        bool Opens(byte[] key)
        {
            try
            {
                VaultCatalog.OpenForVault(key, vaultId, Purpose, blob, aad);
                return true;
            }
            catch (CryptographicException)
            {
                return false;
            }
        }
    }

    /// <summary>Bound to the vault and the revision: another vault's counts, or an older revision put back, don't open.</summary>
    private static string Aad(string vaultId, long revision) => $"write-activity:{vaultId}:{revision}";

    private static byte[] Seal(UnlockedVault vault, long revision, Dictionary<string, Dictionary<string, int>> counts)
    {
        var json = JsonSerializer.SerializeToUtf8Bytes(counts);
        // Spaces after the JSON, which its reader skips.
        var padded = new byte[(json.Length / PadBytes + 1) * PadBytes];
        json.CopyTo(padded, 0);
        padded.AsSpan(json.Length).Fill((byte)' ');
        return vault.SealActivity(padded, Aad(vault.Id, revision));
    }

    private Dictionary<string, Dictionary<string, int>>? Open(UnlockedVault vault, BsonDocument doc)
    {
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, int>>>(vault.OpenActivity(doc["blob"].AsByteArray, Aad(vault.Id, doc["rev"].ToInt64())));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            log.LogWarning(e, "The activity counts of vault {VaultId} don't open; they start afresh", vault.Id);
            return null;
        }
    }

    private static string Base64Url(ReadOnlySpan<byte> bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        // 0.9.0's counts were in the clear, per vault and day: they go, and the chart starts again (ADR 0078).
        await db.DropCollectionAsync(LegacyCollectionName, ct);
        _ready = true;
    }
}
