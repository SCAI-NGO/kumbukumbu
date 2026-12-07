// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Curl;

/// <summary>
/// The fetch log (named sources and curl design §7, decision 5): one entry per fetch tried, refusals included, in the
/// collection <c>fetches</c>, kept 90 days. In the clear, so that counting and redaction need no key: the vault, the
/// person, the credential (its kind and id), the site's id, the time, the status, bytes and duration. Sealed under the
/// vault key (or, for an entry without a vault, and for one logged while its vault is being re-keyed, under the person's
/// key from the curl key): the source, the URL's host
/// and path without its query string (it may hold data, so it is never kept, sealed or not), the target, the content
/// types, and apart from them the app's name, which a redaction removes with the person. Who sees what: a vault's owner
/// and maintainers (by role, whatever the credential's right) every entry of it, a member her own; everyone her own
/// entries without a vault, the app that made one and her own session ("Fetches of my apps") only. People are shown as the
/// writers of notes are (<see cref="WriterLabels"/>): a member sees the owner by display name and every other member as
/// "another user", the owner sees a member by her label. Bounded (audit 0.8.0, S8-20): a path is kept to
/// <see cref="MaxPath"/> characters, and past <see cref="RefusalsPerHour"/> refused tries of a person in an hour, a
/// refusal is counted in the last entry of its kind (<see cref="FetchDocument.More"/>) instead of logged as one more.
/// </summary>
public sealed class FetchLog(IMongoDatabase db, CurlKey key, VaultCatalog catalog, TimeProvider time)
{
    public const string CollectionName = "fetches";

    /// <summary>The purpose of the vault key's derivation for the sealed parts of an entry (<see cref="VaultCatalog.SealForVault"/>).</summary>
    internal const string Purpose = "kumbu/v1/fetch-log";

    public static readonly TimeSpan Retention = TimeSpan.FromDays(90);

    /// <summary>The most entries a list gives (<c>curl log --list</c>, the window).</summary>
    public const int MaxList = 200;

    /// <summary>The most of a URL's path kept; a longer one is cut, with its length.</summary>
    public const int MaxPath = 1024;

    /// <summary>Refused tries of a person logged one by one in an hour; past these, each is counted in the last of its kind.</summary>
    public const int RefusalsPerHour = 20;

    public const string DeletedUser = "deleted user";

    /// <summary>The app of an entry whose app isn't shown: a redacted one's, another member's, or one that doesn't open.</summary>
    public const string NoApp = "-";

    /// <summary>What a session's fetches are shown as made with.</summary>
    public const string WebApp = "web app";

    private volatile bool _ready;

    private IMongoCollection<FetchDocument> Docs { get; } = db.GetCollection<FetchDocument>(CollectionName);

    /// <summary>Logs one fetch <paramref name="caller"/> tried. The vault is the request's (<see cref="FetchRequest.Vault"/>),
    /// by the caller's name for it; one the caller doesn't have on this request is none.</summary>
    public async Task RecordAsync(RequestCaller caller, FetchRequest request, FetchResult result, string? siteId, TimeSpan duration, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var now = time.GetUtcNow().UtcDateTime;
        var access = request.Vault is { } name ? (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == name) : null;
        if (result.Refusal is { } refusal && caller.User?.Id is { } person && await FoldedAsync(person, caller.Reference.Id, access?.Id, refusal, now, ct)) return;
        var doc = new FetchDocument
        {
            Id = ObjectId.GenerateNewId(),
            Vault = access?.Id,
            User = caller.User?.Id,
            Credential = new FetchCredential { Kind = caller.Reference.Kind, Id = caller.Reference.Id },
            Site = siteId,
            At = now,
            Status = result.Refusal ?? result.Status.ToString(System.Globalization.CultureInfo.InvariantCulture),
            Refused = result.Refusal is not null,
            Bytes = result.Body.Length,
            DurationMs = (long)duration.TotalMilliseconds,
        };
        // Never under a key a re-keying is replacing: while it runs, under hers (UserSealed), which no pass has to reach.
        doc.UserSealed = access is not null && !catalog.IsCurrentObject(access.Vault);
        var url = request.Url;
        var details = new FetchDetails(
            In(access, request.Source), url.IsDefaultPort ? url.IdnHost : $"{url.IdnHost}:{url.Port}", Bounded(url.AbsolutePath), In(access, request.Target),
            result.ContentType, result.Sniffed);
        doc.Details = Seal(access, doc, DetailsContext, JsonSerializer.SerializeToUtf8Bytes(details));
        doc.App = Seal(access, doc, AppContext, Encoding.UTF8.GetBytes(caller.Kind == CallerKind.Session ? WebApp : caller.Writer));
        await Docs.InsertOneAsync(doc, cancellationToken: ct);
    }

    private static string Bounded(string path) => path.Length <= MaxPath ? path : $"{path[..MaxPath]}… ({path.Length} characters)";

    /// <summary>Past <see cref="RefusalsPerHour"/> refused tries of the person in the last hour, the refusal is counted in
    /// her last entry of the same credential, vault (or none) and status within that hour, so that it stays in the view of
    /// the vault it belongs to; false when it is to be logged as one.</summary>
    private async Task<bool> FoldedAsync(string person, string? credential, string? vault, string status, DateTime now, CancellationToken ct)
    {
        var f = Builders<FetchDocument>.Filter;
        var hour = f.Eq(d => d.User, person) & f.Eq(d => d.Refused, true) & f.Gte(d => d.At, now.AddHours(-1));
        if (await Docs.CountDocumentsAsync(hour, new CountOptions { Limit = RefusalsPerHour }, ct) < RefusalsPerHour) return false;
        var last = await Docs.Find(hour & f.Eq(d => d.Credential!.Id, credential) & f.Eq(d => d.Vault, vault) & f.Eq(d => d.Status, status))
            .SortByDescending(d => d.At).Project(d => d.Id).FirstOrDefaultAsync(ct);
        if (last == ObjectId.Empty) return false;
        await Docs.UpdateOneAsync(f.Eq(d => d.Id, last), Builders<FetchDocument>.Update.Inc(d => d.More, 1), cancellationToken: ct);
        return true;
    }

    /// <summary>A path of the logged vault as the vault stores it; null for none, and for one in another vault, whose name
    /// is the caller's and not for the vault's other readers.</summary>
    private static string? In(VaultAccess? access, VaultPath? path) =>
        access is not null && path is not null && path.Vault == access.Name ? access.ToVault(path).Value : null;

    /// <summary>For the settings' usage line, of her own fetches with each of her sites, over every vault and none: how
    /// many in the log's 90 days, how many in the last 7, and the last one's app and vault, by her name for it; neither
    /// for a vault she no longer has, whose key would open the app's name. Fetches into a vault her session hides aren't
    /// counted, and neither are those without a vault of an app that covers only hidden vaults (<paramref name="hiddenApps"/>,
    /// audit 0.8.0, L8-11).</summary>
    public async Task<IReadOnlyDictionary<string, SiteUsage>> UsageAsync(RequestCaller caller, IReadOnlySet<string> hiddenApps, CancellationToken ct)
    {
        var me = caller.User!.Id;
        var since = time.GetUtcNow().UtcDateTime.AddDays(-7);
        var vaults = (await caller.OpenVaultsAsync(ct)).ToDictionary(a => a.Id, StringComparer.Ordinal);
        var f = Builders<FetchDocument>.Filter;
        var groups = await Docs.Aggregate()
            .Match(f.Eq(d => d.User, me) & f.Ne(d => d.Site, null) & Visible(await caller.HiddenIdsAsync(ct), hiddenApps))
            // By site, then the newest first, as the index of person, site and time has them: Last is a site's newest.
            .Sort(Builders<FetchDocument>.Sort.Ascending(d => d.Site).Descending(d => d.At))
            // More is absent on most entries, and $sum leaves out what is absent.
            .Group(d => d.Site, g => new
            {
                Site = g.Key, Count = g.Count() + g.Sum(d => d.More), Recent = g.Sum(d => d.At >= since ? 1 : 0) + g.Sum(d => d.At >= since ? d.More : 0), Last = g.First(),
            })
            .ToListAsync(ct);
        if (groups.Count == 0) return new Dictionary<string, SiteUsage>(StringComparer.Ordinal);
        return groups.ToDictionary(
            g => g.Site!,
            g =>
            {
                VaultAccess? access = null;
                if (g.Last.Vault is { } vault && !vaults.TryGetValue(vault, out access)) return new SiteUsage(g.Count, g.Recent, null, null);
                var app = Open(access, g.Last, AppContext, g.Last.App) is { } name ? Encoding.UTF8.GetString(name) : null;
                return new SiteUsage(g.Count, g.Recent, app, access?.Name);
            },
            StringComparer.Ordinal);
    }

    /// <summary>Entries of no vault her session hides, and none without a vault of an app among <paramref name="hiddenApps"/>
    /// (one that covers only hidden vaults).</summary>
    private static FilterDefinition<FetchDocument> Visible(IReadOnlySet<string> hiddenVaults, IReadOnlySet<string> hiddenApps)
    {
        var f = Builders<FetchDocument>.Filter;
        return f.Nin(d => d.Vault, hiddenVaults) & (f.Ne(d => d.Vault, null) | f.Nin(d => d.Credential!.Id, hiddenApps));
    }

    /// <summary>The entries <paramref name="query"/> asks for that <paramref name="caller"/> may see, counted by person,
    /// app and source, the most recent first.</summary>
    public async Task<IReadOnlyList<FetchSummaryRow>> SummaryAsync(RequestCaller caller, FetchLogQuery query, CancellationToken ct, IReadOnlySet<string>? hiddenApps = null)
    {
        var rows = new Dictionary<(string Person, string App, string? Source), (int Count, DateTime Last, VaultPath? Source)>();
        await foreach (var e in ReadAsync(caller, query with { Before = null }, hiddenApps, ct))
        {
            var group = (e.Person, e.App, e.Source?.Value);
            rows[group] = rows.TryGetValue(group, out var row) ? (row.Count + e.Tries, row.Last, row.Source) : (e.Tries, e.At, e.Source);
        }

        return [.. rows.Select(r => new FetchSummaryRow(r.Value.Count, r.Key.Person, r.Key.App, r.Value.Source, r.Value.Last)).OrderByDescending(r => r.Last)];
    }

    /// <summary>The entries <paramref name="query"/> asks for that <paramref name="caller"/> may see, newest first, at most
    /// <paramref name="limit"/> and never more than <see cref="MaxList"/>.</summary>
    public async Task<IReadOnlyList<FetchLogEntry>> ListAsync(RequestCaller caller, FetchLogQuery query, int limit, CancellationToken ct, IReadOnlySet<string>? hiddenApps = null)
    {
        limit = Math.Clamp(limit, 0, MaxList);
        var entries = new List<FetchLogEntry>();
        if (limit == 0) return entries;
        await foreach (var e in ReadAsync(caller, query, hiddenApps, ct))
        {
            entries.Add(e);
            if (entries.Count == limit) break;
        }

        return entries;
    }

    /// <summary>The entries the caller may see, newest first, as she is shown them.</summary>
    private async IAsyncEnumerable<FetchLogEntry> ReadAsync(
        RequestCaller caller, FetchLogQuery query, IReadOnlySet<string>? hiddenApps, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
    {
        var me = caller.User?.Id;
        var vault = query.Vault ?? query.Source?.Vault;
        if (query.Vault is not null && query.Source is not null && query.Source.Vault != query.Vault) yield break;
        var vaults = (await caller.OpenVaultsAsync(ct)).Where(a => vault is null || a.Name == vault).ToDictionary(a => a.Id, StringComparer.Ordinal);

        var f = Builders<FetchDocument>.Filter;
        var seen = new List<FilterDefinition<FetchDocument>>();
        foreach (var access in vaults.Values)
        {
            seen.Add(SeesAll(access) && !query.Own ? f.Eq(d => d.Vault, access.Id) : f.Eq(d => d.Vault, access.Id) & f.Eq(d => d.User, me));
        }

        // Her own entries without a vault: they have no source, and belong to every vault's view and none. Her session sees
        // them all; a key or connection only its own, whatever vaults it covers (audit 0.8.0, L8-12).
        if (vault is null && me is not null)
        {
            var own = f.Eq(d => d.Vault, null) & f.Eq(d => d.User, me);
            if (caller.Kind != CallerKind.Session) own &= f.Eq(d => d.Credential!.Id, caller.Reference.Id);
            else if (hiddenApps is { Count: > 0 }) own &= f.Nin(d => d.Credential!.Id, hiddenApps);
            seen.Add(own);
        }

        if (seen.Count == 0) yield break;
        var filter = f.Or(seen);
        if (query.Since is { } since) filter &= f.Gte(d => d.At, since);
        if (query.Before is { } before)
        {
            var at = DateTime.SpecifyKind(before.At, DateTimeKind.Utc);
            filter &= before.Id is { } id && ObjectId.TryParse(id, out var beforeId)
                ? f.Lt(d => d.At, at) | (f.Eq(d => d.At, at) & f.Lt(d => d.Id, beforeId))
                : f.Lt(d => d.At, at);
        }

        await EnsureReadyAsync(ct);
        var people = new People(db, caller);
        using var cursor = await Docs.Find(filter).Sort(Builders<FetchDocument>.Sort.Descending(d => d.At).Descending(d => d.Id)).ToCursorAsync(ct);
        while (await cursor.MoveNextAsync(ct))
        {
            foreach (var doc in cursor.Current)
            {
                var access = doc.Vault is null ? null : vaults[doc.Vault];
                var details = Details(Open(access, doc, DetailsContext, doc.Details));
                var source = Path(access, details?.Source);
                if (query.Source is not null && source != query.Source) continue;
                var person = await people.PersonAsync(doc, access, ct);
                var app = doc.Redacted || person == WriterLabels.AnotherUser ? NoApp
                    : Open(access, doc, AppContext, doc.App) is { } name ? Encoding.UTF8.GetString(name) : NoApp;
                yield return new FetchLogEntry(
                    DateTime.SpecifyKind(doc.At, DateTimeKind.Utc), person, app, source, details?.Host ?? "", details?.Path ?? "", Path(access, details?.Target), doc.Status, doc.Bytes,
                    TimeSpan.FromMilliseconds(doc.DurationMs), details?.ContentType, details?.Sniffed, doc.Id.ToString(), 1 + doc.More);
            }
        }
    }

    /// <summary>The vault's owner and maintainers see all its entries, by role: a member's key with a lesser right still
    /// acts for her as maintainer here, as the log is about the vault's people, not about what the key may change.</summary>
    private static bool SeesAll(VaultAccess access) => access.IsOwner || (access.Membership is { } m && VaultCatalog.LevelOf(m) >= AccessLevel.Maintain);

    /// <summary>A stored path in the caller's view; null for none, or one that doesn't parse.</summary>
    private static VaultPath? Path(VaultAccess? access, string? stored) =>
        stored is not null && access is not null && VaultPath.TryParse(stored, out var path) ? access.ToCaller(path) : null;

    internal const string DetailsContext = "fetch";
    internal const string AppContext = "fetch-app";

    /// <summary>Binds a sealed part to its entry, its vault (or person) and what it is.</summary>
    internal static string Aad(string context, FetchDocument doc) => $"{context}:{doc.Vault ?? "user:" + doc.User}:{doc.Id}";

    /// <summary>Under the vault key, or (<see cref="FetchDocument.UnderUserKey"/>) under the person's key from the curl key;
    /// nothing for neither (the dev token).</summary>
    private byte[]? Seal(VaultAccess? access, FetchDocument doc, string context, byte[] plain) =>
        !doc.UnderUserKey ? access!.Vault.SealFetchLog(plain, Aad(context, doc))
        : doc.User is { } user ? VaultCrypto.Seal(key.ForLog(user), plain, Aad(context, doc))
        : null;

    /// <summary>What <see cref="Seal"/> sealed; null when there is none, or it doesn't open: a redacted entry without a vault
    /// (its person, and so its key, is gone), the curl key changed, or written under a vault key a re-keying replaced
    /// meanwhile.</summary>
    private byte[]? Open(VaultAccess? access, FetchDocument doc, string context, byte[]? sealedBlob)
    {
        if (sealedBlob is null) return null;
        try
        {
            return !doc.UnderUserKey ? access!.Vault.OpenFetchLog(sealedBlob, Aad(context, doc))
                : doc.User is { } user ? VaultCrypto.Open(key.ForLog(user), sealedBlob, Aad(context, doc))
                : null;
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private static FetchDetails? Details(byte[]? plain)
    {
        if (plain is null) return null;
        try
        {
            return JsonSerializer.Deserialize<FetchDetails>(plain);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>How many entries a re-keying reseals at once: per batch of its passes, and at most in its finish.</summary>
    internal const int ResealBatch = 500;

    /// <summary>A re-keying stops passing over the log after this many passes that each still found something to change.</summary>
    private const int MaxResealPasses = 10;

    /// <summary>
    /// For a re-keying, beside its passes over the vault's content and before its finish: the vault's entries under
    /// <paramref name="oldKey"/>, sealed again under <paramref name="newKey"/>, in batches of <see cref="ResealBatch"/>,
    /// each write conditional on what was read; passes repeat until one finds nothing to change. Since the run began,
    /// entries of the vault are sealed under their person's key (<see cref="FetchDocument.UserSealed"/>), so the passes
    /// end however many fetches are logged meanwhile. An entry that opens under neither key is left as it is.
    /// </summary>
    internal static async Task ResealAsync(IMongoDatabase db, string vaultId, byte[] oldKey, byte[] newKey, CancellationToken ct)
    {
        var docs = db.GetCollection<FetchDocument>(CollectionName);
        var f = Builders<FetchDocument>.Filter;
        for (var pass = 0; pass < MaxResealPasses; pass++)
        {
            var changed = 0;
            ObjectId? after = null;
            while (true)
            {
                var filter = f.Eq(d => d.Vault, vaultId) & f.Ne(d => d.UserSealed, true);
                if (after is { } last) filter &= f.Gt(d => d.Id, last);
                var page = await docs.Find(filter).SortBy(d => d.Id).Limit(ResealBatch).ToListAsync(ct);
                if (page.Count == 0) break;
                var writes = Resealed(page, vaultId, oldKey, newKey);
                if (writes.Count > 0) await docs.BulkWriteAsync(writes, new BulkWriteOptions { IsOrdered = false }, ct);
                changed += writes.Count;
                after = page[^1].Id;
            }

            if (changed == 0) return;
        }
    }

    /// <summary>
    /// For a re-keying's finish, in its transaction: what <see cref="ResealAsync"/> may have missed, an entry that a
    /// request sealed under the old key just as the run began. At most <see cref="ResealBatch"/> of those logged since
    /// <paramref name="since"/>, so the finish's work doesn't grow with the log; any beyond show without their details.
    /// </summary>
    internal static async Task ResealInAsync(IMongoDatabase db, IClientSessionHandle s, string vaultId, byte[] oldKey, byte[] newKey, DateTime since, CancellationToken ct)
    {
        var docs = db.GetCollection<FetchDocument>(CollectionName);
        var f = Builders<FetchDocument>.Filter;
        var late = await docs.Find(s, f.Eq(d => d.Vault, vaultId) & f.Ne(d => d.UserSealed, true) & f.Gte(d => d.At, since))
            .SortByDescending(d => d.At).Limit(ResealBatch).ToListAsync(ct);
        var writes = Resealed(late, vaultId, oldKey, newKey);
        if (writes.Count > 0) await docs.BulkWriteAsync(s, writes, cancellationToken: ct);
    }

    /// <summary>The writes that seal <paramref name="docs"/> under <paramref name="newKey"/>: none for one that already opens
    /// under it, or opens under neither key. Each is conditional on the details it read.</summary>
    private static List<WriteModel<FetchDocument>> Resealed(IEnumerable<FetchDocument> docs, string vaultId, byte[] oldKey, byte[] newKey)
    {
        var update = Builders<FetchDocument>.Update;
        var f = Builders<FetchDocument>.Filter;
        var writes = new List<WriteModel<FetchDocument>>();
        foreach (var doc in docs)
        {
            if (doc.Details is not { } details || Opens(newKey, doc, DetailsContext, details) || Reseal(doc, DetailsContext, details) is not { } resealed) continue;
            var change = update.Set(d => d.Details, resealed);
            if (doc.App is { } app && Reseal(doc, AppContext, app) is { } name) change = change.Set(d => d.App, name);
            writes.Add(new UpdateOneModel<FetchDocument>(f.Eq(d => d.Id, doc.Id) & f.Eq(d => d.Details, details), change));
        }

        return writes;

        byte[]? Reseal(FetchDocument doc, string context, byte[] sealedBlob)
        {
            try
            {
                return VaultCatalog.SealForVault(newKey, vaultId, Purpose, VaultCatalog.OpenForVault(oldKey, vaultId, Purpose, sealedBlob, Aad(context, doc)), Aad(context, doc));
            }
            catch (CryptographicException)
            {
                return null;
            }
        }

        bool Opens(byte[] vaultKey, FetchDocument doc, string context, byte[] sealedBlob)
        {
            try
            {
                VaultCatalog.OpenForVault(vaultKey, vaultId, Purpose, sealedBlob, Aad(context, doc));
                return true;
            }
            catch (CryptographicException)
            {
                return false;
            }
        }
    }

    /// <summary>For an account's deletion, in its transaction (design §7): her entries in vaults keep their counts, but
    /// lose her id, her credential and its app's name, and show as <see cref="DeletedUser"/>; those sealed under her key
    /// lose their details too. Her entries without a vault go: they count for no vault and no one (audit 0.8.0, L8-13).</summary>
    internal static async Task RedactInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct)
    {
        var docs = db.GetCollection<FetchDocument>(CollectionName);
        await docs.DeleteManyAsync(s, d => d.User == userId && d.Vault == null, cancellationToken: ct);
        await docs.UpdateManyAsync(s, d => d.User == userId && d.UserSealed, Builders<FetchDocument>.Update.Unset(d => d.Details), cancellationToken: ct);
        await docs.UpdateManyAsync(
            s,
            d => d.User == userId,
            Builders<FetchDocument>.Update.Unset(d => d.User).Unset(d => d.Credential).Unset(d => d.App).Set(d => d.Redacted, true),
            cancellationToken: ct);
    }

    /// <summary>For the deletion of vaults, in its transaction: their entries go with them.</summary>
    internal static Task DeleteOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct) =>
        db.GetCollection<FetchDocument>(CollectionName).DeleteManyAsync(s, Builders<FetchDocument>.Filter.In(d => d.Vault, vaultIds), cancellationToken: ct);

    internal async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var keys = Builders<FetchDocument>.IndexKeys;
        await Docs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<FetchDocument>(keys.Ascending(d => d.At), new CreateIndexOptions { ExpireAfter = Retention }),
                new CreateIndexModel<FetchDocument>(keys.Ascending(d => d.Vault).Descending(d => d.At)),
                // UsageAsync's match and its sort, by site and then the newest first.
                new CreateIndexModel<FetchDocument>(keys.Ascending(d => d.User).Ascending(d => d.Site).Descending(d => d.At)),
                new CreateIndexModel<FetchDocument>(keys.Ascending(d => d.User).Descending(d => d.At)),
            ],
            ct);
        // Replaced by the one above, which serves its queries too.
        try
        {
            await Docs.Indexes.DropOneAsync("user_1_site_1", ct);
        }
        catch (MongoCommandException e) when (e.Code is 26 or 27)
        {
            // No such collection or index (any more).
        }

        _ready = true;
    }

    /// <summary>How the people of entries are shown to one caller, the names read once per call.</summary>
    private sealed class People(IMongoDatabase db, RequestCaller caller)
    {
        private readonly Dictionary<string, string> _owners = new(StringComparer.Ordinal);
        private readonly Dictionary<string, IReadOnlyDictionary<string, string>> _labels = new(StringComparer.Ordinal);

        public async ValueTask<string> PersonAsync(FetchDocument doc, VaultAccess? access, CancellationToken ct)
        {
            if (doc.Redacted || doc.User is not { } user) return DeletedUser;
            if (user == caller.User?.Id) return caller.User!.Username;
            if (access is null) return WriterLabels.AnotherUser;
            if (access.Membership is { } membership)
            {
                if (user != membership.Owner) return WriterLabels.AnotherUser;
                if (!_owners.TryGetValue(user, out var owner))
                {
                    var display = await db.GetCollection<Accounts.UserDocument>("users").Find(u => u.Id == user).Project(u => u.Display).FirstOrDefaultAsync(ct);
                    _owners[user] = owner = WriterLabels.Owner(display);
                }

                return owner;
            }

            if (!_labels.TryGetValue(access.Id, out var labels)) _labels[access.Id] = labels = await LabelsAsync(access.Vault, ct);
            return labels.TryGetValue(user, out var label) ? label : WriterLabels.FormerMember;
        }

        /// <summary>The owner's labels of the vault's members, by user id; an active membership's over an ended one's.</summary>
        private async Task<IReadOnlyDictionary<string, string>> LabelsAsync(UnlockedVault vault, CancellationToken ct)
        {
            var labels = new Dictionary<string, string>(StringComparer.Ordinal);
            var docs = await db.GetCollection<MembershipDocument>(Memberships.CollectionName).Find(m => m.Vault == vault.Id && m.Member != null).ToListAsync(ct);
            foreach (var m in docs.OrderBy(m => m.Status == MembershipStatus.Active))
            {
                try
                {
                    labels[m.Member!] = WriterLabels.Sanitise(Encoding.UTF8.GetString(vault.OpenForMembership(Memberships.LabelPurpose, m.Label, $"membership-label:{m.Vault}:{m.Id}")));
                }
                catch (CryptographicException)
                {
                    // A label that doesn't open names nobody: the member shows as a former one.
                }
            }

            return labels;
        }
    }

    /// <summary><see cref="IFetchLog"/> for the caller of this request, for <c>curl log</c>. A session leaves out what apps
    /// that cover only vaults it hides fetched without a vault, as the web app's views do.</summary>
    public sealed class ForCaller(FetchLog log, RequestCaller caller, ApiKeys keys, Connections connections) : IFetchLog
    {
        public async Task<IReadOnlyList<FetchSummaryRow>> SummaryAsync(FetchLogQuery query, CancellationToken ct) =>
            await log.SummaryAsync(caller, query with { Own = false }, ct, await HiddenAppsAsync(ct));

        public async Task<IReadOnlyList<FetchLogEntry>> ListAsync(FetchLogQuery query, int limit, CancellationToken ct) =>
            await log.ListAsync(caller, query with { Own = false }, limit, ct, await HiddenAppsAsync(ct));

        private async Task<IReadOnlySet<string>?> HiddenAppsAsync(CancellationToken ct) =>
            caller.Kind == CallerKind.Session ? await FetchSitesApi.HiddenAppsAsync(caller, keys, connections, ct) : null;
    }
}

/// <summary>Her fetches with one of her sites (<see cref="FetchLog.UsageAsync"/>): <c>Uses</c> over the log's 90 days,
/// <c>Recent</c> over the last 7; the last one's app, and vault by her name for it, where she can see them.</summary>
public sealed record SiteUsage(int Uses, int Recent, string? LastApp, string? LastVault)
{
    public static readonly SiteUsage None = new(0, 0, null, null);
}

/// <summary>What is sealed of an entry: paths as the vault stores them.</summary>
internal sealed record FetchDetails(string? Source, string Host, string Path, string? Target, string? ContentType, string? Sniffed);

/// <summary>An entry of the fetch log (collection <c>fetches</c>), as <see cref="FetchLog"/> describes it.</summary>
[BsonIgnoreExtraElements]
public sealed class FetchDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    /// <summary>The vault's id; none for a fetch to the output of a URL given as it is.</summary>
    [BsonElement("vault"), BsonIgnoreIfNull]
    public string? Vault { get; set; }

    /// <summary>The person's id; gone once she is deleted (<see cref="Redacted"/>), and none for the dev token.</summary>
    [BsonElement("user"), BsonIgnoreIfNull]
    public string? User { get; set; }

    [BsonElement("credential"), BsonIgnoreIfNull]
    public FetchCredential? Credential { get; set; }

    /// <summary>The id of her site the URL matched; none for none (refused, or any public site).</summary>
    [BsonElement("site"), BsonIgnoreIfNull]
    public string? Site { get; set; }

    [BsonElement("at")]
    public DateTime At { get; set; }

    /// <summary>The HTTP status, or the refusal's reason (<see cref="FetchRefusals"/>).</summary>
    [BsonElement("status")]
    public string Status { get; set; } = "";

    [BsonElement("bytes")]
    public long Bytes { get; set; }

    [BsonElement("durationMs")]
    public long DurationMs { get; set; }

    /// <summary><see cref="FetchDetails"/>, sealed.</summary>
    [BsonElement("details"), BsonIgnoreIfNull]
    public byte[]? Details { get; set; }

    /// <summary>The app's name, sealed apart from the details so that a redaction can remove it.</summary>
    [BsonElement("app"), BsonIgnoreIfNull]
    public byte[]? App { get; set; }

    [BsonElement("redacted"), BsonIgnoreIfDefault]
    public bool Redacted { get; set; }

    /// <summary>A refusal: these are bounded per person and hour (<see cref="FetchLog.RefusalsPerHour"/>).</summary>
    [BsonElement("refused"), BsonIgnoreIfDefault]
    public bool Refused { get; set; }

    /// <summary>How many more refusals of the same kind this entry stands for, counted instead of logged.</summary>
    [BsonElement("more"), BsonIgnoreIfDefault]
    public int More { get; set; }

    /// <summary>Of a vault, but sealed under the person's key from the curl key: logged while the vault was being
    /// re-keyed, whose old key is on its way out and whose new one the request doesn't hold.</summary>
    [BsonElement("userSealed"), BsonIgnoreIfDefault]
    public bool UserSealed { get; set; }

    /// <summary>Sealed under the person's key: without a vault, or <see cref="UserSealed"/>.</summary>
    [BsonIgnore]
    public bool UnderUserKey => Vault is null || UserSealed;
}

/// <summary>The credential a fetch was made with, as a write's reference names it (<see cref="WriterRef"/>): its kind
/// (<c>session</c>, <c>agent</c>, <c>device</c>) and the key's or connection's id.</summary>
public sealed class FetchCredential
{
    [BsonElement("kind")]
    public string Kind { get; set; } = "";

    [BsonElement("id"), BsonIgnoreIfNull]
    public string? Id { get; set; }
}
