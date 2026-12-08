// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Sections;

namespace Kumbu.Core.Callouts;

/// <summary>A callout's first line: its 0-based line, its type in lower case, its fold mark ("", "+" or "-") and its title.</summary>
public sealed record Callout(int Line, string Type, string Fold, string Title)
{
    /// <summary>A question is open until it is folded with '-' (the answer-questions skill's convention).</summary>
    public bool Answered => Fold == "-";
}

/// <summary>
/// The callouts of a note as Obsidian renders them (callouts design §2): a quote line of any depth that starts with
/// [!type], outside the frontmatter, fenced code and %% comments; and the near-callouts, lines that start with
/// [!type] but lack the '>' and so render as plain text.
/// </summary>
public static partial class CalloutReader
{
    public static (IReadOnlyList<Callout> Callouts, IReadOnlyList<Callout> Near) Read(IReadOnlyList<string> lines)
    {
        var callouts = new List<Callout>();
        var near = new List<Callout>();
        var code = Outline.CodeLines(lines);
        var comment = false;
        for (var i = Outline.FrontmatterEnd(lines); i < lines.Count; i++)
        {
            if (code[i]) continue;
            var line = lines[i];
            // Up to three spaces before '>' as in CommonMark; four make indented code, which holds no callout either.
            if (!comment && CalloutRegex().Match(line) is { Success: true } c) callouts.Add(Of(i, c));
            else if (!comment && NearRegex().Match(line) is { Success: true } n) near.Add(Of(i, n));
            if (CountComments(line) % 2 == 1) comment = !comment;
        }

        return (callouts, near);
    }

    /// <summary>
    /// The body of <paramref name="callout"/>, one of <paramref name="lines"/>: the quote's lines after its first, as deep
    /// as it or deeper, up to the first line that isn't or that starts another callout; each without the callout's own
    /// '>' marks and trimmed.
    /// </summary>
    public static IReadOnlyList<string> Body(IReadOnlyList<string> lines, Callout callout)
    {
        var depth = Depth(lines[callout.Line]).Depth;
        var body = new List<string>();
        for (var i = callout.Line + 1; i < lines.Count; i++)
        {
            var (deep, rest) = Depth(lines[i], depth);
            if (deep < depth || CalloutRegex().IsMatch(lines[i])) break;
            body.Add(rest.Trim());
        }

        return body;
    }

    /// <summary>How many '>' marks open <paramref name="line"/> (up to <paramref name="most"/>), and the line after them.</summary>
    private static (int Depth, string After) Depth(string line, int most = int.MaxValue)
    {
        var depth = 0;
        var at = 0;
        // Up to three spaces before the first mark, as CalloutRegex allows; any blank between marks.
        for (var p = 0; p < 4 && p < line.Length && line[p] == ' '; p++) at = p + 1;
        if (at == 4) return (0, line);
        while (depth < most)
        {
            var next = at;
            while (next < line.Length && line[next] is ' ' or '\t' && depth > 0) next++;
            if (next >= line.Length || line[next] != '>') break;
            at = next + 1;
            depth++;
        }

        return (depth, line[at..]);
    }

    private static Callout Of(int line, Match m) => new(line, m.Groups[1].Value.ToLowerInvariant(), m.Groups[2].Value, m.Groups[3].Value.Trim());

    private static int CountComments(string line)
    {
        var count = 0;
        for (var p = line.IndexOf("%%", StringComparison.Ordinal); p >= 0; p = line.IndexOf("%%", p + 2, StringComparison.Ordinal)) count++;
        return count;
    }

    [GeneratedRegex(@"^ {0,3}>(?:[ \t]*>)*[ \t]*\[!([A-Za-z0-9_-]+)\]([+-]?)(?:[ \t]+(.*))?$")]
    private static partial Regex CalloutRegex();

    [GeneratedRegex(@"^ {0,3}\[!([A-Za-z0-9_-]+)\]([+-]?)(?:[ \t]+(.*))?$")]
    private static partial Regex NearRegex();
}
