// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Kumbu.Core.Curl;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Tests.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>"May fetch from the web" (named sources and curl design §3.4): a plain flag per API key and connection, off
/// by default, switched in Access at any time without connecting again; never for a device; a session may always fetch.
/// An app without it is told where its row in Access is.</summary>
[Collection("app")]
public sealed class MayFetchTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Callback = "https://claude.test/cb";
    private const string Health = "curl https://grafana.example.com/api/health";
    private const string NotAmongSites = "curl: grafana.example.com isn't among the sites you let your agents fetch from.";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    /// <summary>The time of the timed host, starting at the real time in whole seconds (MongoDB keeps milliseconds).</summary>
    private readonly FakeTimeProvider _time = new(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));

    private WebApplicationFactory<Program> Api(bool curl = true, bool timed = false)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", curl ? "true" : "false");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
            if (timed)
            {
                b.ConfigureServices(s =>
                {
                    s.RemoveAll<TimeProvider>();
                    s.AddSingleton<TimeProvider>(_time);
                });
            }
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static async Task<(string Key, string Id)> NewKeyAsync(RestClient user, bool? mayFetch = null)
    {
        object body = mayFetch is { } may
            ? new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "write" }, mayFetch = may }
            : new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "write" } };
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", body);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await RestClient.JsonAsync(created);
        return (json["key"]!.GetValue<string>(), json["apiKey"]!["id"]!.GetValue<string>());
    }

    private static async Task<JsonNode> RowAsync(RestClient user, string path, string id)
    {
        using var list = await user.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        return (await RestClient.JsonAsync(list)).AsArray().Single(k => k!["id"]!.GetValue<string>() == id)!;
    }

    private static Task<HttpResponseMessage> SwitchAsync(RestClient user, string path, bool mayFetch) =>
        user.SendAsync(HttpMethod.Put, path, new { mayFetch });

    private static async Task<string> NewConnectionAsync(RestClient user)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/connections", new { name = "claude", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
    }

    private static async Task<string> AccessTokenAsync(WebApplicationFactory<Program> api, RestClient user, string id)
    {
        var flow = await OAuthFlow.StartAsync(api, user, id, await OAuthFlow.RegisterAsync(api, Callback), Callback);
        await flow.AllowAsync();
        using var token = await flow.TokenAsync();
        return (await RestClient.JsonAsync(token))["access_token"]!.GetValue<string>();
    }

    private static async Task<string> ConnectionShAsync(WebApplicationFactory<Program> api, string id, string token, string command)
    {
        var transport = new ModelContextProtocol.Client.HttpClientTransport(
            new ModelContextProtocol.Client.HttpClientTransportOptions
            {
                Endpoint = new Uri(api.Server.BaseAddress, $"mcp/c/{id}"),
                AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = $"Bearer {token}" },
            },
            api.CreateClient(),
            Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance,
            ownsHttpClient: false);
        await using var client = await ModelContextProtocol.Client.McpClient.CreateAsync(transport, cancellationToken: Ct);
        var result = await client.CallToolAsync("sh", new Dictionary<string, object?> { ["command"] = command }, cancellationToken: Ct);
        return Assert.IsType<ModelContextProtocol.Protocol.TextContentBlock>(Assert.Single(result.Content)).Text;
    }

    [Fact]
    public async Task A_key_may_not_fetch_by_default_and_is_sent_to_its_own_row()
    {
        var user = await RestClient.NewAsync(Api());
        var (key, id) = await NewKeyAsync(user);

        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
        var (isError, text) = await user.ShAsync(Health, key);

        Assert.True(isError);
        Assert.Equal($"This app may not fetch from the web. Allow it to fetch from grafana.example.com: https://kumbu.test/settings/fetching?app=key-{id}&add=grafana.example.com&path=%2Fapi%2F", text);
    }

    [Fact]
    public async Task A_key_switched_on_fetches_and_switched_off_stops_at_the_next_fetch_without_a_new_key()
    {
        var user = await RestClient.NewAsync(Api());
        var (key, id) = await NewKeyAsync(user);

        using (var on = await SwitchAsync(user, $"/api/keys/{id}/fetch", true)) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        Assert.True((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
        // Past the permission: the site isn't one she allowed, which is the next refusal.
        Assert.StartsWith(NotAmongSites, (await user.ShAsync(Health, key)).Text, StringComparison.Ordinal);

        using (var off = await SwitchAsync(user, $"/api/keys/{id}/fetch", false)) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.StartsWith("This app may not fetch from the web.", (await user.ShAsync(Health, key)).Text, StringComparison.Ordinal);
    }

    /// <summary>With curl off the app hides the switch, so an "on" is no one's choice (audit 0.8.0, L8-17).</summary>
    [Fact]
    public async Task With_curl_off_the_switch_can_not_be_turned_on()
    {
        var user = await RestClient.NewAsync(Api(curl: false));
        var (_, id) = await NewKeyAsync(user, mayFetch: true);

        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
        using (var refused = await SwitchAsync(user, $"/api/keys/{id}/fetch", true)) Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
        using (var off = await SwitchAsync(user, $"/api/keys/{id}/fetch", false)) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_key_can_be_made_with_the_switch_on()
    {
        var user = await RestClient.NewAsync(Api());
        var (key, id) = await NewKeyAsync(user, mayFetch: true);

        Assert.True((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
        Assert.StartsWith(NotAmongSites, (await user.ShAsync(Health, key)).Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_device_key_can_not_be_allowed_and_a_flag_planted_on_it_counts_for_nothing()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        var device = await user.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);
        var id = (await api.Services.GetRequiredService<ApiKeys>().ListAsync(user.User, user.UserKey, Ct)).Single(k => k.Kind == ApiKeyKind.Device).Id;

        using (var refused = await SwitchAsync(user, $"/api/keys/{id}/fetch", true)) Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());

        await api.Services.GetRequiredService<IMongoDatabase>().GetCollection<ApiKeyDocument>(ApiKeys.CollectionName)
            .UpdateOneAsync(k => k.Id == id, Builders<ApiKeyDocument>.Update.Set(k => k.MayFetch, true), cancellationToken: Ct);

        // Not shown as allowed, and /mcp, where curl is, refuses the key before anything of it counts.
        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
        using var refusedThere = await user.SendAsync(HttpMethod.Post, "/mcp", new { jsonrpc = "2.0", id = 1, method = "tools/list" }, device);
        Assert.Equal(HttpStatusCode.Forbidden, refusedThere.StatusCode);
    }

    [Fact]
    public async Task Another_persons_key_can_not_be_switched()
    {
        var api = Api();
        var owner = await RestClient.NewAsync(api);
        var other = await RestClient.NewAsync(api);
        var (_, id) = await NewKeyAsync(owner);

        using var refused = await SwitchAsync(other, $"/api/keys/{id}/fetch", true);

        Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
        Assert.False((await RowAsync(owner, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_connection_is_switched_without_connecting_again()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        var id = await NewConnectionAsync(user);
        var token = await AccessTokenAsync(api, user, id);

        Assert.False((await RowAsync(user, "/api/connections", id))["mayFetch"]!.GetValue<bool>());
        Assert.Equal(
            $"This app may not fetch from the web. Allow it to fetch from grafana.example.com: https://kumbu.test/settings/fetching?app=app-{id}&add=grafana.example.com&path=%2Fapi%2F", await ConnectionShAsync(api, id, token, Health));

        using (var on = await SwitchAsync(user, $"/api/connections/{id}/fetch", true)) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        Assert.True((await RowAsync(user, "/api/connections", id))["mayFetch"]!.GetValue<bool>());
        Assert.StartsWith(NotAmongSites, await ConnectionShAsync(api, id, token, Health), StringComparison.Ordinal);

        using (var off = await SwitchAsync(user, $"/api/connections/{id}/fetch", false)) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.StartsWith("This app may not fetch from the web.", await ConnectionShAsync(api, id, token, Health), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_consent_page_shows_the_switch_off_and_allows_with_it()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        var id = await NewConnectionAsync(user);
        var flow = await OAuthFlow.StartAsync(api, user, id, await OAuthFlow.RegisterAsync(api, Callback), Callback);

        Assert.False((await flow.ConsentAsync()).Connection!.MayFetch);
        using var decided = await user.SendAsync(HttpMethod.Post, $"/api/oauth/requests/{flow.RequestId}/decision", new { allow = true, mayFetch = true });

        Assert.Equal(HttpStatusCode.OK, decided.StatusCode);
        Assert.True((await RowAsync(user, "/api/connections", id))["mayFetch"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Switching_on_needs_the_password_window_and_switching_off_does_not()
    {
        var api = Api(timed: true);
        var user = await RestClient.NewAsync(api, remember: true);
        var (_, id) = await NewKeyAsync(user, mayFetch: true);
        var connection = await NewConnectionAsync(user);
        using (var on = await SwitchAsync(user, $"/api/connections/{connection}/fetch", true)) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        _time.Advance(TimeSpan.FromMinutes(31));

        using (var off = await SwitchAsync(user, $"/api/keys/{id}/fetch", false)) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        using (var off = await SwitchAsync(user, $"/api/connections/{connection}/fetch", false)) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        using var keyOn = await SwitchAsync(user, $"/api/keys/{id}/fetch", true);
        using var connectionOn = await SwitchAsync(user, $"/api/connections/{connection}/fetch", true);

        Assert.Equal(HttpStatusCode.Unauthorized, keyOn.StatusCode);
        Assert.Equal("password-required", (await RestClient.JsonAsync(keyOn))["type"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Unauthorized, connectionOn.StatusCode);
        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
        Assert.False((await RowAsync(user, "/api/connections", connection))["mayFetch"]!.GetValue<bool>());
    }

    [Fact]
    public async Task An_api_key_can_not_switch_itself_on()
    {
        var user = await RestClient.NewAsync(Api());
        var (key, id) = await NewKeyAsync(user);

        using var refused = await user.SendAsync(HttpMethod.Put, $"/api/keys/{id}/fetch", new { mayFetch = true }, bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.False((await RowAsync(user, "/api/keys", id))["mayFetch"]!.GetValue<bool>());
    }

    [Fact]
    public async Task The_session_may_always_fetch()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        using var scope = api.Services.CreateScope();
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, scope.ServiceProvider.GetRequiredService<VaultCatalog>());
        var fetcher = ActivatorUtilities.CreateInstance<Fetcher>(scope.ServiceProvider, caller);

        var result = await fetcher.FetchAsync(new FetchRequest(new Uri("https://grafana.example.com/api/health"), null, null), Ct);

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task The_session_says_whether_curl_is_on(bool curl)
    {
        var user = await RestClient.NewAsync(Api(curl));

        using var session = await user.GetAsync("/api/session");

        Assert.Equal(curl, (await RestClient.JsonAsync(session))["curlEnabled"]!.GetValue<bool>());
    }
}
