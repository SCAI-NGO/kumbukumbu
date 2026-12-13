// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.AgentTasks;
using Kumbu.Core.Board;
using Kumbu.Core.Calendar;
using Kumbu.Core.Handoffs;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Search;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Wikipedia;

/// <summary>An article's note as its source writes it (mount vaults design §5.3): the frontmatter, the relinked body and
/// a closing line that attributes the text, as CC BY-SA asks.</summary>
public static class ArticleNote
{
    /// <summary>The type of a Wikipedia article's source (<see cref="NoteSource.Type"/>).</summary>
    public const string Type = "wikipedia";

    /// <summary>The source's own keys and every key Kumbu² or Obsidian gives a meaning to, which an infobox label may not
    /// take: a <c>handoff</c> would hand the article to an agent, a <c>due</c> put it on the calendar, a <c>type</c> make it
    /// a query. Compared regardless of case, as Obsidian and the calendar read them.</summary>
    private static readonly HashSet<string> Reserved = new(
        [
            "wikidata", "wikipedia", "revision", "language", "licence",
            .. HandoffKeys.Names, AgentTaskKeys.Key, AgentTaskKeys.Done, .. CalendarKeys.Names, NotRelated.Key, .. PropertyTexts.Defaults,
            // Read where no shared constant names them: a board's card, a named query or source, Obsidian (flags are tags).
            "due", "column", "rank", "moved", "type", "params", "meaning", "url", "target", "tags", "aliases", "cssclasses", "publish",
        ],
        StringComparer.OrdinalIgnoreCase);

    /// <summary>A note's name for <paramref name="title"/>: what Windows, Obsidian or a path can't hold replaced or left
    /// out, at most 250 bytes. <see cref="Notes.NoteNames.Problem"/> still decides.</summary>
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

        var result = Spaces.Replace(name.ToString(), " ").Trim().TrimStart('.').TrimEnd('.', ' ');
        while (Encoding.UTF8.GetByteCount(result) > 250) result = result[..^(char.IsLowSurrogate(result[^1]) ? 2 : 1)];
        return result.TrimEnd('.', ' ');
    }

    private static readonly Regex Spaces = new(@"\s+", RegexOptions.Compiled);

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
    /// source's keys, then the infobox's properties (one that would take a <see cref="Reserved"/> key's place or an earlier
    /// one's, in any case, or isn't a property name is left out), then the body and the attribution.</summary>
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
        var taken = new HashSet<string>(Reserved, StringComparer.OrdinalIgnoreCase);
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

    /// <summary>Where each of <paramref name="articles"/> (notes of one vault with a source) is, by language and title,
    /// as a path within the vault, for <see cref="Compose(NoteSource, string, Func{string, string, string?})"/>.</summary>
    public static Func<string, string, string?> PathsOf(IEnumerable<StoredNote> articles)
    {
        var paths = new Dictionary<(string, string), string>();
        foreach (var article in articles)
        {
            foreach (var (language, stored) in article.Source!.Languages) paths.TryAdd((language, stored.Title), "/" + string.Join('/', article.Path.Segments.Skip(1)));
        }

        return (language, title) => paths.GetValueOrDefault((language, title));
    }

    /// <summary>
    /// The text search finds an article by in <paramref name="language"/>, a stored language other than the shown one
    /// (mount vaults design §5.5): composed as that language is shown, frontmatter and all, so that it is chunked as the
    /// shown text is; but with Wikipedia's links, so that the index and <c>semsearch</c> make the same chunks of it without
    /// reading the vault's other articles. Null for the shown language or one not stored.
    /// </summary>
    public static string? Searchable(NoteSource source, string language) =>
        source.Type == Type && language != source.Shown && source.Bodies.ContainsKey(language) && source.Languages.ContainsKey(language) && WikipediaLanguages.IsKnown(language)
            ? Compose(source, language, static (_, _) => null)
            : null;

    /// <summary>Each stored language other than the shown one, with its <see cref="Searchable"/> text, in code order.</summary>
    public static IEnumerable<(string Language, string Text)> Alternates(NoteSource source) =>
        source.Bodies.Keys.Order(StringComparer.Ordinal).Select(l => (Language: l, Text: Searchable(source, l))).Where(a => a.Text is not null).Select(a => (a.Language, a.Text!));
}
