// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kumbu.Core.Zotero;
using Kumbu.Server.Net;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Zotero;

public static class ZoteroServices
{
    public const string HttpClientName = "zotero";

    /// <summary>The client and the one HTTP client it uses, which refuses redirects, cookies and proxies and connects only to
    /// a public address it resolved itself (as <see cref="Wikipedia.WikipediaServices"/>).</summary>
    public static IServiceCollection AddZoteroClient(this IServiceCollection services)
    {
        services.AddHttpClient(HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            UseProxy = false,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            ConnectCallback = (context, ct) => PublicAddresses.ConnectAsync(context, false, ct),
        });
        services.AddSingleton<ZoteroClient>();
        services.AddSingleton<IZotero>(sp => sp.GetRequiredService<ZoteroClient>());
        return services;
    }
}

/// <summary>The server's only way to Zotero: <c>https://api.zotero.org</c>, API version 3, every request with the key it is
/// asked with and no other. The one other host it reaches is where a file's 302 points, without the key. Library references and
/// item keys are checked before they reach a URL, and every answer is bounded. Nothing is retried; a Backoff header holds
/// the whole server back until it has passed, a 429 or a 5xx with Retry-After the key that was answered (Zotero limits per
/// key), and requests meanwhile fail unsent.</summary>
public sealed partial class ZoteroClient(IHttpClientFactory http, IOptions<KumbuOptions> options, TimeProvider time, ILogger<ZoteroClient> log) : IZotero
{
    public const string Origin = "https://api.zotero.org", Host = "api.zotero.org";
    public const int MaxInFlight = 2, PageSize = 100, ItemKeysPerRequest = 50, MaxPages = 200, MaxJsonBytes = 8 * 1024 * 1024;
    public static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(30), DefaultRetryAfter = TimeSpan.FromSeconds(30), FindCacheTime = TimeSpan.FromMinutes(5);

    // The one host a file's 302 may lead to: Zotero's file storage (an S3 bucket, seen live on 2026-12-13 as
    // zoterofilestorage.s3.us-east-1.amazonaws.com). Pinned so a redirect can't send the server to a host of someone's choosing.
    [GeneratedRegex(@"^zoterofilestorage\.s3(\.[a-z0-9-]+)?\.amazonaws\.com\z")]
    private static partial Regex StorageHostPattern();

    private readonly SemaphoreSlim _slots = new(MaxInFlight);
    private readonly ConcurrentDictionary<(string Key, string Library), Scan> _scans = new();

    // The instant, in UTC ticks, before which Zotero asked not to be asked again: by anyone (Backoff, or a Retry-After on
    // an error, about Zotero's load), and with one key, by its hash (a 429, about what that key asked).
    private long _busyUntil;
    private readonly ConcurrentDictionary<string, long> _keyBusyUntil = new(StringComparer.Ordinal);

    /// <summary>Asked before each request the current call sends: null lets it go, else the sentence it is refused with
    /// (<see cref="ZoteroRefusedException.RateLimited"/>). <see cref="ZoteroItems"/> sets it around a call, whose number of
    /// requests depends on Zotero's answers, so that each request counts against an agent's limits.</summary>
    internal static readonly AsyncLocal<Func<string?>?> Charge = new();

    /// <summary>How far a library has been paged through for <see cref="FindAsync"/>.</summary>
    private sealed class Scan(DateTimeOffset at)
    {
        public readonly SemaphoreSlim Lock = new(1);
        public readonly List<ZoteroHit> Hits = [];
        public readonly DateTimeOffset At = at;
        public int Next;
        public bool Complete;
    }

    public async Task<ZoteroKey> KeyAsync(string apiKey, CancellationToken ct)
    {
        using var json = await GetJsonAsync("keys/current", apiKey, ct) ?? throw Unreadable();
        var key = Read(() =>
        {
            var root = json.RootElement;
            var access = root.GetProperty("access");
            var user = access.TryGetProperty("user", out var u) ? u : default;
            var write = Flag(user, "write");
            var allGroups = false;
            var groupIds = new HashSet<string>(StringComparer.Ordinal);
            if (access.TryGetProperty("groups", out var groups) && groups.ValueKind == JsonValueKind.Object)
                foreach (var group in groups.EnumerateObject())
                {
                    write |= Flag(group.Value, "write");
                    if (!Flag(group.Value, "library")) continue;
                    if (group.Name == "all") allGroups = true; else groupIds.Add(group.Name);
                }
            return (UserId: root.GetProperty("userID").GetInt64(), Username: StringOrNull(root, "username") ?? "",
                Library: Flag(user, "library"), Notes: Flag(user, "notes"), Files: Flag(user, "files"), Write: write, allGroups, groupIds);
        });

        var libraries = new List<ZoteroLibrary>();
        if (key.allGroups || key.groupIds.Count > 0)
        {
            foreach (var group in await ListAsync($"users/{key.UserId}/groups", apiKey, ct))
                Read(() =>
                {
                    var id = group.GetProperty("id").GetInt64().ToString(System.Globalization.CultureInfo.InvariantCulture);
                    if (key.allGroups || key.groupIds.Contains(id))
                        libraries.Add(new ZoteroLibrary($"groups/{id}", StringOrNull(group.GetProperty("data"), "name") ?? id));
                    return 0;
                });
        }
        return new ZoteroKey(key.UserId, key.Username, key.Library, key.Notes, key.Files, key.Write, libraries);
    }

    public async Task<IReadOnlyList<ZoteroCollection>> CollectionsAsync(string apiKey, string library, CancellationToken ct)
    {
        CheckLibrary(library);
        var list = await ListAsync($"{library}/collections", apiKey, ct);
        return Read(() => list.Select(c =>
        {
            var data = c.GetProperty("data");
            // A top-level collection has "parentCollection": false.
            var parent = data.TryGetProperty("parentCollection", out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;
            return new ZoteroCollection(data.GetProperty("key").GetString()!, data.GetProperty("name").GetString() ?? "", parent);
        }).ToList());
    }

    public async Task<IReadOnlyList<ZoteroHit>> SearchAsync(
        string apiKey, string library, string? words, string? collection, bool annotatedOnly, CancellationToken ct)
    {
        CheckLibrary(library);
        if (collection is not null) CheckKey(collection);
        words = words?.Trim();
        if (annotatedOnly) return await AnnotatedAsync(apiKey, library, words, collection, ct);

        var scope = collection is null ? $"{library}/items/top" : $"{library}/collections/{collection}/items/top";
        var query = $"limit={PageSize}&sort=dateModified&direction=desc" + (string.IsNullOrEmpty(words) ? "" : $"&q={Uri.EscapeDataString(words)}");
        var page = await PageAsync($"{scope}?{query}", apiKey, ct);
        return Read(() => page.Where(IsReference).Select(item => ToHit(library, item, 0)).ToList());
    }

    public async Task<ZoteroHit?> FindAsync(string apiKey, string library, string doiOrIsbn, CancellationToken ct)
    {
        CheckLibrary(library);
        var doi = ZoteroIdentity.Doi(doiOrIsbn);
        var isbn = doi is null ? ZoteroIdentity.Isbn13(doiOrIsbn) : null;
        if (doi is null && isbn is null) return null;
        bool Matches(ZoteroHit hit) => doi is not null ? hit.Doi == doi : hit.Isbn == isbn;

        var now = time.GetUtcNow();
        foreach (var stale in _scans.Where(s => now - s.Value.At > FindCacheTime).Select(s => s.Key)) _scans.TryRemove(stale, out _);
        var id = (Hash(apiKey), library);
        var scan = _scans.GetOrAdd(id, _ => new Scan(now));

        await scan.Lock.WaitAsync(ct);
        try
        {
            var seen = 0;
            while (true)
            {
                for (; seen < scan.Hits.Count; seen++)
                    if (Matches(scan.Hits[seen])) return scan.Hits[seen];
                if (scan.Complete) return null;

                var page = await PageAsync($"{library}/items/top?limit={PageSize}&start={scan.Next}", apiKey, ct);
                scan.Hits.AddRange(Read(() => page.Where(IsReference).Select(item => ToHit(library, item, 0)).ToList()));
                scan.Next += page.Count;
                // A library of more than 20,000 top-level items is not paged further.
                scan.Complete = page.Count < PageSize || scan.Next >= PageSize * MaxPages;
            }
        }
        finally
        {
            scan.Lock.Release();
        }
    }

    public async Task<ZoteroItem?> ItemAsync(string apiKey, string library, string key, CancellationToken ct)
    {
        CheckLibrary(library);
        CheckKey(key);
        using var json = await GetJsonAsync($"{library}/items/{key}", apiKey, ct);
        if (json is null) return null;
        // Only a top-level reference is an item; a child is read with its parent.
        if (Read(() => !IsReference(json.RootElement) || StringOrNull(json.RootElement.GetProperty("data"), "parentItem") is not null)) return null;
        var item = Read(() => (Version: json.RootElement.GetProperty("version").GetInt32(), Data: DataOf(json.RootElement),
            Address: json.RootElement.TryGetProperty("links", out var links) && links.ValueKind == JsonValueKind.Object && links.TryGetProperty("alternate", out var alternate)
                ? StringOrNull(alternate, "href") : null));

        var children = new List<ZoteroChild>();
        foreach (var child in await ListAsync($"{library}/items/{key}/children", apiKey, ct))
            children.Add(Read(() => ToChild(child)));
        foreach (var pdf in children.Where(c => c.ItemType == "attachment" && c.Data.TryGetValue("contentType", out var type) && type.ValueKind == JsonValueKind.String && type.GetString() == "application/pdf").ToList())
            foreach (var annotation in await ListAsync($"{library}/items/{CheckKey(pdf.Key)}/children", apiKey, ct))
            {
                var child = Read(() => ToChild(annotation));
                if (child.ItemType == "annotation") children.Add(child);
            }
        return new ZoteroItem(library, key, item.Version, item.Data, children, item.Address);
    }

    public async Task<ZoteroFile> FileAsync(string apiKey, string library, string attachmentKey, long maxBytes, CancellationToken ct)
    {
        CheckLibrary(library);
        CheckKey(attachmentKey);
        var uri = Api($"{library}/items/{attachmentKey}/file");
        var step = await RequestAsync(uri, apiKey, (r, t) => DownloadStepAsync(r, uri, maxBytes, true, t), ct);
        if (step.Next is not { } storage) return step.File;

        // Zotero's 302 leads to its file storage, which is no place for the key.
        step = await RequestAsync(storage, null, (r, t) => DownloadStepAsync(r, storage, maxBytes, false, t), ct);
        return step.File;
    }

    private readonly record struct Download(Uri? Next, ZoteroFile File);

    private async Task<Download> DownloadStepAsync(HttpResponseMessage response, Uri from, long maxBytes, bool mayRedirect, CancellationToken ct)
    {
        var status = (int)response.StatusCode;
        if (status == 404) return new(null, ZoteroFile.None);
        if (status is >= 300 and < 400)
        {
            if (!mayRedirect || response.Headers.Location is not { } location)
                throw Unavailable("Zotero answered with a redirect that isn't followed.");
            var target = location.IsAbsoluteUri ? location : new Uri(from, location);
            if (target.Scheme != Uri.UriSchemeHttps || !target.IsDefaultPort || target.UserInfo.Length > 0 || !StorageHostPattern().IsMatch(target.Host))
                throw Unavailable("Zotero sent the file to a place that isn't asked.");
            return new(target, ZoteroFile.None);
        }
        if (response.Content.Headers.ContentLength > maxBytes) return new(null, ZoteroFile.Large);
        return new(null, await ReadBoundedAsync(response, maxBytes, false, ct) is { } bytes ? new ZoteroFile(bytes, false) : ZoteroFile.Large);
    }

    // -- The requests ---------------------------------------------------------------------------------------------------

    /// <summary>The first page of a list, or the page its query names.</summary>
    private async Task<List<JsonElement>> PageAsync(string path, string apiKey, CancellationToken ct)
    {
        using var json = await GetJsonAsync(path + (path.Contains('?') ? "&" : "?") + "format=json", apiKey, ct) ?? throw Unreadable();
        return Read(() => json.RootElement.EnumerateArray().Select(e => e.Clone()).ToList());
    }

    /// <summary>Every entry of a list, a page of <see cref="PageSize"/> after the other.</summary>
    private async Task<List<JsonElement>> ListAsync(string path, string apiKey, CancellationToken ct)
    {
        var all = new List<JsonElement>();
        for (var page = 0; page < MaxPages; page++)
        {
            var entries = await PageAsync($"{path}?limit={PageSize}&start={all.Count}", apiKey, ct);
            all.AddRange(entries);
            if (entries.Count < PageSize) break;
        }
        return all;
    }

    /// <summary>The answer as JSON, null on 404.</summary>
    private async Task<JsonDocument?> GetJsonAsync(string path, string apiKey, CancellationToken ct)
    {
        var body = await RequestAsync(Api(path), apiKey, async (r, t) =>
        {
            var status = (int)r.StatusCode;
            if (status == 404) return null;
            if (status is >= 300 and < 400) throw Unavailable("Zotero answered with a redirect, which isn't followed.");
            return await ReadBoundedAsync(r, MaxJsonBytes, true, t);
        }, ct);
        if (body is null) return null;
        try
        {
            return JsonDocument.Parse(body);
        }
        catch (JsonException)
        {
            throw Unreadable();
        }
    }

    private static Uri Api(string path) => new($"{Origin}/{path}");

    /// <summary>The one way out. The key goes to <see cref="Host"/> only; a 2xx, 3xx or 404 answer is handed to
    /// <paramref name="read"/>, anything else is an exception. Nothing is asked of Zotero while it has asked to be left alone.</summary>
    private async Task<T> RequestAsync<T>(Uri uri, string? apiKey, Func<HttpResponseMessage, CancellationToken, Task<T>> read, CancellationToken ct)
    {
        var zotero = uri.Host == Host;
        if (!zotero && !StorageHostPattern().IsMatch(uri.Host)) throw new InvalidOperationException("Only Zotero and its file storage are asked.");
        if (uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo.Length > 0 || (apiKey is not null && !zotero))
            throw new InvalidOperationException("Only Zotero is asked, over https, and only it gets the key.");
        if (apiKey is not null && !KeyPattern().IsMatch(apiKey)) throw new ZoteroKeyRejectedException();

        if (zotero) ThrowIfBusy(apiKey);
        if (Charge.Value?.Invoke() is { } refused) throw new ZoteroRefusedException(ZoteroRefusedException.RateLimited, refused);
        await _slots.WaitAsync(ct);
        try
        {
            if (zotero) ThrowIfBusy(apiKey);
            using var timer = new CancellationTokenSource(RequestTimeout, time);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct, timer.Token);
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, uri);
                request.Headers.TryAddWithoutValidation("User-Agent", UserAgent());
                if (zotero) request.Headers.TryAddWithoutValidation("Zotero-API-Version", "3");
                if (apiKey is not null) request.Headers.TryAddWithoutValidation("Zotero-API-Key", apiKey);
                using var client = http.CreateClient(ZoteroServices.HttpClientName);
                using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);

                if (zotero && int.TryParse(response.Headers.TryGetValues("Backoff", out var backoff) ? backoff.FirstOrDefault() : null, out var seconds) && seconds > 0)
                    Hold(TimeSpan.FromSeconds(seconds));

                var status = (int)response.StatusCode;
                if (status is 401 or 403 && zotero) throw new ZoteroKeyRejectedException();
                if (status == 429) throw Busy(RetryAfter(response) ?? DefaultRetryAfter, apiKey);
                if (status is not (>= 200 and < 400 or 404))
                {
                    // Zotero itself is struggling, not one key: everyone waits.
                    var wait = RetryAfter(response);
                    if (wait is { } w && zotero) Hold(w);
                    throw Unavailable($"Zotero answered {status}.", wait);
                }
                return await read(response, timeout.Token);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                log.LogInformation("Zotero timed out for {Host}", uri.Host);
                throw new ZoteroUnavailableException("Zotero took too long to answer.");
            }
            catch (Exception e) when (e is HttpRequestException or IOException)
            {
                // The type only: a message could carry an address or part of an answer.
                log.LogInformation("Zotero unreachable for {Host} ({Type})", uri.Host, e.GetType().Name);
                throw new ZoteroUnavailableException("Zotero can't be reached right now.");
            }
        }
        finally
        {
            _slots.Release();
        }
    }

    /// <summary>The body in memory, or null when it is over <paramref name="maxBytes"/> and <paramref name="tooLargeFails"/> is not set.</summary>
    private async Task<byte[]?> ReadBoundedAsync(HttpResponseMessage response, long maxBytes, bool tooLargeFails, CancellationToken ct)
    {
        if (response.Content.Headers.ContentLength > maxBytes) return TooLarge(tooLargeFails);

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var body = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(chunk, ct)) > 0)
        {
            if (body.Length + read > maxBytes) return TooLarge(tooLargeFails);
            body.Write(chunk, 0, read);
        }
        return body.ToArray();
    }

    private byte[]? TooLarge(bool fails) => fails ? throw Unavailable("Zotero's answer is too large.") : null;

    // -- Waiting ---------------------------------------------------------------------------------------------------------

    private void ThrowIfBusy(string? apiKey)
    {
        var until = Math.Max(Interlocked.Read(ref _busyUntil), apiKey is null ? 0 : _keyBusyUntil.GetValueOrDefault(Hash(apiKey)));
        var remaining = new DateTimeOffset(until, TimeSpan.Zero) - time.GetUtcNow();
        if (remaining > TimeSpan.Zero) throw new ZoteroUnavailableException($"Zotero is busy; try again in {(int)Math.Ceiling(remaining.TotalSeconds)} seconds.", remaining);
    }

    /// <summary>Holds requests back for <paramref name="wait"/>: those with <paramref name="apiKey"/>, or every one.</summary>
    private void Hold(TimeSpan wait, string? apiKey = null)
    {
        var now = time.GetUtcNow().UtcTicks;
        var until = now + wait.Ticks;
        if (apiKey is not null)
        {
            foreach (var passed in _keyBusyUntil.Where(k => k.Value <= now)) _keyBusyUntil.TryRemove(passed);
            _keyBusyUntil.AddOrUpdate(Hash(apiKey), until, (_, seen) => Math.Max(seen, until));
            return;
        }

        long held;
        while ((held = Interlocked.Read(ref _busyUntil)) < until && Interlocked.CompareExchange(ref _busyUntil, until, held) != held) { }
    }

    private static string Hash(string apiKey) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(apiKey)));

    private ZoteroUnavailableException Busy(TimeSpan wait, string? apiKey)
    {
        Hold(wait, apiKey);
        return new ZoteroUnavailableException($"Zotero is busy; try again in {(int)Math.Ceiling(wait.TotalSeconds)} seconds.", wait);
    }

    /// <summary>Retry-After in seconds, as Zotero sends it (a date, which HTTP also allows, is read too).</summary>
    private TimeSpan? RetryAfter(HttpResponseMessage response)
    {
        var header = response.Headers.RetryAfter;
        var wait = header?.Delta ?? (header?.Date - time.GetUtcNow());
        return wait is { } w && w > TimeSpan.Zero ? w : null;
    }

    private ZoteroUnavailableException Unavailable(string sentence, TimeSpan? retryAfter = null)
    {
        log.LogInformation("Zotero request refused: {Sentence}", sentence);
        return new ZoteroUnavailableException(sentence, retryAfter);
    }

    private static ZoteroUnavailableException Unreadable() => new("Zotero's answer couldn't be read.");

    // -- Annotated items -------------------------------------------------------------------------------------------------

    /// <summary>The items with annotations: the library's annotations name their PDFs, the PDFs their items. Zotero's tag and
    /// collection filters don't reach annotations, so words and collection narrow the items afterwards.</summary>
    private async Task<IReadOnlyList<ZoteroHit>> AnnotatedAsync(string apiKey, string library, string? words, string? collection, CancellationToken ct)
    {
        var perPdf = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var annotation in await ListAsync($"{library}/items?itemType=annotation", apiKey, ct))
            if (Read(() => StringOrNull(annotation.GetProperty("data"), "parentItem")) is { } pdf && KeyPattern8().IsMatch(pdf))
                perPdf[pdf] = perPdf.GetValueOrDefault(pdf) + 1;

        var perItem = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var pdf in await ItemsAsync(library, perPdf.Keys, apiKey, ct))
            if (Read(() => (Key: pdf.GetProperty("key").GetString()!, Parent: StringOrNull(pdf.GetProperty("data"), "parentItem"))) is { Parent: { } top } found && KeyPattern8().IsMatch(top))
                perItem[top] = perItem.GetValueOrDefault(top) + perPdf[found.Key];

        var hits = new List<ZoteroHit>();
        foreach (var item in await ItemsAsync(library, perItem.Keys, apiKey, ct))
        {
            var hit = Read(() => ToHit(library, item, 0));
            hit = hit with { Annotations = perItem[hit.Key] };
            var text = $"{hit.Title} {hit.Creators} {hit.Year}";
            if (words is { Length: > 0 } && !words.Split(' ', StringSplitOptions.RemoveEmptyEntries).All(w => text.Contains(w, StringComparison.OrdinalIgnoreCase))) continue;
            if (collection is not null && !Read(() => InCollection(item, collection))) continue;
            hits.Add(hit);
        }
        return hits;
    }

    private async Task<List<JsonElement>> ItemsAsync(string library, IEnumerable<string> keys, string apiKey, CancellationToken ct)
    {
        var items = new List<JsonElement>();
        foreach (var batch in keys.Chunk(ItemKeysPerRequest))
            items.AddRange(await PageAsync($"{library}/items?limit={ItemKeysPerRequest}&itemKey={string.Join(',', batch)}", apiKey, ct));
        return items;
    }

    // -- Shapes ----------------------------------------------------------------------------------------------------------

    private static bool IsReference(JsonElement item) =>
        item.GetProperty("data").GetProperty("itemType").GetString() is not ("attachment" or "note" or "annotation");

    private static ZoteroHit ToHit(string library, JsonElement item, int annotations)
    {
        var data = item.GetProperty("data");
        var meta = item.TryGetProperty("meta", out var m) ? m : default;
        var year = StringOrNull(meta, "parsedDate") is { Length: >= 4 } date && date[..4].All(char.IsAsciiDigit) ? date[..4] : null;
        var hasPdf = item.TryGetProperty("links", out var links) && links.TryGetProperty("attachment", out var attachment)
            && StringOrNull(attachment, "attachmentType") == "application/pdf";
        return new ZoteroHit(library, item.GetProperty("key").GetString()!, StringOrNull(data, "title") ?? "", StringOrNull(meta, "creatorSummary") ?? "",
            year, data.GetProperty("itemType").GetString()!, hasPdf, annotations, ZoteroIdentity.Doi(StringOrNull(data, "DOI")), ZoteroIdentity.Isbn13(StringOrNull(data, "ISBN")));
    }

    private static ZoteroChild ToChild(JsonElement child)
    {
        var data = DataOf(child);
        return new ZoteroChild(child.GetProperty("key").GetString()!, data["itemType"].GetString()!,
            data.TryGetValue("parentItem", out var parent) && parent.ValueKind == JsonValueKind.String ? parent.GetString() : null, data);
    }

    private static Dictionary<string, JsonElement> DataOf(JsonElement item) =>
        item.GetProperty("data").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone(), StringComparer.Ordinal);

    private static bool InCollection(JsonElement item, string collection) =>
        item.GetProperty("data").TryGetProperty("collections", out var list) && list.ValueKind == JsonValueKind.Array
        && list.EnumerateArray().Any(c => c.ValueKind == JsonValueKind.String && c.GetString() == collection);

    private static bool Flag(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    private static string? StringOrNull(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>Reads what the caller needs from an answer; an answer of another shape than the API documents is unavailable.</summary>
    private T Read<T>(Func<T> read)
    {
        try
        {
            return read();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException or FormatException or OverflowException)
        {
            log.LogInformation("Zotero answered in an unexpected shape ({Type})", e.GetType().Name);
            throw Unreadable();
        }
    }

    // -- What reaches a URL ------------------------------------------------------------------------------------------------

    private static void CheckLibrary(string library)
    {
        if (!LibraryPattern().IsMatch(library)) throw new ArgumentException("Not a Zotero library.", nameof(library));
    }

    private static string CheckKey(string key) =>
        KeyPattern8().IsMatch(key) ? key : throw new ArgumentException("Not a Zotero item or collection key.", nameof(key));

    private string UserAgent()
    {
        var o = options.Value;
        var site = string.Concat((o.PublicUrl ?? "").Where(c => c is >= ' ' and <= '~' and not '(' and not ')')).Trim();
        return $"Kumbu/{BuildVersion.Semver} (+zotero{(site.Length > 0 ? "; " + site : "")})";
    }

    [GeneratedRegex(@"^(users|groups)/[1-9][0-9]{0,15}\z")]
    private static partial Regex LibraryPattern();

    [GeneratedRegex(@"^[A-Z0-9]{8}\z")]
    private static partial Regex KeyPattern8();

    [GeneratedRegex(@"^[A-Za-z0-9]{1,64}\z")]
    private static partial Regex KeyPattern();
}
