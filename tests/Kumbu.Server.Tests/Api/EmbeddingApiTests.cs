// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>The embedding providers over REST: the list, a vault's choice (owner only), and search with mixed providers.</summary>
[Collection("app")]
public sealed class EmbeddingApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly FakeEmbedder _remote = new(model: "remote:qwen3@64");

    private WebApplicationFactory<Program>? _api;

    /// <summary>The public instance with one external provider, "remote", a fake that sees every text sent to it.</summary>
    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(services =>
    {
        services.RemoveAll<EmbeddingProviders>();
        services.AddSingleton(sp => EmbeddingProviders.Of(
            sp.GetRequiredService<IEmbeddingDriver>(), new EmbeddingProvider("remote", "Remote AI", "EU, zero data retention", _remote)));
    }));

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private Task IndexedAsync() => Api.Services.GetRequiredService<SearchIndex>().IdleAsync(TimeSpan.FromSeconds(10), Ct);

    private static Task<JsonNode> JsonAsync(HttpResponseMessage response) => RestClient.JsonAsync(response);

    private static async Task<HttpResponseMessage> ChooseAsync(RestClient user, string provider, string? bearer = null) =>
        await user.SendAsync(HttpMethod.Put, $"/api/vaults/{Uri.EscapeDataString(user.Vault)}/embeddings", new { provider }, bearer);

    /// <summary>Answers every embeddings request with unit vectors of 8 values, and counts the requests.</summary>
    private sealed class EightValues : HttpMessageHandler
    {
        public int Requests;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Interlocked.Increment(ref Requests);
            var count = JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!["input"]!.AsArray().Count;
            var data = new JsonArray([.. Enumerable.Range(0, count).Select(i => (JsonNode)new JsonObject
            {
                ["index"] = i,
                ["embedding"] = new JsonArray([.. Enumerable.Range(0, 8).Select(d => (JsonNode)(d == 0 ? 1.0 : 0.0))]),
            })]);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(new JsonObject { ["data"] = data }.ToJsonString(), System.Text.Encoding.UTF8, "application/json"),
            };
        }
    }

    private const string OllamaUrl = "http://ollama.lan:11434";

    private readonly FakeOllama _ollama = new();
    private readonly EightValues _tensorx = new();
    private readonly ByokDriversTests.TensorX _byok = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    /// <summary>Answers as Ollama does, with unit vectors of 1024 values, and keeps every text and every
    /// <c>Authorization</c> header it is sent.</summary>
    private sealed class FakeOllama : HttpMessageHandler
    {
        public ConcurrentQueue<string> Texts { get; } = new();

        public ConcurrentQueue<string?> Authorizations { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Authorizations.Enqueue(request.Headers.Authorization?.ToString());
            var input = JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!["input"]!.AsArray();
            foreach (var text in input) Texts.Enqueue(text!.GetValue<string>());
            var data = new JsonArray([.. Enumerable.Range(0, input.Count).Select(i => (JsonNode)new JsonObject
            {
                ["index"] = i,
                ["embedding"] = new JsonArray([.. Enumerable.Range(0, 1024).Select(d => (JsonNode)(d == 0 ? 1.0 : 0.0))]),
            })]);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(new JsonObject { ["data"] = data }.ToJsonString(), System.Text.Encoding.UTF8, "application/json"),
            };
        }
    }

    /// <summary>
    /// The public instance with an external provider "tensorx" configured and BYOK offered, each faked; with
    /// <paramref name="ollamaUrl"/>, in the Ollama mode, Ollama faked too.
    /// </summary>
    private WebApplicationFactory<Program> TensorXApi(string? ollamaUrl, string? tokenFile = null)
    {
        var keyFile = Path.Combine(Directory.CreateTempSubdirectory("kumbu-key-").FullName, "key");
        File.WriteAllText(keyFile, "sk-test-not-a-real-key");
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Embeddings:Providers:tensorx:Driver", "openai-compatible");
            b.UseSetting("Kumbu:Embeddings:Providers:tensorx:BaseUrl", "https://api.tensorx.example/v1");
            b.UseSetting("Kumbu:Embeddings:Providers:tensorx:Model", "test-model");
            b.UseSetting("Kumbu:Embeddings:Providers:tensorx:ApiKeyFile", keyFile);
            b.UseSetting("Kumbu:Embeddings:Byok", "true");
            if (ollamaUrl is not null) b.UseSetting("Kumbu:Embeddings:Ollama:Url", ollamaUrl);
            if (tokenFile is not null) b.UseSetting("Kumbu:Embeddings:Ollama:TokenFile", tokenFile);
            b.ConfigureServices(services =>
            {
                services.AddHttpClient(EmbeddingDrivers.HttpClientName("tensorx")).ConfigurePrimaryHttpMessageHandler(() => _tensorx);
                services.AddHttpClient(EmbeddingDrivers.HttpClientName(Byok.Provider)).ConfigurePrimaryHttpMessageHandler(() => _byok);
                services.AddHttpClient(EmbeddingDrivers.HttpClientName(OllamaOptions.Name)).ConfigurePrimaryHttpMessageHandler(() => _ollama);
            });
        });
        _apis.Add(api);
        return api;
    }

    private static Task IndexedAsync(RestClient user) => user.Api.Services.GetRequiredService<SearchIndex>().IdleAsync(TimeSpan.FromSeconds(10), Ct);

    /// <summary>The provider the vault runs on, as <c>GET /api/vaults</c> shows it.</summary>
    private static async Task<string> ProviderOfAsync(RestClient user)
    {
        using var list = await user.GetAsync("/api/vaults");
        return (await JsonAsync(list)).AsArray().Single(v => v!["name"]!.GetValue<string>() == user.Vault)!["embeddings"]!.GetValue<string>();
    }

    /// <summary>The vault's stored meta, as its owner's key opens it, with the vault of the working set.</summary>
    private static async Task<(VaultMeta Meta, UnlockedVault Vault)> StoredMetaAsync(RestClient owner)
    {
        var catalog = owner.Api.Services.GetRequiredService<VaultCatalog>();
        var access = (await catalog.OpenForUserAsync(owner.User.Id, owner.UserKey, Ct)).Single(a => a.Name == owner.Vault);
        return (access.Vault.OpenMeta((await catalog.Vaults.Find(d => d.Id == access.Id).FirstAsync(Ct)).Meta), access.Vault);
    }

    [Fact]
    public async Task Ollama_mode_offers_only_internal_and_ollama()
    {
        var user = await RestClient.NewAsync(TensorXApi(OllamaUrl));

        using var response = await user.GetAsync("/api/embeddings");

        var list = (await JsonAsync(response)).AsArray();
        Assert.Equal(["internal", "ollama"], list.Select(p => p!["name"]!.GetValue<string>()));
        var ollama = list[1]!;
        Assert.Equal(("Ollama", "Run by this server's operator", true), (ollama["label"]!.GetValue<string>(), ollama["description"]!.GetValue<string>(), ollama["external"]!.GetValue<bool>()));
        Assert.Equal((false, true), (list[0]!["default"]!.GetValue<bool>(), ollama["default"]!.GetValue<bool>()));
        Assert.Equal((true, false), (list[0]!["encrypted"]!.GetValue<bool>(), ollama["encrypted"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task Without_the_ollama_mode_the_list_marks_every_entry_encrypted()
    {
        var user = await RestClient.NewAsync(TensorXApi(null));
        using (var saved = await user.SendAsync(HttpMethod.Put, "/api/account/embeddings-key", new { key = "sk-tensorx-own-key-0001" }))
        {
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        }

        using var response = await user.GetAsync("/api/embeddings");

        var list = (await JsonAsync(response)).AsArray();
        Assert.Equal([("internal", true), ("tensorx", true), (Byok.Provider, true)], list.Select(p => (p!["name"]!.GetValue<string>(), p["encrypted"]!.GetValue<bool>())));
    }

    [Fact]
    public async Task Outside_the_ollama_mode_a_provider_named_ollama_is_encrypted()
    {
        var keyFile = Path.Combine(Directory.CreateTempSubdirectory("kumbu-key-").FullName, "key");
        await File.WriteAllTextAsync(keyFile, "sk-test-not-a-real-key", Ct);
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Embeddings:Providers:ollama:Driver", "openai-compatible");
            b.UseSetting("Kumbu:Embeddings:Providers:ollama:BaseUrl", "https://embeddings.example.org/v1");
            b.UseSetting("Kumbu:Embeddings:Providers:ollama:Model", "test-model");
            b.UseSetting("Kumbu:Embeddings:Providers:ollama:ApiKeyFile", keyFile);
        });
        _apis.Add(api);
        var user = await RestClient.NewAsync(api);

        using var response = await user.GetAsync("/api/embeddings");

        var list = (await JsonAsync(response)).AsArray();
        Assert.Equal([("internal", true), ("ollama", true)], list.Select(p => (p!["name"]!.GetValue<string>(), p["encrypted"]!.GetValue<bool>())));
    }

    [Fact]
    public async Task Ollama_over_https_is_encrypted()
    {
        var tokenFile = Path.Combine(Directory.CreateTempSubdirectory("kumbu-token-").FullName, "token");
        await File.WriteAllTextAsync(tokenFile, "relay-token-0123456789", Ct);
        var user = await RestClient.NewAsync(TensorXApi("https://relay.example.org", tokenFile), "Relais");

        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        await IndexedAsync(user);

        using var response = await user.GetAsync("/api/embeddings");
        Assert.True((await JsonAsync(response)).AsArray().Single(p => p!["name"]!.GetValue<string>() == "ollama")!["encrypted"]!.GetValue<bool>());
        Assert.Contains(_ollama.Texts, t => t.Contains("eggs", StringComparison.Ordinal));
        Assert.NotEmpty(_ollama.Authorizations);
        Assert.All(_ollama.Authorizations, a => Assert.Equal("Bearer relay-token-0123456789", a));
    }

    [Fact]
    public async Task In_the_ollama_mode_no_other_external_driver_is_made_or_asked()
    {
        var api = TensorXApi(OllamaUrl);
        var user = await RestClient.NewAsync(api, "Hof");
        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        await IndexedAsync(user);

        using var search = await user.GetAsync("/api/search?q=hens&mode=meaning&path=/Hof");

        Assert.Equal("/Hof/diary.md", (await JsonAsync(search))["results"]![0]!["path"]!.GetValue<string>());
        var providers = api.Services.GetRequiredService<EmbeddingProviders>();
        Assert.Equal(["internal", "ollama"], providers.All.Select(p => p.Name));
        Assert.Null(providers.Byok);
        Assert.Contains(_ollama.Texts, t => t.Contains("eggs", StringComparison.Ordinal));
        Assert.Contains(_ollama.Texts, t => t.EndsWith("Query: hens", StringComparison.Ordinal));
        Assert.Equal(0, _tensorx.Requests);
        Assert.Empty(_byok.Keys);
    }

    [Fact]
    public async Task A_vault_that_chose_an_ignored_provider_follows_ollama()
    {
        var user = await RestClient.NewAsync(TensorXApi(null), "Stall");
        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        using (var chosen = await ChooseAsync(user, "tensorx"))
        {
            Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        }

        var on = user.On(TensorXApi(OllamaUrl));
        Assert.Equal("ollama", await ProviderOfAsync(on));
        await IndexedAsync(on);

        Assert.Contains(_ollama.Texts, t => t.Contains("eggs", StringComparison.Ordinal));
        var (meta, vault) = await StoredMetaAsync(on);
        Assert.Equal("tensorx", meta.Embeddings);

        // Another change sealed into the meta keeps the vault on Ollama.
        await on.Api.Services.GetRequiredService<VaultCatalog>().SetSemanticAsync(vault, ["summary"], Ct);
        Assert.Equal("ollama", vault.EmbeddingProvider);
        Assert.Equal("tensorx", (await StoredMetaAsync(on)).Meta.Embeddings);

        // And back to its choice once the mode is off.
        Assert.Equal("tensorx", await ProviderOfAsync(user.On(TensorXApi(null))));
    }

    [Fact]
    public async Task A_byok_vault_follows_ollama()
    {
        var user = await RestClient.NewAsync(TensorXApi(null), "Scheune");
        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        using (var saved = await user.SendAsync(HttpMethod.Put, "/api/account/embeddings-key", new { key = "sk-tensorx-own-key-0001" }))
        {
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        }

        using (var chosen = await ChooseAsync(user, Byok.Provider))
        {
            Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        }

        var on = user.On(TensorXApi(OllamaUrl));
        Assert.Equal("ollama", await ProviderOfAsync(on));
        await IndexedAsync(on);

        Assert.Contains(_ollama.Texts, t => t.Contains("eggs", StringComparison.Ordinal));
        var (meta, _) = await StoredMetaAsync(on);
        Assert.Equal((Byok.Provider, "sk-tensorx-own-key-0001"), (meta.Embeddings, meta.EmbeddingsKey));

        Assert.Equal(Byok.Provider, await ProviderOfAsync(user.On(TensorXApi(null))));
    }

    [Fact]
    public async Task Choosing_an_ignored_provider_is_refused()
    {
        var user = await RestClient.NewAsync(TensorXApi(OllamaUrl));

        using var tensorx = await ChooseAsync(user, "tensorx");
        using var byok = await ChooseAsync(user, Byok.Provider);

        Assert.Equal(HttpStatusCode.BadRequest, tensorx.StatusCode);
        Assert.Contains("no embedding provider 'tensorx'", await RestClient.ErrorAsync(tensorx), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.BadRequest, byok.StatusCode);
        Assert.Contains($"no embedding provider '{Byok.Provider}'", await RestClient.ErrorAsync(byok), StringComparison.Ordinal);
        Assert.Equal("ollama", await ProviderOfAsync(user));
    }

    [Fact]
    public async Task A_search_through_a_real_driver_leaves_no_http_client_lines_in_the_log()
    {
        var keyFile = Path.Combine(Directory.CreateTempSubdirectory("kumbu-key-").FullName, "key");
        await File.WriteAllTextAsync(keyFile, "sk-test-not-a-real-key", Ct);
        var handler = new EightValues();
        var log = new CapturedLog();
        await using var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Embeddings:Providers:wire:Driver", "openai-compatible");
            b.UseSetting("Kumbu:Embeddings:Providers:wire:BaseUrl", "https://embeddings.example.org/v1");
            b.UseSetting("Kumbu:Embeddings:Providers:wire:Model", "test-model");
            b.UseSetting("Kumbu:Embeddings:Providers:wire:ApiKeyFile", keyFile);
            b.ConfigureLogging(l => l.AddProvider(log));
            b.ConfigureServices(services => services.AddHttpClient(EmbeddingDrivers.HttpClientName("wire")).ConfigurePrimaryHttpMessageHandler(() => handler));
        });
        var user = await RestClient.NewAsync(api, "Wire");
        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        using (var chosen = await user.SendAsync(HttpMethod.Put, "/api/vaults/Wire/embeddings", new { provider = "wire" }))
        {
            Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        }

        await api.Services.GetRequiredService<SearchIndex>().IdleAsync(TimeSpan.FromSeconds(10), Ct);
        using var search = await user.GetAsync("/api/search?q=hens&mode=meaning&path=/Wire");

        Assert.Equal("/Wire/diary.md", (await JsonAsync(search))["results"]![0]!["path"]!.GetValue<string>());
        Assert.True(handler.Requests >= 2);
        Assert.DoesNotContain(log.Lines, l => l.Contains("System.Net.Http", StringComparison.Ordinal));
        Assert.DoesNotContain(log.Lines, l => l.Contains("embeddings.example.org", StringComparison.Ordinal) || l.Contains("hens", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_providers_are_listed_internal_first_with_what_an_owner_should_know()
    {
        var user = await RestClient.NewAsync(Api);

        using var response = await user.GetAsync("/api/embeddings");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var list = (await JsonAsync(response)).AsArray();
        Assert.Equal(["internal", "remote"], list.Select(p => p!["name"]!.GetValue<string>()));
        Assert.Equal((false, true), (list[0]!["external"]!.GetValue<bool>(), list[1]!["external"]!.GetValue<bool>()));
        Assert.Equal(("Remote AI", "EU, zero data retention", true), (list[1]!["label"]!.GetValue<string>(), list[1]!["description"]!.GetValue<string>(), list[1]!["available"]!.GetValue<bool>()));
        Assert.Equal((true, false), (list[0]!["default"]!.GetValue<bool>(), list[1]!["default"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task With_an_external_default_the_list_marks_it_and_a_new_vault_asks_its_owner()
    {
        var keyFile = Path.Combine(Directory.CreateTempSubdirectory("kumbu-key-").FullName, "key");
        await File.WriteAllTextAsync(keyFile, "sk-test-not-a-real-key", Ct);
        var handler = new EightValues();
        await using var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Embeddings:Providers:wire:Driver", "openai-compatible");
            b.UseSetting("Kumbu:Embeddings:Providers:wire:BaseUrl", "https://embeddings.example.org/v1");
            b.UseSetting("Kumbu:Embeddings:Providers:wire:Model", "test-model");
            b.UseSetting("Kumbu:Embeddings:Providers:wire:ApiKeyFile", keyFile);
            b.UseSetting("Kumbu:Embeddings:Default", "wire");
            b.ConfigureServices(services => services.AddHttpClient(EmbeddingDrivers.HttpClientName("wire")).ConfigurePrimaryHttpMessageHandler(() => handler));
        });
        var user = await RestClient.NewAsync(api, "Wire");

        using var providers = await user.GetAsync("/api/embeddings");
        var list = (await JsonAsync(providers)).AsArray();
        Assert.Equal([("internal", false), ("wire", true)], list.Select(p => (p!["name"]!.GetValue<string>(), p["default"]!.GetValue<bool>())));

        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Garten" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.Equal(("internal", "wire"), Of(await JsonAsync(created)));
        Assert.Equal(("internal", "wire"), Of(await ListedAsync("Garten")));

        // Her yes and her no are both her choice, and nothing asks again.
        using var yes = await user.SendAsync(HttpMethod.Put, "/api/vaults/Garten/embeddings", new { provider = "wire" });
        using var no = await user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/embeddings", new { provider = "internal" });
        Assert.Equal(("wire", null), Of(await JsonAsync(yes)));
        Assert.Equal(("internal", null), Of(await JsonAsync(no)));
        Assert.Equal(("internal", null), Of(await ListedAsync(user.Vault)));

        async Task<JsonNode> ListedAsync(string name) =>
            (await JsonAsync(await user.GetAsync("/api/vaults"))).AsArray().Single(v => v!["name"]!.GetValue<string>() == name)!;
        static (string, string?) Of(JsonNode vault) => (vault["embeddings"]!.GetValue<string>(), vault["embeddingsOffer"]?.GetValue<string>());
    }

    [Fact]
    public async Task A_new_vault_is_internal_and_its_owner_opts_in_to_an_external_provider()
    {
        var user = await RestClient.NewAsync(Api, "Privat");
        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        await IndexedAsync();
        Assert.DoesNotContain(_remote.Seen, t => t.Text.Contains("eggs"));

        using (var list = await user.GetAsync("/api/vaults"))
        {
            Assert.Equal("internal", (await JsonAsync(list)).AsArray().Single(v => v!["name"]!.GetValue<string>() == user.Vault)!["embeddings"]!.GetValue<string>());
        }

        using var chosen = await ChooseAsync(user, "remote");
        Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        Assert.Equal(("Privat", "remote"), ((await JsonAsync(chosen))["name"]!.GetValue<string>(), (await JsonAsync(chosen))["embeddings"]!.GetValue<string>()));
        await IndexedAsync();

        // Re-embedded by the provider, and searched with it.
        Assert.Contains(_remote.Seen, t => t.Text.Contains("eggs") && !t.Query);
        using var search = await user.GetAsync("/api/search?q=hens&mode=meaning&path=/Privat");
        Assert.Equal("/Privat/diary.md", (await JsonAsync(search))["results"]![0]!["path"]!.GetValue<string>());
        Assert.Contains(("hens", true), _remote.Seen);

        using (var list = await user.GetAsync("/api/vaults"))
        {
            Assert.Equal("remote", (await JsonAsync(list)).AsArray().Single(v => v!["name"]!.GetValue<string>() == user.Vault)!["embeddings"]!.GetValue<string>());
        }

        // And back: the notes are embedded on the server again.
        using var back = await ChooseAsync(user, "internal");
        Assert.Equal("internal", (await JsonAsync(back))["embeddings"]!.GetValue<string>());
        await IndexedAsync();
        Assert.Contains(app.Embedder.Seen, t => t.Text.Contains("eggs") && !t.Query);
    }

    [Fact]
    public async Task Only_the_owners_session_chooses_and_only_a_configured_provider()
    {
        var user = await RestClient.NewAsync(Api);
        var key = await user.KeyAsync("agent", KeyRight.Write);

        using var byKey = await ChooseAsync(user, "remote", bearer: key);
        using var unknown = await ChooseAsync(user, "openai");
        using var noVault = await user.SendAsync(HttpMethod.Put, "/api/vaults/Fremd/embeddings", new { provider = "remote" });
        var stranger = await RestClient.NewAsync(Api, "Fremd");
        using var others = await stranger.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/embeddings", new { provider = "remote" });

        Assert.Equal(HttpStatusCode.Forbidden, byKey.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Contains("no embedding provider 'openai'", await RestClient.ErrorAsync(unknown), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, noVault.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, others.StatusCode);

        using var list = await user.GetAsync("/api/vaults");
        Assert.Equal("internal", (await JsonAsync(list)).AsArray().Single(v => v!["name"]!.GetValue<string>() == user.Vault)!["embeddings"]!.GetValue<string>());
    }

    [Fact]
    public async Task Across_vaults_the_notes_of_a_vault_whose_provider_is_down_are_found_by_words()
    {
        var user = await RestClient.NewAsync(Api, "Arbeit");
        await user.CreateAsync("gate.md", "# Gate\n\nThe gate service checks the rules at the entrance.\n");
        using (await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Garten" }))
        {
        }

        using (await user.SendAsync(HttpMethod.Put, "/api/notes/Garten/hens.md", new { content = "# Hens\n\nThe hens laid eggs today.\n" }))
        {
        }

        using (await user.SendAsync(HttpMethod.Put, "/api/vaults/Garten/embeddings", new { provider = "remote" }))
        {
        }

        await IndexedAsync();
        _remote.Failure = new EmbeddingUnavailableException("the embedding provider Remote AI answered 503 Service Unavailable", providerDown: true);
        try
        {
            using var hybrid = await user.GetAsync("/api/search?q=hens%20eggs");
            using var meaning = await user.GetAsync("/api/search?q=hens%20eggs&mode=meaning");

            var found = await JsonAsync(hybrid);
            var paths = found["results"]!.AsArray().Select(r => r!["path"]!.GetValue<string>()).ToList();
            Assert.Contains("/Garten/hens.md", paths);
            Assert.Contains("/Arbeit/gate.md", paths);
            Assert.Null(found["results"]!.AsArray().First(r => r!["path"]!.GetValue<string>() == "/Garten/hens.md")!["score"]);
            Assert.Equal(
                "Semantic search isn't available for some vaults, so their notes are ranked by words (Garten: the embedding provider Remote AI answered 503 Service Unavailable).",
                found["notice"]!.GetValue<string>());

            var byMeaning = await JsonAsync(meaning);
            Assert.DoesNotContain(byMeaning["results"]!.AsArray(), r => r!["path"]!.GetValue<string>() == "/Garten/hens.md");
            Assert.StartsWith("Semantic search isn't available for some vaults, so their notes aren't in these results", byMeaning["notice"]!.GetValue<string>());
        }
        finally
        {
            _remote.Failure = null;
        }
    }

    [Fact]
    public async Task A_provider_that_is_down_leaves_its_vault_to_the_words_and_says_so()
    {
        var user = await RestClient.NewAsync(Api, "Remote");
        await user.CreateAsync("diary.md", "# Garden\n\nThe hens laid eggs today.\n");
        using (await ChooseAsync(user, "remote"))
        {
        }

        await IndexedAsync();
        _remote.Failure = new EmbeddingUnavailableException("the embedding provider Remote AI answered 503 Service Unavailable", providerDown: true);
        try
        {
            using var hybrid = await user.GetAsync("/api/search?q=hens%20eggs&path=/Remote");
            using var meaning = await user.GetAsync("/api/search?q=hens&mode=meaning&path=/Remote");

            var words = await JsonAsync(hybrid);
            Assert.Equal("/Remote/diary.md", words["results"]![0]!["path"]!.GetValue<string>());
            Assert.Equal("Ranked by words only: the embedding provider Remote AI answered 503 Service Unavailable.", words["notice"]!.GetValue<string>());
            Assert.Equal("Semantic search isn't available: the embedding provider Remote AI answered 503 Service Unavailable.", (await JsonAsync(meaning))["notice"]!.GetValue<string>());
        }
        finally
        {
            _remote.Failure = null;
        }
    }
}
