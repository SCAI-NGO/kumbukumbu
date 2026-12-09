// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>Watching a note or folder (<c>/api/watches</c>, ADR 0139): what agents and others changed since she last looked,
/// not what her own browser wrote.</summary>
[Collection("app")]
public sealed class WatchTests(KumbuAppFactory app) : IAsyncDisposable
{
    // Ahead of the real clock: MongoDB expires sessions by the real one.
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 11, 16, 10, 0, 0, TimeSpan.Zero));

    private WebApplicationFactory<Program>? _api;

    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
    {
        s.RemoveAll<TimeProvider>();
        s.AddSingleton<TimeProvider>(_time);
    }));

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
    }

    private static string Escaped(string vault, string path) =>
        $"{Uri.EscapeDataString(vault)}/{string.Join('/', path.Split('/').Select(Uri.EscapeDataString))}";

    private async Task WatchAsync(RestClient user, string path, string kind)
    {
        using var response = await user.SendAsync(HttpMethod.Put, $"/api/watches/{Escaped(user.Vault, path)}", new { kind });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private async Task SeenAsync(RestClient user, string path)
    {
        Tick();
        using var response = await user.SendAsync(HttpMethod.Post, $"/api/watches/seen/{Escaped(user.Vault, path)}");
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Tick();
    }

    private static async Task<JsonNode> ListAsync(RestClient user)
    {
        using var response = await user.GetAsync("/api/watches");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await JsonAsync(response);
    }

    private static async Task<JsonNode> OneAsync(RestClient user) => Assert.Single((await ListAsync(user))["watches"]!.AsArray())!;

    private void Tick() => _time.Advance(TimeSpan.FromSeconds(1));

    /// <summary>An agent's write with <paramref name="key"/>, over what is there now: past the agent's idle gap, so that it is a version of
    /// its own and not part of the agent's previous write (a writer's quick writes are one version).</summary>
    private async Task AgentWritesAsync(RestClient user, string key, string path, string content)
    {
        _time.Advance(TimeSpan.FromMinutes(11));
        var version = (await user.ReadAsync(path))["version"]!.GetValue<string>();
        using var response = await user.SendAsync(HttpMethod.Put, user.Url(path), new { content, version }, bearer: key);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private async Task SheWritesAsync(RestClient user, string path, string content)
    {
        Tick();
        var version = (await user.ReadAsync(path))["version"]!.GetValue<string>();
        using var response = await user.SendAsync(HttpMethod.Put, user.Url(path), new { content, version });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_watched_note_counts_her_agents_writes_not_her_own_and_opening_it_clears_them()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        await alice.CreateAsync("plan.md", "# Plan\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await WatchAsync(alice, "plan.md", "note");

        await SheWritesAsync(alice, "plan.md", "# Plan\n\nmine\n");
        Assert.Equal(0, (await OneAsync(alice))["count"]!.GetValue<int>());

        await AgentWritesAsync(alice, key, "plan.md", "# Plan\n\nClaude's\n");
        await AgentWritesAsync(alice, key, "plan.md", "# Plan\n\nClaude's again\n");
        var watch = await OneAsync(alice);
        Assert.Equal(("Work", "plan.md", "note", 2), (watch["vault"]!.GetValue<string>(), watch["path"]!.GetValue<string>(), watch["kind"]!.GetValue<string>(), watch["count"]!.GetValue<int>()));
        Assert.Equal(2, (await ListAsync(alice))["count"]!.GetValue<int>());

        await SeenAsync(alice, "plan.md");
        Assert.Equal(0, (await OneAsync(alice))["count"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_watched_folder_lists_its_changed_notes_clears_them_one_by_one_and_all_at_once()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        await alice.CreateAsync("Projects/a.md", "# A\n");
        await alice.CreateAsync("Projects/b.md", "# B\n");
        await alice.CreateAsync("Elsewhere.md", "# Elsewhere\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await WatchAsync(alice, "Projects", "folder");

        await AgentWritesAsync(alice, key, "Projects/a.md", "# A\n\n1\n");
        await AgentWritesAsync(alice, key, "Projects/b.md", "# B\n\n1\n");
        await AgentWritesAsync(alice, key, "Projects/b.md", "# B\n\n2\n");
        await AgentWritesAsync(alice, key, "Elsewhere.md", "# Elsewhere\n\n1\n");
        var watch = await OneAsync(alice);
        Assert.Equal(3, watch["count"]!.GetValue<int>());
        Assert.Equal(["Projects/b.md 2", "Projects/a.md 1"], watch["notes"]!.AsArray().Select(n => $"{n!["path"]} {n["count"]}"));

        await SeenAsync(alice, "Projects/b.md");
        watch = await OneAsync(alice);
        Assert.Equal(["Projects/a.md 1"], watch["notes"]!.AsArray().Select(n => $"{n!["path"]} {n["count"]}"));

        await AgentWritesAsync(alice, key, "Projects/b.md", "# B\n\n3\n");
        Assert.Equal(2, (await OneAsync(alice))["count"]!.GetValue<int>());

        await SeenAsync(alice, "Projects");
        watch = await OneAsync(alice);
        Assert.Equal(0, watch["count"]!.GetValue<int>());
        Assert.Empty(watch["notes"]!.AsArray());
    }

    [Fact]
    public async Task A_watch_follows_its_note_when_moved_and_ends_once_its_deletion_has_shown()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        await alice.CreateAsync("plan.md", "# Plan\n");
        await WatchAsync(alice, "plan.md", "note");

        using (var moved = await alice.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Work/plan.md", to = "/Work/Archive2/plan-old.md" }))
        {
            Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        }

        Assert.Equal("Archive2/plan-old.md", (await OneAsync(alice))["path"]!.GetValue<string>());

        using (var deleted = await alice.SendAsync(HttpMethod.Delete, alice.Url("Archive2/plan-old.md")))
        {
            Assert.True(deleted.IsSuccessStatusCode);
        }

        var gone = await OneAsync(alice);
        Assert.True(gone["gone"]!.GetValue<bool>());
        Assert.Empty((await ListAsync(alice))["watches"]!.AsArray());
    }

    [Fact]
    public async Task A_watch_follows_its_folder_when_moved()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        await alice.CreateAsync("Projects/a.md", "# A\n");
        await WatchAsync(alice, "Projects", "folder");

        using (var moved = await alice.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Work/Projects/", to = "/Work/Done/Projects/" }))
        {
            Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        }

        Assert.Equal("Done/Projects", (await OneAsync(alice))["path"]!.GetValue<string>());
    }

    [Fact]
    public async Task Unwatching_ends_it_and_a_missing_note_cannot_be_watched()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        await alice.CreateAsync("plan.md", "# Plan\n");
        await WatchAsync(alice, "plan.md", "note");
        using (var missing = await alice.SendAsync(HttpMethod.Put, "/api/watches/Work/nothing.md", new { kind = "note" }))
        {
            Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        }

        using (var unwatched = await alice.SendAsync(HttpMethod.Delete, "/api/watches/Work/plan.md"))
        {
            Assert.Equal(HttpStatusCode.NoContent, unwatched.StatusCode);
        }

        Assert.Empty((await ListAsync(alice))["watches"]!.AsArray());
        Assert.Equal(0, await app.Database.GetCollection<BsonDocument>(Watches.CollectionName)
            .CountDocumentsAsync(Builders<BsonDocument>.Filter.Eq("user", alice.User.Id), cancellationToken: Ct));
    }

    [Fact]
    public async Task Watches_are_stored_sealed_and_are_hers_alone()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        await alice.CreateAsync("Geheimprojekt/plan.md", "# Plan\n");
        await WatchAsync(alice, "Geheimprojekt/plan.md", "note");
        var bob = await NewAsync(Api, vault: "Work");

        Assert.Empty((await ListAsync(bob))["watches"]!.AsArray());
        var stored = await app.Database.GetCollection<BsonDocument>(Watches.CollectionName)
            .Find(Builders<BsonDocument>.Filter.Eq("user", alice.User.Id)).SingleAsync(Ct);
        Assert.DoesNotContain("Geheimprojekt", stored.ToJson(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_api_key_may_not_read_or_set_watches()
    {
        var alice = await NewAsync(Api, vault: "Work", remember: true);
        var key = await alice.KeyAsync("Claude", KeyRight.Write);

        using var response = await alice.GetAsync("/api/watches", bearer: key);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
