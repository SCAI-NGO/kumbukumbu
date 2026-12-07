// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.OAuth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;

namespace Kumbu.Server.Tests.Curl;

/// <summary><c>curl</c> over MCP, as the server wires it: the fetcher only with the switch on, and only for a caller that
/// may fetch (named sources and curl design §3.4). An API key or a connection may not until it is allowed.</summary>
[Collection("app")]
public sealed class FetcherAppTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Callback = "https://claude.test/cb";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private WebApplicationFactory<Program> Api(bool curl)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", curl ? "true" : "false");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static async Task<CallToolResult> ShAsync(WebApplicationFactory<Program> host, string endpoint, string token, string command)
    {
        var transport = new HttpClientTransport(
            new HttpClientTransportOptions
            {
                Endpoint = new Uri(host.Server.BaseAddress, endpoint),
                AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = $"Bearer {token}" },
            },
            host.CreateClient(),
            NullLoggerFactory.Instance,
            ownsHttpClient: false);
        await using var client = await McpClient.CreateAsync(transport, cancellationToken: Ct);
        return await client.CallToolAsync("sh", new Dictionary<string, object?> { ["command"] = command }, cancellationToken: Ct);
    }

    private static string Text(CallToolResult result) => Assert.IsType<TextContentBlock>(Assert.Single(result.Content)).Text;

    [Fact]
    public async Task An_api_key_may_not_fetch_and_is_told_where_to_allow_it()
    {
        var api = Api(curl: true);
        var user = await RestClient.NewAsync(api);
        var key = await user.KeyAsync("agent", KeyRight.Write);
        var id = (await api.Services.GetRequiredService<ApiKeys>().ListAsync(user.User, user.UserKey, Ct)).Single().Id;

        var result = await ShAsync(api, "mcp", key, "curl https://grafana.example.com/api/health");

        Assert.True(result.IsError);
        Assert.Equal($"This app may not fetch from the web. Allow it to fetch from grafana.example.com: https://kumbu.test/settings/fetching?app=key-{id}&add=grafana.example.com&path=%2Fapi%2F", Text(result));
    }

    [Fact]
    public async Task A_connection_may_not_fetch_and_is_told_where_to_allow_it()
    {
        var api = Api(curl: true);
        var user = await RestClient.NewAsync(api);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/connections", new { name = "claude", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        var flow = await OAuthFlow.StartAsync(api, user, id, await OAuthFlow.RegisterAsync(api, Callback), Callback);
        await flow.AllowAsync();
        using var token = await flow.TokenAsync();
        var access = (await RestClient.JsonAsync(token))["access_token"]!.GetValue<string>();

        var result = await ShAsync(api, $"mcp/c/{id}", access, "curl https://grafana.example.com/api/health");

        Assert.True(result.IsError);
        Assert.Equal($"This app may not fetch from the web. Allow it to fetch from grafana.example.com: https://kumbu.test/settings/fetching?app=app-{id}&add=grafana.example.com&path=%2Fapi%2F", Text(result));
    }

    [Fact]
    public async Task Without_the_switch_curl_says_it_is_off()
    {
        var api = Api(curl: false);
        var user = await RestClient.NewAsync(api);
        var key = await user.KeyAsync("agent", KeyRight.Write);

        var result = await ShAsync(api, "mcp", key, "curl https://grafana.example.com/api/health");

        Assert.Equal("curl is switched off on this server", Text(result));
    }
}
