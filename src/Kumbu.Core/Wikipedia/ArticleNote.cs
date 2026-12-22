// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.AgentTasks;
using Kumbu.Core.Board;
using Kumbu.Core.Calendar;
using Kumbu.Core.Handoffs;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Wikipedia;

/// <summary>An article's note as its source writes it (mount vaults design §5.3): the frontmatter, the relinked body and
/// a closing line that attributes the text, as CC BY-SA asks.</summary>
public static partial class ArticleNote
{
    /// <summary>The type of a Wikipedia article's source (<see cref="NoteSource.Type"/>).</summary>
    public const string Type = "wikipedia";

    /// <summary>What a Commons image's placeholder in a canonical body points at, followed by its file name
    /// (<see cref="ArticleConverter"/>); composing turns it into an embed of the stored picture, or a link.</summary>
    public const string ImageScheme = "kumbu-source-image:";

    // A placeholder on a line of its own, behind a blockquote's `>`s and a list item's indent and marker.
    [GeneratedRegex(@"^(?<quote>[ \t>]*)(?<marker>(?:[-*+]|\d+[.)])[ \t]+)?!\[(?<alt>(?:[^\]\\]|\\.)*)\]\(kumbu-source-image:(?<file>[^)\s]*)\)$", RegexOptions.Multiline)]
    private static partial Regex Placeholder();

    [GeneratedRegex(@"\\(.)|&lt;|&gt;")]
    private static partial Regex Escaped();

    /// <summary>Text as <see cref="ArticleConverter.Escape"/> wrote it, read back plain.</summary>
    private static string Unescape(string text) => Escaped().Replace(text, m => m.Groups[1].Success ? m.Groups[1].Value : m.Value == "&lt;" ? "<" : ">");

    /// <summary>The source's own keys and every key Kumbu² or Obsidian gives a meaning to, which an infobox label may not
    /// take: a <c>handoff</c> would hand the article to an agent, a <c>due</c> put it on the calendar, a <c>type</c> make it
    /// a query. Compared regardless of case, as Obsidian and the calendar read them.</summary>
    internal static readonly HashSet<string> Reserved = new(
        [
            "wikidata", "wikipedia", "revision", "language", "licence",
            .. HandoffKeys.Names, AgentTaskKeys.Key, AgentTaskKeys.Done, .. CalendarKeys.Names, NotRelated.Key, .. PropertyTexts.Defaults,
            // Read where no shared constant names them: a board's card, a named query or source, Obsidian (flags are tags),
            // a board's definition, a citation's key, the AI actions' glossary and translations.
            "due", "column", "rank", "moved", "type", "params", "meaning", "url", "target", "tags", "aliases", "cssclasses", "publish",
            "kumbu-board", "columns", "archive", "citekey", "glossary", "translations",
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

    /// <summary>
    /// The attribution line in the article's language (external notes design §5.2), for the languages of the app, the
    /// pilot's English for every other: {0} the article's link, {1} its history's address, {2} the revision, {3} the
    /// licence's link. Kept in the note, so a reader of another language reads it in the article's.
    /// </summary>
    private static readonly Dictionary<string, string> Attributions = new(StringComparer.Ordinal)
    {
        ["en"] = "Text from the Wikipedia article {0} by the Wikipedia contributors ([history]({1})), revision {2}, under {3}.",
        ["bg"] = "Текст от статията в Уикипедия {0} от сътрудниците на Уикипедия ([история]({1})), версия {2}, под лиценз {3}.",
        ["de"] = "Text aus dem Wikipedia-Artikel {0} von den Wikipedia-Autoren ([Versionsgeschichte]({1})), Version {2}, unter {3}.",
        ["es"] = "Texto del artículo de Wikipedia {0} de los colaboradores de Wikipedia ([historial]({1})), revisión {2}, bajo la licencia {3}.",
        ["fr"] = "Texte de l’article Wikipédia {0} par les contributeurs de Wikipédia ([historique]({1})), version {2}, sous licence {3}.",
        ["it"] = "Testo della voce di Wikipedia {0} a cura dei contributori di Wikipedia ([cronologia]({1})), versione {2}, con licenza {3}.",
        ["ja"] = "ウィキペディアの記事 {0} の本文、ウィキペディアの執筆者による（[履歴]({1})）、版 {2}、ライセンスは {3}。",
        ["ko"] = "위키백과 문서 {0}의 글, 위키백과 기여자 작성([역사]({1})), 판 {2}, {3} 라이선스.",
        ["pt"] = "Texto do artigo da Wikipédia {0} pelos colaboradores da Wikipédia ([histórico]({1})), revisão {2}, sob a licença {3}.",
        ["sw"] = "Maandishi kutoka makala ya Wikipedia {0} na wachangiaji wa Wikipedia ([historia]({1})), toleo {2}, chini ya leseni {3}.",
        ["uk"] = "Текст зі статті Вікіпедії {0} від авторів Вікіпедії ([історія]({1})), версія {2}, за ліцензією {3}.",
        ["zh"] = "文字取自維基百科條目 {0}，由維基百科貢獻者撰寫（[歷史]({1})），修訂版本 {2}，依 {3} 授權。",
    };

    /// <summary>A language's canonical Markdown, as <see cref="NoteSource.Bodies"/> keeps it: the infobox's properties as
    /// frontmatter, then the body with Wikipedia's links. The properties are kept with the body, so that relinking and
    /// showing another language need no fetch.</summary>
    public static string Canonical(ConvertedArticle article) =>
        Frontmatter.Set("", [.. article.Properties.Select(p => (p.Key, (string?)FrontmatterWrites.Scalar(p.Value)))]) + "\n" + article.Body;

    /// <summary>The note's text in <paramref name="language"/> from its canonical Markdown (<see cref="Canonical"/>), with
    /// every link to an article <paramref name="pathFor"/> knows pointed at its note (<see cref="Relinker.Apply"/>) and
    /// every Commons image placeholder an embed of its stored picture, resolved from the note's own path
    /// <paramref name="note"/>, so that a moved note finds its pictures; a picture not stored stays a link.</summary>
    public static string Compose(NoteSource source, string language, Func<string, string, string?> pathFor, VaultPath note) =>
        Composed(source, language, pathFor, note);

    private static string Composed(NoteSource source, string language, Func<string, string, string?> pathFor, VaultPath? note)
    {
        var canonical = source.Bodies[language];
        var lines = Lines.Split(canonical);
        var end = Outline.FrontmatterEnd(lines);
        if (end == 0) return Compose(source, language, Images(source, Relinker.Apply(canonical, pathFor), note), []);
        var properties = Frontmatter.Read(canonical).Values.Select(v => new KeyValuePair<string, string>(v.Key, v.Value as string ?? "")).Where(p => p.Value.Length > 0).ToList();
        return Compose(source, language, Images(source, Relinker.Apply(Lines.Join(lines.Skip(end)), pathFor), note), properties);
    }

    /// <summary>The Commons files the placeholders of a canonical body (<see cref="Canonical"/>) name, each once, in reading
    /// order: the <see cref="ConvertedArticle.Images"/> it was converted with, read back from what is stored.</summary>
    public static IReadOnlyList<string> ImageFiles(string canonical) =>
        [.. Placeholder().Matches(canonical).Select(m => Uri.UnescapeDataString(m.Groups["file"].Value)).Distinct(StringComparer.Ordinal)];

    /// <summary>The body's placeholders resolved: an embed with its attribution line where the picture is stored (and
    /// <paramref name="note"/> says where its folder is), else the link to its Commons page, as before pictures were stored.
    /// Without a note (what search indexes) only the alt text stays.</summary>
    private static string Images(NoteSource source, string body, VaultPath? note) => Placeholder().Replace(body, match =>
    {
        var alt = match.Groups["alt"].Value;
        var quote = match.Groups["quote"].Value;
        var marker = match.Groups["marker"].Value;
        if (note is null) return quote + marker + Unescape(alt);
        var file = Uri.UnescapeDataString(match.Groups["file"].Value);
        var page = $"https://commons.wikimedia.org/wiki/File:{ArticleConverter.Title(file)}";
        if (source.Images?.GetValueOrDefault(file) is not { } image) return $"{quote}{marker}[Image: {alt}]({page})";
        var path = MarkdownLink.Encode(SourceFolders.For(note, Type).Child(image.Stored));
        // A file Commons names no licence for still links to its page, where the terms are.
        var licence = string.IsNullOrWhiteSpace(image.Licence) ? "Licence" : ArticleConverter.Escape(image.Licence);
        // The attribution continues the item or quote the embed stands in, under the marker's width.
        return $"{quote}{marker}![{alt}]({path})\n{quote}{new string(' ', marker.Length)}*{alt}* · {ArticleConverter.Escape(image.Author)} · [{licence}]({page})";
    });

    /// <summary>The note's text in <paramref name="language"/>, one of <paramref name="source"/>'s languages: the
    /// source's keys, then its Wikidata item's facts, then the infobox's properties (one that would take a <see cref="Reserved"/> key's place, a fact's or an earlier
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
        foreach (var (key, yaml) in WikidataFacts.Properties(source.Facts?.Items ?? []))
        {
            keys.Add((key, yaml));
        }

        // Also one the item doesn't have: a name is a date or a list in every article, never a label's text in some.
        if (source.Facts is not null) taken.UnionWith(WikidataFacts.Names);
        foreach (var (key, value) in properties)
        {
            if (ArticleConverter.PropertyName(key) == key && taken.Add(key)) keys.Add((key, FrontmatterWrites.Scalar(value)));
        }

        var history = $"https://{language}.wikipedia.org/w/index.php?title={Uri.EscapeDataString(article.Title.Replace(' ', '_'))}&action=history";
        var attribution = string.Format(
            CultureInfo.InvariantCulture, Attributions.GetValueOrDefault(language, Attributions["en"]),
            $"[{ArticleConverter.Escape(article.Title)}]({url})", history, article.Revision.ToString(CultureInfo.InvariantCulture),
            $"[{ArticleConverter.Licence}](https://creativecommons.org/licenses/by-sa/4.0/)");
        return Frontmatter.Set("", keys) + "\n" + relinkedBody.Trim('\n') + "\n\n" + attribution + "\n";
    }

    /// <summary>Where each of <paramref name="articles"/> (notes of one vault with a source) is, by language and title,
    /// as a path within the vault, for <see cref="Compose(NoteSource, string, Func{string, string, string?}, VaultPath)"/>.</summary>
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
    /// The text search finds an article by in <paramref name="language"/>, a stored language other than the main one
    /// (mount vaults design §5.5): composed as that language is shown, frontmatter and all, so that it is chunked as the
    /// main text is; but with Wikipedia's links, so that the index and <c>semsearch</c> make the same chunks of it without
    /// reading the vault's other articles. Null for the main language or one not stored.
    /// </summary>
    public static string? Searchable(NoteSource source, string language) =>
        source.Type == Type && language != source.Main && source.Bodies.ContainsKey(language) && source.Languages.ContainsKey(language) && WikipediaLanguages.IsKnown(language)
            ? Composed(source, language, static (_, _) => null, null)
            : null;

    /// <summary>Each stored language other than the main one, with its <see cref="Searchable"/> text, in code order.</summary>
    public static IEnumerable<(string Language, string Text)> Alternates(NoteSource source) =>
        source.Bodies.Keys.Order(StringComparer.Ordinal).Select(l => (Language: l, Text: Searchable(source, l))).Where(a => a.Text is not null).Select(a => (a.Language, a.Text!));

    /// <summary>
    /// The version of all <paramref name="note"/> holds, which search embeds it at: the note's own, and with other stored
    /// languages also which text of them it is. A note's version is a hash of its shown text, which an update of another
    /// language alone doesn't change. From what <see cref="Alternates"/> composes each text from, not from the texts, as a
    /// search compares it for every note: Wikipedia's text of a revision stays as it is. Whatever else those texts come to
    /// hold belongs here too.
    /// </summary>
    public static string FullVersion(StoredNote note)
    {
        if (note.Source is not { Type: Type } source || source.Languages.Count < 2) return note.Version;
        var others = source.Languages.Where(l => l.Key != source.Main).OrderBy(l => l.Key, StringComparer.Ordinal)
            .Select(l => $"{l.Key}\n{l.Value.Title}\n{l.Value.Revision.ToString(CultureInfo.InvariantCulture)}");
        // The facts themselves are in the shown text; that there are any can take a label from another language's alone.
        string[] facts = source.Facts is null ? [] : ["facts"];
        return $"{note.Version}+{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', [source.Item ?? "", .. others, .. facts]))))[..12]}";
    }
}
