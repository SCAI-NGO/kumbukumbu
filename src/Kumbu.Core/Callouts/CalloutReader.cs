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
