// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Publishing;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Dav;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Protocol;

namespace Kumbu.Server.Tests.Proposals;

/// <summary>
/// ADR 0208, the table of docs/superpowers/specs/2026-12-22-changes-outside-own-vaults-design.md: every way content can
/// change in a shared vault. An agent without its person's trust changes nothing; with it, and for a person, what another
/// member left can still be brought back; and a change made for a state that has moved on isn't made.
/// </summary>
[Collection("app")]
public sealed class ChangePathTests(KumbuAppFactory app)
{
    private const string BobsNote = "Bob's plan ends here #garden\n";
    private const string BobsLinking = "See [[a]], says Bob\n";
    private const string BobsData = "bob;1\n";
    private const string BobsTask = "- [ ] Bob waters\n";
    private const string BobsEntry = "---\nwhen: 2037-05-04\ntask: open\nhandoff: tidy\n---\nBob's day\n";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private static string Text(CallToolResult result) => string.Join("\n", result.Content.OfType<TextContentBlock>().Select(b => b.Text));

    /// <summary>Alice's vault Team with Bob in it, whose writes are the last ones there, and a key of Alice's agent.</summary>
    private sealed record Team(RestClient Alice, RestClient Bob, string Id, string Agent, IReadOnlyDictionary<string, string> Versions)
    {
        public async Task<UnlockedVault> VaultAsync() =>
            (await Alice.Api.Services.GetRequiredService<VaultCatalog>().OpenForUserAsync(Alice.User.Id, Alice.UserKey, Ct)).Single(v => v.Id == Id).Vault;

        /// <summary>Everything the vault holds, its history, trash and checkpoints included: equal before and after when nothing changed.</summary>
        public async Task<string> StateAsync()
        {
            var vault = await VaultAsync();
            var lines = vault.Notes.Values.Select(n => $"note {n.Note.Path} {n.Note.Revision} {n.Note.Version} {n.Note.History.Count}")
                .Concat(vault.Attachments.Values.Select(a => $"file {a.Attachment.Path} {a.Attachment.Revision} {a.Attachment.Version}"))
                .Concat(vault.Trash.Select(t => $"trash {t.Trashed.Note.Path} {t.Trashed.Note.Version}"))
                .Concat(vault.AttachmentTrash.Select(t => $"trash {t.Trashed.Attachment.Path} {t.Trashed.Attachment.Version}"))
                .Concat(vault.Checkpoints.Select(c => $"checkpoint {c.Checkpoint.Name}"));
            return string.Join('\n', lines.Order(StringComparer.Ordinal));
        }

        /// <summary>Every text that can be read or brought back: current, earlier, or in the trash.</summary>
        public async Task<IReadOnlySet<string>> KeptAsync()
        {
            var vault = await VaultAsync();
            return vault.Notes.Values.Select(n => n.Note).Concat(vault.Trash.Select(t => t.Trashed.Note))
                .SelectMany(n => n.History.Select(h => h.Content).Prepend(n.Content)).ToHashSet(StringComparer.Ordinal);
        }

        /// <summary>The same for files, by version.</summary>
        public async Task<IReadOnlySet<string>> KeptFilesAsync()
        {
            var vault = await VaultAsync();
            return vault.Attachments.Values.Select(a => a.Attachment).Concat(vault.AttachmentTrash.Select(t => t.Trashed.Attachment))
                .SelectMany(a => a.History.Select(h => h.State.Version).Prepend(a.Version)).ToHashSet(StringComparer.Ordinal);
        }
    }

    private async Task<Team> TeamAsync(bool trusted = false)
    {
        var alice = await RestClient.NewAsync(Api, vault: "Team");
        var bob = await RestClient.NewAsync(Api, vault: "Bobs");
        await alice.ShareWithAsync(bob, "Team", MemberRole.Maintain);
        var id = await alice.VaultIdAsync();
        var versions = new Dictionary<string, string>();
        using (var board = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Team/board")) Assert.True(board.IsSuccessStatusCode);
        using (var card = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Team/board/cards", new { title = "Card", column = "Backlog" })) Assert.True(card.IsSuccessStatusCode, await card.Content.ReadAsStringAsync(Ct));
        (string Path, string Text)[] bobs = [("a.md", BobsNote), ("f/b.md", BobsLinking), ("t.md", BobsTask), ("d.md", BobsEntry), ("gone.md", "Bob had this\n")];
        foreach (var (path, _) in bobs) versions[path] = await alice.CreateAsync(path, "Alice was first\n");
        // The checkpoint holds Alice's states, so that restoring it replaces Bob's.
        using (var checkpoint = await bob.SendAsync(HttpMethod.Post, "/api/vaults/Team/checkpoints", new { name = "cp" })) Assert.True(checkpoint.IsSuccessStatusCode);
        foreach (var (path, text) in bobs)
        {
            using var put = await bob.SendAsync(HttpMethod.Put, $"/api/notes/Team/{path}", new { content = text, version = versions[path] });
            Assert.True(put.IsSuccessStatusCode, await put.Content.ReadAsStringAsync(Ct));
            versions[path] = (await RestClient.JsonAsync(put))["version"]!.GetValue<string>();
        }

        var file = new ByteArrayContent(Encoding.UTF8.GetBytes(BobsData));
        using (var put = await bob.SendContentAsync(HttpMethod.Put, "/api/files/Team/d.csv", file))
        {
            Assert.True(put.IsSuccessStatusCode, await put.Content.ReadAsStringAsync(Ct));
            versions["d.csv"] = (await RestClient.JsonAsync(put))["version"]!.GetValue<string>();
        }

        using (var gone = await bob.SendAsync(HttpMethod.Delete, "/api/notes/Team/gone.md")) Assert.True(gone.IsSuccessStatusCode);

        if (trusted) await Share.TrustAgentsAsync(Api.Services, alice.User.Id, id);
        var (key, _) = await Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            alice.User, alice.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [id] = KeyRight.Maintain }, Ct, kind: ApiKeyKind.Agent);
        return new Team(alice, bob, id, key, versions);
    }

    /// <summary>The ways over MCP, by row of the table: a shell command, or a tool with its arguments; <c>{a}</c> stands for the version of a.md.</summary>
    private static readonly (string Row, string Tool, string Call)[] ByTool =
    [
        ("S2", "write", """{"path":"/Team/d.csv","content":"agent;2\n","version":"{d.csv}"}"""),
        ("S2", "edit", """{"path":"/Team/d.csv","new_text":"agent;2\n","version":"{d.csv}"}"""),
        ("S7", "sh", "rm /Team/a.md"),
        ("S7", "sh", "rm /Team/d.csv"),
        ("S8", "sh", "mv /Team/a.md /Team/c.md"),
        ("S8", "sh", "mv /Team/f/ /Team/g/"),
        ("S8", "sh", "archive /Team/a.md"),
        ("S9", "sh", "cp /Team/a.md /Team/z.md"),
        ("S10", "sh", "mkdir /Team/new"),
        ("S12", "sh", "restore /Team/gone.md"),
        ("S13", "sh", "mkcp /Team mine"),
        ("S14", "sh", "restore --checkpoint cp /Team/a.md"),
        ("S17", "board", """{"vault":"Team","action":"add","title":"New","column":"Backlog"}"""),
        ("S17", "board", """{"vault":"Team","action":"move","card":"Card","column":"Doing"}"""),
        ("S17", "board", """{"vault":"Team","action":"update","card":"Card","tags":["x"]}"""),
        ("S17", "board", """{"vault":"Team","action":"rename_column","from":"Doing","to":"Now"}"""),
        ("S18", "sh", "calendar set /Team/a.md --when 2037-05-05"),
        ("S18", "sh", "calendar move /Team/d.md 2037-05-05"),
        ("S18", "sh", "calendar close /Team/d.md"),
        ("S18", "sh", "calendar unset /Team/d.md"),
        ("S19", "sh", "handoff done /Team/d.md"),
    ];

    /// <summary>The ways over REST that a key reaches: method, route, body.</summary>
    private static readonly (string Row, string Method, string Url, string? Body)[] ByRoute =
    [
        ("S1", "PUT", "/api/notes/Team/a.md", """{"content":"changed\n","version":"{a.md}"}"""),
        ("S1", "PUT", "/api/notes/Team/new.md", """{"content":"new\n"}"""),
        ("S7", "DELETE", "/api/notes/Team/a.md", null),
        ("S7", "DELETE", "/api/files/Team/d.csv", null),
        ("S3", "PUT", "/api/files/Team/d.csv?version={d.csv}", """{"any":"bytes"}"""),
        ("S4", "POST", "/api/upload/Team", """{"onConflict":"replace","files":[{"path":"a.md","content":"dropped\n"}]}"""),
        ("S8", "POST", "/api/move", """{"from":"/Team/a.md","to":"/Team/c.md"}"""),
        ("S9", "POST", "/api/copy", """{"from":"/Team/a.md","to":"/Team/z.md"}"""),
        ("S12", "POST", "/api/restore/Team/gone.md", "{}"),
        ("S13", "POST", "/api/vaults/Team/checkpoints", """{"name":"mine"}"""),
        ("S17", "POST", "/api/vaults/Team/board/cards", """{"title":"New","column":"Backlog"}"""),
        ("S17", "POST", "/api/vaults/Team/board/move", """{"card":"Card","column":"Doing"}"""),
        ("S17", "POST", "/api/vaults/Team/board/update", """{"card":"Card","tags":["x"]}"""),
        ("S17", "POST", "/api/vaults/Team/board/rename-column", """{"from":"Doing","to":"Now"}"""),
        ("S18", "POST", "/api/vaults/Team/calendar/move", """{"path":"/Team/d.md","when":"2037-05-05"}"""),
        ("S18", "POST", "/api/vaults/Team/calendar/close", """{"path":"/Team/d.md"}"""),
        ("S18", "POST", "/api/vaults/Team/calendar/unset", """{"path":"/Team/d.md"}"""),
        ("S19", "POST", "/api/vaults/Team/handoff/remove", """{"path":"/Team/d.md"}"""),
        ("S19", "POST", "/api/vaults/Team/flag", """{"path":"/Team/a.md","flag":"important"}"""),
        ("S19", "POST", "/api/vaults/Team/similar/link", """{"path":"/Team/a.md","target":"/Team/t.md"}"""),
        ("S19", "POST", "/api/vaults/Team/similar/not-related", """{"path":"/Team/a.md","other":"/Team/t.md"}"""),
        ("S29", "POST", "/api/vaults/Team/tasks/tick", """{"path":"/Team/t.md","line":1,"text":"Bob waters","status":"x"}"""),
        ("S30", "PUT", "/api/vaults/Team/properties/weight/type", """{"type":"number"}"""),
    ];

    private static string Filled(Team team, string text) =>
        team.Versions.Aggregate(text, (t, v) => t.Replace("{" + v.Key + "}", v.Value, StringComparison.Ordinal));

    private static async Task<(bool Error, string Text)> CallAsync(Team team, string tool, string call)
    {
        call = Filled(team, call);
        if (tool == "sh") return await team.Alice.ShAsync(call, team.Agent);
        var args = JsonNode.Parse(call)!.AsObject().ToDictionary(a => a.Key, a => (object?)a.Value);
        var result = await team.Alice.ToolAsync(tool, args, team.Agent);
        return (result.IsError ?? false, Text(result));
    }

    private static async Task<(HttpStatusCode Status, string Text)> SendAsync(Team team, string method, string url, string? body, string? bearer)
    {
        using var response = await team.Alice.SendAsync(new HttpMethod(method), Filled(team, url), body is null ? null : JsonNode.Parse(Filled(team, body)), bearer);
        return (response.StatusCode, await response.Content.ReadAsStringAsync(Ct));
    }

    private static async Task AssertBobsKeptAsync(Team team, string way, string note = BobsNote)
    {
        var kept = await team.KeptAsync();
        foreach (var text in new[] { note, BobsLinking, BobsTask, BobsEntry }) Assert.True(kept.Contains(text), $"{way} lost: {text}");
        Assert.True((await team.KeptFilesAsync()).Contains(team.Versions["d.csv"]), $"{way} lost Bob's file");
        Assert.Contains((await team.VaultAsync()).Checkpoints, c => c.Checkpoint.Name == "cp");
    }

    [Fact]
    public async Task An_agent_without_trust_changes_nothing_by_any_way()
    {
        var team = await TeamAsync();
        var before = await team.StateAsync();

        foreach (var (row, tool, call) in ByTool)
        {
            var (error, text) = await CallAsync(team, tool, call);
            Assert.True(error && text.Contains("waits for a person's approval", StringComparison.Ordinal), $"{row} {tool} {call}: {text}");
            Assert.True(before == await team.StateAsync(), $"{row} {tool} {call} changed the vault");
        }

        foreach (var (row, method, url, body) in ByRoute)
        {
            var (status, text) = await SendAsync(team, method, url, body, team.Agent);
            Assert.True(status == HttpStatusCode.Forbidden && text.Contains(Refusals.NeedsApproval, StringComparison.Ordinal), $"{row} {method} {url}: {status} {text}");
            Assert.True(before == await team.StateAsync(), $"{row} {method} {url} changed the vault");
        }

        // The upload tool, the replace tool, and the checkpoint only a person removes.
        foreach (var (tool, call) in new[]
        {
            ("upload", """{"path":"/Team/p.png"}"""), ("sh", "rmcp /Team cp"),
            ("replace", """{"path":"/Team","old_text":"Bob","new_text":"Eve","plan":"x"}"""),
        })
        {
            var (error, text) = await CallAsync(team, tool, call);
            Assert.True(error, $"{tool} {call}: {text}");
        }

        Assert.Equal(before, await team.StateAsync());
    }

    [Fact]
    public async Task What_an_agent_may_propose_is_written_only_by_its_persons_yes()
    {
        var team = await TeamAsync();
        var before = await team.StateAsync();
        foreach (var (tool, call) in new[]
        {
            ("write", """{"path":"/Team/a.md","content":"agent\n","version":"{a.md}"}"""),
            ("edit", """{"path":"/Team/t.md","old_text":"waters","new_text":"rests","version":"{t.md}"}"""),
        })
        {
            var (error, text) = await CallAsync(team, tool, call);
            Assert.False(error, text);
        }

        Assert.Equal(before, await team.StateAsync());

        using var list = await team.Alice.GetAsync("/api/proposals");
        foreach (var listed in (await RestClient.JsonAsync(list))["proposals"]!.AsArray())
        {
            var url = $"/api/proposals/{listed!["id"]!.GetValue<string>()}";
            using var seen = await team.Alice.GetAsync(url);
            var proposal = await RestClient.JsonAsync(seen);
            var answer = new
            {
                revision = proposal["revision"]!.GetValue<long>(),
                seen = proposal["notes"]!.AsArray().Select(n => new { path = n!["path"]!.GetValue<string>(), version = n["version"]?.GetValue<string>() }).ToArray(),
            };
            using (var other = await team.Bob.SendAsync(HttpMethod.Post, $"{url}/approve", answer)) Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);
            using (var agent = await team.Alice.SendAsync(HttpMethod.Post, $"{url}/approve", answer, team.Agent)) Assert.Equal(HttpStatusCode.Forbidden, agent.StatusCode);
            using (var yes = await team.Alice.SendAsync(HttpMethod.Post, $"{url}/approve", answer)) Assert.Equal(HttpStatusCode.NoContent, yes.StatusCode);
        }

        Assert.NotEqual(before, await team.StateAsync());
        await AssertBobsKeptAsync(team, "an approval");
    }

    public static TheoryData<int> Tools => [.. Enumerable.Range(0, ByTool.Length)];

    public static TheoryData<int> Routes => [.. Enumerable.Range(0, ByRoute.Length)];

    [Theory]
    [MemberData(nameof(Tools))]
    public async Task A_trusted_agents_change_keeps_what_another_left(int way)
    {
        var (row, tool, call) = ByTool[way];
        var team = await TeamAsync(trusted: true);
        var before = await team.StateAsync();

        var (error, text) = await CallAsync(team, tool, call);

        Assert.False(error, $"{row}: {text}");
        Assert.NotEqual(before, await team.StateAsync());
        await AssertBobsKeptAsync(team, $"{row} {tool} {call}");
    }

    [Theory]
    [MemberData(nameof(Routes))]
    public async Task A_persons_change_keeps_what_another_left(int way)
    {
        var (row, method, url, body) = ByRoute[way];
        var team = await TeamAsync();
        var before = await team.StateAsync();

        var (status, text) = await SendAsync(team, method, url, body, bearer: null);

        Assert.True((int)status < 300, $"{row} {method} {url}: {status} {text}");
        Assert.NotEqual(before, await team.StateAsync());
        await AssertBobsKeptAsync(team, $"{row} {method} {url}");
    }

    [Fact]
    public async Task Changing_many_notes_at_once_keeps_what_another_left_and_needs_the_state_it_showed()
    {
        var team = await TeamAsync(trusted: true);
        var args = """{"path":"/Team","old_text":"Bob","new_text":"Eve"}""";
        var (_, preview) = await CallAsync(team, "replace", args);
        var plan = Regex.Match(preview, @"plan: (\S+)").Groups[1].Value;
        using (var folder = await team.Alice.SendAsync(HttpMethod.Post, "/api/vaults/Team/checkpoints/cp/preview"))
        {
            Assert.Equal(HttpStatusCode.OK, folder.StatusCode);
            var shown = (await RestClient.JsonAsync(folder))["plan"]?.GetValue<string>();

            // Bob writes on after both previews.
            using (var put = await team.Bob.SendAsync(HttpMethod.Put, "/api/notes/Team/a.md", new { content = "Bob again\n", version = team.Versions["a.md"] })) Assert.True(put.IsSuccessStatusCode);
            var before = await team.StateAsync();
            var (stale, text) = await CallAsync(team, "replace", args[..^1] + $",\"plan\":\"{plan}\"}}");
            Assert.True(stale, text);
            using (var restore = await team.Alice.SendAsync(HttpMethod.Post, "/api/vaults/Team/checkpoints/cp/restore", new { plan = shown ?? "none" })) Assert.Equal(HttpStatusCode.Conflict, restore.StatusCode);
            Assert.Equal(before, await team.StateAsync());
        }

        (_, preview) = await CallAsync(team, "replace", args);
        plan = Regex.Match(preview, @"plan: (\S+)").Groups[1].Value;
        var (error, applied) = await CallAsync(team, "replace", args[..^1] + $",\"plan\":\"{plan}\"}}");
        Assert.False(error, applied);
        // Bob's second state of a.md replaced his first within the same changeset, so it is the one to keep.
        await AssertBobsKeptAsync(team, "S5 replace", "Bob again\n");

        using (var again = await team.Alice.SendAsync(HttpMethod.Post, "/api/vaults/Team/checkpoints/cp/preview"))
        {
            var shown = (await RestClient.JsonAsync(again))["plan"]!.GetValue<string>();
            using var restore = await team.Alice.SendAsync(HttpMethod.Post, "/api/vaults/Team/checkpoints/cp/restore", new { plan = shown });
            Assert.True(restore.IsSuccessStatusCode, await restore.Content.ReadAsStringAsync(Ct));
        }

        await AssertBobsKeptAsync(team, "S14 checkpoint restore", "Bob again\n");
    }

    [Fact]
    public async Task A_change_made_for_an_older_state_isnt_made()
    {
        var team = await TeamAsync(trusted: true);
        using (var put = await team.Bob.SendAsync(HttpMethod.Put, "/api/notes/Team/a.md", new { content = "Bob again\n", version = team.Versions["a.md"] })) Assert.True(put.IsSuccessStatusCode);
        using (var put = await team.Bob.SendContentAsync(HttpMethod.Put, $"/api/files/Team/d.csv?version={team.Versions["d.csv"]}", new ByteArrayContent("bob;2\n"u8.ToArray()))) Assert.True(put.IsSuccessStatusCode);
        var before = await team.StateAsync();

        foreach (var (tool, call) in new[]
        {
            ("write", """{"path":"/Team/a.md","content":"agent\n","version":"{a.md}"}"""),
            ("write", """{"path":"/Team/a.md","content":"agent\n"}"""),
            ("edit", """{"path":"/Team/a.md","old_text":"Bob","new_text":"Eve","version":"{a.md}"}"""),
            ("write", """{"path":"/Team/d.csv","content":"agent\n","version":"{d.csv}"}"""),
            ("sh", "mv /Team/t.md /Team/a.md"),
            ("sh", "cp /Team/t.md /Team/a.md"),
        })
        {
            var (error, text) = await CallAsync(team, tool, call);
            Assert.True(error, $"{tool} {call}: {text}");
        }

        foreach (var (method, url, body) in new[]
        {
            ("PUT", "/api/notes/Team/a.md", """{"content":"x\n","version":"{a.md}"}"""), ("PUT", "/api/notes/Team/a.md", """{"content":"x\n"}"""),
            ("POST", "/api/vaults/Team/tasks/tick", """{"path":"/Team/t.md","line":1,"text":"another","status":"x"}"""),
        })
        {
            var (status, text) = await SendAsync(team, method, url, body, bearer: null);
            Assert.True(status == HttpStatusCode.Conflict, $"{method} {url}: {status} {text}");
        }

        Assert.Equal(before, await team.StateAsync());
    }

    [Fact]
    public async Task One_writer_never_pushes_out_the_last_state_another_left()
    {
        var team = await TeamAsync(trusted: true);
        async Task<string> VersionAsync() => (await team.VaultAsync()).Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note.Version;
        async Task RunAsync(string tool, string call)
        {
            var (error, text) = await CallAsync(team, tool, call);
            Assert.False(error, text);
        }

        // Each restore makes a version of its own, also within one changeset: so the agent has two texts to go back and forth between.
        await RunAsync("write", """{"path":"/Team/a.md","content":"one\n","version":"{a.md}"}""");
        await RunAsync("sh", $"restore /Team/a.md {team.Versions["a.md"]}");
        await RunAsync("write", $$"""{"path":"/Team/a.md","content":"two\n","version":"{{await VersionAsync()}}"}""");
        for (var i = 0; i < 15; i++) await RunAsync("sh", $"restore /Team/a.md {VersionToken.Of(i % 2 == 0 ? "one\n" : "two\n")}");

        await AssertBobsKeptAsync(team, "fifteen restores");
        Assert.Equal(NoteWriter.HistoryLimit, (await team.VaultAsync()).Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note.History.Count);
    }

    [Fact]
    public async Task Only_a_person_removes_a_checkpoint_in_a_shared_vault_or_of_skills()
    {
        var team = await TeamAsync(trusted: true);
        var (error, text) = await CallAsync(team, "sh", "rmcp /Team cp");
        Assert.True(error, text);
        using (var rest = await team.Alice.SendAsync(HttpMethod.Delete, "/api/vaults/Team/checkpoints/cp", bearer: team.Agent)) Assert.Equal(HttpStatusCode.Forbidden, rest.StatusCode);
        Assert.Single((await team.VaultAsync()).Checkpoints);
        using (var person = await team.Alice.SendAsync(HttpMethod.Delete, "/api/vaults/Team/checkpoints/cp")) Assert.True(person.IsSuccessStatusCode);

        var alice = await RestClient.NewAsync(Api, vault: "Mine");
        var key = await alice.KeyAsync("Claude", KeyRight.Maintain);
        Assert.False((await alice.ShAsync("mkcp /Mine plain", key)).IsError);
        Assert.False((await alice.ShAsync("rmcp /Mine plain", key)).IsError);
        await alice.CreateAsync("_skills/tidy/SKILL.md", "---\nname: tidy\ndescription: x\n---\nTidy up.\n");
        Assert.False((await alice.ShAsync("mkcp /Mine skills", key)).IsError);
        Assert.True((await alice.ShAsync("rmcp /Mine skills", key)).IsError);
    }

    [Fact]
    public async Task A_paired_devices_key_opens_nothing_over_mcp()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Mine");
        await alice.CreateAsync("a.md", "x\n");
        var device = await alice.KeyAsync("Phone", KeyRight.Write, ApiKeyKind.Device);

        foreach (var (method, path) in new[] { ("POST", "/mcp"), ("POST", "/MCP"), ("POST", "/mcp/"), ("GET", "/mcp"), ("DELETE", "/mcp"), ("GET", "/mcp/sse") })
        {
            using var response = await alice.SendAsync(new HttpMethod(method), path, method == "POST" ? new { jsonrpc = "2.0", id = 1, method = "tools/list" } : null, device);
            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{method} {path}: {response.StatusCode}");
        }

        using var rest = await alice.GetAsync(alice.Url("a.md"), device);
        Assert.Equal(HttpStatusCode.OK, rest.StatusCode);
    }

    [Fact]
    public async Task A_request_begun_before_the_vault_was_shared_writes_nothing_after()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Mine");
        var bob = await RestClient.NewAsync(Api, vault: "Bobs");
        var id = await alice.VaultIdAsync();
        var (key, info) = await Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            alice.User, alice.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [id] = KeyRight.Maintain }, Ct, kind: ApiKeyKind.Agent);
        var keyId = info.Id;
        var store = new EncryptedNoteStore(Api.Services.GetRequiredService<VaultCatalog>(), new ApiKeyCredential(keyId, key));
        var note = new StoredNote(Kumbu.Core.Paths.VaultPath.Root.Child("Mine").Child("a.md"), "x\n", 1, "Claude", DateTime.UtcNow, [], Ref: WriterRef.ForOwner(WriterRef.Agent, keyId));

        // The request has its vaults open; then the vault is shared, and only then it writes.
        Assert.Null(await store.GetAsync(note.Path, Ct));
        await alice.CreateAsync("b.md", "y\n");
        var access = (await store.UnlockedVaultsAsync(Ct)).Single() with { MayPublish = true };
        await alice.ShareWithAsync(bob, "Mine");

        foreach (var write in new Func<Task>[]
        {
            () => store.TryCreateAsync(note, Ct),
            () => Api.Services.GetRequiredService<Publications>().PublishAsync(access, store, Kumbu.Core.Paths.VaultPath.Root.Child("Mine").Child("b.md"), alice.User.Id, "Claude", note.Ref!, "https://kumbu.test", Ct),
            () => Api.Services.GetRequiredService<PublicationStore>().ChangeAsync(access, r => r with { Marketplaces = [] }, Ct),
        })
        {
            var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(write);
            Assert.Equal(Refusals.NeedsApproval, refused.Code);
        }
    }

    /// <summary>A preview's plan, then the change it names, as a person's session makes it.</summary>
    private static async Task ApplyAsync(RestClient person, string preview, string apply, JsonObject body)
    {
        using var shown = await person.SendAsync(HttpMethod.Post, preview, body);
        Assert.True(shown.IsSuccessStatusCode, $"{preview}: {await shown.Content.ReadAsStringAsync(Ct)}");
        var answer = await RestClient.JsonAsync(shown);
        body["plan"] = answer["plan"]!.GetValue<string>();
        if (apply == "/api/replace") body["notes"] = new JsonArray([.. answer["notes"]!.AsArray().Select(n => JsonValue.Create(n!["path"]!.GetValue<string>()))]);
        using var applied = await person.SendAsync(HttpMethod.Post, apply, body);
        Assert.True(applied.IsSuccessStatusCode, $"{apply}: {await applied.Content.ReadAsStringAsync(Ct)}");
    }

    [Fact]
    public async Task What_only_a_persons_session_reaches_keeps_what_another_left_and_refuses_a_key()
    {
        foreach (var (row, preview, apply, body) in new[]
        {
            ("S5", "/api/replace/preview", "/api/replace", """{"path":"/Team","find":"Bob","replace":"Eve","regex":false,"ignoreCase":false,"word":false}"""),
            ("S6", "/api/tags/rename/preview", "/api/tags/rename", """{"path":"/Team","from":"garden","to":"yard"}"""),
            ("S7", null, "/api/folders/trash", """{"path":"/Team/f/"}"""),
        })
        {
            var team = await TeamAsync(trusted: true);
            var before = await team.StateAsync();
            var (status, _) = await SendAsync(team, "POST", apply, body, team.Agent);
            Assert.True(status == HttpStatusCode.Forbidden, $"{row} {apply}: {status}");
            Assert.Equal(before, await team.StateAsync());

            if (preview is not null) await ApplyAsync(team.Alice, preview, apply, JsonNode.Parse(body)!.AsObject());
            else
            {
                var (trashed, text) = await SendAsync(team, "POST", apply, body, bearer: null);
                Assert.True((int)trashed < 300, text);
            }

            Assert.NotEqual(before, await team.StateAsync());
            await AssertBobsKeptAsync(team, $"{row} {apply}");
        }
    }

    [Fact]
    public async Task Undoing_a_changeset_keeps_what_another_left_and_stops_at_a_newer_state()
    {
        var team = await TeamAsync(trusted: true);
        var (error, written) = await CallAsync(team, "write", """{"path":"/Team/a.md","content":"agent\n","version":"{a.md}"}""");
        Assert.False(error, written);
        var note = (await team.VaultAsync()).Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note;
        var url = $"/api/vaults/Team/changesets/{note.Changeset!.Id}";

        using (var preview = await team.Alice.SendAsync(HttpMethod.Post, $"{url}/preview", new { }))
        {
            var plan = (await RestClient.JsonAsync(preview))["plan"]!.GetValue<string>();
            using (var put = await team.Bob.SendAsync(HttpMethod.Put, "/api/notes/Team/a.md", new { content = "Bob again\n", version = note.Version })) Assert.True(put.IsSuccessStatusCode);
            var before = await team.StateAsync();
            using var stale = await team.Alice.SendAsync(HttpMethod.Post, $"{url}/revert", new { plan });
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
            Assert.Equal(before, await team.StateAsync());
        }

        await AssertBobsKeptAsync(team, "S16 revert", "Bob again\n");

        // On a state nobody touched since, it goes back to what the changeset found, and what it undoes stays too.
        var undone = await TeamAsync(trusted: true);
        (error, written) = await CallAsync(undone, "write", """{"path":"/Team/a.md","content":"agent\n","version":"{a.md}"}""");
        Assert.False(error, written);
        var changed = (await undone.VaultAsync()).Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note.Changeset!.Id;
        await ApplyAsync(undone.Alice, $"/api/vaults/Team/changesets/{changed}/preview", $"/api/vaults/Team/changesets/{changed}/revert", []);
        Assert.Equal(BobsNote, (await undone.VaultAsync()).Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note.Content);
        Assert.Contains("agent\n", await undone.KeptAsync());
        await AssertBobsKeptAsync(undone, "S16 revert");
    }

    [Fact]
    public async Task Over_WebDAV_nothing_another_left_is_lost_and_If_Match_is_heard()
    {
        var team = await TeamAsync();
        var dav = await DavClient.NewAsync(Api, team.Alice, vaults: new Dictionary<string, string> { ["Team"] = "write" });
        static HttpContent Text(string text) => new ByteArrayContent(Encoding.UTF8.GetBytes(text));
        static Dictionary<string, string> With(string? version, string? to = null)
        {
            var headers = new Dictionary<string, string>();
            if (version is not null) headers["If-Match"] = $"\"{version}\"";
            if (to is not null) headers["Destination"] = $"https://localhost/dav/Team/{to}";
            return headers;
        }

        var before = await team.StateAsync();
        foreach (var (method, content, headers) in new (HttpMethod, HttpContent?, Dictionary<string, string>)[]
        {
            (HttpMethod.Put, Text("x\n"), With("stale")), (HttpMethod.Delete, null, With("stale")), (DavClient.Move, null, With("stale", "z.md")),
        })
        {
            using var stale = await dav.SendAsync(method, "/dav/Team/a.md", content, headers);
            Assert.True(stale.StatusCode == HttpStatusCode.PreconditionFailed, $"{method}: {stale.StatusCode}");
        }

        Assert.Equal(before, await team.StateAsync());

        // A copy and a move onto Bob's notes, a write and a removal: each with the version it was made for, or none.
        foreach (var (method, path, content, headers) in new (HttpMethod, string, HttpContent?, Dictionary<string, string>)[]
        {
            (HttpMethod.Put, "a.md", Text("Alice\n"), With(team.Versions["a.md"])),
            (HttpMethod.Put, "d.csv", Text("alice;1\n"), With(null)),
            (new HttpMethod("COPY"), "a.md", null, With(null, "t.md")),
            (DavClient.Move, "f/b.md", null, With(team.Versions["f/b.md"], "z.md")),
            (HttpMethod.Delete, "d.md", null, With(team.Versions["d.md"])),
        })
        {
            using var done = await dav.SendAsync(method, $"/dav/Team/{path}", content, headers);
            Assert.True(done.IsSuccessStatusCode, $"{method} {path}: {done.StatusCode}");
            await AssertBobsKeptAsync(team, $"{method} {path}");
        }
    }

    [Fact]
    public async Task A_card_the_board_archives_leaves_the_links_in_a_skill_to_a_person()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Mine");
        var key = await alice.KeyAsync("Claude", KeyRight.Maintain);
        await alice.CreateAsync("Board/Board.md", "---\nkumbu-board: 1\ncolumns: [Doing, { Done: [archivable] }]\narchive: { after: 1, minDays: 14 }\n---\n");
        await alice.CreateAsync("Board/Old.md", "---\ncolumn: Done\nmoved: { Done: 2020-01-01 }\n---\n");
        await alice.CreateAsync("Board/New.md", "---\ncolumn: Doing\n---\n");
        const string skill = "---\nname: tidy\ndescription: x\n---\nSee [[Board/Old]].\n";
        await alice.CreateAsync("_skills/tidy/SKILL.md", skill);
        var args = new Dictionary<string, object?> { ["vault"] = "Mine", ["action"] = "move", ["card"] = "New", ["column"] = "Done" };

        var moved = await alice.ToolAsync("board", args, key);

        Assert.False(moved.IsError ?? false, Text(moved));
        Assert.Contains("archiving stopped at 'Old'", Text(moved), StringComparison.Ordinal);
        Assert.Equal(skill, (await alice.ReadAsync("_skills/tidy/SKILL.md"))["content"]!.GetValue<string>());
        Assert.NotNull((await alice.ReadAsync("Board/Old.md"))["content"]);
    }

    [Fact]
    public async Task The_mark_of_a_state_kept_before_a_loss_is_kept_with_the_note()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Mine");
        await alice.CreateAsync("a.md", "x\n");
        var catalog = Api.Services.GetRequiredService<VaultCatalog>();
        var vault = (await catalog.OpenForUserAsync(alice.User.Id, alice.UserKey, Ct)).Single(v => v.Name == "Mine").Vault;
        var note = vault.Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note;

        var read = Payload.From(note with
        {
            History = [new HistoryEntry("2", "x", note.LastWriteAt, Ref: note.Ref, BeforeLoss: true), new HistoryEntry("1", "x", note.LastWriteAt, Ref: note.Ref)],
        }).ToNote(1);

        Assert.Equal([true, false], read.History.Select(h => h.BeforeLoss));
    }

    [Fact]
    public async Task The_mark_of_a_dropped_state_is_kept_with_the_note_and_the_file()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Mine");
        await alice.CreateAsync("a.md", "x\n");
        using (var put = await alice.SendContentAsync(HttpMethod.Put, "/api/files/Mine/d.csv", new ByteArrayContent("1;2\n"u8.ToArray()))) Assert.True(put.IsSuccessStatusCode);
        var catalog = Api.Services.GetRequiredService<VaultCatalog>();
        var vault = (await catalog.OpenForUserAsync(alice.User.Id, alice.UserKey, Ct)).Single(v => v.Name == "Mine").Vault;
        var note = vault.Notes.Values.Single(n => n.Note.Path.Name == "a.md").Note;
        var file = vault.Attachments.Values.Single(a => a.Attachment.Path.Name == "d.csv").Attachment;

        var notes = Payload.From(note with
        {
            History = [new HistoryEntry("2", "x", note.LastWriteAt, Ref: note.Ref, Gap: true), new HistoryEntry("1", "x", note.LastWriteAt, Ref: note.Ref)],
        }).ToNote(1);
        var files = AttachmentPayload.From(file with
        {
            History = [new AttachmentVersion(file.Current, "x", file.LastWriteAt, null, file.Ref, Gap: true), new AttachmentVersion(file.Current, "x", file.LastWriteAt, null, file.Ref)],
        }).ToAttachment(1);

        Assert.Equal([true, false], notes.History.Select(h => h.Gap));
        Assert.Equal([true, false], files.History.Select(h => h.Gap));
    }
}
