// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;

namespace Kumbu.Core.Wikipedia;

/// <summary>
/// What a person or an agent pastes to add an article: a link to an article (language and title), a link to or the id
/// of a Wikidata item, or a plain title. Anything else, and every link to another host, is <c>null</c>.
/// </summary>
public abstract record WikipediaInput
{
    // Written out: the positional form's Title property would clash with the nested Title record below.
    public sealed record Article : WikipediaInput
    {
        public Article(string language, string title)
        {
            Language = language;
            Title = title;
        }

        public string Language { get; }

        public new string Title { get; }
    }

    public sealed record Title(string Text) : WikipediaInput;

    public sealed record Item(string Id) : WikipediaInput;

    // MediaWiki's limit for a title.
    private const int MaxTitleBytes = 255;

    private static readonly Regex ItemId = new("^[Qq][0-9]{1,12}$", RegexOptions.CultureInvariant);

    private static readonly Regex Spaces = new(@"\s+", RegexOptions.CultureInvariant);

    // Non-article namespaces, English and German, in their MediaWiki spelling; a "… talk" or "… Diskussion" form of one
    // is refused too. A colon after anything else ("Star Trek: Discovery") is part of an article's title.
    private static readonly HashSet<string> Namespaces = new(StringComparer.OrdinalIgnoreCase)
    {
        "Media", "Medium", "Special", "Spezial", "Talk", "Diskussion", "User", "Benutzer", "Wikipedia", "WP", "Project",
        "Projekt", "File", "Datei", "Image", "Bild", "MediaWiki", "Template", "Vorlage", "Help", "Hilfe", "Category",
        "Kategorie", "Portal", "Module", "Modul", "Draft", "Entwurf", "Gadget", "TimedText", "Topic",
    };

    public static WikipediaInput? Parse(string text)
    {
        text = text.Trim();
        if (text.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            || text.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return ParseLink(text);
        }

        if (ItemId.IsMatch(text))
        {
            return new Item(Id: "Q" + text[1..]);
        }

        return Normalise(text) is { } title ? new Title(title) : null;
    }

    private static WikipediaInput? ParseLink(string text)
    {
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo.Length > 0)
        {
            return null;
        }

        var host = uri.Host; // the Uri lower-cases it
        if (host == "www.wikidata.org")
        {
            var path = uri.AbsolutePath;
            var id = path.StartsWith("/wiki/", StringComparison.Ordinal) ? path[6..]
                : path.StartsWith("/entity/", StringComparison.Ordinal) ? path[8..]
                : "";
            return ItemId.IsMatch(id) ? new Item("Q" + id[1..]) : null;
        }

        const string Suffix = ".wikipedia.org";
        if (!host.EndsWith(Suffix, StringComparison.Ordinal))
        {
            return null;
        }

        var language = host[..^Suffix.Length];
        if (language.EndsWith(".m", StringComparison.Ordinal))
        {
            language = language[..^2];
        }

        if (!WikipediaLanguages.IsKnown(language))
        {
            return null;
        }

        string? raw = null;
        if (uri.AbsolutePath.StartsWith("/wiki/", StringComparison.Ordinal))
        {
            raw = uri.AbsolutePath[6..];
        }
        else if (uri.AbsolutePath == "/w/index.php")
        {
            foreach (var pair in uri.Query.TrimStart('?').Split('&'))
            {
                if (pair.StartsWith("title=", StringComparison.Ordinal))
                {
                    raw = pair[6..].Replace('+', ' ');
                    break;
                }
            }
        }

        return raw is not null && Normalise(raw) is { } title ? new Article(language, title) : null;
    }

    /// <summary>The title as MediaWiki keeps it, or <c>null</c> where it is empty, too long, or not an article's.</summary>
    private static string? Normalise(string raw)
    {
        var title = Uri.UnescapeDataString(raw).Replace('_', ' ');
        var hash = title.IndexOf('#');
        if (hash >= 0)
        {
            title = title[..hash];
        }

        title = Spaces.Replace(title, " ").Trim();
        if (title.Length == 0 || title[0] == ':' || title.Any(char.IsControl))
        {
            return null;
        }

        if (char.IsLower(title[0]))
        {
            title = char.ToUpperInvariant(title[0]) + title[1..];
        }

        if (Encoding.UTF8.GetByteCount(title) > MaxTitleBytes)
        {
            return null;
        }

        var colon = title.IndexOf(':');
        return colon > 0 && IsNamespace(title[..colon].Trim()) ? null : title;
    }

    private static bool IsNamespace(string prefix)
    {
        foreach (var talk in new[] { " talk", " Diskussion" })
        {
            if (prefix.EndsWith(talk, StringComparison.OrdinalIgnoreCase))
            {
                prefix = prefix[..^talk.Length];
                break;
            }
        }

        return Namespaces.Contains(prefix);
    }
}
