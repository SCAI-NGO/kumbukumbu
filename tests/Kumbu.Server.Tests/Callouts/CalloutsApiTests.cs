// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Callouts;

/// <summary>The Callouts window's answer (callouts and tour design §2a): the callouts of every vault the session shows, on
/// the engine of <c>sh callouts</c>, with the counts of every type for the pills.</summary>
[Collection("app")]
public sealed class CalloutsApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 11, 14, 10, 0, 0, TimeSpan.Zero));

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

    private static async Task<JsonNode> CalloutsAsync(RestClient user, string query = "")
    {
        using var response = await user.GetAsync("/api/callouts" + query);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        return await JsonAsync(response);
    }

    private static string[] Rows(JsonNode answer, string list = "callouts") =>
        [.. answer[list]!.AsArray().Select(c => $"{S(c, "path")}:{c!["line"]!.GetValue<int>()} {S(c, "type")}{S(c, "fold")} {S(c, "title")}")];

    private static string? S(JsonNode? node, string key) => node![key]?.GetValue<string>();

    private void Later() => _time.Advance(TimeSpan.FromMinutes(1));

    [Fact]
    public async Task Lists_the_chosen_types_newest_note_first_with_every_types_count()
    {
        var alice = await NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Old.md", "> [!question] Old one\n> [!tip] A tip\n");
        Later();
        await alice.CreateAsync("New.md", "x\n> [!question] Second\n> [!question] Third\n> [!question]- Answered\n```\n> [!question] in code\n```\n");

        var open = await CalloutsAsync(alice, "?type=question");

        Assert.Equal(["/Work/New.md:2 question Second", "/Work/New.md:3 question Third", "/Work/Old.md:1 question Old one"], Rows(open));
        // The pills' counts don't depend on the filter.
        Assert.Equal(4, open["types"]!["question"]!.GetValue<int>());
        Assert.Equal(1, open["types"]!["tip"]!.GetValue<int>());
        Assert.Equal(0, open["more"]!.GetValue<int>());

        Assert.Equal(["/Work/New.md:4 question- Answered"], Rows(await CalloutsAsync(alice, "?type=question&state=answered")));
        Assert.Equal(4, Rows(await CalloutsAsync(alice, "?type=question&state=all")).Length);
        Assert.Equal(["/Work/New.md:2 question Second", "/Work/New.md:3 question Third", "/Work/Old.md:1 question Old one", "/Work/Old.md:2 tip A tip"],
            Rows(await CalloutsAsync(alice, "?type=question&type=tip")));
        // The state is a question's only: a tip is listed whatever it says.
        Assert.Equal(["/Work/New.md:4 question- Answered", "/Work/Old.md:2 tip A tip"], Rows(await CalloutsAsync(alice, "?type=question&type=tip&state=answered")));
    }

    [Fact]
    public async Task Lists_the_lines_that_lack_their_gt_and_leaves_the_archive_out()
    {
        var alice = await NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Note.md", "[!question] Lost its mark\n");
        await alice.CreateAsync("_archive/Gone.md", "> [!question] Archived\n");

        var answer = await CalloutsAsync(alice, "?type=question");

        Assert.Empty(Rows(answer));
        Assert.Equal(["/Work/Note.md:1 question Lost its mark"], Rows(answer, "near"));
        Assert.Null(answer["types"]!["question"]);
    }

    [Fact]
    public async Task Names_the_writer_of_a_note_another_member_wrote()
    {
        var alice = await NewAsync(Api, vault: "Work");
        var bob = await NewAsync(Api, vault: "Own");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Read);
        await alice.CreateAsync("Plan.md", "> [!question] Alice asks\n");
        await bob.CreateAsync("Mine.md", "> [!question] Bob asks\n");

        var answer = await CalloutsAsync(bob, "?type=question");

        var rows = answer["callouts"]!.AsArray();
        // The owner as a member sees her, by her display name.
        Assert.False(string.IsNullOrEmpty(S(rows.Single(r => S(r, "path") == "/Shared/Plan.md"), "writer")));
        Assert.Null(S(rows.Single(r => S(r, "path") == "/Own/Mine.md"), "writer"));
    }

    [Fact]
    public async Task Names_the_heading_a_callout_stands_under()
    {
        var alice = await NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Report.md", "> [!note] Before any heading\n# Fish oil, 2037-11-14\n## Fish oil \\# Raynaud\n\nText.\n> [!inferred]\n> If both hold, …\n");

        var rows = (await CalloutsAsync(alice))["callouts"]!.AsArray();

        Assert.Null(S(rows.Single(r => S(r, "type") == "note"), "heading"));
        Assert.Equal("Fish oil # Raynaud", S(rows.Single(r => S(r, "type") == "inferred"), "heading"));
    }

    [Fact]
    public async Task Refuses_an_unknown_state_and_a_key()
    {
        var alice = await NewAsync(Api, vault: "Work");
        var key = await alice.KeyAsync("laptop", KeyRight.Write);

        using var bad = await alice.GetAsync("/api/callouts?state=maybe");
        using var asKey = await alice.GetAsync("/api/callouts", bearer: key);

        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, asKey.StatusCode);
    }
}
