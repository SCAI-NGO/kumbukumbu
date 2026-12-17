// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Zotero;

/// <summary><c>sh external</c> with Zotero (Zotero items design §8), over MCP as an agent's key, against a fake Zotero:
/// the agent works with its person's own connection and nobody else's, is told to connect without one, removes only its
/// person's block, and its requests count against the agents' limit of external notes.</summary>
[Collection("app")]
public sealed class ZoteroShellTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string AnnaKey = "AnnaKeyAnnaKeyAnnaKey001", BenKey = "BenKeyBenKeyBenKeyBen002";

    private const string Doi = "10.48550/arXiv.1706.03762";

    private const string Title = "Attention Is All You Need";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private FakeZoteroWorld World { get; } = new();

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private WebApplicationFactory<Program> Api()
    {
        var api = app.PublicApi.WithWebHostBuilder(b => b.ConfigureTestServices(services => services.AddSingleton<IZotero>(World)));
        _apis.Add(api);
        return api;
    }

    /// <summary>Anna's library: the paper, its PDF, one annotation and one tagged private.</summary>
    private void AnnasLibrary()
    {
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("ANNAITM1", Title, doi: Doi, date: "2017");
        library.AddPdf("ANNAITM1", "ANNAPDF1", PdfJobTests.Pdf("Anna's copy"));
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN1", "Scaled dot-product attention");
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN2", "a thought of my own", null, "5", "private");
    }

    /// <summary>Ben's library with the same paper and an annotation of his.</summary>
    private void BensLibrary()
    {
        var library = World.Account(BenKey, 202, "ben");
        library.Add("BENITEM1", Title, doi: Doi, date: "2017");
        library.AddAnnotation("BENITEM1", "BENPDF01", "BENANN01", "Multi-head attention");
    }

    private static async Task ConnectAsync(RestClient user, string apiKey)
    {
        using var put = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = apiKey });
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
    }

    /// <summary>An agent key of <paramref name="user"/> that may write <paramref name="vault"/>, made as the web app makes it.</summary>
    private static async Task<string> AgentKeyAsync(RestClient user, string vault)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "Claude", vaults = new Dictionary<string, string> { [vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (await RestClient.JsonAsync(created))["key"]!.GetValue<string>();
    }

    private static async Task<StoredNote?> StoredAsync(WebApplicationFactory<Program> api, RestClient user, string path)
    {
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, api.Services.GetRequiredService<VaultCatalog>());
        var store = new EncryptedNoteStore(api.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        Assert.True(VaultPath.TryParse(path, out var at));
        return await store.GetAsync(at, Ct);
    }

    [Fact]
    public async Task Agent_uses_its_persons_key()
    {
        AnnasLibrary();
        BensLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        await ConnectAsync(anna, AnnaKey);
        await ConnectAsync(await RestClient.NewAsync(api, "Bens"), BenKey);
        var key = await AgentKeyAsync(anna, "Papers");
        World.Calls.Clear();

        var found = await anna.ShAsync("external search Attention --source zotero --to /Papers", key);
        var added = await anna.ShAsync($"external add {Doi} --to /Papers", key);
        var again = await anna.ShAsync("external add users/101/ANNAITM1 --to /Papers", key);
        var updated = await anna.ShAsync($"external update \"/Papers/{Title}.md\"", key);

        Assert.Equal((false, $"users/101/ANNAITM1  {Title}  2017 · Journal article · PDF"), found);
        Assert.Equal((false, $"{Doi}: added as /Papers/{Title}.md: PDF stored, your annotations 2"), added);
        Assert.Equal((true, $"users/101/ANNAITM1: Already in /Papers/{Title}.md."), again);
        Assert.Equal((false, $"/Papers/{Title}.md: up to date"), updated);
        Assert.NotEmpty(World.Calls);
        Assert.All(World.Calls, c => Assert.Equal(AnnaKey, c.ApiKey));
        // Her own vault, shared with nobody: all of hers comes, as in her own session.
        Assert.Contains("a thought of my own", (await StoredAsync(api, anna, $"/Papers/{Title}.md"))!.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Words_with_two_sources_cant_tell()
    {
        AnnasLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        await ConnectAsync(anna, AnnaKey);
        var key = await AgentKeyAsync(anna, "Papers");

        var (isError, text) = await anna.ShAsync("external search Attention", key);

        Assert.True(isError);
        Assert.Equal("external: can't tell where from: add --source wikipedia or --source zotero", text);
    }

    [Fact]
    public async Task Agent_without_connection_told_to_connect()
    {
        AnnasLibrary();
        var api = Api();
        var ben = await RestClient.NewAsync(api, "Bens");
        var key = await AgentKeyAsync(ben, "Bens");
        World.Calls.Clear();

        var added = await ben.ShAsync($"external add {Doi} --to /Bens", key);
        var searched = await ben.ShAsync("external search Attention --annotated", key);

        Assert.Equal((true, "external: connect Zotero in Settings › Data sources › Zotero first"), added);
        Assert.Equal((true, "external: connect Zotero in Settings › Data sources › Zotero first"), searched);
        Assert.Empty(World.Calls);
    }

    [Fact]
    public async Task Agent_update_without_connection_told_to_connect()
    {
        AnnasLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        await ConnectAsync(anna, AnnaKey);
        using (var add = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" })) Assert.Equal(HttpStatusCode.OK, add.StatusCode);
        var key = await AgentKeyAsync(anna, "Papers");
        using (var removed = await anna.SendAsync(HttpMethod.Delete, "/api/account/zotero")) Assert.True(removed.IsSuccessStatusCode);

        var updated = await anna.ShAsync($"external update \"/Papers/{Title}.md\"", key);

        Assert.Equal((true, "external update: connect Zotero in Settings › Data sources › Zotero first"), updated);
    }

    [Fact]
    public async Task Unjoin_removes_own_block_only()
    {
        AnnasLibrary();
        BensLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        var ben = await RestClient.NewAsync(api, "Bens");
        await anna.ShareWithAsync(ben, "Papers");
        await ConnectAsync(anna, AnnaKey);
        await ConnectAsync(ben, BenKey);
        foreach (var (user, apiKey) in new[] { (anna, "ANNAITM1"), (ben, "BENITEM1") })
        {
            using var add = await user.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { apiKey }, folder = "/Papers" });
            Assert.Equal(HttpStatusCode.OK, add.StatusCode);
        }

        var note = $"/Papers/{Title}.md";
        Assert.Equal(2, (await StoredAsync(api, anna, note))!.Source!.Zotero!.Blocks.Count);
        var key = await AgentKeyAsync(ben, "Papers");
        await Share.TrustAgentsAsync(api.Services, ben.User.Id, await anna.VaultIdAsync());

        var unjoined = await ben.ShAsync($"external unjoin \"{note}\"", key);
        var again = await ben.ShAsync($"external unjoin \"{note}\"", key);

        Assert.Equal((false, $"{note}: your annotations removed"), unjoined);
        Assert.Equal((true, $"{note}: You have no annotations in {note}."), again);
        var block = Assert.Single((await StoredAsync(api, anna, note))!.Source!.Zotero!.Blocks);
        Assert.Equal(("users/101", "ANNAITM1"), (block.Library, block.Key));
    }

    [Fact]
    public async Task Agents_limit_applies()
    {
        AnnasLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        await ConnectAsync(anna, AnnaKey);
        var key = await AgentKeyAsync(anna, "Papers");
        var limits = api.Services.GetRequiredKeyedService<FetchLimits>(WikipediaArticles.Limits);
        Assert.Null(limits.TryEnter(anna.User.Id, 120));
        limits.Leave(anna.User.Id);
        World.Calls.Clear();

        var (isError, text) = await anna.ShAsync("external search Attention --source zotero", key);

        Assert.True(isError);
        Assert.Equal("external search: You've fetched 120 times in the last hour, the most this server allows; try again later.", text);
        Assert.Empty(World.Calls);
        // Her own session counts apart.
        using var searched = await anna.GetAsync("/api/zotero/search?q=Attention");
        Assert.Equal(HttpStatusCode.OK, searched.StatusCode);
        Assert.NotEmpty(World.Calls);
    }

    [Fact]
    public async Task Her_sessions_limit_applies_and_the_app_hears_it()
    {
        AnnasLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        await ConnectAsync(anna, AnnaKey);
        var limits = api.Services.GetRequiredKeyedService<FetchLimits>(WikipediaArticles.SessionLimits);
        // Connecting counted one.
        Assert.Null(limits.TryEnter(anna.User.Id, WikipediaArticles.SessionsPerHour - 1));
        limits.Leave(anna.User.Id);
        World.Calls.Clear();

        using var refused = await anna.GetAsync("/api/zotero/search?q=Attention");

        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
        Assert.Equal(FetchRefusals.RateLimited, (await RestClient.JsonAsync(refused))["code"]?.GetValue<string>());
        Assert.Empty(World.Calls);
    }

    [Fact]
    public async Task Her_session_counts_a_search_once_however_much_it_asks_of_zotero()
    {
        AnnasLibrary();
        var api = Api();
        var anna = await RestClient.NewAsync(api, "Papers");
        await ConnectAsync(anna, AnnaKey);
        var limits = api.Services.GetRequiredKeyedService<FetchLimits>(WikipediaArticles.SessionLimits);
        // Connecting counted one; one is left.
        Assert.Null(limits.TryEnter(anna.User.Id, WikipediaArticles.SessionsPerHour - 2));
        limits.Leave(anna.User.Id);
        World.Calls.Clear();

        using var found = await anna.GetAsync("/api/zotero/search?q=Attention");
        Assert.Equal(HttpStatusCode.OK, found.StatusCode);
        Assert.True(World.Calls.Count > 1);

        using var refused = await anna.GetAsync("/api/zotero/search?q=Attention");
        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
    }
}
