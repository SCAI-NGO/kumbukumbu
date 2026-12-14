// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Calendar;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Kumbu.Server.Tests.Api;

/// <summary><c>POST /api/vaults/{vault}/query</c>: a run as the app receives it, where the server holds the data (ADR 0053).</summary>
[Collection("app")]
public sealed class QueryApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private const string Birthdays = """
        ---
        type: query
        params:
          month:
            type: number
            required: true
        ---
        # Birthdays
        ```base
        filters:
          and:
            - file.inFolder("People")
            - birthday.month == this.month
        views:
          - type: table
            name: By day
            order: [file.basename, birthday, rating]
            sort:
              - property: birthday
                direction: ASC
          - type: table
            name: Everyone
            order: [file.basename]
        ```
        """;

    private async Task<RestClient> PeopleAsync(string vault = "Work")
    {
        var user = await RestClient.NewAsync(app.PublicApi, vault);
        await user.CreateAsync("People/Ada.md", "---\nbirthday: 2026-12-10\nrating: 4\n---\n# Ada\n");
        await user.CreateAsync("People/Bob.md", "---\nbirthday: 2026-12-02\nrating: 3.5\n---\n# Bob\n");
        await user.CreateAsync("People/Cem.md", "---\nbirthday: 2026-07-01\n---\n# Cem\n");
        await user.CreateAsync("Queries/Birthdays.md", Birthdays);
        return user;
    }

    private static Task<HttpResponseMessage> RunAsync(RestClient user, object body, string? vault = null) =>
        user.SendAsync(HttpMethod.Post, $"/api/vaults/{Uri.EscapeDataString(vault ?? user.Vault)}/query", body);

    // A body as it is written, for what an anonymous object can't say (a number where a text belongs).
    private static Task<HttpResponseMessage> RunJsonAsync(RestClient user, string json) =>
        user.SendContentAsync(HttpMethod.Post, "/api/vaults/Work/query", new StringContent(json, System.Text.Encoding.UTF8, "application/json"));

    private static async Task<JsonNode> OkAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task<JsonNode> FailedAsync(HttpResponseMessage response, string code)
    {
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var failure = await RestClient.JsonAsync(response);
        Assert.Equal(code, failure["code"]!.GetValue<string>());
        return failure;
    }

    [Fact]
    public async Task A_run_comes_as_the_app_receives_it_with_typed_cells()
    {
        var user = await PeopleAsync();

        var run = await OkAsync(await RunAsync(user, new { path = "Queries/Birthdays.md", args = new { month = "12" } }));

        Assert.Equal("By day", run["view"]!.GetValue<string>());
        Assert.Equal(["By day", "Everyone"], run["views"]!.AsArray().Select(v => v!.GetValue<string>()));
        Assert.Equal(["file.basename", "birthday", "rating"], run["columns"]!.AsArray().Select(v => v!.GetValue<string>()));
        Assert.Equal(2, run["total"]!.GetValue<int>());
        Assert.Equal(["People/Bob.md", "People/Ada.md"], run["rows"]!.AsArray().Select(r => r!["path"]!.GetValue<string>()));
        var bob = run["rows"]![0]!["cells"]!.AsArray();
        Assert.Equal("""{"t":"text","v":"Bob"}""", bob[0]!.ToJsonString());
        Assert.Equal("""{"t":"date","v":"2026-12-02","time":false}""", bob[1]!.ToJsonString());
        Assert.Equal("""{"t":"number","v":3.5}""", bob[2]!.ToJsonString());
        Assert.Null(run["asOf"]);
    }

    [Fact]
    public async Task Rows_replace_the_views_limit_and_the_total_still_counts_all()
    {
        var user = await PeopleAsync();

        var one = await OkAsync(await RunAsync(user, new { path = "Queries/Birthdays.md", view = "Everyone", args = new { month = "12" }, rows = 1 }));

        Assert.Equal("Everyone", one["view"]!.GetValue<string>());
        Assert.Single(one["rows"]!.AsArray());
        Assert.Equal(2, one["total"]!.GetValue<int>());
    }

    [Theory]
    [InlineData("""{"path": "Queries/Birthdays.md", "args": {}}""", "missing-param", "month")]
    [InlineData("""{"path": "Queries/Birthdays.md", "args": {"month": "soon"}}""", "param-value", "month")]
    [InlineData("""{"path": "Queries/Birthdays.md", "args": {"month": "12", "colour": "blue"}}""", "unknown-param", "colour")]
    [InlineData("""{"path": "Queries/Birthdays.md", "view": "Nobody", "args": {"month": "12"}}""", "unknown-view", null)]
    [InlineData("""{"path": "People/Ada.md", "args": {}}""", "no-base", null)]
    public async Task A_call_that_cant_run_is_a_400_with_its_code_and_parameter(string body, string code, string? param)
    {
        var user = await PeopleAsync();

        var failure = await FailedAsync(await RunJsonAsync(user, body), code);

        Assert.Equal(param, failure["param"]?.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(failure["message"]!.GetValue<string>()));
    }

    [Fact]
    public async Task A_syntax_error_says_where()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("Broken.md", "# Broken\n```base\nfilters:\n  and:\n    - rating = 4\nviews:\n  - type: table\n    name: All\n```\n");

        var failure = await FailedAsync(await RunAsync(user, new { path = "Broken.md", args = new { } }), "syntax");

        Assert.Equal(7, failure["position"]!.GetValue<int>());
    }

    [Fact]
    public async Task Too_much_work_is_a_400_too_large()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("a.md", "# A\n");
        await user.CreateAsync("Heavy.md", "# Heavy\n```base\nformulas:\n  big: '\"a\".repeat(2000000)'\nviews:\n  - type: table\n    name: All\n    order: [formula.big]\n```\n");

        await FailedAsync(await RunAsync(user, new { path = "Heavy.md", args = new { } }), "too-large");
    }

    [Fact]
    public async Task A_base_file_runs_too()
    {
        var user = await PeopleAsync();
        await user.CreateFileAsync("Everyone.base", "filters: 'file.inFolder(\"People\")'\nviews:\n  - type: table\n    name: All\n    order: [file.basename]\n"u8.ToArray());

        var run = await OkAsync(await RunAsync(user, new { path = "Everyone.base", args = new { } }));

        Assert.Equal(3, run["total"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_sort_replaces_the_views_own()
    {
        var user = await PeopleAsync();

        var run = await OkAsync(await RunAsync(user, new { path = "Queries/Birthdays.md", args = new { month = "12" }, sort = new { column = "birthday", direction = "DESC" } }));

        Assert.Equal(["People/Ada.md", "People/Bob.md"], run["rows"]!.AsArray().Select(r => r!["path"]!.GetValue<string>()));
        await FailedAsync(await RunAsync(user, new { path = "Queries/Birthdays.md", args = new { month = "12" }, sort = new { column = "mood", direction = "ASC" } }), "unknown-column");
        using var sideways = await RunAsync(user, new { path = "Queries/Birthdays.md", args = new { month = "12" }, sort = new { column = "birthday", direction = "up" } });
        Assert.Equal(HttpStatusCode.BadRequest, sideways.StatusCode);
        Assert.Null((await RestClient.JsonAsync(sideways))["code"]);
    }

    [Fact]
    public async Task A_block_runs_one_base_block_of_its_note()
    {
        var user = await PeopleAsync();
        await user.CreateAsync("Two.md", "```base\nviews:\n  - type: table\n    name: First\n```\n\n```base\nviews:\n  - type: table\n    name: Second\n```\n");

        var second = await OkAsync(await RunAsync(user, new { path = "Two.md", args = new { }, block = 1 }));

        Assert.Equal("Second", second["view"]!.GetValue<string>());
        Assert.Equal(["Second"], second["views"]!.AsArray().Select(v => v!.GetValue<string>()));
        await FailedAsync(await RunAsync(user, new { path = "Two.md", args = new { }, block = 2 }), "unknown-view");
    }

    [Fact]
    public async Task A_source_runs_as_the_note_at_its_path_without_being_saved()
    {
        var user = await PeopleAsync();
        var edited = Birthdays.Replace("name: By day", "name: Soonest").Replace("direction: ASC", "direction: DESC");

        var run = await OkAsync(await RunAsync(user, new { path = "Queries/Birthdays.md", source = edited, args = new { month = "12" } }));

        Assert.Equal("Soonest", run["view"]!.GetValue<string>());
        Assert.Equal(["People/Ada.md", "People/Bob.md"], run["rows"]!.AsArray().Select(r => r!["path"]!.GetValue<string>()));
        Assert.Contains("name: By day", (await user.ReadAsync("Queries/Birthdays.md"))["content"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("Work", "Queries/Nowhere.md")]
    [InlineData("Elsewhere", "Queries/Birthdays.md")]
    public async Task A_source_opens_no_path_the_caller_cant_read(string vault, string path)
    {
        var user = await PeopleAsync();

        using var response = await RunAsync(user, new { path, source = Birthdays, args = new { month = "12" } }, vault);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task A_source_larger_than_a_note_may_be_is_a_400()
    {
        var user = await PeopleAsync();

        using var response = await RunAsync(user, new { path = "Queries/Birthdays.md", source = Birthdays + new string('x', Kumbu.Core.Notes.NoteWriter.MaxBytes), args = new { month = "12" } });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null((await RestClient.JsonAsync(response))["code"]);
    }

    [Theory]
    [InlineData("Work", "Queries/Nowhere.md")]
    [InlineData("Elsewhere", "Queries/Birthdays.md")]
    public async Task A_query_the_caller_cant_read_is_not_found(string vault, string path)
    {
        var user = await PeopleAsync();

        using var response = await RunAsync(user, new { path, args = new { month = "12" } }, vault);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Theory]
    [InlineData("""{"path": "/Work/Queries/Birthdays.md", "args": {}}""")]
    [InlineData("""{"path": "Queries/Birthdays.md", "args": {"month": 12}}""")]
    [InlineData("""{"path": "Queries/Birthdays.md", "args": {"month": "12"}, "rows": -1}""")]
    public async Task A_malformed_request_is_a_400(string body)
    {
        var user = await PeopleAsync();

        using var response = await RunJsonAsync(user, body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null((await RestClient.JsonAsync(response))["code"]);
    }

    [Fact]
    public async Task A_member_runs_a_shared_vaults_query_under_her_name_for_it()
    {
        var owner = await PeopleAsync();
        var reader = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(reader, "Team", MemberRole.Read);

        var run = await OkAsync(await RunAsync(reader, new { path = "Queries/Birthdays.md", args = new { month = "12" } }, "Team"));

        Assert.Equal(["People/Bob.md", "People/Ada.md"], run["rows"]!.AsArray().Select(r => r!["path"]!.GetValue<string>()));
    }

    [Fact]
    public async Task A_query_with_meaning_ranks_by_the_vaults_provider()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("Hens.md", "---\nsummary: hens lay eggs in the barn\n---\n# Hens\n");
        await user.CreateAsync("Sync.md", "---\nsummary: offline sync conflicts\n---\n# Sync\n");
        await user.CreateAsync("Close.md", """
            ---
            type: query
            meaning:
              property: summary
              text: "hens and eggs"
            ---
            # Close
            ```base
            filters: 'file.ext == "md" && closeness != null'
            views:
              - type: table
                name: Closest
                order: [file.basename, closeness]
                sort:
                  - property: closeness
                    direction: DESC
            ```
            """);
        await app.IndexedAsync();

        var run = await OkAsync(await RunAsync(user, new { path = "Close.md", args = new { } }));

        Assert.Equal(["Hens.md", "Sync.md"], run["rows"]!.AsArray().Select(r => r!["path"]!.GetValue<string>()));
        Assert.Equal("number", run["rows"]![0]!["cells"]![1]!["t"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_run_that_may_not_search_by_meaning_refuses_a_query_with_meaning_before_anything_is_sent()
    {
        // A Python block's runs (audit 0.8.0 D7): semantic search isn't open to Python blocks.
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("Close.md", """
            ---
            type: query
            meaning:
              property: summary
              text: "hens and eggs"
            ---
            # Close
            ```base
            views:
              - type: table
                name: Closest
                order: [file.basename, closeness]
            ```
            """);

        var refused = await RunAsync(user, new { path = "Close.md", args = new { }, meaning = false });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var failure = JsonNode.Parse(await refused.Content.ReadAsStringAsync(Ct))!;
        Assert.Equal("meaning-refused", failure["code"]!.GetValue<string>());
        // Without the mark, or with meaning allowed, the same query runs as before.
        Assert.Equal(HttpStatusCode.OK, (await RunAsync(user, new { path = "Close.md", args = new { }, meaning = true })).StatusCode);
    }

    [Fact]
    public async Task An_aborted_request_stops_the_run()
    {
        // The run waits, where it first asks for the caller's zone, until the request is aborted: an abort on a timer
        // lost the race to a run that finished first on a fast runner.
        var zone = new HeldZone();
        await using var api = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.RemoveAll<ICallerZone>();
            s.AddSingleton<ICallerZone>(zone);
        }));
        var user = await RestClient.NewAsync(api, "Work");
        for (var i = 0; i < 3; i++) await user.CreateAsync($"n{i}.md", $"---\nrating: {i}\n---\n# N{i}\n");
        await user.CreateAsync("All.md", "# All\n```base\nviews:\n  - type: table\n    name: All\n```\n");
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(Ct);

        zone.Hold();
        var run = user.SendAsync(HttpMethod.Post, "/api/vaults/Work/query", new { path = "All.md", args = new { } }, cancel: stop.Token);
        await zone.Asked.WaitAsync(Ct);
        await stop.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => run);
        // The abort reached the run, which went on from where it waited.
        Assert.True(await zone.Released.WaitAsync(Ct));

        // The place it held is free again: the next run isn't busy.
        var next = await RunAsync(user, new { path = "All.md", args = new { } });
        Assert.Equal(HttpStatusCode.OK, next.StatusCode);
    }

    /// <summary>UTC for every caller; once held, the next run that asks for it waits there until its request is aborted.</summary>
    private sealed class HeldZone : ICallerZone
    {
        private readonly TaskCompletionSource _asked = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource<bool> _released = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _held;

        public Task Asked => _asked.Task;

        /// <summary>True once the held run's request was aborted and it went on.</summary>
        public Task<bool> Released => _released.Task;

        public void Hold() => Volatile.Write(ref _held, 1);

        public async Task<TimeZoneInfo> ZoneAsync(CancellationToken ct)
        {
            if (Interlocked.Exchange(ref _held, 0) == 1)
            {
                _asked.TrySetResult();
                await Task.Delay(Timeout.Infinite, ct).ContinueWith(_ => { }, TaskScheduler.Default);
                _released.TrySetResult(ct.IsCancellationRequested);
            }

            return TimeZoneInfo.Utc;
        }
    }

    [Fact]
    public async Task The_vaults_queries_come_listed_with_their_first_sentence_and_parameters()
    {
        var user = await PeopleAsync();
        await user.CreateAsync("Queries/Due.md", "---\ntype: query\n---\n# Due soon\n\nWhat is due in the next days. Sorted by date.\n\n```base\nviews:\n  - type: table\n    name: All\n```\n");
        await user.CreateAsync("Plain.md", "# Plain\n\nA note that mentions a query but isn't one.\n");
        await user.CreateFileAsync("Everyone.base", "views:\n  - type: table\n    name: All\n"u8.ToArray());

        var listed = await OkAsync(await user.GetAsync("/api/vaults/Work/queries"));

        Assert.Equal(["Everyone.base", "Queries/Birthdays.md", "Queries/Due.md"], listed.AsArray().Select(q => q!["path"]!.GetValue<string>()));
        var due = listed[2]!;
        Assert.Equal("Due soon", due["title"]!.GetValue<string>());
        Assert.Equal("What is due in the next days.", due["sentence"]!.GetValue<string>());
        Assert.Empty(due["params"]!.AsArray());
        var month = listed[1]!["params"]![0]!;
        Assert.Equal("month", month["name"]!.GetValue<string>());
        Assert.Equal("number", month["type"]!.GetValue<string>());
        Assert.True(month["required"]!.GetValue<bool>());
        Assert.Null(listed[0]!["sentence"]);
    }

    [Fact]
    public async Task The_queries_of_a_vault_the_caller_cant_read_are_not_found()
    {
        var user = await PeopleAsync();

        using var response = await user.GetAsync("/api/vaults/Elsewhere/queries");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
