// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Links;

namespace Kumbu.Core.Wikipedia;

/// <summary>
/// Points an article's links to articles in the vault at their notes (mount vaults design §5.4): computed afresh from
/// the canonical body each time, so a link to an article added, moved or removed later follows it.
/// </summary>
public static partial class Relinker
{
    // As ArticleConverter writes them: the title encoded, so it holds no ')', whitespace or '#'.
    [GeneratedRegex(@"\]\(https://(?<language>[a-z][a-z-]*)\.wikipedia\.org/wiki/(?<title>[^)\s#]+)(?:#[^)\s]*)?\)")]
    private static partial Regex ArticleLink();

    /// <summary>Rewrites each link to <c>https://{language}.wikipedia.org/wiki/{Title}</c> for which
    /// <paramref name="pathFor"/> (language, title as MediaWiki keeps it, with spaces) names a note, <c>/People/X.md</c>,
    /// to that note; a fragment goes, as Wikipedia's section ids aren't the note's. Every other link stays.</summary>
    public static string Apply(string body, Func<string, string, string?> pathFor) => ArticleLink().Replace(body, m =>
    {
        var title = Uri.UnescapeDataString(m.Groups["title"].Value).Replace('_', ' ');
        return pathFor(m.Groups["language"].Value, title) is { } path
            ? $"]({MarkdownLink.Encode(path.Split('/', StringSplitOptions.RemoveEmptyEntries))})"
            : m.Value;
    });
}
