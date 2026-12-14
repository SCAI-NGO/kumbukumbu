// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Search;

/// <summary>Search by meaning moving from <c>.env</c> to the page (the providers admin design §4, the vault migration):
/// a locked start records the names, the default and BYOK; the first unlocked start carries the default and own keys, once.</summary>
[Collection("mongo")]
public sealed class EmbeddingsCarryOverTests(MongoFixture fixture)
{
    private const string TensorX = "c_seed_tensorx";
    private const string Mistral = "c_seed_mistral";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray());

    /// <summary>The README's example.</summary>
    private static EmbeddingProviderOptions ReadmeTensorX() => new()
    {
        Driver = EmbeddingDrivers.OpenAiCompatible,
        BaseUrl = "https://api.tensorx.ai/v1",
        Model = "qwen/qwen3-embedding-8b",
        Dimensions = 1024,
        QueryPrompt = "Instruct: Given a search query, retrieve the note sections that answer it\nQuery: ",
        ApiKeyFile = "/run/secrets/tensorx-api-key",
        Label = "TensorX",
        Description = "As TensorX states: EU (Ireland), zero data retention",
    };

    private static KumbuOptions Locked(Action<EmbeddingsOptions> set)
    {
        var options = new KumbuOptions { Providers = new ProvidersOptions { SealingKey = SealingKeyText } };
        set(options.Embeddings);
        return options;
    }

    private static KumbuOptions Unlocked(string? sealing = null) =>
        new() { Providers = new ProvidersOptions { SealingKey = sealing ?? SealingKeyText } };

    /// <summary>A server over <paramref name="db"/> started with <paramref name="options"/>: its store, seeded, and its carry-over.</summary>
    private static async Task<(EmbeddingsCarryOver CarryOver, ProviderStore Store, SealingKey Key)> MakeAsync(IMongoDatabase db, KumbuOptions options)
    {
        var key = new SealingKey(Options.Create(options));
        var store = new ProviderStore(db, key);
        await store.ReadAsync(Ct);
        return (new EmbeddingsCarryOver(db, store, Options.Create(options), NullLogger<EmbeddingsCarryOver>.Instance), store, key);
    }

    private static async Task<BsonDocument?> MarkerAsync(IMongoDatabase db) =>
        await db.GetCollection<BsonDocument>(ProviderStore.CollectionName).Find(new BsonDocument("_id", "embeddings-lock")).FirstOrDefaultAsync(Ct);

    private static async Task<CapabilityDocument?> CapAsync(ProviderStore store) =>
        (await store.ReadAsync(Ct)).Capabilities.GetValueOrDefault(Capabilities.Embeddings);

    private static async Task<RowDocument> RowAsync(ProviderStore store, string connection) =>
        (await store.ReadAsync(Ct)).Connections.Single(c => c.Id == connection).Rows[Capabilities.Embeddings];

    /// <summary>A locked start with <paramref name="set"/>, recorded.</summary>
    private async Task<IMongoDatabase> RecordedAsync(Action<EmbeddingsOptions> set)
    {
        var db = fixture.NewDatabase();
        var (locked, _, _) = await MakeAsync(db, Locked(set));
        await locked.RecordAsync(Ct);
        return db;
    }

    [Fact]
    public async Task Locked_records_the_aliases_default_and_byok()
    {
        var db = await RecordedAsync(e =>
        {
            e.Providers["tensorx"] = ReadmeTensorX();
            var other = ReadmeTensorX();
            other.BaseUrl = "https://embed.example.eu/v1";
            e.Providers["eu-embed"] = other;
            e.Default = "tensorx";
        });

        var marker = await MarkerAsync(db);

        Assert.NotNull(marker);
        Assert.Equal("marker", marker["kind"].AsString);
        Assert.True(marker["locked"].AsBoolean);
        Assert.Equal(new BsonDocument("tensorx", "tensorx"), marker["aliases"].AsBsonDocument);
        Assert.Equal("tensorx", marker["default"].AsString);
        Assert.False(marker["byok"].AsBoolean);
    }

    [Fact]
    public async Task The_ollama_mode_records_ollama_as_alias_and_default()
    {
        // The providers the mode sets aside are not offered, so they aren't recorded either.
        var db = await RecordedAsync(e =>
        {
            e.Ollama.Url = "http://ollama:11434";
            e.Ollama.Model = "4b";
            e.Providers["tensorx"] = ReadmeTensorX();
            e.Byok = true;
        });

        var marker = await MarkerAsync(db);

        Assert.NotNull(marker);
        Assert.True(marker["locked"].AsBoolean);
        Assert.Equal(new BsonDocument("ollama", "ollama"), marker["aliases"].AsBsonDocument);
        Assert.Equal("ollama", marker["default"].AsString);
        Assert.False(marker["byok"].AsBoolean);
    }

    [Fact]
    public async Task Unlocking_carries_the_default_once_and_opens_tensorx_own_keys_after_byok()
    {
        // An external default: carried as the legacy default, once.
        var db = await RecordedAsync(e =>
        {
            e.Providers["tensorx"] = ReadmeTensorX();
            e.Default = "tensorx";
        });
        var (carry, store, _) = await MakeAsync(db, Unlocked());
        var before = store.Version;

        await carry.MoveAsync(Ct);

        Assert.True(store.Version > before);
        Assert.Equal("tensorx", (await CapAsync(store))?.LegacyDefault);
        Assert.False((await RowAsync(store, TensorX)).Own);
        var marker = await MarkerAsync(db);
        Assert.False(marker!["locked"].AsBoolean);
        Assert.Equal(new BsonDocument("tensorx", "tensorx"), marker["aliases"].AsBsonDocument);

        // The admin's save clears it; the next start leaves it so.
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.LegacyDefault = null, Ct);
        await carry.MoveAsync(Ct);
        Assert.Null((await CapAsync(store))?.LegacyDefault);

        // BYOK: every TensorX connection lets people bring their own key; nothing else opens, no legacy default.
        var byokDb = await RecordedAsync(e => e.Byok = true);
        var (byokCarry, byokStore, _) = await MakeAsync(byokDb, Unlocked());
        var second = await byokStore.AddAsync("tensorx", "TensorX EU", null, Ct);

        await byokCarry.MoveAsync(Ct);

        Assert.True((await RowAsync(byokStore, TensorX)).Own);
        Assert.True((await RowAsync(byokStore, second.Id)).Own);
        Assert.Equal("off", (await RowAsync(byokStore, TensorX)).Serves);
        Assert.False((await RowAsync(byokStore, Mistral)).Own);
        Assert.Null((await CapAsync(byokStore))?.LegacyDefault);
    }

    [Fact]
    public async Task A_default_connection_already_set_is_kept()
    {
        var db = await RecordedAsync(e =>
        {
            e.Providers["tensorx"] = ReadmeTensorX();
            e.Default = "tensorx";
        });
        var (carry, store, _) = await MakeAsync(db, Unlocked());
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.DefaultConnection = Mistral, Ct);

        await carry.MoveAsync(Ct);

        var cap = await CapAsync(store);
        Assert.Equal(Mistral, cap?.DefaultConnection);
        Assert.Null(cap?.LegacyDefault);
        Assert.False((await MarkerAsync(db))!["locked"].AsBoolean);
    }

    [Fact]
    public async Task A_second_server_unlocking_at_once_moves_nothing_twice()
    {
        var db = await RecordedAsync(e => e.Byok = true);
        var (a, storeA, _) = await MakeAsync(db, Unlocked());
        var (b, _, _) = await MakeAsync(db, Unlocked());

        await Task.WhenAll(a.MoveAsync(Ct), b.MoveAsync(Ct));

        Assert.True((await RowAsync(storeA, TensorX)).Own);
        Assert.False((await MarkerAsync(db))!["locked"].AsBoolean);

        // Once moved, the admin's later choice holds against either server's next start.
        await storeA.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Own = false, Ct);
        await Task.WhenAll(a.MoveAsync(Ct), b.MoveAsync(Ct));
        Assert.False((await RowAsync(storeA, TensorX)).Own);
    }

    [Fact]
    public async Task Without_a_marker_unlocking_moves_nothing()
    {
        var db = fixture.NewDatabase();
        var (carry, store, _) = await MakeAsync(db, Unlocked());
        var before = store.Version;

        await carry.MoveAsync(Ct);

        Assert.Equal(before, store.Version);
        Assert.Null(await CapAsync(store));
        Assert.False((await RowAsync(store, TensorX)).Own);
        Assert.Null(await MarkerAsync(db));
    }

    [Fact]
    public async Task Without_a_sealing_key_the_carried_default_and_names_stay_and_nothing_serves()
    {
        // The first read of each access moves first (no MoveAsync here), then reads the marker's names and the legacy
        // default. A name other than its type proves the alias: the vaults that named my-tx read as tensorx.
        var db = await RecordedAsync(e =>
        {
            e.Providers["my-tx"] = ReadmeTensorX();
            e.Default = "my-tx";
        });
        var withoutKey = new KumbuOptions();
        var (noKeyCarry, noKeyStore, noKey) = await MakeAsync(db, withoutKey);
        // Open, but without the sealing key it serves nobody.
        await noKeyStore.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Serves = "all", Ct);
        var noKeyAccess = new EmbeddingsAccess(noKeyStore, noKey, db, Options.Create(withoutKey), Clock(), NullLogger<EmbeddingsAccess>.Instance, noKeyCarry);

        var page = await noKeyAccess.PageAsync(Ct);

        // Nothing serves without the sealing key, but the vaults that followed the old default still name it: found by
        // words with their vectors kept (Task 5), never embedded anew on the internal model.
        Assert.Empty(page.Serving);
        Assert.Null(page.For("tensorx", "someone"));
        // Carried under its own name, which the vaults that followed it carry in their vectors' model key; read as TensorX.
        Assert.Equal("my-tx", page.LegacyDefault);
        Assert.Equal("my-tx", page.DefaultFor("someone"));
        Assert.Equal("tensorx", page.Name("my-tx"));

        var options = Unlocked();
        var (carry, store, key) = await MakeAsync(db, options);
        var access = new EmbeddingsAccess(store, key, db, Options.Create(options), Clock(), NullLogger<EmbeddingsAccess>.Instance, carry);

        page = await access.PageAsync(Ct);

        Assert.Equal("my-tx", page.LegacyDefault);
        Assert.Equal("tensorx", page.Name("my-tx"));
        var alias = Assert.Single(page.Aliases);
        Assert.Equal(("my-tx", "tensorx"), (alias.Key, alias.Value));
        Assert.Equal("my-tx", page.DefaultFor("someone"));
    }

    [Fact]
    public async Task Unlocking_carries_ollama_as_the_default()
    {
        var db = await RecordedAsync(e => e.Ollama.Url = "http://ollama:11434");
        var (carry, store, _) = await MakeAsync(db, Unlocked());

        await carry.MoveAsync(Ct);

        Assert.Equal("ollama", (await CapAsync(store))?.LegacyDefault);
        Assert.False((await MarkerAsync(db))!["locked"].AsBoolean);
    }

    [Fact]
    public async Task A_move_cut_short_before_the_claim_is_completed_with_the_same_values()
    {
        var db = await RecordedAsync(e =>
        {
            e.Providers["tensorx"] = ReadmeTensorX();
            e.Default = "tensorx";
        });
        var (first, store, _) = await MakeAsync(db, Unlocked());
        await first.MoveAsync(Ct);
        // As if the server had stopped after its writes and before letting the marker go.
        await db.GetCollection<BsonDocument>(ProviderStore.CollectionName).UpdateOneAsync(
            new BsonDocument("_id", "embeddings-lock"), new BsonDocument("$set", new BsonDocument("locked", true)), cancellationToken: Ct);
        var (next, nextStore, _) = await MakeAsync(db, Unlocked());

        await next.MoveAsync(Ct);

        var cap = await CapAsync(nextStore);
        Assert.Equal("tensorx", cap?.LegacyDefault);
        Assert.Null(cap?.DefaultConnection);
        Assert.False((await RowAsync(nextStore, TensorX)).Own);
        Assert.False((await MarkerAsync(db))!["locked"].AsBoolean);
    }

    [Fact]
    public async Task Byok_under_an_external_default_carries_the_default_and_no_own_keys()
    {
        // The switch counted only while the default was internal (ByokOffered), so no own key was ever in use.
        var db = await RecordedAsync(e =>
        {
            e.Providers["tensorx"] = ReadmeTensorX();
            e.Default = "tensorx";
            e.Byok = true;
        });
        Assert.False((await MarkerAsync(db))!["byok"].AsBoolean);
        var (carry, store, _) = await MakeAsync(db, Unlocked());

        await carry.MoveAsync(Ct);

        Assert.Equal("tensorx", (await CapAsync(store))?.LegacyDefault);
        Assert.False((await RowAsync(store, TensorX)).Own);
    }

    [Fact]
    public async Task A_failed_move_does_not_fail_the_page_read()
    {
        var db = fixture.NewDatabase();
        var options = Unlocked();
        var key = new SealingKey(Options.Create(options));
        var store = new ProviderStore(db, key);
        // The carry-over's database is out of reach: its move throws, the page is read all the same.
        using var client = new MongoClient(MongoClientSettings.FromConnectionString("mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=1000&connectTimeoutMS=1000"));
        var away = client.GetDatabase("away");
        var carry = new EmbeddingsCarryOver(away, new ProviderStore(away, key), Options.Create(options), NullLogger<EmbeddingsCarryOver>.Instance);
        var access = new EmbeddingsAccess(store, key, db, Options.Create(options), Clock(), NullLogger<EmbeddingsAccess>.Instance, carry);

        var page = await access.PageAsync(Ct);

        Assert.Empty(page.Serving);
        Assert.Equal(EmbeddingProviders.Internal, page.DefaultFor("someone"));
    }

    private static FakeTimeProvider Clock() => new(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));
}
