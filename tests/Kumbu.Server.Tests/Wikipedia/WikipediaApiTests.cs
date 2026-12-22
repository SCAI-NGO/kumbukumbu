// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>The web app's routes to Wikipedia articles in any vault and her languages (the mount vaults design §7, the
/// external notes design §4 and §5.4), against a fake Wikipedia: sessions only, input bounded at the boundary, write
/// needed to add or update, and each refusal its own status.</summary>
[Collection("app")]
public sealed class WikipediaApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Vault = "Wikipedia";

    private WebApplicationFactory<Program>? _api, _off;

    private FakeWikipediaWorld World { get; } = Schiller();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => _api ??= WithWorld(app.PublicApi);

    /// <summary>The same server with <c>KUMBU_WIKIPEDIA</c> off.</summary>
    private WebApplicationFactory<Program> Off => _off ??= WithWorld(app.PublicApi.WithWebHostBuilder(b => b.UseSetting("Kumbu:Wikipedia:Enabled", "false")));

    private WebApplicationFactory<Program> WithWorld(WebApplicationFactory<Program> api) => api.WithWebHostBuilder(b => b.ConfigureTestServices(services =>
        services.AddHttpClient(Kumbu.Server.Wikipedia.WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => World)));

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
        if (_off is not null) await _off.DisposeAsync();
    }

    private static FakeWikipediaWorld Schiller()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Html("Schiller war ein Dichter in [[Weimar]].", ("Geboren", "Marbach")), "deutscher Dichter");
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet in [[Weimar]].", ("Spouse", "Charlotte")), "German poet");
        world.Add("de", "Weimar", "Q3955", Html("Weimar ist eine Stadt."));
        world.Add("en", "Mercury", "Q1", "<html><body><p><b>Mercury</b> may refer to:</p><ul>"
            + "<li><a rel=\"mw:WikiLink\" href=\"./Mercury_(planet)\">Mercury (planet)</a>, the closest planet to the Sun</li></ul></body></html>", disambiguation: true);
        world.Add("en", "Mercury (planet)", "Q308", Html("A planet."));
        return world;
    }

    /// <summary>A user with her languages, her vault Arbeit, and an ordinary vault for articles unless <paramref name="vault"/> is false.</summary>
    private async Task<RestClient> UserAsync(bool vault = true, string[]? languages = null)
    {
        var user = (await RestClient.NewAsync(app.PublicApi, "Arbeit")).On(Api);
        if (vault)
        {
            using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = Vault });
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        using var saved = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = languages ?? ["de", "en"] });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        return user;
    }

    private static async Task<JsonNode> OkAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task AddSchillerAsync(RestClient user, string folder = "/Wikipedia")
    {
        using var added = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Friedrich Schiller" }, folder });
        var outcome = (await OkAsync(added)).AsArray().Single()!;
        Assert.Null(outcome["refusal"]);
        Assert.Equal($"{folder}/Friedrich Schiller.md", outcome["path"]!.GetValue<string>());
    }

    // ----- Search and meanings

    [Fact]
    public async Task An_article_is_never_added_to_a_skills_folder_through_the_api()
    {
        var user = await UserAsync();

        using var added = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Weimar" }, folder = "/Arbeit/_skills/tool" });

        Assert.Equal(HttpStatusCode.Forbidden, added.StatusCode);
        var body = await RestClient.JsonAsync(added);
        Assert.Equal(Refusals.NotForSkills, body["code"]!.GetValue<string>());
        Assert.Equal(Refusals.ArticleInSkills, body["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task Search_gives_one_row_per_item_with_her_languages()
    {
        var user = await UserAsync();

        using var response = await user.GetAsync("/api/wikipedia/search?q=Friedrich%20Schiller");

        var row = (await OkAsync(response)).AsArray().Single(r => r!["item"]!.GetValue<string>() == "Q22670")!;
        Assert.Equal(["de", "en"], row["languages"]!.AsArray().Select(l => l!["language"]!.GetValue<string>()));
        Assert.False(row["disambiguation"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Meanings_lists_what_a_disambiguation_page_leads_to()
    {
        var user = await UserAsync();

        using var response = await user.GetAsync("/api/wikipedia/meanings?lang=en&title=Mercury");

        Assert.Equal(["Q308"], (await OkAsync(response)).AsArray().Select(r => r!["item"]!.GetValue<string>()));
    }

    [Theory]
    [InlineData("/api/wikipedia/search")]
    [InlineData("/api/wikipedia/search?q=")]
    [InlineData("/api/wikipedia/meanings?lang=en")]
    [InlineData("/api/wikipedia/meanings?lang=..%2F&title=Mercury")]
    [InlineData("/api/wikipedia/meanings?lang=xx&title=Mercury")]
    public async Task Search_and_meanings_refuse_input_that_is_missing_or_not_known(string url)
    {
        var user = await UserAsync();

        using var response = await user.GetAsync(url);

        // An empty q is no question to ask; it answers nothing rather than refusing.
        Assert.Equal(url.EndsWith("q=", StringComparison.Ordinal) ? HttpStatusCode.OK : HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Empty(World.Requests);
    }

    [Fact]
    public async Task Search_takes_at_most_300_characters()
    {
        var user = await UserAsync();

        using var fine = await user.GetAsync($"/api/wikipedia/search?q={new string('a', 300)}");
        using var long_ = await user.GetAsync($"/api/wikipedia/search?q={new string('a', 301)}");

        Assert.Equal(HttpStatusCode.OK, fine.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, long_.StatusCode);
    }

    // ----- Add, update, state and text

    [Fact]
    public async Task Adds_an_article_and_shows_its_state_and_each_stored_language()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);

        using var state = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");
        var view = await OkAsync(state);
        Assert.Equal("de", view["main"]!.GetValue<string>());
        Assert.Equal("de", view["view"]!.GetValue<string>());
        Assert.True(view["mayMain"]!.GetValue<bool>());
        Assert.Equal(["de", "en"], view["languages"]!.AsArray().Select(l => l!.GetValue<string>()));
        Assert.Equal("https://de.wikipedia.org/wiki/Friedrich_Schiller", view["url"]!.GetValue<string>());

        using var text = await user.GetAsync("/api/wikipedia/text?path=%2FWikipedia%2FFriedrich%20Schiller.md&lang=en");
        var markdown = (await OkAsync(text))["markdown"]!.GetValue<string>();
        Assert.Contains("Schiller was a poet", markdown, StringComparison.Ordinal);
        Assert.Contains("language: en", markdown, StringComparison.Ordinal);
        Assert.Contains("Spouse: Charlotte", markdown, StringComparison.Ordinal);

        // Not stored: no text to give; not a language: refused.
        using var missing = await user.GetAsync("/api/wikipedia/text?path=%2FWikipedia%2FFriedrich%20Schiller.md&lang=fi");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        using var crafted = await user.GetAsync("/api/wikipedia/text?path=%2FWikipedia%2FFriedrich%20Schiller.md&lang=..%2F");
        Assert.Equal(HttpStatusCode.BadRequest, crafted.StatusCode);
    }

    [Fact]
    public async Task Updates_one_article_or_all()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);

        using var all = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { folder = "/Wikipedia" });
        Assert.Equal("/Wikipedia/Friedrich Schiller.md", (await OkAsync(all)).AsArray().Single()!["path"]!.GetValue<string>());
        using var one = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Wikipedia/Friedrich Schiller.md" });
        Assert.Single((await OkAsync(one)).AsArray());

        using var notAnArticle = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Wikipedia/Nothing.md" });
        Assert.Equal(HttpStatusCode.NotFound, notAnArticle.StatusCode);
        using var neither = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { });
        Assert.Equal(HttpStatusCode.BadRequest, neither.StatusCode);
        Assert.Equal("Name an article or a folder to update.", await RestClient.ErrorAsync(neither));
        using var both = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Wikipedia/Friedrich Schiller.md", folder = "/Wikipedia" });
        Assert.Equal(HttpStatusCode.BadRequest, both.StatusCode);
        Assert.Equal("Name an article or a folder, not both.", await RestClient.ErrorAsync(both));
    }

    [Fact]
    public async Task A_maintainer_sets_the_main_language()
    {
        var owner = await UserAsync(vault: false);
        await AddSchillerAsync(owner, "/Arbeit");
        var writer = await UserAsync(vault: false);
        await owner.ShareWithAsync(writer, "Gemeinsam", MemberRole.Write);

        using var refused = await writer.SendAsync(HttpMethod.Post, "/api/wikipedia/main", new { path = "/Gemeinsam/Friedrich Schiller.md", language = "en" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        var error = await RestClient.JsonAsync(refused);
        Assert.Equal(("read-only", "Only maintainers set the main language."), (error["code"]!.GetValue<string>(), error["error"]!.GetValue<string>()));

        using var missing = await owner.SendAsync(HttpMethod.Post, "/api/wikipedia/main", new { path = "/Arbeit/Friedrich Schiller.md", language = "fi" });
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        Assert.Equal("not-stored", (await RestClient.JsonAsync(missing))["code"]!.GetValue<string>());
        using var unknown = await owner.SendAsync(HttpMethod.Post, "/api/wikipedia/main", new { path = "/Arbeit/Friedrich Schiller.md", language = "../" });
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        using var nothing = await owner.SendAsync(HttpMethod.Post, "/api/wikipedia/main", new { path = "/Arbeit/Nothing.md", language = "en" });
        Assert.Equal(HttpStatusCode.NotFound, nothing.StatusCode);

        using var set = await owner.SendAsync(HttpMethod.Post, "/api/wikipedia/main", new { path = "/Arbeit/Friedrich Schiller.md", language = "en" });
        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        using var read = await owner.GetAsync("/api/notes/Arbeit/Friedrich%20Schiller.md");
        Assert.Contains("Schiller was a poet", (await OkAsync(read))["content"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task State_and_text_of_a_note_that_is_no_article_are_404()
    {
        var user = await UserAsync();
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Wikipedia/Mine.md", new { content = "# Mine\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);

        using var state = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FMine.md");
        using var text = await user.GetAsync("/api/wikipedia/text?path=%2FWikipedia%2FMine.md&lang=en");

        Assert.Equal(HttpStatusCode.NotFound, state.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, text.StatusCode);
    }

    [Fact]
    public async Task State_gives_each_stored_language_its_title_time_and_address()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);

        using var state = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");

        var stored = (await OkAsync(state))["stored"]!;
        Assert.Equal("Friedrich Schiller", stored["en"]!["title"]!.GetValue<string>());
        Assert.Equal("https://en.wikipedia.org/wiki/Friedrich_Schiller", stored["en"]!["url"]!.GetValue<string>());
        Assert.True(stored["de"]!["at"]!.GetValue<DateTime>() > DateTime.MinValue);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task State_answers_from_the_stored_article_while_wikipedia_is_away_or_busy_and_asks_again_when_it_may(bool busy)
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);
        if (busy) World.Busy = _ => 20;
        else World.Down = _ => true;

        using var away = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");

        var view = await OkAsync(away);
        Assert.Equal("de", view["main"]!.GetValue<string>());
        Assert.Equal(["de", "en"], view["languages"]!.AsArray().Select(l => l!.GetValue<string>()));
        Assert.Empty(view["newer"]!.AsArray());
        Assert.Empty(view["gained"]!.AsArray());
        Assert.Equal("https://de.wikipedia.org/wiki/Friedrich_Schiller", view["url"]!.GetValue<string>());
        Assert.Equal("Friedrich Schiller", view["stored"]!["de"]!["title"]!.GetValue<string>());

        // Not kept for the hour: back, Wikipedia is asked again; after a 429, only once its Retry-After has passed, as
        // the server, not the person, is held back.
        World.Busy = _ => null;
        World.Down = _ => false;
        var asked = World.Requests.Count;
        using var back = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");
        Assert.Equal(HttpStatusCode.OK, back.StatusCode);
        if (busy) Assert.Equal(asked, World.Requests.Count);
        else Assert.True(World.Requests.Count > asked);
    }

    [Fact]
    public async Task The_tree_and_the_note_mark_an_article_as_the_sources_and_her_own_note_not()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Wikipedia/Mine.md", new { content = "# Mine\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);

        using var tree = await user.GetAsync($"/api/vaults/{Vault}/tree");
        var notes = (await OkAsync(tree))["root"]!["notes"]!.AsArray();
        var schiller = notes.Single(n => n!["name"]!.GetValue<string>() == "Friedrich Schiller.md")!;
        Assert.Equal((true, "wikipedia"), (schiller["source"]!.GetValue<bool>(), schiller["external"]!.GetValue<string>()));
        Assert.Null(notes.Single(n => n!["name"]!.GetValue<string>() == "Mine.md")!["source"]);
        Assert.Null(notes.Single(n => n!["name"]!.GetValue<string>() == "Mine.md")!["external"]);

        using var article = await user.GetAsync("/api/notes/Wikipedia/Friedrich%20Schiller.md");
        var read = await OkAsync(article);
        Assert.Equal((true, "wikipedia"), (read["source"]!.GetValue<bool>(), read["external"]!.GetValue<string>()));
        using var mine = await user.GetAsync("/api/notes/Wikipedia/Mine.md");
        var plain = await OkAsync(mine);
        Assert.False(plain["source"]!.GetValue<bool>());
        Assert.Null(plain["external"]);
    }

    [Fact]
    public async Task Links_search_backlinks_and_recent_name_an_articles_source_and_her_own_note_none()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);
        using var added = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Weimar" }, folder = "/Wikipedia" });
        Assert.Null((await OkAsync(added)).AsArray().Single()!["refusal"]);
        using var plain = await user.SendAsync(HttpMethod.Put, "/api/notes/Wikipedia/Plain.md", new { content = "# Plain\n" });
        Assert.Equal(HttpStatusCode.Created, plain.StatusCode);
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Wikipedia/Mine.md", new { content = "# Mine\n\nOn Schiller: [[Friedrich Schiller]] and [[Weimar]], and [[Plain]].\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        string? External(JsonNode? row) => row!["external"]?.GetValue<string>();

        using var links = await user.GetAsync("/api/links/Wikipedia/Mine.md");
        var linked = (await OkAsync(links)).AsArray();
        Assert.Equal(NoteSources.Wikipedia, External(linked.Single(l => l!["path"]?.GetValue<string>() == "/Wikipedia/Friedrich Schiller.md")));
        Assert.Null(External(linked.Single(l => l!["path"]?.GetValue<string>() == "/Wikipedia/Plain.md")));

        using var search = await user.GetAsync("/api/search?q=Schiller&mode=exact&path=/Wikipedia&n=50");
        var results = (await OkAsync(search))["results"]!.AsArray();
        Assert.Equal(NoteSources.Wikipedia, External(results.First(r => r!["path"]!.GetValue<string>() == "/Wikipedia/Friedrich Schiller.md")));
        Assert.Null(External(results.First(r => r!["path"]!.GetValue<string>() == "/Wikipedia/Mine.md")));

        using var backlinks = await user.GetAsync("/api/backlinks/Wikipedia/Weimar.md");
        var back = (await OkAsync(backlinks)).AsArray();
        Assert.Equal(NoteSources.Wikipedia, External(back.First(b => b!["path"]!.GetValue<string>() == "/Wikipedia/Friedrich Schiller.md")));
        Assert.Null(External(back.First(b => b!["path"]!.GetValue<string>() == "/Wikipedia/Mine.md")));

        using var recent = await user.GetAsync("/api/recent?skip=Arbeit");
        var items = (await OkAsync(recent))["items"]!.AsArray();
        Assert.Equal(NoteSources.Wikipedia, External(items.Single(i => i!["path"]!.GetValue<string>() == "/Wikipedia/Friedrich Schiller.md")));
        Assert.Null(External(items.Single(i => i!["path"]!.GetValue<string>() == "/Wikipedia/Mine.md")));
    }

    [Fact]
    public async Task An_api_key_finds_no_article_behind_a_link_and_so_no_source()
    {
        var user = await UserAsync(vault: false);
        await AddSchillerAsync(user, "/Arbeit");
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/Mine.md", new { content = "# Mine\n\nOn Schiller: [[Friedrich Schiller]].\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        var key = await user.KeyAsync("Claude", KeyRight.Read);

        using var links = await user.GetAsync("/api/links/Arbeit/Mine.md", bearer: key);

        var link = (await OkAsync(links)).AsArray().Single()!;
        Assert.Null(link["external"]);
        Assert.NotEqual("/Arbeit/Friedrich Schiller.md", link["path"]?.GetValue<string>());
    }

    [Fact]
    public async Task Adding_to_a_folder_of_no_vault_of_hers_is_refused()
    {
        var user = await UserAsync();

        using var response = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Friedrich Schiller" }, folder = "/Nowhere" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("/Nowhere isn't a folder of a vault you have.", await RestClient.ErrorAsync(response));
        Assert.Empty(World.Requests);
    }

    [Fact]
    public async Task Add_bounds_its_inputs_and_its_folder()
    {
        var user = await UserAsync();
        var fifty = Enumerable.Range(0, 50).Select(i => $"Item {i}").ToArray();
        var cases = new (object Body, HttpStatusCode Status)[]
        {
            (new { inputs = Array.Empty<string>(), folder = "/Wikipedia" }, HttpStatusCode.BadRequest),
            (new { inputs = fifty.Append("one more").ToArray(), folder = "/Wikipedia" }, HttpStatusCode.BadRequest),
            (new { inputs = new[] { new string('a', 2001) }, folder = "/Wikipedia" }, HttpStatusCode.BadRequest),
            (new { inputs = new string?[] { null }, folder = "/Wikipedia" }, HttpStatusCode.BadRequest),
            (new { inputs = new[] { "Friedrich Schiller" }, folder = "/Wikipedia/" + new string('a', 1100) }, HttpStatusCode.BadRequest),
            (new { inputs = new[] { "Friedrich Schiller" }, folder = (string?)null }, HttpStatusCode.BadRequest),
        };

        foreach (var (body, status) in cases)
        {
            using var response = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", body);
            Assert.Equal(status, response.StatusCode);
        }

        Assert.Empty(World.Requests);
    }

    [Fact]
    public async Task Another_persons_vault_is_no_folder_and_holds_no_article_for_her()
    {
        var owner = await UserAsync();
        await AddSchillerAsync(owner);
        var stranger = await UserAsync(vault: false);
        var requests = World.Requests.Count;

        using var add = await stranger.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Weimar" }, folder = "/Wikipedia" });
        using var update = await stranger.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { folder = "/Wikipedia" });
        using var updateOne = await stranger.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Wikipedia/Friedrich Schiller.md" });
        using var state = await stranger.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");
        using var text = await stranger.GetAsync("/api/wikipedia/text?path=%2FWikipedia%2FFriedrich%20Schiller.md&lang=en");

        Assert.All([add, update], r => Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode));
        Assert.All([updateOne, state, text], r => Assert.Equal(HttpStatusCode.NotFound, r.StatusCode));
        Assert.Equal(requests, World.Requests.Count);
    }

    [Fact]
    public async Task A_read_only_vault_refuses_add_and_update_with_403()
    {
        var user = await UserAsync();
        using var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Wikipedia", readOnly = true });
        Assert.Equal(HttpStatusCode.OK, marked.StatusCode);

        using var add = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Friedrich Schiller" }, folder = "/Wikipedia" });
        using var update = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { folder = "/Wikipedia" });

        Assert.All([add, update], r => Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode));
        Assert.Equal("read-only", (await RestClient.JsonAsync(add))["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task Switched_off_refuses_add_and_update_but_text_and_state_read()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);
        user = user.On(Off);
        var requests = World.Requests.Count;

        using var search = await user.GetAsync("/api/wikipedia/search?q=Schiller");
        using var meanings = await user.GetAsync("/api/wikipedia/meanings?lang=en&title=Mercury");
        using var add = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Weimar" }, folder = "/Wikipedia" });
        using var update = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { folder = "/Wikipedia" });
        using var state = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");
        using var text = await user.GetAsync("/api/wikipedia/text?path=%2FWikipedia%2FFriedrich%20Schiller.md&lang=en");

        foreach (var refused in new[] { search, meanings, add, update })
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            var error = await RestClient.JsonAsync(refused);
            Assert.Equal("switched-off", error["code"]!.GetValue<string>());
            Assert.Equal("Wikipedia is switched off on this server; articles stay readable but can't be added or updated.", error["error"]!.GetValue<string>());
        }

        Assert.Equal(HttpStatusCode.OK, text.StatusCode);
        Assert.Equal(HttpStatusCode.OK, state.StatusCode);
        var view = await RestClient.JsonAsync(state);
        Assert.Equal(["de", "en"], view["languages"]!.AsArray().Select(l => l!.GetValue<string>()));
        Assert.Empty(view["newer"]!.AsArray());
        Assert.Empty(view["gained"]!.AsArray());
        Assert.Equal("https://de.wikipedia.org/wiki/Friedrich_Schiller", view["url"]!.GetValue<string>());
        Assert.Empty(World.Requests.Skip(requests));
    }

    [Fact]
    public async Task Wikipedia_asking_us_to_wait_is_429_with_retry_after_and_being_down_is_502()
    {
        var user = await UserAsync();

        World.Down = _ => true;
        using var down = await user.GetAsync("/api/wikipedia/search?q=Schiller");
        World.Down = _ => false;
        World.Busy = _ => 20;
        using var busy = await user.GetAsync("/api/wikipedia/search?q=Schiller");
        World.Busy = _ => null;
        var asked = World.Requests.Count;
        using var still = await user.GetAsync("/api/wikipedia/search?q=Schiller");

        Assert.Equal(HttpStatusCode.BadGateway, down.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, busy.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(20), busy.Headers.RetryAfter?.Delta);
        // The server waits it out for everyone: nothing is sent until Retry-After has passed.
        Assert.Equal(HttpStatusCode.TooManyRequests, still.StatusCode);
        Assert.InRange(still.Headers.RetryAfter!.Delta!.Value, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(20));
        Assert.Equal(asked, World.Requests.Count);
    }

    [Fact]
    public async Task Links_to_an_article_turn_to_wikipedia_when_it_goes_to_the_trash_and_back_when_it_is_restored()
    {
        var user = await UserAsync();
        using var added = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Friedrich Schiller", "Weimar" }, folder = "/Wikipedia" });
        Assert.All((await OkAsync(added)).AsArray(), o => Assert.Null(o!["refusal"]));
        async Task<string> SchillerAsync()
        {
            using var read = await user.GetAsync("/api/notes/Wikipedia/Friedrich%20Schiller.md");
            return (await OkAsync(read))["content"]!.GetValue<string>();
        }

        Assert.Contains("[Weimar](/Weimar.md)", await SchillerAsync(), StringComparison.Ordinal);

        using var trashed = await user.SendAsync(HttpMethod.Delete, "/api/notes/Wikipedia/Weimar.md");
        Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        Assert.Contains("[Weimar](https://de.wikipedia.org/wiki/Weimar)", await SchillerAsync(), StringComparison.Ordinal);

        using var restored = await user.SendAsync(HttpMethod.Post, "/api/restore/Wikipedia/Weimar.md", new { });
        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        Assert.Contains("[Weimar](/Weimar.md)", await SchillerAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Only_a_session_reaches_these_routes()
    {
        var user = await UserAsync();
        var key = await user.KeyAsync("Claude", KeyRight.Write);

        foreach (var (method, url) in new[]
        {
            (HttpMethod.Get, "/api/wikipedia/search?q=Schiller"), (HttpMethod.Get, "/api/wikipedia/meanings?lang=en&title=Mercury"),
            (HttpMethod.Post, "/api/wikipedia/articles"), (HttpMethod.Post, "/api/wikipedia/update"), (HttpMethod.Post, "/api/wikipedia/main"),
            (HttpMethod.Get, "/api/wikipedia/state?path=%2FWikipedia%2Fx.md"), (HttpMethod.Get, "/api/wikipedia/text?path=%2FWikipedia%2Fx.md&lang=en"),
            (HttpMethod.Get, "/api/account/wikipedia"), (HttpMethod.Put, "/api/account/wikipedia"),
        })
        {
            using var response = await user.SendAsync(method, url, method == HttpMethod.Get ? null : new { }, bearer: key);
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }

        Assert.Empty(World.Requests);
    }

    // ----- Any vault she may write (external notes design §3 and §4)

    [Fact]
    public async Task Adds_to_folder_of_ordinary_vault()
    {
        var user = await UserAsync(vault: false);

        await AddSchillerAsync(user, "/Arbeit/Dichter");

        using var note = await user.GetAsync("/api/notes/Arbeit/Dichter/Friedrich%20Schiller.md");
        var view = await OkAsync(note);
        Assert.True(view["source"]!.GetValue<bool>());
        Assert.Contains("Schiller war ein Dichter", view["content"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Adds_to_shared_vault_as_member_with_write()
    {
        var owner = await UserAsync(vault: false);
        var member = await UserAsync(vault: false);
        await owner.ShareWithAsync(member, "Gemeinsam", MemberRole.Write);

        await AddSchillerAsync(member, "/Gemeinsam");

        using var read = await owner.GetAsync("/api/notes/Arbeit/Friedrich%20Schiller.md");
        Assert.True((await OkAsync(read))["source"]!.GetValue<bool>());
        using var updated = await member.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Gemeinsam/Friedrich Schiller.md" });
        Assert.Null((await OkAsync(updated)).AsArray().Single()!["refusal"]);
    }

    [Fact]
    public async Task Reader_cannot_add()
    {
        var owner = await UserAsync(vault: false);
        await AddSchillerAsync(owner, "/Arbeit");
        var reader = await UserAsync(vault: false);
        await owner.ShareWithAsync(reader, "Gelesen", MemberRole.Read);
        var requests = World.Requests.Count;

        using var add = await reader.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Weimar" }, folder = "/Gelesen" });
        using var update = await reader.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Gelesen/Friedrich Schiller.md" });

        Assert.All([add, update], r => Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode));
        Assert.Equal("read-only", (await RestClient.JsonAsync(add))["code"]!.GetValue<string>());
        Assert.Equal(requests, World.Requests.Count);
        using var text = await reader.GetAsync("/api/wikipedia/text?path=%2FGelesen%2FFriedrich%20Schiller.md&lang=de");
        Assert.Equal(HttpStatusCode.OK, text.StatusCode);
    }

    [Fact]
    public async Task Same_item_in_two_vaults_is_allowed()
    {
        var user = await UserAsync();

        await AddSchillerAsync(user, "/Wikipedia");
        await AddSchillerAsync(user, "/Arbeit");

        using var again = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Q22670" }, folder = "/Arbeit/Leute" });
        var outcome = (await OkAsync(again)).AsArray().Single()!;
        Assert.Equal("Already in /Arbeit/Friedrich Schiller.md.", outcome["refusal"]!.GetValue<string>());
    }

    [Fact]
    public async Task Already_in_names_path_in_that_vault()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user, "/Wikipedia/Leute");

        async Task<JsonNode?> AlreadyAsync(string query)
        {
            using var response = await user.GetAsync(query);
            return (await OkAsync(response)).AsArray().Single(r => r!["item"]!.GetValue<string>() == "Q22670")!["already"];
        }

        Assert.Equal("/Wikipedia/Leute/Friedrich Schiller.md", (await AlreadyAsync("/api/wikipedia/search?q=Friedrich%20Schiller&folder=%2FWikipedia"))!.GetValue<string>());
        Assert.Null(await AlreadyAsync("/api/wikipedia/search?q=Friedrich%20Schiller&folder=%2FArbeit"));
        Assert.Null(await AlreadyAsync("/api/wikipedia/search?q=Friedrich%20Schiller"));
    }

    [Fact]
    public async Task Curl_off_changes_nothing_for_sessions()
    {
        var user = await UserAsync();
        await using var curlOff = Api.WithWebHostBuilder(b => b.UseSetting("Kumbu:Curl:Enabled", "false"));
        user = user.On(curlOff);

        using var search = await user.GetAsync("/api/wikipedia/search?q=Schiller");
        Assert.Equal(HttpStatusCode.OK, search.StatusCode);
        await AddSchillerAsync(user);
        using var update = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { folder = "/Wikipedia" });
        Assert.Equal(HttpStatusCode.OK, update.StatusCode);
    }

    [Fact]
    public async Task Create_vault_with_kind_wikipedia_is_400()
    {
        var user = await UserAsync(vault: false);

        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Wiki", kind = "wikipedia" });

        Assert.Equal(HttpStatusCode.BadRequest, created.StatusCode);
        Assert.Equal("'wikipedia' is not a kind of vault you can make.", await RestClient.ErrorAsync(created));
        using var vaults = await user.GetAsync("/api/vaults");
        Assert.DoesNotContain((await OkAsync(vaults)).AsArray(), v => v!["name"]!.GetValue<string>() == "Wiki");
    }

    // ----- Her languages

    [Fact]
    public async Task Her_languages_are_null_until_chosen_and_come_with_all_there_are_and_whether_the_server_offers_wikipedia()
    {
        var user = (await RestClient.NewAsync(app.PublicApi)).On(Api);

        var view = await OkAsync(await user.GetAsync("/api/account/wikipedia"));

        Assert.Null(view["languages"]);
        Assert.Contains("de", view["all"]!.AsArray().Select(l => l!.GetValue<string>()));
        Assert.True(view["offered"]!.GetValue<bool>());

        Assert.False((await OkAsync(await user.On(Off).GetAsync("/api/account/wikipedia")))["offered"]!.GetValue<bool>());
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("[\"de\",\"de\"]")]
    [InlineData("[\"xx\"]")]
    [InlineData("[\"..\\/\"]")]
    [InlineData("[null]")]
    public async Task Refuses_languages_that_are_none_repeated_or_not_known(string json)
    {
        var user = await UserAsync(languages: ["fr"]);

        using var response = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", JsonNode.Parse($"{{\"languages\":{json}}}"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(["fr"], (await OkAsync(await user.GetAsync("/api/account/wikipedia")))["languages"]!.AsArray().Select(l => l!.GetValue<string>()));
    }

    [Fact]
    public async Task Refuses_more_than_20_languages()
    {
        var user = await UserAsync(languages: ["fr"]);
        var many = Kumbu.Core.Wikipedia.WikipediaLanguages.All.Take(21).ToArray();

        using var response = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = many });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Saving_her_languages_leaves_her_articles_as_they_are()
    {
        var user = await UserAsync();
        await AddSchillerAsync(user);

        using var saved = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "en", "de" } });

        var view = await OkAsync(saved);
        Assert.Equal(["en", "de"], view["languages"]!.AsArray().Select(l => l!.GetValue<string>()));
        Assert.Null(view["note"]);
        using var note = await user.GetAsync("/api/notes/Wikipedia/Friedrich%20Schiller.md");
        Assert.Contains("Schiller war ein Dichter", (await OkAsync(note))["content"]!.GetValue<string>(), StringComparison.Ordinal);
        using var state = await user.GetAsync("/api/wikipedia/state?path=%2FWikipedia%2FFriedrich%20Schiller.md");
        var shown = await OkAsync(state);
        Assert.Equal(("de", "en"), (shown["main"]!.GetValue<string>(), shown["view"]!.GetValue<string>()));
    }
}
