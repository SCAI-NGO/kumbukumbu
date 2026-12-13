// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using Kumbu.Core.Notes;
using Kumbu.Core.Curl;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary><c>sh external</c> as the server wires it (external notes design §7): an agent may do what it may write in the
/// vault, with no "May fetch from the web", no <c>KUMBU_CURL</c> and no fetch log, within a limit of its own apart from
/// curl's.</summary>
[Collection("app")]
public sealed class ShellExternalTests(KumbuAppFactory app) : IAsyncDisposable
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>The server with a fake Wikipedia behind its client, curl on or off.</summary>
    private WebApplicationFactory<Program> Api(bool curl)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", curl ? "true" : "false");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
            b.ConfigureTestServices(services => services.AddHttpClient(WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => Schiller()));
        });
        _apis.Add(api);
        return api;
    }

    private static FakeWikipediaWorld Schiller()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Html("Schiller war ein Dichter in [[Weimar]]."), "deutscher Dichter");
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet in [[Weimar]]."), "German poet");
        world.Add("de", "Weimar", "Q3955", Html("Weimar ist eine Stadt."));
        return world;
    }

    /// <summary>A user with her vault Arbeit and her languages.</summary>
    private static async Task<RestClient> UserAsync(WebApplicationFactory<Program> api, params string[] languages)
    {
        var user = await RestClient.NewAsync(api, "Arbeit");
        using var set = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages });
        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        return user;
    }

    private sealed record Env(WikipediaArticles Articles, RequestCaller Caller, FakeWikipediaWorld World);

    /// <summary>The articles for <paramref name="caller"/> as the host resolves them, its keyed limiter among them, over a
    /// fake Wikipedia of their own.</summary>
    private static Env Make(WebApplicationFactory<Program> api, RequestCaller caller)
    {
        var world = Schiller();
        var time = new FakeTimeProvider(DateTimeOffset.Parse("2037-03-02T10:00:00Z"));
        var client = new WikipediaClient(new FakeWikipediaFactory(world), api.Services.GetRequiredService<IOptions<KumbuOptions>>(), time, NullLogger<WikipediaClient>.Instance);
        var store = new EncryptedNoteStore(api.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        var articles = ActivatorUtilities.CreateInstance<WikipediaArticles>(
            api.Services, client, store, caller, (TimeProvider)time, (IMemoryCache)new MemoryCache(new MemoryCacheOptions()));
        return new Env(articles, caller, world);
    }

    private static RequestCaller Session(WebApplicationFactory<Program> api, RestClient user) =>
        RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, api.Services.GetRequiredService<VaultCatalog>());

    private static async Task<RequestCaller> AgentAsync(WebApplicationFactory<Program> api, RestClient user, KeyRight right)
    {
        var key = await user.KeyAsync($"Claude {right}", right);
        return await RequestCaller.ForApiKeyAsync((await api.Services.GetRequiredService<ApiKeys>().ResolveAsync(key, Ct))!, key, api.Services.GetRequiredService<VaultCatalog>(), Ct);
    }

    /// <summary>The line through the shell's command and adapter, with Wikipedia on or off.</summary>
    private static Task<ShellResult> ShAsync(Env env, string line, bool wikipedia = true)
    {
        Assert.True(Pipeline.TryParse(line, out var stages, out _));
        var options = Options.Create(new KumbuOptions { Wikipedia = new WikipediaOptions { Enabled = wikipedia } });
        return new ExternalCommand(new ShellExternal(env.Articles, env.Caller, options)).RunAsync([.. stages[0].Skip(1)], null, Ct);
    }

    [Fact]
    public async Task An_agent_without_may_fetch_and_curl_off_adds_and_leaves_no_fetch_log()
    {
        var api = Api(curl: false);
        var user = await UserAsync(api, "de", "en");
        var key = await user.KeyAsync("Claude", KeyRight.Write);

        var added = await user.ShAsync("external add \"Friedrich Schiller\" --to /Arbeit", key);
        var again = await user.ShAsync("external add Q22670 --to /Arbeit", key);
        var found = await user.ShAsync("external search Schiller --to /Arbeit", key);
        var updated = await user.ShAsync("external update --all", key);
        var languages = await user.ShAsync("external languages", key);

        Assert.Equal((false, "Friedrich Schiller: added as /Arbeit/Friedrich Schiller.md"), added);
        Assert.Equal((true, "Q22670: Already in /Arbeit/Friedrich Schiller.md."), again);
        Assert.Contains("Q22670  Friedrich Schiller  DE · EN  deutscher Dichter  (already in /Arbeit/Friedrich Schiller.md)", found.Text, StringComparison.Ordinal);
        Assert.Equal((false, "/Arbeit/Friedrich Schiller.md: up to date"), updated);
        Assert.Equal((false, "de  German\nen  English"), languages);
        var log = api.Services.GetRequiredService<FetchLog>();
        Assert.Empty(await log.ListAsync(Session(api, user), new FetchLogQuery("Arbeit", null, null), FetchLog.MaxList, Ct));
        Assert.Empty(await log.ListAsync(Session(api, user), new FetchLogQuery(null, null, null), FetchLog.MaxList, Ct));
    }

    [Fact]
    public async Task The_121st_request_in_an_hour_is_rate_limited_and_curls_count_stays()
    {
        var api = Api(curl: true);
        var user = await UserAsync(api, "de");
        var agent = Make(api, await AgentAsync(api, user, KeyRight.Write));
        var curl = api.Services.GetRequiredService<FetchLimits>();
        Assert.NotSame(curl, api.Services.GetRequiredKeyedService<FetchLimits>(WikipediaArticles.Limits));

        // A search in one language asks three times: the search, its pages and their items.
        for (var i = 0; i < 40; i++) Assert.False((await ShAsync(agent, "external search Weimar")).IsError);
        Assert.Equal(120, agent.World.Requests.Count);

        var searched = await ShAsync(agent, "external search Weimar");
        var added = await ShAsync(agent, "external add Weimar --to /Arbeit");

        Assert.Equal((ShellErrorKind.Unavailable, FetchRefusals.RateLimited), (searched.Kind, searched.Code));
        Assert.Equal("external search: You've fetched 120 times in the last hour, the most this server allows; try again later.", searched.Output);
        Assert.Equal((ShellErrorKind.Unavailable, FetchRefusals.RateLimited), (added.Kind, added.Code));
        Assert.Equal("Weimar: You've fetched 120 times in the last hour, the most this server allows; try again later.", added.Output);
        Assert.Equal(120, agent.World.Requests.Count);
        Assert.Null(curl.TryEnter(user.User.Id, 120));
        curl.Leave(user.User.Id);

        // Her own session isn't limited.
        Assert.False((await ShAsync(Make(api, Session(api, user)), "external search Weimar")).IsError);
    }

    [Fact]
    public async Task An_agent_in_a_read_only_vault_is_refused_before_any_request()
    {
        var api = Api(curl: false);
        var user = await UserAsync(api, "de");
        var reader = Make(api, await AgentAsync(api, user, KeyRight.Read));
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Arbeit", readOnly = true })) Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        var writer = Make(api, await AgentAsync(api, user, KeyRight.Write));

        var asReader = await ShAsync(reader, "external add Weimar --to /Arbeit");
        var asWriter = await ShAsync(writer, "external update --all /Arbeit");

        Assert.Equal((ShellErrorKind.Refused, WikipediaRefusedException.ReadOnly), (asReader.Kind, asReader.Code));
        Assert.StartsWith("external add: Nothing was changed: ", asReader.Output, StringComparison.Ordinal);
        Assert.Equal((ShellErrorKind.Refused, WikipediaRefusedException.ReadOnly), (asWriter.Kind, asWriter.Code));
        Assert.Equal("external update: Nothing was changed: vault Arbeit is read-only (by its owner).", asWriter.Output);
        Assert.Empty(reader.World.Requests);
        Assert.Empty(writer.World.Requests);
    }

    [Fact]
    public async Task Main_needs_a_key_that_may_maintain_and_stands_with_wikipedia_off()
    {
        var api = Api(curl: false);
        var user = await UserAsync(api, "de", "en");
        Assert.Null(Assert.Single(await Make(api, Session(api, user)).Articles.AddAsync(["Friedrich Schiller"], "/Arbeit", Ct)).Refusal);
        var writer = Make(api, await AgentAsync(api, user, KeyRight.Write));
        var maintainer = Make(api, await AgentAsync(api, user, KeyRight.Maintain));

        var refused = await ShAsync(writer, "external main \"/Arbeit/Friedrich Schiller.md\" en");
        var set = await ShAsync(maintainer, "external main \"/Arbeit/Friedrich Schiller.md\" en", wikipedia: false);
        var unknown = await ShAsync(maintainer, "external main \"/Arbeit/Friedrich Schiller.md\" xx-nope");

        Assert.Equal((ShellErrorKind.Refused, WikipediaRefusedException.ReadOnly), (refused.Kind, refused.Code));
        Assert.Equal("external main: Only maintainers set the main language.", refused.Output);
        Assert.Equal((false, "/Arbeit/Friedrich Schiller.md: main language set to English"), (set.IsError, set.Output));
        Assert.Equal(ShellErrorKind.Invalid, unknown.Kind);
    }

    [Fact]
    public async Task With_wikipedia_off_search_and_add_offer_nothing_and_update_says_why()
    {
        var api = Api(curl: false);
        var user = await UserAsync(api, "de");
        var her = Make(api, Session(api, user));

        var searched = await ShAsync(her, "external search Schiller", wikipedia: false);
        var added = await ShAsync(her, "external add Weimar --to /Arbeit", wikipedia: false);
        var updated = await ShAsync(her, "external update --all /Arbeit", wikipedia: false);

        Assert.Equal("external: the server offers no sources", searched.Output);
        Assert.Equal("external: the server offers no sources", added.Output);
        Assert.Equal("external update: Wikipedia is switched off on this server; articles stay readable but can't be added or updated.", updated.Output);
        Assert.Equal((ShellErrorKind.Refused, WikipediaRefusedException.SwitchedOff), (updated.Kind, updated.Code));
        Assert.Empty(her.World.Requests);
    }

    /// <summary>A skill's files are read as instructions (controller ruling): an article goes into no skills location, the
    /// Skills vault or a vault's <c>_skills</c> folder, and nothing is asked of Wikipedia for it.</summary>
    [Theory]
    [InlineData("/Skills")]
    [InlineData("/Arbeit/_skills/tool")]
    public async Task An_article_is_never_added_to_a_skills_location(string folder)
    {
        var api = Api(curl: false);
        var her = Make(api, Session(api, await UserAsync(api, "de")));

        var result = await ShAsync(her, $"external add Weimar --to {folder}");

        Assert.Equal((ShellErrorKind.Refused, WikipediaRefusedException.NotForSkills), (result.Kind, result.Code));
        Assert.Equal($"external add: {Refusals.ArticleInSkills}", result.Output);
        Assert.Equal("Articles can't go into skills: a skill's files are read as instructions, and an article's text is Wikipedia's.", Refusals.ArticleInSkills);
        Assert.Empty(her.World.Requests);
    }

    [Fact]
    public async Task A_folder_of_no_vault_of_hers_is_invalid()
    {
        var api = Api(curl: false);
        var her = Make(api, Session(api, await UserAsync(api, "de")));

        var result = await ShAsync(her, "external add Weimar --to /Nirgendwo");

        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
        Assert.Equal("external add: /Nirgendwo isn't a folder of a vault you have.", result.Output);
        Assert.Empty(her.World.Requests);
    }
}
