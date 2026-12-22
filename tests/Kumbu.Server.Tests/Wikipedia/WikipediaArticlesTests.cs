// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>Adding, updating, checking and relinking Wikipedia articles in an ordinary vault (mount vaults design §4 to §6,
/// external notes design §3), against a fake Wikipedia: one item one note per vault, in her languages, written by the
/// source only, an article at a time.</summary>
[Collection("app")]
public sealed class WikipediaArticlesTests(KumbuAppFactory app)
{
    private const string Vault = "Wikipedia";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private sealed record Env(
        WikipediaArticles Articles, EncryptedNoteStore Store, FakeWikipediaWorld World, RestClient User, FakeTimeProvider Time, IMemoryCache Cache, RequestCaller Caller);

    /// <summary>A user with an ordinary vault for the articles beside her Arbeit, her languages, and the articles as her session.</summary>
    private async Task<Env> NewAsync(string[]? languages, FakeWikipediaWorld? world = null, FetchLimits? sessionLimits = null)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = Vault });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        if (languages is not null) await Setting.SetAsync(user.User.Id, languages, Ct);
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, Catalog);
        return Make(user, caller, world ?? new FakeWikipediaWorld(), new FakeTimeProvider(DateTimeOffset.Parse("2037-03-02T10:00:00Z")), new MemoryCache(new MemoryCacheOptions()),
            sessionLimits: sessionLimits);
    }

    private Env Make(RestClient user, RequestCaller caller, FakeWikipediaWorld world, FakeTimeProvider time, IMemoryCache cache, FetchLimits? limits = null, FetchLimits? sessionLimits = null)
    {
        var services = app.PublicApi.Services;
        var options = services.GetRequiredService<IOptions<KumbuOptions>>();
        var client = new WikipediaClient(new FakeWikipediaFactory(world), options, time, NullLogger<WikipediaClient>.Instance);
        var store = new EncryptedNoteStore(Catalog, caller.Credential);
        var articles = new WikipediaArticles(
            client, store, Setting, new VaultLanguages(app.Database, Setting), limits ?? new FetchLimits(options, time), sessionLimits ?? new FetchLimits(options, time), caller, time, cache,
            services.GetRequiredService<Kumbu.Server.Proposals.Proposals>());
        return new Env(articles, store, world, user, time, cache, caller);
    }

    /// <summary>The same user's agent: an API key on the articles' vault, without "May fetch from the web", which the
    /// articles don't ask about (external notes design §7).</summary>
    private async Task<Env> AgentAsync(Env her, FetchLimits? limits = null)
    {
        var services = app.PublicApi.Services;
        var vault = (await Catalog.OpenForUserAsync(her.User.User.Id, her.User.UserKey, Ct)).Single(v => v.Name == Vault);
        var keys = services.GetRequiredService<ApiKeys>();
        var (key, _) = await keys.CreateAsync(her.User.User, her.User.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [vault.Id] = KeyRight.Write }, Ct);
        var caller = await RequestCaller.ForApiKeyAsync((await keys.ResolveAsync(key, Ct))!, key, Catalog, Ct);
        return Make(her.User, caller, her.World, her.Time, her.Cache, limits);
    }

    private VaultCatalog Catalog => app.PublicApi.Services.GetRequiredService<VaultCatalog>();

    private WikipediaLanguagesSetting Setting => new(app.Database);

    /// <summary>Schiller in German and English, each with an infobox in its language; Weimar in German, linked from him.</summary>
    private static FakeWikipediaWorld Schiller()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Html("Schiller war ein Dichter in [[Weimar]].", ("Geboren", "Marbach")), "deutscher Dichter");
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet in [[Weimar]].", ("Spouse", "Charlotte")), "German poet");
        world.Add("de", "Weimar", "Q3955", Html("Weimar ist eine Stadt."));
        world.Add("de", "Schiller (Band)", "Q154512", Html("Schiller ist eine Band."), "deutsche Elektro-Band");
        world.Redirect("de", "Schiller", "Friedrich Schiller");
        return world;
    }

    private static async Task<StoredNote> NoteAsync(Env env, string path) => (await env.Store.GetAsync(P(path), Ct))!;

    private static async Task WriteOwnAsync(Env env, string path, string content) =>
        Assert.Empty(await env.Store.TryCommitAsync(
            new NoteBatch { Creates = { new StoredNote(P(path), content, 1, "alice", DateTime.UtcNow, [], Ref: WriterRef.ForOwner(WriterRef.Session, null)) } },
            "alice", WriterRef.ForOwner(WriterRef.Session, null), DateTime.UtcNow, Ct));

    [Fact]
    public async Task An_article_shows_her_first_language_the_item_has_and_keeps_her_others()
    {
        var env = await NewAsync(["de", "en", "fi"], Schiller());

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Equal(new AddOutcome("Friedrich Schiller", "/Wikipedia/Friedrich Schiller.md", null), outcome);
        var note = await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md");
        var source = note.Source!;
        Assert.Equal(("wikipedia", "Q22670", "de"), (source.Type, source.Item, source.Main));
        Assert.Equal(["de", "en"], source.Bodies.Keys.Order());
        Assert.Equal(["de", "en"], source.Languages.Keys.Order());
        Assert.Contains("Schiller war ein Dichter", note.Content, StringComparison.Ordinal);
        Assert.Contains("wikidata: Q22670", note.Content, StringComparison.Ordinal);
        Assert.Contains("Geboren: Marbach", note.Content, StringComparison.Ordinal);
        Assert.Contains("Schiller was a poet", source.Bodies["en"], StringComparison.Ordinal);
        Assert.Equal(WriterRef.ForSource("wikipedia"), note.Ref);
    }

    [Fact]
    public async Task Her_languages_of_an_article_are_fetched_together_and_kept_in_her_order()
    {
        var world = Schiller();
        // Each language's text waits for the other's to be asked for: one after the other, the add would never finish.
        var both = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var asked = 0;
        world.Meanwhile = async uri =>
        {
            if (!uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal)) return;
            if (Interlocked.Increment(ref asked) == 2) both.SetResult();
            await both.Task.WaitAsync(TimeSpan.FromSeconds(5), Ct);
        };
        var env = await NewAsync(["en", "de"], world);

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Null(outcome.Refusal);
        var source = (await NoteAsync(env, outcome.Path!)).Source!;
        Assert.Equal("en", source.Main);
        Assert.Equal(["en", "de"], source.Bodies.Keys);
    }

    [Fact]
    public async Task An_item_without_her_first_language_shows_the_next_she_has()
    {
        var world = new FakeWikipediaWorld();
        world.Add("en", "Blood wine", "Q99", Html("A drink."));
        world.Add("fi", "Veriviini", "Q99", Html("Juoma."));
        var env = await NewAsync(["de", "en", "fi"], world);

        var outcome = Assert.Single(await env.Articles.AddAsync(["Q99"], "/Wikipedia", Ct));

        var source = (await NoteAsync(env, outcome.Path!)).Source!;
        Assert.Equal("/Wikipedia/Blood wine.md", outcome.Path);
        Assert.Equal("en", source.Main);
        Assert.Equal(["en", "fi"], source.Bodies.Keys.Order());
    }

    [Fact]
    public async Task One_item_is_one_note_whether_reached_by_id_link_or_redirect()
    {
        var env = await NewAsync(["de", "en"], Schiller());

        var outcomes = await env.Articles.AddAsync(["Q22670", "https://en.wikipedia.org/wiki/Friedrich_Schiller", "Schiller"], "/Wikipedia", Ct);

        Assert.Equal("/Wikipedia/Friedrich Schiller.md", outcomes[0].Path);
        Assert.Null(outcomes[0].Refusal);
        foreach (var again in outcomes.Skip(1))
        {
            Assert.Equal("/Wikipedia/Friedrich Schiller.md", again.Path);
            Assert.Equal("Already in /Wikipedia/Friedrich Schiller.md.", again.Refusal);
        }

        Assert.Single(await env.Store.ListNotesUnderAsync(P("/Wikipedia"), Ct));
    }

    [Fact]
    public async Task Articles_land_in_the_folder_given_of_a_vault_she_has()
    {
        var env = await NewAsync(["de"], Schiller());

        var outcome = Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia/Orte", Ct));
        Assert.Equal("/Wikipedia/Orte/Weimar.md", outcome.Path);

        foreach (var nowhere in new[] { "/Nowhere", "/", "Wikipedia" })
        {
            var outside = await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.AddAsync(["Weimar"], nowhere, Ct));
            Assert.Equal(WikipediaRefusedException.NotFolder, outside.Code);
        }
    }

    [Fact]
    public async Task A_name_taken_gets_the_title_as_on_Wikipedia_then_a_number()
    {
        var world = new FakeWikipediaWorld();
        world.Add("en", "Mercury (element)", "Q925", Html("A metal."));
        world.Add("en", "Mercury (planet)", "Q308", Html("A planet."));
        world.Add("en", "Mercury (mythology)", "Q40934", Html("A god."));
        var env = await NewAsync(["en"], world);
        await WriteOwnAsync(env, "/Wikipedia/Mercury (mythology).md", "My own thoughts on the god.\n");

        var outcomes = await env.Articles.AddAsync(["Mercury (element)", "Mercury (planet)", "Mercury (mythology)"], "/Wikipedia", Ct);

        Assert.Equal(["/Wikipedia/Mercury.md", "/Wikipedia/Mercury (planet).md", "/Wikipedia/Mercury (mythology) (2).md"], outcomes.Select(o => o.Path));
        var own = await NoteAsync(env, "/Wikipedia/Mercury (mythology).md");
        Assert.Equal("My own thoughts on the god.\n", own.Content);
        Assert.Null(own.Source);
    }

    [Fact]
    public async Task An_update_of_a_folder_takes_the_articles_under_it_alone()
    {
        var env = await NewAsync(["de"], Schiller());
        Assert.Null(Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia/Orte", Ct)).Refusal);
        Assert.Null(Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia/Leute", Ct)).Refusal);

        var outcomes = await env.Articles.UpdateAsync(null, "/Wikipedia/Orte", Ct);

        Assert.Equal(["/Wikipedia/Orte/Weimar.md"], outcomes.Select(o => o.Path));
        var neither = await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.UpdateAsync(null, null, Ct));
        Assert.Equal((WikipediaRefusedException.NotFolder, "Name an article or a folder to update."), (neither.Code, neither.Message));
    }

    [Fact]
    public async Task An_update_keeps_her_name_and_folder_and_is_a_new_version()
    {
        var env = await NewAsync(["de", "en"], Schiller());
        var added = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        var article = await NoteAsync(env, added.Path!);
        var renamed = article with { Path = P("/Wikipedia/Leute/Der Dichter Schiller.md"), Revision = article.Revision + 1 };
        var session = WriterRef.ForOwner(WriterRef.Session, null);
        Assert.Empty(await env.Store.TryCommitAsync(new NoteBatch { Moves = { (article, renamed) }, IsMove = true }, "alice", session, DateTime.UtcNow, Ct));

        env.World["de", "Friedrich Schiller"].Html = Html("Schiller war ein großer Dichter.", ("Geboren", "Marbach"));
        env.World["de", "Friedrich Schiller"].Revision = 2000;

        var outcome = Assert.Single(await env.Articles.UpdateAsync("/Wikipedia/Leute/Der Dichter Schiller.md", null, Ct));

        Assert.Equal(new AddOutcome("/Wikipedia/Leute/Der Dichter Schiller.md", "/Wikipedia/Leute/Der Dichter Schiller.md", null), outcome);
        var updated = await NoteAsync(env, "/Wikipedia/Leute/Der Dichter Schiller.md");
        Assert.Contains("ein großer Dichter", updated.Content, StringComparison.Ordinal);
        Assert.Equal(2000, updated.Source!.Languages["de"].Revision);
        Assert.Contains(updated.History, h => h.Content.Contains("Schiller war ein Dichter", StringComparison.Ordinal));
        Assert.Single(await env.Store.ListNotesUnderAsync(P("/Wikipedia"), Ct));

        var again = Assert.Single(await env.Articles.UpdateAsync("/Wikipedia/Leute/Der Dichter Schiller.md", null, Ct));
        Assert.Equal(new AddOutcome("/Wikipedia/Leute/Der Dichter Schiller.md", "/Wikipedia/Leute/Der Dichter Schiller.md", null, Unchanged: true), again);
        Assert.Equal(updated.Version, (await NoteAsync(env, "/Wikipedia/Leute/Der Dichter Schiller.md")).Version);
    }

    [Fact]
    public async Task A_429_in_update_all_keeps_the_articles_updated_and_tells_the_rest_to_wait()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Alpha", "Q1", Html("Alpha alt."));
        world.Add("de", "Beta", "Q2", Html("Beta alt."));
        world.Add("en", "Beta", "Q2", Html("Beta old."));
        world.Add("de", "Gamma", "Q3", Html("Gamma alt."));
        var env = await NewAsync(["de", "en"], world);
        Assert.All(await env.Articles.AddAsync(["Alpha", "Beta", "Gamma"], "/Wikipedia", Ct), o => Assert.Null(o.Refusal));
        foreach (var (language, title) in new[] { ("de", "Alpha"), ("de", "Beta"), ("en", "Beta"), ("de", "Gamma") })
        {
            world[language, title].Revision = 2000;
            world[language, title].Html = Html($"{title} neu.");
        }

        // Beta's German text comes, its English one is refused: Beta stays as it was, whole.
        world.Busy = uri => uri.Host == "en.wikipedia.org" && uri.AbsolutePath.EndsWith("/Beta/html", StringComparison.Ordinal) ? 20 : null;
        var outcomes = await env.Articles.UpdateAsync(null, "/Wikipedia", Ct);

        Assert.Equal(["/Wikipedia/Alpha.md", "/Wikipedia/Beta.md", "/Wikipedia/Gamma.md"], outcomes.Select(o => o.Input));
        Assert.Null(outcomes[0].Refusal);
        Assert.Equal("Wikipedia asks us to wait; try again in 20 s.", outcomes[1].Refusal);
        Assert.Equal("Wikipedia asks us to wait; try again in 20 s.", outcomes[2].Refusal);
        Assert.Contains("Alpha neu.", (await NoteAsync(env, "/Wikipedia/Alpha.md")).Content, StringComparison.Ordinal);
        var beta = await NoteAsync(env, "/Wikipedia/Beta.md");
        Assert.Contains("Beta alt.", beta.Content, StringComparison.Ordinal);
        Assert.Equal([1000L, 1000L], beta.Source!.Languages.Values.Select(l => l.Revision));
        Assert.Contains("Beta old.", beta.Source.Bodies["en"], StringComparison.Ordinal);
        Assert.Contains("Gamma alt.", (await NoteAsync(env, "/Wikipedia/Gamma.md")).Content, StringComparison.Ordinal);
        // Nothing is asked once Wikipedia said to wait.
        var asked = world.Requests.ToList();
        Assert.Equal(asked.Count - 1, asked.FindLastIndex(r => r.Host == "en.wikipedia.org" && r.AbsolutePath.EndsWith("/Beta/html", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task An_article_Wikipedia_fails_on_leaves_the_others_to_update()
    {
        var env = await NewAsync(["de"], Schiller());
        Assert.All(await env.Articles.AddAsync(["Weimar", "Friedrich Schiller"], "/Wikipedia", Ct), o => Assert.Null(o.Refusal));
        env.World["de", "Weimar"].Revision = 2000;
        env.World["de", "Weimar"].Html = Html("Weimar ist eine Kulturstadt.");
        env.World.Down = uri => uri.Query.Contains("Friedrich", StringComparison.Ordinal);

        var outcomes = await env.Articles.UpdateAsync(null, "/Wikipedia", Ct);

        Assert.Equal(new AddOutcome("/Wikipedia/Friedrich Schiller.md", null, "Wikipedia answered 503."), outcomes[0]);
        Assert.Equal(new AddOutcome("/Wikipedia/Weimar.md", "/Wikipedia/Weimar.md", null), outcomes[1]);
        Assert.Contains("Kulturstadt", (await NoteAsync(env, "/Wikipedia/Weimar.md")).Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_article_whose_item_was_merged_is_updated_by_its_stored_titles()
    {
        var env = await NewAsync(["de"], Schiller());
        Assert.Null(Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)).Refusal);
        env.World["de", "Weimar"].Item = "Q99999";
        env.World["de", "Weimar"].Revision = 2000;
        env.World["de", "Weimar"].Html = Html("Weimar ist eine Kulturstadt.");

        var outcome = Assert.Single(await env.Articles.UpdateAsync("/Wikipedia/Weimar.md", null, Ct));

        Assert.Equal(new AddOutcome("/Wikipedia/Weimar.md", "/Wikipedia/Weimar.md", null), outcome);
        var weimar = await NoteAsync(env, "/Wikipedia/Weimar.md");
        Assert.Contains("Kulturstadt", weimar.Content, StringComparison.Ordinal);
        Assert.Equal(2000, weimar.Source!.Languages["de"].Revision);
    }

    private static FakeWikipediaWorld Poet()
    {
        var world = Schiller();
        world.Items["Q22670"] = (5, Naming("P106", "Q49757"));
        world.Labels["Q49757"] = ("en", "poet");
        world.Labels["Q214917"] = ("mul", "playwright");
        return world;
    }

    private static List<Uri> FactRequests(FakeWikipediaWorld world) =>
        [.. world.Requests.Where(r => r.Query.Contains("claims", StringComparison.Ordinal) || r.Query.Contains("props=labels", StringComparison.Ordinal))];

    [Fact]
    public async Task An_article_carries_its_items_facts_in_every_language()
    {
        var env = await NewAsync(["de", "en"], Poet());

        Assert.Null(Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Refusal);

        var note = await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md");
        Assert.Contains("\noccupation:\n  - poet\nGeboren: Marbach\n", note.Content, StringComparison.Ordinal);
        Assert.Contains("\noccupation:\n  - poet\nSpouse: Charlotte\n", await env.Articles.TextAsync("/Wikipedia/Friedrich Schiller.md", "en", Ct), StringComparison.Ordinal);
        Assert.Equal(5, note.Source!.Facts!.Revision);
    }

    [Fact]
    public async Task An_update_asks_for_facts_only_when_the_item_changed_and_writes_only_new_ones()
    {
        const string path = "/Wikipedia/Friedrich Schiller.md";
        var env = await NewAsync(["de"], Poet());
        await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct);
        var before = await NoteAsync(env, path);
        env.World.Requests.Clear();

        Assert.True(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Unchanged);
        Assert.Empty(FactRequests(env.World));

        // An edit of the item that touches none of the facts is no new version.
        env.World.Items["Q22670"] = (6, Naming("P106", "Q49757"));
        Assert.True(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Unchanged);
        Assert.Equal(before.Version, (await NoteAsync(env, path)).Version);
        // Nor is it asked about again, though the note still keeps the earlier revision.
        env.World.Requests.Clear();
        Assert.True(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Unchanged);
        Assert.Empty(FactRequests(env.World));

        env.World.Items["Q22670"] = (7, Naming("P106", "Q214917"));
        Assert.Equal(new AddOutcome(path, path, null), Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)));
        var after = await NoteAsync(env, path);
        Assert.Contains("\noccupation:\n  - playwright\n", after.Content, StringComparison.Ordinal);
        Assert.Equal(7, after.Source!.Facts!.Revision);
    }

    [Fact]
    public async Task An_article_never_fails_for_want_of_facts()
    {
        const string path = "/Wikipedia/Friedrich Schiller.md";
        var env = await NewAsync(["de"], Poet());
        env.World.Down = uri => uri.Query.Contains("claims", StringComparison.Ordinal);

        Assert.Equal(new AddOutcome("Friedrich Schiller", path, null) { FactsMissed = true }, Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)));
        Assert.Null((await NoteAsync(env, path)).Source!.Facts);

        // The next update brings them, though the article itself is the same.
        env.World.Down = _ => false;
        Assert.False(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Unchanged);
        Assert.Contains("  - poet\n", (await NoteAsync(env, path)).Content, StringComparison.Ordinal);

        // Those kept stay when Wikidata fails on newer ones, half way included, and the article's own update goes on.
        env.World.Down = uri => uri.Query.Contains("props=labels", StringComparison.Ordinal);
        env.World.Items["Q22670"] = (6, Naming("P106", "Q214917"));
        env.World["de", "Friedrich Schiller"].Revision = 2000;
        env.World["de", "Friedrich Schiller"].Html = Html("Schiller schrieb.");
        Assert.Null(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Refusal);
        var note = await NoteAsync(env, path);
        Assert.Contains("Schiller schrieb.", note.Content, StringComparison.Ordinal);
        Assert.Contains("  - poet\n", note.Content, StringComparison.Ordinal);
        Assert.Equal(5, note.Source!.Facts!.Revision);
    }

    /// <summary>As with an article added before there were facts.</summary>
    [Fact]
    public async Task An_item_without_facts_takes_the_infoboxs_label_too()
    {
        const string path = "/Wikipedia/Friedrich Schiller.md";
        var world = new FakeWikipediaWorld();
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet.", ("Born", "Marbach")), "German poet");
        world.Down = uri => uri.Query.Contains("claims", StringComparison.Ordinal);
        var env = await NewAsync(["en"], world);
        await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct);
        Assert.Contains("Born: Marbach", (await NoteAsync(env, path)).Content, StringComparison.Ordinal);

        env.World.Down = _ => false;
        await env.Articles.UpdateAsync(path, null, Ct);

        Assert.DoesNotContain("Born:", (await NoteAsync(env, path)).Content, StringComparison.Ordinal);
        Assert.True(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Unchanged);
    }

    [Fact]
    public async Task Facts_older_than_the_items_revision_are_asked_for_again()
    {
        const string path = "/Wikipedia/Friedrich Schiller.md";
        var env = await NewAsync(["de"], Poet());
        await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct);
        var (old, edited) = (env.World.Items["Q22670"], (6L, Naming("P106", "Q214917")));
        env.World.Items["Q22670"] = edited;
        env.World.Down = uri =>
        {
            if (uri.Query.Contains("claims", StringComparison.Ordinal)) env.World.Items["Q22670"] = old;
            return false;
        };
        Assert.True(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Unchanged);

        env.World.Down = _ => false;
        env.World.Items["Q22670"] = edited;
        await env.Articles.UpdateAsync(path, null, Ct);

        Assert.Contains("  - playwright\n", (await NoteAsync(env, path)).Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Wikimedia_busy_at_the_facts_keeps_the_article()
    {
        var env = await NewAsync(["de"], Poet());
        env.World.Busy = uri => uri.Query.Contains("claims", StringComparison.Ordinal) ? 60 : null;

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Equal((null, true), (outcome.Refusal, outcome.FactsMissed));
        Assert.Contains("Schiller war ein Dichter", (await NoteAsync(env, outcome.Path!)).Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Facts_stay_with_a_new_main_language_and_come_with_an_item_joined_later()
    {
        const string path = "/Wikipedia/Friedrich Schiller.md";
        var env = await NewAsync(["de", "en"], Poet());
        env.World["de", "Friedrich Schiller"].Item = null;
        await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct);
        Assert.Null((await NoteAsync(env, path)).Source!.Facts);

        env.World["de", "Friedrich Schiller"].Item = "Q22670";
        await env.Articles.UpdateAsync(path, null, Ct);
        Assert.Contains("  - poet\n", (await NoteAsync(env, path)).Content, StringComparison.Ordinal);

        await env.Articles.SetMainAsync(path, "en", Ct);
        Assert.Contains("\noccupation:\n  - poet\nSpouse: Charlotte\n", (await NoteAsync(env, path)).Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_large_article_keeps_only_the_history_that_fits_in_one_stored_note()
    {
        var env = await NewAsync(["de"], Schiller());
        Assert.Null(Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)).Refusal);
        var now = await NoteAsync(env, "/Wikipedia/Weimar.md");
        // A million bytes of Cyrillic a state: three million once sealed, where JSON escapes each letter.
        string Text(char c) => new(c, 500_000);
        var at = DateTime.UtcNow;
        var history = Enumerable.Range(0, NoteWriter.HistoryLimit).Select(i => new HistoryEntry(Text((char)('а' + i)), "Wikipedia", at, Ref: WriterRef.ForSource("wikipedia"))).ToList();
        var source = now.Source! with { Bodies = new Dictionary<string, string> { ["de"] = Text('ж') } };
        var next = NoteWriter.Next(now, Text('ж'), "Wikipedia", WriterRef.ForSource("wikipedia"), at) with { History = history, Source = source };

        var fitted = WikipediaArticles.Fitted(now, next)!;

        Assert.InRange(fitted.History.Count, 1, NoteWriter.HistoryLimit - 1);
        Assert.Equal(history.Take(fitted.History.Count), fitted.History);
        Assert.Empty(await env.Store.TryCommitAsync(new NoteBatch { Replaces = { (now, fitted) } }, "Wikipedia", WriterRef.ForSource("wikipedia"), at, Ct));
        Assert.Equal(fitted.History.Count, (await NoteAsync(env, "/Wikipedia/Weimar.md")).History.Count);

        var tooLarge = next with { Source = source with { Bodies = new Dictionary<string, string> { ["de"] = Text('ж'), ["en"] = Text('ж'), ["fi"] = Text('ж'), ["ru"] = Text('ж'), ["uk"] = Text('ж') } } };
        Assert.Null(WikipediaArticles.Fitted(now, tooLarge));
    }

    [Fact]
    public async Task Adding_an_article_turns_the_links_to_it_internal_and_leaves_her_notes_alone()
    {
        var env = await NewAsync(["de"], Schiller());
        const string Own = "Mehr in [Weimar](https://de.wikipedia.org/wiki/Weimar).\n";
        await WriteOwnAsync(env, "/Wikipedia/Meine Notiz.md", Own);
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia/Leute", Ct));
        Assert.Contains("[Weimar](https://de.wikipedia.org/wiki/Weimar)", (await NoteAsync(env, "/Wikipedia/Leute/Friedrich Schiller.md")).Content, StringComparison.Ordinal);

        Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia/Orte", Ct));

        var schiller = await NoteAsync(env, "/Wikipedia/Leute/Friedrich Schiller.md");
        Assert.Contains("[Weimar](/Orte/Weimar.md)", schiller.Content, StringComparison.Ordinal);
        Assert.Contains("[Weimar](https://de.wikipedia.org/wiki/Weimar)", schiller.Source!.Bodies["de"], StringComparison.Ordinal);
        Assert.Contains("[Friedrich Schiller](https://de.wikipedia.org/wiki/Friedrich_Schiller)", schiller.Content, StringComparison.Ordinal);
        Assert.Equal(Own, (await NoteAsync(env, "/Wikipedia/Meine Notiz.md")).Content);
    }

    [Fact]
    public async Task SetMain_recomposes_without_fetch()
    {
        var env = await NewAsync(["de", "en"], Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        var before = await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md");
        var asked = env.World.Requests.Count;

        await env.Articles.SetMainAsync("/Wikipedia/Friedrich Schiller.md", "en", Ct);

        Assert.Equal(asked, env.World.Requests.Count);
        var note = await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md");
        Assert.Equal("en", note.Source!.Main);
        Assert.Equal(before.History.Count + 1, note.History.Count);
        Assert.Equal(WriterRef.ForSource("wikipedia"), note.Ref);
        Assert.Equal($"Main language set to English by {env.Caller.Writer}", note.Message);
        Assert.Contains("Schiller was a poet", note.Content, StringComparison.Ordinal);
        Assert.Contains("Spouse: Charlotte", note.Content, StringComparison.Ordinal);
        Assert.Contains("language: en", note.Content, StringComparison.Ordinal);
        Assert.DoesNotContain("Geboren", note.Content, StringComparison.Ordinal);

        // Setting it again changes nothing; a language not stored is refused.
        await env.Articles.SetMainAsync("/Wikipedia/Friedrich Schiller.md", "en", Ct);
        Assert.Equal(note.History.Count, (await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md")).History.Count);
        var missing = await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.SetMainAsync("/Wikipedia/Friedrich Schiller.md", "fi", Ct));
        Assert.Equal((WikipediaRefusedException.NotStored, "/Wikipedia/Friedrich Schiller.md has no text in fi."), (missing.Code, missing.Message));
    }

    [Fact]
    public async Task State_view_is_callers_first_stored()
    {
        var env = await NewAsync(["fi", "en", "de"], Schiller());
        var path = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Path!;
        await env.Articles.SetMainAsync(path, "de", Ct);

        var state = await env.Articles.CheckAsync(path, Ct, ask: false);

        Assert.Equal(("de", "en", true), (state.Main, state.View, state.MayMain));
        Assert.Equal(["en", "de"], state.Languages);
    }

    [Fact]
    public async Task Reordering_own_languages_writes_nothing()
    {
        var env = await NewAsync(["de", "en"], Schiller());
        var path = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Path!;
        var before = await NoteAsync(env, path);

        using (var put = await env.User.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "en", "de" } }))
        {
            Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        }

        var after = await NoteAsync(env, path);
        Assert.Equal((before.Revision, before.Content, "de"), (after.Revision, after.Content, after.Source!.Main));
        Assert.Equal("en", (await env.Articles.CheckAsync(path, Ct, ask: false)).View);
    }

    [Fact]
    public async Task An_agents_requests_count_against_its_limits_one_each_and_hers_apart()
    {
        var her = await NewAsync(["de"], Schiller());
        var limits = new FetchLimits(Options.Create(new KumbuOptions { Curl = new CurlOptions { PerHour = 4 } }), her.Time);
        var agent = await AgentAsync(her, limits);
        Assert.Equal("/Wikipedia/Weimar.md", Assert.Single(await agent.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)).Path);
        Assert.Equal(4, her.World.Requests.Count);

        var outcome = Assert.Single(await agent.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Equal(
            new AddOutcome("Friedrich Schiller", null, "You've fetched 4 times in the last hour, the most this server allows; try again later.") { Code = FetchRefusals.RateLimited },
            outcome);
        Assert.Equal(4, her.World.Requests.Count);
        Assert.Empty(await app.PublicApi.Services.GetRequiredService<FetchLog>().ListAsync(her.Caller, new FetchLogQuery(Vault, null, null), FetchLog.MaxList, Ct));
        var search = await Assert.ThrowsAsync<WikipediaRefusedException>(() => agent.Articles.SearchAsync("Weimar", null, Ct));
        Assert.Equal(FetchRefusals.RateLimited, search.Code);

        var own = Make(her.User, her.Caller, her.World, her.Time, her.Cache, limits);
        Assert.Null(Assert.Single(await own.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Refusal);
        her.Time.Advance(TimeSpan.FromHours(1));
        Assert.Null(Assert.Single(await agent.Articles.AddAsync(["Schiller (Band)"], "/Wikipedia", Ct)).Refusal);
    }

    [Fact]
    public async Task Her_session_counts_each_of_her_requests_once_against_a_limit_of_its_own()
    {
        var world = Schiller();
        var limits = new FetchLimits(Options.Create(new KumbuOptions { Curl = new CurlOptions { PerHour = 1 } }), TimeProvider.System);
        var her = await NewAsync(["de"], world, limits);

        var outcome = Assert.Single(await her.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        Assert.Equal("/Wikipedia/Weimar.md", outcome.Path);
        Assert.True(world.Requests.Count > 1);
        var next = Make(her.User, her.Caller, world, her.Time, her.Cache, sessionLimits: limits);
        var asked = world.Requests.Count;
        Assert.Equal(FetchRefusals.RateLimited, (await Assert.ThrowsAsync<WikipediaRefusedException>(() => next.Articles.SearchAsync("Weimar", null, Ct))).Code);
        Assert.Equal(asked, world.Requests.Count);
    }

    [Fact]
    public async Task Her_own_session_fetches_without_the_switch_or_the_log()
    {
        var env = await NewAsync(["de"], Schiller());

        Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        Assert.NotEmpty(env.World.Requests);
        Assert.Empty(await app.PublicApi.Services.GetRequiredService<FetchLog>().ListAsync(env.Caller, new FetchLogQuery(Vault, null, null), FetchLog.MaxList, Ct));
    }

    [Fact]
    public async Task A_page_without_an_item_comes_in_with_its_one_language()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Ganz neuer Artikel", null, Html("Erst seit gestern."));
        var env = await NewAsync(["de", "en"], world);

        var outcome = Assert.Single(await env.Articles.AddAsync(["https://de.wikipedia.org/wiki/Ganz_neuer_Artikel"], "/Wikipedia", Ct));

        var source = (await NoteAsync(env, outcome.Path!)).Source!;
        Assert.Null(source.Item);
        Assert.Equal(["de"], source.Languages.Keys);
        Assert.Equal("Already in /Wikipedia/Ganz neuer Artikel.md.", Assert.Single(await env.Articles.AddAsync(["Ganz neuer Artikel"], "/Wikipedia", Ct)).Refusal);
    }

    [Fact]
    public async Task Check_names_newer_and_gained_languages_once_an_hour()
    {
        var world = Schiller();
        world.Remove("en", "Friedrich Schiller");
        var env = await NewAsync(["de", "en"], world);
        var path = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Path!;
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet."));
        world["de", "Friedrich Schiller"].Revision = 2000;

        var state = await env.Articles.CheckAsync(path, Ct);

        Assert.Equal("de", state.Main);
        Assert.Equal(["de"], state.Languages);
        Assert.Equal(["de"], state.Newer);
        Assert.Equal(["en"], state.Gained);
        Assert.Equal("https://de.wikipedia.org/wiki/Friedrich_Schiller", state.Url);

        var asked = world.Requests.Count;
        await env.Articles.CheckAsync(path, Ct);
        Assert.Equal(asked, world.Requests.Count);
        env.Time.Advance(TimeSpan.FromMinutes(61));
        await env.Articles.CheckAsync(path, Ct);
        Assert.True(world.Requests.Count > asked);

        // The update brings the new revision and the gained language, and the check says so at once.
        Assert.Null(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Refusal);
        var after = await env.Articles.CheckAsync(path, Ct);
        Assert.Equal(["de", "en"], after.Languages);
        Assert.Empty(after.Newer);
        Assert.Empty(after.Gained);
    }

    [Fact]
    public async Task An_update_of_another_language_alone_ends_its_newer_at_once()
    {
        var world = Schiller();
        var env = await NewAsync(["de", "en"], world);
        var path = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Path!;
        world["en", "Friedrich Schiller"].Revision = 2000;
        world["en", "Friedrich Schiller"].Html = Html("Schiller was a poet and playwright.");
        var before = await NoteAsync(env, path);
        Assert.Equal(["en"], (await env.Articles.CheckAsync(path, Ct)).Newer);

        Assert.Null(Assert.Single(await env.Articles.UpdateAsync(path, null, Ct)).Refusal);

        // The shown text, and so the note's version, stayed as it was.
        Assert.Equal(before.Version, (await NoteAsync(env, path)).Version);
        Assert.Empty((await env.Articles.CheckAsync(path, Ct)).Newer);
    }

    [Fact]
    public async Task An_article_gone_from_Wikipedia_keeps_its_last_copy()
    {
        var env = await NewAsync(["de"], Schiller());
        var path = Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)).Path!;
        var before = await NoteAsync(env, path);
        env.World.Remove("de", "Weimar");

        var outcome = Assert.Single(await env.Articles.UpdateAsync(path, null, Ct));

        Assert.Equal("Weimar is no longer on Wikipedia; the last copy stays.", outcome.Refusal);
        Assert.Equal(before.Content, (await NoteAsync(env, path)).Content);
    }

    [Fact]
    public async Task Search_joins_the_hits_of_her_languages_by_item_and_names_where_one_already_is()
    {
        var env = await NewAsync(["de", "en"], Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia/Leute", Ct));

        var rows = await env.Articles.SearchAsync("Schiller", "/Wikipedia", Ct);

        Assert.Equal(2, rows.Count);
        var poet = rows.Single(r => r.Item == "Q22670");
        Assert.Equal([new RowLanguage("de", "Friedrich Schiller", "deutscher Dichter"), new RowLanguage("en", "Friedrich Schiller", "German poet")], poet.Languages);
        Assert.Equal("/Wikipedia/Leute/Friedrich Schiller.md", poet.Already);
        var band = rows.Single(r => r.Item == "Q154512");
        Assert.Equal([new RowLanguage("de", "Schiller (Band)", "deutsche Elektro-Band")], band.Languages);
        Assert.Null(band.Already);
        Assert.False(band.Disambiguation);
    }

    [Fact]
    public async Task Meanings_lists_the_articles_a_disambiguation_page_leads_to()
    {
        var world = new FakeWikipediaWorld();
        world.Add("en", "Mercury", "Q1", "<html><body><p><b>Mercury</b> may refer to:</p><ul>"
            + "<li><a rel=\"mw:WikiLink\" href=\"./Mercury_(planet)\">Mercury (planet)</a>, the closest planet to the Sun</li>"
            + "<li><a rel=\"mw:WikiLink\" href=\"./Mercury_(element)\">Mercury (element)</a>, a metal</li></ul></body></html>", disambiguation: true);
        world.Add("en", "Mercury (planet)", "Q308", Html("A planet."));
        world.Add("de", "Merkur (Planet)", "Q308", Html("Ein Planet."));
        world.Add("en", "Mercury (element)", "Q925", Html("A metal."));
        var env = await NewAsync(["de", "en"], world);

        var rows = await env.Articles.MeaningsAsync("en", "Mercury", null, Ct);

        Assert.Equal(["Q308", "Q925"], rows.Select(r => r.Item));
        Assert.Equal(["de", "en"], rows[0].Languages.Select(l => l.Language));
        Assert.Equal("the closest planet to the Sun", rows[0].Languages.Single(l => l.Language == "en").Description);
    }

    [Fact]
    public async Task An_article_too_complex_or_too_long_is_refused_alone()
    {
        var world = Schiller();
        world.Add("de", "Verschachtelt", "Q5", "<html><body>" + string.Concat(Enumerable.Repeat("<div>", 50_000)) + "tief</body></html>");
        world.Add("de", "Lang", "Q6", Html(string.Concat(Enumerable.Repeat("Sehr lang. ", 100_000))));
        var env = await NewAsync(["de"], world);

        var outcomes = await env.Articles.AddAsync(["Verschachtelt", "Lang", "Weimar"], "/Wikipedia", Ct);

        Assert.Null(outcomes[0].Path);
        Assert.NotNull(outcomes[0].Refusal);
        Assert.Equal(new AddOutcome("Lang", null, "Lang is longer than a note may be (1048576 bytes, 1 MiB); nothing was added."), outcomes[1]);
        Assert.Equal("/Wikipedia/Weimar.md", outcomes[2].Path);
        Assert.Single(await env.Store.ListNotesUnderAsync(P("/Wikipedia"), Ct));
    }

    [Fact]
    public async Task Her_languages_default_to_English()
    {
        var env = await NewAsync(null, Schiller());

        var outcome = Assert.Single(await env.Articles.AddAsync(["Q22670"], "/Wikipedia", Ct));

        Assert.Equal(["en"], (await NoteAsync(env, outcome.Path!)).Source!.Languages.Keys);
        Assert.Null(await Setting.ReadAsync(env.User.User.Id, Ct));
    }

    [Fact]
    public async Task The_app_makes_the_articles_for_a_request()
    {
        var env = await NewAsync(["de"]);
        using var scope = app.PublicApi.Services.CreateScope();
        var context = new Microsoft.AspNetCore.Http.DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Features.Set(env.Caller);
        var accessor = scope.ServiceProvider.GetRequiredService<Microsoft.AspNetCore.Http.IHttpContextAccessor>();
        accessor.HttpContext = context;
        try
        {
            Assert.NotNull(scope.ServiceProvider.GetRequiredService<WikipediaArticles>());
        }
        finally
        {
            accessor.HttpContext = null;
        }
    }

    private static async Task MarkReadOnlyAsync(Env env, string path)
    {
        using var marked = await env.User.SendAsync(HttpMethod.Put, "/api/protection", new { path, readOnly = true });
        Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
    }

    [Fact]
    public async Task A_read_only_article_is_refused_alone_in_update_all()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Alpha", "Q1", Html("Alpha alt."));
        world.Add("de", "Beta", "Q2", Html("Beta alt."));
        world.Add("de", "Gamma", "Q3", Html("Gamma alt."));
        var env = await NewAsync(["de"], world);
        Assert.All(await env.Articles.AddAsync(["Alpha", "Beta", "Gamma"], "/Wikipedia", Ct), o => Assert.Null(o.Refusal));
        await MarkReadOnlyAsync(env, "/Wikipedia/Beta.md");
        foreach (var title in new[] { "Alpha", "Beta", "Gamma" })
        {
            world["de", title].Revision = 2000;
            world["de", title].Html = Html($"{title} neu.");
        }

        var asked = world.Requests.Count;
        var outcomes = await env.Articles.UpdateAsync(null, "/Wikipedia", Ct);

        Assert.Equal(new AddOutcome("/Wikipedia/Beta.md", null, "/Wikipedia/Beta.md is read-only; it wasn't updated."), outcomes[1]);
        Assert.Null(outcomes[0].Refusal);
        Assert.Null(outcomes[2].Refusal);
        Assert.Contains("Alpha neu.", (await NoteAsync(env, "/Wikipedia/Alpha.md")).Content, StringComparison.Ordinal);
        Assert.Contains("Beta alt.", (await NoteAsync(env, "/Wikipedia/Beta.md")).Content, StringComparison.Ordinal);
        Assert.Contains("Gamma neu.", (await NoteAsync(env, "/Wikipedia/Gamma.md")).Content, StringComparison.Ordinal);
        Assert.DoesNotContain(world.Requests.Skip(asked), r => r.ToString().Contains("Beta", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Adding_an_article_a_read_only_article_links_to_succeeds_and_leaves_that_one_as_it_is()
    {
        var env = await NewAsync(["de"], Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        await MarkReadOnlyAsync(env, "/Wikipedia/Friedrich Schiller.md");
        var before = (await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md")).Content;

        Assert.Equal(new AddOutcome("Weimar", "/Wikipedia/Weimar.md", null), Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)));

        Assert.Equal(before, (await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md")).Content);
        Assert.Equal(new AddOutcome("Schiller (Band)", "/Wikipedia/Schiller.md", null), Assert.Single(await env.Articles.AddAsync(["Schiller (Band)"], "/Wikipedia", Ct)));
        Assert.Contains(await env.Articles.UpdateAsync(null, "/Wikipedia", Ct), o => o.Refusal is null);
        var marked = await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.SetMainAsync("/Wikipedia/Friedrich Schiller.md", "de", Ct));
        Assert.Equal((WikipediaRefusedException.ReadOnly, "/Wikipedia/Friedrich Schiller.md is read-only; its main language stays."), (marked.Code, marked.Message));
        Assert.Equal(before, (await NoteAsync(env, "/Wikipedia/Friedrich Schiller.md")).Content);
    }

    [Fact]
    public async Task Two_adds_of_one_item_at_once_make_one_note()
    {
        var env = await NewAsync(["de", "en"], Schiller());
        var other = Make(env.User, env.Caller, env.World, env.Time, env.Cache);

        var both = await Task.WhenAll(
            env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia/A", Ct), other.Articles.AddAsync(["https://en.wikipedia.org/wiki/Friedrich_Schiller"], "/Wikipedia/B", Ct));

        var outcomes = both.Select(Assert.Single).ToList();
        var path = Assert.Single(await env.Store.ListNotesUnderAsync(P("/Wikipedia"), Ct)).Value;
        Assert.Single(outcomes, o => o.Refusal is null && o.Path == path);
        Assert.Single(outcomes, o => o.Refusal == $"Already in {path}." && o.Path == path);
    }

    [Fact]
    public async Task A_read_only_vault_is_refused_before_any_request()
    {
        var env = await NewAsync(["de"], Schiller());
        await MarkReadOnlyAsync(env, "/Wikipedia");

        var refused = await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));
        await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.UpdateAsync(null, "/Wikipedia", Ct));

        Assert.Equal(WikipediaRefusedException.ReadOnly, refused.Code);
        Assert.Equal("Nothing was changed: vault Wikipedia is read-only (by you).", refused.Message);
        Assert.Empty(env.World.Requests);
    }

    [Fact]
    public async Task Paths_that_are_no_folder_or_no_article_are_refused()
    {
        var env = await NewAsync(["de"], Schiller());
        await WriteOwnAsync(env, "/Wikipedia/Notiz.md", "Meine Notiz.\n");

        Assert.Equal(WikipediaRefusedException.NotFolder, (await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.AddAsync(["Weimar"], "/Wikipedia/Notiz.md", Ct))).Code);
        Assert.Equal(WikipediaRefusedException.NotArticle, (await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.CheckAsync("/Wikipedia/Notiz.md", Ct))).Code);
        Assert.Equal(WikipediaRefusedException.NotArticle, (await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.UpdateAsync("/Wikipedia/Notiz.md", null, Ct))).Code);
        Assert.Equal(WikipediaRefusedException.NotArticle, (await Assert.ThrowsAsync<WikipediaRefusedException>(() => env.Articles.UpdateAsync("Wikipedia/Weimar.md", null, Ct))).Code);
        Assert.Empty(env.World.Requests);
    }

    private static async Task MarkNotForAiAsync(Env env, string path)
    {
        using var marked = await env.User.SendAsync(HttpMethod.Put, "/api/protection", new { path, notForAi = true });
        Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
    }

    [Fact]
    public async Task An_agents_direct_add_and_update_name_it_in_the_history()
    {
        var her = await NewAsync(["de"], Schiller());
        var agent = await AgentAsync(her);

        Assert.Null(Assert.Single(await agent.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Refusal);
        var added = await NoteAsync(her, "/Wikipedia/Friedrich Schiller.md");
        Assert.Equal(($"Added by {agent.Caller.Writer}", WriterRef.ForSource("wikipedia")), (added.Message, added.Ref));

        her.World["de", "Friedrich Schiller"].Html = Html("Schiller war ein großer Dichter.", ("Geboren", "Marbach"));
        her.World["de", "Friedrich Schiller"].Revision = 2000;
        Assert.Null(Assert.Single(await agent.Articles.UpdateAsync("/Wikipedia/Friedrich Schiller.md", null, Ct)).Refusal);
        Assert.Equal($"Updated by {agent.Caller.Writer}", (await NoteAsync(her, "/Wikipedia/Friedrich Schiller.md")).Message);

        // Hers, too, as the main language's change names her.
        Assert.Null(Assert.Single(await her.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)).Refusal);
        Assert.Equal($"Added by {her.Caller.Writer}", (await NoteAsync(her, "/Wikipedia/Weimar.md")).Message);
    }

    [Fact]
    public async Task An_agent_adding_where_a_note_is_hidden_from_it_takes_another_name()
    {
        var her = await NewAsync(["de"], Schiller());
        await WriteOwnAsync(her, "/Wikipedia/Weimar.md", "Meine Reise nach Weimar.\n");
        await MarkNotForAiAsync(her, "/Wikipedia/Weimar.md");
        var agent = await AgentAsync(her);

        var outcome = Assert.Single(await agent.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        Assert.Equal(new AddOutcome("Weimar", "/Wikipedia/Weimar (2).md", null), outcome);
        Assert.Equal("Meine Reise nach Weimar.\n", (await NoteAsync(her, "/Wikipedia/Weimar.md")).Content);
    }

    [Fact]
    public async Task An_agent_s_relink_leaves_an_article_hidden_from_it_untouched()
    {
        var her = await NewAsync(["de"], Schiller());
        Assert.Single(await her.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        await MarkNotForAiAsync(her, "/Wikipedia/Friedrich Schiller.md");
        var before = await NoteAsync(her, "/Wikipedia/Friedrich Schiller.md");
        var agent = await AgentAsync(her);

        Assert.Equal(new AddOutcome("Weimar", "/Wikipedia/Weimar.md", null), Assert.Single(await agent.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct)));

        var after = await NoteAsync(her, "/Wikipedia/Friedrich Schiller.md");
        Assert.Equal(before.Content, after.Content);
        Assert.Equal(before.Revision, after.Revision);
    }

    [Fact]
    public async Task An_agent_adding_an_item_hidden_from_it_is_told_only_that_it_is_there()
    {
        var her = await NewAsync(["de"], Schiller());
        Assert.Single(await her.Articles.AddAsync(["Weimar"], "/Wikipedia/Geheim", Ct));
        await MarkNotForAiAsync(her, "/Wikipedia/Geheim/Weimar.md");
        var agent = await AgentAsync(her);

        var outcomes = await agent.Articles.AddAsync(["Weimar", "Q3955"], "/Wikipedia", Ct);

        Assert.All(outcomes, o => Assert.Equal(new AddOutcome(o.Input, null, "This article is already in the vault."), o));
        Assert.Single(await her.Store.ListNotesUnderAsync(P("/Wikipedia"), Ct));
    }

    [Fact]
    public async Task An_update_built_on_a_state_changed_meanwhile_is_refused()
    {
        var env = await NewAsync(["de", "en"], Schiller());
        var path = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct)).Path!;
        env.World["de", "Friedrich Schiller"].Revision = 2000;
        env.World["de", "Friedrich Schiller"].Html = Html("Schiller war ein großer Dichter.");

        // Her change of the main language lands while the update fetches: it is kept, and the update says so.
        var changed = false;
        env.World.Busy = uri =>
        {
            if (!changed && uri.AbsolutePath.EndsWith("/html", StringComparison.Ordinal))
            {
                changed = true;
                Make(env.User, env.Caller, env.World, env.Time, env.Cache).Articles.SetMainAsync(path, "en", Ct).GetAwaiter().GetResult();
            }

            return null;
        };

        var outcome = Assert.Single(await env.Articles.UpdateAsync(path, null, Ct));

        Assert.Equal(new AddOutcome(path, null, $"{path} changed meanwhile; nothing was updated."), outcome);
        var note = await NoteAsync(env, path);
        Assert.Equal("en", note.Source!.Main);
        Assert.DoesNotContain("großer", note.Source.Bodies["de"], StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_article_stays_marked_as_another_writers_after_she_restores_moves_or_archives_it()
    {
        var her = await NewAsync(["de"], Schiller());
        Assert.Single(await her.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));
        var labels = ActivatorUtilities.CreateInstance<WriterLabels>(app.PublicApi.Services, her.Caller);
        var shell = new Shell(her.Store, new NoteWriter(her.Store, her.Time, her.Caller), new NoteMover(her.Store, her.Time, her.Caller), labels: labels);
        async Task<string> RunAsync(string line)
        {
            var result = await shell.RunAsync(line, Ct);
            Assert.False(result.IsError, result.Output);
            return result.Output;
        }

        await RunAsync("rm /Wikipedia/Weimar.md");
        await RunAsync("restore /Wikipedia/Weimar.md");
        var restored = await NoteAsync(her, "/Wikipedia/Weimar.md");
        Assert.NotNull(restored.Source);
        Assert.StartsWith($"[/Wikipedia/Weimar.md: {WriterMarks.Mark}]\n", await RunAsync("cat /Wikipedia/Weimar.md"));

        await RunAsync("mv /Wikipedia/Weimar.md /Wikipedia/Places/Weimar.md");
        Assert.StartsWith($"[/Wikipedia/Places/Weimar.md: {WriterMarks.Mark}]\n", await RunAsync("cat /Wikipedia/Places/Weimar.md"));

        await RunAsync("archive /Wikipedia/Places/Weimar.md");
        var archived = (await her.Store.ListNotesUnderAsync(P("/Wikipedia"), Ct)).Single(p => p.Value.Contains("_archive", StringComparison.Ordinal));
        Assert.StartsWith($"[{archived.Value}: {WriterMarks.Mark}]\n", await RunAsync($"cat \"{archived.Value}\""));
    }

    [Fact]
    public async Task An_articles_text_is_never_her_own_to_an_agent()
    {
        var her = await NewAsync(["de"], Schiller());
        var labels = ActivatorUtilities.CreateInstance<WriterLabels>(app.PublicApi.Services, her.Caller);

        Assert.False(await labels.IsOwnAsync(Vault, WriterRef.ForSource("wikipedia"), Ct));
        Assert.True(await labels.IsOwnAsync(Vault, WriterRef.ForOwner(WriterRef.Session, null), Ct));
    }
}
