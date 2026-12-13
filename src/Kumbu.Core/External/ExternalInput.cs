// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Notes;

namespace Kumbu.Core.External;

/// <summary>
/// Which source an input of <c>external add</c> or <c>search</c> is of (external notes design §7): a Wikipedia or
/// Wikidata link or a Q-id is Wikipedia's; a Zotero link (zotero.org or <c>zotero://select/</c>), an item as a search names
/// it (<c>users/1/ABCD2345</c>) or a DOI (bare or as a doi.org link) is Zotero's. Words, titles
/// and every other link tell nothing; nor does a bare Zotero key (<see cref="IsZoteroKey"/>), which only the caller, who
/// knows the sources offered, can tell from a word in capitals.
/// </summary>
public static class ExternalInput
{
    public const string Zotero = "zotero";

    private static readonly Regex ItemId = new("^Q[0-9]{1,12}$", RegexOptions.CultureInvariant);

    private static readonly Regex ItemPath = new("^/wiki/Q[0-9]{1,12}$", RegexOptions.CultureInvariant);

    private static readonly Regex ZoteroKey = new("^[A-Z0-9]{8}$", RegexOptions.CultureInvariant);

    private static readonly Regex Doi = new(@"^10\.\d{4,9}/\S+$", RegexOptions.CultureInvariant);

    /// <summary>A Zotero item as <c>external search</c> names it: its library and key.</summary>
    private static readonly Regex LibraryKey = new("^(users|groups)/[1-9][0-9]{0,15}/(items/)?[A-Z0-9]{8}$", RegexOptions.CultureInvariant);

    public static string? Detect(string input)
    {
        var text = input.Trim();
        if (ItemId.IsMatch(text)) return NoteSources.Wikipedia;
        if (Doi.IsMatch(text) || LibraryKey.IsMatch(text) || text.StartsWith("zotero://select/", StringComparison.Ordinal)) return Zotero;
        if (!Uri.TryCreate(text, UriKind.Absolute, out var url) || url.Scheme is not ("https" or "http")) return null;

        var host = url.IdnHost.ToLowerInvariant();
        if (Within(host, "wikipedia.org") && url.AbsolutePath.StartsWith("/wiki/", StringComparison.Ordinal)) return NoteSources.Wikipedia;
        if (Within(host, "wikidata.org") && ItemPath.IsMatch(url.AbsolutePath)) return NoteSources.Wikipedia;
        if (Within(host, "zotero.org")) return Zotero;
        if (Within(host, "doi.org") && Doi.IsMatch(Uri.UnescapeDataString(url.AbsolutePath.TrimStart('/')))) return Zotero;
        return null;
    }

    /// <summary>Whether the input could be a Zotero key: eight capitals or digits, as "NAPOLEON" or a date may be too.</summary>
    public static bool IsZoteroKey(string input) => ZoteroKey.IsMatch(input.Trim());

    /// <summary>A source's name as people know it.</summary>
    public static string Name(string source) => source == Zotero ? "Zotero" : NoteSources.Name(source);

    private static bool Within(string host, string domain) => host == domain || host.EndsWith("." + domain, StringComparison.Ordinal);
}
