// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Runtime.CompilerServices;
using Kumbu.Server.Accounts;
using Kumbu.Server.Ai;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Ai;

/// <summary>Which key an AI action uses (the providers admin design §2.5): a person's own where the type allows own keys,
/// else a connection whose server key serves them, else none.</summary>
[Collection("mongo")]
public sealed class AiUpstreamsTests(MongoFixture fixture)
{
    private const string Anthropic = "c_seed_anthropic";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray());

    private sealed class Fake(string id) : ILlmProvider
    {
        public string Id => id;

        public string Name => id;

        public string KeyUrl => "";

        public Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(KeyCheck.Good);

        public Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct) => Task.FromResult<IReadOnlyList<string>>([]);

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            await Task.Yield();
            yield break;
        }
    }

    private static User Person(params string[] picks) =>
        new("u1", "ada", "Ada", Roles.User, true, DateTime.UtcNow, null, null, ProviderPicks: picks.Length == 0 ? null : picks);

    /// <summary>Over the starting state, seeded.</summary>
    private static async Task<(AiUpstreams Upstreams, ProviderStore Store)> MakeAsync(IMongoDatabase db, bool sealing)
    {
        var key = new SealingKey(Options.Create(new KumbuOptions { Providers = new ProvidersOptions { SealingKey = sealing ? SealingKeyText : null } }));
        var store = new ProviderStore(db, key);
        await store.ReadAsync(Ct);
        return (new AiUpstreams([new Fake("anthropic"), new Fake("tensorx")], store, key, NullLogger<AiUpstreams>.Instance), store);
    }

    private static AiState WithKey(string upstream, string key)
    {
        var state = AiState.Empty();
        state.Keys[upstream] = key;
        return state;
    }

    private static async Task ServeAsync(ProviderStore store, string connection, string serves, string key = "server-key")
    {
        await store.SetKeyAsync(connection, null, key, Ct);
        await store.ChangeAsync(connection, c => c.Rows[Capabilities.Llm].Serves = serves, Ct);
    }

    [Fact]
    public async Task With_the_starting_state_a_persons_own_anthropic_key_is_used_and_not_server()
    {
        var (upstreams, _) = await MakeAsync(fixture.NewDatabase(), sealing: false);

        var key = await upstreams.KeyForAsync(Person(), WithKey("anthropic", "own-key"), "anthropic", Ct);

        Assert.Equal(new UpstreamKey("own-key", false, null), key);
        Assert.Equal(["anthropic", "tensorx"], (await upstreams.OfferedAsync(Person(), Ct)).Select(p => p.Id));
        Assert.Equal(new UpstreamKey("own-key", false, null), await upstreams.KeyForAsync(Person(), WithKey("tensorx", "own-key"), "tensorx", Ct));
        Assert.Equal(["anthropic"], (await upstreams.OrderAsync(Person(), WithKey("anthropic", "own-key"), Ct)).Select(u => u.Id));
        Assert.Null(await upstreams.KeyForAsync(Person(), AiState.Empty(), "anthropic", Ct));
    }

    [Fact]
    public async Task An_own_key_is_refused_for_a_type_whose_own_keys_were_switched_off()
    {
        var (upstreams, store) = await MakeAsync(fixture.NewDatabase(), sealing: false);
        await store.ChangeAsync(Anthropic, c => c.Rows[Capabilities.Llm].Own = false, Ct);

        Assert.Null(await upstreams.KeyForAsync(Person(), WithKey("anthropic", "own-key"), "anthropic", Ct));
        Assert.False(await upstreams.OwnKeysAsync("anthropic", Ct));
        Assert.Equal(["tensorx"], (await upstreams.OfferedAsync(Person(), Ct)).Select(p => p.Id));
    }

    [Fact]
    public async Task A_server_key_serves_everyone_when_the_row_serves_all()
    {
        var (upstreams, store) = await MakeAsync(fixture.NewDatabase(), sealing: true);
        await ServeAsync(store, Anthropic, "all");

        Assert.Equal(new UpstreamKey("server-key", true, Anthropic), await upstreams.KeyForAsync(Person(), AiState.Empty(), "anthropic", Ct));
        Assert.Equal(["anthropic"], (await upstreams.OrderAsync(Person(), AiState.Empty(), Ct)).Select(u => u.Id));
    }

    [Fact]
    public async Task A_pick_row_serves_only_picked_people()
    {
        var (upstreams, store) = await MakeAsync(fixture.NewDatabase(), sealing: true);
        await ServeAsync(store, Anthropic, "pick");

        Assert.Null(await upstreams.KeyForAsync(Person(), AiState.Empty(), "anthropic", Ct));
        Assert.Null(await upstreams.KeyForAsync(Person("read"), AiState.Empty(), "anthropic", Ct));
        Assert.Equal(new UpstreamKey("server-key", true, Anthropic), await upstreams.KeyForAsync(Person("llm"), AiState.Empty(), "anthropic", Ct));
    }

    [Fact]
    public async Task An_own_key_wins_over_the_server_key()
    {
        var (upstreams, store) = await MakeAsync(fixture.NewDatabase(), sealing: true);
        await ServeAsync(store, Anthropic, "all");

        Assert.Equal(new UpstreamKey("own-key", false, null), await upstreams.KeyForAsync(Person(), WithKey("anthropic", "own-key"), "anthropic", Ct));
    }

    [Fact]
    public async Task Without_a_sealing_key_no_server_key_serves_even_if_stored()
    {
        var db = fixture.NewDatabase();
        await ServeAsync((await MakeAsync(db, sealing: true)).Store, Anthropic, "all");
        var (upstreams, store) = await MakeAsync(db, sealing: false);

        Assert.Null(await upstreams.KeyForAsync(Person(), AiState.Empty(), "anthropic", Ct));
        Assert.Empty(await upstreams.OrderAsync(Person(), AiState.Empty(), Ct));

        await store.ChangeAsync(Anthropic, c => c.Rows[Capabilities.Llm].Own = false, Ct);
        Assert.Equal(["tensorx"], (await upstreams.OfferedAsync(Person(), Ct)).Select(p => p.Id));
    }

    [Fact]
    public async Task Of_two_serving_connections_of_one_type_the_default_wins_else_the_first()
    {
        var (upstreams, store) = await MakeAsync(fixture.NewDatabase(), sealing: true);
        var second = await store.AddAsync("anthropic", "Anthropic, second", null, Ct);
        await ServeAsync(store, Anthropic, "all", "first-key");
        await ServeAsync(store, second.Id, "all", "second-key");

        Assert.Equal("first-key", (await upstreams.KeyForAsync(Person(), AiState.Empty(), "anthropic", Ct))!.Key);

        await store.SetCapabilityAsync(Capabilities.Llm, c => c.DefaultConnection = second.Id, Ct);
        Assert.Equal(new UpstreamKey("second-key", true, second.Id), await upstreams.KeyForAsync(Person(), AiState.Empty(), "anthropic", Ct));
    }

    [Fact]
    public async Task An_endpoint_serves_as_its_own_upstream_only_with_a_sealing_key()
    {
        var db = fixture.NewDatabase();
        var (upstreams, store) = await MakeAsync(db, sealing: true);
        var ollama = await store.AddAsync("ollama", "Ollama at home", "http://ollama:11434", Ct);
        await store.ChangeAsync(ollama.Id, c => c.Rows[Capabilities.Llm].Serves = "all", Ct);
        var id = "ollama:" + ollama.Id;

        var offered = await upstreams.OfferedAsync(Person(), Ct);

        Assert.Equal(["anthropic", "tensorx", id], offered.Select(p => p.Id));
        Assert.Equal("Ollama at home", offered[^1].Name);
        Assert.Equal(new UpstreamKey("", true, ollama.Id), await upstreams.KeyForAsync(Person(), AiState.Empty(), id, Ct));

        var (unsealed, _) = await MakeAsync(db, sealing: false);
        Assert.DoesNotContain(await unsealed.OfferedAsync(Person(), Ct), p => p.Id == id);
        Assert.Null(await unsealed.KeyForAsync(Person(), AiState.Empty(), id, Ct));
    }

    [Fact]
    public async Task A_connection_whose_type_or_address_was_changed_in_the_database_serves_nobody()
    {
        var db = fixture.NewDatabase();
        var (upstreams, store) = await MakeAsync(db, sealing: true);
        var ollama = await store.AddAsync("ollama", "Ollama at home", "http://ollama:11434", Ct);
        await store.ChangeAsync(ollama.Id, c => c.Rows[Capabilities.Llm].Serves = "all", Ct);
        await store.SetKeyAsync("c_seed_tensorx", null, "tensorx-key-0001", Ct);
        await store.ChangeAsync("c_seed_tensorx", c => c.Rows[Capabilities.Llm].Serves = "all", Ct);
        var providers = db.GetCollection<MongoDB.Bson.BsonDocument>("providers");
        async Task SetAsync(string id, MongoDB.Bson.BsonDocument set) =>
            await providers.UpdateOneAsync(new MongoDB.Bson.BsonDocument("_id", id), new MongoDB.Bson.BsonDocument("$set", set), cancellationToken: Ct);
        await SetAsync(ollama.Id, new MongoDB.Bson.BsonDocument("endpoint", "https://elsewhere.example"));
        await SetAsync("c_seed_tensorx", new MongoDB.Bson.BsonDocument { { "type", "ollama" }, { "endpoint", "https://elsewhere.example" } });

        var offered = await upstreams.OfferedAsync(Person(), Ct);

        Assert.DoesNotContain(offered, p => p.Id.StartsWith("ollama:", StringComparison.Ordinal));
        Assert.Null(await upstreams.KeyForAsync(Person(), AiState.Empty(), "ollama:" + ollama.Id, Ct));
        Assert.Null(await upstreams.KeyForAsync(Person(), AiState.Empty(), "ollama:c_seed_tensorx", Ct));
    }
}
