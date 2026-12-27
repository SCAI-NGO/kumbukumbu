// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Search;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Tests.Vaults;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Vaults.VaultWorld;

namespace Kumbu.Server.Tests.Search;

/// <summary>
/// Which provider embeds a vault once the page sets semantic search up (the providers admin design §2.5, §4): the page's
/// connections, by the owner, and a vault moved from <c>.env</c> keeping its vectors. Each <see cref="Server"/> is one server
/// process over the test's own database, with a sealing key; the embedding providers are faked per client name.
/// </summary>
[Collection("mongo")]
public sealed partial class PageEmbeddingsIndexTests(MongoFixture fixture) : IDisposable
{
    // The key files of the .env providers, removed after each test.
    private readonly List<string> _keyFiles = [];

    public void Dispose()
    {
        foreach (var file in _keyFiles) File.Delete(file);
    }

    private const string TensorX = "c_seed_tensorx";
    private const string ServerKey = "sk-server-key-0001";
    private const string OwnKey = "sk-key-of-u1-0001";
    private const string Model = "tensorx:qwen/qwen3-embedding-8b@1024";
    private const string OllamaModel = "ollama:qwen3-embedding:8b@1024";

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray());

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DateTime T0 = new(2037, 11, 18, 12, 0, 0, DateTimeKind.Utc);

    private static readonly Dictionary<string, byte[]> UserKeys = new()
    {
        ["u1"] = [.. Enumerable.Range(1, 32).Select(i => (byte)i)],
        ["u2"] = [.. Enumerable.Range(2, 32).Select(i => (byte)i)],
    };

    private static StoredNote New(string path, string content) => new(P(path), content, 1, Writers.Dev, T0, [], Ref: WriterRef.Server);

    /// <summary>Every embedding provider: answers each request with unit vectors of 1024 values and <see cref="TokensPerText"/>
    /// tokens a text in its <c>usage</c>, and records the client's name (<see cref="EmbeddingDrivers.HttpClientName"/>), the
    /// key it sent and the tokens it reported.</summary>
    private sealed class Embeddings : IHttpClientFactory
    {
        public const long TokensPerText = 7;

        public ConcurrentQueue<(string Client, string? Key)> Requests { get; } = new();

        private long _tokens;

        /// <summary>What every request waits for, if set.</summary>
        public TaskCompletionSource? Gate { get; set; }

        public long Tokens => Interlocked.Read(ref _tokens);

        public HttpClient CreateClient(string name) => new(new Handler(this, name));

        private sealed class Handler(Embeddings owner, string name) : HttpMessageHandler
        {
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                var count = JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!["input"]!.AsArray().Count;
                if (owner.Gate is { } gate) await gate.Task.WaitAsync(ct);
                Interlocked.Add(ref owner._tokens, count * TokensPerText);
                owner.Requests.Enqueue((name, request.Headers.Authorization?.Parameter));
                var data = new JsonArray([.. Enumerable.Range(0, count).Select(i => (JsonNode)new JsonObject
                {
                    ["index"] = i,
                    ["embedding"] = new JsonArray([.. Enumerable.Range(0, 1024).Select(d => (JsonNode)(d == 0 ? 1.0 : 0.0))]),
                })]);
                var answer = new JsonObject { ["data"] = data, ["usage"] = new JsonObject { ["prompt_tokens"] = count * TokensPerText, ["total_tokens"] = count * TokensPerText } };
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(answer.ToJsonString(), Encoding.UTF8, "application/json") };
            }
        }
    }

    private sealed record Server(VaultCatalog Catalog, SearchIndex Index, EmbeddingsAccess Access, ProviderStore Store, ProviderUsage Usage)
    {
        /// <summary>This month's tokens of semantic search: <paramref name="user"/>'s, and everyone's.</summary>
        public async Task<(long Used, long PoolUsed)> UsedAsync(string user)
        {
            var view = await Usage.ViewAsync(new User(user, user, user, Roles.User, true, DateTime.UtcNow, null, null), Capabilities.Embeddings, Ct);
            return (view.Used, view.PoolUsed);
        }

        public EncryptedNoteStore Notes(string user) => new(Catalog, new UserCredential(user, UserKeys[user]), Index);

        public async Task<UnlockedVault> VaultAsync(string user, string name) =>
            (await Catalog.OpenForUserAsync(user, UserKeys[user], Ct)).Single(v => v.Name == name).Vault;

        public Task IdleAsync() => Index.IdleAsync(TimeSpan.FromSeconds(10), Ct);
    }

    private static KumbuOptions Unlocked() => new() { Providers = new ProvidersOptions { SealingKey = SealingKeyText } };

    /// <summary>One server process over <paramref name="world"/>'s database: locked by <c>.env</c> where
    /// <paramref name="options"/> sets an embeddings variable (then it records its names, as a locked start does).</summary>
    private static async Task<Server> StartAsync(VaultWorld world, Embeddings http, KumbuOptions? options = null, TimeProvider? usageTime = null, TimeProvider? time = null)
    {
        options ??= Unlocked();
        var o = Options.Create(options);
        var sealing = new SealingKey(o);
        var store = new ProviderStore(world.Db, sealing);
        var carry = new EmbeddingsCarryOver(world.Db, store, o, NullLogger<EmbeddingsCarryOver>.Instance);
        var access = new EmbeddingsAccess(store, sealing, world.Db, o, TimeProvider.System, NullLogger<EmbeddingsAccess>.Instance, carry);
        var catalog = new VaultCatalog(world.Db, o, time ?? TimeProvider.System, NullLogger<VaultCatalog>.Instance, access);
        var byok = new ByokDrivers(http, NullLoggerFactory.Instance, TimeProvider.System, (_, _) => Task.CompletedTask);
        var providers = access.Locked
            ? EmbeddingProviders.FromOptions(new FakeEmbedder(), options, http, NullLoggerFactory.Instance, byok)
            : EmbeddingProviders.FromPage(new FakeEmbedder(), access, new PageEmbeddingDrivers(http, NullLoggerFactory.Instance, TimeProvider.System, access), byok);
        if (access.Locked) await carry.RecordAsync(Ct);
        var usage = new ProviderUsage(world.Db, store, usageTime ?? time ?? TimeProvider.System);
        var index = new SearchIndex(catalog, providers, NullLogger<SearchIndex>.Instance, time: time, page: access, usage: usage);
        await index.StartAsync(Ct);
        return new Server(catalog, index, access, store, usage);
    }

    private static async Task ServeAsync(Server s, string connection, string serves = "all", string? key = ServerKey)
    {
        await s.Store.ReadAsync(Ct);
        if (key is not null) await s.Store.SetKeyAsync(connection, null, key, Ct);
        await s.Store.ChangeAsync(connection, c => c.Rows[Capabilities.Embeddings].Serves = serves, Ct);
        await s.Access.PageAsync(Ct);
    }

    private static async Task DefaultAsync(Server s, string connection)
    {
        await s.Store.SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = connection, Ct);
        await s.Access.PageAsync(Ct);
    }

    private static async Task<UnlockedVault> CreateAsync(Server s, string user, string name, string? provider = null)
    {
        var vault = await s.Catalog.CreateForUserAsync(name, user, UserKeys[user], Ct);
        if (provider is not null) await s.Catalog.SetEmbeddingProviderAsync(vault, provider, Ct);
        return vault;
    }

    /// <summary>A vault as one that never chose was before its owner was asked first (ADR 0228): embedded with the default
    /// <paramref name="provider"/>, and no choice stored. Opened so by the next server.</summary>
    private static async Task<UnlockedVault> CreateFollowingAsync(VaultWorld world, Server s, string user, string name, string provider, string note)
    {
        var vault = await CreateAsync(s, user, name, provider);
        await WriteAsync(s, user, note);
        await world.Db.GetCollection<VaultDocument>("vaults").UpdateOneAsync(
            v => v.Id == vault.Id, Builders<VaultDocument>.Update.Set(v => v.Meta, vault.SealMeta(new VaultMeta(name))), cancellationToken: Ct);
        return vault;
    }

    private static async Task WriteAsync(Server s, string user, string path, string content = "The hens laid eggs today.\n")
    {
        await s.Notes(user).TryCreateAsync(New(path, content), Ct);
        await s.IdleAsync();
    }

    private static KumbuOptions OllamaMode() => new()
    {
        Providers = new ProvidersOptions { SealingKey = SealingKeyText },
        Embeddings = new EmbeddingsOptions { Ollama = new OllamaOptions { Url = "http://ollama:11434" } },
    };

    /// <summary>A <c>.env</c> provider set up as TensorX's preset, under <paramref name="name"/>, as the default or not.</summary>
    private KumbuOptions TensorXInEnv(string name, bool isDefault)
    {
        var file = Path.Combine(Path.GetTempPath(), $"kumbu-test-{Guid.NewGuid():N}.key");
        File.WriteAllText(file, "sk-env-key-0001");
        _keyFiles.Add(file);
        return new KumbuOptions
        {
            Providers = new ProvidersOptions { SealingKey = SealingKeyText },
            Embeddings = new EmbeddingsOptions
            {
                Default = isDefault ? name : EmbeddingProviders.Internal,
                Providers =
                {
                    [name] = new EmbeddingProviderOptions
                    {
                        Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.tensorx.ai/v1", Model = "qwen/qwen3-embedding-8b",
                        Dimensions = 1024, ApiKeyFile = file,
                    },
                },
            },
        };
    }

    [Fact]
    public async Task Without_any_variable_and_an_untouched_page_vaults_run_on_internal()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await CreateAsync(s, "u1", "Anna");

        await WriteAsync(s, "u1", "/Anna/hens.md");

        var anna = await s.VaultAsync("u1", "Anna");
        Assert.False(s.Access.Locked);
        Assert.Equal(EmbeddingProviders.Internal, anna.EmbeddingProvider);
        Assert.Equal("arctic-m", anna.Embeddings[P("/Anna/hens.md")].Model);
        Assert.Equal([EmbeddingProviders.Internal], s.Index.Providers.All.Select(p => p.Name));
        Assert.Empty(http.Requests);
    }

    [Fact]
    public async Task A_vault_choosing_tensorx_is_embedded_with_the_connections_key_and_its_model_key()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        await CreateAsync(s, "u1", "Anna", "tensorx");

        await WriteAsync(s, "u1", "/Anna/hens.md");

        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal(Model, anna.Embeddings[P("/Anna/hens.md")].Model);
        Assert.NotEmpty(http.Requests);
        Assert.All(http.Requests, r => Assert.Equal((EmbeddingDrivers.HttpClientName(TensorX), (string?)ServerKey), r));
        var provider = s.Index.Providers.Resolve(anna)!;
        Assert.True(provider.Charged);
        Assert.StartsWith($"tensorx#{TensorX}#", provider.Name, StringComparison.Ordinal);
        Assert.DoesNotContain(ServerKey, provider.Name, StringComparison.Ordinal);
        Assert.Equal(SemanticState.Ready, (await s.Notes("u1").SearchAsync(P("/Anna"), "eggs", 5, Ct)).State);
    }

    [Fact]
    public async Task Two_tensorx_connections_route_by_the_default_then_the_order()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        var second = await s.Store.AddAsync("tensorx", "TensorX two", null, Ct);
        await ServeAsync(s, second.Id, key: "sk-second-key-0002");
        await CreateAsync(s, "u1", "Anna", "tensorx");

        // No default connection: the first in the admin's order.
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.StartsWith($"tensorx#{TensorX}#", s.Index.Providers.Resolve(anna)!.Name, StringComparison.Ordinal);
        await WriteAsync(s, "u1", "/Anna/hens.md");
        Assert.All(http.Requests, r => Assert.Equal(ServerKey, r.Key));

        // The default connection wins; the notes embedded before keep their vectors (same model).
        await DefaultAsync(s, second.Id);
        Assert.StartsWith($"tensorx#{second.Id}#", s.Index.Providers.Resolve(anna)!.Name, StringComparison.Ordinal);
        var before = http.Requests.Count;
        await s.IdleAsync();
        Assert.Equal(before, http.Requests.Count);

        await WriteAsync(s, "u1", "/Anna/ducks.md", "The ducks swam in the pond.\n");
        Assert.All(http.Requests.Skip(before), r => Assert.Equal((EmbeddingDrivers.HttpClientName(second.Id), (string?)"sk-second-key-0002"), r));
        Assert.Equal(Model, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/ducks.md")].Model);
    }

    [Fact]
    public async Task An_owner_not_picked_keeps_her_choice_unindexed_and_her_unchosen_vault_on_internal()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await world.Db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == "u2", Builders<UserDocument>.Update.Set(u => u.ProviderPicks, [Capabilities.Embeddings]), cancellationToken: Ct);
        await ServeAsync(s, TensorX, "pick");
        await DefaultAsync(s, TensorX);
        await CreateAsync(s, "u1", "Anna", "tensorx");
        await CreateAsync(s, "u1", "Annex");
        await CreateAsync(s, "u2", "Bert");

        await WriteAsync(s, "u1", "/Anna/hens.md");
        await WriteAsync(s, "u1", "/Annex/geese.md", "The geese crossed the road.\n");

        // u1 isn't picked: her choice stays, unindexed and not embedded with the server key; her unchosen vault is on the
        // internal model, not on the default connection.
        var anna = await s.VaultAsync("u1", "Anna");
        Assert.Equal("tensorx", anna.EmbeddingProvider);
        Assert.Null(s.Index.Providers.Resolve(anna));
        Assert.Empty(anna.Embeddings);
        var annex = await s.VaultAsync("u1", "Annex");
        Assert.Equal(EmbeddingProviders.Internal, annex.EmbeddingProvider);
        Assert.Equal("arctic-m", annex.Embeddings[P("/Annex/geese.md")].Model);
        Assert.Empty(http.Requests);
        Assert.Contains("Anna", (await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct)).WordsOnlyVaults);

        // u2 is picked: she is asked about the default connection, and her vault goes there after her yes.
        Assert.Null(annex.EmbeddingOffer);
        var bert = await s.VaultAsync("u2", "Bert");
        Assert.Equal((EmbeddingProviders.Internal, (string?)"tensorx"), (bert.EmbeddingProvider, bert.EmbeddingOffer));
        await s.Catalog.SetEmbeddingProviderAsync(bert, "tensorx", Ct);
        await WriteAsync(s, "u2", "/Bert/ducks.md", "The ducks swam in the pond.\n");
        Assert.Equal("tensorx", bert.EmbeddingProvider);
        Assert.Equal(Model, bert.Embeddings[P("/Bert/ducks.md")].Model);
        Assert.All(http.Requests, r => Assert.Equal(ServerKey, r.Key));
    }

    [Fact]
    public async Task A_vault_named_ollama_in_env_keeps_its_vectors_on_an_ollama_connection_of_the_same_model()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, OllamaMode());
        Assert.True(locked.Access.Locked);
        await CreateAsync(locked, "u1", "Anna", OllamaOptions.Name);
        await WriteAsync(locked, "u1", "/Anna/hens.md");
        Assert.Equal(OllamaModel, (await locked.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        var sent = http.Requests.Count;
        Assert.True(sent > 0);

        // KUMBU_OLLAMA_URL removed, restarted, and an Ollama connection of the same model set up on the page.
        var s = await StartAsync(world, http);
        await s.Store.ReadAsync(Ct);
        var ollama = await s.Store.AddAsync("ollama", "Ollama", "http://ollama:11434", Ct);
        await ServeAsync(s, ollama.Id, key: null);

        var anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        Assert.Equal(OllamaOptions.Name, anna.EmbeddingProvider);
        Assert.Equal(OllamaModel, s.Index.Providers.Resolve(anna)!.Driver.ModelKey);
        Assert.Equal(sent, http.Requests.Count);
        Assert.Equal(OllamaModel, anna.Embeddings[P("/Anna/hens.md")].Model);
        var result = await s.Notes("u1").SearchAsync(P("/Anna"), "eggs", 5, Ct);
        Assert.Equal(SemanticState.Ready, result.State);
        Assert.Empty(result.WordsOnlyVaults);
        Assert.All(http.Requests.Skip(sent), r => Assert.Equal(EmbeddingDrivers.HttpClientName(ollama.Id), r.Client));
    }

    [Fact]
    public async Task Before_the_matching_connection_exists_the_vault_is_found_by_words_and_nothing_is_re_embedded()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, OllamaMode());
        await CreateAsync(locked, "u1", "Anna", OllamaOptions.Name);
        // Never chose: on Ollama, the Ollama mode's default.
        await CreateAsync(locked, "u1", "Annex");
        await WriteAsync(locked, "u1", "/Anna/hens.md");
        await WriteAsync(locked, "u1", "/Annex/geese.md", "The geese crossed the road.\n");
        var sent = http.Requests.Count;
        var stored = await world.Db.GetCollection<BsonDocument>("embeddings").CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct);

        // KUMBU_OLLAMA_URL removed and restarted; no Ollama connection yet.
        var s = await StartAsync(world, http);
        foreach (var name in new[] { "Anna", "Annex" })
        {
            var vault = await s.VaultAsync("u1", name);
            Assert.Equal(OllamaOptions.Name, vault.EmbeddingProvider);
            Assert.Null(s.Index.Providers.Resolve(vault));
            Assert.Equal(OllamaModel, Assert.Single(vault.Embeddings).Value.Model);
        }

        await WriteAsync(s, "u1", "/Anna/ducks.md", "The ducks swam in the pond.\n");
        var words = await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct);
        // Words alone: none of the vaults in scope is searched by meaning.
        Assert.Equal(SemanticState.Off, words.State);
        Assert.Contains("isn't configured on this server any more", words.Reason, StringComparison.Ordinal);
        Assert.Equal(sent, http.Requests.Count);
        Assert.Equal(stored, await world.Db.GetCollection<BsonDocument>("embeddings").CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));

        // The connection comes: both are searched by meaning again, only the note written meanwhile is embedded.
        var ollama = await s.Store.AddAsync("ollama", "Ollama", "http://ollama:11434", Ct);
        await ServeAsync(s, ollama.Id, key: null);
        await s.IdleAsync();

        Assert.Equal(OllamaModel, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/ducks.md")].Model);
        Assert.Equal(OllamaModel, (await s.VaultAsync("u1", "Annex")).Embeddings[P("/Annex/geese.md")].Model);
        Assert.Equal(OllamaModel, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        var meaning = await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct);
        Assert.Equal(SemanticState.Ready, meaning.State);
        Assert.Empty(meaning.WordsOnlyVaults);
    }

    [Fact]
    public async Task A_never_chosen_vault_follows_the_carried_default_and_keeps_its_vectors()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, TensorXInEnv("tensorx", isDefault: true));
        await CreateFollowingAsync(world, locked, "u1", "Anna", "tensorx", "/Anna/hens.md");
        Assert.Equal(Model, (await locked.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        var sent = http.Requests.Count;

        // Without the .env provider; the page's TensorX connection serves everyone, and no default connection is set.
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);

        var anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        Assert.Equal("tensorx", anna.EmbeddingProvider);
        Assert.Equal(sent, http.Requests.Count);
        Assert.Equal(Model, anna.Embeddings[P("/Anna/hens.md")].Model);
        await WriteAsync(s, "u1", "/Anna/ducks.md", "The ducks swam in the pond.\n");
        Assert.All(http.Requests.Skip(sent), r => Assert.Equal(ServerKey, r.Key));
    }

    [Fact]
    public async Task A_vault_on_an_env_provider_of_another_name_keeps_its_vectors_under_that_name()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, TensorXInEnv("my-tx", isDefault: false));
        await CreateAsync(locked, "u1", "Anna", "my-tx");
        await WriteAsync(locked, "u1", "/Anna/hens.md");
        const string aliased = "my-tx:qwen/qwen3-embedding-8b@1024";
        Assert.Equal(aliased, (await locked.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        var sent = http.Requests.Count;

        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);

        // Read as TensorX, with the driver of its old name: its vectors stay current.
        var anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();
        Assert.Equal(("tensorx", (string?)"my-tx"), (anna.EmbeddingProvider, anna.EmbeddingAlias));
        Assert.Equal(aliased, s.Index.Providers.Resolve(anna)!.Driver.ModelKey);
        Assert.Equal(sent, http.Requests.Count);

        // A new note goes to the connection, under the same model key.
        await WriteAsync(s, "u1", "/Anna/ducks.md", "The ducks swam in the pond.\n");
        Assert.Equal(aliased, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/ducks.md")].Model);
        Assert.All(http.Requests.Skip(sent), r => Assert.Equal((EmbeddingDrivers.HttpClientName(TensorX), (string?)ServerKey), r));
        Assert.Equal(SemanticState.Ready, (await s.Notes("u1").SearchAsync(P("/Anna"), "eggs", 5, Ct)).State);
    }

    [Fact]
    public async Task A_never_chosen_vault_under_an_env_default_of_another_name_keeps_its_vectors()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, TensorXInEnv("my-tx", isDefault: true));
        await CreateFollowingAsync(world, locked, "u1", "Anna", "my-tx", "/Anna/hens.md");
        const string aliased = "my-tx:qwen/qwen3-embedding-8b@1024";
        Assert.Equal(aliased, (await locked.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        var sent = http.Requests.Count;

        // KUMBU_EMBEDDINGS_DEFAULT=my-tx removed; the page's TensorX connection serves everyone, no default connection.
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);

        var anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        Assert.Equal(("tensorx", (string?)"my-tx"), (anna.EmbeddingProvider, anna.EmbeddingAlias));
        Assert.Equal(aliased, s.Index.Providers.Resolve(anna)!.Driver.ModelKey);
        Assert.Equal(sent, http.Requests.Count);
        // Shown as its type wherever a default is compared with one.
        Assert.Equal("tensorx", await s.Catalog.DefaultEmbeddingProviderAsync("u1", Ct));
        await CreateAsync(s, "u2", "Bert");
        Assert.Equal("tensorx", (await s.VaultAsync("u2", "Bert")).EmbeddingOffer);
    }

    /// <summary>What the admin's save of the block writes once she names a default connection
    /// (<c>ProvidersAdminApi.SetCapabilityAsync</c>): the connection, and the carried default let go.</summary>
    private static async Task ChooseDefaultAsync(Server s, string connection)
    {
        await s.Store.SetCapabilityAsync(Capabilities.Embeddings, c => (c.DefaultConnection, c.LegacyDefault) = (connection, null), Ct);
        await s.Access.PageAsync(Ct);
    }

    [Fact]
    public async Task Choosing_a_tensorx_default_connection_keeps_the_name_of_an_env_default_of_another_name()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, TensorXInEnv("my-tx", isDefault: true));
        var vault = await CreateFollowingAsync(world, locked, "u1", "Gartenarbeit", "my-tx", "/Gartenarbeit/hens.md");
        // She OKs the provider it has when she joins: my-tx, the default .env had.
        await Share.GrantAsync(locked.Catalog, world.Memberships(locked.Catalog), ("u1", UserKeys["u1"]), vault.Id, ("u2", UserKeys["u2"]), "Garten", MemberRole.Write);
        const string aliased = "my-tx:qwen/qwen3-embedding-8b@1024";
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);

        // README step 4: the admin chooses the default connection, a TensorX one.
        await ChooseDefaultAsync(s, TensorX);
        var later = await StartAsync(world, http);
        var anna = await later.VaultAsync("u1", "Gartenarbeit");
        await later.IdleAsync();
        var sent = http.Requests.Count;

        Assert.Null((await later.Access.PageAsync(Ct)).LegacyDefault);
        Assert.Equal(("tensorx", (string?)"my-tx"), (anna.EmbeddingProvider, anna.EmbeddingAlias));
        Assert.Equal(aliased, later.Index.Providers.Resolve(anna)!.Driver.ModelKey);
        Assert.Equal(aliased, anna.Embeddings[P("/Gartenarbeit/hens.md")].Model);
        // Nothing embedded anew: only the notes written before the move were, on the .env provider.
        Assert.All(http.Requests, r => Assert.Equal(EmbeddingDrivers.HttpClientName("my-tx"), r.Client));
        var access = (await later.Catalog.OpenForUserAsync("u2", UserKeys["u2"], Ct)).Single(v => v.Name == "Garten");
        Assert.Equal("my-tx", access.Membership!.ProviderSeen);
        var result = await later.Notes("u2").SearchAsync(P("/Garten"), "eggs", 5, Ct);
        Assert.Equal(SemanticState.Ready, result.State);
        Assert.Empty(result.WordsOnlyVaults);
        Assert.Equal(P("/Garten/hens.md"), result.Hits[0].Path);
        // The query went to the connection, with the server key.
        Assert.All(http.Requests.Skip(sent), r => Assert.Equal((EmbeddingDrivers.HttpClientName(TensorX), (string?)ServerKey), r));
    }

    [Fact]
    public async Task A_member_keeps_her_ok_of_a_vault_whose_env_provider_had_another_name()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var locked = await StartAsync(world, http, TensorXInEnv("my-tx", isDefault: false));
        var vault = await CreateAsync(locked, "u1", "Gartenarbeit", "my-tx");
        await WriteAsync(locked, "u1", "/Gartenarbeit/hens.md");
        // She OKs the provider it has when she joins: my-tx.
        await Share.GrantAsync(locked.Catalog, world.Memberships(locked.Catalog), ("u1", UserKeys["u1"]), vault.Id, ("u2", UserKeys["u2"]), "Garten", MemberRole.Write);
        var sent = http.Requests.Count;

        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);

        var access = (await s.Catalog.OpenForUserAsync("u2", UserKeys["u2"], Ct)).Single(v => v.Name == "Garten");
        Assert.Equal("my-tx", access.Membership!.ProviderSeen);
        Assert.Equal(("tensorx", (string?)"my-tx"), (access.Vault.EmbeddingProvider, access.Vault.EmbeddingAlias));

        // Searched by meaning without a new OK, on the connection that serves the vault's owner, with the server key.
        var result = await s.Notes("u2").SearchAsync(P("/Garten"), "eggs", 5, Ct);
        Assert.Equal(SemanticState.Ready, result.State);
        Assert.Equal(P("/Garten/hens.md"), result.Hits[0].Path);
        var provider = s.Index.Providers.Resolve(access.Vault)!;
        Assert.Equal("u1", access.Vault.Owner);
        Assert.True(provider.Charged);
        Assert.StartsWith($"my-tx#{TensorX}#", provider.Name, StringComparison.Ordinal);
        Assert.All(http.Requests.Skip(sent), r => Assert.Equal((EmbeddingDrivers.HttpClientName(TensorX), (string?)ServerKey), r));
    }

    [Fact]
    public async Task A_byok_vault_runs_on_the_owners_key_once_tensorx_allows_own_keys()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        await world.Db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == "u1", Builders<UserDocument>.Update.Set(u => u.EmbeddingsKeyId, "key-id-u1"), cancellationToken: Ct);
        var s = await StartAsync(world, http);
        await s.Store.ReadAsync(Ct);
        var anna = await CreateAsync(s, "u1", "Anna");

        // No TensorX row takes own keys: as with BYOK off, on the internal model, the copy kept.
        await s.Catalog.SetEmbeddingProviderAsync(anna, Byok.Provider, OwnKey, "key-id-u1", Ct);
        Assert.Equal((EmbeddingProviders.Internal, (string?)null), (anna.EmbeddingProvider, anna.EmbeddingKey));

        await s.Store.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Own = true, Ct);
        var later = await StartAsync(world, http);
        anna = await later.VaultAsync("u1", "Anna");
        Assert.Equal((Byok.Provider, (string?)OwnKey), (anna.EmbeddingProvider, anna.EmbeddingKey));

        await WriteAsync(later, "u1", "/Anna/hens.md");
        Assert.Equal("tensorx-byok:qwen/qwen3-embedding-8b@1024", (await later.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        Assert.NotEmpty(http.Requests);
        Assert.All(http.Requests, r => Assert.Equal((EmbeddingDrivers.HttpClientName(Byok.Provider), (string?)OwnKey), r));
        Assert.False(later.Index.Providers.Resolve(anna)!.Charged);
    }

    [Fact]
    public async Task A_connection_that_starts_serving_indexes_open_vaults_without_an_unlock()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await s.Store.ReadAsync(Ct);
        await CreateAsync(s, "u1", "Anna", "tensorx");
        await WriteAsync(s, "u1", "/Anna/hens.md");
        Assert.Empty((await s.VaultAsync("u1", "Anna")).Embeddings);

        await ServeAsync(s, TensorX);
        await s.IdleAsync();

        Assert.Equal(Model, s.Catalog.OpenVaults.Single(v => v.Name == "Anna").Embeddings[P("/Anna/hens.md")].Model);
        Assert.All(http.Requests, r => Assert.Equal(ServerKey, r.Key));
    }

    [Fact]
    public async Task The_first_unlock_after_start_reads_the_page_before_choosing_the_default()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var first = await StartAsync(world, http);
        await ServeAsync(first, TensorX);
        await DefaultAsync(first, TensorX);
        await CreateAsync(first, "u1", "Anna");

        // A server just started: its access hasn't read the page (its loop is off here, as a database away would leave it).
        var s = await StartAsync(world, http);
        Assert.Same(EmbeddingsPage.Empty, s.Access.Current);

        var anna = await s.VaultAsync("u1", "Anna");

        Assert.Equal((EmbeddingProviders.Internal, (string?)"tensorx"), (anna.EmbeddingProvider, anna.EmbeddingOffer));
        Assert.NotNull(s.Index.Providers.Resolve(anna));
    }

    [Fact]
    public async Task A_vault_that_never_chose_goes_to_an_external_default_only_after_its_owners_yes()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        await DefaultAsync(s, TensorX);
        var anna = await CreateAsync(s, "u1", "Anna");

        await WriteAsync(s, "u1", "/Anna/hens.md");
        await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct);

        // Searched by meaning all the same, with the server's own model.
        Assert.Empty(http.Requests);
        Assert.Equal("arctic-m", anna.Embeddings[P("/Anna/hens.md")].Model);
        Assert.Equal("tensorx", anna.EmbeddingOffer);

        // A change of another setting is no answer.
        await s.Catalog.SetNotForAiAsync(anna, true, Ct);
        Assert.Equal((EmbeddingProviders.Internal, (string?)"tensorx"), (anna.EmbeddingProvider, anna.EmbeddingOffer));

        await s.Catalog.SetEmbeddingProviderAsync(anna, "tensorx", Ct);
        s.Index.CatchUp(anna);
        await s.IdleAsync();
        Assert.Equal(("tensorx", (string?)null), (anna.EmbeddingProvider, anna.EmbeddingOffer));
        Assert.Equal(Model, anna.Embeddings[P("/Anna/hens.md")].Model);
    }

    [Fact]
    public async Task A_vault_embedded_there_already_stays_and_its_owner_is_told()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var first = await StartAsync(world, http);
        await ServeAsync(first, TensorX);
        await DefaultAsync(first, TensorX);
        await CreateFollowingAsync(world, first, "u1", "Anna", "tensorx", "/Anna/hens.md");
        var sent = http.Requests.Count;

        var s = await StartAsync(world, http);
        var anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        Assert.Equal(("tensorx", (string?)"tensorx"), (anna.EmbeddingProvider, anna.EmbeddingOffer));
        Assert.Equal(sent, http.Requests.Count);

        // Another company as the default is another question: nothing of it goes there unasked.
        const string mistral = "c_seed_mistral";
        await ServeAsync(s, mistral);
        await DefaultAsync(s, mistral);
        var later = await StartAsync(world, http);
        anna = await later.VaultAsync("u1", "Anna");
        await later.IdleAsync();

        Assert.Equal((EmbeddingProviders.Internal, (string?)"mistral"), (anna.EmbeddingProvider, anna.EmbeddingOffer));
        Assert.Equal(sent, http.Requests.Count);
    }

    [Fact]
    public async Task The_admins_own_ollama_as_the_default_asks_nothing()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        var ollama = await s.Store.AddAsync("ollama", "Ollama", "http://ollama:11434", Ct);
        await ServeAsync(s, ollama.Id, key: null);
        await DefaultAsync(s, ollama.Id);
        var locked = await StartAsync(new VaultWorld(fixture.NewDatabase()), http, OllamaMode());

        var onPage = await CreateAsync(s, "u1", "Anna");
        var inEnv = await CreateAsync(locked, "u1", "Anna");

        Assert.Equal(("ollama", (string?)null), (onPage.EmbeddingProvider, onPage.EmbeddingOffer));
        Assert.Equal(("ollama", (string?)null), (inEnv.EmbeddingProvider, inEnv.EmbeddingOffer));
    }

    [Fact]
    public async Task An_unlock_that_cant_read_the_page_searches_by_words_and_the_next_unlock_reads_it()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var first = await StartAsync(world, http);
        await ServeAsync(first, TensorX);
        await DefaultAsync(first, TensorX);
        await CreateFollowingAsync(world, first, "u1", "Anna", "tensorx", "/Anna/hens.md");
        Assert.Equal(Model, (await first.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        var sent = http.Requests.Count;

        // A connection document that doesn't read: every read of the page fails, the vault's documents read as ever.
        var providers = world.Db.GetCollection<BsonDocument>(ProviderStore.CollectionName);
        await providers.InsertOneAsync(new BsonDocument { { "_id", "c_unreadable" }, { "kind", "connection" }, { "order", 99 }, { "label", new BsonDocument("not", "a string") } }, cancellationToken: Ct);
        var s = await StartAsync(world, http);

        var anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        // Unlocked, not embedded on the internal model, nothing embedded anew, its vectors kept.
        Assert.True(anna.EmbeddingsUnread);
        Assert.Null(s.Index.Providers.Resolve(anna));
        Assert.Equal(Model, anna.Embeddings[P("/Anna/hens.md")].Model);
        var words = await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct);
        Assert.Equal(SemanticState.Off, words.State);
        Assert.Contains("couldn't read its search-by-meaning settings", words.Reason, StringComparison.Ordinal);
        Assert.Equal(sent, http.Requests.Count);
        // Shown under the default of the page last read: the start's own read failed, so none yet.
        Assert.Equal(EmbeddingProviders.Internal, anna.EmbeddingProvider);

        // Opened again before any read worked since: not tried again.
        Assert.Same(anna, await s.VaultAsync("u1", "Anna"));
        Assert.True(anna.EmbeddingsUnread);
        // A read worked since (kept a minute ago, so the next asks again), and the database still refuses: the open
        // tries, fails, and still answers with the vault, searched by words.
        s.Access.Keep(s.Store.Version, DateTimeOffset.UtcNow.AddMinutes(-1), EmbeddingsPage.Empty);
        Assert.Same(anna, await s.VaultAsync("u1", "Anna"));
        Assert.True(anna.EmbeddingsUnread);

        // The page reads again (as the background loop does): the vault is resolved, at the latest on its next unlock.
        await providers.DeleteOneAsync(new BsonDocument("_id", "c_unreadable"), Ct);
        await s.Access.PageAsync(Ct);
        anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        Assert.False(anna.EmbeddingsUnread);
        Assert.Equal("tensorx", anna.EmbeddingProvider);
        Assert.Equal(sent, http.Requests.Count);
        var meaning = await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct);
        Assert.Equal(SemanticState.Ready, meaning.State);
        Assert.Empty(meaning.WordsOnlyVaults);
    }

    [Fact]
    public async Task A_vault_created_while_the_page_cant_be_read_searches_by_words_until_it_reads()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var first = await StartAsync(world, http);
        await ServeAsync(first, TensorX);
        await DefaultAsync(first, TensorX);
        var providers = world.Db.GetCollection<BsonDocument>(ProviderStore.CollectionName);
        await providers.InsertOneAsync(new BsonDocument { { "_id", "c_unreadable" }, { "kind", "connection" }, { "order", 99 }, { "label", new BsonDocument("not", "a string") } }, cancellationToken: Ct);
        var s = await StartAsync(world, http);

        // Neither create fails (the seeder's at the start, a person's), and neither vault goes to the internal model.
        var seeded = await s.Catalog.CreateAsync("Seeded", "a-secret-of-the-seeder", null, Ct);
        var anna = await CreateAsync(s, "u1", "Anna");
        await WriteAsync(s, "u1", "/Anna/hens.md");

        Assert.True(seeded.EmbeddingsUnread);
        Assert.Null(s.Index.Providers.Resolve(seeded));
        Assert.True(anna.EmbeddingsUnread);
        Assert.Null(s.Index.Providers.Resolve(anna));
        Assert.Empty(anna.Embeddings);
        Assert.Equal(SemanticState.Off, (await s.Notes("u1").SearchAsync(P("/"), "eggs", 5, Ct)).State);
        // The default a person is shown, as an unread vault shows it: the page last read's, none yet.
        Assert.Equal(EmbeddingProviders.Internal, await s.Catalog.DefaultEmbeddingProviderAsync("u1", Ct));

        // The page reads again: its owner is asked about the default, and the server's own model embeds it until she answers.
        await providers.DeleteOneAsync(new BsonDocument("_id", "c_unreadable"), Ct);
        await s.Access.PageAsync(Ct);
        anna = await s.VaultAsync("u1", "Anna");
        await s.IdleAsync();

        Assert.False(anna.EmbeddingsUnread);
        Assert.Equal((EmbeddingProviders.Internal, (string?)"tensorx"), (anna.EmbeddingProvider, anna.EmbeddingOffer));
        Assert.Equal("arctic-m", anna.Embeddings[P("/Anna/hens.md")].Model);
        Assert.Empty(http.Requests);
    }

    [Fact]
    public async Task Indexing_on_a_server_key_charges_the_vaults_owner_what_the_provider_reported()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        await CreateAsync(s, "u1", "Anna", "tensorx");

        await WriteAsync(s, "u1", "/Anna/hens.md");

        Assert.Equal(Model, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        Assert.True(http.Tokens > 0);
        Assert.Equal((http.Tokens, http.Tokens), await s.UsedAsync("u1"));
        Assert.Equal(0, (await s.UsedAsync("u2")).Used);
    }

    [Fact]
    public async Task An_own_tensorx_key_is_never_charged()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        await world.Db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == "u1", Builders<UserDocument>.Update.Set(u => u.EmbeddingsKeyId, "key-id-u1"), cancellationToken: Ct);
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        await s.Store.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Own = true, Ct);
        await s.Access.PageAsync(Ct);
        var anna = await CreateAsync(s, "u1", "Anna");
        await s.Catalog.SetEmbeddingProviderAsync(anna, Byok.Provider, OwnKey, "key-id-u1", Ct);
        Assert.Equal(Byok.Provider, anna.EmbeddingProvider);
        Assert.False(s.Index.Providers.Resolve(anna)!.Charged);

        await WriteAsync(s, "u1", "/Anna/hens.md");
        var result = await s.Notes("u1").SearchAsync(P("/Anna"), "eggs", 5, Ct);

        Assert.Equal(SemanticState.Ready, result.State);
        Assert.NotEmpty(http.Requests);
        Assert.All(http.Requests, r => Assert.Equal((EmbeddingDrivers.HttpClientName(Byok.Provider), (string?)OwnKey), r));
        Assert.Equal((0L, 0L), await s.UsedAsync("u1"));
        Assert.Empty(await world.Db.GetCollection<ProviderUsageDocument>("providerUsage").Find(FilterDefinition<ProviderUsageDocument>.Empty).ToListAsync(Ct));
    }

    [Fact]
    public async Task A_members_search_of_a_shared_vault_is_charged_to_the_owner()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        var vault = await CreateAsync(s, "u1", "Gartenarbeit", "tensorx");
        await WriteAsync(s, "u1", "/Gartenarbeit/hens.md");
        await Share.GrantAsync(s.Catalog, world.Memberships(s.Catalog), ("u1", UserKeys["u1"]), vault.Id, ("u2", UserKeys["u2"]), "Garten", MemberRole.Write);
        var (owner, pool) = await s.UsedAsync("u1");
        var reported = http.Tokens;

        var result = await s.Notes("u2").SearchAsync(P("/Garten"), "eggs", 5, Ct);

        Assert.Equal(SemanticState.Ready, result.State);
        Assert.Equal(P("/Garten/hens.md"), result.Hits[0].Path);
        var query = http.Tokens - reported;
        Assert.True(query > 0);
        Assert.Equal((owner + query, pool + query), await s.UsedAsync("u1"));
        Assert.Equal(0, (await s.UsedAsync("u2")).Used);
    }

    [Fact]
    public async Task Past_both_thresholds_the_next_note_is_still_embedded_and_charged()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await ServeAsync(s, TensorX);
        await s.Store.SetCapabilityAsync(Capabilities.Embeddings, c => (c.PersonBudget, c.PoolBudget) = (1, 1), Ct);
        await s.Access.PageAsync(Ct);
        await CreateAsync(s, "u1", "Anna", "tensorx");
        await WriteAsync(s, "u1", "/Anna/hens.md");
        var before = await s.UsedAsync("u1");
        Assert.True(before.Used >= 1);

        await WriteAsync(s, "u1", "/Anna/ducks.md", "The ducks swam on the pond.\n");

        Assert.Equal(Model, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/ducks.md")].Model);
        var after = await s.UsedAsync("u1");
        Assert.True(after.Used > before.Used);
        Assert.Equal((http.Tokens, http.Tokens), after);
        Assert.Equal(
            [new BudgetWarning(null, after.PoolUsed, 1), new BudgetWarning("u1", after.Used, 1)],
            await s.Usage.WarningsAsync(Capabilities.Embeddings, await s.Store.ReadAsync(Ct), Ct));
    }

    [Fact]
    public async Task An_ollama_connection_is_never_charged()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http);
        await s.Store.ReadAsync(Ct);
        var ollama = await s.Store.AddAsync("ollama", "Ollama", "http://ollama:11434", Ct);
        await ServeAsync(s, ollama.Id, key: null);
        var anna = await CreateAsync(s, "u1", "Anna", OllamaOptions.Name);
        Assert.False(s.Index.Providers.Resolve(anna)!.Charged);

        await WriteAsync(s, "u1", "/Anna/hens.md");
        var result = await s.Notes("u1").SearchAsync(P("/Anna"), "eggs", 5, Ct);

        Assert.Equal(SemanticState.Ready, result.State);
        Assert.Equal(OllamaModel, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        Assert.True(http.Tokens > 0);
        Assert.Equal((0L, 0L), await s.UsedAsync("u1"));
        Assert.Empty(await world.Db.GetCollection<ProviderUsageDocument>("providerUsage").Find(FilterDefinition<ProviderUsageDocument>.Empty).ToListAsync(Ct));
    }

    /// <summary>A clock that fails every read: counting with it fails.</summary>
    private sealed class BrokenClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => throw new InvalidOperationException("The clock is broken.");
    }

    [Fact]
    public async Task A_failing_count_never_stops_indexing()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var http = new Embeddings();
        var s = await StartAsync(world, http, usageTime: new BrokenClock());
        await ServeAsync(s, TensorX);
        await CreateAsync(s, "u1", "Anna", "tensorx");

        await WriteAsync(s, "u1", "/Anna/hens.md");
        var result = await s.Notes("u1").SearchAsync(P("/Anna"), "eggs", 5, Ct);

        Assert.Equal(Model, (await s.VaultAsync("u1", "Anna")).Embeddings[P("/Anna/hens.md")].Model);
        Assert.Equal(SemanticState.Ready, result.State);
        Assert.Equal(P("/Anna/hens.md"), result.Hits[0].Path);
        Assert.Empty(await world.Db.GetCollection<ProviderUsageDocument>("providerUsage").Find(FilterDefinition<ProviderUsageDocument>.Empty).ToListAsync(Ct));
    }
}
