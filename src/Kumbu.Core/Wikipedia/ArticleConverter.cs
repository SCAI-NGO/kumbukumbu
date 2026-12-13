// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using AngleSharp.Html.Dom;
using AngleSharp.Html.Parser;
using Kumbu.Core.Board;
using Kumbu.Core.Links;

namespace Kumbu.Core.Wikipedia;

/// <summary>An article as Markdown with Wikipedia's links (the canonical body, <see cref="Notes.NoteSource.Bodies"/>)
/// and its infobox as properties, in the infobox's order. A Commons image stands in the body as a placeholder
/// (<see cref="ArticleNote.ImageScheme"/>); <paramref name="Images"/> lists their files, each once, in reading order,
/// without the namespace and with underscores for spaces.</summary>
public sealed record ConvertedArticle(string Body, IReadOnlyList<KeyValuePair<string, string>> Properties, IReadOnlyList<string> Images);

/// <summary>An article whose HTML is nested too deeply, or takes too long to read, to be converted.</summary>
public sealed class ArticleTooComplexException(string message) : Exception(message);

/// <summary>
/// Turns an article's Parsoid HTML into Markdown (mount vaults design §5.3). The HTML is data: no script runs, nothing it
/// refers to is fetched, no attribute and no tag of it reaches the Markdown, and its text is escaped so that it reads as
/// text, never as Markdown or HTML. A Commons image is left as a placeholder, which composing the note turns into an
/// embed where the picture is stored, else a link; any other image stays a link. Parsing and converting stop at <see cref="Budget"/>, as
/// <c>html</c> does (<see cref="Sh.Commands.Html"/>), and at <see cref="MaxDepth"/> levels of nesting, as the walk is
/// recursive. A table over <see cref="MaxColumns"/> or <see cref="MaxCells"/> is left out alone, with a line that links to
/// it on Wikipedia (<see cref="LeftOut"/>); the rest of the article comes (external notes design §5.2).
/// </summary>
public static partial class ArticleConverter
{
    /// <summary>How long one article may parse and convert; a long article takes a fraction of a second.</summary>
    internal static readonly TimeSpan Budget = TimeSpan.FromSeconds(5);

    /// <summary>The nesting an article may have; Wikipedia's deepest (tables in navboxes) stay well under 50.</summary>
    internal const int MaxDepth = 256;

    /// <summary>A table's columns and cells, its short rows padded to its widest: a row padded is output that its HTML
    /// didn't pay for, so one wide row under many short ones would multiply the article. Wikipedia's widest tables have
    /// a few dozen columns, its longest a few thousand cells.</summary>
    internal const int MaxColumns = 64;

    internal const int MaxCells = 50_000;

    internal const string Licence = "CC BY-SA 4.0";

    /// <summary>The line in place of a table too large for a note, linking to its section on Wikipedia (the article where no
    /// heading is above it).</summary>
    internal static string LeftOut(string url) => $"> Table left out: too large for a note. [See it on Wikipedia ↗]({url})";

    /// <summary>The article <paramref name="title"/> of the Wikipedia in <paramref name="language"/>, as Markdown; the title
    /// names the article in the links of what is left out.</summary>
    public static async Task<ConvertedArticle> ConvertAsync(string html, string language, string title, CancellationToken ct)
    {
        if (!WikipediaLanguages.IsKnown(language)) throw new ArgumentException($"Not a Wikipedia language: '{language}'", nameof(language));

        using var timeout = new CancellationTokenSource(Budget);
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, timeout.Token);
        try
        {
            // No context given: the parser's default has neither a loader nor scripting, so nothing is fetched or run.
            using var document = await new HtmlParser().ParseDocumentAsync(html, budget.Token);
            return new Writer(language, title, budget.Token).Convert(document);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new ArticleTooComplexException($"The article took longer than {Budget.TotalSeconds:0} seconds to convert.");
        }
    }

    /// <summary>The address of an article, as the converter writes every link to one.</summary>
    public static string ArticleUrl(string language, string title) => $"https://{language}.wikipedia.org/wiki/{Title(title)}";

    /// <summary>A title (or a fragment) for a URL in Markdown: spaces as underscores, and percent-encoded where Markdown
    /// or a URL would misread it, as <see cref="MarkdownLink.Encode(IEnumerable{string})"/> does for paths. A slash stays
    /// (AC/DC); non-ASCII letters stay readable.</summary>
    internal static string Title(string title) => MarkdownLink.Encode([title.Replace(' ', '_')])[1..];

    /// <summary>Text as Markdown reads it back as the same text: what Markdown, Obsidian (<c>$</c>, <c>%%</c>,
    /// <c>#tag</c>) or HTML would read otherwise is escaped, <c>&lt;</c> and <c>&gt;</c> as entities so that no tag can
    /// form, an <c>&amp;</c> only where it would start an entity. Control characters go.</summary>
    internal static string Escape(string text)
    {
        var result = new StringBuilder(text.Length + 8);
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            switch (c)
            {
                case '<': result.Append("&lt;"); break;
                case '>': result.Append("&gt;"); break;
                case '\\' or '`' or '*' or '_' or '[' or ']' or '#' or '|' or '~' or '$':
                case '&' when Entity().IsMatch(text.AsSpan(i)):
                    result.Append('\\').Append(c);
                    break;
                case '%' when (i > 0 && text[i - 1] == '%') || (i + 1 < text.Length && text[i + 1] == '%'):
                    result.Append("\\%");
                    break;
                case '\n' or '\t': result.Append(' '); break;
                default:
                    if (!char.IsControl(c)) result.Append(c);
                    break;
            }
        }

        return result.ToString();
    }

    /// <summary>A label made a property name: without colons, its spaces collapsed, only letters, digits and
    /// <c>- _ .</c> besides, starting with a letter or digit, and read back by the frontmatter reader as itself (so not
    /// <c>true</c> or <c>null</c>); null if nothing is left.</summary>
    internal static string? PropertyName(string label)
    {
        var kept = new StringBuilder(label.Length);
        foreach (var c in label.Replace(":", ""))
        {
            kept.Append(char.IsLetterOrDigit(c) || char.GetUnicodeCategory(c) is UnicodeCategory.NonSpacingMark or UnicodeCategory.SpacingCombiningMark
                || c is '-' or '_' or '.' ? c : ' ');
        }

        var name = Spaces().Replace(kept.ToString(), " ").Trim();
        var start = 0;
        while (start < name.Length && !char.IsLetterOrDigit(name[start])) start++;
        name = name[start..].TrimEnd();
        if (name.Length == 0) return null;
        var read = Frontmatter.Read($"---\n{name}: x\n---\n");
        return read.Problem is null && read.Values.Count == 1 && read.Values.ContainsKey(name) ? name : null;
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"^&(#|[A-Za-z0-9]+;)")]
    private static partial Regex Entity();

    [GeneratedRegex(@"display\s*:\s*none", RegexOptions.IgnoreCase)]
    private static partial Regex Hidden();

    [GeneratedRegex("\u0001([^\u0001]*)\u0001")]
    private static partial Regex Reference();

    [GeneratedRegex(@"^(\d{1,9})([.)])")]
    private static partial Regex Numbered();

    // Elements that hold no article text, or nothing that should reach a note.
    private static readonly HashSet<string> DroppedTags =
    [
        "script", "style", "link", "meta", "noscript", "template", "iframe", "object", "embed", "svg", "math", "button",
        "input", "select", "textarea", "form", "audio", "video", "canvas", "map", "head", "title", "base", "hr",
    ];

    // Navigation (navboxes, the German Navigationsleiste, v·t·e bars), edit links, decorative icons, the
    // back-links in references, metadata boxes (the disambiguation box), authority control.
    private static readonly string[] DroppedClasses =
    [
        "navbox", "navbox-styles", "vertical-navbox", "navileiste", "navbar", "mw-editsection", "catlinks", "noviewer",
        "authority-control", "dmbox", "mw-cite-backlink", "metadata",
    ];

    private static readonly HashSet<string> BlockTags =
    [
        "p", "div", "section", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "dl", "dt", "dd", "li", "table", "figure",
        "figcaption", "blockquote", "pre", "center", "header", "footer", "article", "aside", "nav", "main", "details",
        "summary", "caption",
    ];

    /// <summary>One conversion: the walk over the document, the footnotes it found and the properties it took.</summary>
    private sealed class Writer(string language, string title, CancellationToken ct)
    {
        private readonly Dictionary<string, IElement> notes = new(StringComparer.Ordinal);
        private readonly List<KeyValuePair<string, string>> properties = [];
        private readonly HashSet<string> names = new(StringComparer.Ordinal);

        // The Commons files of the placeholders, in reading order, each once.
        private readonly List<string> images = [];

        // The anchor of the last section's heading, which a table left out links to.
        private string? heading;

        public ConvertedArticle Convert(IHtmlDocument document)
        {
            var blocks = new List<string>();
            if (document.Body is { } body) Blocks(body, 0, blocks);
            return new ConvertedArticle(Footnotes(string.Join("\n\n", blocks)), properties, images);
        }

        private void Blocks(INode parent, int depth, List<string> output)
        {
            var inline = new StringBuilder();
            foreach (var child in parent.ChildNodes)
            {
                ct.ThrowIfCancellationRequested();
                if (child is IElement element && BlockTags.Contains(element.LocalName))
                {
                    Paragraph(inline, output);
                    Block(element, depth + 1, output);
                }
                else
                {
                    Inline(child, depth + 1, inline);
                }
            }

            Paragraph(inline, output);
        }

        private void Block(IElement element, int depth, List<string> output)
        {
            Deep(depth);
            if (IsPropertyTable(element))
            {
                Properties((IHtmlTableElement)element, depth, output);
                return;
            }

            if (Dropped(element)) return;
            if (HasType(element, "mw:Extension/references"))
            {
                foreach (var note in Descendants(element, depth).Where(e => e.LocalName == "li" && e.Id is { Length: > 0 })) notes.TryAdd(note.Id!, note);
                return;
            }

            if (HasType(element, "mw:Extension/gallery"))
            {
                foreach (var box in Descendants(element, depth).Where(e => e.ClassList.Contains("gallerybox")))
                {
                    var file = Descendants(box, depth).FirstOrDefault(IsFile);
                    var caption = Descendants(box, depth).FirstOrDefault(e => e.ClassList.Contains("gallerytext"));
                    if (file is not null && Image(file, caption is null ? null : Plain(caption, depth, " "), depth) is { } link) output.Add(link);
                }

                return;
            }

            if (IsFile(element))
            {
                var caption = Descendants(element, depth).FirstOrDefault(e => e.LocalName == "figcaption");
                if (Image(element, caption is null ? null : Plain(caption, depth, " "), depth) is { } link) output.Add(link);
                return;
            }

            switch (element.LocalName)
            {
                case "h1" or "h2" or "h3" or "h4" or "h5" or "h6":
                    var line = Line(element, depth);
                    if (line.Length > 0) output.Add($"{new string('#', element.LocalName[1] - '0')} {line}");
                    // A section's anchor is the heading's id, as Parsoid writes it, else its text; a heading in a table is no section.
                    if (element.Closest("table") is null) heading = element.Id is { Length: > 0 } id ? id : Plain(element, depth, " ") is { Length: > 0 } text ? text : heading;
                    return;
                case "ul" or "ol":
                    if (List(element, depth) is { Length: > 0 } list) output.Add(list);
                    return;
                case "dt":
                    var term = Line(element, depth);
                    if (term.Length > 0) output.Add($"**{term}**");
                    return;
                case "table":
                    if (Table((IHtmlTableElement)element, depth) is { } table) output.Add(table);
                    return;
                case "blockquote":
                    var quoted = new List<string>();
                    Blocks(element, depth, quoted);
                    if (quoted.Count > 0) output.Add(string.Join('\n', string.Join("\n\n", quoted).Split('\n').Select(l => l.Length == 0 ? ">" : "> " + l)));
                    return;
                case "pre":
                    var code = Plain(element, depth, "\n", collapse: false);
                    var fence = new string('`', Math.Max(3, LongestRun(code, '`') + 1));
                    if (code.Trim().Length > 0) output.Add($"{fence}\n{code.Trim('\n')}\n{fence}");
                    return;
                default:
                    Blocks(element, depth, output);
                    return;
            }
        }

        private void Inline(INode node, int depth, StringBuilder output)
        {
            Deep(depth);
            if (node is IText text)
            {
                output.Append(Escape(Spaces().Replace(text.Data, " ")));
                return;
            }

            if (node is not IElement element || Dropped(element)) return;
            if (IsFile(element))
            {
                if (Image(element, null, depth, block: false) is { } link) Append(output, link);
                return;
            }

            if (HasType(element, "mw:Extension/ref"))
            {
                // Resolved once the whole article is read (Footnotes): its note may come later, or not at all.
                var target = Descendants(element, depth).FirstOrDefault(e => e.LocalName == "a")?.GetAttribute("href");
                var hash = target?.IndexOf('#') ?? -1;
                if (hash >= 0 && !target!.Contains('\u0001')) Append(output, $"\u0001{target[(hash + 1)..]}\u0001");
                return;
            }

            switch (element.LocalName)
            {
                case "br":
                    output.Append('\n');
                    return;
                case "b" or "strong":
                    Emphasis(element, depth, "**", output);
                    return;
                case "i" or "em":
                    Emphasis(element, depth, "*", output);
                    return;
                case "a":
                    Link(element, depth, output);
                    return;
                default:
                    foreach (var child in element.ChildNodes) Inline(child, depth + 1, output);
                    return;
            }
        }

        private void Emphasis(IElement element, int depth, string mark, StringBuilder output)
        {
            var inner = Inner(element, depth);
            var text = inner.Trim();
            if (text.Length == 0)
            {
                output.Append(inner);
                return;
            }

            output.Append(inner[..^inner.TrimStart().Length]).Append(mark).Append(text).Append(mark).Append(inner[inner.TrimEnd().Length..]);
        }

        private void Link(IElement element, int depth, StringBuilder output)
        {
            var href = element.GetAttribute("href") ?? "";
            var rel = (element.GetAttribute("rel") ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var url = rel.Contains("mw:WikiLink") ? WikiUrl(href)
                : rel.Contains("mw:ExtLink") || rel.Contains("mw:WikiLink/Interwiki") ? ExternalUrl(href)
                : null;
            var inner = Inner(element, depth);
            var text = inner.Replace('\n', ' ').Trim();
            if (url is null || text.Length == 0 || Descendants(element, depth).Any(IsFile))
            {
                output.Append(inner);
                return;
            }

            output.Append(inner[..^inner.TrimStart().Length]);
            Append(output, $"[{text}]({url})");
            output.Append(inner[inner.TrimEnd().Length..]);
        }

        private string? WikiUrl(string href)
        {
            if (!href.StartsWith("./", StringComparison.Ordinal)) return null;
            var target = href[2..];
            var hash = target.IndexOf('#');
            var fragment = hash >= 0 ? Uri.UnescapeDataString(target[(hash + 1)..]) : "";
            if (hash >= 0) target = target[..hash];
            var query = target.IndexOf('?');
            if (query >= 0) target = target[..query];
            var title = Uri.UnescapeDataString(target);
            if (title.Trim().Length == 0) return null;
            return ArticleUrl(language, title) + (fragment.Length > 0 ? "#" + Title(fragment) : "");
        }

        private static string? ExternalUrl(string href)
        {
            if (href.StartsWith("//", StringComparison.Ordinal)) href = "https:" + href;
            if (!Uri.TryCreate(href, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)) return null;

            var result = new StringBuilder(href.Length);
            Span<byte> bytes = stackalloc byte[4];
            foreach (var rune in href.EnumerateRunes())
            {
                if (!Rune.IsControl(rune) && !Rune.IsWhiteSpace(rune) && !(rune.IsAscii && "()<>[]^|\\`\"{}".Contains((char)rune.Value)))
                {
                    result.Append(rune.ToString());
                    continue;
                }

                var length = rune.EncodeToUtf8(bytes);
                foreach (var b in bytes[..length]) result.Append('%').Append(b.ToString("X2"));
            }

            return result.ToString();
        }

        /// <summary>An image or a gallery's picture: a placeholder, on a line of its own, where the file is on Commons, else a
        /// link to its file page (on the article's Wikipedia for a non-free logo, local to it). An image within a line of
        /// text or a table cell (<paramref name="block"/> false) stays a link to its file page: a picture can't stand there.</summary>
        private string? Image(IElement file, string? caption, int depth, bool block = true)
        {
            if (Dropped(file)) return null;
            var image = file.LocalName == "img" ? file : Descendants(file, depth).FirstOrDefault(e => e.LocalName == "img");
            if (image is null || Dropped(image)) return null;
            var resource = image.GetAttribute("resource")
                ?? Descendants(file, depth).FirstOrDefault(e => e.LocalName == "a" && e.ClassList.Contains("mw-file-description"))?.GetAttribute("href");
            if (resource is null || !resource.StartsWith("./", StringComparison.Ordinal)) return null;
            var page = Uri.UnescapeDataString(resource[2..]);
            var colon = page.IndexOf(':');
            var name = colon >= 0 ? page[(colon + 1)..] : "";
            if (name.Trim().Length == 0) return null;

            var commons = (image.GetAttribute("src") ?? "").Contains("/wikipedia/commons/", StringComparison.Ordinal);
            var text = caption is { Length: > 0 } ? caption
                : image.GetAttribute("alt") is { Length: > 0 } alt ? Spaces().Replace(alt, " ").Trim()
                : Path.GetFileNameWithoutExtension(name).Replace('_', ' ');
            if (!commons || !block) return $"[Image: {Escape(text)}](https://{(commons ? "commons.wikimedia.org" : language + ".wikipedia.org")}/wiki/File:{Title(name)})";
            var commonsFile = name.Replace(' ', '_');
            if (!images.Contains(commonsFile)) images.Add(commonsFile);
            return $"![{Escape(text)}]({ArticleNote.ImageScheme}{Title(commonsFile)})";
        }

        private void Properties(IHtmlTableElement table, int depth, List<string> output)
        {
            foreach (var row in table.Rows)
            {
                ct.ThrowIfCancellationRequested();
                var cells = row.Cells;
                if (cells.Length != 2) continue;
                var name = PropertyName(Plain(cells[0], depth, " "));
                var value = Plain(cells[1], depth, "; ");
                if (name is not null && value.Length > 0 && names.Add(name)) properties.Add(new(name, value));
            }

            // The infobox's pictures stay, where the infobox stood.
            foreach (var file in Descendants(table, depth).Where(IsFile))
            {
                var caption = file.Closest("td, th") is { } cell ? Descendants(cell, depth).FirstOrDefault(e => e.ClassList.Contains("infobox-caption")) : null;
                if (Image(file, caption is null ? null : Plain(caption, depth, " "), depth) is { } link) output.Add(link);
            }
        }

        private string? Table(IHtmlTableElement table, int depth)
        {
            // Measured before a cell is converted: a table too large costs no conversion.
            var width = 1;
            var count = 0L;
            foreach (var row in table.Rows)
            {
                ct.ThrowIfCancellationRequested();
                width = Math.Max(width, row.Cells.Length);
                if (width > MaxColumns || (long)width * ++count > MaxCells)
                {
                    return LeftOut(ArticleUrl(language, title) + (heading is null ? "" : "#" + Title(heading)));
                }
            }

            var rows = new List<List<string>>();
            foreach (var row in table.Rows)
            {
                ct.ThrowIfCancellationRequested();
                rows.Add(row.Cells.Select(cell =>
                {
                    var blocks = new List<string>();
                    Blocks(cell, depth + 1, blocks);
                    return Spaces().Replace(string.Join(' ', blocks), " ").Trim();
                }).ToList());
            }

            if (rows.Count == 0) return null;
            var first = table.Rows[0];
            var hasHeader = first.ParentElement is IHtmlTableSectionElement { LocalName: "thead" } || first.Cells.All(c => c.LocalName == "th");
            var header = hasHeader ? rows[0] : [];

            string Row(IReadOnlyList<string> cells) => "| " + string.Join(" | ", Enumerable.Range(0, width).Select(i => i < cells.Count ? cells[i] : "")) + " |";
            return string.Join('\n', [Row(header), "| " + string.Join(" | ", Enumerable.Repeat("---", width)) + " |", .. (hasHeader ? rows.Skip(1) : rows).Select(Row)]);
        }

        private string List(IElement list, int depth)
        {
            var items = new List<string>();
            var number = int.TryParse(list.GetAttribute("start"), NumberStyles.None, CultureInfo.InvariantCulture, out var start) ? start : 1;
            foreach (var item in list.Children)
            {
                ct.ThrowIfCancellationRequested();
                if (Dropped(item)) continue;
                var blocks = new List<string>();
                if (item.LocalName == "li") Blocks(item, depth + 1, blocks);
                else Block(item, depth + 1, blocks);
                if (blocks.Count == 0) continue;

                var marker = list.LocalName == "ol" ? $"{number++}. " : "- ";
                var indent = new string(' ', marker.Length);
                var lines = string.Join('\n', blocks).Split('\n');
                items.Add(string.Join('\n', lines.Select((l, i) => i == 0 ? marker + l : l.Length == 0 ? l : indent + l)));
            }

            return string.Join('\n', items);
        }

        /// <summary>An element's inline content as one line: a heading, a term.</summary>
        private string Line(IElement element, int depth) => Spaces().Replace(Inner(element, depth), " ").Trim();

        private string Inner(IElement element, int depth)
        {
            var inner = new StringBuilder();
            foreach (var child in element.ChildNodes) Inline(child, depth + 1, inner);
            return inner.ToString();
        }

        /// <summary>An element's text without Markdown (an infobox value, a caption): its lines, the breaks and blocks
        /// in it, joined by <paramref name="separator"/>. Footnote marks and hidden text are left out.</summary>
        private string Plain(IElement element, int depth, string separator, bool collapse = true)
        {
            var text = new StringBuilder();

            void Walk(INode node, int level)
            {
                Deep(level);
                ct.ThrowIfCancellationRequested();
                switch (node)
                {
                    case IText t:
                        text.Append(collapse ? Spaces().Replace(t.Data, " ") : t.Data);
                        break;
                    case IElement e when !Dropped(e) && !HasType(e, "mw:Extension/ref"):
                        var block = e.LocalName == "br" || BlockTags.Contains(e.LocalName);
                        if (block) text.Append('\n');
                        foreach (var child in e.ChildNodes) Walk(child, level + 1);
                        if (block) text.Append('\n');
                        break;
                }
            }

            Walk(element, depth);
            if (!collapse) return text.ToString();
            // Zero-width spaces (between a value and its "(m. 1790)") would leave lines that look empty.
            return string.Join(separator, text.ToString().Split('\n').Select(l => Spaces().Replace(l, " ").Trim(' ', '\u200B', '\uFEFF')).Where(l => l.Length > 0));
        }

        /// <summary>The body with each footnote mark numbered in reading order and its note added at the end; a mark
        /// without a note goes.</summary>
        private string Footnotes(string body)
        {
            var numbers = new Dictionary<string, int>(StringComparer.Ordinal);
            var order = new List<string>();

            var texts = new Dictionary<string, string>(StringComparer.Ordinal);

            // A note's text, its own marks still unresolved; empty for a note that says nothing, whose mark goes too.
            string Text(string id)
            {
                if (texts.TryGetValue(id, out var known)) return known;
                ct.ThrowIfCancellationRequested();
                var note = notes[id];
                var text = Descendants(note, 0).FirstOrDefault(e => e.ClassList.Contains("mw-reference-text")) ?? note;
                var inner = new StringBuilder();
                foreach (var child in text.ChildNodes) Inline(child, 1, inner);
                var said = Reference().Replace(inner.ToString(), "").Trim().Length > 0;
                return texts[id] = said ? inner.ToString() : "";
            }

            string Number(string text) => Reference().Replace(text, m =>
            {
                var id = m.Groups[1].Value;
                if (!notes.ContainsKey(id) || Text(id).Length == 0) return "";
                if (!numbers.TryGetValue(id, out var n))
                {
                    numbers[id] = n = numbers.Count + 1;
                    order.Add(id);
                }

                return $"[^{n}]";
            });

            body = Number(body);
            var definitions = new List<string>();
            for (var i = 0; i < order.Count; i++)
            {
                definitions.Add($"[^{i + 1}]: {Spaces().Replace(Number(texts[order[i]]), " ").Trim()}");
            }

            return definitions.Count == 0 ? body : $"{body}\n\n{string.Join('\n', definitions)}";
        }

        /// <summary>Elements under <paramref name="root"/>, without recursion: a crafted page can nest deeper than the
        /// stack goes.</summary>
        private IEnumerable<IElement> Descendants(IElement root, int depth)
        {
            var stack = new Stack<(IElement Element, int Depth)>(root.Children.Reverse().Select(c => (c, depth + 1)));
            while (stack.Count > 0)
            {
                ct.ThrowIfCancellationRequested();
                var (element, level) = stack.Pop();
                Deep(level);
                yield return element;
                foreach (var child in element.Children.Reverse()) stack.Push((child, level + 1));
            }
        }

        private static void Deep(int depth)
        {
            if (depth > MaxDepth) throw new ArticleTooComplexException($"The article nests deeper than {MaxDepth} levels.");
        }

        /// <summary>Text gathered into a paragraph: whitespace collapsed, each line trimmed and kept from starting a
        /// list, a heading's underline or a numbered item.</summary>
        private static void Paragraph(StringBuilder inline, List<string> output)
        {
            var lines = inline.ToString().Split('\n').Select(l => Spaces().Replace(l, " ").Trim()).Where(l => l.Length > 0)
                .Select(l => l[0] is '-' or '+' or '=' ? "\\" + l : Numbered().Replace(l, "$1\\$2")).ToList();
            inline.Clear();
            if (lines.Count > 0) output.Add(string.Join('\n', lines));
        }

        // A '!' of the text before a link would make it an embed.
        private static void Append(StringBuilder output, string link)
        {
            if (output.Length > 0 && output[^1] == '!') output.Insert(output.Length - 1, '\\');
            output.Append(link);
        }

        private static int LongestRun(string text, char c)
        {
            int longest = 0, run = 0;
            foreach (var x in text)
            {
                run = x == c ? run + 1 : 0;
                longest = Math.Max(longest, run);
            }

            return longest;
        }
    }

    private static bool IsPropertyTable(IElement element) =>
        element is IHtmlTableElement && (element.ClassList.Contains("infobox") || element.Id == "Vorlage_Personendaten");

    private static bool IsFile(IElement element) =>
        (element.GetAttribute("typeof") ?? "").Split(' ').Any(t => t.StartsWith("mw:File", StringComparison.Ordinal));

    private static bool HasType(IElement element, string type) =>
        (element.GetAttribute("typeof") ?? "").Split(' ').Contains(type);

    private static bool Dropped(IElement element) =>
        DroppedTags.Contains(element.LocalName)
        || DroppedClasses.Any(element.ClassList.Contains)
        || element.Id == "normdaten"
        || (element.GetAttribute("style") is { } style && Hidden().IsMatch(style));
}
