// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Zotero;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>Settings › Data sources › Zotero (Zotero items design §5.1, §5.2): her key checked with Zotero before it is kept,
/// what it reaches shown, forgotten on Disconnect; sessions only, and gone where the server switches Zotero off.</summary>
[Collection("app")]
public sealed class ZoteroAccountApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string ApiKey = "P9NiFoyLeZu2bZNvvuQPDWsd";

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private FakeZoteroWorld World { get; } = new();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api(bool enabled = true)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Zotero:Enabled", enabled ? "true" : "false");
            b.ConfigureTestServices(services => services.AddSingleton<IZotero>(World));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static async Task<JsonNode> JsonAsync(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.Equal(status, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task<UserDocument> UserDocAsync(RestClient user) =>
        await user.Api.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserDocument>("users").Find(u => u.Id == user.User.Id).FirstAsync(Ct);

    [Fact]
    public async Task Put_checks_with_zotero()
    {
        var user = await RestClient.NewAsync(Api());

        foreach (var key in new[] { "UnknownKeyUnknownKeyUnkn", "not a key\r\nX-Injected: 1", "" })
        {
            using var put = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key });
            var error = await JsonAsync(put, HttpStatusCode.BadRequest);
            Assert.Equal("not-a-key", error["code"]!.GetValue<string>());
            Assert.Equal("That isn't a Zotero key, or Zotero refused it.", error["error"]!.GetValue<string>());
        }

        // Only the well-formed key was asked about.
        Assert.Equal(["UnknownKeyUnknownKeyUnkn"], World.Calls.Select(c => c.ApiKey).Distinct());
        var doc = await UserDocAsync(user);
        Assert.Null(doc.ZoteroKey);
        Assert.Null(doc.Zotero);
        var view = await JsonAsync(await user.GetAsync("/api/account/zotero"), HttpStatusCode.OK);
        Assert.False(view["connected"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Get_reports_write_and_notes()
    {
        World.Account(ApiKey, 475425, "ada", write: true, (9, "Lab"));
        var user = await RestClient.NewAsync(Api());

        using (var put = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ApiKey })) await JsonAsync(put, HttpStatusCode.OK);

        var view = await JsonAsync(await user.GetAsync("/api/account/zotero"), HttpStatusCode.OK);
        Assert.True(view["offered"]!.GetValue<bool>());
        Assert.True(view["connected"]!.GetValue<bool>());
        Assert.Equal("ada", view["username"]!.GetValue<string>());
        Assert.True(view["notes"]!.GetValue<bool>());
        Assert.True(view["write"]!.GetValue<bool>());
        Assert.Equal(
            [("users/475425", "My Library"), ("groups/9", "Lab")],
            view["libraries"]!.AsArray().Select(l => (l!["ref"]!.GetValue<string>(), l["name"]!.GetValue<string>())));
        // Shown once, when pasted: never again.
        Assert.DoesNotContain(ApiKey, view.ToJsonString(), StringComparison.Ordinal);
        Assert.Equal(ApiKey, await user.Api.Services.GetRequiredService<ZoteroKeys>().ForSessionAsync(user.User.Id, user.UserKey, Ct));

        using (var delete = await user.SendAsync(HttpMethod.Delete, "/api/account/zotero")) Assert.Equal(HttpStatusCode.NoContent, delete.StatusCode);

        var after = await JsonAsync(await user.GetAsync("/api/account/zotero"), HttpStatusCode.OK);
        Assert.False(after["connected"]!.GetValue<bool>());
        Assert.Null(after["username"]);
        Assert.Null((await UserDocAsync(user)).ZoteroKey);
    }

    [Fact]
    public async Task Switched_off_hides()
    {
        World.Account(ApiKey, 475425, "ada");
        var user = await RestClient.NewAsync(Api(enabled: false));

        var view = await JsonAsync(await user.GetAsync("/api/account/zotero"), HttpStatusCode.OK);
        Assert.False(view["offered"]!.GetValue<bool>());
        Assert.False(view["connected"]!.GetValue<bool>());

        using var put = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ApiKey });
        var error = await JsonAsync(put, HttpStatusCode.Forbidden);
        Assert.Equal("switched-off", error["code"]!.GetValue<string>());
        Assert.Equal("Zotero is switched off on this server; its items stay readable but can't be added or updated.", error["error"]!.GetValue<string>());
        Assert.Empty(World.Calls);
        Assert.Null((await UserDocAsync(user)).ZoteroKey);
    }

    /// <summary>A key she stored before the server switched Zotero off can still be forgotten: the view says it is
    /// there, and Disconnect works.</summary>
    [Fact]
    public async Task Switched_off_still_disconnects_a_stored_key()
    {
        World.Account(ApiKey, 475425, "ada");
        var api = Api(enabled: false);
        var user = await RestClient.NewAsync(api);
        await api.Services.GetRequiredService<ZoteroKeys>().SetAsync(user.User.Id, user.UserKey, ApiKey, await World.KeyAsync(ApiKey, Ct), Ct);

        var view = await JsonAsync(await user.GetAsync("/api/account/zotero"), HttpStatusCode.OK);
        Assert.False(view["offered"]!.GetValue<bool>());
        Assert.True(view["connected"]!.GetValue<bool>());
        // Nothing else of it is shown while Zotero is off.
        Assert.Null(view["username"]);

        using (var delete = await user.SendAsync(HttpMethod.Delete, "/api/account/zotero")) Assert.Equal(HttpStatusCode.NoContent, delete.StatusCode);
        Assert.False((await JsonAsync(await user.GetAsync("/api/account/zotero"), HttpStatusCode.OK))["connected"]!.GetValue<bool>());
        Assert.Null((await UserDocAsync(user)).ZoteroKey);
    }

    [Fact]
    public async Task Agents_cant_reach_the_settings()
    {
        World.Account(ApiKey, 475425, "ada");
        var user = await RestClient.NewAsync(Api());
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        var key = (await JsonAsync(created, HttpStatusCode.Created))["key"]!.GetValue<string>();

        using (var get = await user.GetAsync("/api/account/zotero", bearer: key)) Assert.Equal(HttpStatusCode.Forbidden, get.StatusCode);
        using (var put = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ApiKey }, bearer: key)) Assert.Equal(HttpStatusCode.Forbidden, put.StatusCode);
        using (var delete = await user.SendAsync(HttpMethod.Delete, "/api/account/zotero", bearer: key)) Assert.Equal(HttpStatusCode.Forbidden, delete.StatusCode);
        Assert.Empty(World.Calls);
    }

    [Fact]
    public async Task Zotero_down_keeps_nothing()
    {
        World.Account(ApiKey, 475425, "ada");
        World.Down = true;
        var user = await RestClient.NewAsync(Api());

        using var put = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ApiKey });

        Assert.Equal(HttpStatusCode.BadGateway, put.StatusCode);
        Assert.Null((await UserDocAsync(user)).ZoteroKey);
    }
}
