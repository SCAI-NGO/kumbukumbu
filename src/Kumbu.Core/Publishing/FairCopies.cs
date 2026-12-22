// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Links;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Core.Tags;

namespace Kumbu.Core.Publishing;

/// The copy as stored: Files[n] is what "![name](f/n)" in Markdown shows; Plain names the embedded attachments that
/// became plain text, distinct, in order of first appearance.
public sealed record FairCopy(string Title, string Markdown, IReadOnlyList<VaultPath> Files, IReadOnlyList<string> Plain);

/// <summary>
/// Makes the fair copy of a note for publishing (spec §3.3): no frontmatter, comments, tags, raw HTML or path of the
/// vault, links to notes as plain text, the attachments it may copy numbered. Code stays byte for byte. Pure, and
/// linear in the note's length, whatever its brackets. When in doubt it takes out more rather than less.
/// </summary>
public static partial class FairCopies
{
    public const string FilePrefix = "f/";

    /// <summary>A link to another note of the same copy (Publish 2.0): <c>#kn-3</c>, or <c>#kn-3/Heading</c> with the
    /// heading or block it lands on, encoded.</summary>
    public const string NoteLinkPrefix = "#kn-";

    // Past this many passes, comments go wherever they stand, code or not; past twice as many, everything from the
    // first comment that opens goes.
    private const int CommentPasses = 8;

    // A longer destination is no link: the safety net then takes it out.
    private const int MaxDestination = 4096;

    // CommonMark's limit for a link label.
    private const int MaxLabel = 999;

    /// attachment: the attachment an embed's target names (by LinkResolver's rules), or null.
    /// mayCopy: whether that attachment goes with the copy (an image, not unpublishable, its bytes usable).
    /// ownOrigin: the server's own origin ("https://kumbu.example.org"), whose links count as vault links; null for none. A note's address does at any.
    /// noteLink: the id within the copy of the note a link's target names (without its #subpath; an empty target, as in
    /// <c>[[#Heading]]</c>, names the note itself), or null: then the link is plain text, as without it.
    public static FairCopy Make(
        VaultPath note, string content, Func<string, VaultPath?> attachment, Func<VaultPath, bool> mayCopy, string? ownOrigin = null, Func<string, int?>? noteLink = null)
    {
        var lines = Body(content).Lines;
        content = content.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var code = CodeLines(lines);
        var own = Own.Of(ownOrigin);
        var (references, definitions) = References(lines, code, own);
        var copier = new Copier(attachment, mayCopy, own, references, noteLink);

        var title = StripMd(note.Name);
        var start = 0;
        while (start < lines.Count && lines[start].Trim().Length == 0) start++;
        if (start < lines.Count && !code[start] && !definitions.ContainsKey(start) && TitleRegex().Match(lines[start]) is { Success: true } heading
            && copier.Inline(heading.Groups[1].Value, flat: true).Trim() is { Length: > 0 } text)
        {
            title = text;
            start++;
            if (start < lines.Count && lines[start].Trim().Length == 0) start++;
        }
        else start = 0;

        var result = new List<string>();
        for (var i = start; i < lines.Count;)
        {
            if (code[i] || lines[i].Trim().Length == 0)
            {
                result.Add(lines[i++]);
                continue;
            }

            if (definitions.TryGetValue(i, out var kept))
            {
                if (kept) result.Add(lines[i]);
                i++;
                continue;
            }

            // Links and HTML tags may run over the lines of a paragraph.
            var end = i + 1;
            while (end < lines.Count && !code[end] && lines[end].Trim().Length > 0 && !definitions.ContainsKey(end) && !Breaks(lines[end - 1], lines[end])) end++;
            var paragraph = lines.GetRange(i, end - i);
            var filtered = copier.Inline(string.Join('\n', paragraph), flat: false).Split('\n');
            var aligned = filtered.Length == paragraph.Count;
            for (var k = 0; k < filtered.Length; k++)
            {
                if (Empty(filtered[k]) && !(aligned && filtered[k] == paragraph[k])) continue;
                result.Add(Unfenced(filtered[k]));
            }

            i = end;
        }

        while (result.Count > 0 && result[0].Trim().Length == 0) result.RemoveAt(0);
        var markdown = Lines.Join(result);
        if (result.Count > 0 && content.EndsWith('\n')) markdown += "\n";
        return new FairCopy(title, markdown, copier.Files, copier.Plain);
    }

    /// <summary>
    /// The copy <paramref name="markdown"/> with every link and embed to a note of the copy that <paramref name="keep"/>
    /// refuses as its text (a note that left the copy, publish 2.0 decision 3). Code stays byte for byte: outside it,
    /// only <see cref="Make"/> wrote such links, as a vault link the copy doesn't resolve is plain text.
    /// </summary>
    public static string Unlink(string markdown, Func<int, bool> keep) => Relink(markdown, (id, _) => keep(id) ? null : "");

    /// <summary>
    /// The copy <paramref name="markdown"/> with each link or embed to a note of the copy as <paramref name="target"/>
    /// says, given the note's id and the link's subpath (still encoded): null keeps it as it is, an empty string makes it
    /// its text, anything else is its new destination. Outside code, as <see cref="Unlink"/>.
    /// </summary>
    public static string Relink(string markdown, Func<int, string, string?> target) =>
        OutsideCode(markdown, text =>
        {
            var relinked = new StringBuilder();
            var at = 0;
            foreach (var link in NoteLinks(text))
            {
                var to = target(link.Id, link.Subpath);
                if (to is null) continue;
                var embed = link.Start > 0 && text[link.Start - 1] == '!';
                relinked.Append(text, at, link.Start - (embed ? 1 : 0) - at);
                at = link.End;
                var shown = text[(link.Start + 1)..link.TextEnd];
                // Only the brackets the copy escaped in the text: any other escape stays, so the text reads as it did.
                if (to.Length == 0) relinked.Append(Regex.Replace(shown, @"\\(.)", e => e.Groups[1].Value is "[" or "]" ? e.Groups[1].Value : e.Value));
                else relinked.Append(embed ? "!" : "").Append('[').Append(shown).Append("](").Append(to).Append(')');
            }

            return at == 0 ? text : relinked.Append(text, at, text.Length - at).ToString();
        });

    /// <summary>The ids of the notes the copy <paramref name="markdown"/> links to or embeds, outside code.</summary>
    public static IReadOnlySet<int> NoteIds(string markdown)
    {
        var ids = new HashSet<int>();
        OutsideCode(markdown, text =>
        {
            foreach (var link in NoteLinks(text)) ids.Add(link.Id);
            return text;
        });
        return ids;
    }

    /// <summary>
    /// The links and embeds to a note of the copy in a stretch outside code, <c>[text](#kn-N)</c> or
    /// <c>[text](#kn-N/subpath)</c>, found in one pass: each <c>]</c> closes the latest <c>[</c> still open, escaped
    /// brackets aside, so brackets in the text, nested as Markdown allows (<c>[the [draft] budget]</c>), never hide where
    /// it starts. <see cref="NoteLink.Start"/> is its <c>[</c>, an embed's <c>!</c> the character before.
    /// </summary>
    private static List<NoteLink> NoteLinks(string text)
    {
        const string Prefix = "](#kn-";
        var links = new List<NoteLink>();
        var open = new Stack<int>();
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (c == '\\') i++;
            else if (c == '[') open.Push(i);
            else if (c == ']' && open.TryPop(out var start) && string.CompareOrdinal(text, i, Prefix, 0, Prefix.Length) == 0)
            {
                var p = i + Prefix.Length;
                var digits = p;
                while (p < text.Length && char.IsAsciiDigit(text[p]) && p - digits < 9) p++;
                if (p == digits) continue;
                var id = int.Parse(text.AsSpan(digits, p - digits), System.Globalization.CultureInfo.InvariantCulture);
                var subpath = "";
                if (p < text.Length && text[p] == '/')
                {
                    var from = ++p;
                    while (p < text.Length && text[p] != ')' && !char.IsWhiteSpace(text[p])) p++;
                    subpath = text[from..p];
                }

                if (p >= text.Length || text[p] != ')') continue;
                links.Add(new NoteLink(start, i, p + 1, id, subpath));
                // A link holds no link: what was open inside it is its text.
                open.Clear();
                i = p;
            }
        }

        return links;
    }

    private readonly record struct NoteLink(int Start, int TextEnd, int End, int Id, string Subpath);

    /// <summary><paramref name="change"/> applied to each stretch of <paramref name="markdown"/> outside fenced code and
    /// code spans, paragraph by paragraph, as <see cref="Make"/> reads them.</summary>
    private static string OutsideCode(string markdown, Func<string, string> change)
    {
        var lines = markdown.Split('\n');
        var code = CodeLines(lines);
        var result = new StringBuilder();
        for (var i = 0; i < lines.Length;)
        {
            if (code[i] || lines[i].Trim().Length == 0)
            {
                result.Append(lines[i]);
                if (++i < lines.Length) result.Append('\n');
                continue;
            }

            var end = i + 1;
            while (end < lines.Length && !code[end] && lines[end].Trim().Length > 0) end++;
            var paragraph = string.Join('\n', lines[i..end]);
            var spans = CodeSpans(paragraph);
            var at = 0;
            foreach (var (start, stop) in spans.OrderBy(sp => sp.Key))
            {
                result.Append(change(paragraph[at..start])).Append(paragraph[start..stop]);
                at = stop;
            }

            result.Append(change(paragraph[at..]));
            i = end;
            if (i < lines.Length) result.Append('\n');
        }

        return result.ToString();
    }

    /// <summary>
    /// Where the note's <c>%%comments%%</c> stand in <paramref name="content"/>, start and end as UTF-16 offsets, in
    /// order and apart: what the copy takes out as such, and what the note view hides (web/src/note/commentRanges.ts
    /// reads them the same way). A <c>%%</c> opens and closes one anywhere but in code.
    /// </summary>
    public static IReadOnlyList<(int Start, int End)> Comments(string content) => Body(content).Comments;

    /// <summary>The lines below the frontmatter without comments, and where the <c>%%comments%%</c> stood.</summary>
    private static (List<string> Lines, List<(int Start, int End)> Comments) Body(string content)
    {
        // "\r\n" and "\r" read as "\n"; at[k] is where the text's k-th character stands in content.
        var text = new StringBuilder(content.Length);
        var at = new int[content.Length + 1];
        for (var i = 0; i < content.Length; i++)
        {
            if (content[i] == '\r' && i + 1 < content.Length && content[i + 1] == '\n') continue;
            at[text.Length] = i;
            text.Append(content[i] == '\r' ? '\n' : content[i]);
        }

        at[text.Length] = content.Length;
        var all = Lines.Split(text.ToString());
        var skip = Outline.FrontmatterEnd(all);
        var start = 0;
        for (var i = 0; i < skip; i++) start += all[i].Length + 1;
        return WithoutComments([.. all.Skip(skip)], at[start..], content.Length);
    }

    private static bool[] CodeLines(IReadOnlyList<string> lines) => CodeLines(lines, out _);

    /// <param name="unclosed">The line of a fence never closed, or -1.</param>
    private static bool[] CodeLines(IReadOnlyList<string> lines, out int unclosed)
    {
        var (fenced, html, never) = FencesAndHtml(lines);
        unclosed = never;
        var indented = TagReader.IndentedCode(lines, 0, fenced);
        var code = new bool[lines.Count];
        for (var i = 0; i < code.Length; i++) code[i] = fenced[i] || (indented[i] && !html[i]);
        return code;
    }

    /// <summary>
    /// Fenced code as CommonMark reads it at the top level (opened at the margin, closed with at most three spaces in),
    /// and the lines of raw HTML blocks, where neither a fence nor indented code opens. A fence inside a list or a quote
    /// is text to the copy: where it ends depends on the container, so the copy reads what it holds. A fence never
    /// closed is text too.
    /// </summary>
    private static (bool[] Fenced, bool[] Html, int Unclosed) FencesAndHtml(IReadOnlyList<string> lines)
    {
        var fenced = new bool[lines.Count];
        var html = new bool[lines.Count];
        string? fence = null;
        var opened = -1;
        // What ends the HTML block: its closing text, or "" for a blank line.
        string? htmlEnd = null;
        var afterBlank = true;
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            if (fence is not null)
            {
                fenced[i] = true;
                if (FenceRegex().Match(line) is { Success: true } c && c.Groups[1].Value[0] == fence[0]
                    && c.Groups[1].Value.Length >= fence.Length && c.Groups[2].Value.Trim().Length == 0)
                {
                    fence = null;
                    afterBlank = true;
                }

                continue;
            }

            if (htmlEnd is not null)
            {
                if (htmlEnd.Length == 0 && line.Trim().Length == 0)
                {
                    htmlEnd = null;
                    afterBlank = true;
                    continue;
                }

                html[i] = true;
                if (htmlEnd.Length > 0 && line.Contains(htmlEnd, StringComparison.OrdinalIgnoreCase)) htmlEnd = null;
                continue;
            }

            // An opening fence stands at the margin: one indented a little may belong to a list item above.
            if (line.Length > 0 && line[0] is '`' or '~' && FenceRegex().Match(line) is { Success: true } f
                && !(f.Groups[1].Value[0] == '`' && f.Groups[2].Value.Contains('`')))
            {
                fence = f.Groups[1].Value;
                opened = i;
                fenced[i] = true;
                continue;
            }

            if (HtmlBlockEnd(line, afterBlank) is { } end)
            {
                html[i] = true;
                // A block that closes on its own line ends there.
                var rest = line.TrimStart()[1..];
                htmlEnd = end.Length > 0 && rest.Contains(end, StringComparison.OrdinalIgnoreCase) ? null : end;
                afterBlank = false;
                continue;
            }

            afterBlank = line.Trim().Length == 0;
        }

        if (fence is null) return (fenced, html, -1);
        Array.Fill(fenced, false, opened, lines.Count - opened);
        return (fenced, html, opened);
    }

    /// <summary>What ends the raw HTML block <paramref name="line"/> starts (CommonMark's seven kinds), or null if it
    /// starts none. The seventh, a lone tag, can't interrupt a paragraph.</summary>
    private static string? HtmlBlockEnd(string line, bool afterBlank)
    {
        if (!line.TrimStart().StartsWith('<') || line.Length - line.TrimStart().Length > 3) return null;
        if (HtmlRawBlockRegex().Match(line) is { Success: true } raw) return $"</{raw.Groups[1].Value}>";
        if (line.TrimStart().StartsWith("<!--", StringComparison.Ordinal)) return "-->";
        if (line.TrimStart().StartsWith("<?", StringComparison.Ordinal)) return "?>";
        if (line.TrimStart().StartsWith("<![CDATA[", StringComparison.Ordinal)) return "]]>";
        if (line.TrimStart() is { Length: > 2 } t && t[1] == '!' && char.IsAsciiLetter(t[2])) return ">";
        if (HtmlBlockTagRegex().IsMatch(line)) return "";
        return afterBlank && HtmlLoneTagRegex().IsMatch(line) ? "" : null;
    }

    /// <summary>
    /// The lines without <c>%%…%%</c> and <c>&lt;!-- … --&gt;</c> outside code, and without the lines they leave
    /// empty; and where the <c>%%</c> comments stood in the note, by <paramref name="at"/> (each character's place in
    /// it, line ends included, in the order of the lines) and the note's length <paramref name="length"/>. Repeated
    /// until nothing changes, as a removed comment can hide a fence that made code of what followed it. Code inside a
    /// <c>%%</c> comment goes with it, a fence never closed with the rest of the note.
    /// </summary>
    private static (List<string> Lines, List<(int Start, int End)> Comments) WithoutComments(List<string> lines, int[] at, int length)
    {
        var found = new List<(int Start, int End)>();
        for (var pass = 0; ; pass++)
        {
            var anywhere = pass >= CommentPasses;
            var unclosed = -1;
            var code = anywhere ? new bool[lines.Count] : CodeLines(lines, out unclosed);
            var reader = new CommentReader(found, last: pass == 2 * CommentPasses);
            var result = new List<string>(lines.Count);
            var places = new int[at.Length];
            var n = 0;
            var starts = new int[lines.Count + 1];
            for (var i = 0; i < lines.Count; i++) starts[i + 1] = starts[i] + lines[i].Length + 1;

            void Keep(string line, int[] from, int offset)
            {
                result.Add(line);
                Array.Copy(from, offset, places, n, line.Length + 1);
                n += line.Length + 1;
            }

            for (var i = 0; i < lines.Count;)
            {
                var open = reader.Closer is not null;
                // To Markdown a fence never closed is code to the end of the note, which an open %% comment takes.
                if (reader.Closer == "%%" && i == unclosed) break;
                if (!open && code[i])
                {
                    Keep(lines[i], at, starts[i]);
                    i++;
                    continue;
                }

                if (lines[i].Trim().Length == 0 || (reader.Closer == "%%" && code[i]))
                {
                    if (!open) Keep(lines[i], at, starts[i]);
                    i++;
                    continue;
                }

                // Code spans run over the lines of a paragraph, as the scanner reads them.
                var end = i + 1;
                while (end < lines.Count && !code[end] && lines[end].Trim().Length > 0 && !Breaks(lines[end - 1], lines[end])) end++;
                var block = lines.GetRange(i, end - i);
                reader.Strip(string.Join('\n', block), at, starts[i], anywhere);
                var text = reader.Text.ToString();
                var parts = text.Split('\n');
                var aligned = parts.Length == block.Count;
                var from = 0;
                for (var k = 0; k < parts.Length; k++)
                {
                    if (!Empty(parts[k]) || (aligned && parts[k] == block[k])) Keep(parts[k], reader.At, from);
                    from += parts[k].Length + 1;
                }

                i = end;
            }

            reader.Finish(length);
            if (pass == 2 * CommentPasses || result.SequenceEqual(lines)) return (result, Merged(found));
            lines = result;
            at = places[..n];
        }
    }

    /// <summary>The comments' places in order, those that overlap or touch as one.</summary>
    private static List<(int Start, int End)> Merged(List<(int Start, int End)> found)
    {
        found.Sort();
        var merged = new List<(int Start, int End)>(found.Count);
        foreach (var (start, end) in found)
        {
            if (merged.Count > 0 && start <= merged[^1].End) merged[^1] = (merged[^1].Start, Math.Max(end, merged[^1].End));
            else merged.Add((start, end));
        }

        return merged;
    }

    /// <summary>
    /// One pass's reading of comments, block by block, a comment open from one block into the next. Each block's text
    /// without them lands in <see cref="Text"/>, the place in the note of each of its characters (and of its end) in
    /// <see cref="At"/>, and where each <c>%%</c> comment stood in <paramref name="found"/>. In the last pass
    /// (<paramref name="last"/>) nothing closes a comment.
    /// </summary>
    private sealed class CommentReader(List<(int Start, int End)> found, bool last)
    {
        /// <summary>What closes the comment open here, <c>%%</c> or <c>--&gt;</c>; null outside one.</summary>
        public string? Closer { get; private set; }

        public StringBuilder Text { get; } = new();

        public int[] At { get; private set; } = [];

        // Where the open %% comment starts in the note.
        private int _opened;

        public void Strip(string s, int[] at, int offset, bool anywhere)
        {
            Text.Clear();
            if (Closer is null && !s.Contains("%%", StringComparison.Ordinal) && !s.Contains("<!--", StringComparison.Ordinal))
            {
                Text.Append(s);
                At = at[offset..(offset + s.Length + 1)];
                return;
            }

            var places = new List<int>(s.Length + 1);

            var spans = anywhere ? [] : CodeSpans(s);
            var p = 0;
            while (p < s.Length)
            {
                if (Closer is not null)
                {
                    if (last) break;
                    // A code span inside a %% comment goes with it, whatever it holds.
                    if (Closer == "%%" && spans.TryGetValue(p, out var skip))
                    {
                        p = skip;
                        continue;
                    }

                    if (string.CompareOrdinal(s, p, Closer, 0, Closer.Length) != 0)
                    {
                        p++;
                        continue;
                    }

                    p += Closer.Length;
                    if (Closer == "%%") found.Add((_opened, at[offset + p - 1] + 1));
                    Closer = null;
                    continue;
                }

                if (spans.TryGetValue(p, out var end))
                {
                    Text.Append(s, p, end - p);
                    for (var q = p; q < end; q++) places.Add(at[offset + q]);
                    p = end;
                }
                else if (string.CompareOrdinal(s, p, "<!--", 0, 4) == 0)
                {
                    Closer = "-->";
                    p += 4;
                }
                else if (string.CompareOrdinal(s, p, "%%", 0, 2) == 0)
                {
                    Closer = "%%";
                    _opened = at[offset + p];
                    p += 2;
                }
                else
                {
                    Text.Append(s[p]);
                    places.Add(at[offset + p++]);
                }
            }

            places.Add(at[offset + s.Length]);
            At = [.. places];
        }

        /// <summary>A %% comment still open at the end runs to the note's end, <paramref name="length"/>.</summary>
        public void Finish(int length)
        {
            if (Closer == "%%") found.Add((_opened, length));
        }
    }

    /// <summary>
    /// Code spans, start to end: a run of backticks up to the next run of the same length (CommonMark). A backslash
    /// before a run takes its first backtick out of it. Linear.
    /// </summary>
    private static Dictionary<int, int> CodeSpans(string s)
    {
        var spans = new Dictionary<int, int>();
        if (!s.Contains('`')) return spans;
        var runs = new List<(int Start, int Length, bool Escaped)>();
        for (var i = 0; i < s.Length;)
        {
            if (s[i] != '`')
            {
                i++;
                continue;
            }

            var j = i;
            while (j < s.Length && s[j] == '`') j++;
            var backslashes = 0;
            while (i - backslashes - 1 >= 0 && s[i - backslashes - 1] == '\\') backslashes++;
            runs.Add((i, j - i, backslashes % 2 == 1));
            i = j;
        }

        var byLength = new Dictionary<int, List<int>>();
        for (var k = 0; k < runs.Count; k++)
        {
            if (!byLength.TryGetValue(runs[k].Length, out var list)) byLength[runs[k].Length] = list = [];
            list.Add(k);
        }

        for (var k = 0; k < runs.Count;)
        {
            var (start, length, escaped) = runs[k];
            if (escaped)
            {
                start++;
                length--;
            }

            var closer = -1;
            if (length > 0 && byLength.TryGetValue(length, out var candidates))
            {
                var at = candidates.BinarySearch(k + 1);
                at = at >= 0 ? at : ~at;
                if (at < candidates.Count) closer = candidates[at];
            }

            if (closer < 0)
            {
                k++;
                continue;
            }

            // In a table row GFM splits the cells first, at every '|', so a span holding one is no code: the pair is
            // read as text, and neither backtick run opens another span.
            var end = runs[closer].Start + runs[closer].Length;
            if (s.IndexOf('|', start, end - start) < 0) spans[start] = end;
            k = closer + 1;
        }

        return spans;
    }

    /// <summary>The reference definitions outside code, by normalised label (the first one counts), and every line a
    /// definition takes, with whether it stays: only one to a web link that names nowhere the server does. Footnotes
    /// (<c>[^1]:</c>) are none.</summary>
    private static (Dictionary<string, string> References, Dictionary<int, bool> Lines) References(List<string> lines, bool[] code, Own? own)
    {
        var references = new Dictionary<string, string>(StringComparer.Ordinal);
        var taken = new Dictionary<int, bool>();
        for (var i = 0; i < lines.Count; i++)
        {
            if (code[i] || Definition(lines, code, i) is not { } d) continue;
            var web = Classify(d.Destination, own) == Kind.Web;
            var keep = web && d.Clean && !Mentions(string.Join('\n', lines.GetRange(i, d.Last - i + 1)), own) && !Carries(d.Destination, "", own);
            // A web link that names the server is its text: an empty destination makes it one to the note itself.
            references.TryAdd(Label(d.Label), web && !keep ? "" : d.Destination);
            for (var j = i; j <= d.Last; j++) taken[j] = keep;
            i = d.Last;
        }

        return (references, taken);
    }

    // How many lines below its first a definition may reach: label, destination and title over lines.
    private const int DefinitionLines = 32;

    private const int DefinitionChars = 8192;

    /// <param name="Last">The definition's last line.</param>
    /// <param name="Clean">Nothing but whitespace follows it on that line, as CommonMark wants.</param>
    private sealed record DefinitionAt(string Label, string Destination, int Last, bool Clean);

    /// <summary>
    /// The reference definition starting on line <paramref name="first"/>, behind any quote or list markers: its label
    /// and title may run over lines, its destination may stand on the next. Read wherever a line starts with one, not
    /// only where a paragraph does, and also when something follows it: either way it goes.
    /// </summary>
    private static DefinitionAt? Definition(List<string> lines, bool[] code, int first)
    {
        if (DefinitionStartRegex().Match(lines[first]) is not { Success: true } head) return null;
        // From the label on, the lines below without their markers, up to a blank line or code.
        var text = new StringBuilder(lines[first][head.Length..]);
        for (var j = first + 1; j < lines.Count && j <= first + DefinitionLines && text.Length < DefinitionChars && !code[j] && lines[j].Trim().Length > 0; j++)
        {
            text.Append('\n').Append(Continuation(lines[j]));
        }

        var t = text.ToString();
        if (t.Length < 2 || t[1] == '^') return null;
        var p = 1;
        for (; p < t.Length && t[p] != ']'; p++)
        {
            if (t[p] == '[' || p > MaxLabel) return null;
            if (t[p] == '\\') p++;
        }

        if (p + 1 >= t.Length || t[p + 1] != ':' || t[1..p].Trim().Length == 0) return null;
        var label = t[1..p];
        p = SkipBlanks(t, p + 2, newline: true);
        if (p >= t.Length || t[p] == '\n') return null;
        string destination;
        if (t[p] == '<')
        {
            var close = t.IndexOfAny(['>', '<', '\n'], p + 1);
            if (close < 0 || t[close] != '>') return null;
            destination = t[(p + 1)..close];
            p = close + 1;
        }
        else
        {
            var start = p;
            while (p < t.Length && !char.IsWhiteSpace(t[p])) p++;
            destination = t[start..p];
        }

        var end = p;
        var q = SkipBlanks(t, p, newline: true);
        if (q < t.Length && t[q] is '"' or '\'' or '(' && q > p)
        {
            var close = t.IndexOf(t[q] == '(' ? ')' : t[q], q + 1);
            if (close > 0) end = close + 1;
        }

        var lineEnd = t.IndexOf('\n', end) is >= 0 and var e ? e : t.Length;
        var clean = t[end..lineEnd].Trim().Length == 0;
        return new DefinitionAt(label, destination, first + t[..lineEnd].Count(c => c == '\n'), clean);
    }

    private static int SkipBlanks(string t, int p, bool newline)
    {
        while (p < t.Length && t[p] is ' ' or '\t') p++;
        if (newline && p < t.Length && t[p] == '\n')
        {
            p++;
            while (p < t.Length && t[p] is ' ' or '\t') p++;
        }

        return p;
    }

    /// <summary>A line without its container markers ('>' and indentation).</summary>
    private static string Continuation(string line) => line.TrimStart(' ', '\t', '>').Trim();

    // A label may run over lines, each behind its quote markers.
    private static string Label(string label) =>
        WhitespaceRegex().Replace(LabelBreakRegex().Replace(label, " ").Trim(), " ").ToUpperInvariant().ToLowerInvariant();

    private static string Unbracket(string destination) =>
        destination.Length >= 2 && destination[0] == '<' && destination[^1] == '>' ? destination[1..^1] : destination;

    private static string StripMd(string name) => name.EndsWith(".md", StringComparison.OrdinalIgnoreCase) ? name[..^3] : name;

    /// <summary>Whether <paramref name="line"/> starts a block of its own after <paramref name="previous"/>: a list
    /// item, a heading, a thematic break, a fence (even one that opens nothing, so no code span runs over it), another
    /// depth of quote.</summary>
    private static bool Breaks(string previous, string line) =>
        ListItemRegex().IsMatch(line) || HeadingLineRegex().IsMatch(line) || HeadingLineRegex().IsMatch(previous)
        || ThematicRegex().IsMatch(line) || ThematicRegex().IsMatch(previous) || FenceShaped(line) || FenceShaped(previous)
        || QuoteDepth(previous) != QuoteDepth(line);

    /// <summary>
    /// A line the copy reads as text that looks like a fence (from a raw HTML block, a list or quote, a fence never
    /// closed) with its first fence character escaped: unescaped, it would open or close code in the reader's view
    /// and turn what the copy filtered into code, or what it kept as code into links.
    /// </summary>
    private static string Unfenced(string line)
    {
        var prefix = ContainerRegex().Match(line).Length;
        var rest = line[prefix..];
        if (!FenceRegex().IsMatch(rest)) return line;
        var at = prefix + rest.Length - rest.TrimStart(' ').Length;
        return line[..at] + "\\" + line[at..];
    }

    private static bool FenceShaped(string line) => FenceRegex().IsMatch(ContainerRegex().Replace(line, "", 1).TrimStart());

    private static int QuoteDepth(string line)
    {
        var depth = 0;
        foreach (var c in line)
        {
            if (c == '>') depth++;
            else if (c is not (' ' or '\t')) break;
        }

        return depth;
    }

    /// <summary>Nothing but whitespace, quote, list and heading markers, a task box.</summary>
    private static bool Empty(string line) => line.Trim().Length == 0 || MarkersRegex().IsMatch(line);

    /// <summary>The server's own host, and how to find it in text.</summary>
    private sealed class Own
    {
        // Browsers read the ideographic full stops in a host name as dots.
        private const string Dot = "[.。．｡]";

        /// <param name="host">As IDNA writes it, for comparing hosts that a URL parser read.</param>
        /// <param name="names">How text may spell it: that, and its Unicode form, folded.</param>
        public Own(string host, IEnumerable<string> names)
        {
            Host = host;
            var spellings = names.Append(host).Distinct().ToList();
            Firsts = string.Concat(spellings.Select(n => n[0]));
            var pattern = "(?:" + string.Join('|', spellings.Select(n => Regex.Escape(n).Replace(@"\.", Dot, StringComparison.Ordinal))) + ")";
            var end = $@"{Dot}?(?![A-Za-z0-9-])(?!{Dot}[A-Za-z0-9-])";
            Url = new Regex(
                $@"\G(?:(?<scheme>(?:https?:)?//)(?:[^\s/?#@<>]+@)?)?(?<www>www{Dot})?{pattern}{end}(?<port>:[0-9]{{1,5}})?"
                + @"(?<path>(?:[/?#]|&#0*47;|&#x0*2f;|&sol;|%2f)[^\s<>]*)?",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            Mention = new Regex($@"(?<![A-Za-z0-9-]|{Dot}){pattern}{end}", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        }

        public string Host { get; }

        /// <summary>The first characters of its spellings, where a search for it may start.</summary>
        public string Firsts { get; }

        /// <summary>A URL to the host, anchored where the match starts.</summary>
        public Regex Url { get; }

        /// <summary>The host's name anywhere, as in another link's query or title.</summary>
        public Regex Mention { get; }

        public static Own? Of(string? origin) =>
            origin is not null && Uri.TryCreate(origin, UriKind.Absolute, out var uri)
                ? new Own(HostOf(uri), [WithoutWww(Dots(new Folded(uri.Host).Text).TrimEnd('.').ToLowerInvariant())])
                : null;
    }

    // The same host is the same server: scheme and port don't count, nor a trailing dot or "www.". Compared as IDNA
    // writes it, so "ｋｕｍｂｕ" is "kumbu" and "kümbu" is "xn--kmbu-0ra".
    private static string HostOf(Uri uri) => WithoutWww(Dots(uri.IdnHost).TrimEnd('.').ToLowerInvariant());

    private static string WithoutWww(string host) => host.StartsWith("www.", StringComparison.Ordinal) ? host[4..] : host;

    private static string Dots(string text) => text.Replace('。', '.').Replace('．', '.').Replace('｡', '.');

    /// <summary>A URL or text as a browser reads a host in it: character references and percent-encoding decoded
    /// (twice encoded too), folded as NFKC, without the characters it ignores.</summary>
    private static string Readable(string text)
    {
        for (var i = 0; i < 3 && (text.Contains('%') || text.Contains('&')); i++)
        {
            var decoded = Uri.UnescapeDataString(System.Net.WebUtility.HtmlDecode(text));
            if (decoded == text) break;
            text = decoded;
        }

        return Dots(new Folded(text).Text);
    }

    /// <summary>Whether the server's host, or a note's address at any, stands in <paramref name="text"/>.</summary>
    private static bool Mentions(string text, Own? own) =>
        text.Length > 0 && Readable(text) is var readable && (own?.Mention.IsMatch(readable) == true || AddressRegex().IsMatch(readable));

    /// <summary>Whether another site's link carries the server's host in its query or title, or a note's address anywhere: an
    /// archive's or a proxy's has it in its path, where a mere host name may be anything.</summary>
    private static bool Carries(string destination, string title, Own? own) =>
        Mentions(QueryOf(destination) + "\n" + title, own) || AddressRegex().IsMatch(Readable(destination));

    /// <summary>A note's address, <c>https://…/n/&lt;vault's id&gt;/&lt;path&gt;</c>, at whatever host: the server had another name when it was
    /// copied, or has several. A move of the note follows it there too (<see cref="Links.VaultLink"/>), so it always holds the path of now.</summary>
    private const string Address = $@"(?:https?:)?//[^\s/<>]+?{Slash}n{Slash}[0-9a-f]{{32}}(?![0-9a-z-]|_+[0-9a-z]|\.[0-9a-z])[^\s<>]*";

    private const string Slash = "(?:/|&#0*47;|&#x0*2f;|&sol;|%2f)";

    [GeneratedRegex(Address, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AddressRegex();

    /// <summary>The same, anchored where the match starts.</summary>
    [GeneratedRegex(@"\G" + Address, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AddressHereRegex();

    /// <summary>The path of a note's address.</summary>
    [GeneratedRegex(@"^/n/[0-9a-f]{32}(?:/|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AddressPathRegex();

    /// <summary>
    /// A text folded as NFKC character by character, without default-ignorable characters (soft hyphen, zero-width
    /// space and joiner, …), with the way back to the original's positions. Only the hosts of the server are sought in
    /// it; the copy keeps the original. ASCII text is its own folding.
    /// </summary>
    private sealed class Folded
    {
        private readonly int[]? _toOriginal;
        private readonly int[]? _toFolded;

        public Folded(string s)
        {
            Text = s;
            if (Ascii.IsValid(s)) return;
            var text = new StringBuilder(s.Length);
            var toOriginal = new List<int>(s.Length + 1);
            _toFolded = new int[s.Length + 1];
            for (var i = 0; i < s.Length;)
            {
                if (Rune.DecodeFromUtf16(s.AsSpan(i), out var rune, out var length) != System.Buffers.OperationStatus.Done) rune = new Rune(s[i] is var c && char.IsSurrogate(c) ? '�' : c);
                length = Math.Max(length, 1);
                for (var k = 0; k < length; k++) _toFolded[i + k] = text.Length;
                if (!Ignorable(rune.Value))
                {
                    var folded = rune.IsAscii ? rune.ToString() : rune.ToString().Normalize(NormalizationForm.FormKC);
                    foreach (var c in folded)
                    {
                        text.Append(c);
                        toOriginal.Add(i);
                    }
                }

                i += length;
            }

            _toFolded[s.Length] = text.Length;
            toOriginal.Add(s.Length);
            _toOriginal = [.. toOriginal];
            Text = text.ToString();
        }

        public string Text { get; }

        public int ToFolded(int original) => _toFolded?[original] ?? original;

        public int ToOriginal(int folded) => _toOriginal?[folded] ?? folded;

        // Unicode's Default_Ignorable_Code_Point, as browsers drop them from a host name.
        private static bool Ignorable(int c) =>
            c is 0xAD or 0x34F or 0x61C or 0x3164 or 0xFEFF or 0xFFA0 or (>= 0x115F and <= 0x1160) or (>= 0x17B4 and <= 0x17B5)
                or (>= 0x180B and <= 0x180F) or (>= 0x200B and <= 0x200F) or (>= 0x202A and <= 0x202E) or (>= 0x2060 and <= 0x206F)
                or (>= 0xFE00 and <= 0xFE0F) or (>= 0x1BCA0 and <= 0x1BCA3) or (>= 0x1D173 and <= 0x1D17A) or (>= 0xE0000 and <= 0xE0FFF);
    }

    /// <summary>A destination's query and fragment, where another site may carry a URL of the server.</summary>
    private static string QueryOf(string destination) => destination.IndexOfAny(['?', '#']) is >= 0 and var at ? destination[at..] : "";

    /// <summary>The end of a URL to the server itself, or of a note's address at any host, starting at <paramref name="p"/>, or 0. A bare host name in
    /// running text is none; one with a scheme, "www.", a port or a path is, wherever it starts. It is sought in the
    /// folded text, and only up to <paramref name="limit"/>, so a link's text is read once.</summary>
    private static int OwnUrl(Own? own, Folded folded, int p, int limit)
    {
        var s = folded.Text;
        var at = folded.ToFolded(p);
        var to = folded.ToFolded(limit);
        if (at >= to) return 0;
        // Its id ends it at the earliest: 32 characters.
        if (s[at] is 'h' or 'H' or '/' && AddressHereRegex().Match(s, at, to - at) is { Success: true } address)
        {
            return Math.Max(folded.ToOriginal(TrimEnd(s, at + 32, at + address.Length)), p + 1);
        }

        if (own is null || s[at] is not ('h' or 'H' or '/' or 'w' or 'W') && !own.Firsts.Contains(char.ToLowerInvariant(s[at]))) return 0;
        var m = own.Url.Match(s, at, to - at);
        if (!m.Success || m.Index != at) return 0;
        if (!m.Groups["scheme"].Success && !m.Groups["www"].Success && !m.Groups["port"].Success && !m.Groups["path"].Success) return 0;
        var hostEnd = m.Groups["port"].Success ? m.Groups["port"].Index : m.Groups["path"].Success ? m.Groups["path"].Index : at + m.Length;
        return Math.Max(folded.ToOriginal(TrimEnd(s, hostEnd, at + m.Length)), p + 1);
    }

    // Trailing punctuation is the sentence's, as for GFM's autolinks.
    private static int TrimEnd(string s, int floor, int end)
    {
        while (end > floor && "?!.,:;*_~)'\"".Contains(s[end - 1])) end--;
        return end;
    }

    private enum Kind { Vault, Web, Own, Other }

    private static Kind Classify(string destination, Own? own)
    {
        var protocolRelative = destination.StartsWith("//", StringComparison.Ordinal);
        var scheme = SchemeRegex().Match(destination);
        if (!protocolRelative && !scheme.Success) return Kind.Vault;
        var name = scheme.Groups[1].Value;
        if (!protocolRelative && name.Equals("mailto", StringComparison.OrdinalIgnoreCase)) return Kind.Web;
        if (!protocolRelative && !name.Equals("http", StringComparison.OrdinalIgnoreCase) && !name.Equals("https", StringComparison.OrdinalIgnoreCase)) return Kind.Other;
        // What doesn't parse can't be shown to be elsewhere.
        var url = Readable(protocolRelative ? "https:" + destination : destination);
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Host.Length == 0) return Kind.Other;
        return own is not null && HostOf(uri) == own.Host || AddressPathRegex().IsMatch(uri.AbsolutePath) ? Kind.Own : Kind.Web;
    }

    /// <summary>Text with ranges that stay as they are: code, kept web links and autolinks, numbered embeds.</summary>
    private sealed class Output
    {
        public StringBuilder Text { get; } = new();

        public List<(int Start, int End)> Kept { get; } = [];

        public void Append(string text, bool kept = false)
        {
            if (kept && text.Length > 0) Kept.Add((Text.Length, Text.Length + text.Length));
            Text.Append(text);
        }

        public void Append(char c) => Text.Append(c);

        /// <summary>Takes off spaces and tabs at the end, never kept text nor a line break.</summary>
        public void TrimEnd()
        {
            var floor = Kept.Count > 0 ? Kept[^1].End : 0;
            while (Text.Length > floor && Text[^1] is ' ' or '\t') Text.Length--;
        }
    }

    private sealed class Copier(Func<string, VaultPath?> attachment, Func<VaultPath, bool> mayCopy, Own? own, Dictionary<string, string> references, Func<string, int?>? noteLink)
    {
        /// <summary>Where a link to <paramref name="target"/> (and <paramref name="subpath"/>) goes within the copy, or
        /// null when its note isn't in it.</summary>
        public string? NoteHref(string target, string subpath)
        {
            if (noteLink is null || (target.Trim().Length == 0 && subpath.Length == 0) || noteLink(target.Trim().Length == 0 ? "" : target) is not { } id) return null;
            return NoteLinkPrefix + id + (subpath.Length > 0 ? "/" + Uri.EscapeDataString(subpath) : "");
        }

        /// <summary><see cref="NoteHref"/> for a Markdown link's destination, which is percent-encoded.</summary>
        public string? MarkdownNoteHref(string destination)
        {
            var hash = destination.IndexOf('#');
            return hash >= 0
                ? NoteHref(MarkdownLink.Decode(destination[..hash]), MarkdownLink.Decode(destination[(hash + 1)..]))
                : NoteHref(MarkdownLink.Decode(destination), "");
        }

        private readonly Dictionary<VaultPath, int> _numbers = [];

        public List<VaultPath> Files { get; } = [];

        public List<string> Plain { get; } = [];

        public Dictionary<string, string> References => references;

        public Own? Own => own;

        /// <summary>A paragraph, or with <paramref name="flat"/> a title or an alt, filtered; flat, every link and
        /// image is its text.</summary>
        public string Inline(string text, bool flat)
        {
            var scanner = new Scanner(this, text);
            var output = new Output();
            scanner.Scan(0, text.Length, flat, output);
            return SafetyNet(output, own);
        }

        public string Alt(Scanner scanner, int from, int to)
        {
            var output = new Output();
            scanner.Scan(from, to, true, output);
            return SafetyNet(output, own);
        }


        /// <summary>The end of a bare URL of another scheme than the web's (<c>obsidian://…</c>, <c>file:…</c>)
        /// starting at <paramref name="p"/>, or 0: it goes whole, as its text is its target. Sought only up to
        /// <paramref name="limit"/>.</summary>
        public static int OtherUrl(string s, int p, int limit)
        {
            if (!char.IsAsciiLetter(s[p]) || (p > 0 && (char.IsAsciiLetterOrDigit(s[p - 1]) || s[p - 1] is '+' or '.' or '-'))) return 0;
            if (OtherUrlRegex().Match(s, p, limit - p) is not { Success: true } m || m.Index != p) return 0;
            return TrimEnd(s, p + m.Groups[1].Length, p + m.Length);
        }

        /// <summary>The text a wikilink or wiki embed leaves, or null for one that names nothing.</summary>
        public (string Text, bool Kept)? WikiText(Match wiki, bool copy)
        {
            var inner = wiki.Groups[2].Value;
            var alias = "";
            var bar = inner.IndexOf('|');
            if (bar >= 0)
            {
                alias = inner[(bar + 1)..];
                inner = inner[..(bar > 0 && inner[bar - 1] == '\\' ? bar - 1 : bar)];
            }

            var hash = inner.IndexOf('#');
            var target = hash >= 0 ? inner[..hash] : inner;
            var subpath = hash >= 0 ? inner[(hash + 1)..] : "";
            if (target.Trim().Length == 0 && subpath.Length == 0) return null;
            var embed = wiki.Groups[1].Length > 0;
            // "![[shot.png|300]]" gives a size, not a text; the copy keeps it in the image's alt (ADR 0115).
            var size = "";
            if (embed && SizeRegex().IsMatch(alias)) (size, alias) = (alias, "");
            var shown = alias.Length > 0 ? Inline(alias, flat: true)
                : target.Length == 0 ? subpath.TrimStart('^')
                : StripMd(target.TrimEnd('/').Split('/')[^1]);
            if (copy && NoteHref(target, subpath) is { } href) return ($"{(embed ? "!" : "")}[{Escape(shown)}]({href})", true);
            return embed && target.Length > 0 ? Embed(target, "", shown, copy, size) : (shown, false);
        }

        /// <summary>An embed of <paramref name="target"/>: with <paramref name="copy"/>, the attachment by number if it
        /// may go with the copy; else plain text: <paramref name="alt"/>, <paramref name="plain"/> or its name.</summary>
        public (string Text, bool Kept) Embed(string target, string alt, string? plain, bool copy, string size = "")
        {
            var file = target.Length > 0 ? attachment(target) : null;
            if (copy && file is not null && mayCopy(file))
            {
                if (!_numbers.TryGetValue(file, out var n))
                {
                    _numbers[file] = n = Files.Count;
                    Files.Add(file);
                }

                // The size after an escaped bar, which a table row doesn't split at.
                return ($"![{Escape(alt.Length > 0 ? alt : file.Name)}{(size.Length > 0 ? $"\\|{size}" : "")}]({FilePrefix}{n})", true);
            }

            var name = file?.Name ?? target.TrimEnd('/').Split('/')[^1];
            var attached = file is not null || (Path.GetExtension(name) is { Length: > 1 } ext && !ext.Equals(".md", StringComparison.OrdinalIgnoreCase));
            if (attached && name.Length > 0 && !Plain.Contains(name)) Plain.Add(name);
            return (alt.Length > 0 ? alt : plain ?? (attached ? name : StripMd(name)), false);
        }

    }

    /// <summary>A link's text with its brackets escaped, and a backslash at its end doubled, which would escape the
    /// closing bracket (<c>[[B|budget\]]</c>).</summary>
    private static string Escape(string text)
    {
        var escaped = text.Replace("[", "\\[").Replace("]", "\\]");
        var trailing = escaped.Length - escaped.TrimEnd('\\').Length;
        return trailing % 2 == 1 ? escaped + "\\" : escaped;
    }

    /// <summary>One text's constructs, found once: code spans, autolinks and HTML tags, matching brackets, wikilinks.</summary>
    private sealed class Scanner
    {
        private readonly Copier _copier;
        private readonly string _s;
        private readonly Dictionary<int, int> _code;
        private readonly Dictionary<int, (int End, string? Url)> _angles = [];
        private readonly int[] _close;
        private readonly Dictionary<int, Match> _wikilinks;
        private readonly Dictionary<string, (int From, int Found)> _next = [];
        private int _budget;
        private readonly Folded _folded;

        public Scanner(Copier copier, string s)
        {
            _copier = copier;
            _s = s;
            _folded = new Folded(s);
            _budget = 2 * s.Length + 8192;
            _code = CodeSpans(s);
            _wikilinks = s.Contains("[[", StringComparison.Ordinal) ? WikiLink.LinkRegex().Matches(s).ToDictionary(m => m.Index) : [];
            _close = new int[s.Length];
            Array.Fill(_close, -1);
            // Code, autolinks and HTML tags bind more tightly than link brackets.
            var open = new Stack<int>();
            for (var i = 0; i < s.Length;)
            {
                if (_code.TryGetValue(i, out var end))
                {
                    i = end;
                    continue;
                }

                if (s[i] == '<' && Angle(i) is { } angle)
                {
                    _angles[i] = angle;
                    i = angle.End;
                    continue;
                }

                if (s[i] == '[') open.Push(i);
                else if (s[i] == ']' && open.Count > 0) _close[open.Pop()] = i;
                i++;
            }
        }

        public void Scan(int from, int to, bool flat, Output o)
        {
            var s = _s;
            // A link's text runs to its ']' (a limit); there its tail is written and skipped.
            var limits = new Stack<(int Close, int End, string Tail, bool Kept)>();
            var textStart = -1;
            var htmlEnd = -1;
            var aloneUntil = -1;
            var notAloneBefore = -1;
            var p = from;
            while (p < to)
            {
                if (limits.Count > 0 && p == limits.Peek().Close)
                {
                    var region = limits.Pop();
                    o.Append(region.Tail, region.Kept);
                    p = region.End;
                    continue;
                }

                var limit = limits.Count > 0 ? limits.Peek().Close : to;
                var plain = flat || limits.Count > 0;
                var c = s[p];
                if (_code.TryGetValue(p, out var codeEnd) && codeEnd <= limit)
                {
                    o.Append(s[p..codeEnd], kept: true);
                    p = codeEnd;
                }
                else if (_angles.TryGetValue(p, out var angle) && angle.End <= limit)
                {
                    if (angle.Url is null) htmlEnd = angle.End;
                    // An autolink's text is its URL: a web one stays whole, any other goes whole.
                    else if (Classify(angle.Url, _copier.Own) == Kind.Web && !angle.Url.Any(c => char.IsWhiteSpace(c) || c == '|')
                        && !Carries(angle.Url, "", _copier.Own))
                    {
                        if (plain) o.Append(angle.Url);
                        else o.Append(s[p..angle.End], kept: true);
                    }

                    p = angle.End;
                }
                else if (_wikilinks.TryGetValue(p, out var wiki) && p + wiki.Length <= limit && _copier.WikiText(wiki, copy: !plain) is { } shown)
                {
                    o.Append(shown.Text, shown.Kept);
                    p += wiki.Length;
                }
                else if ((c == '[' || (c == '!' && p + 1 < limit && s[p + 1] == '[')) && Link(p, limit) is { } link)
                {
                    var kind = Classify(link.Destination, _copier.Own);
                    // Another site's link that carries one of ours is its text too; a reference's definition was looked through once.
                    if (kind == Kind.Web && !link.Reference && Carries(link.Destination, link.Title, _copier.Own)) kind = Kind.Own;
                    // In a table row GFM would split a kept destination or title at its '|', and read what follows anew.
                    if (kind == Kind.Web && (link.Destination.Contains('|') || link.Title.Contains('|'))) kind = Kind.Other;
                    if (!plain && kind == Kind.Vault && _copier.MarkdownNoteHref(link.Destination) is { } href)
                    {
                        if (link.Embed)
                        {
                            o.Append($"![{Escape(_copier.Alt(this, link.Open + 1, link.Close))}]({href})", kept: true);
                            p = link.End;
                        }
                        else
                        {
                            o.Append("[", kept: true);
                            limits.Push((link.Close, link.End, $"]({href})", true));
                            p = textStart = link.Open + 1;
                        }
                    }
                    else if (plain || (!link.Embed && kind != Kind.Web))
                    {
                        limits.Push((link.Close, link.End, "", false));
                        p = textStart = link.Open + 1;
                    }
                    else if (!link.Embed)
                    {
                        o.Append("[", kept: true);
                        limits.Push((link.Close, link.End, s[link.Close..link.End], true));
                        p = textStart = link.Open + 1;
                    }
                    else
                    {
                        var alt = _copier.Alt(this, link.Open + 1, link.Close);
                        switch (kind)
                        {
                            case Kind.Web:
                                // A remote image becomes a link: the reader's browser fetches nothing from third parties.
                                o.Append("[", kept: true);
                                o.Append(alt.Length == 0 ? link.Destination : alt);
                                o.Append(s[link.Close..link.End], kept: true);
                                break;
                            case Kind.Vault:
                                var hash = link.Destination.IndexOf('#');
                                // "![the map|300](map.png)" gives a size as Obsidian reads it (ADR 0115).
                                var bar = alt.LastIndexOf('|');
                                var size = bar >= 0 && SizeRegex().IsMatch(alt[(bar + 1)..]) ? alt[(bar + 1)..] : "";
                                if (size.Length > 0) alt = alt[..bar].TrimEnd('\\');
                                var embed = _copier.Embed(MarkdownLink.Decode(hash >= 0 ? link.Destination[..hash] : link.Destination), alt, null, copy: true, size);
                                o.Append(embed.Text, embed.Kept);
                                break;
                            default:
                                o.Append(alt);
                                break;
                        }

                        p = link.End;
                    }
                }
                else if (c == '\\' && p + 1 < limit && s[p + 1] == '#')
                {
                    o.Append(s.Substring(p, 2));
                    p += 2;
                }
                else if (c == '#' && (p == from || p == textStart || p == htmlEnd || char.IsWhiteSpace(s[p - 1])) && TagEnd(s, p, limit) is var end && end > 0)
                {
                    bool alone;
                    if (end <= aloneUntil) alone = true;
                    else if (end <= notAloneBefore) alone = false;
                    else
                    {
                        var q = AloneFrom(s, end, limit);
                        alone = q < 0;
                        if (alone) aloneUntil = LineEnd(s, end, limit);
                        else notAloneBefore = q;
                    }

                    if (alone) o.TrimEnd();
                    else o.Append(s[(p + 1)..end]);
                    p = end;
                }
                else if (OwnUrl(_copier.Own, _folded, p, limit) is > 0 and var ownEnd) p = ownEnd;
                else if (Copier.OtherUrl(s, p, limit) is > 0 and var otherEnd) p = otherEnd;
                else
                {
                    o.Append(c);
                    p++;
                }
            }
        }

        private sealed record LinkAt(bool Embed, int Open, int Close, int End, string Destination, string Title = "", bool Reference = false);

        /// <summary>The inline or reference link or image starting at <paramref name="p"/>, within the limit.</summary>
        private LinkAt? Link(int p, int limit)
        {
            var s = _s;
            var embed = s[p] == '!';
            var open = embed ? p + 1 : p;
            var close = _close[open];
            if (close < 0 || close >= limit) return null;
            var after = close + 1;
            if (after < limit && s[after] == '(' && Tail(after, limit) is { } tail) return new LinkAt(embed, open, close, tail.End, tail.Destination, tail.Title);
            if (close - open - 1 > MaxLabel) return null;
            string label;
            int end;
            if (after < limit && s[after] == '[' && _close[after] is var second && second > after && second < limit && second - after - 1 <= MaxLabel)
            {
                label = second > after + 1 ? s[(after + 1)..second] : s[(open + 1)..close];
                end = second + 1;
            }
            else
            {
                label = s[(open + 1)..close];
                end = after;
            }

            return _copier.References.TryGetValue(Label(label), out var destination) ? new LinkAt(embed, open, close, end, destination, Reference: true) : null;
        }

        /// <summary>"(destination title)" from the '(' at <paramref name="paren"/>; line breaks may stand in it. All
        /// tails of one text together read at most a budget linear in its length; past it, none is a link, and the
        /// safety net takes out what is left.</summary>
        private (int End, string Destination, string Title)? Tail(int paren, int limit)
        {
            var s = _s;
            var i = SkipSpace(paren + 1, limit);
            string destination;
            if (i < limit && s[i] == '<')
            {
                var j = i + 1;
                while (j < limit && s[j] is not ('>' or '<' or '\n') && --_budget > 0) j++;
                if (j >= limit || s[j] != '>') return null;
                destination = s[(i + 1)..j];
                i = j + 1;
            }
            else
            {
                var start = i;
                for (var depth = 0; i < limit && !char.IsWhiteSpace(s[i]) && !char.IsControl(s[i]); i++)
                {
                    if (i - start > MaxDestination || --_budget <= 0) return null;
                    if (s[i] == '\\') i++;
                    else if (s[i] == '(') depth++;
                    else if (s[i] == ')' && depth-- == 0) break;
                }

                if (i > limit) return null;
                destination = s[start..i];
            }

            var afterDestination = i;
            i = SkipSpace(i, limit);
            var title = "";
            if (i > afterDestination && i < limit && s[i] is '"' or '\'' or '(')
            {
                var close = Next(s[i] == '(' ? ")" : s[i].ToString(), i + 1);
                if (close < 0 || close >= limit) return null;
                title = s[(i + 1)..close];
                i = SkipSpace(close + 1, limit);
            }

            return i < limit && s[i] == ')' ? (i + 1, Unbracket(destination), title) : null;
        }

        private int SkipSpace(int i, int limit)
        {
            while (i < limit && _s[i] is ' ' or '\t' or '\n' && --_budget > 0) i++;
            return i;
        }

        /// <summary>An autolink (its URL) or a raw HTML tag (no URL) at the '<' at <paramref name="i"/>.</summary>
        private (int End, string? Url)? Angle(int i)
        {
            if (AutolinkRegex().Match(_s, i) is { Success: true } autolink) return (i + autolink.Length, autolink.Groups[1].Value);
            if (EmailAutolinkRegex().Match(_s, i) is { Success: true } email) return (i + email.Length, "mailto:" + email.Groups[1].Value);
            return HtmlEnd(i) is > 0 and var end ? (end, null) : null;
        }

        /// <summary>The end of the HTML tag, declaration or processing instruction at <paramref name="i"/>, or 0.
        /// Attribute values may hold '>' in quotes, and the tag may run over lines.</summary>
        private int HtmlEnd(int i)
        {
            var s = _s;
            var j = i + 1;
            if (j >= s.Length) return 0;
            if (string.CompareOrdinal(s, j, "![CDATA[", 0, 8) == 0) return Next("]]>", j) is >= 0 and var c ? c + 3 : 0;
            if (s[j] == '?') return Next("?>", j) is >= 0 and var q ? q + 2 : 0;
            if (s[j] == '!' && j + 1 < s.Length && char.IsAsciiLetter(s[j + 1])) return Next(">", j) is >= 0 and var d ? d + 1 : 0;
            var closing = s[j] == '/';
            if (closing) j++;
            if (j >= s.Length || !char.IsAsciiLetter(s[j])) return 0;
            while (j < s.Length && (char.IsAsciiLetterOrDigit(s[j]) || s[j] == '-')) j++;
            if (closing)
            {
                while (j < s.Length && char.IsWhiteSpace(s[j])) j++;
                return j < s.Length && s[j] == '>' ? j + 1 : 0;
            }

            while (true)
            {
                var space = j;
                while (j < s.Length && char.IsWhiteSpace(s[j])) j++;
                if (j >= s.Length) return 0;
                if (s[j] == '>') return j + 1;
                if (s[j] == '/' && j + 1 < s.Length && s[j + 1] == '>') return j + 2;
                if (j == space || !(char.IsAsciiLetter(s[j]) || s[j] is '_' or ':')) return 0;
                while (j < s.Length && (char.IsAsciiLetterOrDigit(s[j]) || s[j] is '_' or ':' or '.' or '-')) j++;
                var name = j;
                while (j < s.Length && char.IsWhiteSpace(s[j])) j++;
                if (j >= s.Length || s[j] != '=')
                {
                    j = name;
                    continue;
                }

                j++;
                while (j < s.Length && char.IsWhiteSpace(s[j])) j++;
                if (j >= s.Length) return 0;
                if (s[j] is '"' or '\'')
                {
                    var quote = Next(s[j].ToString(), j + 1);
                    if (quote < 0) return 0;
                    j = quote + 1;
                    continue;
                }

                var value = j;
                while (j < s.Length && !char.IsWhiteSpace(s[j]) && s[j] is not ('"' or '\'' or '=' or '<' or '>' or '`')) j++;
                if (j == value) return 0;
            }
        }

        /// <summary>The first <paramref name="what"/> at or after <paramref name="from"/>, or -1. Remembers the last
        /// answer, so the many searches of one scan, from ever later places, stay linear together.</summary>
        private int Next(string what, int from)
        {
            if (_next.TryGetValue(what, out var last) && last.From <= from && (last.Found < 0 || last.Found >= from)) return last.Found;
            var found = _s.IndexOf(what, from, StringComparison.Ordinal);
            _next[what] = (from, found);
            return found;
        }
    }

    /// <summary>The end of the tag whose '#' is at <paramref name="p"/>, or 0 if none starts there.</summary>
    private static int TagEnd(string text, int p, int limit)
    {
        var stop = p + 1;
        while (stop < limit && TagReader.IsTagChar(text[stop])) stop++;
        return TagReader.IsTag(text[(p + 1)..stop].TrimEnd('/')) ? stop : 0;
    }

    /// <summary>-1 if nothing but whitespace and other tags follows <paramref name="from"/> to the end of its line,
    /// else where something else stands.</summary>
    private static int AloneFrom(string text, int from, int limit)
    {
        var p = from;
        while (true)
        {
            while (p < limit && text[p] is ' ' or '\t') p++;
            if (p == limit || text[p] == '\n') return -1;
            var end = text[p] == '#' ? TagEnd(text, p, limit) : 0;
            if (end == 0) return p;
            p = end;
        }
    }

    private static int LineEnd(string text, int from, int limit)
    {
        var end = text.IndexOf('\n', from, limit - from);
        return end < 0 ? limit : end;
    }

    /// <summary>
    /// The last line of defence, outside what stays as it is: what is left of an inline link loses its destination,
    /// what is left of a tag or a comment goes, and what is shaped like a reference definition goes, its label over lines
    /// too, with the next line when its destination would stand there. A URL of the server that the removals joined
    /// together (<c>https://kumbu&lt;b&gt;&lt;/b&gt;.example.org/…</c>) goes too.
    /// </summary>
    private static string SafetyNet(Output output, Own? own)
    {
        var s = output.Text.ToString();
        var folded = new Folded(s);
        var result = new StringBuilder(s.Length);
        var at = 0;
        foreach (var (start, end) in output.Kept)
        {
            Clean(s, at, start, result, own, folded);
            result.Append(s, start, end - start);
            at = end;
        }

        Clean(s, at, s.Length, result, own, folded);
        var text = result.ToString();
        if (!text.Contains("]:", StringComparison.Ordinal)) return text;
        var cleaned = new StringBuilder(text.Length);
        var from = 0;
        foreach (Match m in DefinitionShapeRegex().Matches(text))
        {
            if (m.Index < from) continue;
            cleaned.Append(text, from, m.Index - from);
            var lineEnd = text.IndexOf('\n', m.Index + m.Length) is >= 0 and var e ? e : text.Length;
            // Nothing after the ':' on its line: the destination stands on the next, and goes with it.
            if (text.AsSpan(m.Index + m.Length, lineEnd - m.Index - m.Length).Trim().Length == 0 && lineEnd < text.Length)
            {
                lineEnd = text.IndexOf('\n', lineEnd + 1) is >= 0 and var n ? n : text.Length;
            }

            // The lines stay, empty, so the caller drops them as lines a removal emptied.
            cleaned.Append('\n', text.AsSpan(m.Index, lineEnd - m.Index).Count('\n'));
            from = lineEnd;
        }

        cleaned.Append(text, from, text.Length - from);
        return cleaned.ToString();
    }

    private static void Clean(string s, int from, int to, StringBuilder result, Own? own, Folded folded)
    {
        (int From, int Found) pairs = (-1, -1), opens = (-1, -1), breaks = (-1, -1), comments = (-1, -1), htmlComments = (-1, -1);
        for (var i = from; i < to; i++)
        {
            var c = s[i];
            if (OwnUrl(own, folded, i, to) is > 0 and var ownEnd)
            {
                i = ownEnd - 1;
                continue;
            }

            // A comment the comment pass read as code, as it drew the paragraphs a little wider: up to its close.
            if (c == '%' && i + 1 < to && s[i + 1] == '%')
            {
                i = Find(s, "%%", i + 2, to, ref comments) is >= 0 and var close ? close + 1 : to - 1;
                continue;
            }

            if (c == '<' && string.CompareOrdinal(s, i, "<!--", 0, 4) == 0 && i + 4 <= to)
            {
                i = Find(s, "-->", i + 4, to, ref htmlComments) is >= 0 and var close ? close + 2 : to - 1;
                continue;
            }

            // A wikilink the scanner didn't read, "[[Private/Plan]" or "[[a|[b]]]": its alias or last segment.
            if (c == '[' && i + 1 < to && s[i + 1] == '[')
            {
                if (i > from && s[i - 1] == '!' && result.Length > 0 && result[^1] == '!') result.Length--;
                var lineEnd = Find(s, "\n", i, to, ref breaks) is >= 0 and var b ? b : to;
                var pair = Find(s, "]]", i + 2, to, ref pairs);
                var open = Find(s, "[[", i + 2, to, ref opens);
                if (pair >= 0 && pair < lineEnd && (open < 0 || open > pair))
                {
                    result.Append(WikiRest(s[(i + 2)..pair], alias: true));
                    i = pair + 1;
                }
                else
                {
                    var stop = s.IndexOfAny(['|', ']', '[', '\n'], i + 2, to - i - 2) is >= 0 and var k ? k : to;
                    result.Append(WikiRest(s[(i + 2)..stop], alias: false));
                    i = stop - 1;
                }

                continue;
            }

            if (c == ']' && i + 1 < to && s[i + 1] == '(')
            {
                var j = i + 2;
                for (var depth = 0; j < to && s[j] != '\n'; j++)
                {
                    if (s[j] == '(') depth++;
                    else if (s[j] == ')' && depth-- == 0) break;
                }

                i = j < to && s[j] == ')' ? j : j - 1;
                continue;
            }

            // What is left of a tag the scanner couldn't close, or one cut by a block's end: with an attribute, it goes
            // to its '>' or the end of its line; else its '<' is only text.
            if (c == '<' && i + 1 < to && (char.IsAsciiLetter(s[i + 1]) || s[i + 1] is '/' or '!' or '?'))
            {
                if (TagWithAttributeRegex().Match(s, i) is { Success: true })
                {
                    var j = i + 1;
                    while (j < to && s[j] is not ('>' or '\n')) j++;
                    i = j < to && s[j] == '>' ? j : j - 1;
                }
                else result.Append("\\<");

                continue;
            }

            result.Append(c);
        }
    }

    /// <summary>The first <paramref name="what"/> in [<paramref name="start"/>, <paramref name="to"/>), or -1,
    /// remembering the last answer so searches from ever later places stay linear together.</summary>
    private static int Find(string s, string what, int start, int to, ref (int From, int Found) last)
    {
        if (last.From >= 0 && last.From <= start && (last.Found < 0 || last.Found >= start)) return last.Found;
        var found = start < to ? s.IndexOf(what, start, to - start, StringComparison.Ordinal) : -1;
        last = (start, found);
        return found;
    }

    /// <summary>What a wikilink's inside leaves: its alias if it has one, else its target's last segment.</summary>
    private static string WikiRest(string inside, bool alias)
    {
        var bar = alias ? inside.IndexOf('|') : -1;
        string text;
        if (bar >= 0) text = inside[(bar + 1)..];
        else
        {
            var hash = inside.IndexOf('#');
            text = StripMd((hash >= 0 ? inside[..hash] : inside).TrimEnd('/', '\\').Split('/')[^1]);
        }

        return text.Replace("[", "", StringComparison.Ordinal).Replace("]", "", StringComparison.Ordinal);
    }

    [GeneratedRegex(@"^ {0,3}#[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$", RegexOptions.NonBacktracking)]
    private static partial Regex TitleRegex();

    // Quote and list markers before a block, at any depth.
    [GeneratedRegex(@"^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|[0-9]{1,9}[.)])[ \t]+))*")]
    private static partial Regex ContainerRegex();

    [GeneratedRegex(@"^ {0,3}(`{3,}|~{3,})(.*)$")]
    private static partial Regex FenceRegex();

    [GeneratedRegex(@"^ {0,3}<(script|pre|style|textarea)(?=[\s>]|$)", RegexOptions.IgnoreCase)]
    private static partial Regex HtmlRawBlockRegex();

    [GeneratedRegex(@"^ {0,3}</?(address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s/>]|$)", RegexOptions.IgnoreCase)]
    private static partial Regex HtmlBlockTagRegex();

    [GeneratedRegex(@"^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s""'=<>`]+|'[^']*'|""[^""]*""))?)*\s*/?>|</[A-Za-z][A-Za-z0-9-]*\s*>)\s*$")]
    private static partial Regex HtmlLoneTagRegex();

    // A definition's start, inside quotes and list items too, at any depth: what comes before its '['.
    [GeneratedRegex(@"^(?:[ \t]*(?:>|[-*+](?=[ \t])|[0-9]{1,9}[.)](?=[ \t])))*[ \t]*(?=\[)")]
    private static partial Regex DefinitionStartRegex();

    // Shaped like a definition, its label over lines too.
    [GeneratedRegex(@"^(?:[ \t>]|[-*+]|[0-9]{1,9}[.)])*\[(?!\^)[^\[\]]{0,999}\]:", RegexOptions.Multiline)]
    private static partial Regex DefinitionShapeRegex();

    [GeneratedRegex(@"\n[ \t>]*")]
    private static partial Regex LabelBreakRegex();

    [GeneratedRegex(@"\G<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\n]*)>")]
    private static partial Regex AutolinkRegex();

    // CommonMark's email autolink.
    [GeneratedRegex(@"\G<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>")]
    private static partial Regex EmailAutolinkRegex();

    [GeneratedRegex(@"\G((?!https?:)[A-Za-z][A-Za-z0-9+.-]{0,31}://|file:)[^\s<>]*", RegexOptions.IgnoreCase)]
    private static partial Regex OtherUrlRegex();

    // What is left of a tag with an attribute: "<a href=", up to the end of its line.
    [GeneratedRegex(@"\G</?[A-Za-z][A-Za-z0-9-]*[ \t]+[^\s=<>""']+[ \t]*=")]
    private static partial Regex TagWithAttributeRegex();

    [GeneratedRegex(@"^([A-Za-z][A-Za-z0-9+.-]*):")]
    private static partial Regex SchemeRegex();

    [GeneratedRegex(@"^[0-9]+(x[0-9]+)?$")]
    private static partial Regex SizeRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();

    [GeneratedRegex(@"^[ \t>]*(?:[-*+]|[0-9]{1,9}[.)])(?:[ \t]|$)")]
    private static partial Regex ListItemRegex();

    [GeneratedRegex(@"^[ \t>]*#{1,6}(?:[ \t]|$)")]
    private static partial Regex HeadingLineRegex();

    [GeneratedRegex(@"^[ \t>]*([-*_])(?:[ \t]*\1){2,}[ \t]*$")]
    private static partial Regex ThematicRegex();

    [GeneratedRegex(@"^(?:[ \t>]|(?:[-*+]|[0-9]{1,9}[.)]|#{1,6})(?=[ \t]|$)|\[[ xX]\](?=[ \t]|$))*$")]
    private static partial Regex MarkersRegex();

}
