// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using AngleSharp.Html.Parser;
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Zotero;

/// <summary>
/// A Zotero note's HTML as Markdown. The HTML is data: no tag, attribute or script of it reaches the Markdown, only its
/// text, escaped to read as text, and links to <c>http</c> or <c>https</c> addresses, whose labels stay when the address
/// isn't one of those.
/// </summary>
public static partial class ZoteroHtml
{
    /// <summary>Nesting beyond this reads as text, as the walk is recursive.</summary>
    private const int MaxDepth = 64;

    private static readonly HashSet<string> Dropped = new(["script", "style", "template", "iframe", "object", "embed", "noscript", "head", "title", "svg", "math"], StringComparer.Ordinal);

    public static string ToMarkdown(string html)
    {
        var body = new HtmlParser().ParseDocument(html).Body;
        return body is null ? "" : string.Join("\n\n", Blocks(body, 0));
    }

    private static List<string> Blocks(INode container, int depth)
    {
        var blocks = new List<string>();
        var run = new StringBuilder();
        void Flush()
        {
            if (Paragraph(run.ToString()) is { Length: > 0 } text) blocks.Add(text);
            run.Clear();
        }

        foreach (var child in container.ChildNodes)
        {
            if (child is IElement element && depth < MaxDepth && IsBlock(element.LocalName))
            {
                Flush();
                blocks.AddRange(Block(element, depth + 1));
            }
            else
            {
                run.Append(Inline(child, depth + 1));
            }
        }

        Flush();
        return blocks;
    }

    private static bool IsBlock(string name) => name is "p" or "div" or "h1" or "h2" or "h3" or "h4" or "h5" or "h6" or "ul" or "ol" or "blockquote" or "pre" or "li" or "section" or "article" or "hr";

    private static IEnumerable<string> Block(IElement element, int depth)
    {
        switch (element.LocalName)
        {
            case "ul" or "ol":
                var items = new List<string>();
                var number = 1;
                foreach (var li in element.Children.Where(c => c.LocalName == "li"))
                {
                    var marker = element.LocalName == "ol" ? $"{number++}. " : "- ";
                    var parts = Blocks(li, depth);
                    if (parts.Count == 0) continue;
                    var indent = new string(' ', marker.Length);
                    var lines = string.Join("\n", parts).Split('\n');
                    items.Add(marker + lines[0] + string.Concat(lines.Skip(1).Select(l => "\n" + (l.Length > 0 ? indent + l : l))));
                }

                if (items.Count > 0) yield return string.Join("\n", items);
                break;
            case "li":
                foreach (var part in Blocks(element, depth)) yield return part;
                break;
            case "blockquote":
                var inner = string.Join("\n\n", Blocks(element, depth));
                if (inner.Length > 0) yield return string.Join("\n", inner.Split('\n').Select(l => l.Length > 0 ? "> " + l : ">"));
                break;
            case "pre":
                // Fenced, longer than any run of backticks in it, so that it stays code at any indent, in a list too.
                var code = element.TextContent.Replace("\r", "").Trim('\n');
                var fence = new string('`', Math.Max(3, Backticks().Matches(code).Select(m => m.Length).DefaultIfEmpty(0).Max() + 1));
                if (code.Trim().Length > 0) yield return $"{fence}\n{code}\n{fence}";
                break;
            case "hr":
                break;
            case "h1" or "h2" or "h3" or "h4" or "h5" or "h6":
                // Below the "## Notes · …" heading they sit under.
                var heading = Collapse(Inline(element, depth)).Trim();
                if (heading.Length > 0) yield return new string('#', Math.Min(6, element.LocalName[1] - '0' + 2)) + " " + heading;
                break;
            default:
                foreach (var part in Blocks(element, depth)) yield return part;
                break;
        }
    }

    private static string Inline(INode node, int depth)
    {
        if (node is IText text) return ArticleConverter.Escape(Collapse(text.Data));
        if (node is not IElement element) return "";
        if (Dropped.Contains(element.LocalName)) return "";
        if (element.LocalName == "br") return "  \n";
        if (depth >= MaxDepth) return ArticleConverter.Escape(Collapse(element.TextContent));

        var inner = string.Concat(element.ChildNodes.Select(c => Inline(c, depth + 1)));
        switch (element.LocalName)
        {
            case "strong" or "b": return Wrap(inner, "**");
            case "em" or "i": return Wrap(inner, "*");
            case "a":
                if (inner.Trim().Length == 0) return inner;
                return Uri.TryCreate(element.GetAttribute("href"), UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https"
                    ? $"[{inner.Trim()}]({Destination(uri.AbsoluteUri)})"
                    : inner;
            default: return inner;
        }
    }

    private static string Wrap(string inner, string mark)
    {
        var text = inner.Trim();
        return text.Length == 0 ? inner : inner[..(inner.Length - inner.TrimStart().Length)] + mark + text + mark + inner[inner.TrimEnd().Length..];
    }

    /// <summary>A link target with what ends or breaks a Markdown destination percent-encoded.</summary>
    private static string Destination(string url) => url.Replace("(", "%28").Replace(")", "%29").Replace(" ", "%20").Replace("<", "%3C").Replace(">", "%3E");

    private static string Collapse(string text) => Spaces().Replace(text, " ");

    private static string Paragraph(string text)
    {
        var lines = text.Split('\n');
        var paragraph = string.Join("\n", lines.Select((l, i) => Guard(l.Trim()) + (i < lines.Length - 1 && l.EndsWith("  ") ? "  " : ""))).Trim();
        // A paragraph may not start as a list item.
        return ListStart().Replace(paragraph, m => m.Groups["digits"].Success ? m.Groups["digits"].Value + "\\" + m.Value[m.Groups["digits"].Length..] : "\\" + m.Value, 1);
    }

    /// <summary>A line made only of <c>-</c> or <c>=</c> would underline the line above as a heading or draw a rule: escaped.</summary>
    internal static string Guard(string line) => Rule().IsMatch(line) ? "\\" + line : line;

    [GeneratedRegex(@"^[ \t]*(?:-[ \t]*)+$|^[ \t]*=+[ \t]*$")]
    private static partial Regex Rule();

    [GeneratedRegex("`+")]
    private static partial Regex Backticks();

    [GeneratedRegex(@"[ \t\r\n\f]+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"^(?:(?<digits>[0-9]{1,9})[.)]( |\z)|[-+]( |\z))")]
    private static partial Regex ListStart();
}
