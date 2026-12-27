// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>What owners and members are offered for semantic search once the page sets it up (the providers admin
/// design §2.5, §8): the list, the choice, own TensorX keys, the person's view, a member's OK, the privacy statement and
/// the deletion receipt. Each host has a database of its own, without any embeddings variable unless a test sets one.</summary>
[Collection("app")]
public sealed class EmbeddingsPageApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string TensorX = "c_seed_tensorx";
    private const string Mistral = "c_seed_mistral";
    private const string ServerKey = "sk-page-server-key-0001";
    private const string OwnKey = "sk-tensorx-own-key-0002";
    private const string Section = "Semantic search with an external provider";

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)13, 32).ToArray());

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // Every TensorX and Mistral request, server key or own: accepts any key, answers 1024 values.
    private readonly ByokDriversTests.TensorX _provider = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>A host on <paramref name="database"/> (a new one where null), with a sealing key unless
    /// <paramref name="sealing"/> is false.</summary>
    private WebApplicationFactory<Program> Api(string? database = null, bool sealing = true, params (string Key, string Value)[] settings)
    {
        database ??= app.NewDatabase().DatabaseNamespace.DatabaseName;
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mongo:Database", database);
            if (sealing) b.UseSetting("Kumbu:Providers:SealingKey", SealingKeyText);
            foreach (var (key, value) in settings) b.UseSetting(key, value);
            b.ConfigureServices(services =>
            {
                foreach (var name in new[] { Byok.Provider, TensorX, Mistral })
                {
                    services.AddHttpClient(EmbeddingDrivers.HttpClientName(name)).ConfigurePrimaryHttpMessageHandler(() => _provider);
                }
            });
        });
        _apis.Add(api);
        return api;
    }

    private static string DatabaseOf(WebApplicationFactory<Program> api) => api.Services.GetRequiredService<IMongoDatabase>().DatabaseNamespace.DatabaseName;

    private static async Task<ProviderStore> StoreAsync(WebApplicationFactory<Program> api)
    {
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        return store;
    }

    /// <summary>The connection's server key serving <paramref name="serves"/> for semantic search.</summary>
    private static async Task ServeAsync(WebApplicationFactory<Program> api, string connection, string serves = "all", string? key = ServerKey)
    {
        var store = await StoreAsync(api);
        if (key is not null) await store.SetKeyAsync(connection, null, key, Ct);
        await store.ChangeAsync(connection, c => c.Rows[Capabilities.Embeddings].Serves = serves, Ct);
    }

    private static async Task LabelAsync(WebApplicationFactory<Program> api, string connection, string label) =>
        await (await StoreAsync(api)).ChangeAsync(connection, c => c.Label = label, Ct);

    private static async Task AllowOwnAsync(WebApplicationFactory<Program> api, bool own = true) =>
        await (await StoreAsync(api)).ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Own = own, Ct);

    /// <summary>Picks <paramref name="user"/> for semantic search, as the admin's picks do.</summary>
    private static async Task PickAsync(RestClient user)
    {
        await user.Api.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == user.User.Id, Builders<UserDocument>.Update.AddToSet(u => u.ProviderPicks, Capabilities.Embeddings), cancellationToken: Ct);
        user.Api.Services.GetRequiredService<ProviderStore>().Touched();
    }

    private static async Task<JsonArray> ListAsync(RestClient user)
    {
        using var response = await user.GetAsync("/api/embeddings");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await RestClient.JsonAsync(response)).AsArray();
    }

    private static IEnumerable<string> Names(JsonArray list) => list.Select(p => p!["name"]!.GetValue<string>());

    private static JsonNode Entry(JsonArray list, string name) => list.Single(p => p!["name"]!.GetValue<string>() == name)!;

    private static async Task<JsonNode> KeyViewAsync(RestClient user)
    {
        using var response = await user.GetAsync("/api/account/embeddings-key");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static string[] Server(JsonNode view) => [.. view["page"]!["server"]!.AsArray().Select(s => s!.GetValue<string>())];

    private static Task<HttpResponseMessage> SaveKeyAsync(RestClient user, string key) =>
        user.SendAsync(HttpMethod.Put, "/api/account/embeddings-key", new { key });

    private static Task<HttpResponseMessage> ChooseAsync(RestClient user, string provider, string? vault = null) =>
        user.SendAsync(HttpMethod.Put, $"/api/vaults/{Uri.EscapeDataString(vault ?? user.Vault)}/embeddings", new { provider });

    private static Task<HttpResponseMessage> CreateVaultAsync(RestClient user, string name, string provider) =>
        user.SendAsync(HttpMethod.Post, "/api/vaults", new { name, provider });

    private static async Task<string?> ProviderOfAsync(RestClient user, string vault)
    {
        using var list = await user.GetAsync("/api/vaults");
        return (await RestClient.JsonAsync(list)).AsArray().SingleOrDefault(v => v!["name"]!.GetValue<string>() == vault)?["embeddings"]!.GetValue<string>();
    }

    private static async Task<string> PrivacyAsync(WebApplicationFactory<Program> api)
    {
        using var response = await api.CreateClient().GetAsync("/api/legal?lang=en", Ct);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<Kumbu.Server.Legal.LegalView>(Ct))!.Privacy;
    }

    [Fact]
    public async Task A_vault_whose_notes_wait_for_the_next_budget_says_so_in_the_list_and_the_search()
    {
        var api = Api();
        await ServeAsync(api, TensorX);
        var user = await RestClient.NewAsync(api);
        using var chosen = await ChooseAsync(user, "tensorx");
        Assert.True(chosen.IsSuccessStatusCode);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Embeddings, c => (c.PersonBudget, c.PauseOverBudget) = (0, true), Ct);
        await api.Services.GetRequiredService<EmbeddingsAccess>().PageAsync(Ct);
        var index = api.Services.GetRequiredService<SearchIndex>();

        await user.CreateAsync("hens.md", "The hens laid eggs today.\n");
        await index.IdleAsync(TimeSpan.FromSeconds(10), Ct);

        using var list = await user.GetAsync("/api/vaults");
        var vault = (await RestClient.JsonAsync(list)).AsArray().Single(v => v!["name"]!.GetValue<string>() == user.Vault)!;
        var renews = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(1 - DateTime.UtcNow.Day)).AddMonths(1);
        Assert.True(vault["queued"]!.GetValue<int>() >= 1);
        Assert.Equal("budget", vault["indexingHeld"]!.GetValue<string>());
        Assert.Equal(renews.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), vault["indexingRenews"]!.GetValue<string>());

        using var jobs = await user.GetAsync("/api/jobs");
        var job = Assert.Single((await RestClient.JsonAsync(jobs))["jobs"]!.AsArray())!;
        Assert.Equal(("semantic-search", "paused", "budget"), (job["kind"]!.GetValue<string>(), job["state"]!.GetValue<string>(), job["reason"]!.GetValue<string>()));
        Assert.Equal(vault["indexingRenews"]!.GetValue<string>(), job["until"]!.GetValue<string>());
        Assert.False(job["needsYou"]!.GetValue<bool>());

        using var search = await user.GetAsync("/api/search?q=hens");
        var found = await RestClient.JsonAsync(search);
        Assert.Contains(found["results"]!.AsArray(), r => r!["path"]!.GetValue<string>() == $"/{user.Vault}/hens.md");
        Assert.Contains("this month's budget for semantic search is used up", found["notice"]!.GetValue<string>(), StringComparison.Ordinal);

        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Embeddings, c => c.PauseOverBudget = false, Ct);
        await api.Services.GetRequiredService<EmbeddingsAccess>().PageAsync(Ct);
        index.CatchUp((await api.Services.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>().OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault);
        await index.IdleAsync(TimeSpan.FromSeconds(10), Ct);
        using var after = await user.GetAsync("/api/vaults");
        vault = (await RestClient.JsonAsync(after)).AsArray().Single(v => v!["name"]!.GetValue<string>() == user.Vault)!;
        Assert.Null(vault["indexingHeld"]);
        Assert.Null(vault["indexingRenews"]);
    }

    [Fact]
    public async Task The_starting_state_offers_internal_only_and_no_own_key()
    {
        foreach (var api in new[] { Api(sealing: false), Api() })
        {
            var user = await RestClient.NewAsync(api);

            var list = await ListAsync(user);
            var view = await KeyViewAsync(user);
            using var tensorx = await ChooseAsync(user, "tensorx");
            using var own = await ChooseAsync(user, Byok.Provider);
            using var saved = await SaveKeyAsync(user, OwnKey);

            Assert.Equal(["internal"], Names(list));
            Assert.True(list[0]!["default"]!.GetValue<bool>());
            Assert.Equal((false, false), (view["offered"]!.GetValue<bool>(), view["keySaved"]!.GetValue<bool>()));
            Assert.Empty(Server(view));
            Assert.Equal((false, 0L), (view["page"]!["own"]!.GetValue<bool>(), view["page"]!["used"]!.GetValue<long>()));
            Assert.Equal(HttpStatusCode.BadRequest, tensorx.StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, own.StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, saved.StatusCode);
            Assert.Equal(EmbeddingsKeyApi.NotOfferedSentence, await RestClient.ErrorAsync(saved));
            Assert.Equal("internal", await ProviderOfAsync(user, user.Vault));
            Assert.Empty(_provider.Keys);
        }
    }

    [Fact]
    public async Task A_serving_tensorx_connection_is_listed_by_type_with_its_label_and_marked_default()
    {
        var api = Api();
        await LabelAsync(api, TensorX, "TensorX EU");
        await ServeAsync(api, TensorX);
        var user = await RestClient.NewAsync(api);

        var before = await ListAsync(user);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = TensorX, Ct);
        var list = await ListAsync(user);
        using var chosen = await ChooseAsync(user, "tensorx");

        Assert.Equal(["internal", "tensorx"], Names(before));
        Assert.Equal((true, false), (Entry(before, "internal")["default"]!.GetValue<bool>(), Entry(before, "tensorx")["default"]!.GetValue<bool>()));
        Assert.Equal(["internal", "tensorx"], Names(list));
        var entry = Entry(list, "tensorx");
        Assert.Equal(("TensorX EU", Byok.Preset.Description), (entry["label"]!.GetValue<string>(), entry["description"]?.GetValue<string>()));
        Assert.Equal((true, true, true, false, true), (entry["external"]!.GetValue<bool>(), entry["available"]!.GetValue<bool>(),
            entry["default"]!.GetValue<bool>(), entry["needsKey"]!.GetValue<bool>(), entry["encrypted"]!.GetValue<bool>()));
        Assert.False(Entry(list, "internal")["default"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        Assert.Equal("tensorx", await ProviderOfAsync(user, user.Vault));
    }

    [Fact]
    public async Task A_default_carried_from_env_under_another_name_is_its_types_entry()
    {
        var api = Api();
        await ServeAsync(api, TensorX);
        // As a locked start before left it: .env's provider my-tx, set up as TensorX's preset, was the default.
        await api.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>(ProviderStore.CollectionName).InsertOneAsync(
            new BsonDocument
            {
                { "_id", EmbeddingsCarryOver.MarkerId }, { "kind", "marker" }, { "scope", "instance" }, { "locked", false },
                { "aliases", new BsonDocument("my-tx", "tensorx") }, { "default", "my-tx" },
            }, cancellationToken: Ct);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Embeddings, c => c.LegacyDefault = "my-tx", Ct);
        var user = await RestClient.NewAsync(api);

        var list = await ListAsync(user);

        Assert.Equal(["internal", "tensorx"], Names(list));
        Assert.Equal((false, true), (Entry(list, "internal")["default"]!.GetValue<bool>(), Entry(list, "tensorx")["default"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task A_pick_row_is_listed_only_to_people_picked()
    {
        var api = Api();
        await ServeAsync(api, Mistral, "pick");
        var anna = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        await PickAsync(anna);

        var hers = await ListAsync(anna);
        var his = await ListAsync(bob);

        Assert.Equal(["internal", "mistral"], Names(hers));
        Assert.Equal("Mistral", Entry(hers, "mistral")["label"]!.GetValue<string>());
        Assert.Equal(["internal"], Names(his));
        Assert.Equal(["Mistral"], Server(await KeyViewAsync(anna)));
        Assert.Empty(Server(await KeyViewAsync(bob)));
    }

    [Fact]
    public async Task Choosing_a_type_that_doesnt_serve_the_owner_is_400()
    {
        var api = Api();
        await ServeAsync(api, Mistral, "pick");
        var anna = await RestClient.NewAsync(api, "Hof");
        var bob = await RestClient.NewAsync(api, "Stall");
        await PickAsync(anna);

        using var his = await ChooseAsync(bob, "mistral");
        using var hisNew = await CreateVaultAsync(bob, "Scheune", "mistral");
        using var ollama = await ChooseAsync(anna, "ollama");
        using var unknown = await ChooseAsync(anna, "anthropic");
        using var hers = await ChooseAsync(anna, "mistral");
        using var hersNew = await CreateVaultAsync(anna, "Wiese", "mistral");

        Assert.Equal(HttpStatusCode.BadRequest, his.StatusCode);
        Assert.Contains("no embedding provider 'mistral'; it has internal.", await RestClient.ErrorAsync(his), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.BadRequest, hisNew.StatusCode);
        Assert.Null(await ProviderOfAsync(bob, "Scheune"));
        Assert.Equal("internal", await ProviderOfAsync(bob, "Stall"));
        Assert.Equal(HttpStatusCode.BadRequest, ollama.StatusCode);
        Assert.Contains("it has internal, mistral.", await RestClient.ErrorAsync(ollama), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.OK, hers.StatusCode);
        Assert.Equal("mistral", await ProviderOfAsync(anna, "Hof"));
        Assert.Equal(HttpStatusCode.Created, hersNew.StatusCode);
        Assert.Equal("mistral", (await RestClient.JsonAsync(hersNew))["embeddings"]!.GetValue<string>());
    }

    [Fact]
    public async Task Own_tensorx_keys_follow_the_page_and_a_legacy_key_works_as_one()
    {
        // Saved while KUMBU_EMBEDDINGS_BYOK locked semantic search, on the same database.
        var locked = Api(settings: [("Kumbu:Embeddings:Byok", "true")]);
        var anna = await RestClient.NewAsync(locked, "Garten");
        using (var saved = await SaveKeyAsync(anna, OwnKey)) Assert.Equal(HttpStatusCode.OK, saved.StatusCode);

        var api = Api(DatabaseOf(locked));
        var on = anna.On(api);

        var closedView = await KeyViewAsync(on);
        var closedList = await ListAsync(on);
        using var closedChoice = await ChooseAsync(on, Byok.Provider);
        using var closedSave = await SaveKeyAsync(on, OwnKey);

        Assert.Equal((false, true, "0002"), (closedView["offered"]!.GetValue<bool>(), closedView["keySaved"]!.GetValue<bool>(), closedView["last4"]!.GetValue<string>()));
        Assert.False(closedView["page"]!["own"]!.GetValue<bool>());
        Assert.Equal(["internal"], Names(closedList));
        Assert.Equal(HttpStatusCode.BadRequest, closedChoice.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, closedSave.StatusCode);
        Assert.Equal(EmbeddingsKeyApi.NotOfferedSentence, await RestClient.ErrorAsync(closedSave));

        await AllowOwnAsync(api);
        var openView = await KeyViewAsync(on);
        var openList = await ListAsync(on);
        using var openChoice = await ChooseAsync(on, Byok.Provider);
        using var openSave = await SaveKeyAsync(on, OwnKey);

        Assert.Equal((true, true), (openView["offered"]!.GetValue<bool>(), openView["page"]!["own"]!.GetValue<bool>()));
        Assert.Equal(["internal", Byok.Provider], Names(openList));
        var own = Entry(openList, Byok.Provider);
        Assert.Equal((false, true), (own["needsKey"]!.GetValue<bool>(), own["available"]!.GetValue<bool>()));
        Assert.Equal(HttpStatusCode.OK, openChoice.StatusCode);
        Assert.Equal(Byok.Provider, await ProviderOfAsync(on, "Garten"));
        Assert.Equal(HttpStatusCode.OK, openSave.StatusCode);
        Assert.True((await RestClient.JsonAsync(openSave))["page"]!["own"]!.GetValue<bool>());
    }

    [Fact]
    public async Task The_key_view_tells_the_server_labels_and_the_tokens_used()
    {
        var api = Api();
        await LabelAsync(api, TensorX, "TensorX EU");
        await ServeAsync(api, TensorX);
        var home = await (await StoreAsync(api)).AddAsync("ollama", "Home Ollama", "http://127.0.0.1:11434", Ct);
        await ServeAsync(api, home.Id, key: null);
        // Mistral serves only the people picked; she isn't.
        await ServeAsync(api, Mistral, "pick");
        var user = await RestClient.NewAsync(api);
        var other = await RestClient.NewAsync(api);
        var usage = api.Services.GetRequiredService<ProviderUsage>();
        await usage.AddAsync(user.User.Id, Capabilities.Embeddings, 1234, Ct);
        await usage.AddAsync(other.User.Id, Capabilities.Embeddings, 99, Ct);
        await usage.AddAsync(user.User.Id, Capabilities.Llm, 5000, Ct);

        var view = await KeyViewAsync(user);

        Assert.Equal(["TensorX EU", "Home Ollama"], Server(view));
        Assert.Equal((false, 1234L), (view["page"]!["own"]!.GetValue<bool>(), view["page"]!["used"]!.GetValue<long>()));
        Assert.False(view["offered"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_member_oks_the_type_name_of_a_shared_vault()
    {
        var api = Api();
        var alice = await RestClient.NewAsync(api, "Gartenarbeit");
        var bob = await RestClient.NewAsync(api, "Work");
        var membership = await alice.ShareWithAsync(bob, "garten");

        using var before = await bob.SendAsync(HttpMethod.Post, $"/api/memberships/{membership}/provider-seen", new { provider = "tensorx" });
        await ServeAsync(api, TensorX);
        using (var chosen = await ChooseAsync(alice, "tensorx")) Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        using var ok = await bob.SendAsync(HttpMethod.Post, $"/api/memberships/{membership}/provider-seen", new { provider = "tensorx" });
        using var mistral = await bob.SendAsync(HttpMethod.Post, $"/api/memberships/{membership}/provider-seen", new { provider = "mistral" });

        Assert.Equal(HttpStatusCode.BadRequest, before.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, mistral.StatusCode);
    }

    [Fact]
    public async Task The_privacy_statement_names_external_embeddings_once_the_page_serves_them()
    {
        var api = Api(settings: [("Kumbu:Legal:Enabled", "true")]);

        var untouched = await PrivacyAsync(api);
        await ServeAsync(api, TensorX);
        var serving = await PrivacyAsync(api);
        await (await StoreAsync(api)).ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Serves = "off", Ct);
        var off = await PrivacyAsync(api);
        await AllowOwnAsync(api);
        var own = await PrivacyAsync(api);

        Assert.DoesNotContain(Section, untouched, StringComparison.Ordinal);
        Assert.Contains(Section, serving, StringComparison.Ordinal);
        Assert.DoesNotContain(Section, off, StringComparison.Ordinal);
        Assert.Contains(Section, own, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_deletion_receipt_names_the_page_connections()
    {
        var api = Api();
        await LabelAsync(api, TensorX, "TensorX EU");
        await ServeAsync(api, TensorX);
        await ServeAsync(api, Mistral);
        var admin = await RestClient.NewAsync(api, vault: "Admin", role: Roles.Admin);

        async Task<string[]> ProvidersAsync(RestClient whom)
        {
            using var response = await admin.SendAsync(
                HttpMethod.Post, $"/api/admin/users/{whom.User.Id}/delete", new { password = RestClient.Password, confirm = whom.Username });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return [.. (await RestClient.JsonAsync(response))["externalProviders"]!.AsArray().Select(p => p!.GetValue<string>())];
        }

        var plain = await RestClient.NewAsync(api, "Notizen");
        Assert.Equal(["TensorX EU", "Mistral"], await ProvidersAsync(plain));

        await AllowOwnAsync(api);
        var withKey = await RestClient.NewAsync(api, "Garten");
        using (var saved = await SaveKeyAsync(withKey, OwnKey)) Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var another = await RestClient.NewAsync(api, "Acker");
        Assert.Equal(["TensorX EU", "Mistral", Byok.Preset.Label!], await ProvidersAsync(another));

        // Own keys switched off again: TensorX is still named for the person who had saved one.
        await AllowOwnAsync(api, own: false);
        Assert.Equal(["TensorX EU", "Mistral", Byok.Preset.Label!], await ProvidersAsync(withKey));
        Assert.Equal(["TensorX EU", "Mistral"], await ProvidersAsync(await RestClient.NewAsync(api, "Feld")));
    }

    [Fact]
    public async Task An_http_ollama_on_another_host_is_listed_unencrypted()
    {
        var api = Api();
        var garage = await (await StoreAsync(api)).AddAsync("ollama", "Garage", "http://ollama.lan:11434", Ct);
        await ServeAsync(api, garage.Id, key: null);
        var user = await RestClient.NewAsync(api);

        var remote = Entry(await ListAsync(user), "ollama");
        // An address never changes: the connection is added again.
        await (await StoreAsync(api)).RemoveAsync(garage.Id, Ct);
        var local = await (await StoreAsync(api)).AddAsync("ollama", "Garage", "http://127.0.0.1:11434", Ct);
        await ServeAsync(api, local.Id, key: null);
        var loopback = Entry(await ListAsync(user), "ollama");

        Assert.Equal(("Garage", true, false), (remote["label"]!.GetValue<string>(), remote["external"]!.GetValue<bool>(), remote["encrypted"]!.GetValue<bool>()));
        Assert.True(loopback["encrypted"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_discreet_vault_moves_to_the_internal_model_and_takes_no_external_provider()
    {
        var api = Api();
        await ServeAsync(api, TensorX);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = TensorX, Ct);
        var w = await Kumbu.Server.Tests.Discreet.HiddenWorld.NewAsync(api);
        using (await ChooseAsync(w.Alice, "tensorx", "Tagebuch")) { }
        Assert.Equal("tensorx", await ProviderOfAsync(w.Alice, "Tagebuch"));

        await w.RevealAsync();
        using (var marked = await w.Alice.SendAsync(HttpMethod.Put, "/api/account/discreet/vaults/Tagebuch", new { discreet = true }))
        {
            Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);
        }

        using var external = await ChooseAsync(w.Alice, "tensorx", "Tagebuch");
        using var internalModel = await ChooseAsync(w.Alice, EmbeddingProviders.Internal, "Tagebuch");
        Assert.Equal("internal", await ProviderOfAsync(w.Alice, "Tagebuch"));
        Assert.Equal(HttpStatusCode.BadRequest, external.StatusCode);
        Assert.Equal("A discreet vault's text stays on this server: it can only use the internal model.", (await RestClient.JsonAsync(external))["error"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.OK, internalModel.StatusCode);
    }

    [Fact]
    public async Task A_discreet_vault_that_never_chose_is_stored_on_the_internal_model_once_its_owner_opens_it()
    {
        var api = Api();
        await ServeAsync(api, TensorX);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = TensorX, Ct);
        var w = await Kumbu.Server.Tests.Discreet.HiddenWorld.NewAsync(api);

        // Marked discreet without the endpoint that moves it (another process, before this version).
        await w.HideAsync();
        using (await w.Alice.GetAsync("/api/vaults"))
        {
        }

        var tagebuch = api.Services.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>().OpenVaults.Single(v => v.Id == w.TagebuchId);
        var providers = api.Services.GetRequiredService<SearchIndex>().Providers;
        Assert.Equal(EmbeddingProviders.Internal, providers.RouteOf(tagebuch));
        Assert.Same(providers.InternalProvider, providers.Resolve(tagebuch));
        // Stored as her choice, so a caller that doesn't know the vault is discreet (an agent after a restart) finds it there.
        Assert.Equal(EmbeddingProviders.Internal, tagebuch.EmbeddingProvider);
        tagebuch.Discreet = false;
        Assert.Same(providers.InternalProvider, providers.Resolve(tagebuch));
    }
}
