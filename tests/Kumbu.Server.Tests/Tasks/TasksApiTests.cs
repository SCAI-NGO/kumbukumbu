// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Tasks;

/// <summary>Me › Tasks (tasks design §6): the open tasks of every vault the session shows, and ticking one.</summary>
[Collection("app")]
public sealed class TasksApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    // Tuesday, 8 December 2037, at noon UTC: in the future, as the TTL monitor needs (CLAUDE.md).
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 12, 8, 12, 0, 0, TimeSpan.Zero));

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

    private static async Task<JsonNode> TasksAsync(RestClient user, string query = "")
    {
        using var response = await user.GetAsync("/api/tasks" + query);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        return await JsonAsync(response);
    }

    private static string[] Rows(JsonNode answer) =>
        [.. answer["tasks"]!.AsArray().Select(t => $"{S(t, "group")} {S(t, "path")}:{t!["line"]!.GetValue<int>()} {S(t, "title")}")];

    private static string? S(JsonNode? node, string key) => node![key]?.GetValue<string>();

    private static Task<HttpResponseMessage> TickAsync(RestClient user, string vault, string path, int line, string text, string status) =>
        user.SendAsync(HttpMethod.Post, $"/api/vaults/{Uri.EscapeDataString(vault)}/tasks/tick", new { path, line, text, status });

    [Fact]
    public async Task Lists_the_open_tasks_of_every_vault_by_group_and_priority()
    {
        var alice = await NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Plan.md", "# Plan\n- [ ] Later one 📅 2038-02-01\n- [x] Done 📅 2037-12-01\n- [ ] Late 📅 2037-12-01\n- [ ] Big ⏫ 📅 2037-12-08\n- [ ] Small 📅 2037-12-08\n- [ ] Someday\n");
        await alice.CreateAsync("Templates/Daily.md", "- [ ] Template 📅 2037-12-08\n");
        await alice.CreateAsync("_archive/Old.md", "- [ ] Archived 📅 2037-12-08\n");

        var answer = await TasksAsync(alice);

        Assert.Equal("2037-12-08", S(answer, "today"));
        Assert.Equal([
            "overdue /Work/Plan.md:4 Late",
            "today /Work/Plan.md:5 Big",
            "today /Work/Plan.md:6 Small",
            "later /Work/Plan.md:2 Later one",
            "noDate /Work/Plan.md:7 Someday",
        ], Rows(answer));
        var big = answer["tasks"]![1]!;
        Assert.Equal("high", S(big, "priority"));
        Assert.Equal("2037-12-08", S(big, "due"));
        Assert.Equal("Big ⏫ 📅 2037-12-08", S(big, "text"));
        Assert.True(big["canWrite"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Narrows_to_a_vault_and_a_tag()
    {
        var alice = await NewAsync(Api, vault: "Work");
        var bob = await NewAsync(Api, vault: "Home");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Read);
        await alice.CreateAsync("Plan.md", "---\ntags: [project]\n---\n- [ ] Alice's\n");
        await bob.CreateAsync("List.md", "- [ ] Milk #shop\n- [ ] Bread\n");

        Assert.Equal(["noDate /Home/List.md:1 Milk #shop", "noDate /Home/List.md:2 Bread", "noDate /Shared/Plan.md:4 Alice's"], Rows(await TasksAsync(bob)));
        Assert.Equal(["noDate /Shared/Plan.md:4 Alice's"], Rows(await TasksAsync(bob, "?vault=Shared")));
        Assert.Equal(["noDate /Home/List.md:1 Milk #shop"], Rows(await TasksAsync(bob, "?tag=shop")));
        Assert.Equal(["noDate /Shared/Plan.md:4 Alice's"], Rows(await TasksAsync(bob, "?tag=%23project")));
        Assert.False((await TasksAsync(bob, "?vault=Shared"))["tasks"]![0]!["canWrite"]!.GetValue<bool>());

        using var nowhere = await bob.GetAsync("/api/tasks?vault=Nowhere");
        Assert.Equal(HttpStatusCode.NotFound, nowhere.StatusCode);
    }

    [Fact]
    public async Task A_tick_writes_x_on_that_line_only_and_an_undo_writes_the_status_back()
    {
        var alice = await NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Plan.md", "# Plan\n- [ ] a\n- [/] b 📅 2037-12-08\n");

        using (var ticked = await TickAsync(alice, "Work", "/Work/Plan.md", 3, "b 📅 2037-12-08", "x"))
        {
            Assert.Equal(HttpStatusCode.OK, ticked.StatusCode);
            Assert.Equal((await alice.ReadAsync("Plan.md"))["version"]!.GetValue<string>(), S(await JsonAsync(ticked), "version"));
        }

        Assert.Equal("# Plan\n- [ ] a\n- [x] b 📅 2037-12-08\n", S(await alice.ReadAsync("Plan.md"), "content"));
        Assert.Equal(["noDate /Work/Plan.md:2 a"], Rows(await TasksAsync(alice)));

        using (var undone = await TickAsync(alice, "Work", "/Work/Plan.md", 3, "b 📅 2037-12-08", "/")) Assert.Equal(HttpStatusCode.OK, undone.StatusCode);
        Assert.Equal("# Plan\n- [ ] a\n- [/] b 📅 2037-12-08\n", S(await alice.ReadAsync("Plan.md"), "content"));
    }

    [Fact]
    public async Task A_tick_on_a_task_that_changed_writes_nothing()
    {
        var alice = await NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Plan.md", "- [ ] a\n- [ ] b\n");

        using var moved = await TickAsync(alice, "Work", "/Work/Plan.md", 1, "b", "x");
        Assert.Equal(HttpStatusCode.Conflict, moved.StatusCode);
        using var bad = await TickAsync(alice, "Work", "/Work/Plan.md", 1, "a", "]");
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal("- [ ] a\n- [ ] b\n", S(await alice.ReadAsync("Plan.md"), "content"));
    }

    [Fact]
    public async Task A_reader_may_not_tick()
    {
        var alice = await NewAsync(Api, vault: "Work");
        var bob = await NewAsync(Api, vault: "Home");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Read);
        await alice.CreateAsync("Plan.md", "- [ ] a\n");

        using var refused = await TickAsync(bob, "Shared", "/Shared/Plan.md", 1, "a", "x");
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal("- [ ] a\n", S(await alice.ReadAsync("Plan.md"), "content"));
    }
}
