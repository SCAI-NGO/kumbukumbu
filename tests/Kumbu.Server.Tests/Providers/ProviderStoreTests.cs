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
    public async Task First_read_seeds_the_llm_connections_and_a_closed_elevenlabs_connection()
    {
        var view = await Store(fixture.NewDatabase(), null).ReadAsync(Ct);

        Assert.Equal(["anthropic", "tensorx", "ollama-cloud", "mistral", "nano-gpt", "openrouter", "elevenlabs"], view.Connections.Select(c => c.Type));
        Assert.All(view.Connections.Where(c => c.Type != "elevenlabs"), c =>
        {
            Assert.Equal("instance", c.Scope);
            Assert.Null(c.Key);
            var row = Assert.Single(c.Rows);
            Assert.Equal("llm", row.Key);
            Assert.Equal("off", row.Value.Serves);
            Assert.True(row.Value.Own);
        });
        var voice = Of(view, "elevenlabs");
        Assert.Equal("instance", voice.Scope);
        Assert.Null(voice.Key);
        Assert.Equal(["dictate", "read"], voice.Rows.Keys.Order());
        Assert.All(voice.Rows.Values, r =>
        {
            Assert.Equal("off", r.Serves);
            Assert.False(r.Own);
        });
        Assert.Equal([0, 1, 2, 3, 4, 5, 6], view.Connections.Select(c => c.Order));
        Assert.Equal("Anthropic", Of(view, "anthropic").Label);
        Assert.Equal("ElevenLabs", voice.Label);
        Assert.DoesNotContain(view.Connections, c => c.Type == "ollama");
        Assert.False(view.Sealing);
    }

    [Fact]
    public async Task A_database_seeded_before_voice_gets_the_elevenlabs_connection_once()
    {
        var db = fixture.NewDatabase();
        var raw = db.GetCollection<BsonDocument>("providers");
        await raw.InsertManyAsync(
        [
            new BsonDocument { { "_id", "c_seed_anthropic" }, { "kind", "connection" }, { "scope", "instance" }, { "type", "anthropic" }, { "label", "Anthropic" }, { "order", 0 } },
            new BsonDocument { { "_id", "seeded" }, { "kind", "marker" } },
        ], cancellationToken: Ct);

        await Store(db, null).ReadAsync(Ct);
        var view = await Store(db, null).ReadAsync(Ct);

        Assert.Equal(["anthropic", "elevenlabs"], view.Connections.Select(c => c.Type));
        Assert.Equal(1, Of(view, "elevenlabs").Order);
    }

    [Fact]
    public async Task A_new_elevenlabs_connection_has_read_and_dictate_rows_closed_like_the_seed()
    {
        var store = Store(fixture.NewDatabase(), null);

        var added = await store.AddAsync("elevenlabs", "Second", null, Ct);

        Assert.Equal(["dictate", "read"], added.Rows.Keys.Order());
        Assert.All(added.Rows.Values, r =>
        {
            Assert.Equal("off", r.Serves);
            Assert.False(r.Own);
        });
    }

    [Fact]
    public async Task A_new_tensorx_connection_still_has_only_its_llm_row()
    {
        var store = Store(fixture.NewDatabase(), null);

        var added = await store.AddAsync("tensorx", "Second", null, Ct);

        Assert.Equal(["llm"], added.Rows.Keys);
    }

    [Fact]
    public async Task Every_write_raises_the_version()
    {
        var store = Store(fixture.NewDatabase(), NewKey(1));
        var added = await store.AddAsync("elevenlabs", "Voice", null, Ct);
        var seen = store.Version;

        async Task Raises(Func<Task> write)
        {
            await write();
            Assert.True(store.Version > seen);
            seen = store.Version;
        }

        await Raises(() => store.ChangeAsync(added.Id, c => c.Label = "Renamed", Ct));
        await Raises(() => store.SetKeyAsync(added.Id, null, "voice-key-1234", Ct));
        await Raises(() => store.SetCapabilityAsync("read", c => c.Region = "eu", Ct));
        await Raises(() => store.RemoveAsync(added.Id, Ct));
        await Raises(() => store.AddAsync("tensorx", "Again", null, Ct));
    }

    [Fact]
    public async Task Voice_settings_on_a_capability_round_trip()
    {
        var store = Store(fixture.NewDatabase(), null);

        await store.SetCapabilityAsync("read", c => (c.Region, c.ZeroRetention, c.Model, c.DefaultVoice) = ("eu", true, "tts-model", "voice-1"), Ct);
        await store.SetCapabilityAsync("dictate", c => (c.Region, c.Model) = ("us", "stt-model"), Ct);

        var caps = (await store.ReadAsync(Ct)).Capabilities;
        Assert.Equal(("eu", true, "tts-model", "voice-1"), (caps["read"].Region, caps["read"].ZeroRetention, caps["read"].Model, caps["read"].DefaultVoice));
        Assert.Equal(("us", null, "stt-model", null), (caps["dictate"].Region, caps["dictate"].ZeroRetention, caps["dictate"].Model, caps["dictate"].DefaultVoice));
    }

    [Fact]
    public async Task Seeding_twice_concurrently_leaves_one_set()
    {
        var db = fixture.NewDatabase();

        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Store(db, null).ReadAsync(Ct)));

        Assert.Equal(7, (await Store(db, null).ReadAsync(Ct)).Connections.Count);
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

        Assert.Equal(7, view.Connections.Count);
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
        Assert.Equal(7, Of(view, "ollama").Order);

        await store.RemoveAsync(added.Id, Ct);
        Assert.DoesNotContain((await store.ReadAsync(Ct)).Connections, c => c.Type == "ollama");
    }
}
