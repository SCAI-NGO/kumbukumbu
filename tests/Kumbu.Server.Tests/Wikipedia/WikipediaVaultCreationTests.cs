// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>Who may make a Wikipedia vault, and making it (the mount vaults design, §3.1 and §9): one per person, if the
/// admin allows it for the server, or for her in particular.</summary>
[Collection("app")]
public sealed class WikipediaVaultCreationTests(KumbuAppFactory app) : IAsyncDisposable
{
    private WebApplicationFactory<Program>? _forbidding;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Forbidding => _forbidding ??= app.PublicApi.WithWebHostBuilder(b => b.UseSetting("Kumbu:Mounts:Wikipedia", "false"));

    public async ValueTask DisposeAsync()
    {
        if (_forbidding is not null) await _forbidding.DisposeAsync();
    }

    private static Task<HttpResponseMessage> CreateAsync(RestClient user, string name, string? kind) =>
        user.SendAsync(HttpMethod.Post, "/api/vaults", kind is null ? new { name } : new { name, kind });

    private Task SetOverrideAsync(string userId, bool allowed) =>
        app.Database.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == userId, Builders<UserDocument>.Update.Set(u => u.Mounts, new Dictionary<string, bool> { ["wikipedia"] = allowed }), cancellationToken: Ct);

    [Fact]
    public async Task Creates_a_wikipedia_vault()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");

        using var created = await CreateAsync(user, "Wikipedia", "wikipedia");
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.Equal("wikipedia", (await RestClient.JsonAsync(created))["kind"]!.GetValue<string>());

        using var list = await user.GetAsync("/api/vaults");
        var vaults = (await RestClient.JsonAsync(list)).AsArray();
        Assert.Equal("wikipedia", vaults.Single(v => v!["name"]!.GetValue<string>() == "Wikipedia")!["kind"]!.GetValue<string>());
    }

    [Fact]
    public async Task Refuses_a_second_wikipedia_vault()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using var first = await CreateAsync(user, "Encyclopaedia", "wikipedia");
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);

        using var second = await CreateAsync(user, "More", "wikipedia");

        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        Assert.Contains("Encyclopaedia", (await RestClient.JsonAsync(second))["error"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("skills")]
    [InlineData("zotero")]
    public async Task Refuses_an_unknown_kind(string kind)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");

        using var response = await CreateAsync(user, "Other", kind);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Refuses_when_the_server_forbids()
    {
        var user = await RestClient.NewAsync(Forbidding, "Arbeit");

        using var response = await CreateAsync(user, "Wikipedia", "wikipedia");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task The_users_override_wins_over_the_server()
    {
        var allowed = await RestClient.NewAsync(Forbidding, "Arbeit");
        await SetOverrideAsync(allowed.User.Id, true);
        using var yes = await CreateAsync(allowed, "Wikipedia", "wikipedia");
        Assert.Equal(HttpStatusCode.Created, yes.StatusCode);

        var denied = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        await SetOverrideAsync(denied.User.Id, false);
        using var no = await CreateAsync(denied, "Wikipedia", "wikipedia");
        Assert.Equal(HttpStatusCode.Forbidden, no.StatusCode);
    }
}
