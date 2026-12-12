// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Wikipedia;

/// <summary>An article's note as its source writes it (mount vaults design §5.3): the frontmatter, the relinked body and
/// a closing line that attributes the text, as CC BY-SA asks.</summary>
public static class ArticleNote
{
    private static readonly HashSet<string> Own = new(["wikidata", "wikipedia", "revision", "language", "licence"], StringComparer.OrdinalIgnoreCase);

    /// <summary>A language's canonical Markdown, as <see cref="NoteSource.Bodies"/> keeps it: the infobox's properties as
    /// frontmatter, then the body with Wikipedia's links. The properties are kept with the body, so that relinking and
    /// showing another language need no fetch.</summary>
    public static string Canonical(ConvertedArticle article) =>
        Frontmatter.Set("", [.. article.Properties.Select(p => (p.Key, (string?)FrontmatterWrites.Scalar(p.Value)))]) + "\n" + article.Body;

    /// <summary>The note's text in <paramref name="language"/> from its canonical Markdown (<see cref="Canonical"/>), with
    /// every link to an article <paramref name="pathFor"/> knows pointed at its note (<see cref="Relinker.Apply"/>).</summary>
    public static string Compose(NoteSource source, string language, Func<string, string, string?> pathFor)
    {
        var canonical = source.Bodies[language];
        var lines = Lines.Split(canonical);
        var end = Outline.FrontmatterEnd(lines);
        if (end == 0) return Compose(source, language, Relinker.Apply(canonical, pathFor), []);
        var properties = Frontmatter.Read(canonical).Values.Select(v => new KeyValuePair<string, string>(v.Key, v.Value as string ?? "")).Where(p => p.Value.Length > 0).ToList();
        return Compose(source, language, Relinker.Apply(Lines.Join(lines.Skip(end)), pathFor), properties);
    }

    /// <summary>The note's text in <paramref name="language"/>, one of <paramref name="source"/>'s languages: the
    /// source's keys, then the infobox's properties (one that would take a source key's place or an earlier one's, in any
    /// case, or isn't a property name is left out), then the body and the attribution.</summary>
    public static string Compose(NoteSource source, string language, string relinkedBody, IReadOnlyList<KeyValuePair<string, string>> properties)
    {
        if (!WikipediaLanguages.IsKnown(language)) throw new ArgumentException($"Not a Wikipedia language: '{language}'", nameof(language));
        var article = source.Languages[language];
        var url = ArticleConverter.ArticleUrl(language, article.Title);

        List<(string Key, string? Yaml)> keys = [];
        if (source.Item is { } item) keys.Add(("wikidata", FrontmatterWrites.Scalar(item)));
        keys.Add(("wikipedia", FrontmatterWrites.Scalar(url)));
        keys.Add(("revision", article.Revision.ToString(CultureInfo.InvariantCulture)));
        keys.Add(("language", FrontmatterWrites.Scalar(language)));
        keys.Add(("licence", FrontmatterWrites.Scalar(ArticleConverter.Licence)));
        // Obsidian reads property names regardless of case: Language would stand in for language.
        var taken = new HashSet<string>(Own, StringComparer.OrdinalIgnoreCase);
        foreach (var (key, value) in properties)
        {
            if (ArticleConverter.PropertyName(key) == key && taken.Add(key)) keys.Add((key, FrontmatterWrites.Scalar(value)));
        }

        var history = $"https://{language}.wikipedia.org/w/index.php?title={Uri.EscapeDataString(article.Title.Replace(' ', '_'))}&action=history";
        var attribution = $"Text from the Wikipedia article [{ArticleConverter.Escape(article.Title)}]({url}) by the Wikipedia contributors "
            + $"([history]({history})), revision {article.Revision.ToString(CultureInfo.InvariantCulture)}, "
            + $"under [{ArticleConverter.Licence}](https://creativecommons.org/licenses/by-sa/4.0/).";
        return Frontmatter.Set("", keys) + "\n" + relinkedBody.Trim('\n') + "\n\n" + attribution + "\n";
    }
}
