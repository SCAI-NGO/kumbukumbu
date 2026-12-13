// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Collections.Concurrent;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Caching.Memory;

namespace Kumbu.Server.Wikipedia;

/// <summary>A language a search row's item has: its title there and, where a search or a disambiguation page gave one,
/// Wikipedia's short description.</summary>
public sealed record RowLanguage(string Language, string Title, string? Description);

/// <summary>One item found (or one page without an item), in her languages first. <see cref="Already"/>: the path, in the
/// caller's view, of the article of it already in the vault of the folder searched for.</summary>
public sealed record SearchRow(string? Item, IReadOnlyList<RowLanguage> Languages, bool Disambiguation, string? Already);

/// <summary>What became of one input of an add, or one article of an update: the article's path in the caller's view,
/// and a sentence when nothing was written (the path then names the article already there, if any).</summary>
public sealed record AddOutcome(string Input, string? Path, string? Refusal, bool Unchanged = false);

/// <summary>An article as Wikipedia has it now (mount vaults design §6, external notes design §4): its main language, the
/// one she reads it in (<c>view</c>: her first stored language, else the main one), whether she may make another the main
/// one, its languages in her order, those of them with a newer revision there, the vault's languages the item gained since
/// (those an update would add), and the main language's address. <c>stored</c>: each stored language's title, the time of
/// its revision kept and its address, for the article's bar (§7.3).</summary>
public sealed record ArticleState(
    string Main, string View, bool MayMain, IReadOnlyList<string> Languages, IReadOnlyList<string> Newer, IReadOnlyList<string> Gained, string Url,
    IReadOnlyDictionary<string, StoredLanguage> Stored);

/// <summary>One stored language of an article: its title there, when the revision kept was made, and its address.</summary>
public sealed record StoredLanguage(string Title, DateTime At, string Url);

/// <summary>Why nothing was asked or written; <see cref="Code"/> tells which: an app that may not fetch (with Fetcher's
/// sentence, which links to the switch), no folder of a vault she has, no article there, a vault she may not write (or
/// a main language she may not set), a change meanwhile, Wikipedia switched off on the server, a language the article
/// has no text in, or a main language that would make the note too long or too large.</summary>
public sealed class WikipediaRefusedException(string? code, string message) : Exception(message)
{
    public const string NotFolder = "not-a-folder";
    public const string NotArticle = "not-an-article";
    public const string ReadOnly = "read-only";
    public const string Changed = "changed-meanwhile";
    public const string SwitchedOff = "switched-off";
    public const string NotStored = "not-stored";

    /// <summary>The refusal of an add or an update while <c>KUMBU_WIKIPEDIA</c> is off (external notes design §5.4).</summary>
    public static WikipediaRefusedException Off() =>
        new(SwitchedOff, "Wikipedia is switched off on this server; articles stay readable but can't be added or updated.");

    /// <summary>Null for a refusal the sentence alone explains, which no client branches on (a 403).</summary>
    public string? Code { get; } = code;
}

/// <summary>
/// Wikipedia articles, external notes in any vault (mount vaults design §4 to §6, external notes design §3 and §4): search
/// in her languages, add by search row, link, title or id to a folder she may write as one note per Wikidata item and
/// vault, stored in the languages of the vault's people (<see cref="VaultLanguages"/>), update by hand, set the main
/// language, check for newer revisions, and relink a vault after each change. Each
/// article is written by the source alone (<see cref="WriterRef.ForSource"/>), in one batch, so an article is never half
/// written; a failure of one article leaves the others to go on, and a 429 stops the asking and tells the rest to wait.
/// An agent asks only with "May fetch from the web", and each of its requests goes into the vault's fetch log (ADR 0060);
/// her own session needs neither.
/// </summary>
public sealed class WikipediaArticles(
    WikipediaClient client, EncryptedNoteStore notes, WikipediaLanguagesSetting languages, VaultLanguages vaultLanguages, Fetcher fetcher, FetchLog log,
    FetchLimits limits, RequestCaller caller, TimeProvider time, IMemoryCache cache)
{
    /// <summary>How long a check (<see cref="CheckAsync"/>) of one article's state stands.</summary>
    public static readonly TimeSpan CheckFor = TimeSpan.FromHours(1);

    private const string Writer = "Wikipedia";

    private static readonly WriterRef Source = WriterRef.ForSource(NoteSources.Wikipedia);

    /// <summary>The meanings a disambiguation page gives at most: Wikipedia asks for 50 titles a request.</summary>
    private const int MaxMeanings = WikipediaClient.BatchSize;

    /// <summary>The numbered names tried for a new article, after the plain title and the title as on Wikipedia.</summary>
    private const int MaxNames = 20;

    /// <summary>The most an article's languages take together, as fetched: a first bound, before anything is composed.
    /// What holds is <see cref="MaxSealedBytes"/>.</summary>
    private const int MaxSourceBytes = 8 * 1024 * 1024;

    /// <summary>The most an article may take as sealed, its languages, history and authorship included: MongoDB keeps
    /// at most 16 MiB a document, and the JSON sealed escapes every character outside ASCII, so a text in Cyrillic takes
    /// three times its UTF-8 bytes there.</summary>
    private const int MaxSealedBytes = 15 * 1024 * 1024;

    private bool IsAgent => caller.Kind != CallerKind.Session;

    /// <summary>One writer of a vault's articles at a time in this server, so that two adds of one item (a double click,
    /// an agent and the web app) make one note: each re-reads the articles, checks and commits under it. The fetches
    /// run outside it.</summary>
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Writing = new(StringComparer.Ordinal);

    /// <summary>The rows found; with <paramref name="folder"/>, each names the article of it already in that folder's vault.</summary>
    public async Task<IReadOnlyList<SearchRow>> SearchAsync(string query, string? folder, CancellationToken ct)
    {
        var vault = await SearchedAsync(folder, ct);
        var langs = await LanguagesAsync(ct);
        await PermitAsync(langs[0], vault, ct);
        query = query.Trim();
        if (query.Length == 0) return [];

        var hits = new List<(string Language, string Title, string? Description)>();
        foreach (var language in langs)
        {
            var found = await LoggedAsync(Root(vault), [Api(language, "/w/rest.php/v1/search/page")], () => client.SearchAsync(language, query, ct), ct);
            hits.AddRange(found.Select(h => (h.Language, h.Title, h.Description)));
        }

        return await RowsAsync(hits, vault, langs, ct);
    }

    public async Task<IReadOnlyList<SearchRow>> MeaningsAsync(string language, string disambiguationTitle, string? folder, CancellationToken ct)
    {
        if (!WikipediaLanguages.IsKnown(language)) throw new ArgumentException("Not a Wikipedia language.", nameof(language));
        var vault = await SearchedAsync(folder, ct);
        var langs = await LanguagesAsync(ct);
        await PermitAsync(language, vault, ct);

        var page = (await PagesAsync(language, [disambiguationTitle], Root(vault), ct))[0];
        if (page.Missing) return [];
        var article = await ArticleAsync(language, page.Title, Root(vault), ct);
        var converted = await ArticleConverter.ConvertAsync(article.Html, language, ct);
        var meanings = ArticleText.Meanings(converted.Body, language).Take(MaxMeanings).Select(m => (language, m.Title, m.Description)).ToList();
        return await RowsAsync(meanings, vault, langs, ct);
    }

    /// <summary>Adds each input to <paramref name="folder"/>, a folder or the top of a vault she may write.</summary>
    public async Task<IReadOnlyList<AddOutcome>> AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct)
    {
        var (vault, at) = await FolderAsync(folder, ct);
        RequireWritable(vault);
        var langs = await LanguagesAsync(ct);
        await PermitAsync(langs[0], vault, ct);
        var union = await UnionAsync(vault, ct);
        var articles = await ArticlesAsync(vault, ct, hidden: true);
        var outcomes = await EachAsync(inputs, i => i, input => AddOneAsync(input, vault, at, langs, union, articles, ct));

        // A conflict left is someone's move meanwhile; the next pass catches up, and the adds stand.
        if (outcomes.Any(o => o.Refusal is null)) await RelinkAsync(vault, ct);
        return outcomes;
    }

    /// <summary>Updates the article at <paramref name="path"/>, or every article under <paramref name="folder"/>; in a
    /// vault she may write.</summary>
    public async Task<IReadOnlyList<AddOutcome>> UpdateAsync(string? path, string? folder, CancellationToken ct)
    {
        VaultAccess vault;
        VaultPath at;
        if (path is not null && folder is not null) throw new WikipediaRefusedException(WikipediaRefusedException.NotFolder, "Name an article or a folder, not both.");
        if (path is not null) (vault, at) = await ArticleVaultAsync(path, ct);
        else if (folder is not null) (vault, at) = await FolderAsync(folder, ct);
        else throw new WikipediaRefusedException(WikipediaRefusedException.NotFolder, "Name an article or a folder to update.");

        RequireWritable(vault);
        var langs = await LanguagesAsync(ct);
        await PermitAsync(langs[0], vault, ct);
        var articles = await ArticlesAsync(vault, ct);
        var chosen = path is null
            ? [.. articles.Where(a => Under(a.Path, at)).OrderBy(a => a.Path.Value, StringComparer.Ordinal)]
            : articles.Where(a => a.Path == at).ToList() is { Count: 1 } one ? one : throw NotArticle(path);
        var union = await UnionAsync(vault, ct);
        var outcomes = await EachAsync(chosen, a => a.Path.Value, article => UpdateOneAsync(article, vault, union, ct));
        if (outcomes.Any(o => o.Refusal is null)) await RelinkAsync(vault, ct);
        return outcomes;
    }

    /// <summary>The article's languages and address, and with <paramref name="ask"/> what Wikipedia has newer; without it
    /// (her type is switched off) from the stored article alone, nothing asked and nothing newer known. Wikipedia busy or
    /// away answers from the stored article too, not kept for the hour: the bar's language, date, address and the
    /// attribution the licence asks for never hang on Wikipedia being reachable.</summary>
    public async Task<ArticleState> CheckAsync(string path, CancellationToken ct, bool ask = true)
    {
        var (vault, at) = await ArticleVaultAsync(path, ct);
        if (await notes.GetAsync(at, ct) is not { Source: { Type: NoteSources.Wikipedia } source } note) throw NotArticle(path);
        var langs = await LanguagesAsync(ct);

        if (!ask) return State(source, vault, langs, [], []);

        // By its text's version too: an update, a relink or a new main language asks afresh. What is hers (her view, her
        // right to set the main language) is read on every call.
        var key = $"wikipedia-check:{caller.User?.Id}:{vault.Id}:{vault.ToVault(at).Value}:{note.Version}";
        var now = time.GetUtcNow();
        if (cache.TryGetValue<(List<string> Newer, List<string> Gained, DateTimeOffset At)>(key, out var known) && now - known.At < CheckFor)
        {
            return State(source, vault, langs, known.Newer, known.Gained);
        }

        await PermitAsync(source.Main, vault, ct);
        var newer = new List<string>();
        List<string> gained;
        try
        {
            foreach (var (language, stored) in source.Languages)
            {
                var revisions = await RevisionsAsync(language, stored.Title, at, ct);
                if (revisions.TryGetValue(stored.Title, out var latest) && latest.Revision > stored.Revision) newer.Add(language);
            }

            // What an update would add: the vault's languages the item has now, within the cap.
            var order = Ordered(await UnionAsync(vault, ct), source.Main);
            var links = source.Item is { } item ? await SitelinksAsync(item, order, at, ct) : new Dictionary<string, string>();
            gained = [.. VaultLanguages.Capped(order, l => links.ContainsKey(l) || source.Languages.ContainsKey(l)).Where(l => !source.Languages.ContainsKey(l))];
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException)
        {
            return State(source, vault, langs, [], []);
        }

        cache.Set(key, (newer, gained, now), CheckFor);
        return State(source, vault, langs, newer, gained);
    }

    private ArticleState State(NoteSource source, VaultAccess vault, IReadOnlyList<string> langs, IEnumerable<string> newer, IEnumerable<string> gained) => new(
        source.Main, langs.FirstOrDefault(source.Languages.ContainsKey) ?? source.Main, MayMain(vault),
        InHerOrder(source.Languages.Keys, langs), InHerOrder(newer, langs), InHerOrder(gained, langs),
        ArticleConverter.ArticleUrl(source.Main, source.Languages[source.Main].Title), Stored(source));

    /// <summary>Whether the caller may set an article's main language in the vault: a maintainer (or its owner) who may
    /// write there now.</summary>
    private bool MayMain(VaultAccess vault) => vault.Level >= AccessLevel.Maintain && vault.Protected(!IsAgent).Writable;

    private static Dictionary<string, StoredLanguage> Stored(NoteSource source) =>
        source.Languages.ToDictionary(l => l.Key, l => new StoredLanguage(l.Value.Title, l.Value.At, ArticleConverter.ArticleUrl(l.Key, l.Value.Title)), StringComparer.Ordinal);

    /// <summary>An article's text in one of its stored languages as it is shown, relinked to her notes; never the stored
    /// body, which carries the infobox's properties apart from the frontmatter that shows them. Nothing is asked of Wikipedia.</summary>
    public async Task<string> TextAsync(string path, string language, CancellationToken ct)
    {
        var (vault, at) = await ArticleVaultAsync(path, ct);
        if (await notes.GetAsync(at, ct) is not { Source: { Type: NoteSources.Wikipedia } source }) throw NotArticle(path);
        if (!source.Bodies.ContainsKey(language) || !source.Languages.ContainsKey(language)) throw new WikipediaRefusedException(WikipediaRefusedException.NotArticle, $"{path} has no text in {language}.");
        return ArticleNote.Compose(source, language, ArticleNote.PathsOf(await ArticlesAsync(vault, ct, hidden: true)));
    }

    /// <summary>Makes <paramref name="language"/>, one of its stored languages, the article's main language: the one its
    /// content is in, which search snippets, <c>cat</c>, publishing and the history see (external notes design §4). A
    /// maintainer's alone; composed from the stored bodies, nothing asked of Wikipedia, as one write of the source whose
    /// version in the history names who asked.</summary>
    public async Task SetMainAsync(string path, string language, CancellationToken ct)
    {
        var (vault, at) = await ArticleVaultAsync(path, ct);
        if (await notes.GetAsync(at, ct) is not { Source.Type: NoteSources.Wikipedia }) throw NotArticle(path);
        if (vault.Level < AccessLevel.Maintain) throw new WikipediaRefusedException(WikipediaRefusedException.ReadOnly, "Only maintainers set the main language.");
        RequireWritable(vault);

        var written = await LockedAsync(vault, async () =>
        {
            if (await notes.GetAsync(at, ct) is not { Source: { Type: NoteSources.Wikipedia } source } article) throw NotArticle(path);
            if (!source.Bodies.ContainsKey(language) || !source.Languages.ContainsKey(language))
            {
                throw new WikipediaRefusedException(WikipediaRefusedException.NotStored, $"{path} has no text in {language}.");
            }

            if (article.ReadOnly.Any) throw new WikipediaRefusedException(WikipediaRefusedException.ReadOnly, $"{path} is read-only; its main language stays.");
            if (source.Main == language) return false;

            var main = source with { Main = language };
            var content = ArticleNote.Compose(main, language, ArticleNote.PathsOf(await ArticlesAsync(vault, ct, hidden: true)));
            if (TooLong(main, content, "changed") is { } tooLong) throw new WikipediaRefusedException(null, tooLong);
            var now = time.GetUtcNow().UtcDateTime;
            var message = $"Main language set to {WikipediaLanguages.Name(language)} by {(vault.Membership is null ? caller.Writer : "a member")}";
            var next = Fitted(article, NoteWriter.Next(article, content, Writer, Source, now, message: message) with { Source = main })
                ?? throw new WikipediaRefusedException(null, TooLarge(main, "changed"));
            if ((await notes.TryCommitAsync(new NoteBatch { Replaces = { (article, next) } }, Writer, Source, now, ct)).Count > 0)
            {
                throw new WikipediaRefusedException(WikipediaRefusedException.Changed, $"{path} changed meanwhile; its main language stays.");
            }

            return true;
        }, ct);

        if (written) await RelinkAsync(vault, ct);
    }

    /// <summary>One outcome for each of <paramref name="items"/>, in order: a failure of one is its outcome alone, and once
    /// Wikipedia answered 429 the rest aren't asked for but told to wait.</summary>
    private static async Task<IReadOnlyList<AddOutcome>> EachAsync<T>(IReadOnlyList<T> items, Func<T, string> name, Func<T, Task<AddOutcome>> one)
    {
        var outcomes = new List<AddOutcome>();
        WikipediaBusyException? busy = null;
        for (var i = 0; i < items.Count; i++)
        {
            if (busy is not null)
            {
                outcomes.Add(new AddOutcome(name(items[i]), null, Wait(busy)));
                continue;
            }

            try
            {
                outcomes.Add(await one(items[i]));
            }
            catch (WikipediaBusyException e)
            {
                busy = e;
                outcomes.Add(new AddOutcome(name(items[i]), null, Wait(e)));
            }
            catch (Exception e) when (e is WikipediaUnavailableException or ArticleTooComplexException or VaultReadOnlyException)
            {
                outcomes.Add(new AddOutcome(name(items[i]), null, e.Message));
            }
        }

        return outcomes;
    }

    private static string Wait(WikipediaBusyException busy) => $"Wikipedia asks us to wait; try again in {(int)Math.Ceiling(busy.RetryAfter.TotalSeconds)} s.";

    /// <summary>What an input names, as an item with its titles in her languages, or a page without an item.</summary>
    private sealed record Target(string? Item, IReadOnlyDictionary<string, string> Titles);

    /// <summary>One input added: its main language the adder's first the item has, else the vault's first it has; stored
    /// in the vault's languages it has, the main one first, at most <see cref="VaultLanguages.MaxStored"/>.</summary>
    private async Task<AddOutcome> AddOneAsync(
        string input, VaultAccess vault, VaultPath folder, IReadOnlyList<string> langs, IReadOnlyList<string> union, List<StoredNote> articles, CancellationToken ct)
    {
        var resolved = await ResolveAsync(input, langs, [.. union.Union(langs)], articles, folder, ct);
        if (resolved.Refusal is { } refusal) return new AddOutcome(input, resolved.Existing?.Path.Value, refusal);
        var target = resolved.Target!;

        var main = langs.FirstOrDefault(target.Titles.ContainsKey) ?? union.FirstOrDefault(target.Titles.ContainsKey) ?? target.Titles.Keys.First();
        var title = target.Titles[main];
        if (await FreePathAsync(folder, title, ct) is not { } path) return new AddOutcome(input, null, $"No name is free for {title} in {folder.Value}.");

        var titles = VaultLanguages.Capped(Ordered(union, main), target.Titles.ContainsKey).ToDictionary(l => l, l => target.Titles[l]);
        var fetched = await FetchAsync(titles, path, ct);
        var source = new NoteSource(
            NoteSources.Wikipedia, target.Item, fetched.ToDictionary(f => f.Key, f => f.Value.Language), main, fetched.ToDictionary(f => f.Key, f => f.Value.Body));

        // Checked again under the vault's lock: another add of the item, or of the name, may have come in meanwhile.
        return await LockedAsync(vault, async () =>
        {
            var current = await ArticlesAsync(vault, ct, hidden: true);
            if (Existing(current, target.Item, target.Titles) is { } there)
            {
                if (!articles.Contains(there)) articles.Add(there);
                return there.Hidden ? new AddOutcome(input, null, HiddenAlready) : new AddOutcome(input, there.Path.Value, $"Already in {there.Path.Value}.");
            }

            if (await FreePathAsync(folder, title, ct) is not { } free) return new AddOutcome(input, null, $"No name is free for {title} in {folder.Value}.");
            var content = ArticleNote.Compose(source, main, ArticleNote.PathsOf(current));
            if (TooLong(source, content, "added") is { } tooLong) return new AddOutcome(input, null, tooLong);

            var now = time.GetUtcNow().UtcDateTime;
            if (Fitted(null, new StoredNote(free, content, 1, Writer, now, [], Ref: Source, CreatedAt: now, Source: source)) is not { } note)
            {
                return new AddOutcome(input, null, TooLarge(source, "added"));
            }

            if ((await notes.TryCommitAsync(new NoteBatch { Creates = { note } }, Writer, Source, now, ct)).Count > 0)
            {
                return new AddOutcome(input, null, $"{free.Value} was taken meanwhile; nothing was added.");
            }

            articles.Add((await notes.GetAsync(free, ct))!);
            return new AddOutcome(input, free.Value, null);
        }, ct);
    }

    private sealed record Resolved(Target? Target, string? Refusal = null, StoredNote? Existing = null);

    /// <summary>The item (or page) an input names and its titles in <paramref name="wanted"/>, or why there is none; a
    /// title is looked for in her languages. An item already in the vault, by its id or by a title of one of its
    /// languages, is named, not asked for further.</summary>
    private async Task<Resolved> ResolveAsync(
        string input, IReadOnlyList<string> langs, IReadOnlyList<string> wanted, List<StoredNote> articles, VaultPath folder, CancellationToken ct)
    {
        WikiPage? page = null;
        switch (WikipediaInput.Parse(input))
        {
            case null:
                return new Resolved(null, "This isn't a link to a Wikipedia article, a title or a Wikidata id.");
            case WikipediaInput.Item { Id: var id }:
                if (Existing(articles, id, new Dictionary<string, string>()) is { } there) return Already(there);
                var links = await SitelinksAsync(id, wanted, folder, ct);
                return links.Count == 0 ? new Resolved(null, $"{id} has no Wikipedia article in your languages.") : new Resolved(new Target(id, links));
            case WikipediaInput.Article { Language: var language, Title: var title }:
                page = (await PagesAsync(language, [title], folder, ct))[0];
                if (page.Missing) return new Resolved(null, $"The {language} Wikipedia has no article {title}.");
                break;
            case WikipediaInput.Title { Text: var text }:
                foreach (var lang in langs)
                {
                    page = (await PagesAsync(lang, [text], folder, ct))[0];
                    if (!page.Missing) break;
                }

                if (page is null || page.Missing) return new Resolved(null, $"No article is called {text} in your languages.");
                break;
        }

        var own = new Dictionary<string, string> { [page!.Language] = page.Title };
        if (Existing(articles, page.Item, own) is { } found) return Already(found);
        if (page.Item is not { } item) return new Resolved(new Target(null, own));
        var titles = await SitelinksAsync(item, wanted, folder, ct);
        return new Resolved(new Target(item, titles.Count > 0 ? titles : own));
    }

    /// <summary>One item, one note, also where the note is hidden from the agent (ADR 0148): then without its path, so
    /// nothing of it is told.</summary>
    private static Resolved Already(StoredNote there) => there.Hidden ? new(null, HiddenAlready) : new(null, $"Already in {there.Path.Value}.", there);

    private const string HiddenAlready = "This article is already in the vault.";

    /// <summary>The article of <paramref name="item"/>, or of one of <paramref name="titles"/>: one item, one note.</summary>
    private static StoredNote? Existing(List<StoredNote> articles, string? item, IReadOnlyDictionary<string, string> titles) =>
        articles.FirstOrDefault(a => (item is not null && a.Source!.Item == item)
            || titles.Any(t => a.Source!.Languages.TryGetValue(t.Key, out var stored) && stored.Title == t.Value));

    /// <summary>Each language's article, converted, in the order given; logged under <paramref name="path"/>.</summary>
    private async Task<Dictionary<string, (SourceLanguage Language, string Body)>> FetchAsync(IReadOnlyDictionary<string, string> titles, VaultPath path, CancellationToken ct)
    {
        var fetched = new Dictionary<string, (SourceLanguage, string)>(StringComparer.Ordinal);
        foreach (var (language, title) in titles)
        {
            var article = await ArticleAsync(language, title, path, ct);
            var converted = await ArticleConverter.ConvertAsync(article.Html, language, ct);
            fetched[language] = (new SourceLanguage(article.Title, article.Revision, article.At), ArticleNote.Canonical(converted));
        }

        return fetched;
    }

    /// <summary>The first free note path in <paramref name="folder"/> for <paramref name="title"/>: the plain title, then
    /// the title as on Wikipedia, then numbered.</summary>
    private async Task<VaultPath?> FreePathAsync(VaultPath folder, string title, CancellationToken ct)
    {
        var names = new List<string> { ArticleText.Plain(title), title };
        names.AddRange(Enumerable.Range(2, MaxNames).Select(n => $"{title} ({n})"));
        foreach (var name in names.Distinct(StringComparer.Ordinal))
        {
            var path = folder.Child(ArticleText.FileName(name) + ".md");
            if (NoteNames.Problem(path) is null && await notes.GetForUpkeepAsync(path, ct) is null && (await notes.ListNotesUnderAsync(path, ct)).Count == 0) return path;
        }

        return null;
    }

    private static string? TooLong(NoteSource source, string content, string done) =>
        Encoding.UTF8.GetByteCount(content) > NoteWriter.MaxBytes || source.Bodies.Values.Any(b => Encoding.UTF8.GetByteCount(b) > NoteWriter.MaxBytes)
            || source.Bodies.Values.Sum(b => (long)Encoding.UTF8.GetByteCount(b)) > MaxSourceBytes
            ? $"{source.Languages[source.Main].Title} is longer than a note may be ({NoteWriter.MaxBytes} bytes, 1 MiB); nothing was {done}."
            : null;

    private static string TooLarge(NoteSource source, string done) =>
        $"{source.Languages[source.Main].Title} in all its languages is more than one note can keep; nothing was {done}. Fewer languages may fit.";

    /// <summary><paramref name="next"/>, the source's write after <paramref name="current"/> (null: a new note), with its
    /// oldest earlier states left out as far as it takes to keep it within <see cref="MaxSealedBytes"/> as sealed, with the
    /// authorship the store will give it; null if the state alone doesn't fit. Wikipedia's page history keeps them.</summary>
    internal static StoredNote? Fitted(StoredNote? current, StoredNote next)
    {
        var sized = next with { Authorship = Authorship.After(current, next) };
        while (Payload.Bytes(sized) > MaxSealedBytes)
        {
            if (sized.History.Count == 0) return null;
            sized = sized with { History = [.. sized.History.SkipLast(1)] };
        }

        return next with { History = sized.History };
    }

    /// <summary>One article updated in the vault's languages (<paramref name="union"/>): its main language kept, also
    /// when no one reads it any more, and those of the union it has, within the cap; a stored language no one reads any
    /// more goes, one Wikipedia lost keeps its last copy.</summary>
    private async Task<AddOutcome> UpdateOneAsync(StoredNote article, VaultAccess vault, IReadOnlyList<string> union, CancellationToken ct)
    {
        var path = article.Path;

        // Her read-only mark binds the source too (ADR 0147): nothing is asked for an article that can't be written.
        if (article.ReadOnly.Any) return new AddOutcome(path.Value, null, $"{path.Value} is read-only; it wasn't updated.");
        var source = article.Source!;
        var mainTitle = source.Languages[source.Main].Title;

        // An article without an item is joined to its item once Wikipedia has linked it (§4.2).
        var item = source.Item;
        if (item is null && (await PagesAsync(source.Main, [mainTitle], path, ct))[0] is { Missing: false } page) item = page.Item;
        var order = Ordered(union, source.Main);
        var stored = source.Languages.ToDictionary(l => l.Key, l => l.Value.Title);
        // Only the languages it may keep are asked for: a language no one reads any more costs no request.
        var titles = item is not null ? await SitelinksAsync(item, order, path, ct) : stored;
        // An item merged into another answers with no sitelinks under its old id: the stored titles still find the article.
        if (titles.Count == 0) titles = stored;

        var there = new Dictionary<string, (string Title, long Revision)>(StringComparer.Ordinal);
        foreach (var (language, title) in titles.Where(t => order.Contains(t.Key)))
        {
            if ((await RevisionsAsync(language, title, path, ct)).TryGetValue(title, out var latest)) there[language] = (title, latest.Revision);
        }

        if (there.Count == 0) return new AddOutcome(path.Value, null, $"{mainTitle} is no longer on Wikipedia; the last copy stays.");

        var codes = VaultLanguages.Capped(order, l => there.ContainsKey(l) || source.Languages.ContainsKey(l));
        var stale = codes.Where(l => there.TryGetValue(l, out var now) && (source.Languages.GetValueOrDefault(l) is not { } kept || (kept.Title, kept.Revision) != now))
            .ToDictionary(l => l, l => there[l].Title);

        var fetched = await FetchAsync(stale, path, ct);
        var updated = new NoteSource(
            NoteSources.Wikipedia, item, codes.ToDictionary(l => l, l => fetched.TryGetValue(l, out var f) ? f.Language : source.Languages[l]),
            source.Main, codes.ToDictionary(l => l, l => fetched.TryGetValue(l, out var f) ? f.Body : source.Bodies[l]));
        if (fetched.Count == 0 && item == source.Item && codes.Count == source.Languages.Count && codes.All(source.Languages.ContainsKey))
        {
            return new AddOutcome(path.Value, path.Value, null, Unchanged: true);
        }

        return await LockedAsync(vault, async () =>
        {
            // The update was built from the state read before the fetches: if another writer (an update, a new main
            // language) changed it since, theirs stands and this one is refused, as the store would refuse it.
            if (await notes.GetAsync(path, ct) is not { Source.Type: NoteSources.Wikipedia } now)
            {
                return new AddOutcome(path.Value, null, $"{path.Value} was moved or removed meanwhile; nothing was updated.");
            }

            if (now.Version != article.Version) return new AddOutcome(path.Value, null, $"{path.Value} changed meanwhile; nothing was updated.");
            var content = ArticleNote.Compose(updated, updated.Main, ArticleNote.PathsOf(await ArticlesAsync(vault, ct, hidden: true)));
            if (TooLong(updated, content, "changed") is { } tooLong) return new AddOutcome(path.Value, null, tooLong);
            var at = time.GetUtcNow().UtcDateTime;
            if (Fitted(now, NoteWriter.Next(now, content, Writer, Source, at) with { Source = updated }) is not { } next)
            {
                return new AddOutcome(path.Value, null, TooLarge(updated, "changed"));
            }

            if ((await notes.TryCommitAsync(new NoteBatch { Replaces = { (now, next) } }, Writer, Source, at, ct)).Count > 0)
            {
                return new AddOutcome(path.Value, null, $"{path.Value} changed meanwhile; nothing was updated.");
            }

            return new AddOutcome(path.Value, path.Value, null);
        }, ct);
    }

    /// <summary>The articles of the vault <paramref name="vaultId"/> relinked, whatever its kind, after one of them went to
    /// the trash, came back or was copied there (<see cref="EncryptedNoteStore.RelinkArticles"/>); nothing if the caller
    /// hasn't it open. Nothing is asked of Wikipedia.</summary>
    public async Task RelinkAsync(string vaultId, CancellationToken ct)
    {
        if ((await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Id == vaultId) is { } vault) await RelinkAsync(vault, ct);
    }

    /// <summary>Every article's content composed afresh from its canonical text in its main language, its links pointing
    /// at the articles now in the vault; only what changed is written, in one batch, by the source. Her own notes are never
    /// touched, nor an article she marked read-only. A batch that meets another writer's change is built afresh once; false
    /// if it still can't be written.</summary>
    private Task<bool> RelinkAsync(VaultAccess vault, CancellationToken ct) => LockedAsync(vault, async () =>
    {
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var batch = await RelinkBatchAsync(vault, ct);
            if (batch.Replaces.Count == 0 || (await notes.TryCommitAsync(batch, Writer, Source, time.GetUtcNow().UtcDateTime, ct)).Count == 0) return true;
        }

        return false;
    }, ct);

    private async Task<NoteBatch> RelinkBatchAsync(VaultAccess vault, CancellationToken ct)
    {
        // Links point at every article, also one hidden from an agent, so that an agent's pass and hers agree; only what
        // the caller may write is written.
        var articles = await ArticlesAsync(vault, ct, hidden: true);
        var pathFor = ArticleNote.PathsOf(articles);
        var now = time.GetUtcNow().UtcDateTime;
        var batch = new NoteBatch();
        foreach (var article in articles.Where(a => !a.Hidden && !a.ReadOnly.Any))
        {
            var content = ArticleNote.Compose(article.Source!, article.Source!.Main, pathFor);
            if (content == article.Content) continue;
            // One that wouldn't fit any more stays as it is, its links as they were.
            if (Fitted(article, NoteWriter.Next(article, content, Writer, Source, now)) is { } next) batch.Replaces.Add((article, next));
        }

        return batch;
    }

    private static async Task<T> LockedAsync<T>(VaultAccess vault, Func<Task<T>> write, CancellationToken ct)
    {
        var gate = Writing.GetOrAdd(vault.Id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            return await write();
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>One row per item (or page without one), in the order first found; its languages are hers it has, in her
    /// order, then any other a hit was in.</summary>
    private async Task<IReadOnlyList<SearchRow>> RowsAsync(
        IReadOnlyList<(string Language, string Title, string? Description)> hits, VaultAccess? vault, IReadOnlyList<string> langs, CancellationToken ct)
    {
        var found = new List<(int Order, WikiPage Page, string? Description)>();
        foreach (var group in hits.Select((h, i) => (Hit: h, Order: i)).GroupBy(h => h.Hit.Language))
        {
            var resolved = await PagesAsync(group.Key, [.. group.Select(h => h.Hit.Title)], Root(vault), ct);
            found.AddRange(resolved.Zip(group, (p, h) => (h.Order, p, h.Hit.Description)).Where(p => !p.p.Missing));
        }

        var pages = found.OrderBy(p => p.Order).Select(p => (p.Page, p.Description)).ToList();
        var items = pages.Select(p => p.Page.Item).OfType<string>().Distinct().ToList();
        var sitelinks = items.Count == 0 ? new Dictionary<string, IReadOnlyDictionary<string, string>>()
            : await LoggedAsync(Root(vault), [Api(null, "/w/api.php")], () => client.SitelinksAsync(items, langs, ct), ct, Batches(items));
        var articles = vault is null ? [] : await ArticlesAsync(vault, ct);

        var rows = new List<SearchRow>();
        foreach (var row in pages.GroupBy(p => p.Page.Item ?? $"{p.Page.Language}:{p.Page.Title}"))
        {
            var first = row.First().Page;
            var titles = first.Item is { } item && sitelinks.TryGetValue(item, out var links) ? new Dictionary<string, string>(links) : new Dictionary<string, string>();
            foreach (var (page, _) in row) titles.TryAdd(page.Language, page.Title);
            var described = row.Where(p => p.Description is not null).GroupBy(p => (p.Page.Language, p.Page.Title)).ToDictionary(g => g.Key, g => g.First().Description);
            var rowLanguages = InHerOrder(titles.Keys, langs).Select(l => new RowLanguage(l, titles[l], described.GetValueOrDefault((l, titles[l])))).ToList();
            rows.Add(new SearchRow(first.Item, rowLanguages, row.Any(p => p.Page.Disambiguation), Existing(articles, first.Item, titles)?.Path.Value));
        }

        return rows;
    }

    // ----- The vault of a folder or an article, and her languages

    /// <summary>The vault <paramref name="path"/> lies in, as the caller has it open, and the path; null if it names none.</summary>
    private async Task<(VaultAccess Vault, VaultPath At)?> LocateAsync(string path, CancellationToken ct) =>
        VaultPath.TryParse(path, out var at) && !at.IsRoot && (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == at.Vault) is { } vault
            ? (vault, at)
            : null;

    /// <summary>The vault a search names "already in" for and logs an agent's requests in: the folder's; an agent's without
    /// one, the first vault it has, since without curl's key a fetch log entry needs a vault.</summary>
    private async Task<VaultAccess?> SearchedAsync(string? folder, CancellationToken ct) =>
        folder is not null ? (await FolderAsync(folder, ct)).Vault : IsAgent ? (await caller.OpenVaultsAsync(ct)).FirstOrDefault() : null;

    /// <summary>A folder, or the top, of a vault she has; never a note.</summary>
    private async Task<(VaultAccess Vault, VaultPath At)> FolderAsync(string folder, CancellationToken ct)
    {
        if (await LocateAsync(folder, ct) is not { } found)
        {
            throw new WikipediaRefusedException(WikipediaRefusedException.NotFolder, $"{folder} isn't a folder of a vault you have.");
        }

        if (await notes.GetForUpkeepAsync(found.At, ct) is not null)
        {
            throw new WikipediaRefusedException(WikipediaRefusedException.NotFolder, $"{found.At.Value} is a note, not a folder; articles are added to a folder.");
        }

        return found;
    }

    private async Task<(VaultAccess Vault, VaultPath At)> ArticleVaultAsync(string path, CancellationToken ct) =>
        await LocateAsync(path, ct) ?? throw NotArticle(path);

    /// <summary>Whether <paramref name="path"/> lies under <paramref name="folder"/>, at any depth.</summary>
    private static bool Under(VaultPath path, VaultPath folder) => path.Value.StartsWith(folder.Value + "/", StringComparison.Ordinal);

    /// <summary>A vault she (or its state) made read-only refuses before anything is asked: an agent's requests and log
    /// entries aren't spent on what can't be written.</summary>
    private void RequireWritable(VaultAccess vault)
    {
        var access = vault.Protected(!IsAgent);
        if (access.Writable) return;
        throw new WikipediaRefusedException(
            WikipediaRefusedException.ReadOnly, $"Nothing was changed: {VaultAccess.ReadOnlySentence(access.ReadOnlyCode ?? "", access.Name, access.ProtectedBy)}.");
    }

    private static VaultPath? Root(VaultAccess? vault) => vault is null ? null : VaultPath.Root.Child(vault.Name);

    private static WikipediaRefusedException NotArticle(string path) =>
        new(WikipediaRefusedException.NotArticle, $"{path} isn't a Wikipedia article.");

    /// <summary>The articles of the vault, the notes with a source; her own notes aren't among them. With
    /// <paramref name="hidden"/>, also those hidden from an agent (ADR 0148), read as the system's upkeep and marked
    /// <see cref="StoredNote.Hidden"/>: for one item one note and for the links, never to be shown or written.</summary>
    private async Task<List<StoredNote>> ArticlesAsync(VaultAccess vault, CancellationToken ct, bool hidden = false)
    {
        var root = VaultPath.Root.Child(vault.Name);
        var articles = new List<StoredNote>();
        foreach (var path in await notes.ListNotesUnderAsync(root, ct))
        {
            if (await notes.GetAsync(path, ct) is { Source.Type: NoteSources.Wikipedia } article) articles.Add(article);
        }

        if (!hidden) return articles;
        foreach (var path in await notes.HiddenAsync(root, ct))
        {
            if (await notes.GetForUpkeepAsync(path, ct) is { Source.Type: NoteSources.Wikipedia } article) articles.Add(article);
        }

        return articles;
    }

    /// <summary>Her languages, or English while she hasn't chosen (the web app proposes hers and saves them).</summary>
    public async Task<IReadOnlyList<string>> LanguagesAsync(CancellationToken ct) =>
        caller.User is { } user && await languages.ReadAsync(user.Id, ct) is { Count: > 0 } chosen ? chosen : ["en"];

    /// <summary>The languages of the vault's people in their order (<see cref="VaultLanguages.ForAsync"/>), without a main
    /// language: each article puts its own first (<see cref="Ordered"/>). The owner's id is the caller's for a vault
    /// without one, the dev token's.</summary>
    private Task<IReadOnlyList<string>> UnionAsync(VaultAccess vault, CancellationToken ct) =>
        vaultLanguages.ForAsync(vault.Id, vault.Vault.Owner ?? caller.User?.Id ?? "", ct);

    private static List<string> Ordered(IReadOnlyList<string> union, string main) => [.. union.Prepend(main).Distinct(StringComparer.Ordinal)];

    private static List<string> InHerOrder(IEnumerable<string> codes, IReadOnlyList<string> langs)
    {
        var list = codes.Distinct(StringComparer.Ordinal).ToList();
        return [.. list.OrderBy(c => langs.Contains(c) ? langs.ToList().IndexOf(c) : langs.Count + list.IndexOf(c))];
    }

    // ----- Asking Wikipedia, as the caller may and with the fetch log

    /// <summary>An agent asks only with "May fetch from the web" (ADR 0060), refused with Fetcher's sentence, which links
    /// to the switch; the refusal is logged as a fetch's is. Her session asks freely.</summary>
    private async Task PermitAsync(string language, VaultAccess? vault, CancellationToken ct)
    {
        if (!IsAgent) return;
        var url = Api(language, "/");
        if (await fetcher.PermissionAsync(url, ct) is not { } refused) return;
        await log.RecordAsync(caller, new FetchRequest(url, null, Root(vault)), refused, null, TimeSpan.Zero, CancellationToken.None);
        throw new WikipediaRefusedException(refused.Refusal!, refused.Message!);
    }

    private Task<IReadOnlyList<WikiPage>> PagesAsync(string language, IReadOnlyList<string> titles, VaultPath? target, CancellationToken ct) =>
        LoggedAsync(target, [Api(language, "/w/api.php")], () => client.PagesAsync(language, titles, ct), ct, Batches(titles.Where(t => t.Length > 0 && !t.Contains('|'))));

    private async Task<IReadOnlyDictionary<string, string>> SitelinksAsync(string item, IReadOnlyList<string> langs, VaultPath? target, CancellationToken ct) =>
        (await LoggedAsync(target, [Api(null, "/w/api.php")], () => client.SitelinksAsync([item], langs, ct), ct))[item];

    private Task<IReadOnlyDictionary<string, (long Revision, DateTime At)>> RevisionsAsync(string language, string title, VaultPath? target, CancellationToken ct) =>
        LoggedAsync(target, [Api(language, "/w/api.php")], () => client.RevisionsAsync(language, [title], ct), ct);

    /// <summary>The article's two requests, its revision and its HTML, logged by the API's address and the article's.</summary>
    private Task<WikiArticle> ArticleAsync(string language, string title, VaultPath? target, CancellationToken ct) =>
        LoggedAsync(target, [Api(language, "/w/api.php"), new Uri(ArticleConverter.ArticleUrl(language, title))], () => client.ArticleAsync(language, title, ct), ct);

    /// <summary>A fixed address of Wikipedia's (or, for no language, Wikidata's) API, for the log and the permission's
    /// link; the client builds the requests themselves.</summary>
    private static Uri Api(string? language, string path) =>
        new($"https://{(language is null ? WikipediaClient.WikidataHost : $"{language}.wikipedia.org")}{path}");

    private static int Batches<T>(IEnumerable<T> values) => (values.Distinct().Count() + WikipediaClient.BatchSize - 1) / WikipediaClient.BatchSize;

    /// <summary>A call to the client; an agent's counts against curl's limits and has an entry in the fetch log for each
    /// request it makes (each of <paramref name="urls"/>, <paramref name="times"/> over), with how it ended. Beyond the
    /// limits nothing is asked: the article's outcome says why. The fetch log keeps no query string.</summary>
    private async Task<T> LoggedAsync<T>(VaultPath? target, IReadOnlyList<Uri> urls, Func<Task<T>> call, CancellationToken ct, int times = 1)
    {
        if (!IsAgent) return await call();
        var userId = caller.User!.Id;
        if (limits.TryEnter(userId, urls.Count * times) is { } busy)
        {
            var sentence = char.ToUpperInvariant(busy[0]) + busy[1..] + ".";
            await log.RecordAsync(caller, new FetchRequest(urls[0], null, target), FetchResult.Refused(FetchRefusals.RateLimited, sentence), null, TimeSpan.Zero, CancellationToken.None);
            throw new WikipediaUnavailableException(sentence);
        }

        try
        {
            return await LoggedCallAsync(target, urls, call, ct, times);
        }
        finally
        {
            limits.Leave(userId);
        }
    }

    private async Task<T> LoggedCallAsync<T>(VaultPath? target, IReadOnlyList<Uri> urls, Func<Task<T>> call, CancellationToken ct, int times)
    {
        var started = time.GetTimestamp();
        // Whatever ends it other than below is logged as a failure, never as an answer.
        var result = FetchResult.Refused(FetchRefusals.Unreachable, "");
        try
        {
            var answer = await call();
            result = FetchResult.Answer(200, "OK", ReadOnlyMemory<byte>.Empty);
            return answer;
        }
        catch (WikipediaBusyException)
        {
            result = FetchResult.Answer(429, "Too Many Requests", ReadOnlyMemory<byte>.Empty);
            throw;
        }
        catch (WikipediaUnavailableException e)
        {
            result = FetchResult.Refused(FetchRefusals.Unreachable, e.Message);
            throw;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            result = FetchResult.Refused(FetchRefusals.Cancelled, "");
            throw;
        }
        finally
        {
            for (var i = 0; i < times; i++)
            {
                foreach (var url in urls) await log.RecordAsync(caller, new FetchRequest(url, null, target), result, null, time.GetElapsedTime(started), CancellationToken.None);
            }
        }
    }
}
