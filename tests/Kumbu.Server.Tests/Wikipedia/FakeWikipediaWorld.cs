// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>
/// A small Wikipedia and Wikidata behind an <see cref="HttpMessageHandler"/>, answering the calls of
/// <see cref="Server.Wikipedia.WikipediaClient"/> in the shapes its tests pin (<see cref="WikipediaClientTests"/>): search,
/// pages with redirects and page props, revisions, sitelinks and the Parsoid HTML of each page, and Commons: image info
/// (<c>commons.wikimedia.org</c>) and the thumbnails (<c>upload.wikimedia.org</c>).
/// </summary>
internal sealed class FakeWikipediaWorld : HttpMessageHandler
{
    public sealed class Page
    {
        public string? Item { get; set; }
        public long Revision { get; set; } = 1000;
        public DateTime At { get; set; } = new(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);
        public string Html { get; set; } = "";
        public string? Description { get; set; }
        public bool Disambiguation { get; set; }
    }

    private readonly ConcurrentDictionary<(string Language, string Title), Page> _pages = new();
    private readonly ConcurrentDictionary<(string Language, string Title), string> _redirects = new();
    private readonly ConcurrentDictionary<string, CommonsFile> _files = new();
    private readonly ConcurrentDictionary<string, byte[]> _thumbnails = new();

    /// <summary>A file on Commons: <see cref="Thumbnail"/> is what its thumbnail address answers with.</summary>
    public sealed record CommonsFile(string Name, string Mime, int Width, string Sha1, byte[] Thumbnail, string? Artist, string? Credit, string? Licence)
    {
        public string ThumbPath => $"/wikipedia/commons/thumb/{Sha1[..1]}/{Sha1[..2]}/{Name.Replace(' ', '_')}/960px-{Name.Replace(' ', '_')}";
    }

    /// <summary>A file Commons knows, by its name without <c>File:</c> (spaces, as Commons normalises it).</summary>
    public CommonsFile AddImage(string name, byte[] thumbnail, string mime = "image/jpeg", int width = 960, string? sha1 = null,
        string? artist = "An Author", string? credit = null, string? licence = "CC BY-SA 4.0")
    {
        var file = new CommonsFile(name.Replace('_', ' '), mime, width, sha1 ?? Convert.ToHexStringLower(System.Security.Cryptography.SHA1.HashData(thumbnail)), thumbnail, artist, credit, licence);
        _files[file.Name] = file;
        _thumbnails[file.ThumbPath] = thumbnail;
        return file;
    }

    public void RemoveImage(string name) => _files.TryRemove(name.Replace('_', ' '), out _);

    /// <summary>The checksum Commons answers for a file now.</summary>
    public string Sha1(string name) => _files[name.Replace('_', ' ')].Sha1;

    public ConcurrentQueue<Uri> Requests { get; } = new();

    /// <summary>A request it answers with 429 and this many seconds to wait, before anything else.</summary>
    public Func<Uri, int?> Busy { get; set; } = _ => null;

    /// <summary>A request it answers with 503, as a Wikipedia that is down.</summary>
    public Func<Uri, bool> Down { get; set; } = _ => false;

    public Page Add(string language, string title, string? item, string html, string? description = null, bool disambiguation = false)
    {
        var page = new Page { Item = item, Html = html, Description = description, Disambiguation = disambiguation };
        _pages[(language, title)] = page;
        return page;
    }

    public Page this[string language, string title] => _pages[(language, title)];

    public void Remove(string language, string title) => _pages.TryRemove((language, title), out _);

    public void Redirect(string language, string from, string to) => _redirects[(language, from)] = to;

    /// <summary>A Wikidata item's statements, as JSON, and its revision; an item without one has no statements at revision 1.</summary>
    public ConcurrentDictionary<string, (long Revision, string Claims)> Items { get; } = new();

    /// <summary>The names of the items statements name, in English or under Wikidata's language-neutral <c>mul</c>.</summary>
    public ConcurrentDictionary<string, (string Language, string Name)> Labels { get; } = new();

    /// <summary>A statement that names an item, as <see cref="Items"/> takes it.</summary>
    public static string Naming(string property, string id) =>
        JsonSerializer.Serialize(new Dictionary<string, object>
        {
            [property] = new[] { new { rank = "normal", mainsnak = new { snaktype = "value", datavalue = new { value = new { id } } } } },
        });

    /// <summary>A paragraph of article HTML with Parsoid's wiki links: <c>[[Weimar]]</c> becomes a link to <c>./Weimar</c>.</summary>
    public static string Html(string text, params (string Label, string Value)[] infobox)
    {
        var html = new StringBuilder("<!DOCTYPE html><html><head><title>x</title></head><body><section>");
        if (infobox.Length > 0)
        {
            html.Append("<table class=\"infobox\"><tbody>");
            foreach (var (label, value) in infobox) html.Append($"<tr><th>{label}</th><td>{value}</td></tr>");
            html.Append("</tbody></table>");
        }

        var linked = System.Text.RegularExpressions.Regex.Replace(
            WebUtility.HtmlEncode(text), @"\[\[([^\]]+)\]\]", m => $"<a rel=\"mw:WikiLink\" href=\"./{Uri.EscapeDataString(m.Groups[1].Value.Replace(' ', '_'))}\">{m.Groups[1].Value}</a>");
        return html.Append("<p>").Append(linked).Append("</p></section></body></html>").ToString();
    }

    /// <summary>Runs before a request is answered: what another writer does while the server waits for Wikimedia.</summary>
    public Func<Uri, Task> Meanwhile { get; set; } = _ => Task.CompletedTask;

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        await Meanwhile(request.RequestUri!);
        return await AnswerAsync(request);
    }

    private Task<HttpResponseMessage> AnswerAsync(HttpRequestMessage request)
    {
        var uri = request.RequestUri!;
        Requests.Enqueue(uri);
        if (Busy(uri) is { } wait)
        {
            var busy = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
            busy.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(wait));
            return Task.FromResult(busy);
        }

        if (Down(uri)) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));

        var query = QueryHelpers.ParseQuery(uri.Query);
        if (uri.Host == "commons.wikimedia.org") return Task.FromResult(Json(Images(Titles(query))));
        if (uri.Host == "upload.wikimedia.org")
            return Task.FromResult(_thumbnails.TryGetValue(uri.AbsolutePath, out var bytes)
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) }
                : new HttpResponseMessage(HttpStatusCode.NotFound));
        if (uri.Host == "www.wikidata.org") return Task.FromResult(Json(query["props"] == "labels" ? Names(query) : query["props"] == "info|claims" ? Claims(query) : Sitelinks(query)));

        var language = uri.Host[..^".wikipedia.org".Length];
        var path = uri.AbsolutePath;
        if (path == "/w/rest.php/v1/search/page") return Task.FromResult(Json(Search(language, query["q"].ToString())));
        if (path == "/w/api.php" && query["prop"] == "pageprops") return Task.FromResult(Json(Pages(language, Titles(query))));
        if (path == "/w/api.php" && query["prop"] == "revisions") return Task.FromResult(Json(Revisions(language, Titles(query))));
        const string Prefix = "/w/rest.php/v1/page/";
        if (path.StartsWith(Prefix, StringComparison.Ordinal) && path.EndsWith("/html", StringComparison.Ordinal))
        {
            var title = Uri.UnescapeDataString(uri.AbsolutePath[Prefix.Length..^"/html".Length]).Replace('_', ' ');
            return Task.FromResult(_pages.TryGetValue((language, title), out var page)
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(page.Html, Encoding.UTF8, "text/html") }
                : new HttpResponseMessage(HttpStatusCode.NotFound));
        }

        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
    }

    private static string[] Titles(Dictionary<string, Microsoft.Extensions.Primitives.StringValues> query) => query["titles"].ToString().Split('|');

    private object Search(string language, string q) => new
    {
        pages = _pages.Where(p => p.Key.Language == language && p.Key.Title.Contains(q, StringComparison.OrdinalIgnoreCase))
            .OrderBy(p => p.Key.Title, StringComparer.Ordinal)
            .Select(p => new { id = 1, key = p.Key.Title.Replace(' ', '_'), title = p.Key.Title, excerpt = "", description = p.Value.Description }),
    };

    private object Pages(string language, string[] titles)
    {
        var redirects = titles.Where(t => _redirects.ContainsKey((language, t))).Select(t => new { from = t, to = _redirects[(language, t)] }).ToList();
        var pages = titles.Select(t => _redirects.TryGetValue((language, t), out var to) ? to : t).Distinct().Select(t => _pages.TryGetValue((language, t), out var page)
            ? (object)new
            {
                pageid = 1, ns = 0, title = t,
                pageprops = page.Item is null && !page.Disambiguation ? null : new Dictionary<string, string>(
                    (page.Item is null ? [] : new[] { new KeyValuePair<string, string>("wikibase_item", page.Item) })
                    .Concat(page.Disambiguation ? [new KeyValuePair<string, string>("disambiguation", "")] : [])),
            }
            : new { ns = 0, title = t, missing = true });
        return new { batchcomplete = true, query = new { redirects, pages } };
    }

    private object Revisions(string language, string[] titles) => new
    {
        batchcomplete = true,
        query = new
        {
            pages = titles.Select(t => _pages.TryGetValue((language, t), out var page)
                ? (object)new { pageid = 1, ns = 0, title = t, revisions = new[] { new { revid = page.Revision, parentid = 1, timestamp = page.At.ToString("yyyy-MM-ddTHH:mm:ssZ") } } }
                : new { ns = 0, title = t, missing = true }),
        },
    };

    private object Images(string[] titles)
    {
        var normalized = titles.Where(t => t.Contains('_')).Select(t => new { from = t, to = t.Replace('_', ' ') }).ToList();
        var pages = titles.Select(t => t.Replace('_', ' ')).Distinct().Select(t => t.StartsWith("File:", StringComparison.Ordinal) && _files.TryGetValue(t["File:".Length..], out var f)
            ? (object)new
            {
                pageid = 1, ns = 6, title = t,
                imageinfo = new[]
                {
                    new
                    {
                        size = f.Thumbnail.Length, width = f.Width, thumbwidth = Math.Min(f.Width, 960),
                        thumburl = $"https://upload.wikimedia.org{f.ThumbPath}", url = $"https://upload.wikimedia.org/wikipedia/commons/{f.Sha1[..1]}/{f.Sha1[..2]}/{f.Name.Replace(' ', '_')}",
                        descriptionurl = $"https://commons.wikimedia.org/wiki/File:{f.Name.Replace(' ', '_')}", sha1 = f.Sha1, mime = f.Mime,
                        extmetadata = new Dictionary<string, object>(new[]
                        {
                            ("Artist", f.Artist), ("Credit", f.Credit), ("LicenseShortName", f.Licence),
                        }.Where(m => m.Item2 is not null).Select(m => new KeyValuePair<string, object>(m.Item1, new { value = m.Item2 }))),
                    },
                },
            }
            : new { ns = 6, title = t, missing = true });
        return new { batchcomplete = true, query = new { normalized, pages } };
    }

    private object Claims(Dictionary<string, Microsoft.Extensions.Primitives.StringValues> query)
    {
        var id = query["ids"].ToString();
        var (revision, claims) = Items.GetValueOrDefault(id, (1, "[]"));
        return new { entities = new Dictionary<string, object> { [id] = new { type = "item", id, lastrevid = revision, claims = JsonSerializer.Deserialize<JsonElement>(claims) } }, success = 1 };
    }

    private object Names(Dictionary<string, Microsoft.Extensions.Primitives.StringValues> query) => new
    {
        entities = query["ids"].ToString().Split('|').ToDictionary(id => id, id => new
        {
            type = "item", id,
            labels = Labels.TryGetValue(id, out var label) ? new Dictionary<string, object> { [label.Language] = new { language = label.Language, value = label.Name } } : [],
        }),
        success = 1,
    };

    private object Sitelinks(Dictionary<string, Microsoft.Extensions.Primitives.StringValues> query)
    {
        var sites = query["sitefilter"].ToString().Split('|');
        var entities = new Dictionary<string, object>();
        foreach (var id in query["ids"].ToString().Split('|'))
        {
            entities[id] = new
            {
                type = "item", id, lastrevid = Items.GetValueOrDefault(id, (1, "[]")).Item1,
                sitelinks = _pages.Where(p => p.Value.Item == id && sites.Contains(p.Key.Language + "wiki"))
                    .ToDictionary(p => p.Key.Language + "wiki", p => new { site = p.Key.Language + "wiki", title = p.Key.Title, badges = Array.Empty<string>() }),
            };
        }

        return new { entities, success = 1 };
    }

    private static HttpResponseMessage Json(object body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(body, new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull }), Encoding.UTF8, "application/json") };
}

/// <summary>Hands the client its one HTTP client over the fake.</summary>
internal sealed class FakeWikipediaFactory(HttpMessageHandler handler) : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
}
