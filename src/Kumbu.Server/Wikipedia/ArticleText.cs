// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Server.Wikipedia;

/// <summary>
/// The text side of adding articles, without a request or a write: a note's name from a title, and the meanings a
/// disambiguation page lists.
/// </summary>
public static partial class ArticleText
{
    /// <summary>A note's name for <paramref name="title"/>: what Windows, Obsidian or a path can't hold replaced or left
    /// out, at most 250 bytes. <see cref="NoteNames.Problem"/> still decides.</summary>
    public static string FileName(string title)
    {
        var name = new StringBuilder(title.Length);
        foreach (var rune in title.EnumerateRunes())
        {
            if (Rune.IsControl(rune) || Rune.GetUnicodeCategory(rune) is UnicodeCategory.Format or UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator) continue;
            name.Append(rune.Value switch
            {
                ':' => " -",
                '/' or '\\' or '|' or '<' or '>' => "-",
                '"' => "'",
                '?' or '*' => "",
                _ => rune.ToString(),
            });
        }

        var result = Spaces().Replace(name.ToString(), " ").Trim().TrimStart('.').TrimEnd('.', ' ');
        while (Encoding.UTF8.GetByteCount(result) > 250) result = result[..^(char.IsLowSurrogate(result[^1]) ? 2 : 1)];
        return result.TrimEnd('.', ' ');
    }

    /// <summary>The title without Wikipedia's qualifier: "Schiller" for "Schiller (Band)". The note is named so first; the
    /// qualified title is the name when that one is taken (mount vaults design §7.6).</summary>
    public static string Plain(string title) => Qualifier().Replace(title, "") is { Length: > 0 } plain ? plain : title;

    /// <summary>The articles a disambiguation page leads to, in its order: the first article link of each list item, with
    /// the rest of the item as its description.</summary>
    public static IEnumerable<(string Title, string? Description)> Meanings(string body, string language)
    {
        var prefix = $"https://{language}.wikipedia.org/wiki/";
        foreach (var line in Lines.Split(body))
        {
            var item = ListItem().Match(line);
            if (!item.Success) continue;
            var link = Link().Match(item.Groups["text"].Value);
            while (link.Success && !link.Groups["url"].Value.StartsWith(prefix, StringComparison.Ordinal)) link = link.NextMatch();
            if (!link.Success) continue;

            var target = link.Groups["url"].Value[prefix.Length..];
            var hash = target.IndexOf('#');
            var title = Uri.UnescapeDataString(hash >= 0 ? target[..hash] : target).Replace('_', ' ');
            var rest = item.Groups["text"].Value[(link.Index + link.Length)..];
            var description = Escaped().Replace(Link().Replace(rest, m => m.Groups["label"].Value), "$1").TrimStart(',', ';', ':', '-', '–', ' ').Trim();
            yield return (title, description.Length > 0 ? description : null);
        }
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"\s+\([^()]+\)\z")]
    private static partial Regex Qualifier();

    [GeneratedRegex(@"^\s*(?:[-*+]|\d+\.)\s+(?<text>.*)$")]
    private static partial Regex ListItem();

    [GeneratedRegex(@"\[(?<label>(?:\\.|[^\]\\])*)\]\((?<url>[^)\s]+)\)")]
    private static partial Regex Link();

    [GeneratedRegex(@"\\(.)")]
    private static partial Regex Escaped();
}
