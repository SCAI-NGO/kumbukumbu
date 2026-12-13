// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Kumbu.Server.Voice;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Voice;

/// <summary>Which key and which settings a voice call uses (the providers admin design §2.5, §4): with <c>KUMBU_VOICE</c>
/// today's rules word for word, without it only the page.</summary>
[Collection("mongo")]
public sealed class VoiceAccessTests(MongoFixture fixture)
{
    private const string ElevenLabsSeed = "c_seed_elevenlabs";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray());

    private static readonly byte[] UserKey = Enumerable.Repeat((byte)3, 32).ToArray();

    private static User Person(params string[] picks) =>
        new("u1", "ada", "Ada", Roles.User, true, DateTime.UtcNow, null, null, ProviderPicks: picks.Length == 0 ? null : picks);

    /// <summary>Over the starting state, seeded.</summary>
    private static async Task<(VoiceAccess Access, ProviderStore Store)> MakeAsync(IMongoDatabase db, bool sealing, Action<VoiceOptions>? voice = null)
    {
        var options = new KumbuOptions { Providers = new ProvidersOptions { SealingKey = sealing ? SealingKeyText : null } };
        voice?.Invoke(options.Voice);
        var key = new SealingKey(Options.Create(options));
        var store = new ProviderStore(db, key);
        await store.ReadAsync(Ct);
        var access = new VoiceAccess(store, key, new VoiceKeys(db, NullLogger<VoiceKeys>.Instance), Options.Create(options), TimeProvider.System,
            NullLogger<VoiceAccess>.Instance);
        return (access, store);
    }

    /// <summary>The person's own key, saved as the legacy BYOK switch saves it.</summary>
    private static Task SaveOwnKeyAsync(IMongoDatabase db, string key) =>
        db.GetCollection<UserDocument>("users").InsertOneAsync(new UserDocument { Id = "u1", VoiceKey = VoiceKeys.Seal("u1", UserKey, key) }, cancellationToken: Ct);

    private static async Task ServeAsync(ProviderStore store, string connection, string capability, string serves, string key = "server-key")
    {
        await store.SetKeyAsync(connection, null, key, Ct);
        await store.ChangeAsync(connection, c => c.Rows[capability].Serves = serves, Ct);
    }

    private static Task AllowOwnAsync(ProviderStore store, string capability) =>
        store.ChangeAsync(ElevenLabsSeed, c => c.Rows[capability].Own = true, Ct);

    [Fact]
    public async Task Locked_resolves_the_operator_key_and_ignores_a_serving_page_connection()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db, sealing: true, v => { v.Enabled = true; v.ElevenLabsKey = "operator-key"; });
        await ServeAsync(store, ElevenLabsSeed, Capabilities.Read, "all");
        await store.SetCapabilityAsync(Capabilities.Read, c => c.Region = "sg", Ct);

        Assert.True(access.Locked);
        Assert.Equal(new VoiceKey("operator-key", false, false, false), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.Equal(new VoiceKey("operator-key", false, false, false), await access.KeyForAsync(Person(), UserKey, Capabilities.Dictate, Ct));
        Assert.Equal("api.elevenlabs.io", (await access.SetupAsync(Ct)).Host);
        Assert.Equal("api.elevenlabs.io", (await access.ShownAsync(Ct))!.Host);
        Assert.True(await access.OfferedAsync(Ct));
        Assert.False(await access.OwnKeysAsync(Ct));
    }

    [Fact]
    public async Task Locked_offers_from_the_environment_and_never_from_the_page()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db, sealing: true, v => v.Enabled = true);
        await ServeAsync(store, ElevenLabsSeed, Capabilities.Read, "all");
        await AllowOwnAsync(store, Capabilities.Read);

        Assert.Equal(new VoiceOffer(false, false), await access.OfferAsync(Person(), Capabilities.Read, Ct));

        var (operatorKey, _) = await MakeAsync(db, sealing: true, v => { v.Enabled = true; v.ElevenLabsKey = "operator-key"; v.Byok = true; });
        Assert.Equal(new VoiceOffer(true, false), await operatorKey.OfferAsync(Person(), Capabilities.Dictate, Ct));

        var (byok, _) = await MakeAsync(db, sealing: true, v => { v.Enabled = true; v.Byok = true; });
        Assert.Equal(new VoiceOffer(false, true), await byok.OfferAsync(Person(), Capabilities.Dictate, Ct));
    }

    [Fact]
    public async Task Locked_with_byok_resolves_the_persons_own_key()
    {
        var db = fixture.NewDatabase();
        var (access, _) = await MakeAsync(db, sealing: false, v => { v.Enabled = true; v.Byok = true; });

        Assert.Null(await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));

        await SaveOwnKeyAsync(db, "own-key");

        Assert.Equal(new VoiceKey("own-key", true, false, true), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.Equal(new VoiceKey("own-key", true, false, true), await access.KeyForAsync(Person(), UserKey, Capabilities.Dictate, Ct));
        Assert.True(await access.OwnKeysAsync(Ct));
    }

    [Fact]
    public async Task Unlocked_starting_state_offers_voice_to_nobody_even_with_a_leftover_operator_key()
    {
        var db = fixture.NewDatabase();
        var (access, _) = await MakeAsync(db, sealing: true, v => { v.ElevenLabsKey = "operator-key"; v.Byok = true; });
        await SaveOwnKeyAsync(db, "own-key");

        Assert.False(access.Locked);
        Assert.False(await access.OfferedAsync(Ct));
        Assert.False(await access.OwnKeysAsync(Ct));
        Assert.Null(await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.Null(await access.KeyForAsync(Person(), UserKey, Capabilities.Dictate, Ct));
        Assert.Null(await access.ShownAsync(Ct));
    }

    [Fact]
    public async Task An_own_key_is_used_only_for_a_capability_whose_row_allows_it()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db, sealing: true);
        await SaveOwnKeyAsync(db, "own-key");
        await AllowOwnAsync(store, Capabilities.Read);

        Assert.Equal(new VoiceKey("own-key", true, true, true), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.Null(await access.KeyForAsync(Person(), UserKey, Capabilities.Dictate, Ct));
        Assert.Equal(new VoiceOffer(false, true), await access.OfferAsync(Person(), Capabilities.Read, Ct));
        Assert.Equal(new VoiceOffer(false, false), await access.OfferAsync(Person(), Capabilities.Dictate, Ct));
        Assert.True(await access.OfferedAsync(Ct));
        Assert.True(await access.OwnKeysAsync(Ct));

        await ServeAsync(store, ElevenLabsSeed, Capabilities.Dictate, "all");
        Assert.Equal(new VoiceKey("server-key", false, true, false), await access.KeyForAsync(Person(), UserKey, Capabilities.Dictate, Ct));
    }

    [Fact]
    public async Task An_all_row_serves_everyone_and_a_pick_row_only_picked_people()
    {
        var (access, store) = await MakeAsync(fixture.NewDatabase(), sealing: true);
        await ServeAsync(store, ElevenLabsSeed, Capabilities.Read, "all");
        await store.ChangeAsync(ElevenLabsSeed, c => c.Rows[Capabilities.Dictate].Serves = "pick", Ct);

        Assert.Equal(new VoiceKey("server-key", false, true, false), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.Null(await access.KeyForAsync(Person(), UserKey, Capabilities.Dictate, Ct));
        Assert.Null(await access.KeyForAsync(Person("read"), UserKey, Capabilities.Dictate, Ct));
        Assert.Equal(new VoiceKey("server-key", false, true, false), await access.KeyForAsync(Person("dictate"), UserKey, Capabilities.Dictate, Ct));
        Assert.Equal(new VoiceOffer(true, false), await access.OfferAsync(Person(), Capabilities.Read, Ct));
        Assert.Equal(new VoiceOffer(false, false), await access.OfferAsync(Person(), Capabilities.Dictate, Ct));
        Assert.Equal(new VoiceOffer(true, false), await access.OfferAsync(Person("dictate"), Capabilities.Dictate, Ct));
        Assert.True(await access.OfferedAsync(Ct));
        Assert.False(await access.OwnKeysAsync(Ct));
    }

    [Fact]
    public async Task The_default_connection_wins_among_two_serving()
    {
        var (access, store) = await MakeAsync(fixture.NewDatabase(), sealing: true);
        var second = await store.AddAsync("elevenlabs", "ElevenLabs, second", null, Ct);
        await ServeAsync(store, ElevenLabsSeed, Capabilities.Read, "all", "first-key");
        await ServeAsync(store, second.Id, Capabilities.Read, "all", "second-key");

        Assert.Equal("first-key", (await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct))!.Key);

        await store.SetCapabilityAsync(Capabilities.Read, c => c.DefaultConnection = second.Id, Ct);
        Assert.Equal("second-key", (await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct))!.Key);
    }

    [Fact]
    public async Task An_own_key_wins_over_the_server_key()
    {
        var db = fixture.NewDatabase();
        var (access, store) = await MakeAsync(db, sealing: true);
        await ServeAsync(store, ElevenLabsSeed, Capabilities.Read, "all");
        await AllowOwnAsync(store, Capabilities.Read);

        Assert.Equal(new VoiceKey("server-key", false, true, true), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));

        await SaveOwnKeyAsync(db, "own-key");
        Assert.Equal(new VoiceKey("own-key", true, true, true), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
    }

    [Fact]
    public async Task Without_a_sealing_key_no_server_key_serves_but_own_keys_do()
    {
        var db = fixture.NewDatabase();
        await ServeAsync((await MakeAsync(db, sealing: true)).Store, ElevenLabsSeed, Capabilities.Read, "all");
        var (access, store) = await MakeAsync(db, sealing: false);

        Assert.Null(await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.False(await access.OfferedAsync(Ct));
        Assert.Equal(new VoiceOffer(false, false), await access.OfferAsync(Person(), Capabilities.Read, Ct));

        await SaveOwnKeyAsync(db, "own-key");
        await AllowOwnAsync(store, Capabilities.Read);
        Assert.Equal(new VoiceKey("own-key", true, true, true), await access.KeyForAsync(Person(), UserKey, Capabilities.Read, Ct));
        Assert.True(await access.OfferedAsync(Ct));
    }

    [Fact]
    public async Task The_setup_comes_from_the_page_and_code_defaults_never_from_leftover_variables()
    {
        var (access, store) = await MakeAsync(fixture.NewDatabase(), sealing: true, v =>
        {
            v.Region = "eu";
            v.ZeroRetention = true;
            v.TtsModel = "leftover_tts";
            v.SttModel = "leftover_stt";
            v.DefaultVoice = "leftover";
        });

        Assert.Equal(new VoiceSetup("default", false, "eleven_v4_turbo", "scribe_v3_live", null), await access.SetupAsync(Ct));

        await store.SetCapabilityAsync(Capabilities.Read, c => { c.Region = "sg"; c.ZeroRetention = true; c.Model = "eleven_tts"; c.DefaultVoice = "voice1"; }, Ct);
        await store.SetCapabilityAsync(Capabilities.Dictate, c => { c.Region = "sg"; c.ZeroRetention = true; c.Model = "scribe_x"; }, Ct);

        var setup = await access.SetupAsync(Ct);
        Assert.Equal(new VoiceSetup("sg", true, "eleven_tts", "scribe_x", "voice1"), setup);
        Assert.Equal("api.sg.residency.elevenlabs.io", setup.Host);
    }

    [Fact]
    public async Task Shown_follows_a_page_change_without_a_restart()
    {
        var (access, store) = await MakeAsync(fixture.NewDatabase(), sealing: false);

        Assert.Null(await access.ShownAsync(Ct));

        await AllowOwnAsync(store, Capabilities.Read);
        Assert.Equal("api.elevenlabs.io", (await access.ShownAsync(Ct))?.Host);

        await store.ChangeAsync(ElevenLabsSeed, c => c.Rows[Capabilities.Read].Own = false, Ct);
        Assert.Null(await access.ShownAsync(Ct));
    }

    [Fact]
    public void The_locked_setup_is_todays_options()
    {
        var setup = VoiceSetup.Of(new VoiceOptions { Region = "eu", ZeroRetention = true, TtsModel = "t", SttModel = "s", DefaultVoice = "" });

        Assert.Equal(new VoiceSetup("eu", true, "t", "s", null), setup);
        Assert.Equal("api.eu.residency.elevenlabs.io", setup.Host);
    }
}
