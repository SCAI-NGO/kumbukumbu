// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json;
using Kumbu.Core.Zotero;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>
/// Zotero without the network: the libraries each API key reaches, in memory, answering as
/// <see cref="Server.Zotero.ZoteroClient"/> reads them (<see cref="ZoteroClientTests"/> pins the shapes). Every call is logged with
/// the key it carried, so a test can tell whose key reached whose library. A key it doesn't know, or a library the key doesn't
/// reach, is <see cref="ZoteroKeyRejectedException"/>, as Zotero's 403. A group library is one for every key that reaches it.
/// </summary>
internal sealed class FakeZoteroWorld : IZotero
{
    public sealed record Call(string ApiKey, string Path);

    /// <summary>One library: its items by key, collections and the PDF files by attachment key.</summary>
    public sealed class LibraryData(string reference, string address)
    {
        public string Ref { get; } = reference;

        /// <summary>The library's page on zotero.org; an item's is under it, as <c>links.alternate</c> names it.</summary>
        public string AddressBase { get; } = address;
        public Dictionary<string, ZoteroItem> Items { get; } = [];
        public List<ZoteroCollection> Collections { get; } = [];
        public Dictionary<string, byte[]> Files { get; } = [];

        /// <summary>A top-level item. <paramref name="data"/> adds to <c>title</c>, <c>itemType</c>, <c>DOI</c>, <c>ISBN</c> and <c>date</c>.</summary>
        public ZoteroItem Add(string key, string title, string itemType = "journalArticle", string? doi = null, string? isbn = null, string? date = null, int version = 1)
        {
            var data = new Dictionary<string, object?> { ["key"] = key, ["itemType"] = itemType, ["title"] = title, ["DOI"] = doi, ["ISBN"] = isbn, ["date"] = date, ["tags"] = Array.Empty<object>() };
            return Items[key] = new ZoteroItem(Ref, key, version, Elements(data), [], $"{AddressBase}/items/{key}");
        }

        /// <summary>A field of the item changed in Zotero: its version goes up, as Zotero's does.</summary>
        public void Set(string key, string field, object? value)
        {
            var item = Items[key];
            var data = item.Data.ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal);
            if (value is null) data.Remove(field);
            else data[field] = JsonSerializer.SerializeToElement(value);
            Items[key] = item with { Data = data, Version = item.Version + 1 };
        }

        /// <summary>A PDF attachment of the item, with the bytes <see cref="FileAsync"/> answers and their MD5, as Zotero
        /// records it; null bytes: Zotero has no file.</summary>
        public ZoteroChild AddPdf(string itemKey, string attachmentKey, byte[]? bytes, string linkMode = "imported_file")
        {
            if (bytes is not null) Files[attachmentKey] = bytes;
            return AddChild(itemKey, attachmentKey, "attachment", itemKey, new()
            {
                ["linkMode"] = linkMode, ["contentType"] = "application/pdf", ["title"] = "PDF", ["filename"] = "paper.pdf",
                ["md5"] = bytes is null ? null : Convert.ToHexStringLower(MD5.HashData(bytes)),
            });
        }

        /// <summary>The attachment's file replaced in Zotero: new bytes, a new MD5.</summary>
        public void ReplaceFile(string itemKey, string attachmentKey, byte[] bytes)
        {
            Files[attachmentKey] = bytes;
            var item = Items[itemKey];
            Items[itemKey] = item with
            {
                Children = [.. item.Children.Select(c => c.Key != attachmentKey ? c : c with
                {
                    Data = new Dictionary<string, JsonElement>(c.Data, StringComparer.Ordinal) { ["md5"] = JsonSerializer.SerializeToElement(Convert.ToHexStringLower(MD5.HashData(bytes))) },
                })],
            };
        }

        public ZoteroChild AddNote(string itemKey, string noteKey, string html, params string[] tags) =>
            AddChild(itemKey, noteKey, "note", itemKey, new() { ["note"] = html, ["tags"] = tags.Select(t => new { tag = t }).ToArray() });

        public ZoteroChild AddAnnotation(string itemKey, string pdfKey, string annotationKey, string text, string? comment = null, string page = "1", params string[] tags) =>
            AddChild(itemKey, annotationKey, "annotation", pdfKey, new()
            {
                ["annotationType"] = "highlight", ["annotationText"] = text, ["annotationComment"] = comment ?? "", ["annotationPageLabel"] = page,
                ["annotationSortIndex"] = $"{page.PadLeft(5, '0')}|{Items[itemKey].Children.Count:000000}|00000", ["tags"] = tags.Select(t => new { tag = t }).ToArray(),
            });

        private ZoteroChild AddChild(string itemKey, string key, string itemType, string parent, Dictionary<string, object?> data)
        {
            data["key"] = key;
            data["itemType"] = itemType;
            data["parentItem"] = parent;
            var child = new ZoteroChild(key, itemType, parent, Elements(data));
            var item = Items[itemKey];
            Items[itemKey] = item with { Children = [.. item.Children, child] };
            return child;
        }

        private static Dictionary<string, JsonElement> Elements(Dictionary<string, object?> data) =>
            data.Where(p => p.Value is not null).ToDictionary(p => p.Key, p => JsonSerializer.SerializeToElement(p.Value), StringComparer.Ordinal);
    }

    private sealed record Person(ZoteroKey Key, Dictionary<string, LibraryData> Libraries);

    private readonly ConcurrentDictionary<string, Person> _accounts = new();

    private readonly ConcurrentDictionary<long, LibraryData> _groups = new();

    public ConcurrentQueue<Call> Calls { get; } = new();

    /// <summary>Every call fails as a Zotero that asked to be left alone for this long (a 429 with Retry-After).</summary>
    public TimeSpan? Busy { get; set; }

    /// <summary>Every call fails as a Zotero that is down (a 5xx).</summary>
    public bool Down { get; set; }

    /// <summary>The calls whose path this holds for fail as a Zotero that is down: an outage in the middle of an add.</summary>
    public Func<string, bool>? DownFor { get; set; }

    /// <summary>Attachments whose file Zotero doesn't serve (not synced, or in the person's own WebDAV).</summary>
    public HashSet<string> NoFile { get; } = [];

    /// <summary>A key and the person's own library (<c>users/{userId}</c>), plus the groups listed. <paramref name="write"/> sets whether the key can write.</summary>
    public LibraryData Account(string apiKey, long userId, string username, bool write = false, params (long Id, string Name)[] groups)
    {
        var libraries = new Dictionary<string, LibraryData> { [$"users/{userId}"] = new($"users/{userId}", $"https://www.zotero.org/{username}") };
        foreach (var (id, _) in groups) libraries[$"groups/{id}"] = _groups.GetOrAdd(id, g => new($"groups/{g}", $"https://www.zotero.org/groups/{g}"));
        var key = new ZoteroKey(userId, username, true, true, true, write, groups.Select(g => new ZoteroLibrary($"groups/{g.Id}", g.Name)).ToList());
        _accounts[apiKey] = new Person(key, libraries);
        return libraries[$"users/{userId}"];
    }

    public LibraryData Library(string apiKey, string library) => _accounts[apiKey].Libraries[library];

    /// <summary>The key is revoked at Zotero: every call with it is refused.</summary>
    public void Revoke(string apiKey) => _accounts.TryRemove(apiKey, out _);

    /// <summary>The calls a key made to a library, in order.</summary>
    public IReadOnlyList<Call> CallsOf(string apiKey) => Calls.Where(c => c.ApiKey == apiKey).ToList();

    public Task<ZoteroKey> KeyAsync(string apiKey, CancellationToken ct) => Run(apiKey, "keys/current", _ => _accounts[apiKey].Key);

    public Task<IReadOnlyList<ZoteroCollection>> CollectionsAsync(string apiKey, string library, CancellationToken ct) =>
        Run(apiKey, $"{library}/collections", () => (IReadOnlyList<ZoteroCollection>)Reach(apiKey, library).Collections.ToList());

    public Task<IReadOnlyList<ZoteroHit>> SearchAsync(string apiKey, string library, string? words, string? collection, bool annotatedOnly, CancellationToken ct) =>
        Run(apiKey, $"{library}/search", () => (IReadOnlyList<ZoteroHit>)Reach(apiKey, library).Items.Values
            .Where(i => string.IsNullOrWhiteSpace(words) || Title(i).Contains(words.Trim(), StringComparison.OrdinalIgnoreCase))
            .Where(i => collection is null || (i.Data.TryGetValue("collections", out var c) && c.EnumerateArray().Any(e => e.GetString() == collection)))
            .Where(i => !annotatedOnly || Annotations(i) > 0)
            .Select(i => Hit(i, annotatedOnly ? Annotations(i) : 0)).ToList());

    public Task<ZoteroHit?> FindAsync(string apiKey, string library, string doiOrIsbn, CancellationToken ct) =>
        Run(apiKey, $"{library}/find", () =>
        {
            var doi = ZoteroIdentity.Doi(doiOrIsbn);
            var isbn = doi is null ? ZoteroIdentity.Isbn13(doiOrIsbn) : null;
            return Reach(apiKey, library).Items.Values.Select(i => Hit(i, 0))
                .FirstOrDefault(h => (doi is not null && h.Doi == doi) || (isbn is not null && h.Isbn == isbn));
        });

    public Task<ZoteroItem?> ItemAsync(string apiKey, string library, string key, CancellationToken ct) =>
        Run(apiKey, $"{library}/items/{key}", () => Reach(apiKey, library).Items.GetValueOrDefault(key));

    public Task<ZoteroFile> FileAsync(string apiKey, string library, string attachmentKey, long maxBytes, CancellationToken ct) =>
        Run(apiKey, $"{library}/items/{attachmentKey}/file", () =>
            NoFile.Contains(attachmentKey) || !Reach(apiKey, library).Files.TryGetValue(attachmentKey, out var bytes) ? ZoteroFile.None
            : bytes.Length > maxBytes ? ZoteroFile.Large
            : new ZoteroFile(bytes, false));

    private Task<T> Run<T>(string apiKey, string path, Func<T> answer) => Run(apiKey, path, _ => answer());

    /// <summary>Awaited with each call's path before it is answered: a test holds a call there, as a slow Zotero would.</summary>
    public Func<string, Task>? Pause { get; set; }

    private async Task<T> Run<T>(string apiKey, string path, Func<string, T> answer)
    {
        Calls.Enqueue(new Call(apiKey, path));
        if (Pause is { } pause) await pause(path);
        if (Busy is { } wait) throw new ZoteroUnavailableException($"Zotero is busy; try again in {(int)Math.Ceiling(wait.TotalSeconds)} seconds.", wait);
        if (Down || DownFor?.Invoke(path) == true) throw new ZoteroUnavailableException("Zotero answered 503.");
        if (!_accounts.ContainsKey(apiKey)) throw new ZoteroKeyRejectedException();
        return answer(apiKey);
    }

    private LibraryData Reach(string apiKey, string library) =>
        _accounts[apiKey].Libraries.GetValueOrDefault(library) ?? throw new ZoteroKeyRejectedException();

    private static string Title(ZoteroItem item) => item.Data.TryGetValue("title", out var t) ? t.GetString() ?? "" : "";

    private static int Annotations(ZoteroItem item) => item.Children.Count(c => c.ItemType == "annotation");

    private static ZoteroHit Hit(ZoteroItem item, int annotations)
    {
        string? Text(string name) => item.Data.TryGetValue(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        var date = Text("date");
        return new ZoteroHit(item.Library, item.Key, Title(item), "", date is { Length: >= 4 } ? date[..4] : null, Text("itemType")!,
            item.Children.Any(c => c.Data.TryGetValue("contentType", out var t) && t.GetString() == "application/pdf"), annotations,
            ZoteroIdentity.Doi(Text("DOI")), ZoteroIdentity.Isbn13(Text("ISBN")));
    }
}
