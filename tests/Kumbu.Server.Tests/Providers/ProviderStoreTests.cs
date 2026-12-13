// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Providers;

/// <summary>The providers store (the providers admin design): the starting state, keys sealed in the database, and what a
/// changed or missing sealing key does to them.</summary>
[Collection("mongo")]
public sealed class ProviderStoreTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;


    private static string NewKey(byte fill) => Convert.ToBase64String(Enumerable.Repeat(fill, 32).ToArray());

    private static SealingKey Sealing(string? key) =>
        new(Options.Create(new KumbuOptions { Providers = new ProvidersOptions { SealingKey = key } }));

    private static ProviderStore Store(IMongoDatabase db, string? key) => new(db, Sealing(key));

    private static ConnectionDocument Of(ProvidersView view, string type) => view.Connections.Single(c => c.Type == type);

    [Fact]
    public async Task First_read_seeds_one_keyless_llm_connection_per_type_with_own_keys_for_anthropic_only()
    {
        var view = await Store(fixture.NewDatabase(), null).ReadAsync(Ct);

        Assert.Equal(["anthropic", "tensorx", "ollama-cloud", "mistral", "openrouter"], view.Connections.Select(c => c.Type));
        Assert.All(view.Connections, c =>
        {
            Assert.Equal("instance", c.Scope);
            Assert.Null(c.Key);
            var row = Assert.Single(c.Rows);
            Assert.Equal("llm", row.Key);
            Assert.Equal("off", row.Value.Serves);
            Assert.Equal(c.Type == "anthropic", row.Value.Own);
        });
        Assert.Equal([0, 1, 2, 3, 4], view.Connections.Select(c => c.Order));
        Assert.Equal("Anthropic", Of(view, "anthropic").Label);
        Assert.DoesNotContain(view.Connections, c => c.Type == "ollama");
        Assert.False(view.Sealing);
    }

    [Fact]
    public async Task Seeding_twice_concurrently_leaves_one_set()
    {
        var db = fixture.NewDatabase();

        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Store(db, null).ReadAsync(Ct)));

        Assert.Equal(5, (await Store(db, null).ReadAsync(Ct)).Connections.Count);
    }

    [Fact]
    public async Task Deleting_every_connection_after_seeding_does_not_reseed()
    {
        var store = Store(fixture.NewDatabase(), null);
        foreach (var c in (await store.ReadAsync(Ct)).Connections) await store.RemoveAsync(c.Id, Ct);

        Assert.Empty((await store.ReadAsync(Ct)).Connections);
    }

    [Fact]
    public async Task A_partial_seed_without_marker_is_completed()
    {
        var db = fixture.NewDatabase();
        await db.GetCollection<BsonDocument>("providers").InsertOneAsync(
            new BsonDocument { { "_id", "c_seed_mistral" }, { "kind", "connection" }, { "scope", "instance" }, { "type", "mistral" }, { "label", "Mistral" }, { "order", 3 } }, cancellationToken: Ct);

        var view = await Store(db, null).ReadAsync(Ct);

        Assert.Equal(5, view.Connections.Count);
    }

    [Fact]
    public async Task A_key_is_sealed_with_last4_and_never_stored_in_clear()
    {
        var db = fixture.NewDatabase();
        var store = Store(db, NewKey(1));
        var id = Of(await store.ReadAsync(Ct), "anthropic").Id;

        await store.SetKeyAsync(id, null, "sk-ant-secret-1234", Ct);

        var stored = Of(await store.ReadAsync(Ct), "anthropic");
        Assert.Equal("1234", stored.KeyLast4);
        Assert.NotNull(stored.KeyId);
        Assert.Equal("sk-ant-secret-1234", store.OpenKey(stored, null));
        await store.SetKeyAsync(id, "llm", "row-secret-5678", Ct);
        var raw = await db.GetCollection<BsonDocument>("providers").Find(new BsonDocument("_id", id)).SingleAsync(Ct);
        AssertSealed(raw["key"].AsBsonBinaryData.Bytes, "sk-ant-secret-1234");
        AssertSealed(raw["rows"]["llm"]["key"].AsBsonBinaryData.Bytes, "row-secret-5678");
        Assert.Equal("5678", raw["rows"]["llm"]["keyLast4"].AsString);
    }

    [Fact]
    public async Task A_row_key_wins_over_the_connection_key()
    {
        var store = Store(fixture.NewDatabase(), NewKey(1));
        var id = Of(await store.ReadAsync(Ct), "mistral").Id;
        await store.SetKeyAsync(id, null, "connection-key-0001", Ct);
        await store.SetKeyAsync(id, "llm", "row-key-0002", Ct);

        var c = Of(await store.ReadAsync(Ct), "mistral");

        Assert.Equal("row-key-0002", store.OpenKey(c, "llm"));
        Assert.Equal("connection-key-0001", store.OpenKey(c, "embeddings"));
        Assert.Equal("connection-key-0001", store.OpenKey(c, null));

        await store.SetKeyAsync(id, "llm", null, Ct);
        Assert.Equal("connection-key-0001", store.OpenKey(Of(await store.ReadAsync(Ct), "mistral"), "llm"));
    }

    private static void AssertSealed(byte[] stored, string secret)
    {
        var clear = System.Text.Encoding.UTF8.GetBytes(secret);
        Assert.NotEmpty(stored);
        Assert.NotEqual(clear, stored);
        Assert.False(stored.AsSpan().IndexOf(clear) >= 0, "the key is stored in clear");
    }

    [Fact]
    public async Task An_unopenable_row_key_does_not_fall_back_to_the_connection_key()
    {
        var db = fixture.NewDatabase();
        var first = Store(db, NewKey(1));
        var id = Of(await first.ReadAsync(Ct), "mistral").Id;
        await first.SetKeyAsync(id, null, "connection-key-0001", Ct);
        await first.SetKeyAsync(id, "llm", "row-key-0002", Ct);
        // The connection key is re-sealed under the new key; the row key stays under the old one.
        var second = Store(db, NewKey(2));
        await second.SetKeyAsync(id, null, "connection-key-0001", Ct);

        var c = Of(await second.ReadAsync(Ct), "mistral");

        Assert.Equal("connection-key-0001", second.OpenKey(c, null));
        Assert.Null(second.OpenKey(c, "llm"));
    }

    [Fact]
    public async Task SetKey_without_a_sealing_key_throws()
    {
        var store = Store(fixture.NewDatabase(), null);
        var id = Of(await store.ReadAsync(Ct), "anthropic").Id;

        await Assert.ThrowsAsync<InvalidOperationException>(() => store.SetKeyAsync(id, null, "sk-whatever-1234", Ct));
    }

    [Fact]
    public async Task A_key_sealed_under_another_sealing_key_opens_to_null()
    {
        var db = fixture.NewDatabase();
        var first = Store(db, NewKey(1));
        var id = Of(await first.ReadAsync(Ct), "anthropic").Id;
        await first.SetKeyAsync(id, null, "sk-ant-secret-1234", Ct);

        var second = Store(db, NewKey(2));
        var c = Of(await second.ReadAsync(Ct), "anthropic");

        Assert.Null(second.OpenKey(c, null));
        Assert.Equal("1234", c.KeyLast4);
    }

    [Fact]
    public async Task Without_a_sealing_key_stored_keys_stay_but_open_to_null()
    {
        var db = fixture.NewDatabase();
        var sealing = Store(db, NewKey(1));
        var id = Of(await sealing.ReadAsync(Ct), "anthropic").Id;
        await sealing.SetKeyAsync(id, null, "sk-ant-secret-1234", Ct);

        var bare = Store(db, null);
        var view = await bare.ReadAsync(Ct);

        Assert.False(view.Sealing);
        Assert.Null(bare.OpenKey(Of(view, "anthropic"), null));
        Assert.NotNull(Of(view, "anthropic").Key);
        Assert.Equal("sk-ant-secret-1234", sealing.OpenKey(Of(await sealing.ReadAsync(Ct), "anthropic"), null));
    }

    [Fact]
    public async Task Connections_and_capabilities_can_be_added_changed_and_removed()
    {
        var store = Store(fixture.NewDatabase(), null);
        await store.ReadAsync(Ct);

        var added = await store.AddAsync("ollama", "Home", "http://localhost:11434", Ct);
        await store.ChangeAsync(added.Id, c => c.Label = "Lab", Ct);
        await store.SetCapabilityAsync("llm", c => c.MaxGroup = "cheap", Ct);

        var view = await store.ReadAsync(Ct);
        Assert.StartsWith("c_", added.Id);
        Assert.Equal(14, added.Id.Length);
        Assert.Equal("Lab", Of(view, "ollama").Label);
        Assert.Equal("http://localhost:11434", Of(view, "ollama").Endpoint);
        Assert.Equal("cheap", view.Capabilities["llm"].MaxGroup);
        Assert.Equal(5, Of(view, "ollama").Order);

        await store.RemoveAsync(added.Id, Ct);
        Assert.DoesNotContain((await store.ReadAsync(Ct)).Connections, c => c.Type == "ollama");
    }
}
