// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Providers;
using Kumbu.Server.Voice;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>The voice API on the admin's connections (the providers admin design §2.5, §4, §6): without <c>KUMBU_VOICE</c>
/// only the page decides, with it the page is never read. Each host has a database of its own, so a page set up here is
/// nobody else's.</summary>
[Collection("app")]
public sealed class VoicePageApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string OperatorKey = "sk_operator_key_0001";
    private const string OwnKey = "sk_own_key_of_anna_0002";
    private const string ServerKey = "sk_page_server_key_0003";
    private const string Seed = "c_seed_elevenlabs";

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)11, 32).ToArray());

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly FakeElevenLabs _elevenLabs = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>ElevenLabs as the server sees it: three known keys, 401 for any other.</summary>
    private sealed class FakeElevenLabs : HttpMessageHandler
    {
        public List<(string Url, string? Key)> Requests { get; } = [];

        public long Cost { get; set; } = 40;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var key = request.Headers.TryGetValues("xi-api-key", out var values) ? values.Single() : null;
            lock (Requests) Requests.Add((request.RequestUri!.ToString(), key));
            if (key is not (OperatorKey or OwnKey or ServerKey)) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
            var path = request.RequestUri!.AbsolutePath;
            if (path.StartsWith("/v1/text-to-speech/", StringComparison.Ordinal))
            {
                var speech = new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"audio_base64":"AAAA","alignment":null}""" + "\n", Encoding.UTF8, "application/json"),
                };
                speech.Headers.Add("Character-Cost", Cost.ToString(CultureInfo.InvariantCulture));
                return Task.FromResult(speech);
            }
            var json = path.StartsWith("/v1/single-use-token/", StringComparison.Ordinal)
                ? """{"token":"sutkn_test"}"""
                : """{"voices":[{"voice_id":"premade1","name":"Roger","category":"premade"},{"voice_id":"own1","name":"Mine","category":"cloned"},{"voice_id":"kid1","name":"Munni - Animated Kid Character","category":"professional"},{"voice_id":"teen1","name":"Isabel","category":"professional","labels":{"descriptive":"teen"}}]}""";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") });
        }
    }

    /// <summary>A host on a database of its own, in the starting state, with a sealing key.</summary>
    private WebApplicationFactory<Program> Api(params (string Key, string Value)[] settings) => Api(null, settings);

    /// <summary>As <see cref="Api(ValueTuple{string, string}[])"/>, on <paramref name="time"/>'s clock where given.</summary>
    private WebApplicationFactory<Program> Api(TimeProvider? time, params (string Key, string Value)[] settings)
    {
        var database = app.NewDatabase().DatabaseNamespace.DatabaseName;
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mongo:Database", database);
            b.UseSetting("Kumbu:Providers:SealingKey", SealingKeyText);
            foreach (var (key, value) in settings) b.UseSetting(key, value);
            b.ConfigureServices(services =>
            {
                services.AddHttpClient(ElevenLabs.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => _elevenLabs);
                if (time is not null) services.RemoveAll<TimeProvider>().AddSingleton(time);
            });
        });
        _apis.Add(api);
        return api;
    }

    private static async Task<ProviderStore> StoreAsync(WebApplicationFactory<Program> api)
    {
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        return store;
    }

    /// <summary>The seeded ElevenLabs connection's server key serving <paramref name="serves"/> for <paramref name="capability"/>.</summary>
    private static async Task ServeAsync(WebApplicationFactory<Program> api, string capability, string serves = "all", string key = ServerKey)
    {
        var store = await StoreAsync(api);
        await store.SetKeyAsync(Seed, null, key, Ct);
        await store.ChangeAsync(Seed, c => c.Rows[capability].Serves = serves, Ct);
    }

    private static async Task AllowOwnAsync(WebApplicationFactory<Program> api, string capability) =>
        await (await StoreAsync(api)).ChangeAsync(Seed, c => c.Rows[capability].Own = true, Ct);

    private static async Task RegionAsync(WebApplicationFactory<Program> api, string region)
    {
        var store = await StoreAsync(api);
        await store.SetCapabilityAsync(Capabilities.Read, c => c.Region = region, Ct);
        await store.SetCapabilityAsync(Capabilities.Dictate, c => c.Region = region, Ct);
    }

    private static IMongoCollection<UserDocument> Users(WebApplicationFactory<Program> api) =>
        api.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserDocument>("users");

    /// <summary>The person's own key, as the legacy BYOK switch saved it.</summary>
    private static Task SaveLegacyKeyAsync(RestClient user) =>
        Users(user.Api).UpdateOneAsync(u => u.Id == user.User.Id, Builders<UserDocument>.Update.Set(u => u.VoiceKey, VoiceKeys.Seal(user.User.Id, user.UserKey, OwnKey)), cancellationToken: Ct);

    private static Task<long> CountAsync(WebApplicationFactory<Program> api, string collection) =>
        api.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>(collection).CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct);

    private static Task<HttpResponseMessage> SpeakAsync(RestClient user, string voice = "premade1") =>
        user.SendAsync(HttpMethod.Post, "/api/voice/speech", new { text = "Hello there.", voice, language = "en" });

    private static Task<HttpResponseMessage> TokenAsync(RestClient user) => user.SendAsync(HttpMethod.Post, "/api/voice/token", new { kind = "dictation" });

    private static async Task<System.Text.Json.Nodes.JsonNode> InfoAsync(RestClient user)
    {
        using var response = await user.GetAsync("/api/voice");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private IEnumerable<(string Url, string? Key)> Spoken => _elevenLabs.Requests.Where(r => r.Url.Contains("/text-to-speech/", StringComparison.Ordinal));

    [Fact]
    public async Task Without_KUMBU_VOICE_and_the_starting_state_every_voice_endpoint_is_404_and_elevenlabs_is_never_called()
    {
        var api = Api(("Kumbu:Voice:ElevenLabsKey", OperatorKey), ("Kumbu:Voice:Byok", "true"));
        var user = await RestClient.NewAsync(api);
        var admin = await RestClient.NewAsync(api, role: Roles.Admin);
        await SaveLegacyKeyAsync(user);

        HttpResponseMessage[] responses =
        [
            await user.GetAsync("/api/voice"),
            await TokenAsync(user),
            await SpeakAsync(user),
            await user.SendAsync(HttpMethod.Post, "/api/voice/sample", new { voice = "premade1", language = "en" }),
            await user.GetAsync("/api/voice/voices"),
            await user.SendAsync(HttpMethod.Put, "/api/voice/key", new { key = OwnKey }),
            await user.SendAsync(HttpMethod.Delete, "/api/voice/key"),
            await admin.GetAsync("/api/admin/voice"),
        ];

        Assert.All(responses, r => Assert.Equal(HttpStatusCode.NotFound, r.StatusCode));
        Assert.Empty(_elevenLabs.Requests);
        foreach (var r in responses) r.Dispose();
    }

    private static string Policy(HttpResponseMessage response) => Assert.Single(response.Headers.GetValues("Content-Security-Policy"));

    private static async Task<string> PrivacyAsync(WebApplicationFactory<Program> api)
    {
        using var response = await api.CreateClient().GetAsync("/api/legal?lang=en", Ct);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<Kumbu.Server.Legal.LegalView>(Ct))!.Privacy;
    }

    [Fact]
    public async Task The_policy_gains_the_host_once_the_page_offers_voice_and_loses_it_when_switched_off()
    {
        var api = Api(("Kumbu:Voice:ElevenLabsKey", OperatorKey), ("Kumbu:Voice:Byok", "true"));
        var client = api.CreateClient();
        var store = await StoreAsync(api);

        using var before = await client.GetAsync("/api/legal", Ct);
        await AllowOwnAsync(api, Capabilities.Read);
        using var on = await client.GetAsync("/api/legal", Ct);
        await store.ChangeAsync(Seed, c => c.Rows[Capabilities.Read].Own = false, Ct);
        using var off = await client.GetAsync("/api/legal", Ct);

        Assert.Equal(Security.ContentSecurityPolicy, Policy(before));
        Assert.Equal(Security.WithVoice(Security.ContentSecurityPolicy, "api.elevenlabs.io"), Policy(on));
        Assert.Equal(Security.ContentSecurityPolicy, Policy(off));
    }

    [Fact]
    public async Task The_policy_follows_the_page_region()
    {
        var api = Api();
        var client = api.CreateClient();
        await AllowOwnAsync(api, Capabilities.Read);

        using var us = await client.GetAsync("/api/legal", Ct);
        await RegionAsync(api, "eu");
        using var eu = await client.GetAsync("/api/legal", Ct);

        Assert.Equal(Security.WithVoice(Security.ContentSecurityPolicy, "api.elevenlabs.io"), Policy(us));
        Assert.Equal(Security.WithVoice(Security.ContentSecurityPolicy, "api.eu.residency.elevenlabs.io"), Policy(eu));
    }

    [Fact]
    public async Task While_the_database_is_out_the_policy_has_no_voice_host_and_the_response_is_served()
    {
        var api = Api().WithWebHostBuilder(b => b.ConfigureServices(services =>
            services.RemoveAll<ProviderStore>().AddSingleton(sp => new ProviderStore(
                new MongoClient("mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=300").GetDatabase("down"), sp.GetRequiredService<SealingKey>()))));
        _apis.Add(api);

        using var health = await api.CreateClient().GetAsync("/healthz", Ct);

        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        Assert.Equal(Security.ContentSecurityPolicy, Policy(health));
    }

    [Fact]
    public async Task The_privacy_statement_follows_the_page_region_and_retention()
    {
        var api = Api(("Kumbu:Legal:Enabled", "true"));
        await AllowOwnAsync(api, Capabilities.Read);
        await RegionAsync(api, "eu");
        var store = await StoreAsync(api);

        var eu = await PrivacyAsync(api);
        await store.SetCapabilityAsync(Capabilities.Read, c => c.ZeroRetention = true, Ct);
        var zero = await PrivacyAsync(api);

        Assert.Contains("Dictation and reading aloud", eu, StringComparison.Ordinal);
        Assert.Contains("in the EU.", eu, StringComparison.Ordinal);
        Assert.DoesNotContain("zero retention mode", eu, StringComparison.Ordinal);
        Assert.Contains("zero retention mode", zero, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Without_voice_anywhere_the_privacy_statement_is_todays()
    {
        var api = Api(("Kumbu:Legal:Enabled", "true"), ("Kumbu:Voice:ElevenLabsKey", OperatorKey), ("Kumbu:Voice:Byok", "true"));

        var privacy = await PrivacyAsync(api);

        Assert.DoesNotContain("ElevenLabs", privacy, StringComparison.Ordinal);
        Assert.Contains("the browser may connect to this server only", privacy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Locked_voice_ignores_a_page_connection_that_serves()
    {
        var api = Api(("Kumbu:Voice:Enabled", "true"), ("Kumbu:Voice:ElevenLabsKey", OperatorKey));
        await ServeAsync(api, Capabilities.Read);
        await ServeAsync(api, Capabilities.Dictate);
        await RegionAsync(api, "sg");
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        using var speech = await SpeakAsync(user);
        using var token = await TokenAsync(user);
        var info = await InfoAsync(user);

        Assert.Equal(HttpStatusCode.OK, speech.StatusCode);
        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        Assert.All(_elevenLabs.Requests, r => Assert.Equal(OperatorKey, r.Key));
        Assert.All(_elevenLabs.Requests, r => Assert.StartsWith("https://api.elevenlabs.io/", r.Url, StringComparison.Ordinal));
        Assert.Equal(0, await CountAsync(api, "providerUsage"));
        Assert.Equal(40, info["usage"]!["characters"]!.GetValue<long>());
        Assert.Equal((true, true, true), (info["ready"]!.GetValue<bool>(), info["read"]!.GetValue<bool>(), info["dictate"]!.GetValue<bool>()));
        Assert.Null(info["page"]);
        Assert.Equal("api.elevenlabs.io", info["host"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_page_server_key_mints_in_the_page_region_and_charges_two_minutes()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Dictate);
        await RegionAsync(api, "eu");
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        using var token = await TokenAsync(user);
        var info = await InfoAsync(user);

        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        Assert.Equal(120, (await RestClient.JsonAsync(token))["seconds"]!.GetValue<int>());
        var minted = Assert.Single(_elevenLabs.Requests);
        Assert.StartsWith("https://api.eu.residency.elevenlabs.io/", minted.Url, StringComparison.Ordinal);
        Assert.EndsWith("max_session_duration_seconds=120", minted.Url, StringComparison.Ordinal);
        Assert.Equal(ServerKey, minted.Key);
        Assert.Equal(2, info["page"]!["dictate"]!["used"]!.GetValue<long>());
        Assert.Equal("api.eu.residency.elevenlabs.io", info["host"]!.GetValue<string>());
        Assert.Equal(0, await CountAsync(api, "voiceUsage"));
    }

    [Fact]
    public async Task Reading_on_a_page_server_key_charges_what_elevenlabs_says()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Read);
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");
        _elevenLabs.Cost = 37;

        using var speech = await SpeakAsync(user);
        var info = await InfoAsync(user);

        Assert.Equal(HttpStatusCode.OK, speech.StatusCode);
        Assert.Contains("audio_base64", await speech.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        Assert.Equal(ServerKey, Assert.Single(Spoken).Key);
        Assert.Equal(37, info["page"]!["read"]!["used"]!.GetValue<long>());
        var usage = api.Services.GetRequiredService<ProviderUsage>();
        Assert.Equal(37, await usage.PoolUsedAsync(Capabilities.Read, Ct));
        Assert.Equal(0, await CountAsync(api, "voiceUsage"));
    }

    [Fact]
    public async Task Past_the_persons_budget_reading_is_429_voice_quota_with_the_renewal()
    {
        // 2037, as MongoDB's TTL monitor deletes expired sessions by the real clock.
        var api = Api(new FakeTimeProvider(new DateTimeOffset(2037, 3, 31, 23, 0, 0, TimeSpan.Zero)));
        await ServeAsync(api, Capabilities.Read);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Read, c => c.PersonBudget = 50, Ct);
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        using var first = await SpeakAsync(user);
        using var second = await SpeakAsync(user);
        using var third = await SpeakAsync(user);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode); // 40 of 50 used: the block may still go over
        Assert.Equal(HttpStatusCode.TooManyRequests, third.StatusCode);
        var error = await RestClient.JsonAsync(third);
        Assert.Equal("Your reading-aloud budget on this server is used up until 1 April.", error["error"]!.GetValue<string>());
        Assert.Equal("voice-quota", error["code"]!.GetValue<string>());
        Assert.Equal(2, Spoken.Count());
    }

    [Fact]
    public async Task A_legacy_byok_key_works_as_an_own_key_once_the_page_allows_own_keys()
    {
        var api = Api(("Kumbu:Voice:Byok", "true"));
        var user = await RestClient.NewAsync(api);
        await SaveLegacyKeyAsync(user);

        using (var before = await user.GetAsync("/api/voice")) Assert.Equal(HttpStatusCode.NotFound, before.StatusCode);

        await AllowOwnAsync(api, Capabilities.Read);
        using var speech = await SpeakAsync(user);
        var info = await InfoAsync(user);

        Assert.Equal(HttpStatusCode.OK, speech.StatusCode);
        Assert.All(_elevenLabs.Requests, r => Assert.Equal(OwnKey, r.Key));
        Assert.Equal(0, await CountAsync(api, "providerUsage"));
        Assert.Equal(0, await CountAsync(api, "voiceUsage"));
        Assert.Equal((true, true, false, "0002"), (info["byok"]!.GetValue<bool>(), info["read"]!.GetValue<bool>(), info["dictate"]!.GetValue<bool>(), info["last4"]!.GetValue<string>()));
        Assert.Null(info["usage"]);
    }

    [Fact]
    public async Task Own_keys_for_reading_only_leave_dictation_409()
    {
        var api = Api();
        await AllowOwnAsync(api, Capabilities.Read);
        await RegionAsync(api, "eu");
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        using var noKey = await SpeakAsync(user);
        using var saved = await user.SendAsync(HttpMethod.Put, "/api/voice/key", new { key = OwnKey });
        using var spoken = await SpeakAsync(user);
        using var refused = await TokenAsync(user);

        Assert.Equal(HttpStatusCode.Conflict, noKey.StatusCode);
        Assert.Equal(VoiceApi.NoKeySentence, await RestClient.ErrorAsync(noKey));
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.StartsWith("https://api.eu.residency.elevenlabs.io/v1/single-use-token/", _elevenLabs.Requests[0].Url, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.OK, spoken.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal("Your server doesn't offer dictation to you; ask its admin.", await RestClient.ErrorAsync(refused));

        // A server key that serves them for dictation does; reading stays on their own key, uncharged.
        await ServeAsync(api, Capabilities.Dictate);
        await ServeAsync(api, Capabilities.Read);
        using var token = await TokenAsync(user);
        using var again = await SpeakAsync(user);

        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        Assert.Equal(ServerKey, _elevenLabs.Requests.Last(r => r.Url.Contains("/single-use-token/", StringComparison.Ordinal)).Key);
        Assert.All(Spoken, r => Assert.Equal(OwnKey, r.Key));
        Assert.Equal(0, await api.Services.GetRequiredService<ProviderUsage>().PoolUsedAsync(Capabilities.Read, Ct));
    }

    [Fact]
    public async Task Info_tells_per_capability_server_own_and_budget()
    {
        var api = Api();
        var store = await StoreAsync(api);
        await ServeAsync(api, Capabilities.Read);
        await ServeAsync(api, Capabilities.Dictate);
        await AllowOwnAsync(api, Capabilities.Dictate);
        await RegionAsync(api, "sg");
        await store.SetCapabilityAsync(Capabilities.Read, c => { c.PersonBudget = 1000; c.Model = "eleven_page_tts"; c.DefaultVoice = "premade1"; c.ZeroRetention = true; }, Ct);
        await store.SetCapabilityAsync(Capabilities.Dictate, c => { c.Model = "scribe_page"; c.ZeroRetention = true; }, Ct);
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");
        using (var speech = await SpeakAsync(user)) Assert.Equal(HttpStatusCode.OK, speech.StatusCode);
        using (var token = await TokenAsync(user)) Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        // 170 seconds are two whole minutes used: a session of 50 seconds is still granted.
        await api.Services.GetRequiredService<ProviderUsage>().AddAsync(user.User.Id, Capabilities.Dictate, 50, Ct);

        var info = await InfoAsync(user);

        var read = info["page"]!["read"]!;
        var dictate = info["page"]!["dictate"]!;
        Assert.Equal((true, false, 40L, 1000L), (read["server"]!.GetValue<bool>(), read["own"]!.GetValue<bool>(), read["used"]!.GetValue<long>(), read["allowed"]!.GetValue<long>()));
        Assert.Equal((true, true, 2L), (dictate["server"]!.GetValue<bool>(), dictate["own"]!.GetValue<bool>(), dictate["used"]!.GetValue<long>()));
        Assert.Null(dictate["allowed"]);
        Assert.Equal((true, true, true, true), (info["ready"]!.GetValue<bool>(), info["read"]!.GetValue<bool>(), info["dictate"]!.GetValue<bool>(), info["byok"]!.GetValue<bool>()));
        Assert.Equal(("api.sg.residency.elevenlabs.io", "sg", true), (info["host"]!.GetValue<string>(), info["region"]!.GetValue<string>(), info["zeroRetention"]!.GetValue<bool>()));
        Assert.Equal(("eleven_page_tts", "scribe_page", "premade1"), (info["ttsModel"]!.GetValue<string>(), info["sttModel"]!.GetValue<string>(), info["defaultVoice"]!.GetValue<string>()));
        Assert.Null(info["usage"]);
        Assert.Null(info["last4"]);
        Assert.StartsWith("https://api.sg.residency.elevenlabs.io/v1/text-to-speech/premade1/", Assert.Single(Spoken).Url, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_person_not_picked_gets_read_false_on_a_pick_row()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Read, "pick");
        await ServeAsync(api, Capabilities.Dictate);
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        var info = await InfoAsync(user);
        using var refused = await SpeakAsync(user);
        using var voices = await user.GetAsync("/api/voice/voices");

        Assert.Equal((true, false, true), (info["ready"]!.GetValue<bool>(), info["read"]!.GetValue<bool>(), info["dictate"]!.GetValue<bool>()));
        Assert.Equal((false, false), (info["page"]!["read"]!["server"]!.GetValue<bool>(), info["page"]!["read"]!["own"]!.GetValue<bool>()));
        Assert.Null(info["page"]!["read"]!["used"]);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal("Your server doesn't offer reading aloud to you; ask its admin.", await RestClient.ErrorAsync(refused));
        Assert.Equal(HttpStatusCode.Conflict, voices.StatusCode);
        Assert.Empty(_elevenLabs.Requests);

        await Users(api).UpdateOneAsync(u => u.Id == user.User.Id, Builders<UserDocument>.Update.Set(u => u.ProviderPicks, [Capabilities.Read]), cancellationToken: Ct);
        var picked = await InfoAsync(user);
        using var spoken = await SpeakAsync(user);

        Assert.True(picked["read"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.OK, spoken.StatusCode);
    }

    [Fact]
    public async Task The_juvenile_rule_holds_on_a_page_server_key()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Read);
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        using var voices = await user.GetAsync("/api/voice/voices");
        var list = await RestClient.JsonAsync(voices);
        using var kid = await SpeakAsync(user, "kid1");
        using var sample = await user.SendAsync(HttpMethod.Post, "/api/voice/sample", new { voice = "teen1", language = "en" });

        Assert.Equal(["own1", "premade1"], list["voices"]!.AsArray().Select(v => v!["id"]!.GetValue<string>()));
        Assert.Equal(2, list["hidden"]!.GetValue<int>());
        Assert.Equal(HttpStatusCode.BadRequest, kid.StatusCode);
        Assert.Equal(VoiceApi.VoiceRefusedSentence, await RestClient.ErrorAsync(kid));
        Assert.Equal(HttpStatusCode.BadRequest, sample.StatusCode);
        Assert.Empty(Spoken);
    }

    [Fact]
    public async Task A_refused_page_server_key_says_to_ask_the_admin()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Read, key: "sk_revoked_page_key_0009");
        await ServeAsync(api, Capabilities.Dictate, key: "sk_revoked_page_key_0009");
        var user = await (await RestClient.NewAsync(api)).ToldAsync("elevenlabs");

        using var speech = await SpeakAsync(user);
        using var token = await TokenAsync(user);

        Assert.Equal(HttpStatusCode.BadGateway, speech.StatusCode);
        Assert.Equal(VoiceApi.PageKeyRefusedSentence, await RestClient.ErrorAsync(speech));
        Assert.Equal(HttpStatusCode.BadGateway, token.StatusCode);
        Assert.Equal(VoiceApi.PageKeyRefusedSentence, await RestClient.ErrorAsync(token));
    }

    [Fact]
    public async Task The_voice_list_is_kept_per_key_and_region()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Read);
        var user = await RestClient.NewAsync(api);

        using (var first = await user.GetAsync("/api/voice/voices")) Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        using (var kept = await user.GetAsync("/api/voice/voices")) Assert.Equal(HttpStatusCode.OK, kept.StatusCode);
        await RegionAsync(api, "eu");
        using (var moved = await user.GetAsync("/api/voice/voices")) Assert.Equal(HttpStatusCode.OK, moved.StatusCode);

        Assert.Equal(["https://api.elevenlabs.io/", "https://api.eu.residency.elevenlabs.io/"], _elevenLabs.Requests.Select(r => r.Url[..(r.Url.IndexOf("/v", 8, StringComparison.Ordinal) + 1)]));
    }

    [Fact]
    public async Task A_sample_is_charged_to_the_page_budget_and_kept_per_model()
    {
        var api = Api();
        await ServeAsync(api, Capabilities.Read);
        var user = await RestClient.NewAsync(api);

        using (var first = await user.SendAsync(HttpMethod.Post, "/api/voice/sample", new { voice = "premade1", language = "de" })) Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        using (var kept = await user.SendAsync(HttpMethod.Post, "/api/voice/sample", new { voice = "premade1", language = "de" })) Assert.Equal(HttpStatusCode.OK, kept.StatusCode);
        await (await StoreAsync(api)).SetCapabilityAsync(Capabilities.Read, c => c.Model = "eleven_other", Ct);
        using (var remade = await user.SendAsync(HttpMethod.Post, "/api/voice/sample", new { voice = "premade1", language = "de" })) Assert.Equal(HttpStatusCode.OK, remade.StatusCode);

        Assert.Equal(2, Spoken.Count());
        Assert.Equal(80, (await InfoAsync(user))["page"]!["read"]!["used"]!.GetValue<long>());
        Assert.Equal(0, await CountAsync(api, "voiceUsage"));
    }
}
