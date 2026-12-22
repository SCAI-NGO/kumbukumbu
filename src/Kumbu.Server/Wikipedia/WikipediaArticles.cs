// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Collections.Concurrent;
using System.Text.Json.Serialization;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Skills;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Proposals;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Wikipedia;

/// <summary>A language a search row's item has: its title there and, where a search or a disambiguation page gave one,
/// Wikipedia's short description.</summary>
public sealed record RowLanguage(string Language, string Title, string? Description);

/// <summary>One item found (or one page without an item), in her languages first. <see cref="Already"/>: the path, in the
/// caller's view, of the article of it already in the vault of the folder searched for.</summary>
public sealed record SearchRow(string? Item, IReadOnlyList<RowLanguage> Languages, bool Disambiguation, string? Already);

/// <summary>What became of one input of an add, or one article of an update: the article's path in the caller's view,
/// and a sentence when nothing was written (the path then names the article already there, if any). <see cref="Code"/>:
/// <c>rate_limited</c> for an agent's input its limit stopped; <see cref="Proposal"/>, the agent's proposal the article
/// waits in for its person's approval (ADR 0171), nothing written yet, the path where it would go. Both for the shell alone.</summary>
public sealed record AddOutcome(string Input, string? Path, string? Refusal, bool Unchanged = false)
{
    [JsonIgnore]
    public string? Code { get; init; }

    [JsonIgnore]
    public string? Proposal { get; init; }

    /// <summary>The pictures the article keeps stored, and those of its Commons images that stay links (external note
    /// images design §6); <see cref="OutOfSpace"/>: some of them didn't fit the vault owner's storage. For the shell alone.</summary>
    [JsonIgnore]
    public int Images { get; init; }

    [JsonIgnore]
    public int ImagesLeft { get; init; }

    [JsonIgnore]
    public bool OutOfSpace { get; init; }

    /// <summary>Whether Wikidata couldn't be asked for the article's facts, or its caller's limit was reached: the next update
    /// asks again. For the shell alone.</summary>
    [JsonIgnore]
    public bool FactsMissed { get; init; }
}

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

/// <summary>Why nothing was asked or written; <see cref="Code"/> tells which: no folder of a vault she has, no article
/// there, a vault she may not write (or a main language she may not set), a change meanwhile, Wikipedia switched off on
/// the server, a language the article has no text in, a main language that would make the note too long or too large, or
/// an agent's limit reached.</summary>
public sealed class WikipediaRefusedException(string code, string message) : Exception(message)
{
    public const string NotFolder = "not-a-folder";
    public const string NotArticle = "not-an-article";
    public const string ReadOnly = "read-only";
    public const string Changed = "changed-meanwhile";
    public const string SwitchedOff = "switched-off";
    public const string NotStored = "not-stored";
    public const string TooLarge = "too-large";
    public const string RateLimited = FetchRefusals.RateLimited;
    public const string NotForSkills = Refusals.NotForSkills;

    /// <summary>The refusal of an add or an update while <c>KUMBU_WIKIPEDIA</c> is off (external notes design §5.4).</summary>
    public static WikipediaRefusedException Off() =>
        new(SwitchedOff, "Wikipedia is switched off on this server; articles stay readable but can't be added or updated.");

    public string Code { get; } = code;
}

/// <summary>
/// Wikipedia articles, external notes in any vault (mount vaults design §4 to §6, external notes design §3 and §4): search
/// in her languages, add by search row, link, title or id to a folder she may write as one note per Wikidata item and
/// vault, stored in the languages of the vault's people (<see cref="VaultLanguages"/>), update by hand, set the main
/// language, check for newer revisions, and relink a vault after each change. Each
/// article is written by the source alone (<see cref="WriterRef.ForSource"/>), in one batch, so an article is never half
/// written; a failure of one article leaves the others to go on, and a 429 stops the asking and tells the rest to wait.
/// An agent may do here what it may write in the vault, with no "May fetch from the web" and no fetch log; its requests
/// count against a limit of their own, apart from curl's (external notes design §7). Her own session has none. Where its
/// change needs a person's approval (a shared vault she doesn't trust, ADR 0171), an add or update is fetched at once and
/// waits in the agent's proposal; approved, the source writes it (<see cref="ApplyProposedAsync"/>).
/// </summary>
public sealed partial class WikipediaArticles(
    WikipediaClient client, EncryptedNoteStore notes, WikipediaLanguagesSetting languages, VaultLanguages vaultLanguages,
    [FromKeyedServices(WikipediaArticles.Limits)] FetchLimits limits, [FromKeyedServices(WikipediaArticles.SessionLimits)] FetchLimits sessionLimits,
    RequestCaller caller, TimeProvider time, IMemoryCache cache,
    Proposals.Proposals proposals, Accounts.StorageQuota? quota = null)
{
    /// <summary>The key of the agents' own <see cref="FetchLimits"/>: curl's defaults, its own counters.</summary>
    public const string Limits = "external";

    /// <summary>The key of the people's sessions' own <see cref="FetchLimits"/>, more generous than the agents' (<see
    /// cref="SessionsPerHour"/>, <see cref="SessionsAtOnce"/> at once, so a search beside an add in two languages still goes): one account can't hold Wikipedia or Zotero up for everyone else.</summary>
    public const string SessionLimits = "external-sessions";

    public const int SessionsPerHour = 600;

    public const int SessionsAtOnce = 4;

    /// <summary>Whether this request of her session has been counted: she searches as she types, and an add brings its
    /// languages and pictures, so a session counts what she asks, not what that leads to; her agents count every request.</summary>
    private int _counted;

    /// <summary>How long a check (<see cref="CheckAsync"/>) of one article's state stands.</summary>
    public static readonly TimeSpan CheckFor = TimeSpan.FromHours(1);

    private static readonly TimeSpan FactsFor = TimeSpan.FromDays(1);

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
        query = query.Trim();
        if (query.Length == 0) return [];

        var hits = new List<(string Language, string Title, string? Description)>();
        foreach (var language in langs)
        {
            var found = await LimitedAsync(() => client.SearchAsync(language, query, ct));
            hits.AddRange(found.Select(h => (h.Language, h.Title, h.Description)));
        }

        return await RowsAsync(hits, vault, langs, ct);
    }

    public async Task<IReadOnlyList<SearchRow>> MeaningsAsync(string language, string disambiguationTitle, string? folder, CancellationToken ct)
    {
        if (!WikipediaLanguages.IsKnown(language)) throw new ArgumentException("Not a Wikipedia language.", nameof(language));
        var vault = await SearchedAsync(folder, ct);
        var langs = await LanguagesAsync(ct);

        var page = (await PagesAsync(language, [disambiguationTitle], ct))[0];
        if (page.Missing) return [];
        var article = await ArticleAsync(language, page.Title, ct);
        var converted = await ArticleConverter.ConvertAsync(article.Html, language, article.Title, ct);
        var meanings = ArticleText.Meanings(converted.Body, language).Take(MaxMeanings).Select(m => (language, m.Title, m.Description)).ToList();
        return await RowsAsync(meanings, vault, langs, ct);
    }

    /// <summary>Adds each input to <paramref name="folder"/>, a folder or the top of a vault she may write.</summary>
    public async Task<IReadOnlyList<AddOutcome>> AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct)
    {
        var (vault, at) = await FolderAsync(folder, ct);
        RequireWritable(vault, proposable: true);
        var langs = await LanguagesAsync(ct);
        var union = await UnionAsync(vault, ct);
        var articles = await ArticlesAsync(vault, ct, hidden: true);
        var pending = Proposing(vault) ? await AgentProposals.PendingAsync(proposals, caller, vault, ct) : [];
        var outcomes = await EachAsync(inputs, i => i, input => AddOneAsync(input, vault, at, langs, union, articles, pending, ct));

        // A conflict left is someone's move meanwhile; the next pass catches up, and the adds stand.
        if (outcomes.Any(Written)) await RelinkAsync(vault, ct);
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

        RequireWritable(vault, proposable: true);
        var articles = await ArticlesAsync(vault, ct);
        var chosen = path is null
            ? [.. articles.Where(a => Under(a.Path, at)).OrderBy(a => a.Path.Value, StringComparer.Ordinal)]
            : articles.Where(a => a.Path == at).ToList() is { Count: 1 } one ? one : throw NotArticle(path);
        var union = await UnionAsync(vault, ct);
        var outcomes = await EachAsync(chosen, a => a.Path.Value, article => UpdateOneAsync(article, vault, union, ct));
        if (outcomes.Any(Written)) await RelinkAsync(vault, ct);
        return outcomes;
    }

    /// <summary>A proposal's outcome, counting the pictures it records and saying whether its facts are missing.</summary>
    private static AddOutcome Proposed(Pictures pictures, bool missed, AddOutcome outcome) =>
        outcome.Proposal is null ? outcome : pictures.Told(outcome with { FactsMissed = missed });

    private static bool Written(AddOutcome outcome) => outcome.Refusal is null && outcome.Proposal is null;

    /// <summary>
    /// Writes an article an agent's approved proposal holds (ADR 0171, external notes design §7), as the source, its
    /// history naming who asked (<paramref name="askedBy"/>): a new one only while its path is free and the vault hasn't
    /// its item yet, an update only onto the version it was fetched for. Its links are composed afresh; of Wikimedia only
    /// the pictures it records are asked, and stored while Commons has them as recorded (external note images design §6).
    /// False if it can't be written so; whoever applies the proposal says so.
    /// </summary>
    public async Task<bool> ApplyProposedAsync(VaultAccess vault, SealedProposalNote note, string askedBy, CancellationToken ct)
    {
        var proposed = note.Source ?? throw new ArgumentException("Not an external note's proposal", nameof(note));
        var at = vault.ToCaller(AgentProposals.ParsePath(note.Path));

        // Its pictures are fetched now, before the lock, as the agent recorded them: one Commons has changed since stays
        // a link. One the note keeps unchanged isn't fetched again.
        var before = note.BaseVersion is null ? null : await notes.GetAsync(at, ct);
        var stored = await StoredAsync(at, before?.Source?.Images, ct);
        var sha1s = (proposed.Images ?? NoImages).ToDictionary(i => i.Key, i => i.Value.Sha1, StringComparer.Ordinal);
        var pictures = await PicturesAsync(proposed with { Images = null }, stored, vault, fetch: true, ct, sha1s);
        var written = await LockedAsync(vault, async () =>
        {
            var articles = await ArticlesAsync(vault, ct, hidden: true);
            StoredNote? current = null;
            if (note.BaseVersion is null)
            {
                if (Existing(articles, proposed.Item, Titles(proposed)) is not null) return false;
                if (await notes.GetForUpkeepAsync(at, ct) is not null || (await notes.ListNotesUnderAsync(at, ct)).Count > 0) return false;
            }
            else if ((current = await notes.GetAsync(at, ct)) is not { Source.Type: NoteSources.Wikipedia } || note.IsStale(current)
                || current.Version != before?.Version || current.ReadOnly.Any)
            {
                return false;
            }

            var message = $"{(current is null ? "Added" : "Updated")} by {askedBy}";
            while (true)
            {
                var source = proposed with { Images = pictures.Stored };
                var content = ArticleNote.Compose(source, source.Main, ArticleNote.PathsOf(articles), at);
                var now = time.GetUtcNow().UtcDateTime;
                var next = current is null
                    ? Fitted(null, new StoredNote(at, content, 1, Writer, now, [], Ref: Source, Message: message, CreatedAt: now, Source: source))
                    : Fitted(current, NoteWriter.Next(current, content, Writer, Source, now, message: message) with { Source = source });
                if (next is null) return false;
                var batch = new NoteBatch();
                if (current is null) batch.Creates.Add(next);
                else batch.Replaces.Add((current, next));
                await AddPicturesAsync(batch, at, stored, pictures, now, ct);
                try
                {
                    return (await notes.TryCommitAsync(batch, Writer, Source, now, ct)).Count == 0;
                }
                catch (QuotaExceededException) when (pictures.Put.Count > 0)
                {
                    pictures = pictures.Kept(stored);
                }
            }
        }, ct);

        if (written) await RelinkAsync(vault, ct);
        return written;
    }

    /// <summary>Whether the vault has, as it is now, an article of the item a source's record is of, by its id or by a
    /// title of one of its languages: a proposed new one can't be added there any more.</summary>
    internal async Task<Func<NoteSource, bool>> HoldsAsync(VaultAccess vault, CancellationToken ct)
    {
        var articles = await ArticlesAsync(vault, ct, hidden: true);
        return source => Existing(articles, source.Item, Titles(source)) is not null;
    }

    private static Dictionary<string, string> Titles(NoteSource source) => source.Languages.ToDictionary(l => l.Key, l => l.Value.Title, StringComparer.Ordinal);

    /// <summary>Whether an agent's change in the vault waits for its person's approval (ADR 0171), as a note's write does:
    /// a shared vault whose people she doesn't trust.</summary>
    private bool Proposing(VaultAccess vault) => caller.IsAgent && vault.ReadOnlyCode == Refusals.NeedsApproval;

    /// <summary>An article fetched for an agent whose change needs approval, put into its proposal for the vault.</summary>
    private async Task<AddOutcome> ProposeAsync(
        string input, VaultAccess vault, VaultPath path, SealedProposalNote note, Func<IReadOnlyList<SealedProposalNote>, string?> refuse, CancellationToken ct)
    {
        var (id, refusal) = await AgentProposals.ProposeSourceAsync(proposals, caller, vault, note, refuse, ct);
        return refusal is not null ? new AddOutcome(input, null, refusal) : new AddOutcome(input, path.Value, null) { Proposal = id };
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

        // By its texts' version too: an update, a relink or a new main language asks afresh. What is hers (her view, her
        // right to set the main language) is read on every call.
        var key = $"wikipedia-check:{caller.User?.Id}:{vault.Id}:{vault.ToVault(at).Value}:{ArticleNote.FullVersion(note)}";
        var now = time.GetUtcNow();
        if (cache.TryGetValue<(List<string> Newer, List<string> Gained, DateTimeOffset At)>(key, out var known) && now - known.At < CheckFor)
        {
            return State(source, vault, langs, known.Newer, known.Gained);
        }

        var newer = new List<string>();
        List<string> gained;
        try
        {
            foreach (var (language, stored) in source.Languages)
            {
                var revisions = await RevisionsAsync(language, stored.Title, ct);
                if (revisions.TryGetValue(stored.Title, out var latest) && latest.Revision > stored.Revision) newer.Add(language);
            }

            // What an update would add: the vault's languages the item has now, within the cap.
            var order = Ordered(await UnionAsync(vault, ct), source.Main);
            var links = source.Item is { } item ? await SitelinksAsync(item, order, ct) : new Dictionary<string, string>();
            gained = [.. VaultLanguages.Capped(order, l => links.ContainsKey(l) || source.Languages.ContainsKey(l)).Where(l => !source.Languages.ContainsKey(l))];
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException or WikipediaRefusedException { Code: WikipediaRefusedException.RateLimited })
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
        return ArticleNote.Compose(source, language, ArticleNote.PathsOf(await ArticlesAsync(vault, ct, hidden: true)), at);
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
            var content = ArticleNote.Compose(main, language, ArticleNote.PathsOf(await ArticlesAsync(vault, ct, hidden: true)), at);
            if (TooLong(main, content, "changed") is { } tooLong) throw new WikipediaRefusedException(WikipediaRefusedException.TooLarge, tooLong);
            var now = time.GetUtcNow().UtcDateTime;
            var message = $"Main language set to {WikipediaLanguages.Name(language)} by {AskedBy(vault)}";
            var next = Fitted(article, NoteWriter.Next(article, content, Writer, Source, now, message: message) with { Source = main })
                ?? throw new WikipediaRefusedException(WikipediaRefusedException.TooLarge, TooLarge(main, "changed"));
            if ((await notes.TryCommitAsync(new NoteBatch { Replaces = { (article, next) } }, Writer, Source, now, ct)).Count > 0)
            {
                throw new WikipediaRefusedException(WikipediaRefusedException.Changed, $"{path} changed meanwhile; its main language stays.");
            }

            return true;
        }, ct);

        if (written) await RelinkAsync(vault, ct);
    }

    /// <summary>Who asked for a write of the source, as its history message names them: the caller in her own vault, "a
    /// member" in a shared one, where nothing names her.</summary>
    private string AskedBy(VaultAccess vault) => vault.Membership is null ? caller.Writer : "a member";

    /// <summary>One outcome for each of <paramref name="items"/>, in order: a failure of one is its outcome alone, and once
    /// Wikipedia answered 429, or an agent reached its limits, the rest aren't asked for but told to wait.</summary>
    private static async Task<IReadOnlyList<AddOutcome>> EachAsync<T>(IReadOnlyList<T> items, Func<T, string> name, Func<T, Task<AddOutcome>> one)
    {
        var outcomes = new List<AddOutcome>();
        AddOutcome? stopped = null;
        for (var i = 0; i < items.Count; i++)
        {
            if (stopped is not null)
            {
                outcomes.Add(stopped with { Input = name(items[i]) });
                continue;
            }

            try
            {
                outcomes.Add(await one(items[i]));
            }
            catch (WikipediaBusyException e)
            {
                outcomes.Add(stopped = new AddOutcome(name(items[i]), null, Wait(e)));
            }
            catch (WikipediaRefusedException e) when (e.Code == WikipediaRefusedException.RateLimited)
            {
                outcomes.Add(stopped = new AddOutcome(name(items[i]), null, e.Message) { Code = e.Code });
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
        string input, VaultAccess vault, VaultPath folder, IReadOnlyList<string> langs, IReadOnlyList<string> union, List<StoredNote> articles,
        IReadOnlyList<SealedProposalNote> pending, CancellationToken ct)
    {
        var resolved = await ResolveAsync(input, langs, [.. union.Union(langs)], articles, ct);
        if (resolved.Refusal is { } refusal) return new AddOutcome(input, resolved.Existing?.Path.Value, refusal);
        var target = resolved.Target!;
        if (AlreadyProposed(vault, pending, target) is { } waiting) return new AddOutcome(input, waiting, $"Already proposed as {waiting}.");

        // Paths the agent's proposal holds are taken too: approved, it creates them.
        var taken = pending.Select(n => vault.ToCaller(AgentProposals.ParsePath(n.Path)).Value).ToHashSet(StringComparer.Ordinal);
        var main = langs.FirstOrDefault(target.Titles.ContainsKey) ?? union.FirstOrDefault(target.Titles.ContainsKey) ?? target.Titles.Keys.First();
        var title = target.Titles[main];
        if (await FreePathAsync(folder, title, taken, ct) is not { } path) return new AddOutcome(input, null, $"No name is free for {title} in {folder.Value}.");

        var titles = VaultLanguages.Capped(Ordered(union, main), target.Titles.ContainsKey).ToDictionary(l => l, l => target.Titles[l]);
        var fetched = await FetchAsync(titles, ct);
        var (facts, missed) = await FactsAsync(target.Item, null, null, ct);
        var text = new NoteSource(
            NoteSources.Wikipedia, target.Item, fetched.ToDictionary(f => f.Key, f => f.Value.Language), main, fetched.ToDictionary(f => f.Key, f => f.Value.Body),
            Facts: facts);
        // An agent's proposal records its pictures; they are fetched once it is approved.
        var pictures = await PicturesAsync(text, NoImages, vault, fetch: !Proposing(vault), ct);

        // Checked again under the vault's lock: another add of the item, or of the name, may have come in meanwhile.
        return await LockedAsync(vault, async () =>
        {
            var current = await ArticlesAsync(vault, ct, hidden: true);
            if (Existing(current, target.Item, target.Titles) is { } there)
            {
                if (!articles.Contains(there)) articles.Add(there);
                return there.Hidden ? new AddOutcome(input, null, HiddenAlready) : new AddOutcome(input, there.Path.Value, $"Already in {there.Path.Value}.");
            }

            if (await FreePathAsync(folder, title, taken, ct) is not { } free) return new AddOutcome(input, null, $"No name is free for {title} in {folder.Value}.");
            while (true)
            {
                var source = text with { Images = pictures.Stored };
                var content = ArticleNote.Compose(Proposing(vault) ? Previewed(source, NoImages) : source, main, ArticleNote.PathsOf(current), free);
                if (TooLong(source, content, "added") is { } tooLong) return new AddOutcome(input, null, tooLong);

                var now = time.GetUtcNow().UtcDateTime;
                if (Fitted(null, new StoredNote(free, content, 1, Writer, now, [], Ref: Source, Message: $"Added by {AskedBy(vault)}", CreatedAt: now, Source: source)) is not { } note)
                {
                    return new AddOutcome(input, null, TooLarge(source, "added"));
                }

                if (Proposing(vault))
                {
                    var stored = vault.ToVault(free).Value;
                    return Proposed(pictures, missed, await ProposeAsync(input, vault, free, new SealedProposalNote(stored, null, null, content, pictures.Message, source), notes =>
                        AlreadyProposed(vault, notes, target) is { } waiting ? $"Already proposed as {waiting}."
                        : notes.Any(n => n.Path == stored) ? $"{free.Value} was taken meanwhile; nothing was added."
                        : null, ct));
                }

                var batch = new NoteBatch { Creates = { note } };
                await AddPicturesAsync(batch, free, NoImages, pictures, now, ct);
                try
                {
                    if ((await notes.TryCommitAsync(batch, Writer, Source, now, ct)).Count > 0)
                    {
                        return new AddOutcome(input, null, $"{free.Value} was taken meanwhile; nothing was added.");
                    }
                }
                catch (QuotaExceededException) when (pictures.Put.Count > 0)
                {
                    // The pictures didn't fit after all: the article comes without them.
                    pictures = pictures.Kept(NoImages);
                    continue;
                }

                articles.Add((await notes.GetAsync(free, ct))!);
                return pictures.Told(new AddOutcome(input, free.Value, null) { FactsMissed = missed });
            }
        }, ct);
    }

    private sealed record Resolved(Target? Target, string? Refusal = null, StoredNote? Existing = null);

    /// <summary>The item (or page) an input names and its titles in <paramref name="wanted"/>, or why there is none; a
    /// title is looked for in her languages. An item already in the vault, by its id or by a title of one of its
    /// languages, is named, not asked for further.</summary>
    private async Task<Resolved> ResolveAsync(
        string input, IReadOnlyList<string> langs, IReadOnlyList<string> wanted, List<StoredNote> articles, CancellationToken ct)
    {
        WikiPage? page = null;
        switch (WikipediaInput.Parse(input))
        {
            case null:
                return new Resolved(null, "This isn't a link to a Wikipedia article, a title or a Wikidata id.");
            case WikipediaInput.Item { Id: var id }:
                if (Existing(articles, id, new Dictionary<string, string>()) is { } there) return Already(there);
                var links = await SitelinksAsync(id, wanted, ct);
                return links.Count == 0 ? new Resolved(null, $"{id} has no Wikipedia article in your languages.") : new Resolved(new Target(id, links));
            case WikipediaInput.Article { Language: var language, Title: var title }:
                page = (await PagesAsync(language, [title], ct))[0];
                if (page.Missing) return new Resolved(null, $"The {language} Wikipedia has no article {title}.");
                break;
            case WikipediaInput.Title { Text: var text }:
                foreach (var lang in langs)
                {
                    page = (await PagesAsync(lang, [text], ct))[0];
                    if (!page.Missing) break;
                }

                if (page is null || page.Missing) return new Resolved(null, $"No article is called {text} in your languages.");
                break;
        }

        var own = new Dictionary<string, string> { [page!.Language] = page.Title };
        if (Existing(articles, page.Item, own) is { } found) return Already(found);
        if (page.Item is not { } item) return new Resolved(new Target(null, own));
        var titles = await SitelinksAsync(item, wanted, ct);
        return new Resolved(new Target(item, titles.Count > 0 ? titles : own));
    }

    /// <summary>One item, one note, also where the note is hidden from the agent (ADR 0148): then without its path, so
    /// nothing of it is told.</summary>
    private static Resolved Already(StoredNote there) => there.Hidden ? new(null, HiddenAlready) : new(null, $"Already in {there.Path.Value}.", there);

    private const string HiddenAlready = "This article is already in the vault.";

    /// <summary>The path, in the caller's view, of the article of <paramref name="target"/> the agent's proposal holds
    /// already: one item, one note, also while it waits.</summary>
    private static string? AlreadyProposed(VaultAccess vault, IReadOnlyList<SealedProposalNote> pending, Target target) =>
        pending.FirstOrDefault(n => n.Source is { } s
            && ((target.Item is not null && s.Item == target.Item) || target.Titles.Any(t => s.Languages.TryGetValue(t.Key, out var stored) && stored.Title == t.Value))) is { } note
            ? vault.ToCaller(AgentProposals.ParsePath(note.Path)).Value
            : null;

    /// <summary>The article of <paramref name="item"/>, or of one of <paramref name="titles"/>: one item, one note.</summary>
    private static StoredNote? Existing(List<StoredNote> articles, string? item, IReadOnlyDictionary<string, string> titles) =>
        articles.FirstOrDefault(a => (item is not null && a.Source!.Item == item)
            || titles.Any(t => a.Source!.Languages.TryGetValue(t.Key, out var stored) && stored.Title == t.Value));

    /// <summary>Each language's article, converted, in the order given. For a person asked for together, so both of the
    /// client's slots (<see cref="WikipediaClient.MaxInFlight"/>) are in use: an article in ten languages, one after the
    /// other, was the longest wait of an add. An agent's go one at a time, as its limits count fetches running at once.</summary>
    private async Task<Dictionary<string, (SourceLanguage Language, string Body)>> FetchAsync(IReadOnlyDictionary<string, string> titles, CancellationToken ct)
    {
        using var slots = new SemaphoreSlim(IsAgent ? 1 : WikipediaClient.MaxInFlight);
        var each = await Task.WhenAll(titles.Select(async t =>
        {
            await slots.WaitAsync(ct);
            try
            {
                var article = await ArticleAsync(t.Key, t.Value, ct);
                var converted = await ArticleConverter.ConvertAsync(article.Html, t.Key, article.Title, ct);
                return (Language: t.Key, Stored: new SourceLanguage(article.Title, article.Revision, article.At), Body: ArticleNote.Canonical(converted));
            }
            finally
            {
                slots.Release();
            }
        }));
        return each.ToDictionary(e => e.Language, e => (e.Stored, e.Body), StringComparer.Ordinal);
    }

    /// <summary>The facts of <paramref name="item"/>: those <paramref name="kept"/> if they were read at its
    /// <paramref name="revision"/>, else asked for. An article never fails for want of them: Wikidata away or busy, or the
    /// caller's limit reached, leaves those kept, and the next update asks again (Wikidata properties design §4). Those read
    /// at a revision are remembered for a day: an item edited without a change of its facts leaves the note, and the
    /// revision it keeps, as they are.</summary>
    private async Task<(SourceFacts? Facts, bool Missed)> FactsAsync(string? item, SourceFacts? kept, long? revision, CancellationToken ct)
    {
        if (item is null || (kept is not null && kept.Revision == revision)) return (kept, false);
        var key = $"wikidata-facts:{caller.User?.Id}:{item}:{revision}";
        if (revision is not null && cache.TryGetValue<SourceFacts>(key, out var known)) return (known, false);
        try
        {
            if (await LimitedAsync(() => client.FactsAsync(item, ct), 2) is not { } facts) return (kept, false);
            // An answer older than the item's revision comes from a server of theirs that lags behind.
            if (facts.Revision >= revision) cache.Set(key, facts, FactsFor);
            return (facts, false);
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException or WikipediaRefusedException { Code: WikipediaRefusedException.RateLimited })
        {
            return (kept, true);
        }
    }

    /// <summary>The first free note path in <paramref name="folder"/> for <paramref name="title"/>: the plain title, then
    /// the title as on Wikipedia, then numbered.</summary>
    private async Task<VaultPath?> FreePathAsync(VaultPath folder, string title, IReadOnlySet<string> taken, CancellationToken ct)
    {
        var names = new List<string> { ArticleText.Plain(title), title };
        names.AddRange(Enumerable.Range(2, MaxNames).Select(n => $"{title} ({n})"));
        foreach (var name in names.Distinct(StringComparer.Ordinal))
        {
            var path = folder.Child(ArticleNote.FileName(name) + ".md");
            if (NoteNames.Problem(path) is null && !taken.Contains(path.Value) && await notes.GetForUpkeepAsync(path, ct) is null && (await notes.ListNotesUnderAsync(path, ct)).Count == 0) return path;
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
        if (item is null && (await PagesAsync(source.Main, [mainTitle], ct))[0] is { Missing: false } page) item = page.Item;
        var order = Ordered(union, source.Main);
        var stored = source.Languages.ToDictionary(l => l.Key, l => l.Value.Title);
        // Only the languages it may keep are asked for: a language no one reads any more costs no request.
        var known = item is not null ? await ItemAsync(item, order, ct) : null;
        var titles = known?.Titles ?? stored;
        // An item deleted, or whose articles went to another, answers with no sitelinks: the stored titles still find the article.
        if (titles.Count == 0) titles = stored;

        var there = new Dictionary<string, (string Title, long Revision)>(StringComparer.Ordinal);
        foreach (var (language, title) in titles.Where(t => order.Contains(t.Key)))
        {
            if ((await RevisionsAsync(language, title, ct)).TryGetValue(title, out var latest)) there[language] = (title, latest.Revision);
        }

        if (there.Count == 0) return new AddOutcome(path.Value, null, $"{mainTitle} is no longer on Wikipedia; the last copy stays.");

        var codes = VaultLanguages.Capped(order, l => there.ContainsKey(l) || source.Languages.ContainsKey(l));
        var stale = codes.Where(l => there.TryGetValue(l, out var now) && (source.Languages.GetValueOrDefault(l) is not { } kept || (kept.Title, kept.Revision) != now))
            .ToDictionary(l => l, l => there[l].Title);

        var fetched = await FetchAsync(stale, ct);
        var (facts, missed) = known?.Revision is { } revision ? await FactsAsync(item, source.Facts, revision, ct) : (source.Facts, false);
        var updated = new NoteSource(
            NoteSources.Wikipedia, item, codes.ToDictionary(l => l, l => fetched.TryGetValue(l, out var f) ? f.Language : source.Languages[l]),
            source.Main, codes.ToDictionary(l => l, l => fetched.TryGetValue(l, out var f) ? f.Body : source.Bodies[l]),
            Facts: facts);
        var kept = await StoredAsync(path, source.Images, ct);
        var pictures = await PicturesAsync(updated, kept, vault, fetch: !Proposing(vault), ct);
        if (fetched.Count == 0 && item == source.Item && codes.Count == source.Languages.Count && codes.All(source.Languages.ContainsKey) && WikidataFacts.Same(source.Facts, updated.Facts) && Same(kept, pictures.Images))
        {
            return pictures.Told(new AddOutcome(path.Value, path.Value, null, Unchanged: true) { FactsMissed = missed });
        }

        return await LockedAsync(vault, async () =>
        {
            // The update was built from the state read before the fetches: if another writer (an update, a new main
            // language, a move) changed it since, theirs stands and this one is refused whole, its pictures with it, as
            // the store would refuse it.
            if (await notes.GetAsync(path, ct) is not { Source.Type: NoteSources.Wikipedia } now)
            {
                return new AddOutcome(path.Value, null, $"{path.Value} was moved or removed meanwhile; nothing was updated.");
            }

            if (ArticleNote.FullVersion(now) != ArticleNote.FullVersion(article)) return new AddOutcome(path.Value, null, $"{path.Value} changed meanwhile; nothing was updated.");
            while (true)
            {
                var written = updated with { Images = pictures.Stored };
                var content = ArticleNote.Compose(Proposing(vault) ? Previewed(written, kept) : written, written.Main, ArticleNote.PathsOf(await ArticlesAsync(vault, ct, hidden: true)), path);
                if (TooLong(written, content, "changed") is { } tooLong) return new AddOutcome(path.Value, null, tooLong);
                var at = time.GetUtcNow().UtcDateTime;
                if (Fitted(now, NoteWriter.Next(now, content, Writer, Source, at, message: $"Updated by {AskedBy(vault)}") with { Source = written }) is not { } next)
                {
                    return new AddOutcome(path.Value, null, TooLarge(written, "changed"));
                }

                // In place of an update of it the proposal holds already: this one is built on the vault's version too.
                if (Proposing(vault))
                {
                    return Proposed(pictures, missed, await ProposeAsync(
                        path.Value, vault, path, new SealedProposalNote(vault.ToVault(path).Value, now.Version, now.Content, content, pictures.Message, written, ArticleNote.FullVersion(now)), _ => null, ct));
                }

                var batch = new NoteBatch { Replaces = { (now, next) } };
                await AddPicturesAsync(batch, path, kept, pictures, at, ct);
                try
                {
                    if ((await notes.TryCommitAsync(batch, Writer, Source, at, ct)).Count > 0)
                    {
                        return new AddOutcome(path.Value, null, $"{path.Value} changed meanwhile; nothing was updated.");
                    }
                }
                catch (QuotaExceededException) when (pictures.Put.Count > 0)
                {
                    pictures = pictures.Kept(kept);
                    continue;
                }

                return pictures.Told(new AddOutcome(path.Value, path.Value, null) { FactsMissed = missed });
            }
        }, ct);
    }

    /// <summary>Whether two sets of stored pictures are the same, file by file.</summary>
    private static bool Same(IReadOnlyDictionary<string, SourceImage> a, IReadOnlyDictionary<string, SourceImage> b) =>
        a.Count == b.Count && a.All(i => b.TryGetValue(i.Key, out var other) && other == i.Value);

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
            var content = ArticleNote.Compose(article.Source!, article.Source!.Main, pathFor, article.Path);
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
            var resolved = await PagesAsync(group.Key, [.. group.Select(h => h.Hit.Title)], ct);
            found.AddRange(resolved.Zip(group, (p, h) => (h.Order, p, h.Hit.Description)).Where(p => !p.p.Missing));
        }

        var pages = found.OrderBy(p => p.Order).Select(p => (p.Page, p.Description)).ToList();
        var items = pages.Select(p => p.Page.Item).OfType<string>().Distinct().ToList();
        var sitelinks = items.Count == 0 ? new Dictionary<string, WikiItem>()
            : await LimitedAsync(() => client.SitelinksAsync(items, langs, ct), Batches(items));
        var articles = vault is null ? [] : await ArticlesAsync(vault, ct);

        var rows = new List<SearchRow>();
        foreach (var row in pages.GroupBy(p => p.Page.Item ?? $"{p.Page.Language}:{p.Page.Title}"))
        {
            var first = row.First().Page;
            var titles = first.Item is { } item && sitelinks.TryGetValue(item, out var links) ? new Dictionary<string, string>(links.Titles) : new Dictionary<string, string>();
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

    /// <summary>The vault a search names "already in" for: the folder's, if one is given.</summary>
    private async Task<VaultAccess?> SearchedAsync(string? folder, CancellationToken ct) =>
        folder is not null ? (await FolderAsync(folder, ct)).Vault : null;

    /// <summary>A folder, or the top, of a vault she has; never a note.</summary>
    private async Task<(VaultAccess Vault, VaultPath At)> FolderAsync(string folder, CancellationToken ct)
    {
        if (await LocateAsync(folder, ct) is not { } found)
        {
            throw new WikipediaRefusedException(WikipediaRefusedException.NotFolder, $"{folder} isn't a folder of a vault you have.");
        }

        RequireNoDrive(found.Vault);

        if (await notes.GetForUpkeepAsync(found.At, ct) is not null)
        {
            throw new WikipediaRefusedException(WikipediaRefusedException.NotFolder, $"{found.At.Value} is a note, not a folder; articles are added to a folder.");
        }

        // A skill's files are read as instructions, before anything is asked of Wikipedia.
        if (SkillPaths.LocationOf(found.At, await notes.SkillsVaultAsync(ct)) is not null)
        {
            throw new WikipediaRefusedException(WikipediaRefusedException.NotForSkills, Refusals.ArticleInSkills);
        }

        return found;
    }

    private async Task<(VaultAccess Vault, VaultPath At)> ArticleVaultAsync(string path, CancellationToken ct)
    {
        var found = await LocateAsync(path, ct) ?? throw NotArticle(path);
        RequireNoDrive(found.Vault);
        return found;
    }

    /// <summary>A drive holds no articles and takes none (the WebDAV drives design §6.2): refused before anything of it is
    /// read, as each of its files would be read live from its server.</summary>
    private static void RequireNoDrive(VaultAccess vault)
    {
        if (vault.Vault.Kind == VaultKinds.WebDav)
            throw new WikipediaRefusedException(Refusals.DriveReadOnly, $"Nothing was changed: {Refusals.DriveIsReadOnly(vault.Name)}");
    }

    /// <summary>Whether <paramref name="path"/> lies under <paramref name="folder"/>, at any depth.</summary>
    private static bool Under(VaultPath path, VaultPath folder) => path.Value.StartsWith(folder.Value + "/", StringComparison.Ordinal);

    /// <summary>A vault she (or its state) made read-only refuses before anything is asked: an agent's requests aren't
    /// spent on what can't be written. With <paramref name="proposable"/>, an agent's change that waits for approval
    /// passes (<see cref="Proposing"/>), bound by the vault's read-only mark still.</summary>
    private void RequireWritable(VaultAccess vault, bool proposable = false)
    {
        var access = (proposable && Proposing(vault) ? vault with { ReadOnlyCode = null } : vault).Protected(!IsAgent);
        if (access.Writable) return;
        throw new WikipediaRefusedException(
            WikipediaRefusedException.ReadOnly, $"Nothing was changed: {VaultAccess.ReadOnlySentence(access.ReadOnlyCode ?? "", access.Name, access.ProtectedBy)}.");
    }

    private static WikipediaRefusedException NotArticle(string path) =>
        new(WikipediaRefusedException.NotArticle, $"{path} isn't a Wikipedia article.");

    /// <summary>The articles of the vault, the notes with a source; her own notes aren't among them. With
    /// <paramref name="hidden"/>, also those hidden from an agent (ADR 0148), read as the system's upkeep and marked
    /// <see cref="StoredNote.Hidden"/>: for one item one note and for the links, never to be shown or written.</summary>
    private async Task<List<StoredNote>> ArticlesAsync(VaultAccess vault, CancellationToken ct, bool hidden = false)
    {
        // A drive's files would each be read live from its server, and none is an article.
        if (vault.Vault.Kind == VaultKinds.WebDav) return [];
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

    // ----- Asking Wikipedia, within an agent's limits

    private Task<IReadOnlyList<WikiPage>> PagesAsync(string language, IReadOnlyList<string> titles, CancellationToken ct) =>
        LimitedAsync(() => client.PagesAsync(language, titles, ct), Batches(titles.Where(t => t.Length > 0 && !t.Contains('|'))));

    private async Task<IReadOnlyDictionary<string, string>> SitelinksAsync(string item, IReadOnlyList<string> langs, CancellationToken ct) =>
        (await ItemAsync(item, langs, ct)).Titles;

    private async Task<WikiItem> ItemAsync(string item, IReadOnlyList<string> langs, CancellationToken ct) =>
        (await LimitedAsync(() => client.SitelinksAsync([item], langs, ct)))[item];

    private Task<IReadOnlyDictionary<string, (long Revision, DateTime At)>> RevisionsAsync(string language, string title, CancellationToken ct) =>
        LimitedAsync(() => client.RevisionsAsync(language, [title], ct));

    /// <summary>The article's two requests, its revision and its HTML.</summary>
    private Task<WikiArticle> ArticleAsync(string language, string title, CancellationToken ct) =>
        LimitedAsync(() => client.ArticleAsync(language, title, ct), 2);

    private static int Batches<T>(IEnumerable<T> values) => (values.Distinct().Count() + WikipediaClient.BatchSize - 1) / WikipediaClient.BatchSize;

    /// <summary>A call to the client of <paramref name="requests"/> requests, counted against the person's limits: her
    /// agents' (<see cref="Limits"/>), each request one count, or her sessions' (<see cref="SessionLimits"/>), one count
    /// for all that a request of hers to this server asks of Wikipedia (<see cref="_counted"/>). Beyond them nothing is
    /// asked: the refusal says <c>rate_limited</c>.</summary>
    private async Task<T> LimitedAsync<T>(Func<Task<T>> call, int requests = 1)
    {
        var counted = IsAgent ? limits : sessionLimits;
        var userId = caller.User!.Id;
        var first = !IsAgent && Interlocked.Exchange(ref _counted, 1) == 0;
        if (counted.TryEnter(userId, IsAgent ? requests : first ? 1 : 0, counted: !IsAgent && !first) is { } busy)
        {
            if (first) _counted = 0;
            throw new WikipediaRefusedException(WikipediaRefusedException.RateLimited, char.ToUpperInvariant(busy[0]) + busy[1..] + ".");
        }

        try
        {
            return await call();
        }
        finally
        {
            counted.Leave(userId);
        }
    }
}
