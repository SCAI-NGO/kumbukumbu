// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kumbu.Core.Notes;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Net;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Wikipedia;

/// <summary>A search hit: the article's title in its language, and Wikipedia's short description of it.</summary>
public sealed record WikiHit(string Language, string Title, string? Description);

/// <summary>What a title is once redirects and normalisation are resolved. <see cref="Item"/> is the Wikidata item id, if the
/// page has one; a <see cref="Missing"/> page (or an invalid title) has no <see cref="Title"/> of its own, only the one asked.</summary>
public sealed record WikiPage(string Language, string Requested, string Title, string? Item, bool Disambiguation, bool Missing);

/// <summary>A Wikidata item as Wikipedia's languages see it: its titles by language, and its own revision (null for one Wikidata
/// doesn't know). One merged into another answers with the other's titles and revision.</summary>
public sealed record WikiItem(IReadOnlyDictionary<string, string> Titles, long? Revision);

/// <summary>An article's HTML as Wikipedia's REST API serves it, and the revision (with its time, UTC) it is.</summary>
public sealed record WikiArticle(string Language, string Title, long Revision, DateTime At, string Html);

/// <summary>A Commons file the article may store: its thumbnail (<see cref="Width"/> pixels wide, the file's own width if it is
/// narrower than <see cref="WikipediaClient.ThumbnailWidth"/>), and what is needed to credit it. <see cref="File"/> is the name as
/// asked; <see cref="Mime"/> is the original file's type (the thumbnail of an SVG or TIFF may be a PNG or JPEG, so the type to
/// store comes from the fetched bytes); <see cref="ArtistHtml"/> (empty if Commons has none) and <see cref="CreditHtml"/> are Commons' HTML, not yet text.</summary>
public sealed record CommonsImage(string File, string Mime, int Width, string Sha1, Uri Thumb, string ArtistHtml, string? CreditHtml, string Licence);

/// <summary>Wikimedia answered 429: try again after <see cref="RetryAfter"/>.</summary>
public sealed class WikipediaBusyException(TimeSpan retryAfter) : Exception($"Wikipedia is busy; try again in {(int)Math.Ceiling(retryAfter.TotalSeconds)} seconds.")
{
    public TimeSpan RetryAfter { get; } = retryAfter;
}

/// <summary>A request that gave no usable answer: unreachable, too slow, a redirect, an error status, too large or not the
/// JSON expected. The message can be shown as it is.</summary>
public sealed class WikipediaUnavailableException(string message) : Exception(message);

public static class WikipediaServices
{
    public const string HttpClientName = "wikipedia";

    /// <summary>The client and the one HTTP client it uses, which refuses redirects, cookies and proxies and connects only to
    /// a public address it resolved itself (as <see cref="Skills.GitHubServices"/>).</summary>
    public static IServiceCollection AddWikipediaClient(this IServiceCollection services)
    {
        services.AddHttpClient(HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            UseProxy = false,
            ConnectTimeout = TimeSpan.FromSeconds(10),
            ConnectCallback = (context, ct) => PublicAddresses.ConnectAsync(context, false, ct),
        });
        services.AddSingleton<WikipediaClient>();
        return services;
    }
}

/// <summary>The server's only way to Wikipedia and Wikidata: <c>{language}.wikipedia.org</c> for the languages of
/// <see cref="WikipediaLanguages"/>, <c>www.wikidata.org</c>, and for pictures <c>commons.wikimedia.org</c> (API) and
/// <c>upload.wikimedia.org</c> (thumbnails), over https, with every title and query value escaped. At most
/// <see cref="MaxInFlight"/> requests run at once; each, body included, is given up after <see cref="RequestTimeout"/>.
/// Nothing is cached and nothing is retried. A 429 holds the whole server back: until its Retry-After (or
/// <see cref="DefaultRetryAfter"/>) has passed, every request fails with <see cref="WikipediaBusyException"/> unsent.</summary>
public sealed partial class WikipediaClient(IHttpClientFactory http, IOptions<KumbuOptions> options, TimeProvider time, ILogger<WikipediaClient> log)
{
    public const string WikidataHost = "www.wikidata.org", CommonsHost = "commons.wikimedia.org", UploadHost = "upload.wikimedia.org";
    public const int MaxInFlight = 2, BatchSize = 50;
    public const int MaxJsonBytes = 2 * 1024 * 1024, MaxHtmlBytes = 8 * 1024 * 1024, MaxThumbnailBytes = 2 * 1024 * 1024;

    /// <summary>An item's statements come whole, with all their sources: a country's are a few MB.</summary>
    public const int MaxClaimsBytes = 8 * 1024 * 1024;

    public const int ThumbnailWidth = 960, MaxImages = 30;
    public static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(10), DefaultRetryAfter = TimeSpan.FromSeconds(30);

    private const string Repository = "https://github.com/SCAI-NGO/kumbukumbu";

    /// <summary><c>KUMBU_WIKIPEDIA</c>: off, nothing is added or updated, so no picture is fetched either.</summary>
    public bool Enabled => options.Value.Wikipedia.Enabled;

    private readonly SemaphoreSlim _slots = new(MaxInFlight);

    // The instant, in UTC ticks, before which Wikimedia asked not to be asked again.
    private long _busyUntil;

    /// <summary>The top ten pages whose title or text matches, by the core REST API.</summary>
    public async Task<IReadOnlyList<WikiHit>> SearchAsync(string language, string query, CancellationToken ct)
    {
        var uri = new Uri($"{WikipediaOrigin(language)}/w/rest.php/v1/search/page?q={Uri.EscapeDataString(query)}&limit=10");
        using var json = await GetJsonAsync(uri, ct);
        return Read(() =>
        {
            var hits = new List<WikiHit>();
            foreach (var page in json.RootElement.GetProperty("pages").EnumerateArray())
            {
                var title = page.GetProperty("title").GetString();
                if (string.IsNullOrEmpty(title)) continue;
                hits.Add(new WikiHit(language, title, StringOrNull(page, "description")));
            }
            return hits;
        });
    }

    /// <summary>Each title as the page it is: redirects followed and titles normalised (<c>redirects=1</c>), in the order
    /// asked. A title that can't exist (it holds <c>|</c>, or is empty) is missing without asking.</summary>
    public async Task<IReadOnlyList<WikiPage>> PagesAsync(string language, IReadOnlyList<string> titles, CancellationToken ct)
    {
        var origin = WikipediaOrigin(language);
        var askable = titles.Where(IsAskable).Distinct(StringComparer.Ordinal).ToList();
        var found = new Dictionary<string, WikiPage>(StringComparer.Ordinal);
        foreach (var batch in askable.Chunk(BatchSize))
        {
            var uri = new Uri($"{origin}/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=pageprops&ppprop=wikibase_item%7Cdisambiguation&titles={EscapeTitles(batch)}");
            using var json = await GetJsonAsync(uri, ct);
            Read(() =>
            {
                // An error answer is HTTP 200 with {"error":…} and no query: that is unavailable, not "every title is missing".
                var query = json.RootElement.GetProperty("query");
                var steps = Moves(query, "normalized").Concat(Moves(query, "redirects")).ToList();
                var pages = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
                if (query.ValueKind == JsonValueKind.Object && query.TryGetProperty("pages", out var list))
                    foreach (var page in list.EnumerateArray()) if (page.TryGetProperty("title", out var t) && t.GetString() is { } name) pages[name] = page;

                foreach (var requested in batch)
                {
                    var title = Follow(requested, steps);
                    found[requested] = pages.TryGetValue(title, out var page) && IsArticle(page)
                        ? new WikiPage(language, requested, title, PageProp(page, "wikibase_item"), HasPageProp(page, "disambiguation"), false)
                        : new WikiPage(language, requested, requested, null, false, true);
                }
                return 0;
            });
        }
        return titles.Select(t => found.TryGetValue(t, out var page) ? page : new WikiPage(language, t, t, null, false, true)).ToList();
    }

    /// <summary>The titles the items have in the languages asked, and each item's revision. An item without a page in a
    /// language, or one Wikidata doesn't know, just lacks that entry.</summary>
    public async Task<IReadOnlyDictionary<string, WikiItem>> SitelinksAsync(
        IReadOnlyList<string> items, IReadOnlyList<string> languages, CancellationToken ct)
    {
        foreach (var language in languages) WikipediaOrigin(language);
        foreach (var item in items)
            if (!ItemPattern().IsMatch(item)) throw new ArgumentException("Not a Wikidata item id.", nameof(items));

        var sites = languages.Distinct(StringComparer.Ordinal).ToDictionary(SiteId, l => l, StringComparer.Ordinal);
        var result = new Dictionary<string, WikiItem>(StringComparer.Ordinal);
        foreach (var batch in items.Distinct(StringComparer.Ordinal).Chunk(BatchSize))
        {
            var uri = new Uri($"https://{WikidataHost}/w/api.php?action=wbgetentities&format=json&props=info%7Csitelinks&ids={EscapeTitles(batch)}&sitefilter={EscapeTitles(sites.Keys)}");
            using var json = await GetJsonAsync(uri, ct);
            Read(() =>
            {
                foreach (var item in batch)
                {
                    var links = new Dictionary<string, string>(StringComparer.Ordinal);
                    var known = json.RootElement.GetProperty("entities").TryGetProperty(item, out var entity);
                    if (known && entity.TryGetProperty("sitelinks", out var sitelinks))
                        foreach (var link in sitelinks.EnumerateObject())
                            if (sites.TryGetValue(link.Name, out var language) && StringOrNull(link.Value, "title") is { } title) links[language] = title;
                    result[item] = new WikiItem(links, known ? Revision(entity) : null);
                }
                return 0;
            });
        }
        return result;
    }

    /// <summary>What the item says of itself (<see cref="WikidataFacts"/>), at its revision: one request for its statements,
    /// one for the English names of the items they name, or the language-neutral ones many people's names have instead. Null for an item Wikidata doesn't know; one
    /// merged into another answers with the other's.</summary>
    public async Task<SourceFacts?> FactsAsync(string item, CancellationToken ct)
    {
        if (!ItemPattern().IsMatch(item)) throw new ArgumentException("Not a Wikidata item id.", nameof(item));
        long revision;
        IReadOnlyList<SourceFact> facts;
        using (var json = await GetJsonAsync(new Uri($"https://{WikidataHost}/w/api.php?action=wbgetentities&format=json&props=info%7Cclaims&ids={item}"), ct, MaxClaimsBytes))
        {
            var read = Read<(long, IReadOnlyList<SourceFact>)?>(() =>
                json.RootElement.GetProperty("entities").TryGetProperty(item, out var entity) && Revision(entity) is { } at && entity.TryGetProperty("claims", out var claims)
                    ? (at, WikidataFacts.Read(claims)) : null);
            if (read is null) return null;
            (revision, facts) = read.Value;
        }

        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        if (WikidataFacts.Ids(facts) is { Count: > 0 } ids)
        {
            using var json = await GetJsonAsync(new Uri($"https://{WikidataHost}/w/api.php?action=wbgetentities&format=json&props=labels&languages=en%7Cmul&languagefallback=1&ids={EscapeTitles(ids)}"), ct);
            Read(() =>
            {
                foreach (var entity in json.RootElement.GetProperty("entities").EnumerateObject())
                    if (entity.Value.TryGetProperty("labels", out var labels) && labels.ValueKind == JsonValueKind.Object && (Label(labels, "en") ?? Label(labels, "mul")) is { } name)
                        names[entity.Name] = name;
                return 0;
            });
        }

        return new SourceFacts(revision, WikidataFacts.Named(facts, names));
    }

    private static string? Label(JsonElement labels, string language) =>
        labels.TryGetProperty(language, out var label) && label.ValueKind == JsonValueKind.Object ? StringOrNull(label, "value") : null;

    private static long? Revision(JsonElement entity) =>
        entity.TryGetProperty("lastrevid", out var revision) && revision.ValueKind == JsonValueKind.Number ? revision.GetInt64() : null;

    /// <summary>The article's HTML, with the revision it is. The title is taken as it is: resolve it with
    /// <see cref="PagesAsync"/> first, as a redirect answer (3xx) isn't followed and fails. The revision is asked before the HTML, so
    /// an edit in between leaves the revision older than the text: the next update fetches again, rather than missing one.</summary>
    public async Task<WikiArticle> ArticleAsync(string language, string title, CancellationToken ct)
    {
        var origin = WikipediaOrigin(language);
        var revisions = await RevisionsAsync(language, [title], ct);
        if (!revisions.TryGetValue(title, out var revision)) throw new WikipediaUnavailableException("Wikipedia has no such article.");

        var uri = new Uri($"{origin}/w/rest.php/v1/page/{Uri.EscapeDataString(title.Replace(' ', '_'))}/html");
        var html = Encoding.UTF8.GetString((await GetAsync(uri, "text/html", MaxHtmlBytes, ct))!);
        return new WikiArticle(language, title, revision.Revision, revision.At, html);
    }

    /// <summary>The latest revision and its time (UTC) of each title that exists, keyed by the title as asked. Redirects
    /// aren't followed: a redirect page's own revision is answered.</summary>
    public async Task<IReadOnlyDictionary<string, (long Revision, DateTime At)>> RevisionsAsync(string language, IReadOnlyList<string> titles, CancellationToken ct)
    {
        var origin = WikipediaOrigin(language);
        var result = new Dictionary<string, (long Revision, DateTime At)>(StringComparer.Ordinal);
        foreach (var batch in titles.Where(IsAskable).Distinct(StringComparer.Ordinal).Chunk(BatchSize))
        {
            var uri = new Uri($"{origin}/w/api.php?action=query&format=json&formatversion=2&prop=revisions&rvprop=ids%7Ctimestamp&titles={EscapeTitles(batch)}");
            using var json = await GetJsonAsync(uri, ct);
            Read(() =>
            {
                var query = json.RootElement.GetProperty("query");
                var steps = Moves(query, "normalized").ToList();
                var pages = new Dictionary<string, (long, DateTime)>(StringComparer.Ordinal);
                foreach (var page in query.GetProperty("pages").EnumerateArray())
                {
                    if (!IsArticle(page) || !page.TryGetProperty("revisions", out var revs) || revs.GetArrayLength() == 0) continue;
                    var rev = revs[0];
                    pages[page.GetProperty("title").GetString()!] = (rev.GetProperty("revid").GetInt64(),
                        DateTime.Parse(rev.GetProperty("timestamp").GetString()!, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal));
                }
                foreach (var requested in batch)
                    if (pages.TryGetValue(Follow(requested, steps), out var revision)) result[requested] = revision;
                return 0;
            });
        }
        return result;
    }

    private static readonly HashSet<string> ImageMimes = new(StringComparer.Ordinal)
    {
        "image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml", "image/tiff",
    };

    /// <summary>What Commons knows of each file (names without <c>File:</c>, underscores or spaces), as asked, in the order asked,
    /// thumbnail <see cref="ThumbnailWidth"/> pixels wide. A file Commons doesn't know, one without a thumbnail address or a
    /// checksum, and one of another type than <see cref="ImageMimes"/> is left out.</summary>
    public async Task<IReadOnlyList<CommonsImage>> ImagesAsync(IReadOnlyList<string> files, CancellationToken ct)
    {
        var found = new Dictionary<string, CommonsImage>(StringComparer.Ordinal);
        foreach (var batch in files.Where(IsAskable).Distinct(StringComparer.Ordinal).Chunk(BatchSize))
        {
            var uri = new Uri($"https://{CommonsHost}/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url%7Cmime%7Csize%7Csha1%7Cextmetadata&iiurlwidth={ThumbnailWidth}&iiextmetadatafilter=Artist%7CCredit%7CLicenseShortName&titles={EscapeTitles(batch.Select(f => "File:" + f))}");
            using var json = await GetJsonAsync(uri, ct);
            Read(() =>
            {
                var query = json.RootElement.GetProperty("query");
                var steps = Moves(query, "normalized").ToList();
                var pages = new Dictionary<string, CommonsImage>(StringComparer.Ordinal);
                if (query.ValueKind == JsonValueKind.Object && query.TryGetProperty("pages", out var list))
                    foreach (var page in list.EnumerateArray())
                        if (page.TryGetProperty("title", out var t) && t.GetString() is { } title && ImageOf(page) is { } image) pages[title] = image;

                foreach (var requested in batch)
                    if (pages.TryGetValue(Follow("File:" + requested, steps), out var image)) found[requested] = image with { File = requested };
                return 0;
            });
        }
        return files.Where(found.ContainsKey).Distinct(StringComparer.Ordinal).Select(f => found[f]).ToList();
    }

    private static CommonsImage? ImageOf(JsonElement page)
    {
        if (Flag(page, "missing") || Flag(page, "invalid") || !page.TryGetProperty("imageinfo", out var infos) || infos.GetArrayLength() == 0) return null;
        var info = infos[0];
        if (StringOrNull(info, "mime") is not { } mime || !ImageMimes.Contains(mime)) return null;
        if (StringOrNull(info, "sha1") is not { Length: > 0 } sha1) return null;
        if (StringOrNull(info, "thumburl") is not { } thumb || !Uri.TryCreate(thumb, UriKind.Absolute, out var thumbUri)) return null;

        var width = info.TryGetProperty("thumbwidth", out var tw) && tw.ValueKind == JsonValueKind.Number ? tw.GetInt32()
            : info.TryGetProperty("width", out var w) && w.ValueKind == JsonValueKind.Number ? w.GetInt32() : 0;
        if (width <= 0) return null;

        var meta = info.TryGetProperty("extmetadata", out var m) && m.ValueKind == JsonValueKind.Object ? m : default;
        string? Meta(string name) => meta.ValueKind == JsonValueKind.Object && meta.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Object ? StringOrNull(v, "value") : null;
        return new CommonsImage("", mime, Math.Min(width, ThumbnailWidth), sha1, thumbUri, Meta("Artist") ?? "", Meta("Credit"), Meta("LicenseShortName") ?? "");
    }

    /// <summary>A thumbnail's bytes, or null when it is over <see cref="MaxThumbnailBytes"/> (by its <c>Content-Length</c>, without
    /// reading it, or while reading, which stops at the limit). Only a https address of <c>upload.wikimedia.org</c> under
    /// <c>/wikipedia/commons/</c> is asked, as Commons answered it; any other throws unsent.</summary>
    public async Task<byte[]?> ThumbnailAsync(Uri thumb, CancellationToken ct)
    {
        if (!IsThumbnail(thumb)) throw new InvalidOperationException("Only thumbnails of Commons on upload.wikimedia.org are asked.");
        return await GetAsync(thumb, "image/*", MaxThumbnailBytes, ct, tooLargeIsNull: true);
    }

    /// <summary>Whether <see cref="ThumbnailAsync"/> asks <paramref name="thumb"/>: https on <c>upload.wikimedia.org</c>, its
    /// default port, no user info, under <c>/wikipedia/commons/</c>, no encoded separator and no <c>..</c>.</summary>
    public static bool IsThumbnail(Uri thumb) =>
        thumb.Scheme == Uri.UriSchemeHttps && thumb.Host == UploadHost && thumb.IsDefaultPort && thumb.UserInfo.Length == 0
        && thumb.AbsolutePath.StartsWith("/wikipedia/commons/", StringComparison.Ordinal)
        && !thumb.AbsolutePath.Contains('\\') && !thumb.AbsolutePath.Contains("%2f", StringComparison.OrdinalIgnoreCase)
        && !thumb.AbsolutePath.Contains("%5c", StringComparison.OrdinalIgnoreCase)
        && !Uri.UnescapeDataString(thumb.AbsolutePath).Split('/').Contains("..");

    /// <summary>The origin of a language's Wikipedia; a code that isn't in the shipped list never reaches a URL.</summary>
    private static string WikipediaOrigin(string language) =>
        WikipediaLanguages.IsKnown(language) ? $"https://{language}.wikipedia.org" : throw new ArgumentException("Not a Wikipedia language.", nameof(language));

    /// <summary>The site id Wikidata files a language's Wikipedia under: <c>dewiki</c>, <c>zh_yuewiki</c>, <c>be_x_oldwiki</c>.</summary>
    private static string SiteId(string language) => (language == "be-tarask" ? "be_x_old" : language.Replace('-', '_')) + "wiki";

    // A title with | would split into two in a joined list; an empty one is no page.
    private static bool IsAskable(string title) => !string.IsNullOrWhiteSpace(title) && !title.Contains('|');

    private static string EscapeTitles(IEnumerable<string> values) => Uri.EscapeDataString(string.Join('|', values));

    private static IEnumerable<KeyValuePair<string, string>> Moves(JsonElement query, string name)
    {
        if (query.ValueKind != JsonValueKind.Object || !query.TryGetProperty(name, out var list)) yield break;
        foreach (var move in list.EnumerateArray())
            if (move.GetProperty("from").GetString() is { } from && move.GetProperty("to").GetString() is { } to) yield return new(from, to);
    }

    /// <summary>The title after normalisation, then after the redirect (which is of the normalised title).</summary>
    private static string Follow(string title, List<KeyValuePair<string, string>> steps)
    {
        foreach (var step in steps) if (step.Key == title) title = step.Value;
        return title;
    }

    /// <summary>Only an existing page of the main namespace is an article: no User:, Talk: or Special: page.</summary>
    private static bool IsArticle(JsonElement page) =>
        !Flag(page, "missing") && !Flag(page, "invalid") && page.TryGetProperty("ns", out var ns) && ns.ValueKind == JsonValueKind.Number && ns.GetInt32() == 0;

    private static bool Flag(JsonElement page, string name) => page.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    private static bool HasPageProp(JsonElement page, string name) => page.TryGetProperty("pageprops", out var props) && props.TryGetProperty(name, out _);

    private static string? PageProp(JsonElement page, string name) =>
        page.TryGetProperty("pageprops", out var props) ? StringOrNull(props, name) : null;

    private static string? StringOrNull(JsonElement element, string name) =>
        element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>Reads what the caller needs from an answer; an answer of another shape than the API documents is unavailable.</summary>
    private T Read<T>(Func<T> read)
    {
        try
        {
            return read();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException or FormatException or OverflowException)
        {
            log.LogInformation("Wikimedia answered in an unexpected shape ({Type})", e.GetType().Name);
            throw new WikipediaUnavailableException("Wikipedia's answer couldn't be read.");
        }
    }

    private async Task<JsonDocument> GetJsonAsync(Uri uri, CancellationToken ct, int maxBytes = MaxJsonBytes)
    {
        var body = (await GetAsync(uri, "application/json", maxBytes, ct))!;
        try
        {
            var json = JsonDocument.Parse(body);
            if (json.RootElement.ValueKind == JsonValueKind.Object) return json;
            json.Dispose();
        }
        catch (JsonException)
        {
        }
        throw new WikipediaUnavailableException("Wikipedia's answer couldn't be read.");
    }

    /// <summary>The one way out: only <c>https://{known language}.wikipedia.org/…</c>, <c>https://www.wikidata.org/…</c> and the two
    /// Commons hosts, a 2xx answer or an exception, and the body read to at most <paramref name="maxBytes"/>; past that it is
    /// unavailable, or null with <paramref name="tooLargeIsNull"/> (never read beyond the limit).</summary>
    private async Task<byte[]?> GetAsync(Uri uri, string accept, int maxBytes, CancellationToken ct, bool tooLargeIsNull = false)
    {
        if (uri.Scheme != Uri.UriSchemeHttps || !HostAllowed(uri.Host) || !uri.IsDefaultPort || uri.UserInfo.Length > 0)
            throw new InvalidOperationException("Only Wikipedia's, Wikidata's and Commons' hosts are asked.");

        ThrowIfBusy();
        await _slots.WaitAsync(ct);
        try
        {
            // Another request may have met a 429 while this one waited for a slot.
            ThrowIfBusy();
            using var timer = new CancellationTokenSource(RequestTimeout, time);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct, timer.Token);
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, uri);
                request.Headers.Accept.ParseAdd(accept);
                request.Headers.TryAddWithoutValidation("User-Agent", UserAgent());
                using var client = http.CreateClient(WikipediaServices.HttpClientName);
                using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);

                var status = (int)response.StatusCode;
                if (status == 429) throw Busy(RetryAfter(response));
                if (status is >= 300 and < 400) throw Unavailable("Wikipedia answered with a redirect, which isn't followed.");
                if (status is < 200 or >= 300) throw Unavailable($"Wikipedia answered {status}.");
                if (response.Content.Headers.ContentLength > maxBytes) return tooLargeIsNull ? null : throw Unavailable("Wikipedia's answer is too large.");

                await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
                using var body = new MemoryStream();
                var chunk = new byte[81920];
                int read;
                while ((read = await stream.ReadAsync(chunk, timeout.Token)) > 0)
                {
                    if (body.Length + read > maxBytes) return tooLargeIsNull ? null : throw Unavailable("Wikipedia's answer is too large.");
                    body.Write(chunk, 0, read);
                }
                return body.ToArray();
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                log.LogInformation("Wikimedia timed out for {Host}", uri.Host);
                throw new WikipediaUnavailableException("Wikipedia took too long to answer.");
            }
            catch (Exception e) when (e is HttpRequestException or IOException)
            {
                // The type only: a message could carry an address or part of an answer.
                log.LogInformation("Wikimedia unreachable for {Host} ({Type})", uri.Host, e.GetType().Name);
                throw new WikipediaUnavailableException("Wikipedia can't be reached right now.");
            }
        }
        finally
        {
            _slots.Release();
        }
    }

    private WikipediaUnavailableException Unavailable(string message)
    {
        log.LogInformation("Wikimedia request refused: {Message}", message);
        return new WikipediaUnavailableException(message);
    }

    private void ThrowIfBusy()
    {
        var remaining = new DateTimeOffset(Interlocked.Read(ref _busyUntil), TimeSpan.Zero) - time.GetUtcNow();
        if (remaining > TimeSpan.Zero) throw new WikipediaBusyException(remaining);
    }

    private WikipediaBusyException Busy(TimeSpan wait)
    {
        var until = (time.GetUtcNow() + wait).UtcTicks;
        long seen;
        while ((seen = Interlocked.Read(ref _busyUntil)) < until && Interlocked.CompareExchange(ref _busyUntil, until, seen) != seen) { }
        return new WikipediaBusyException(wait);
    }

    private TimeSpan RetryAfter(HttpResponseMessage response)
    {
        var header = response.Headers.RetryAfter;
        var wait = header?.Delta ?? (header?.Date - time.GetUtcNow());
        return wait is { } w && w > TimeSpan.Zero ? w : DefaultRetryAfter;
    }

    private static bool HostAllowed(string host)
    {
        if (host is WikidataHost or CommonsHost or UploadHost) return true;
        const string suffix = ".wikipedia.org";
        return host.EndsWith(suffix, StringComparison.Ordinal) && WikipediaLanguages.IsKnown(host[..^suffix.Length]);
    }

    /// <summary>Wikimedia asks for a name, a way to find us and a contact. A header can't hold "²" (nor a line break), so the
    /// two deployer-set parts are cut down to printable ASCII without parentheses, which would end the comment.</summary>
    private string UserAgent()
    {
        var o = options.Value;
        var site = Clean(o.PublicUrl) is { Length: > 0 } url ? url : Repository;
        var contact = Clean(o.Privacy.Contact);
        return $"Kumbu/{BuildVersion.Semver} (+wikipedia; {site}{(contact.Length > 0 ? "; " + contact : "")})";
    }

    private static string Clean(string? text) =>
        string.Concat((text ?? "").Where(c => c is >= ' ' and <= '~' and not '(' and not ')')).Trim();

    [GeneratedRegex(@"^Q[1-9][0-9]{0,15}\z")]
    private static partial Regex ItemPattern();
}
