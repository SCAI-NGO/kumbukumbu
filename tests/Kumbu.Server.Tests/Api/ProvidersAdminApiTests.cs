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
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>Admin › External providers (the providers admin design §3–§5, §10): admins only, keys sealed and shown only by
/// their last four characters, server keys only with a sealing key, what the environment sets locked. Each host has a
/// database of its own, so the connections a test changes reach no other test.</summary>
[Collection("app")]
public sealed class ProvidersAdminApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Key = "sk-ant-admin-key-0042";
    private const string Seeded = "c_seed_anthropic";
    private const string VoiceSeed = "c_seed_elevenlabs";
    private const string VoiceKey = "sk_eleven_admin_key_0077";
    private const string TensorXSeed = "c_seed_tensorx";
    private const string MistralSeed = "c_seed_mistral";
    private const string EmbeddingsKey = "sk-tensorx-embed-0001";

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)5, 32).ToArray());

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private readonly FakeElevenLabs _elevenLabs = new();

    private readonly FakeEmbeddings _embeddings = new();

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

    /// <summary>ElevenLabs that mints a dictation token for one key and refuses every other.</summary>
    private sealed class FakeElevenLabs : HttpMessageHandler
    {
        public List<(string Url, string? Key)> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var key = request.Headers.TryGetValues("xi-api-key", out var values) ? values.Single() : null;
            lock (Requests) Requests.Add((request.RequestUri!.ToString(), key));
            if (key != VoiceKey) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("""{"token":"sutkn_test"}""", System.Text.Encoding.UTF8, "application/json") });
        }
    }

    /// <summary>TensorX's embeddings API that knows one key: one vector of 1024 values per text, 401 for every other key.</summary>
    private sealed class FakeEmbeddings : HttpMessageHandler
    {
        public List<(string Url, string? Key, int Texts)> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var texts = JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!["input"]!.AsArray().Count;
            var key = request.Headers.Authorization?.Parameter;
            lock (Requests) Requests.Add((request.RequestUri!.ToString(), key, texts));
            if (key != EmbeddingsKey) return new HttpResponseMessage(HttpStatusCode.Unauthorized);
            var data = new JsonArray([.. Enumerable.Range(0, texts).Select(i => (JsonNode)new JsonObject
            {
                ["index"] = i,
                ["embedding"] = new JsonArray([.. Enumerable.Range(0, 1024).Select(d => (JsonNode)(d == 0 ? 1.0 : 0.0))]),
            })]);
            var answer = new JsonObject { ["data"] = data, ["usage"] = new JsonObject { ["total_tokens"] = texts * 3 } };
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(answer.ToJsonString(), System.Text.Encoding.UTF8, "application/json") };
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
            b.ConfigureServices(services =>
            {
                services.RemoveAll<ILlmProvider>().AddSingleton<ILlmProvider>(new FakeProvider());
                services.AddHttpClient(Kumbu.Server.Voice.ElevenLabs.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => _elevenLabs);
                foreach (var seed in new[] { TensorXSeed, MistralSeed })
                {
                    services.AddHttpClient(Kumbu.Server.Search.EmbeddingDrivers.HttpClientName(seed)).ConfigurePrimaryHttpMessageHandler(() => _embeddings);
                }
            });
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

    [Theory]
    [InlineData("http://169.254.169.254")]
    [InlineData("http://169.254.10.1:11434")]
    [InlineData("http://[fe80::1]:11434")]
    [InlineData("http://[::ffff:169.254.169.254]")]
    [InlineData("http://[fd00:ec2::254]")]
    [InlineData("http://100.100.100.200")]
    public async Task An_endpoint_on_a_link_local_address_or_a_metadata_service_is_refused(string endpoint)
    {
        var admin = await AdminAsync(Api());

        using var created = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint });
        using var loopback = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://localhost:11434" });
        using var lan = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://192.168.1.20:11434" });

        Assert.Equal(HttpStatusCode.BadRequest, created.StatusCode);
        Assert.Equal(ProvidersAdminApi.LinkLocalSentence, await ErrorAsync(created));
        Assert.Equal(HttpStatusCode.Created, loopback.StatusCode);
        Assert.Equal(HttpStatusCode.Created, lan.StatusCode);
    }

    [Fact]
    public async Task An_endpoint_is_added_only_with_a_sealing_key()
    {
        var admin = await AdminAsync(Api(sealing: false));

        using var created = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434" });

        Assert.Equal(HttpStatusCode.Conflict, created.StatusCode);
        Assert.Equal(ProvidersAdminApi.NoSealingKeySentence, await ErrorAsync(created));
    }

    /// <summary>An endpoint added at a free port, whose stored address is then moved to <paramref name="moved"/> in the database:
    /// no longer bound to it.</summary>
    private static async Task<string> MovedEndpointAsync(WebApplicationFactory<Program> api, RestClient admin, string moved)
    {
        using var created = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "https://127.0.0.1:11434" });
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        Assert.False(Connection(await ViewAsync(admin), id)["keyUnopenable"]!.GetValue<bool>());
        await api.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>("providers").UpdateOneAsync(
            new BsonDocument("_id", id), new BsonDocument("$set", new BsonDocument("endpoint", moved)), cancellationToken: TestContext.Current.CancellationToken);
        return id;
    }

    /// <summary>Ollama's model list at a free loopback port, for as long as the test runs.</summary>
    private static string Ollama()
    {
        var port = System.Net.Sockets.TcpListener.Create(0);
        port.Start();
        var number = ((IPEndPoint)port.LocalEndpoint).Port;
        port.Stop();
        var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{number}/");
        listener.Start();
        var ct = TestContext.Current.CancellationToken;
        ct.Register(listener.Close);
        _ = Task.Run(async () =>
        {
            try
            {
                while (true)
                {
                    var context = await listener.GetContextAsync();
                    var body = """{"object":"list","data":[{"id":"qwen3"}]}"""u8.ToArray();
                    context.Response.ContentType = "application/json";
                    await context.Response.OutputStream.WriteAsync(body, ct);
                    context.Response.Close();
                }
            }
            catch (Exception e) when (e is HttpListenerException or ObjectDisposedException or OperationCanceledException)
            {
            }
        }, ct);
        return $"http://127.0.0.1:{number}";
    }

    [Fact]
    public async Task An_endpoint_whose_address_was_changed_in_the_database_shows_unopenable_until_the_admin_enters_its_token_again()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var id = await MovedEndpointAsync(api, admin, Ollama());

        var view = await ViewAsync(admin);
        using var token = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{id}/key", new { key = "bearer-token-1234" });
        var after = await ViewAsync(admin);

        Assert.True(Connection(view, id)["keyUnopenable"]!.GetValue<bool>());
        Assert.True(view["keysUnopenable"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.NoContent, token.StatusCode);
        Assert.False(Connection(after, id)["keyUnopenable"]!.GetValue<bool>());
        Assert.Equal("1234", Connection(after, id)["keyLast4"]!.GetValue<string>());
        Assert.False(after["keysUnopenable"]!.GetValue<bool>());
    }

    [Fact]
    public async Task An_endpoint_without_a_token_is_bound_again_when_the_admin_switches_it_on()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var id = await MovedEndpointAsync(api, admin, "http://127.0.0.1:11435");

        using var off = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { rows = new { llm = new { serves = "off" } } });
        var before = await ViewAsync(admin);
        using var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { rows = new { llm = new { serves = "all" } } });
        var after = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.True(Connection(before, id)["keyUnopenable"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.NoContent, serve.StatusCode);
        Assert.False(Connection(after, id)["keyUnopenable"]!.GetValue<bool>());
        Assert.Equal("all", Connection(after, id)["rows"]!["llm"]!["serves"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("http://169.254.169.254", ProvidersAdminApi.LinkLocalSentence)]
    [InlineData("http://[64:ff9b::a9fe:a9fe]", ProvidersAdminApi.LinkLocalSentence)]
    [InlineData("https://127.0.0.1:11434/api", ProvidersAdminApi.EndpointSentence)]
    public async Task An_endpoint_is_never_bound_again_to_an_address_the_admin_could_not_add(string moved, string sentence)
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var id = await MovedEndpointAsync(api, admin, moved);

        using var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { rows = new { llm = new { serves = "all" } } });
        using var token = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{id}/key", new { key = "bearer-token-1234" });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.BadRequest, serve.StatusCode);
        Assert.Equal(sentence, await ErrorAsync(serve));
        Assert.Equal(HttpStatusCode.BadRequest, token.StatusCode);
        Assert.Equal(sentence, await ErrorAsync(token));
        Assert.True(Connection(view, id)["keyUnopenable"]!.GetValue<bool>());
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
        Assert.Equal("Semantic search is already handled via Ollama on the instance installation level.", await ErrorAsync(budget));
        Assert.Equal(HttpStatusCode.Conflict, row.StatusCode);
    }

    [Theory]
    [InlineData("ollama", "Ollama")]
    [InlineData("provider", "wire")]
    [InlineData("default", "wire")]
    [InlineData("byok", "TensorX")]
    public async Task Each_embeddings_variable_keeps_every_write_409(string variable, string by)
    {
        (string, string)[] provider = [("Kumbu:Embeddings:Providers:wire:Driver", "openai-compatible"), ("Kumbu:Embeddings:Providers:wire:BaseUrl", "http://127.0.0.1:9/v1"), ("Kumbu:Embeddings:Providers:wire:Model", "test-model")];
        (string, string)[] settings = variable switch
        {
            "ollama" => [("Kumbu:Embeddings:Ollama:Url", "http://127.0.0.1:9")],
            "provider" => provider,
            "default" => [.. provider, ("Kumbu:Embeddings:Default", "wire")],
            _ => [("Kumbu:Embeddings:Byok", "true")],
        };
        var api = Api(sealing: true, settings);
        var admin = await AdminAsync(api);
        var person = await RestClient.NewAsync(api);
        using var added = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434" });
        var ollama = (await RestClient.JsonAsync(added))["id"]!.GetValue<string>();

        HttpResponseMessage[] writes =
        [
            await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { personBudget = 1000 }),
            await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{TensorXSeed}", new { rows = new { embeddings = new { own = true } } }),
            await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{TensorXSeed}", new { rows = new { embeddings = new { serves = "all" } } }),
            await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{TensorXSeed}/rows/embeddings/key", new { key = EmbeddingsKey }),
            await admin.SendAsync(HttpMethod.Delete, $"/api/admin/providers/connections/{TensorXSeed}/rows/embeddings/key"),
            await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{ollama}", new { ollamaModel = "4b" }),
            await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{ollama}", new { keepAliveMinutes = 10 }),
            await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "embeddings" } }),
            await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { budgets = new Dictionary<string, long?> { ["embeddings"] = 10 } }),
        ];
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        foreach (var write in writes)
        {
            using (write)
            {
                Assert.Equal(HttpStatusCode.Conflict, write.StatusCode);
                Assert.Equal($"Semantic search is already handled via {by} on the instance installation level.", await ErrorAsync(write));
            }
        }

        Assert.Equal(by, view["locked"]!["embeddings"]!.GetValue<string>());
        Assert.Equal("off", Connection(view, TensorXSeed)["rows"]!["embeddings"]!["serves"]!.GetValue<string>());
        Assert.False(Connection(view, TensorXSeed)["rows"]!["embeddings"]!["own"]!.GetValue<bool>());
        Assert.Equal("8b", Connection(view, ollama)["ollama"]!["model"]!.GetValue<string>());
        Assert.Null(view["capabilities"]!["embeddings"]!["personBudget"]);
        Assert.Empty(_embeddings.Requests);
    }

    [Fact]
    public async Task Embeddings_rows_and_budgets_can_be_changed_once_no_variable_is_set()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var person = await RestClient.NewAsync(api);
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(TestContext.Current.CancellationToken);
        await store.SetKeyAsync(TensorXSeed, null, "sk-tensorx-server-0009", TestContext.Current.CancellationToken);

        using var row = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{TensorXSeed}", new { rows = new { embeddings = new { serves = "pick", own = true } } });
        using var block = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { defaultConnection = TensorXSeed, personBudget = 50_000, poolBudget = 2_000_000 });
        using var group = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { maxGroup = PriceGroups.All[0] });
        using var picked = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "embeddings" }, budgets = new Dictionary<string, long?> { ["embeddings"] = 10_000 } });
        var view = await ViewAsync(admin);
        var page = await api.Services.GetRequiredService<Kumbu.Server.Search.EmbeddingsAccess>().PageAsync(TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.NoContent, row.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, block.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, group.StatusCode);
        Assert.Equal("Only AI actions have a price group.", await ErrorAsync(group));
        Assert.Equal(HttpStatusCode.NoContent, picked.StatusCode);
        Assert.Null(view["locked"]!["embeddings"]);
        var embeddings = Connection(view, TensorXSeed)["rows"]!["embeddings"]!;
        Assert.Equal("pick", embeddings["serves"]!.GetValue<string>());
        Assert.True(embeddings["own"]!.GetValue<bool>());
        var capability = view["capabilities"]!["embeddings"]!;
        Assert.Equal(TensorXSeed, capability["defaultConnection"]!.GetValue<string>());
        Assert.Equal(50_000, capability["personBudget"]!.GetValue<long>());
        Assert.Equal(2_000_000, capability["poolBudget"]!.GetValue<long>());
        // The picked set is read anew at once: the pick row serves her, and nobody else.
        Assert.Equal(TensorXSeed, page.For("tensorx", person.User.Id)?.Connection.Id);
        Assert.Null(page.For("tensorx", admin.User.Id));
        Assert.True(page.OwnKeys);
    }

    [Fact]
    public async Task Embeddings_take_a_rate_and_a_pause_which_no_other_capability_has()
    {
        const string path = "/api/admin/providers/capabilities/";
        var api = Api();
        var admin = await AdminAsync(api);
        var user = await RestClient.NewAsync(api);
        var access = api.Services.GetRequiredService<Kumbu.Server.Search.EmbeddingsAccess>();
        var changes = 0;
        await access.PageAsync(TestContext.Current.CancellationToken);
        access.Changed += () => changes++;

        var start = (await ViewAsync(admin))["capabilities"]!["embeddings"]!;
        Assert.Null(start["tokensPerMinute"]);
        Assert.False(start["pauseOverBudget"]!.GetValue<bool>());

        using var saved = await admin.SendAsync(HttpMethod.Put, path + "embeddings", new { personBudget = 50_000, tokensPerMinute = 20_000, pauseOverBudget = true });
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        var set = (await ViewAsync(admin))["capabilities"]!["embeddings"]!;
        Assert.Equal((20_000, true), (set["tokensPerMinute"]!.GetValue<long>(), set["pauseOverBudget"]!.GetValue<bool>()));
        var page = await access.PageAsync(TestContext.Current.CancellationToken);
        Assert.Equal((20_000, true, 50_000, null), (page.TokensPerMinute, page.PauseOverBudget, page.PersonBudget, page.PoolBudget));
        // No vault is embedded otherwise for it, so none catches up.
        Assert.Equal(0, changes);

        foreach (var wrong in new[] { 0, -1, ProvidersAdminApi.MaxBudget + 1 })
        {
            using var refused = await admin.SendAsync(HttpMethod.Put, path + "embeddings", new { tokensPerMinute = wrong });
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        foreach (var cap in new[] { "llm", "read", "dictate" })
        {
            using var rate = await admin.SendAsync(HttpMethod.Put, path + cap, new { tokensPerMinute = 10 });
            using var pause = await admin.SendAsync(HttpMethod.Put, path + cap, new { pauseOverBudget = true });
            Assert.Equal((HttpStatusCode.BadRequest, HttpStatusCode.BadRequest), (rate.StatusCode, pause.StatusCode));
        }

        using var person = await user.SendAsync(HttpMethod.Put, path + "embeddings", new { });
        Assert.Equal(HttpStatusCode.Forbidden, person.StatusCode);
        Assert.Equal(20_000, (await ViewAsync(admin))["capabilities"]!["embeddings"]!["tokensPerMinute"]!.GetValue<long>());

        using var cleared = await admin.SendAsync(HttpMethod.Put, path + "embeddings", new { });
        Assert.Equal(HttpStatusCode.NoContent, cleared.StatusCode);
        page = await access.PageAsync(TestContext.Current.CancellationToken);
        Assert.Equal((null, false, null), (page.TokensPerMinute, page.PauseOverBudget, page.PersonBudget));
    }

    [Fact]
    public async Task Own_keys_for_search_by_meaning_are_refused_on_mistral()
    {
        var admin = await AdminAsync(Api());
        using var added = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434" });
        var ollama = (await RestClient.JsonAsync(added))["id"]!.GetValue<string>();

        using var mistral = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{MistralSeed}", new { rows = new { embeddings = new { own = true } } });
        using var endpoint = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{ollama}", new { rows = new { embeddings = new { own = true } } });
        using var tensorx = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{TensorXSeed}", new { rows = new { embeddings = new { own = true } } });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.BadRequest, mistral.StatusCode);
        Assert.Equal("People can bring their own key for semantic search only to TensorX in this version.", await ErrorAsync(mistral));
        Assert.Equal(HttpStatusCode.BadRequest, endpoint.StatusCode);
        Assert.Equal("People can't bring a key of their own to the admin's endpoint.", await ErrorAsync(endpoint));
        Assert.Equal(HttpStatusCode.NoContent, tensorx.StatusCode);
        Assert.False(Connection(view, MistralSeed)["rows"]!["embeddings"]!["own"]!.GetValue<bool>());
        Assert.True(Connection(view, TensorXSeed)["rows"]!["embeddings"]!["own"]!.GetValue<bool>());
        string[] OwnKeys(string type) =>
            [.. view["types"]!.AsArray().Single(t => t!["id"]!.GetValue<string>() == type)!["ownKeys"]!.AsArray().Select(c => c!.GetValue<string>())];
        Assert.Equal(["embeddings", "llm"], OwnKeys("tensorx"));
        Assert.Equal(["llm"], OwnKeys("mistral"));
        Assert.Empty(OwnKeys("ollama"));
    }

    [Fact]
    public async Task A_tensorx_embeddings_key_is_checked_with_one_query_embedding()
    {
        var admin = await AdminAsync(Api());

        using var refused = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{TensorXSeed}/rows/embeddings/key", new { key = "sk-someone-elses-0002" });
        var sent = _embeddings.Requests.Count;
        using var saved = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{TensorXSeed}/rows/embeddings/key", new { key = EmbeddingsKey });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("TensorX refused this key.", await ErrorAsync(refused));
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(("https://api.tensorx.ai/v1/embeddings", (string?)EmbeddingsKey, 1), Assert.Single(_embeddings.Requests.Skip(sent)));
        var row = Connection(view, TensorXSeed)["rows"]!["embeddings"]!;
        Assert.Equal("0001", row["keyLast4"]!.GetValue<string>());
        // The row's key only: the connection's key, which AI actions use, stays as it was.
        Assert.Null(Connection(view, TensorXSeed)["keyLast4"]);
    }

    [Fact]
    public async Task Ollama_model_and_keep_alive_are_saved_and_shown()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        using var added = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "ollama", label = "Ollama", endpoint = "http://127.0.0.1:11434" });
        var created = await RestClient.JsonAsync(added);
        var id = created["id"]!.GetValue<string>();
        var before = await ViewAsync(admin);

        using var set = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { ollamaModel = "4b", keepAliveMinutes = 10 });
        // A rename, a move, a row and a key that don't name them leave them as they are.
        using var other = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { label = "Ollama downstairs", order = 0, rows = new { embeddings = new { serves = "all" } } });
        using var keyRemoved = await admin.SendAsync(HttpMethod.Delete, $"/api/admin/providers/connections/{id}/key");
        var after = await ViewAsync(admin);
        using var wrongModel = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { ollamaModel = "70b" });
        using var tooLong = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { keepAliveMinutes = 61 });
        using var negative = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { keepAliveMinutes = -1 });
        using var notOllama = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{TensorXSeed}", new { ollamaModel = "4b" });
        using var off = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{id}", new { keepAliveMinutes = 0 });
        var stored = (await api.Services.GetRequiredService<ProviderStore>().ReadAsync(TestContext.Current.CancellationToken)).Connections.Single(c => c.Id == id);

        Assert.Equal("8b", created["ollama"]!["model"]!.GetValue<string>());
        Assert.Equal(4, created["ollama"]!["keepAliveMinutes"]!.GetValue<int>());
        Assert.Equal("8b", Connection(before, id)["ollama"]!["model"]!.GetValue<string>());
        Assert.Null(Connection(before, Seeded)["ollama"]);
        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, other.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, keyRemoved.StatusCode);
        Assert.Equal("Ollama downstairs", Connection(after, id)["label"]!.GetValue<string>());
        Assert.Equal("all", Connection(after, id)["rows"]!["embeddings"]!["serves"]!.GetValue<string>());
        Assert.Equal("4b", Connection(after, id)["ollama"]!["model"]!.GetValue<string>());
        Assert.Equal(10, Connection(after, id)["ollama"]!["keepAliveMinutes"]!.GetValue<int>());
        Assert.Equal(HttpStatusCode.BadRequest, wrongModel.StatusCode);
        Assert.Equal("ollamaModel is one of 0.6b, 4b, 8b.", await ErrorAsync(wrongModel));
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
        Assert.Equal("keepAliveMinutes is 0 to 60.", await ErrorAsync(tooLong));
        Assert.Equal(HttpStatusCode.BadRequest, negative.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, notOllama.StatusCode);
        Assert.Equal("Only an Ollama connection has a model and a keep-alive.", await ErrorAsync(notOllama));
        Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.Equal("4b", stored.OllamaModel);
        Assert.Equal(0, stored.KeepAliveMinutes);
    }

    [Fact]
    public async Task Saving_the_embeddings_block_without_a_default_connection_keeps_the_carried_default()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var store = api.Services.GetRequiredService<ProviderStore>();
        var ct = TestContext.Current.CancellationToken;
        await store.ReadAsync(ct);
        // As a locked start under KUMBU_EMBEDDINGS_DEFAULT=my-tx (a TensorX preset) and the move after it leave them.
        await api.Services.GetRequiredService<MongoDB.Driver.IMongoDatabase>().GetCollection<MongoDB.Bson.BsonDocument>(ProviderStore.CollectionName).InsertOneAsync(
            new MongoDB.Bson.BsonDocument
            {
                { "_id", Kumbu.Server.Search.EmbeddingsCarryOver.MarkerId }, { "kind", "marker" }, { "scope", "instance" }, { "locked", false },
                { "aliases", new MongoDB.Bson.BsonDocument("my-tx", "tensorx") }, { "default", "my-tx" }, { "byok", false },
            }, cancellationToken: ct);
        await store.SetCapabilityAsync(Capabilities.Embeddings, d => d.LegacyDefault = "my-tx", ct);
        var before = await ViewAsync(admin);

        using var saved = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { personBudget = 1000 });
        var after = await ViewAsync(admin);
        var page = await api.Services.GetRequiredService<Kumbu.Server.Search.EmbeddingsAccess>().PageAsync(ct);

        // Shown as its type, so the admin sees what the vaults that never chose run on.
        Assert.Equal("tensorx", before["capabilities"]!["embeddings"]!["legacyDefault"]!.GetValue<string>());
        Assert.Null(before["capabilities"]!["llm"]!["legacyDefault"]);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(1000, after["capabilities"]!["embeddings"]!["personBudget"]!.GetValue<long>());
        Assert.Equal("tensorx", after["capabilities"]!["embeddings"]!["legacyDefault"]!.GetValue<string>());
        Assert.Equal("my-tx", (await store.ReadAsync(ct)).Capabilities[Capabilities.Embeddings].LegacyDefault);
        Assert.Equal("my-tx", page.DefaultFor(null));
    }

    [Fact]
    public async Task Naming_a_default_connection_for_search_by_meaning_drops_the_carried_default()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var store = api.Services.GetRequiredService<ProviderStore>();
        var ct = TestContext.Current.CancellationToken;
        await store.ReadAsync(ct);
        await store.SetKeyAsync(TensorXSeed, null, "sk-tensorx-server-0009", ct);
        await store.ChangeAsync(TensorXSeed, c => c.Rows[Capabilities.Embeddings].Serves = "all", ct);
        await store.SetCapabilityAsync(Capabilities.Embeddings, d => d.LegacyDefault = "tensorx", ct);

        using var llm = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm", new { personBudget = 1000 });
        var kept = (await store.ReadAsync(ct)).Capabilities[Capabilities.Embeddings].LegacyDefault;
        using var saved = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { defaultConnection = TensorXSeed });
        var after = await store.ReadAsync(ct);
        var view = await ViewAsync(admin);
        var page = await api.Services.GetRequiredService<Kumbu.Server.Search.EmbeddingsAccess>().PageAsync(ct);

        Assert.Equal(HttpStatusCode.NoContent, llm.StatusCode);
        Assert.Equal("tensorx", kept);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Null(after.Capabilities[Capabilities.Embeddings].LegacyDefault);
        Assert.Equal(TensorXSeed, after.Capabilities[Capabilities.Embeddings].DefaultConnection);
        Assert.Null(view["capabilities"]!["embeddings"]!["legacyDefault"]);
        Assert.Null(page.LegacyDefault);
        Assert.Equal("tensorx", page.DefaultFor(null));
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
    public async Task Voice_writes_stay_409_while_KUMBU_VOICE_is_on()
    {
        var admin = await AdminAsync(Api(sealing: true, ("Kumbu:Voice:Enabled", "true")));

        using var settings = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read/voice", new { region = "eu" });
        using var row = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{VoiceSeed}", new { rows = new { read = new { own = true } } });
        using var key = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{VoiceSeed}/key", new { key = VoiceKey });
        using var rowKey = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{VoiceSeed}/rows/dictate/key", new { key = VoiceKey });
        using var keyRemoved = await admin.SendAsync(HttpMethod.Delete, $"/api/admin/providers/connections/{VoiceSeed}/key");
        using var rowKeyRemoved = await admin.SendAsync(HttpMethod.Delete, $"/api/admin/providers/connections/{VoiceSeed}/rows/read/key");

        Assert.Equal(HttpStatusCode.Conflict, settings.StatusCode);
        Assert.Equal("Reading aloud is already handled via ElevenLabs on the instance installation level.", await ErrorAsync(settings));
        Assert.Equal(HttpStatusCode.Conflict, row.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, key.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, rowKey.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, keyRemoved.StatusCode);
        Assert.Equal("Reading aloud is already handled via ElevenLabs on the instance installation level.", await ErrorAsync(keyRemoved));
        Assert.Equal(HttpStatusCode.Conflict, rowKeyRemoved.StatusCode);
        Assert.Empty(_elevenLabs.Requests);
    }

    [Fact]
    public async Task An_elevenlabs_connection_cannot_be_added_while_KUMBU_VOICE_is_on()
    {
        var admin = await AdminAsync(Api(sealing: true, ("Kumbu:Voice:Enabled", "true")));

        using var added = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "elevenlabs", label = "Second" });
        using var llm = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "anthropic", label = "Claude" });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.Conflict, added.StatusCode);
        Assert.Equal("Reading aloud is already handled via ElevenLabs on the instance installation level.", await ErrorAsync(added));
        Assert.Equal(HttpStatusCode.Created, llm.StatusCode);
        Assert.Single(view["connections"]!.AsArray(), c => c!["type"]!.GetValue<string>() == "elevenlabs");
    }

    [Fact]
    public async Task An_added_elevenlabs_connection_starts_closed()
    {
        var admin = await AdminAsync(Api());

        using var added = await admin.SendAsync(HttpMethod.Post, "/api/admin/providers/connections", new { type = "elevenlabs", label = "Second" });
        var created = await RestClient.JsonAsync(added);
        var stored = Connection(await ViewAsync(admin), created["id"]!.GetValue<string>());

        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        foreach (var rows in new[] { created["rows"]!, stored["rows"]! })
        {
            Assert.False(rows["read"]!["own"]!.GetValue<bool>());
            Assert.False(rows["dictate"]!["own"]!.GetValue<bool>());
            Assert.Equal("off", rows["read"]!["serves"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task Voice_rows_can_be_changed_once_KUMBU_VOICE_is_unset()
    {
        var admin = await AdminAsync(Api());

        using var own = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{VoiceSeed}", new { rows = new { read = new { own = true }, dictate = new { own = true } } });
        using var budget = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read", new { personBudget = 90_000, poolBudget = 1_000_000 });
        using var embeddings = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { personBudget = 1000 });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, own.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, budget.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, embeddings.StatusCode);
        Assert.Equal(1000, view["capabilities"]!["embeddings"]!["personBudget"]!.GetValue<long>());
        var rows = Connection(view, VoiceSeed)["rows"]!;
        Assert.True(rows["read"]!["own"]!.GetValue<bool>());
        Assert.True(rows["dictate"]!["own"]!.GetValue<bool>());
        Assert.Equal(90_000, view["capabilities"]!["read"]!["personBudget"]!.GetValue<long>());
        Assert.Null(view["locked"]!["read"]);
    }

    [Fact]
    public async Task An_elevenlabs_key_is_checked_with_a_dictation_token_in_the_page_region()
    {
        var admin = await AdminAsync(Api());

        using var region = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read/voice", new { region = "eu" });
        using var saved = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{VoiceSeed}/key", new { key = VoiceKey });
        using var serve = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/providers/connections/{VoiceSeed}", new { rows = new { read = new { serves = "all" } } });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.NoContent, region.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, serve.StatusCode);
        var (url, key) = Assert.Single(_elevenLabs.Requests);
        Assert.Equal("https://api.eu.residency.elevenlabs.io/v1/single-use-token/realtime_scribe?max_session_duration_seconds=10", url);
        Assert.Equal(VoiceKey, key);
        Assert.Equal("0077", Connection(view, VoiceSeed)["keyLast4"]!.GetValue<string>());
        Assert.Equal("all", Connection(view, VoiceSeed)["rows"]!["read"]!["serves"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_refused_elevenlabs_key_is_400()
    {
        var admin = await AdminAsync(Api());

        using var refused = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/connections/{VoiceSeed}/rows/dictate/key", new { key = "sk_someone_elses_key" });
        var view = await ViewAsync(admin);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("ElevenLabs refused this key.", await ErrorAsync(refused));
        Assert.Null(Connection(view, VoiceSeed)["rows"]!["dictate"]!["keyLast4"]);
    }

    [Fact]
    public async Task Voice_settings_are_saved_without_a_sealing_key_and_the_region_applies_to_both()
    {
        var admin = await AdminAsync(Api(sealing: false));

        var before = await ViewAsync(admin);
        using var dictate = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/dictate/voice", new { region = "eu", zeroRetention = true, model = "scribe_v2_live" });
        using var read = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read/voice", new { region = "eu", zeroRetention = true, defaultVoice = "premade1" });
        using var again = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/dictate/voice", new { region = "us", zeroRetention = false, model = "scribe_v2_live" });
        var view = await ViewAsync(admin);

        Assert.Equal("default", before["capabilities"]!["read"]!["voice"]!["region"]!.GetValue<string>());
        // Unset, with the code's default beside it: a save that leaves the model alone keeps following the code.
        Assert.Null(before["capabilities"]!["read"]!["voice"]!["model"]);
        Assert.Equal("eleven_v4_turbo", before["capabilities"]!["read"]!["voice"]!["defaultModel"]!.GetValue<string>());
        Assert.Null(before["capabilities"]!["dictate"]!["voice"]!["model"]);
        Assert.Equal("scribe_v3_live", before["capabilities"]!["dictate"]!["voice"]!["defaultModel"]!.GetValue<string>());
        Assert.Null(before["capabilities"]!["llm"]!["voice"]);
        Assert.Equal(HttpStatusCode.NoContent, dictate.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, read.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        var readVoice = view["capabilities"]!["read"]!["voice"]!;
        var dictateVoice = view["capabilities"]!["dictate"]!["voice"]!;
        Assert.Equal("us", readVoice["region"]!.GetValue<string>());
        Assert.Equal("us", dictateVoice["region"]!.GetValue<string>());
        Assert.False(readVoice["zeroRetention"]!.GetValue<bool>());
        Assert.False(dictateVoice["zeroRetention"]!.GetValue<bool>());
        Assert.Null(readVoice["model"]);
        Assert.Equal("eleven_v4_turbo", readVoice["defaultModel"]!.GetValue<string>());
        Assert.Equal("premade1", readVoice["defaultVoice"]!.GetValue<string>());
        Assert.Equal("scribe_v2_live", dictateVoice["model"]!.GetValue<string>());
        Assert.Null(dictateVoice["defaultVoice"]);
    }

    /// <summary>The voice settings of both capabilities, as the view shows them.</summary>
    private static async Task<string> VoiceSettingsAsync(RestClient admin)
    {
        var view = await ViewAsync(admin);
        return view["capabilities"]!["read"]!["voice"]!.ToJsonString() + view["capabilities"]!["dictate"]!["voice"]!.ToJsonString();
    }

    /// <summary>Settings that are then refused, so that a refusal that stored anything would show.</summary>
    private static async Task<RestClient> AdminWithVoiceSettingsAsync(WebApplicationFactory<Program> api)
    {
        var admin = await AdminAsync(api);
        using var set = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read/voice", new { region = "eu", zeroRetention = true, model = "eleven_v3", defaultVoice = "premade1" });
        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        return admin;
    }

    [Fact]
    public async Task A_region_not_in_the_list_is_refused()
    {
        var admin = await AdminWithVoiceSettingsAsync(Api());
        var before = await VoiceSettingsAsync(admin);

        using var refused = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read/voice", new { region = "mars" });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("region is one of default, us, eu, in, sg.", await ErrorAsync(refused));
        Assert.Equal(before, await VoiceSettingsAsync(admin));
    }

    [Fact]
    public async Task A_model_that_is_no_id_is_refused()
    {
        var admin = await AdminWithVoiceSettingsAsync(Api());
        var before = await VoiceSettingsAsync(admin);

        using var refused = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read/voice", new { region = "us", model = "bad id/.." });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("model is a model's id.", await ErrorAsync(refused));
        Assert.Equal(before, await VoiceSettingsAsync(admin));
    }

    [Fact]
    public async Task Voice_settings_on_ai_actions_are_refused()
    {
        var admin = await AdminWithVoiceSettingsAsync(Api());
        var before = await VoiceSettingsAsync(admin);

        using var refused = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/llm/voice", new { region = "us" });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("Voice settings are for read or dictate.", await ErrorAsync(refused));
        Assert.Equal(before, await VoiceSettingsAsync(admin));
    }

    [Fact]
    public async Task A_default_voice_on_dictation_is_refused()
    {
        var admin = await AdminWithVoiceSettingsAsync(Api());
        var before = await VoiceSettingsAsync(admin);

        using var refused = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/dictate/voice", new { region = "us", defaultVoice = "premade1" });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("Only reading aloud has a default voice.", await ErrorAsync(refused));
        Assert.Equal(before, await VoiceSettingsAsync(admin));
    }

    [Fact]
    public async Task A_price_group_on_reading_is_refused()
    {
        var admin = await AdminAsync(Api());

        using var refused = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/read", new { maxGroup = "medium" });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("Only AI actions have a price group.", await ErrorAsync(refused));
    }

    [Fact]
    public async Task Dictation_pool_use_shows_in_minutes()
    {
        var api = Api();
        var admin = await AdminAsync(api);
        var usage = api.Services.GetRequiredService<ProviderUsage>();
        await usage.AddAsync("someone", Capabilities.Dictate, 180, TestContext.Current.CancellationToken);
        await usage.AddAsync("someone", Capabilities.Read, 1234, TestContext.Current.CancellationToken);

        var view = await ViewAsync(admin);

        Assert.Equal(3, view["capabilities"]!["dictate"]!["poolUsed"]!.GetValue<long>());
        Assert.Equal(1234, view["capabilities"]!["read"]!["poolUsed"]!.GetValue<long>());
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
    public async Task A_pick_of_a_capability_the_environment_locked_since_rides_along_untouched()
    {
        var database = app.NewDatabase().DatabaseNamespace.DatabaseName;
        var open = Api(database, SealingKeyText);
        var admin = await AdminAsync(open);
        var person = await RestClient.NewAsync(open);
        var other = await RestClient.NewAsync(open);
        using (var set = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "read" } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        }

        var locked = Api(database, SealingKeyText, ("Kumbu:Voice:Enabled", "true"));
        using var llm = await admin.On(locked).SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "read", "llm" } });
        var stored = await RestClient.JsonAsync(await admin.On(locked).GetAsync($"/api/admin/providers/users/{person.User.Id}"));
        using var dropped = await admin.On(locked).SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { picks = new[] { "llm" } });
        using var added = await admin.On(locked).SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{other.User.Id}", new { picks = new[] { "llm", "read" } });

        Assert.Equal(HttpStatusCode.NoContent, llm.StatusCode);
        Assert.Equal(["read", "llm"], stored["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Equal(HttpStatusCode.Conflict, dropped.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, added.StatusCode);
        Assert.Equal("Reading aloud is already handled via ElevenLabs on the instance installation level.", await ErrorAsync(added));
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
