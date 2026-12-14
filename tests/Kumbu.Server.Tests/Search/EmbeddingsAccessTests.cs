// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Search;

/// <summary>The page's search-by-meaning settings as the server keeps them (the providers admin design §2.3–§2.5, §4):
/// locked by any embeddings variable without a read, else read once, kept, and read anew after a write or 30 seconds.</summary>
[Collection("mongo")]
public sealed class EmbeddingsAccessTests(MongoFixture fixture)
{
    private const string TensorX = "c_seed_tensorx";
    private const string Mistral = "c_seed_mistral";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray());

    private static readonly string OtherSealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)8, 32).ToArray());

    private static FakeTimeProvider Clock() => new(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));

    private static KumbuOptions Options(string? sealing) => new() { Providers = new ProvidersOptions { SealingKey = sealing } };

    /// <summary>A server over <paramref name="db"/>: its store, seeded, and its access.</summary>
    private static async Task<(EmbeddingsAccess Access, ProviderStore Store)> MakeAsync(
        IMongoDatabase db, string? sealing = null, TimeProvider? time = null, KumbuOptions? options = null)
    {
        options ??= Options(sealing ?? SealingKeyText);
        var key = new SealingKey(Microsoft.Extensions.Options.Options.Create(options));
        var store = new ProviderStore(db, key);
        await store.ReadAsync(Ct);
        return (Access(store, key, db, options, time), store);
    }

    private static EmbeddingsAccess Access(ProviderStore store, SealingKey key, IMongoDatabase db, KumbuOptions options, TimeProvider? time = null) =>
        new(store, key, db, Microsoft.Extensions.Options.Options.Create(options), time ?? Clock(), NullLogger<EmbeddingsAccess>.Instance);

    private static async Task ServeAsync(ProviderStore store, string connection, string serves, string? key = "server-key")
    {
        if (key is not null) await store.SetKeyAsync(connection, null, key, Ct);
        await store.ChangeAsync(connection, c => c.Rows[Capabilities.Embeddings].Serves = serves, Ct);
    }

    private static Task PickAsync(IMongoDatabase db, string user, params string[] picks) =>
        db.GetCollection<UserDocument>("users").InsertOneAsync(new UserDocument { Id = user, ProviderPicks = [.. picks] }, cancellationToken: Ct);

    public static TheoryData<string> Variables => ["KUMBU_OLLAMA_URL", "Kumbu:Embeddings:Providers", "KUMBU_EMBEDDINGS_DEFAULT", "KUMBU_EMBEDDINGS_BYOK"];

    [Theory]
    [MemberData(nameof(Variables))]
    public async Task Each_embeddings_variable_locks_and_the_page_is_never_read(string variable)
    {
        var options = Options(SealingKeyText);
        var embeddings = options.Embeddings;
        switch (variable)
        {
            case "KUMBU_OLLAMA_URL":
                embeddings.Ollama.Url = "http://ollama:11434";
                break;
            case "Kumbu:Embeddings:Providers":
                embeddings.Providers["tensorx"] = new EmbeddingProviderOptions { Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.tensorx.ai/v1", Model = "qwen/qwen3-embedding-8b" };
                break;
            case "KUMBU_EMBEDDINGS_DEFAULT":
                // A default other than internal names one of the providers: the validator refuses anything else.
                embeddings.Providers["tensorx"] = new EmbeddingProviderOptions { Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.tensorx.ai/v1", Model = "qwen/qwen3-embedding-8b" };
                embeddings.Default = "tensorx";
                break;
            case "KUMBU_EMBEDDINGS_BYOK":
                embeddings.Byok = true;
                break;
        }

        // Any read of the database would wait a second for a server that isn't there, then throw.
        var away = new MongoClient(MongoClientSettings.FromConnectionString("mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=1000&connectTimeoutMS=1000"))
            .GetDatabase("away");
        var key = new SealingKey(Microsoft.Extensions.Options.Options.Create(options));
        var access = Access(new ProviderStore(away, key), key, away, options);

        await access.StartAsync(Ct);
        var started = DateTime.UtcNow;
        var page = await access.PageAsync(Ct);
        var took = DateTime.UtcNow - started;
        await access.StopAsync(Ct);

        Assert.True(access.Locked);
        Assert.Same(EmbeddingsPage.Empty, page);
        Assert.Same(EmbeddingsPage.Empty, access.Current);
        Assert.True(took < TimeSpan.FromMilliseconds(500), $"PageAsync took {took}");
    }

    [Fact]
    public async Task The_starting_state_serves_nothing_and_offers_no_own_keys()
    {
        var (access, store) = await MakeAsync(fixture.NewDatabase());

        var page = await access.PageAsync(Ct);

        Assert.False(access.Locked);
        Assert.Empty(page.Serving);
        Assert.False(page.OwnKeys);
        Assert.Null(page.DefaultConnection);
        Assert.Null(page.LegacyDefault);
        Assert.Empty(page.Aliases);
        Assert.Equal(EmbeddingProviders.Internal, page.DefaultFor("u1"));
        Assert.Equal(EmbeddingProviders.Internal, page.DefaultFor(null));
        Assert.True(page.Offers(EmbeddingProviders.Internal));
        Assert.All(["tensorx", "mistral", "ollama", Byok.Provider], name => Assert.False(page.Offers(name)));
        Assert.Null(page.For("tensorx", "u1"));
        Assert.Equal("tensorx", page.Name("tensorx"));

        // Own keys: a TensorX row that allows them.
        await store.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Own = true, Ct);
        page = await access.PageAsync(Ct);
        Assert.True(page.OwnKeys);
        Assert.True(page.Offers(Byok.Provider));
        Assert.Empty(page.Serving);
    }

    [Fact]
    public async Task A_row_serves_only_with_a_sealing_key_and_a_key_that_opens()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db);
        await ServeAsync(store, TensorX, "all");
        // Serving, but without a key of its own.
        await ServeAsync(store, Mistral, "all", key: null);

        var page = await access.PageAsync(Ct);
        var serving = Assert.Single(page.Serving);
        Assert.Equal(TensorX, serving.Connection.Id);
        Assert.Equal("tensorx", serving.Type.Id);
        Assert.Equal("all", serving.Serves);
        Assert.Equal("server-key", serving.Key);
        Assert.True(page.Offers("tensorx"));
        Assert.False(page.Offers("mistral"));

        // The row's own key wins over the connection's.
        await store.SetKeyAsync(TensorX, Capabilities.Embeddings, "row-key", Ct);
        Assert.Equal("row-key", Assert.Single((await access.PageAsync(Ct)).Serving).Key);

        var (withoutSealing, _) = await MakeAsync(db, options: Options(null));
        Assert.Empty((await withoutSealing.PageAsync(Ct)).Serving);
        var (otherSealing, _) = await MakeAsync(db, sealing: OtherSealingKeyText);
        Assert.Empty((await otherSealing.PageAsync(Ct)).Serving);
        Assert.False((await otherSealing.PageAsync(Ct)).Offers("tensorx"));
    }

    [Fact]
    public async Task A_keyless_ollama_endpoint_serves_once_there_is_a_sealing_key()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db);
        var ollama = await store.AddAsync("ollama", "Ollama", "http://ollama:11434", Ct);
        await ServeAsync(store, ollama.Id, "all", key: null);

        var (withoutSealing, _) = await MakeAsync(db, options: Options(null));
        var unsealed = await withoutSealing.PageAsync(Ct);
        Assert.Empty(unsealed.Serving);
        Assert.False(unsealed.Offers("ollama"));

        var page = await access.PageAsync(Ct);
        var serving = Assert.Single(page.Serving);
        Assert.Equal(ollama.Id, serving.Connection.Id);
        Assert.Null(serving.Key);
        Assert.True(page.Offers("ollama"));
        Assert.Same(serving, page.For("ollama", "u1"));
    }

    [Fact]
    public async Task The_default_connection_wins_then_the_admins_order()
    {
        var (access, store) = await MakeAsync(fixture.NewDatabase());
        var second = await store.AddAsync("tensorx", "TensorX EU", null, Ct);
        await ServeAsync(store, TensorX, "all");
        await ServeAsync(store, second.Id, "all", "second-key");

        var page = await access.PageAsync(Ct);
        Assert.Equal([TensorX, second.Id], page.Serving.Select(s => s.Connection.Id));
        Assert.Equal(TensorX, page.For("tensorx", "u1")!.Connection.Id);
        Assert.Equal(EmbeddingProviders.Internal, page.DefaultFor("u1"));

        await store.ChangeAsync(second.Id, c => c.Order = -1, Ct);
        page = await access.PageAsync(Ct);
        Assert.Equal(second.Id, page.For("tensorx", "u1")!.Connection.Id);

        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = TensorX, Ct);
        page = await access.PageAsync(Ct);
        Assert.Equal(TensorX, page.DefaultConnection);
        Assert.Equal(TensorX, page.For("tensorx", "u1")!.Connection.Id);
        Assert.Equal("server-key", page.For("tensorx", null)!.Key);
        Assert.Equal("tensorx", page.DefaultFor("u1"));
        Assert.Equal("tensorx", page.DefaultFor(null));
    }

    [Fact]
    public async Task A_pick_row_serves_only_picked_owners()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db);
        await ServeAsync(store, TensorX, "pick");
        await PickAsync(db, "u1", Capabilities.Embeddings, Capabilities.Llm);
        await PickAsync(db, "u2", Capabilities.Llm);

        var page = await access.PageAsync(Ct);

        Assert.Equal(["u1"], page.Picked);
        Assert.Equal(TensorX, page.For("tensorx", "u1")!.Connection.Id);
        Assert.Null(page.For("tensorx", "u2"));
        Assert.Null(page.For("tensorx", "u3"));
        // The type is offered: the picked owner can choose it, the others see it refused on their vault.
        Assert.True(page.Offers("tensorx"));
    }

    [Fact]
    public async Task A_vault_without_an_owner_is_served_only_by_all_rows()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db);
        var everyone = await store.AddAsync("tensorx", "TensorX for everyone", null, Ct);
        await ServeAsync(store, TensorX, "pick");
        await ServeAsync(store, everyone.Id, "all", "everyone-key");
        await PickAsync(db, "u1", Capabilities.Embeddings);

        var page = await access.PageAsync(Ct);

        Assert.Equal(TensorX, page.For("tensorx", "u1")!.Connection.Id);
        Assert.Equal(everyone.Id, page.For("tensorx", null)!.Connection.Id);
        Assert.Equal(everyone.Id, page.For("tensorx", "u2")!.Connection.Id);

        await store.ChangeAsync(everyone.Id, c => c.Rows[Capabilities.Embeddings].Serves = "off", Ct);
        Assert.Null((await access.PageAsync(Ct)).For("tensorx", null));
    }

    [Fact]
    public async Task The_default_for_an_owner_not_served_by_it_is_internal()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db);
        await ServeAsync(store, TensorX, "pick");
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = TensorX, Ct);
        await PickAsync(db, "u1", Capabilities.Embeddings);

        var page = await access.PageAsync(Ct);

        Assert.Equal("tensorx", page.DefaultFor("u1"));
        Assert.Equal(EmbeddingProviders.Internal, page.DefaultFor("u2"));
        Assert.Equal(EmbeddingProviders.Internal, page.DefaultFor(null));

        // A default connection that doesn't serve at all is no default either.
        await store.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Serves = "off", Ct);
        Assert.Equal(EmbeddingProviders.Internal, (await access.PageAsync(Ct)).DefaultFor("u1"));
    }

    [Fact]
    public async Task A_write_is_seen_at_once_and_another_servers_within_30_seconds()
    {
        var db = fixture.NewDatabase();
        var time = Clock();
        var (access, store) = await MakeAsync(db, time: time);
        var (_, otherServer) = await MakeAsync(db);

        Assert.Same(EmbeddingsPage.Empty, access.Current);
        Assert.Empty((await access.PageAsync(Ct)).Serving);

        // This server's own write: seen by the next read.
        await ServeAsync(store, TensorX, "all");
        Assert.Single((await access.PageAsync(Ct)).Serving);
        Assert.Single(access.Current.Serving);

        // Another server's write: the kept page stands until it is 30 seconds old.
        await ServeAsync(otherServer, Mistral, "all", "mistral-key");
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.Single((await access.PageAsync(Ct)).Serving);
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal([TensorX, Mistral], (await access.PageAsync(Ct)).Serving.Select(s => s.Connection.Id));
        Assert.Equal(2, access.Current.Serving.Count);
    }

    [Fact]
    public async Task Changed_is_raised_only_when_the_page_differs()
    {
        var db = fixture.NewDatabase();
        var time = Clock();
        var (access, store) = await MakeAsync(db, time: time);
        var changed = 0;
        access.Changed += () => changed++;
        // A subscriber that throws breaks neither the read nor the other subscribers.
        access.Changed += () => throw new InvalidOperationException("a subscriber failed");

        // The starting state is what Empty says.
        await access.PageAsync(Ct);
        Assert.Equal(0, changed);

        await ServeAsync(store, TensorX, "all");
        await access.PageAsync(Ct);
        Assert.Equal(1, changed);

        // A new label, read again after 30 seconds: nothing the page resolves differs.
        await store.ChangeAsync(TensorX, c => c.Label = "TensorX (EU)", Ct);
        await access.PageAsync(Ct);
        time.Advance(TimeSpan.FromSeconds(30));
        await access.PageAsync(Ct);
        Assert.Equal(1, changed);

        // A new key differs, as do a new default and a new pick.
        await store.SetKeyAsync(TensorX, null, "server-key-2", Ct);
        await access.PageAsync(Ct);
        Assert.Equal(2, changed);
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = TensorX, Ct);
        await access.PageAsync(Ct);
        Assert.Equal(3, changed);
        await PickAsync(db, "u1", Capabilities.Embeddings);
        store.Touched();
        await access.PageAsync(Ct);
        Assert.Equal(4, changed);
    }
}
