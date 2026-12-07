// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.OAuth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>A person's fetch sites over REST (named sources and curl design §3, §6.1): session only, header values
/// write-only, and only with curl switched on.</summary>
[Collection("app")]
public sealed class FetchSitesApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Token = "glsa_secret-token-value-3f2a";
    private const string Callback = "https://claude.test/cb";
    private const string Route = "/api/account/fetch-sites";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly string _curlKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private readonly CapturedLog _log = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private WebApplicationFactory<Program> Api(bool curl = true, bool anyHost = false, string? curlKey = null)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", curl ? "true" : "false");
            b.UseSetting("Kumbu:Curl:AnyHost", anyHost ? "true" : "false");
            b.UseSetting("Kumbu:Curl:Key", curlKey ?? _curlKey);
            b.ConfigureLogging(l => l.AddProvider(_log));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static object Grafana => new
    {
        hosts = new[] { "grafana.example.com" },
        prefixes = new[] { "/api/" },
        label = "Grafana",
        headers = new[] { new { name = "Authorization", prefix = "Bearer", value = Token } },
    };

    private static async Task<JsonNode> ListAsync(RestClient user)
    {
        using var response = await user.GetAsync(Route);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task<JsonNode> AddAsync(RestClient user, object site)
    {
        using var response = await user.SendAsync(HttpMethod.Post, Route, site);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    [Fact]
    public async Task A_site_is_added_listed_edited_and_removed()
    {
        var user = await RestClient.NewAsync(Api());

        var added = await AddAsync(user, Grafana);

        var id = added["id"]!.GetValue<string>();
        var header = added["headers"]![0]!;
        Assert.Equal(("Authorization", "Bearer", "3f2a"), (header["name"]!.GetValue<string>(), header["prefix"]!.GetValue<string>(), header["lastFour"]!.GetValue<string>()));
        Assert.Null(header["value"]);
        var list = await ListAsync(user);
        Assert.False(list["unopenable"]!.GetValue<bool>());
        Assert.False(list["anyHostOffered"]!.GetValue<bool>());
        var site = Assert.Single(list["sites"]!.AsArray())!;
        Assert.Equal((id, "grafana.example.com", "/api/", "Grafana"), (site["id"]!.GetValue<string>(), site["hosts"]![0]!.GetValue<string>(), site["prefixes"]![0]!.GetValue<string>(), site["label"]!.GetValue<string>()));
        Assert.NotNull(site["createdAt"]);

        using (var edited = await user.SendAsync(HttpMethod.Put, $"{Route}/{id}", new
        {
            hosts = new[] { "grafana.example.com" },
            prefixes = Array.Empty<string>(),
            headers = new[] { new { id = header["id"]!.GetValue<string>(), name = "Authorization", prefix = "Token", value = (string?)null } },
        }))
        {
            Assert.Equal(HttpStatusCode.OK, edited.StatusCode);
            var after = await RestClient.JsonAsync(edited);
            Assert.Empty(after["prefixes"]!.AsArray());
            Assert.Equal(("Token", "3f2a"), (after["headers"]![0]!["prefix"]!.GetValue<string>(), after["headers"]![0]!["lastFour"]!.GetValue<string>()));
        }

        using var removed = await user.SendAsync(HttpMethod.Delete, $"{Route}/{id}");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Empty((await ListAsync(user))["sites"]!.AsArray());
        using var again = await user.SendAsync(HttpMethod.Delete, $"{Route}/{id}");
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        using var editGone = await user.SendAsync(HttpMethod.Put, $"{Route}/{id}", Grafana);
        Assert.Equal(HttpStatusCode.NotFound, editGone.StatusCode);
    }

    [Fact]
    public async Task A_site_that_breaks_the_rules_is_refused_with_why()
    {
        var user = await RestClient.NewAsync(Api());

        using var ip = await user.SendAsync(HttpMethod.Post, Route, new { hosts = new[] { "10.0.0.1" } });
        using var cookie = await user.SendAsync(HttpMethod.Post, Route, new { hosts = new[] { "example.com" }, headers = new[] { new { name = "Cookie", prefix = "", value = "a=b" } } });
        using var none = await user.SendAsync(HttpMethod.Post, Route, new { label = "nothing" });

        Assert.Equal(HttpStatusCode.BadRequest, ip.StatusCode);
        Assert.Contains("10.0.0.1", await RestClient.ErrorAsync(ip), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.BadRequest, cookie.StatusCode);
        Assert.Contains("Cookie", await RestClient.ErrorAsync(cookie), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        Assert.Empty((await ListAsync(user))["sites"]!.AsArray());
    }

    [Fact]
    public async Task A_refusal_names_the_field_it_is_about_by_its_code()
    {
        var user = await RestClient.NewAsync(Api());

        using var host = await user.SendAsync(HttpMethod.Post, Route, new { hosts = new[] { "10.0.0.1" } });
        using var prefix = await user.SendAsync(HttpMethod.Post, Route, new { hosts = new[] { "example.com" }, prefixes = new[] { "api" } });
        using var header = await user.SendAsync(HttpMethod.Post, Route, new { hosts = new[] { "example.com" }, headers = new[] { new { name = "Cookie", prefix = "", value = "a=b" } } });

        Assert.Equal("hosts", (await RestClient.JsonAsync(host))["code"]!.GetValue<string>());
        Assert.Equal("prefixes", (await RestClient.JsonAsync(prefix))["code"]!.GetValue<string>());
        Assert.Null((await RestClient.JsonAsync(header))["code"]);
    }

    [Fact]
    public async Task Only_a_session_reaches_the_sites()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        var key = await user.KeyAsync("agent", KeyRight.Write);
        var connection = await ConnectionTokenAsync(api, user);

        // An API key is refused as session-only; a connection's token opens nothing under /api at all.
        foreach (var (bearer, status) in new[] { (key, HttpStatusCode.Forbidden), (connection, HttpStatusCode.Unauthorized) })
        {
            using var list = await user.GetAsync(Route, bearer);
            using var add = await user.SendAsync(HttpMethod.Post, Route, Grafana, bearer);
            Assert.Equal(status, list.StatusCode);
            Assert.Equal(status, add.StatusCode);
        }

        Assert.Empty((await ListAsync(user))["sites"]!.AsArray());
    }

    [Fact]
    public async Task Without_curl_there_are_no_sites_to_reach()
    {
        var user = await RestClient.NewAsync(Api(curl: false));

        using var list = await user.GetAsync(Route);
        using var add = await user.SendAsync(HttpMethod.Post, Route, Grafana);
        using var anyHost = await user.SendAsync(HttpMethod.Put, $"{Route}/any-host", new { on = true });

        Assert.Equal(HttpStatusCode.NotFound, list.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, add.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, anyHost.StatusCode);
    }

    [Fact]
    public async Task Any_host_is_a_switch_only_where_the_server_offers_it()
    {
        var user = await RestClient.NewAsync(Api());
        using (var refused = await user.SendAsync(HttpMethod.Put, $"{Route}/any-host", new { on = true }))
        {
            Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
        }

        var offered = user.On(Api(anyHost: true));
        Assert.True((await ListAsync(offered))["anyHostOffered"]!.GetValue<bool>());
        Assert.False((await ListAsync(offered))["anyHost"]!.GetValue<bool>());

        using var on = await offered.SendAsync(HttpMethod.Put, $"{Route}/any-host", new { on = true });

        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        Assert.True((await RestClient.JsonAsync(on))["anyHost"]!.GetValue<bool>());
        Assert.True((await ListAsync(offered))["anyHost"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Under_another_curl_key_her_sites_stay_hers_since_they_are_sealed_under_her_fetch_key()
    {
        var user = await RestClient.NewAsync(Api());
        await AddAsync(user, Grafana);
        var moved = user.On(Api(curlKey: Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))));

        var list = await ListAsync(moved);

        Assert.False(list["unopenable"]!.GetValue<bool>());
        Assert.Single(list["sites"]!.AsArray());
    }

    [Fact]
    public async Task Under_another_curl_key_the_previews_sites_are_reported_unopenable_and_new_ones_replace_them()
    {
        var user = await RestClient.NewAsync(Api());
        // Sites as the 0.8.0 preview kept them, under a curl key this server doesn't have.
        await user.Api.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == user.User.Id, Builders<UserDocument>.Update.Set(u => u.PreviewFetchSites, RandomNumberGenerator.GetBytes(80)), cancellationToken: TestContext.Current.CancellationToken);

        var list = await ListAsync(user);

        Assert.True(list["unopenable"]!.GetValue<bool>());
        Assert.Empty(list["sites"]!.AsArray());

        await AddAsync(user, new { hosts = new[] { "data.example.org" } });

        var after = await ListAsync(user);
        Assert.False(after["unopenable"]!.GetValue<bool>());
        Assert.Equal("data.example.org", Assert.Single(after["sites"]!.AsArray())!["hosts"]![0]!.GetValue<string>());
    }

    [Fact]
    public async Task The_values_never_appear_in_answers_or_the_log()
    {
        var user = await RestClient.NewAsync(Api());
        var added = await AddAsync(user, Grafana);
        var id = added["id"]!.GetValue<string>();
        var headerId = added["headers"]![0]!["id"]!.GetValue<string>();
        var answers = new List<string> { added.ToJsonString() };

        using (var list = await user.GetAsync(Route)) answers.Add(await list.Content.ReadAsStringAsync(Ct));
        using (var edited = await user.SendAsync(HttpMethod.Put, $"{Route}/{id}", new
        {
            hosts = new[] { "grafana.example.com" },
            headers = new[] { new { id = headerId, name = "Authorization", prefix = "Bearer", value = (string?)null } },
        }))
        {
            answers.Add(await edited.Content.ReadAsStringAsync(Ct));
        }

        using (var refused = await user.SendAsync(HttpMethod.Post, Route, new
        {
            hosts = new[] { "example.com" },
            headers = new[] { new { name = "Authorization", prefix = "Bearer", value = Token + "\r\nX-Evil: 1" } },
        }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            answers.Add(await refused.Content.ReadAsStringAsync(Ct));
        }

        using (var oversized = await user.SendAsync(HttpMethod.Post, Route, new
        {
            hosts = new[] { "example.org" },
            headers = new[] { new { name = "Authorization", prefix = "Bearer", value = Token + new string('x', 5000) } },
        }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, oversized.StatusCode);
            answers.Add(await oversized.Content.ReadAsStringAsync(Ct));
        }

        Assert.All(answers, a => Assert.DoesNotContain(Token, a, StringComparison.Ordinal));
        Assert.DoesNotContain(_log.Lines, l => l.Contains(Token, StringComparison.Ordinal));
    }

    /// <summary>An access token of a connection of <paramref name="owner"/> with write on its vault.</summary>
    private static async Task<string> ConnectionTokenAsync(WebApplicationFactory<Program> api, RestClient owner)
    {
        using var created = await owner.SendAsync(HttpMethod.Post, "/api/connections", new { name = "claude", vaults = new Dictionary<string, string> { [owner.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        var flow = await OAuthFlow.StartAsync(api, owner, id, await OAuthFlow.RegisterAsync(api, Callback), Callback);
        await flow.AllowAsync();
        using var token = await flow.TokenAsync();
        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        return (await RestClient.JsonAsync(token))["access_token"]!.GetValue<string>();
    }
}
