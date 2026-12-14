// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Kumbu.Server.Voice;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Voice;

/// <summary>What reading aloud and dictation cost, and where it is counted (the providers admin design §6): the locked
/// path as today in <c>voiceUsage</c>, a page's server key in <c>providerUsage</c>, an own key nowhere.</summary>
[Collection("mongo")]
public sealed class VoiceMeterTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DateTimeOffset Start = new(2037, 3, 10, 12, 0, 0, TimeSpan.Zero);

    private static User Person(string id = "u1") => new(id, id, id, Roles.User, true, DateTime.UtcNow, null, null);

    private static async Task<(VoiceMeter Meter, ProviderStore Store, IMongoDatabase Db)> MakeAsync(MongoFixture fixture, Action<VoiceOptions>? voice = null)
    {
        var db = fixture.NewDatabase();
        var options = Options.Create(new KumbuOptions());
        voice?.Invoke(options.Value.Voice);
        var time = new FakeTimeProvider(Start);
        var store = new ProviderStore(db, new SealingKey(options));
        await store.ReadAsync(Ct);
        var meter = new VoiceMeter(new VoiceUsage(db, options, time), new ProviderUsage(db, store, time), options);
        return (meter, store, db);
    }

    private static Task<long> UsageCountAsync(IMongoDatabase db, string collection) =>
        db.GetCollection<MongoDB.Bson.BsonDocument>(collection).CountDocumentsAsync(MongoDB.Bson.BsonDocument.Parse("{}"), cancellationToken: Ct);

    [Fact]
    public async Task The_locked_path_charges_voiceUsage_and_never_providerUsage()
    {
        var (meter, _, db) = await MakeAsync(fixture, v => { v.Enabled = true; v.ElevenLabsKey = "op"; v.TtsCharacters = 100; v.SttMinutes = 10; });
        var key = new VoiceKey("op", false, false, false);

        Assert.Equal(120, await meter.GrantDictationAsync(Person(), key, Ct));
        await meter.AddReadAsync(Person(), key, 40, Ct);
        await meter.AddReadAsync(Person(), key, 70, Ct);
        await Assert.ThrowsAsync<VoiceQuotaSpentException>(() => meter.CheckReadAsync(Person(), key, Ct));

        Assert.Equal(1, await UsageCountAsync(db, "voiceUsage"));
        Assert.Equal(0, await UsageCountAsync(db, "providerUsage"));
    }

    [Fact]
    public async Task A_page_server_key_charges_characters_to_the_person_and_the_pool()
    {
        var (meter, store, db) = await MakeAsync(fixture);
        await store.SetCapabilityAsync(Capabilities.Read, c => (c.PersonBudget, c.PoolBudget) = (100, 1000), Ct);
        var key = new VoiceKey("k", false, true, false);

        await meter.CheckReadAsync(Person(), key, Ct);
        await meter.AddReadAsync(Person(), key, 100, Ct);
        await meter.AddReadAsync(Person("u2"), key, 5, Ct);

        await Assert.ThrowsAsync<VoiceQuotaSpentException>(() => meter.CheckReadAsync(Person(), key, Ct));
        await meter.CheckReadAsync(Person("u2"), key, Ct);
        var usage = new ProviderUsage(db, store, new FakeTimeProvider(Start));
        Assert.Equal(new UsageView(100, 100, 105, 1000), await usage.ViewAsync(Person(), Capabilities.Read, Ct));
        Assert.Equal(0, await UsageCountAsync(db, "voiceUsage"));
    }

    [Fact]
    public async Task An_own_key_on_the_page_is_never_charged_and_gets_the_long_session()
    {
        var (meter, store, db) = await MakeAsync(fixture, v => v.MaxDictationSeconds = 300);
        await store.SetCapabilityAsync(Capabilities.Dictate, c => c.PersonBudget = 1, Ct);
        var key = new VoiceKey("own", true, true, true);

        await meter.CheckReadAsync(Person(), key, Ct);
        await meter.AddReadAsync(Person(), key, 1_000_000, Ct);
        Assert.Equal(300, await meter.GrantDictationAsync(Person(), key, Ct));

        Assert.Equal(0, await UsageCountAsync(db, "providerUsage"));
        Assert.Equal(0, await UsageCountAsync(db, "voiceUsage"));
    }

    [Fact]
    public async Task A_page_server_session_is_two_minutes_charged_whole_with_or_without_a_limit()
    {
        var (meter, store, db) = await MakeAsync(fixture);
        var key = new VoiceKey("k", false, true, false);

        Assert.Equal(120, await meter.GrantDictationAsync(Person(), key, Ct));
        await store.SetCapabilityAsync(Capabilities.Dictate, c => c.PersonBudget = 5, Ct);
        Assert.Equal(120, await meter.GrantDictationAsync(Person("u2"), key, Ct));

        var usage = new ProviderUsage(db, store, new FakeTimeProvider(Start));
        Assert.Equal(120, (await usage.ViewAsync(Person(), Capabilities.Dictate, Ct)).Used);
        Assert.Equal(240, (await usage.ViewAsync(Person(), Capabilities.Dictate, Ct)).PoolUsed);
    }

    [Fact]
    public async Task A_page_server_session_is_no_longer_than_the_servers_dictation_limit()
    {
        var (meter, store, db) = await MakeAsync(fixture, v => v.MaxDictationSeconds = 60);
        var key = new VoiceKey("k", false, true, false);

        Assert.Equal(60, await meter.GrantDictationAsync(Person(), key, Ct));

        var usage = new ProviderUsage(db, store, new FakeTimeProvider(Start));
        Assert.Equal(60, (await usage.ViewAsync(Person(), Capabilities.Dictate, Ct)).Used);
    }

    [Fact]
    public async Task The_refusal_names_the_renewal_and_points_to_own_keys_only_where_allowed()
    {
        var (meter, store, _) = await MakeAsync(fixture);
        await store.SetCapabilityAsync(Capabilities.Read, c => (c.PersonBudget, c.PoolBudget) = (1, 100), Ct);
        await store.SetCapabilityAsync(Capabilities.Dictate, c => (c.PersonBudget, c.PoolBudget) = (100, 0), Ct);
        var closed = new VoiceKey("k", false, true, false);
        var open = new VoiceKey("k", false, true, true);
        await meter.AddReadAsync(Person(), closed, 1, Ct);

        var person = await Assert.ThrowsAsync<VoiceQuotaSpentException>(() => meter.CheckReadAsync(Person(), closed, Ct));
        var ownHint = await Assert.ThrowsAsync<VoiceQuotaSpentException>(() => meter.CheckReadAsync(Person(), open, Ct));
        var dictation = await Assert.ThrowsAsync<VoiceQuotaSpentException>(() => meter.GrantDictationAsync(Person(), closed, Ct));

        Assert.Equal("Your reading-aloud budget on this server is used up until 1 April.", person.Message);
        Assert.Equal("Your reading-aloud budget on this server is used up until 1 April. You can add your own key in Settings › External.", ownHint.Message);
        Assert.Equal("The dictation budget for everyone on this server is used up until 1 April.", dictation.Message);
    }

    [Fact]
    public async Task The_locked_path_grants_dictation_after_reading_created_the_months_document()
    {
        var (meter, _, _) = await MakeAsync(fixture, v => { v.Enabled = true; v.ElevenLabsKey = "op"; v.SttMinutes = 10; });
        var key = new VoiceKey("op", false, false, false);

        await meter.AddReadAsync(Person(), key, 40, Ct);

        Assert.Equal(120, await meter.GrantDictationAsync(Person(), key, Ct));
    }
}
