// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Kumbu.Server.Api;
using Kumbu.Server.Legal;
using Kumbu.Server.Voice;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>Voice (voice spec, ADR 0099): off unless switched on, single-use tokens minted with the operator's key or the
/// person's own sealed one, the policy's one host, the privacy statement's section.</summary>
[Collection("app")]
public sealed class VoiceApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string OperatorKey = "sk_operator_key_0001";
    private const string OwnKey = "sk_own_key_of_anna_0002";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly FakeElevenLabs _elevenLabs = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>ElevenLabs as the server sees it: a token for a known key, 401 for any other, the voices of an account.</summary>
    private sealed class FakeElevenLabs : HttpMessageHandler
    {
        public List<(string Url, string? Key)> Requests { get; } = [];

        public bool Down { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var key = request.Headers.TryGetValues("xi-api-key", out var values) ? values.Single() : null;
            lock (Requests) Requests.Add((request.RequestUri!.ToString(), key));
            if (Down) throw new HttpRequestException("down");
            if (key is not (OperatorKey or OwnKey)) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
            var json = request.RequestUri!.AbsolutePath.StartsWith("/v1/single-use-token/", StringComparison.Ordinal)
                ? """{"token":"sutkn_test"}"""
                : """{"voices":[{"voice_id":"premade1","name":"Roger","category":"premade","labels":{"language":"en"}},{"voice_id":"own1","name":"Mine","category":"cloned"},{"voice_id":"bad id/..","name":"Broken"}]}""";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") });
        }
    }

    private WebApplicationFactory<Program> Api(params (string Key, string Value)[] settings)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            foreach (var (key, value) in settings) b.UseSetting(key, value);
            b.ConfigureServices(services => services.AddHttpClient(ElevenLabs.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => _elevenLabs));
        });
        _apis.Add(api);
        return api;
    }

    private WebApplicationFactory<Program> Operator(params (string Key, string Value)[] more) =>
        Api([("Kumbu:Voice:Enabled", "true"), ("Kumbu:Voice:ElevenLabsKey", OperatorKey), .. more]);

    private WebApplicationFactory<Program> Byok(params (string Key, string Value)[] more) =>
        Api([("Kumbu:Voice:Enabled", "true"), ("Kumbu:Voice:Byok", "true"), .. more]);

    private static Task<HttpResponseMessage> TokenAsync(RestClient user, string kind = "reading", string? bearer = null) =>
        user.SendAsync(HttpMethod.Post, "/api/voice/token", new { kind }, bearer);

    private static Task<HttpResponseMessage> SaveKeyAsync(RestClient user, string key) => user.SendAsync(HttpMethod.Put, "/api/voice/key", new { key });

    private static string Policy(HttpResponseMessage response) => Assert.Single(response.Headers.GetValues("Content-Security-Policy"));

    [Fact]
    public async Task Off_by_default_nothing_of_voice_exists()
    {
        var api = Api(("Kumbu:Voice:ElevenLabsKey", OperatorKey));
        var user = await RestClient.NewAsync(api);

        using var info = await user.GetAsync("/api/voice");
        using var token = await TokenAsync(user);

        Assert.Equal(HttpStatusCode.NotFound, info.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, token.StatusCode);
        Assert.Equal(Security.ContentSecurityPolicy, Policy(info));
        Assert.Empty(_elevenLabs.Requests);
    }

    [Fact]
    public async Task Switched_on_without_any_key_it_is_still_off()
    {
        var user = await RestClient.NewAsync(Api(("Kumbu:Voice:Enabled", "true")));

        using var info = await user.GetAsync("/api/voice");

        Assert.Equal(HttpStatusCode.NotFound, info.StatusCode);
        Assert.Equal(Security.ContentSecurityPolicy, Policy(info));
    }

    [Fact]
    public async Task With_the_operators_key_everyone_gets_tokens_and_nobody_brings_a_key()
    {
        var user = await RestClient.NewAsync(Operator(("Kumbu:Voice:Byok", "true")));

        using var info = await user.GetAsync("/api/voice");
        var view = await RestClient.JsonAsync(info);
        using var reading = await TokenAsync(user);
        using var dictation = await TokenAsync(user, "dictation");
        using var own = await SaveKeyAsync(user, OwnKey);

        Assert.Equal(HttpStatusCode.OK, info.StatusCode);
        Assert.Equal(("api.elevenlabs.io", false, true), (view["host"]!.GetValue<string>(), view["byok"]!.GetValue<bool>(), view["ready"]!.GetValue<bool>()));
        Assert.Equal(("eleven_v4_turbo", "scribe_v3_live"), (view["ttsModel"]!.GetValue<string>(), view["sttModel"]!.GetValue<string>()));
        Assert.Equal("sutkn_test", (await RestClient.JsonAsync(reading))["token"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.OK, dictation.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, own.StatusCode);
        Assert.Equal(
            ["https://api.elevenlabs.io/v1/single-use-token/tts_websocket", "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe?max_session_duration_seconds=600"],
            _elevenLabs.Requests.Select(r => r.Url));
        Assert.All(_elevenLabs.Requests, r => Assert.Equal(OperatorKey, r.Key));
        Assert.DoesNotContain(OperatorKey, await info.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
    }

    [Fact]
    public async Task On_the_policy_allows_the_regions_socket_host_and_nothing_else()
    {
        var user = await RestClient.NewAsync(Operator(("Kumbu:Voice:Region", "eu")));

        using var info = await user.GetAsync("/api/voice");
        using var token = await TokenAsync(user);

        Assert.Equal(Security.WithVoice(Security.ContentSecurityPolicy, "api.eu.residency.elevenlabs.io"), Policy(info));
        Assert.Contains("connect-src 'self' wss://api.eu.residency.elevenlabs.io;", Policy(info), StringComparison.Ordinal);
        Assert.Equal("api.eu.residency.elevenlabs.io", (await RestClient.JsonAsync(info))["host"]!.GetValue<string>());
        Assert.StartsWith("https://api.eu.residency.elevenlabs.io/", Assert.Single(_elevenLabs.Requests).Url, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_unknown_kind_is_refused()
    {
        var user = await RestClient.NewAsync(Operator());

        using var token = await TokenAsync(user, "shout");

        Assert.Equal(HttpStatusCode.BadRequest, token.StatusCode);
        Assert.Empty(_elevenLabs.Requests);
    }

    [Fact]
    public async Task Only_a_persons_session_mints_never_an_agent()
    {
        var user = await RestClient.NewAsync(Operator());
        var agent = await user.KeyAsync("agent", Kumbu.Server.Accounts.KeyRight.Write);

        using var token = await TokenAsync(user, bearer: agent);

        Assert.Equal(HttpStatusCode.Forbidden, token.StatusCode);
        Assert.Empty(_elevenLabs.Requests);
    }

    [Fact]
    public async Task Tokens_are_rationed_per_person()
    {
        var user = await RestClient.NewAsync(Operator());

        for (var i = 0; i < AccountLimits.VoiceTokensPerUser; i++)
        {
            using var ok = await TokenAsync(user);
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        }
        using var refused = await TokenAsync(user);

        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
    }

    [Fact]
    public async Task Without_a_key_of_their_own_a_person_gets_no_token_until_they_save_one()
    {
        var user = await RestClient.NewAsync(Byok());

        var before = await RestClient.JsonAsync(await user.GetAsync("/api/voice"));
        using var none = await TokenAsync(user);
        using var refused = await SaveKeyAsync(user, "sk_not_a_real_key");
        using var malformed = await SaveKeyAsync(user, "with space key");
        using var saved = await SaveKeyAsync(user, OwnKey);
        using var token = await TokenAsync(user);

        Assert.Equal((true, false), (before["byok"]!.GetValue<bool>(), before["ready"]!.GetValue<bool>()));
        Assert.Equal(HttpStatusCode.Conflict, none.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var after = await RestClient.JsonAsync(saved);
        Assert.Equal((true, "0002"), (after["ready"]!.GetValue<bool>(), after["last4"]!.GetValue<string>()));
        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        Assert.Equal(OwnKey, _elevenLabs.Requests[^1].Key);
    }

    [Fact]
    public async Task The_own_key_is_sealed_and_removable()
    {
        var api = Byok();
        var user = await RestClient.NewAsync(api);
        using (var saved = await SaveKeyAsync(user, OwnKey)) Assert.Equal(HttpStatusCode.OK, saved.StatusCode);

        var stored = await api.Services.GetRequiredService<IMongoDatabase>().GetCollection<Kumbu.Server.Accounts.UserDocument>("users")
            .Find(u => u.Id == user.User.Id).Project(u => u.VoiceKey).FirstAsync(Ct);
        Assert.NotNull(stored);
        Assert.DoesNotContain(OwnKey, Encoding.UTF8.GetString(stored), StringComparison.Ordinal);
        Assert.Equal(OwnKey, VoiceKeys.Open(user.User.Id, user.UserKey, stored, out _));

        using var removed = await user.SendAsync(HttpMethod.Delete, "/api/voice/key");
        using var token = await TokenAsync(user);

        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, token.StatusCode);
    }

    [Fact]
    public async Task Re_encrypting_seals_the_own_key_again()
    {
        var user = await RestClient.NewAsync(Byok());
        using (var saved = await SaveKeyAsync(user, OwnKey)) Assert.Equal(HttpStatusCode.OK, saved.StatusCode);

        using (var reencrypted = await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        var newKey = (await user.Api.Services.GetRequiredService<Kumbu.Server.Accounts.Sessions>().ResolveAsync(user.Session, Ct, touch: false))!.Value.UserKey;
        var stored = await user.Api.Services.GetRequiredService<IMongoDatabase>().GetCollection<Kumbu.Server.Accounts.UserDocument>("users")
            .Find(u => u.Id == user.User.Id).Project(u => u.VoiceKey).FirstAsync(Ct);
        Assert.Null(VoiceKeys.Open(user.User.Id, user.UserKey, stored, out _));
        Assert.Equal(OwnKey, VoiceKeys.Open(user.User.Id, newKey, stored, out _));
        using var token = await TokenAsync(user);
        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
    }

    [Fact]
    public async Task A_refused_key_says_whose_it_was_and_an_unreachable_elevenlabs_is_503()
    {
        var user = await RestClient.NewAsync(Api(("Kumbu:Voice:Enabled", "true"), ("Kumbu:Voice:ElevenLabsKey", "sk_revoked_key_0009")));

        using var refused = await TokenAsync(user);
        _elevenLabs.Down = true;
        using var down = await TokenAsync(user);

        Assert.Equal(HttpStatusCode.BadGateway, refused.StatusCode);
        Assert.Equal(VoiceApi.OperatorKeyRefusedSentence, await RestClient.ErrorAsync(refused));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, down.StatusCode);
    }

    [Fact]
    public async Task The_voices_are_listed_own_first_without_malformed_ids()
    {
        var user = await RestClient.NewAsync(Operator());

        using var response = await user.GetAsync("/api/voice/voices");
        var voices = (await RestClient.JsonAsync(response)).AsArray();
        using var again = await user.GetAsync("/api/voice/voices");

        Assert.Equal(["own1", "premade1"], voices.Select(v => v!["id"]!.GetValue<string>()));
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        Assert.Single(_elevenLabs.Requests); // kept for ten minutes
    }

    [Fact]
    public void The_privacy_statement_tells_of_voice_only_while_it_is_on()
    {
        static string Render(params (string Key, string Value)[] settings)
        {
            var options = new KumbuOptions();
            foreach (var (key, value) in settings)
            {
                switch (key)
                {
                    case "enabled": options.Voice.Enabled = true; break;
                    case "key": options.Voice.ElevenLabsKey = value; break;
                    case "region": options.Voice.Region = value; break;
                    case "zero": options.Voice.ZeroRetention = true; break;
                }
            }
            using var stream = typeof(LegalTexts).Assembly.GetManifestResourceStream("Kumbu.Server.Legal.privacy.en.md")!;
            return LegalTexts.Render(new StreamReader(stream).ReadToEnd().Replace("\r\n", "\n", StringComparison.Ordinal), options);
        }

        var off = Render();
        var on = Render(("enabled", ""), ("key", OperatorKey), ("region", "eu"), ("zero", ""));

        Assert.DoesNotContain("ElevenLabs", off, StringComparison.Ordinal);
        Assert.Contains("the browser may connect to this server only", off, StringComparison.Ordinal);
        Assert.Contains("Dictation and reading aloud", on, StringComparison.Ordinal);
        Assert.Contains("in the EU.", on, StringComparison.Ordinal);
        Assert.Contains("zero retention mode", on, StringComparison.Ordinal);
        Assert.DoesNotContain("mainly in the USA", on, StringComparison.Ordinal);
        Assert.DoesNotContain("may connect to this server only", on, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Every_language_tells_of_voice()
    {
        using var web = app.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Legal:Enabled", "true");
            b.UseSetting("Kumbu:Voice:Enabled", "true");
            b.UseSetting("Kumbu:Voice:ElevenLabsKey", OperatorKey);
        });

        foreach (var language in LegalTexts.Languages)
        {
            using var response = await web.CreateClient().GetAsync($"/api/legal?lang={language}", Ct);
            var privacy = (await response.Content.ReadFromJsonAsync<LegalView>(Ct))!.Privacy;
            Assert.True(privacy.Split("ElevenLabs").Length - 1 >= 3, language);
            Assert.DoesNotContain("<!--", privacy, StringComparison.Ordinal);
        }
    }
}
