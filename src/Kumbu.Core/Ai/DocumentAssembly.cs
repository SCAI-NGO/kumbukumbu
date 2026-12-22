// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Ai;

/// <summary>A note of a draft: its name without <c>.md</c>, and its text.</summary>
public sealed record DraftNote(string Name, string Text);

/// <summary>
/// Notes from what a model wrote of a PDF's pages (understanding documents spec §3): the answers cleaned and joined to one
/// text, and that text as one note or as a folder with a note per chapter. Pure text work: an answer names neither a note nor
/// a figure's file, and a figure that isn't there leaves no trace. A picture from the web stays as written; the web app loads none.
/// </summary>
public static partial class DocumentAssembly
{
    /// <summary>What fits a note, in bytes, with some room: a longer chapter becomes several notes.</summary>
    public const int MaxNote = 700_000;

    /// <summary>The longest link to a picture, about: a name of <see cref="MaxName"/> characters twice, nine bytes each once encoded.</summary>
    private const int FigureLink = 2_000;

    private const int MaxName = 80;

    /// <summary>An answer without a code fence around the whole of it and without the open headings repeated at its start.</summary>
    public static string Clean(string answer, IReadOnlyList<string> openHeadings)
    {
        var lines = Lines.Split(answer.Trim()).ToList();
        if (lines.Count > 2 && WrapRegex().Match(lines[0]) is { Success: true } wrap && lines[^1].Trim() == wrap.Groups[1].Value
            && (wrap.Groups[2].Length > 0 || lines.Skip(1).Any(l => Outline.HeadingRegex().IsMatch(l))))
        {
            lines = lines[1..^1];
        }

        var at = 0;
        foreach (var open in openHeadings)
        {
            var next = at;
            while (next < lines.Count && string.IsNullOrWhiteSpace(lines[next])) next++;
            if (next < lines.Count && lines[next].Trim() == open) at = next + 1;
        }

        return string.Join('\n', lines.Skip(at)).Trim();
    }

    /// <summary>The parts as one text (<see cref="DocumentText"/>).</summary>
    public static string Join(IEnumerable<string> parts)
    {
        var text = new DocumentText();
        foreach (var part in parts) text.Add(part);
        return text.ToString();
    }

    /// <summary>The whole text as one note; null if it is too long for one.</summary>
    /// <param name="source">The first line: where it comes from.</param>
    /// <param name="figure">What stands for a figure's line, or null to leave it out.</param>
    public static string? Note(string text, string source, Func<string, string?> figure) =>
        Size(Lines.Split(text)) > MaxNote ? null : $"{source}\n\n{Figures(text, figure)}\n";

    /// <summary>
    /// The text as a note per chapter, a chapter being a heading of the highest level used at least twice, and before them the
    /// overview <paramref name="title"/>: what comes before the first chapter, and a link to each. What is too long for a note is
    /// several. Null for a text without two chapters that fits one note.
    /// </summary>
    /// <param name="link">A link's target for a note's name.</param>
    /// <param name="maxNote">For tests: another <see cref="MaxNote"/>.</param>
    public static IReadOnlyList<DraftNote>? Folder(string text, string title, string source, Func<string, string> link, Func<string, string?> figure, int maxNote = MaxNote)
    {
        var lines = Lines.Split(text);
        var chapters = ChaptersOf(lines);
        if (chapters.Count == 0 && Size(lines) <= maxNote) return null;

        var code = Outline.CodeLines(lines);
        // What each note holds: its name in the overview, its lines, and how many levels its headings move up, as a chapter's
        // own heading becomes the note's first level.
        var sections = new List<(string Shown, int From, int To, int Up)>();
        var start = chapters.Count == 0 ? lines.Count : chapters[0].Line;
        var front = string.Join('\n', lines.Take(start)).Trim();
        if (Size(lines.Take(start)) > maxNote)
        {
            sections.Add((title, 0, start, 0));
            front = "";
        }

        for (var i = 0; i < chapters.Count; i++)
        {
            sections.Add((Plain(chapters[i].Text), chapters[i].Line, i + 1 < chapters.Count ? chapters[i + 1].Line : lines.Count, chapters[i].Level - 1));
        }

        var pieces = sections.SelectMany(s => Pieces(lines, code, s.From, s.To, maxNote).Select((p, n) => (Shown: n == 0 ? s.Shown : $"{s.Shown} ({n + 1})", p.From, p.To, s.Up))).ToList();
        var digits = pieces.Count > 99 ? "000" : "00";
        var notes = new List<DraftNote>();
        var list = new StringBuilder();
        foreach (var (shown, from, to, up) in pieces)
        {
            var body = Enumerable.Range(from, to - from).Select(n => !code[n] && Outline.HeadingRegex().IsMatch(lines[n]) ? lines[n].TrimStart()[up..] : lines[n]);
            var name = $"{(notes.Count + 1).ToString(digits, CultureInfo.InvariantCulture)} {FileName(NumberRegex().Replace(shown, ""))}".TrimEnd();
            notes.Add(new DraftNote(name, $"{source}\n\n{Figures(string.Join('\n', body).Trim(), figure)}\n"));
            list.Append($"\n- [{shown.Replace("[", "\\[").Replace("]", "\\]")}]({link(name)})");
        }

        front = Figures(front, figure);
        return [new DraftNote(FileName(title), $"{source}\n{(front.Length > 0 ? $"\n{front}\n" : "")}{list}\n"), .. notes];
    }

    /// <summary>What lines take in a note, in bytes: a figure's with the link to its picture, which has the folder's and the note's name in it.</summary>
    private static int Size(IEnumerable<string> lines) => lines.Sum(l => FigureRegex().IsMatch(l) ? FigureLink : Encoding.UTF8.GetByteCount(l) + 1);

    /// <summary>The lines from <paramref name="from"/> to <paramref name="to"/> in pieces that fit a note, each as long as it can be: cut before
    /// a heading if one stands in its second half, else at a blank line, else anywhere.</summary>
    private static IEnumerable<(int From, int To)> Pieces(IReadOnlyList<string> lines, bool[] code, int from, int to, int max)
    {
        while (from < to)
        {
            var (size, end) = (0, from);
            var (heading, blank) = (-1, -1);
            for (; end < to; end++)
            {
                size += Size([lines[end]]);
                if (size > max && end > from) break;
                if (end == from || code[end]) continue;
                if (size > max / 2 && Outline.HeadingRegex().IsMatch(lines[end])) heading = end;
                if (string.IsNullOrWhiteSpace(lines[end])) blank = end;
            }

            var cut = end == to ? to : heading > 0 ? heading : blank > 0 ? blank : end;
            yield return (from, cut);
            from = cut;
        }
    }

    /// <summary>The figures the text names, in order, each once.</summary>
    public static IReadOnlyList<string> FiguresIn(string text) =>
        [.. Lines.Split(text).Select(l => FigureRegex().Match(l)).Where(m => m.Success).Select(m => m.Groups[1].Value).Distinct()];

    private static string Figures(string text, Func<string, string?> figure) =>
        string.Join('\n', Lines.Split(text)
            .Select(l => FigureRegex().Match(l) is { Success: true } m ? (figure(m.Groups[1].Value) is { } line ? line + "\n" : null) : l)
            .Where(l => l is not null));

    private static List<Heading> ChaptersOf(IReadOnlyList<string> lines)
    {
        var headings = Outline.Parse(lines);
        var top = headings.GroupBy(h => h.Level).Where(g => g.Count() > 1).Select(g => g.Key).DefaultIfEmpty(0).Min();
        // A higher heading after the first chapter begins one as well, or its text would end up in the chapter before.
        var first = headings.FirstOrDefault(h => h.Level == top)?.Line ?? 0;
        return top == 0 ? [] : [.. headings.Where(h => h.Level == top || (h.Level < top && h.Line > first))];
    }

    private static string Plain(string heading) => EmphasisRegex().Replace(heading, "").Trim();

    /// <summary>A name for a file made of a text, at most 80 characters long.</summary>
    public static string FileName(string text)
    {
        var name = ArticleNote.FileName(text);
        if (name.Length <= MaxName) return name;
        var cut = char.IsHighSurrogate(name[MaxName - 1]) ? MaxName - 1 : MaxName;
        var space = name.LastIndexOf(' ', cut - 1);
        return name[..(space > MaxName / 2 ? space : cut)].TrimEnd(' ', '.', ',');
    }

    [GeneratedRegex("^(`{3,}|~{3,})(markdown|md)?$", RegexOptions.IgnoreCase | RegexOptions.NonBacktracking)]
    private static partial Regex WrapRegex();

    [GeneratedRegex(@"^\s*FIGURE\s+(p\d{1,5}-\d{1,3})\b.*$", RegexOptions.NonBacktracking)]
    private static partial Regex FigureRegex();

    [GeneratedRegex(@"[*_`$]|\\(?=[^\p{L}\p{N}\s])", RegexOptions.None, 1000)]
    private static partial Regex EmphasisRegex();

    // The document's own numbering, as the note's name has one already.
    [GeneratedRegex(@"^(\d{1,3}(\.\d{1,3})*[.):]?)\s+", RegexOptions.NonBacktracking)]
    private static partial Regex NumberRegex();
}
