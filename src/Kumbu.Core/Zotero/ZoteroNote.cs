// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kumbu.Core.Board;
using Kumbu.Core.Links;
using Kumbu.Core.Tags;
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Zotero;

/// <summary>A Zotero item's note as its source writes it (Zotero items design §3.2): metadata as frontmatter, the title and
/// abstract, the attachments, a block of annotations and notes for each contributor, and the attribution. Zotero's answers
/// are data: every text of them is escaped to read as text, and only <c>http</c> and <c>https</c> addresses become links.</summary>
public static partial class ZoteroNote
{
    /// <summary>Zotero's highlight colours, by the hex it stores; any other colour is left unnamed.</summary>
    private static readonly Dictionary<string, string> Colours = new(StringComparer.OrdinalIgnoreCase)
    {
        ["#ffd400"] = "Yellow", ["#ff6666"] = "Red", ["#5fb236"] = "Green", ["#2ea8e5"] = "Blue",
        ["#a28ae5"] = "Purple", ["#e56eee"] = "Magenta", ["#f19837"] = "Orange", ["#aaaaaa"] = "Gray",
    };

    /// <summary>Which field holds the publication, by type: the first one the item has.</summary>
    private static readonly string[] PublicationFields =
        ["publicationTitle", "bookTitle", "proceedingsTitle", "websiteTitle", "blogTitle", "forumTitle", "programTitle", "repository", "publisher", "institution", "university"];

    /// <summary>The attachment line of an item whose PDF Zotero's Web API doesn't serve (Zotero items design §3.3).</summary>
    public const string NoPdfLine = "No PDF in Zotero's storage";

    /// <summary>The attachment line of a PDF left out for its size (Zotero items design §3.3), linking the item in Zotero.</summary>
    public static string PdfLeftOutLine(ZoteroItem item) =>
        $"PDF left out: larger than 15 MB. [Open in Zotero ↗]({Destination(Address(item.Address) ?? Fallback(item))})";

    /// <summary>Where Open in Zotero goes for the work: the home item's page as the API named it, else the item as Zotero's
    /// desktop app opens it.</summary>
    public static string OpenAddress(ZoteroSource source) => Address(source.Address) ?? Fallback(source.HomeItem);

    /// <summary>The note's name for the item: its title as an article's is (<see cref="ArticleNote.FileName"/>), its key when
    /// nothing is left of it.</summary>
    public static string Name(ZoteroItem item) => ArticleNote.FileName(ZoteroWork.Text(item.Data, "title") ?? "") is { Length: > 0 } name ? name : item.Key;

    /// <summary>The note's text. In a <paramref name="shared"/> vault the annotations and notes a block lists as private
    /// are left out (Zotero items design §7); a block with nothing else left has no heading.</summary>
    public static string Compose(ZoteroSource source, bool shared)
    {
        var item = source.HomeItem;
        var title = ZoteroWork.Text(item.Data, "title") ?? item.Key;
        var address = OpenAddress(source);

        List<(string Key, string? Yaml)> keys = [("title", FrontmatterWrites.Scalar(Flat(title)))];
        var authors = Authors(item);
        if (authors.Count > 0) keys.Add(("authors", List(authors)));
        if (ZoteroWork.Text(item.Data, "date") is { } date) keys.Add(("date", FrontmatterWrites.Scalar(Flat(date))));
        if (ZoteroWork.Text(item.Data, "itemType") is { } type) keys.Add(("item-type", FrontmatterWrites.Scalar(TypeName(type))));
        if (PublicationFields.Select(f => ZoteroWork.Text(item.Data, f)).FirstOrDefault(t => t is not null) is { } publication) keys.Add(("publication", FrontmatterWrites.Scalar(Flat(publication))));
        if (ZoteroIdentity.Doi(ZoteroWork.Text(item.Data, "DOI")) is { } doi) keys.Add(("doi", FrontmatterWrites.Scalar(doi)));
        if (ZoteroIdentity.Isbn13(ZoteroWork.Text(item.Data, "ISBN")) is { } isbn) keys.Add(("isbn", FrontmatterWrites.Scalar(isbn)));
        if (Link(ZoteroWork.Text(item.Data, "url")) is { } url) keys.Add(("url", FrontmatterWrites.Scalar(url)));
        keys.Add(("zotero", FrontmatterWrites.Scalar(address)));
        var tags = Tags(item, source.Collections ?? []);
        if (tags.Count > 0) keys.Add(("tags", List(tags)));

        var parts = new List<string> { "# " + ArticleConverter.Escape(Flat(title)) };
        if (ZoteroWork.Text(item.Data, "abstractNote") is { } abstractNote) parts.Add(Text(abstractNote));
        var attachments = Attachments(source);
        if (attachments.Count > 0) parts.Add(string.Join("\n", attachments.Select(a => "- " + a)));

        var (homeDate, homePublisher) = (ZoteroWork.Text(item.Data, "date"), ZoteroWork.Text(item.Data, "publisher"));
        for (var i = 0; i < source.Blocks.Count; i++)
        {
            var block = source.Blocks[i];
            bool Hidden(ZoteroChild c) => shared && (block.PrivateKeys.Contains(c.Key) || IsPrivate(c));
            // Under the block's first heading, which edition its page labels are from, when its item's isn't the home's.
            var edition = i != source.Home && (block.Date, block.Publisher) != (homeDate, homePublisher) ? Edition(block) : null;
            var annotations = block.Annotations.Where(a => !Hidden(a)).OrderBy(a => ZoteroWork.Text(a.Data, "annotationSortIndex"), StringComparer.Ordinal).ToList();
            if (annotations.Count > 0)
            {
                parts.Add($"## Annotations · {ArticleConverter.Escape(Flat(block.Heading))}\n\n" + (edition is null ? "" : edition + "\n\n") + string.Join("\n\n", annotations.Select(Annotation)));
                edition = null;
            }

            var notes = block.Notes.Where(n => !Hidden(n)).Select(n => ZoteroHtml.ToMarkdown(ZoteroWork.Text(n.Data, "note") ?? "")).Where(n => n.Length > 0).ToList();
            if (notes.Count > 0) parts.Add($"## Notes · {ArticleConverter.Escape(Flat(block.Heading))}\n\n" + (edition is null ? "" : edition + "\n\n") + string.Join("\n\n---\n\n", notes));
        }

        parts.Add(Attribution(item, address));
        return Frontmatter.Set("", keys) + "\n" + string.Join("\n\n", parts) + "\n";
    }

    /// <summary>"_Edition: 2015, Penguin_": the block's item's date and publisher, those it has; null when it has neither.</summary>
    private static string? Edition(ZoteroBlock block)
    {
        var named = string.Join(", ", new[] { block.Date, block.Publisher }.Where(p => p is not null).Select(p => ArticleConverter.Escape(Flat(p!))));
        return named.Length > 0 ? $"_Edition: {named}_" : null;
    }

    private static string Attribution(ZoteroItem item, string address)
    {
        var who = CreatorSummary(item);
        var year = Year(ZoteroWork.Text(item.Data, "date"));
        var credit = string.Join(", ", new[] { who, year }.Where(p => p is not null));
        return $"From Zotero: {(credit.Length > 0 ? ArticleConverter.Escape(credit) + ". " : "")}[Open in Zotero ↗]({Destination(address)})";
    }

    private static string Annotation(ZoteroChild annotation)
    {
        var type = ZoteroWork.Text(annotation.Data, "annotationType");
        var text = ZoteroWork.Text(annotation.Data, "annotationText");
        var page = ZoteroWork.Text(annotation.Data, "annotationPageLabel");
        var colour = ZoteroWork.Text(annotation.Data, "annotationColor") is { } hex && Colours.TryGetValue(hex, out var name) ? name : null;
        var comment = ZoteroWork.Text(annotation.Data, "annotationComment");

        var lines = new List<string>();
        if (type is "image" or "ink" || (text is null && type != "note"))
        {
            lines.Add(page is null ? "Area" : $"Area on p. {ArticleConverter.Escape(Flat(page))}");
        }
        else
        {
            if (text is not null) lines.Add(string.Join("\n", Text(text).Split('\n').Select(l => "> " + l)));
            var where = string.Join(" · ", new[] { page is null ? null : $"p. {ArticleConverter.Escape(Flat(page))}", colour }.Where(p => p is not null));
            if (where.Length > 0) lines.Add("— " + where);
        }

        if (comment is not null) lines.Add(Text(comment));
        return string.Join("\n\n", lines);
    }

    /// <summary>A line per child attachment (Zotero items design §3.2): the stored PDF as a link or its stand-in line first,
    /// then a linked URL as a link, and any other attachment, a second PDF or a file Zotero keeps, by its title.</summary>
    private static List<string> Attachments(ZoteroSource source)
    {
        var lines = new List<string>();
        var attachments = source.HomeItem.Children.Where(c => c.ItemType == "attachment").ToList();
        var pdf = attachments.FirstOrDefault(c => ZoteroWork.Text(c.Data, "contentType") == "application/pdf" && ZoteroWork.Text(c.Data, "linkMode") is "imported_file" or "imported_url");
        if (source.PdfPath is { } path) lines.Add($"[PDF]({MarkdownLink.Encode(path.Split('/', StringSplitOptions.RemoveEmptyEntries))})");
        else if (source.PdfLine is { } line) lines.Add(line);
        foreach (var child in attachments)
        {
            if (child == pdf && (source.PdfPath is not null || source.PdfLine is not null)) continue;
            var title = ZoteroWork.Text(child.Data, "title") ?? ZoteroWork.Text(child.Data, "filename") ?? child.Key;
            lines.Add(ZoteroWork.Text(child.Data, "linkMode") == "linked_url" && Link(ZoteroWork.Text(child.Data, "url")) is { } url
                ? $"[{ArticleConverter.Escape(Flat(title))}]({Destination(url)})"
                : ArticleConverter.Escape(Flat(title)));
        }

        return lines;
    }

    private static List<string> Authors(ZoteroItem item)
    {
        var creators = Creators(item);
        var authors = creators.Where(c => c.Type == "author").ToList();
        return [.. (authors.Count > 0 ? authors : creators).Select(c => c.Last is null ? c.First! : c.First is null ? c.Last : $"{c.Last}, {c.First}")];
    }

    /// <summary>Zotero's own short form: one creator's last name, two joined by "and", more as "… et al.".</summary>
    private static string? CreatorSummary(ZoteroItem item)
    {
        var creators = Creators(item);
        var authors = creators.Where(c => c.Type == "author").ToList();
        var names = (authors.Count > 0 ? authors : creators).Select(c => c.Last ?? c.First!).ToList();
        return names.Count switch { 0 => null, 1 => names[0], 2 => $"{names[0]} and {names[1]}", _ => $"{names[0]} et al." };
    }

    private static List<(string Type, string? First, string? Last)> Creators(ZoteroItem item)
    {
        var result = new List<(string, string?, string?)>();
        if (!item.Data.TryGetValue("creators", out var list) || list.ValueKind != JsonValueKind.Array) return result;
        foreach (var creator in list.EnumerateArray())
        {
            if (creator.ValueKind != JsonValueKind.Object) continue;
            string? Field(string name) => creator.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && Flat(v.GetString()!) is { Length: > 0 } t ? t : null;
            var (first, last, single) = (Field("firstName"), Field("lastName"), Field("name"));
            if (first is null && last is null && single is null) continue;
            // A single-field name ("The Board") is kept whole, as a last name.
            result.Add((Field("creatorType") ?? "author", first, last ?? single));
        }

        return result;
    }

    /// <summary>The item's Zotero tags and its collections' names, each as a tag: spaces and other characters a tag can't
    /// have become hyphens, and one that can't be a tag at all (digits only) is left out.</summary>
    private static List<string> Tags(ZoteroItem item, IReadOnlyList<string> collections)
    {
        var names = new List<string>();
        if (item.Data.TryGetValue("tags", out var list) && list.ValueKind == JsonValueKind.Array)
            names.AddRange(list.EnumerateArray().Select(t => t.ValueKind == JsonValueKind.Object && t.TryGetProperty("tag", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : ""));
        names.AddRange(collections);

        var tags = new List<string>();
        foreach (var name in names)
        {
            var tag = Hyphens().Replace(string.Concat(name.Normalize(NormalizationForm.FormC).Select(c => TagReader.IsTagChar(c) ? c : '-')), "-").Trim('-', '/');
            if (TagReader.IsTag(tag) && !tags.Contains(tag, StringComparer.OrdinalIgnoreCase)) tags.Add(tag);
        }

        return tags;
    }

    /// <summary>Zotero's type name in words: <c>journalArticle</c> as "Journal article".</summary>
    public static string TypeName(string type)
    {
        var words = CamelHumps().Replace(type, " $1").ToLowerInvariant();
        return char.ToUpperInvariant(words[0]) + words[1..];
    }

    private static string? Year(string? date) => date is null ? null : YearPattern().Match(date) is { Success: true } m ? m.Value : null;

    /// <summary>The address when the API gave none: the item as Zotero's desktop app opens it.</summary>
    private static string Fallback(ZoteroItem item) =>
        item.Library.StartsWith("groups/", StringComparison.Ordinal) ? $"zotero://select/{item.Library}/items/{item.Key}" : $"zotero://select/library/items/{item.Key}";

    /// <summary>The item's address as the API gave it, if it is Zotero's own: <c>https</c> on <c>zotero.org</c> or a
    /// subdomain of it (no user name, no port), or Zotero's <c>zotero://select/</c>; null for anything else. The answer is
    /// untrusted: an "Open in Zotero" link must not lead anywhere else.</summary>
    private static string? Address(string? address) =>
        address is null || address.Any(c => char.IsWhiteSpace(c) || char.IsControl(c)) ? null
        : address.StartsWith("zotero://select/", StringComparison.Ordinal) ? address
        : Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0
          && (uri.IdnHost.Equals("zotero.org", StringComparison.OrdinalIgnoreCase) || uri.IdnHost.EndsWith(".zotero.org", StringComparison.OrdinalIgnoreCase))
            ? uri.AbsoluteUri
            : null;

    /// <summary>Whether the child's own tags say it is private (any case), whatever its block lists.</summary>
    private static bool IsPrivate(ZoteroChild child) =>
        child.Data.TryGetValue("tags", out var tags) && tags.ValueKind == JsonValueKind.Array
        && tags.EnumerateArray().Any(t => t.ValueKind == JsonValueKind.Object && t.TryGetProperty("tag", out var v) && v.ValueKind == JsonValueKind.String && string.Equals(v.GetString(), "private", StringComparison.OrdinalIgnoreCase));

    /// <summary>The address if it is an <c>http</c> or <c>https</c> one, else null.</summary>
    private static string? Link(string? address) =>
        address is not null && Uri.TryCreate(address.Trim(), UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" ? uri.AbsoluteUri : null;

    private static string Destination(string url) => url.Replace("(", "%28").Replace(")", "%29").Replace(" ", "%20").Replace("<", "%3C").Replace(">", "%3E");

    /// <summary>One line: every run of white space, line breaks among it, as a single space.</summary>
    private static string Flat(string text) => WhiteSpace().Replace(text, " ").Trim();

    /// <summary>Plain text from Zotero as Markdown that reads as that text, its line breaks kept as they were.</summary>
    private static string Text(string text) =>
        string.Join("\n", text.Replace("\r\n", "\n").Replace('\r', '\n').Trim().Split('\n').Select(l => ZoteroHtml.Guard(ArticleConverter.Escape(l).TrimEnd())));

    private static string List(IReadOnlyList<string> values) => "\n" + string.Join("\n", values.Select(v => "  - " + FrontmatterWrites.Scalar(v)));

    [GeneratedRegex(@"-{2,}")]
    private static partial Regex Hyphens();

    [GeneratedRegex(@"(?<=[a-z])([A-Z])")]
    private static partial Regex CamelHumps();

    [GeneratedRegex(@"\b[0-9]{4}\b")]
    private static partial Regex YearPattern();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhiteSpace();
}
