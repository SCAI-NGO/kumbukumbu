// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Ai;
using Kumbu.Server.Providers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Kumbu.Server.Tests.Api;

/// <summary>Admin › External providers (the providers admin design §3–§5, §10): admins only, keys sealed and shown only by
/// their last four characters, server keys only with a sealing key, what the environment sets locked. Each host has a
/// database of its own, so the connections a test changes reach no other test.</summary>
[Collection("app")]
public sealed class ProvidersAdminApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Key = "sk-ant-admin-key-0042";
    private const string Seeded = "c_seed_anthropic";

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)5, 32).ToArray());

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>Anthropic that knows one key.</summary>
    private sealed class FakeProvider : ILlmProvider
    {
        private readonly AnthropicProvider _real = new();

        public string Id => _real.Id;

        public string Name => _real.Name;

        public string KeyUrl => _real.KeyUrl;

        public Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(key == Key ? KeyCheck.Good : KeyCheck.Refused);

        public Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct) => Task.FromResult<IReadOnlyList<string>>(["claude-haiku-5-5"]);

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            await Task.Yield();
            yield return LlmEvent.Done("end_turn", 1, 1);
        }
    }

    private WebApplicationFactory<Program> Api(bool sealing = true, params (string Key, string Value)[] settings) =>
        Api(app.NewDatabase().DatabaseNamespace.DatabaseName, sealing ? SealingKeyText : null, settings);

    private WebApplicationFactory<Program> Api(string database, string? sealingKey, params (string Key, string Value)[] settings)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mongo:Database", database);
            b.UseSetting("Kumbu:AiActions:Enabled", "true");
            if (sealingKey is not null) b.UseSetting("Kumbu:Providers:SealingKey", sealingKey);
            foreach (var (key, value) in settings) b.UseSetting(key, value);
            b.ConfigureServices(services => services.RemoveAll<ILlmProvider>().AddSingleton<ILlmProvider>(new FakeProvider()));
        });
        _apis.Add(api);
        return api;
    }

    private static Task<RestClient> AdminAsync(WebApplicationFactory<Program> api) => RestClient.NewAsync(api, vault: "Admin", role: Roles.Admin);

    private static async Task<JsonNode> ViewAsync(RestClient admin)
    {
        using var response = await admin.GetAsync("/api/admin/providers");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static JsonNode Connection(JsonNode view, string id) => view["connections"]!.AsArray().Single(c => c!["id"]!.GetValue<string>() == id)!;

    private static async Task<string> ErrorAsync(HttpResponseMessage response) => (await RestClient.JsonAsync(response))["error"]!.GetValue<string>();

    [Fact]
    public async Task A_non_admin_gets_403()
    {
        var user = await RestClient.NewAsync(Api());

        using var view = await user.GetAsync("/api/admin/providers");
        using var change = await user.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { label = "Mine" });

        Assert.Equal(HttpStatusCode.Forbidden, view.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, change.StatusCode);
    }

    [Fact]
    public async Task The_view_never_contains_a_key()
    {
        var admin = await AdminAsync(Api());

        using var saved = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = Key });
        using var row = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/rows/llm/key", new { key = Key });
        using var response = await admin.GetAsync("/api/admin/providers");
        var text = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, row.StatusCode);
        Assert.DoesNotContain(Key, text);
        Assert.DoesNotContain(Key[..^4], text);
    }

    [Fact]
    public async Task Without_a_sealing_key_server_fields_are_absent_and_serving_is_refused()
    {
        var admin = await AdminAsync(Api(sealing: false));

        var view = await ViewAsync(admin);
        using var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { rows = new { llm = new { serves = "all" } } });
        using var key = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = Key });
        using var budget = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { personBudget = 1000 });
        using var own = await admin.SendAsync(HttpMethod.Patch, "/api/admin/providers/connections/c_seed_mistral", new { rows = new { llm = new { own = true } } });
        var after = await ViewAsync(admin);

        Assert.False(view["sealing"]!.GetValue<bool>());
        var seeded = Connection(view, Seeded);
        Assert.Null(seeded["keyLast4"]);
        Assert.Equal("off", seeded["rows"]!["llm"]!["serves"]!.GetValue<string>());
        Assert.True(seeded["rows"]!["llm"]!["own"]!.GetValue<bool>());
        var llm = view["capabilities"]!["llm"]!;
        Assert.Null(llm["defaultConnection"]);
        Assert.Null(llm["personBudget"]);
        Assert.Null(llm["poolBudget"]);
        Assert.Null(llm["maxGroup"]);
        Assert.Null(llm["groups"]);
        Assert.Equal(HttpStatusCode.BadRequest, serve.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, key.StatusCode);
        Assert.Equal("Set a sealing key first.", await ErrorAsync(key));
        Assert.Equal(HttpStatusCode.Conflict, budget.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, own.StatusCode);
        Assert.True(Connection(after, "c_seed_mistral")["rows"]!["llm"]!["own"]!.GetValue<bool>());
    }

    [Fact]
    public async Task With_a_sealing_key_an_admin_saves_a_key_and_sees_last4()
    {
        var admin = await AdminAsync(Api());

        using var keyless = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { rows = new { llm = new { serves = "all" } } });
        using var refused = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = "sk-ant-wrong-key" });
        using var tooShort = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = "short" });
        using var saved = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = Key });
        using var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { rows = new { llm = new { serves = "all" } } });
        using var defaults = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { defaultConnection = Seeded, personBudget = 50_000, poolBudget = 1_000_000, maxGroup = "medium" });
        using var badGroup = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { maxGroup = "priceless" });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.BadRequest, keyless.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, tooShort.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, serve.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, defaults.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, badGroup.StatusCode);
        Assert.True(view["sealing"]!.GetValue<bool>());
        Assert.False(view["keysUnopenable"]!.GetValue<bool>());
        var seeded = Connection(view, Seeded);
        Assert.Equal("0042", seeded["keyLast4"]!.GetValue<string>());
        Assert.False(seeded["keyUnopenable"]!.GetValue<bool>());
        Assert.Equal("all", seeded["rows"]!["llm"]!["serves"]!.GetValue<string>());
        var llm = view["capabilities"]!["llm"]!;
        Assert.Equal(Seeded, llm["defaultConnection"]!.GetValue<string>());
        Assert.Equal(50_000, llm["personBudget"]!.GetValue<long>());
        Assert.Equal("medium", llm["maxGroup"]!.GetValue<string>());
        Assert.NotEmpty(llm["groups"]!.AsObject());

        // Removing the connection clears the default that named it.
        using var removed = await admin.SendAsync(HttpMethod.Delete, $"/api/admin/providers/connections/{Seeded}");
        var gone = await ViewAsync(admin);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.DoesNotContain(gone["connections"]!.AsArray(), c => c!["id"]!.GetValue<string>() == Seeded);
        Assert.Null(gone["capabilities"]!["llm"]!["defaultConnection"]);
    }

    [Fact]
    public async Task Removing_a_connections_key_switches_off_the_rows_that_lose_their_key_and_clears_the_default()
    {
        var admin = await AdminAsync(Api());
        var url = $"/api/admin/providers/connections/{Seeded}";
        using var saved = await admin.SendAsync(HttpMethod.Put, $"{url}/key", new { key = Key });
        using var serve = await admin.SendAsync(HttpMethod.Patch, url, new { rows = new { llm = new { serves = "pick" } } });
        using var defaults = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { defaultConnection = Seeded });

        using var removed = await admin.SendAsync(HttpMethod.Delete, $"{url}/key");
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, serve.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, defaults.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal("off", Connection(view, Seeded)["rows"]!["llm"]!["serves"]!.GetValue<string>());
        Assert.Null(view["capabilities"]!["llm"]!["defaultConnection"]);
    }

    [Fact]
    public async Task A_row_with_a_key_of_its_own_keeps_serving_when_the_connections_key_goes()
    {
        var admin = await AdminAsync(Api());
        var url = $"/api/admin/providers/connections/{Seeded}";
        using var saved = await admin.SendAsync(HttpMethod.Put, $"{url}/key", new { key = Key });
        using var own = await admin.SendAsync(HttpMethod.Put, $"{url}/rows/llm/key", new { key = Key });
        using var serve = await admin.SendAsync(HttpMethod.Patch, url, new { rows = new { llm = new { serves = "all" } } });
        using var defaults = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { defaultConnection = Seeded });

        using var removed = await admin.SendAsync(HttpMethod.Delete, $"{url}/key");
        var kept = await ViewAsync(admin);
        using var rowRemoved = await admin.SendAsync(HttpMethod.Delete, $"{url}/rows/llm/key");
        var gone = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, defaults.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal("all", Connection(kept, Seeded)["rows"]!["llm"]!["serves"]!.GetValue<string>());
        Assert.Equal(Seeded, kept["capabilities"]!["llm"]!["defaultConnection"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.NoContent, rowRemoved.StatusCode);
        Assert.Equal("off", Connection(gone, Seeded)["rows"]!["llm"]!["serves"]!.GetValue<string>());
        Assert.Null(gone["capabilities"]!["llm"]!["defaultConnection"]);
    }

    [Fact]
    public async Task Switching_a_connection_off_for_a_capability_clears_the_default_that_named_it()
    {
        var admin = await AdminAsync(Api());
        var url = $"/api/admin/providers/connections/{Seeded}";
        using var saved = await admin.SendAsync(HttpMethod.Put, $"{url}/key", new { key = Key });
        using var serve = await admin.SendAsync(HttpMethod.Patch, url, new { rows = new { llm = new { serves = "all" } } });
        using var defaults = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { defaultConnection = Seeded });

        using var off = await admin.SendAsync(HttpMethod.Patch, url, new { rows = new { llm = new { serves = "off" } } });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, defaults.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.Null(view["capabilities"]!["llm"]!["defaultConnection"]);
    }

    [Fact]
    public async Task Removing_the_token_of_an_endpoint_leaves_its_row_serving()
    {
        var admin = await AdminAsync(Api());
        using var created = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434" });
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        using var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { rows = new { llm = new { serves = "all" } } });
        using var defaults = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { defaultConnection = id });

        using var removed = await admin.SendAsync(HttpMethod.Delete, $"/api/admin/providers/connections/{id}/key");
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, serve.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, defaults.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal("all", Connection(view, id)["rows"]!["llm"]!["serves"]!.GetValue<string>());
        Assert.Equal(id, view["capabilities"]!["llm"]!["defaultConnection"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("\u202EClaude")]
    [InlineData("Cla\u2066ude")]
    [InlineData("Cla\u200Dude")]
    [InlineData("Cla\u0007ude")]
    [InlineData("Cla\u2028ude")]
    [InlineData("Cla\u2029ude")]
    public async Task A_label_with_an_invisible_or_control_character_is_refused(string label)
    {
        var admin = await AdminAsync(Api());

        using var create = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "anthropic", label });
        using var rename = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { label });

        Assert.Equal(HttpStatusCode.BadRequest, create.StatusCode);
        Assert.Equal(ProvidersAdminApi.LabelSentence, await ErrorAsync(create));
        Assert.Equal(HttpStatusCode.BadRequest, rename.StatusCode);
        Assert.Equal(ProvidersAdminApi.LabelSentence, await ErrorAsync(rename));
    }

    [Fact]
    public async Task An_endpoint_with_credentials_is_refused()
    {
        var admin = await AdminAsync(Api());

        using var credentials = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://user:secret@127.0.0.1:11434" });
        using var path = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434/api" });
        using var query = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434/?x=1" });
        using var noEndpoint = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama" });
        using var keyedWithEndpoint = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "anthropic", label = "Claude", endpoint = "https://example.org" });
        using var remote = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama next door", endpoint = "http://ollama.internal:11434" });
        var id = (await RestClient.JsonAsync(remote))["id"]!.GetValue<string>();
        using var token = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{id}/key", new { key = "bearer-token-1234" });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.BadRequest, credentials.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, path.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, query.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, noEndpoint.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, keyedWithEndpoint.StatusCode);
        Assert.Equal(HttpStatusCode.Created, remote.StatusCode);
        // A bearer token never crosses the network in plain text.
        Assert.Equal(HttpStatusCode.BadRequest, token.StatusCode);
        Assert.Equal("http://ollama.internal:11434", Connection(view, id)["endpoint"]!.GetValue<string>());
        Assert.DoesNotContain(view["connections"]!.AsArray(), c => c!["endpoint"]?.GetValue<string>()?.Contains("secret", StringComparison.Ordinal) == true);
    }

    [Fact]
    public async Task Embeddings_show_locked_when_KUMBU_OLLAMA_URL_is_set()
    {
        var admin = await AdminAsync(Api(sealing: true, ("Kumbu:Embeddings:Ollama:Url", "http://127.0.0.1:9")));

        var view = await ViewAsync(admin);
        using var budget = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { personBudget = 1000 });
        using var row = await admin.SendAsync(HttpMethod.Patch, "/api/admin/providers/connections/c_seed_tensorx", new { rows = new { embeddings = new { own = true } } });

        Assert.Equal("Ollama", view["locked"]!["embeddings"]!.GetValue<string>());
        Assert.Null(view["locked"]!["read"]);
        Assert.Null(view["locked"]!["llm"]);
        Assert.Equal(HttpStatusCode.Conflict, budget.StatusCode);
        Assert.Equal("Search by meaning is already handled via Ollama on the instance installation level.", await ErrorAsync(budget));
        Assert.Equal(HttpStatusCode.Conflict, row.StatusCode);
    }

    [Fact]
    public async Task Voice_shows_locked_when_voice_is_on()
    {
        var admin = await AdminAsync(Api(sealing: true, ("Kumbu:Voice:Enabled", "true")));

        var view = await ViewAsync(admin);
        using var budget = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/dictate", new { personBudget = 60 });

        Assert.Equal("ElevenLabs", view["locked"]!["read"]!.GetValue<string>());
        Assert.Equal("ElevenLabs", view["locked"]!["dictate"]!.GetValue<string>());
        Assert.Null(view["locked"]!["embeddings"]);
        Assert.Equal(HttpStatusCode.Conflict, budget.StatusCode);
        Assert.Equal("Dictation is already handled via ElevenLabs on the instance installation level.", await ErrorAsync(budget));
    }

    [Fact]
    public async Task Picking_a_person_lets_a_pick_row_serve_them()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var person = await RestClient.NewAsync(api);
        using (var saved = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = Key })) Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        using (var pick = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { rows = new { llm = new { serves = "pick" } } })) Assert.Equal(HttpStatusCode.NoContent, pick.StatusCode);

        var before = await RestClient.JsonAsync(await person.GetAsync("/api/ai"));
        using var picked = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "llm" }, budgets = new Dictionary<string, long?> { ["llm"] = 5000 } });
        using var tooMuch = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { budgets = new Dictionary<string, long?> { ["llm"] = 2_000_000_000_000 } });
        using var nobody = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/users/no-such-user", new { picks = new[] { "llm" } });
        var after = await RestClient.JsonAsync(await person.GetAsync("/api/ai"));

        Assert.False(before["upstreams"]![0]!["shared"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.NoContent, picked.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, tooMuch.StatusCode);
        Assert.Equal("budgets.llm is 0 to 1,000,000,000,000, −1 for no limit, or null for the capability's default.", await ErrorAsync(tooMuch));
        Assert.Equal(HttpStatusCode.NotFound, nobody.StatusCode);
        Assert.True(after["upstreams"]![0]!["shared"]!.GetValue<bool>());
        var usage = await api.Services.GetRequiredService<ProviderUsage>().ViewAsync(await UserAsync(api, person), Capabilities.Llm, TestContext.Current.CancellationToken);
        Assert.Equal(5000, usage.Allowed);
    }

    [Fact]
    public async Task A_changed_sealing_key_shows_keys_unopenable_and_stops_serving()
    {
        var database = app.NewDatabase().DatabaseNamespace.DatabaseName;
        var first = Api(database, SealingKeyText);
        var admin = await AdminAsync(first);
        using (var saved = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{Seeded}/key", new { key = Key })) Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        using (var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { rows = new { llm = new { serves = "all" } } })) Assert.Equal(HttpStatusCode.NoContent, serve.StatusCode);
        var person = await RestClient.NewAsync(first);
        var before = await RestClient.JsonAsync(await person.GetAsync("/api/ai"));

        var second = Api(database, Convert.ToBase64String(Enumerable.Repeat((byte)6, 32).ToArray()));
        var view = await ViewAsync(admin.On(second));
        using var serveAgain = await admin.On(second).SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{Seeded}", new { rows = new { llm = new { serves = "all" } } });
        var after = await RestClient.JsonAsync(await person.On(second).GetAsync("/api/ai"));

        Assert.True(before["upstreams"]![0]!["shared"]!.GetValue<bool>());
        Assert.True(view["keysUnopenable"]!.GetValue<bool>());
        Assert.True(Connection(view, Seeded)["keyUnopenable"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.BadRequest, serveAgain.StatusCode);
        Assert.DoesNotContain(after["upstreams"]!.AsArray(), u => u!["shared"]!.GetValue<bool>());
    }

    [Fact]
    public async Task An_admin_reads_a_persons_picks_and_budgets()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var person = await RestClient.NewAsync(api);

        var empty = await RestClient.JsonAsync(await admin.GetAsync($"/api/admin/providers/users/{person.User.Id}"));
        using (var set = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "llm" }, budgets = new Dictionary<string, long?> { ["llm"] = -1 } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        }

        var read = await RestClient.JsonAsync(await admin.GetAsync($"/api/admin/providers/users/{person.User.Id}"));
        using var nobody = await admin.GetAsync("/api/admin/providers/users/no-such-user");
        using var notAdmin = await person.GetAsync($"/api/admin/providers/users/{person.User.Id}");

        Assert.Empty(empty["picks"]!.AsArray());
        Assert.Empty(empty["budgets"]!.AsObject());
        Assert.Equal(["llm"], read["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Equal(-1, read["budgets"]!["llm"]!.GetValue<long>());
        Assert.Equal(HttpStatusCode.NotFound, nobody.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, notAdmin.StatusCode);
    }

    private static async Task<User> UserAsync(WebApplicationFactory<Program> api, RestClient who) =>
        (await MongoDB.Driver.IFindFluentExtensions.SingleAsync(MongoDB.Driver.IMongoCollectionExtensions.Find(
            api.Services.GetRequiredService<MongoDB.Driver.IMongoDatabase>().GetCollection<UserDocument>("users"), u => u.Id == who.User.Id), TestContext.Current.CancellationToken)).ToUser();
}
