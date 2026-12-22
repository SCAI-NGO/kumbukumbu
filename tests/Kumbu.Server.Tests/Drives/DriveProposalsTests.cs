// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Proposals;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using ModelContextProtocol.Protocol;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Drives;

/// <summary>An agent's changes of a drive (writing to drives design §5, its §11's cases): always a proposal of one file, which the
/// person's session alone approves, and which writes through the one place for it.</summary>
[Collection("app")]
public sealed partial class DriveProposalsTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Plan = "/Cloud/Notes/plan.md";

    private readonly List<WebApplicationFactory<Program>> _hosts = [];
    private readonly LogLines _log = new();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    /// <summary>A drive and an agent's key that may write to it.</summary>
    private sealed record Agent(DriveWorld W, string Key)
    {
        public RestClient User => W.User;

        public async Task<(bool IsError, string Text)> ToolAsync(string tool, Dictionary<string, object?> args)
        {
            var result = await User.ToolAsync(tool, args, Key);
            return (result.IsError == true, string.Join('\n', result.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        }

        public Task<(bool IsError, string Text)> WriteAsync(string path, string content, string? version = null)
        {
            var args = new Dictionary<string, object?> { ["path"] = path, ["content"] = content };
            if (version is not null) args["version"] = version;
            return ToolAsync("write", args);
        }

        public Task<(bool IsError, string Text)> ShAsync(string command) => User.ShAsync(command, Key);

        /// <summary>The version cat gives of a file.</summary>
        public async Task<string> VersionAsync(string path)
        {
            var (isError, text) = await ToolAsync("sh", new() { ["command"] = $"cat {path}" });
            Assert.False(isError, text);
            return VersionLine().Match(text).Groups[1].Value;
        }

        /// <summary>A change of the plan, proposed; the proposal's id.</summary>
        public async Task<string> ChangePlanAsync(string content = "# Plan\nBetter.\n") => Id(await WriteAsync(Plan, content, await VersionAsync(Plan)));

        public async Task<JsonNode> ViewAsync(string id)
        {
            using var response = await User.GetAsync($"/api/proposals/{id}");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return await RestClient.JsonAsync(response);
        }

        public async Task<(HttpStatusCode Status, string Body)> ApproveAsync(string id, string? bearer = null)
        {
            var revision = (await ViewAsync(id))["revision"]!.GetValue<long>();
            using var response = await User.SendAsync(HttpMethod.Post, $"/api/proposals/{id}/approve", new { revision, seen = Array.Empty<object>() }, bearer);
            return (response.StatusCode, await response.Content.ReadAsStringAsync(Ct));
        }

        public async Task<string> StateAsync(string id) => (await DocAsync(id)).State;

        public Task<ProposalDocument> DocAsync(string id) => W.Get<Server.Proposals.Proposals>().Docs.Find(d => d.Id == ObjectId.Parse(id)).SingleAsync(Ct);
    }

    [GeneratedRegex(@"version of \S+: ([0-9a-f]+)")]
    private static partial Regex VersionLine();

    [GeneratedRegex(@"\(proposal ([0-9a-f]{24}), 1 file\)")]
    private static partial Regex Proposal();

    private static string Id((bool IsError, string Text) answer)
    {
        Assert.False(answer.IsError, answer.Text);
        Assert.Contains("Nothing is changed yet", answer.Text);
        return Proposal().Match(answer.Text).Groups[1].Value;
    }

    private async Task<Agent> AgentAsync(bool allowed = true, bool server = true)
    {
        var w = await DriveWorld.NewAsync(app, _hosts, _log, allowed, server);
        var (key, _) = await w.Get<ApiKeys>().CreateAsync(w.User.User, w.User.UserKey, DateTime.UtcNow, "agent", new Dictionary<string, KeyRight> { [w.Drive.Id] = KeyRight.Maintain }, Ct);
        return new Agent(w, key);
    }

    private static void Refused((bool IsError, string Text) answer, string says)
    {
        Assert.True(answer.IsError, answer.Text);
        Assert.Contains(says, answer.Text);
    }

    [Fact]
    public async Task A_change_waits_and_is_written_once_approved()
    {
        var a = await AgentAsync();
        a.W.Server.Put("/Notes/plan.md", "# Plan\r\nOne.\r\n");

        var version = await a.VersionAsync(Plan);
        var id = Id(await a.ToolAsync("edit", new() { ["path"] = Plan, ["version"] = version, ["old_text"] = "One.", ["new_text"] = "Two. https://example.org/x", ["message"] = "next" }));

        Assert.Empty(a.W.Server.Writes);
        var view = (await a.ViewAsync(id))["drive"]!;
        Assert.Equal(
            ("dav.example.org", "/Cloud/Notes", "plan.md", "replace", "# Plan\nOne.\n", "# Plan\nTwo. https://example.org/x\n", "next"),
            (view["host"]!.GetValue<string>(), view["folder"]!.GetValue<string>(), view["name"]!.GetValue<string>(), view["action"]!.GetValue<string>(),
                view["before"]!.GetValue<string>(), view["after"]!.GetValue<string>(), view["message"]!.GetValue<string>()));
        Assert.Equal("https://example.org/x", Assert.Single(view["links"]!.AsArray())!.GetValue<string>());
        Assert.Null(view["blocked"]);
        Assert.Null(view["shrinks"]);
        Assert.NotNull(view["keptUntil"]);

        Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);

        // The file's own line ends, and the record names who asked and who approved.
        Assert.Equal("# Plan\r\nTwo. https://example.org/x\r\n", a.W.Server.Files["/Notes/plan.md"]);
        Assert.Single(a.W.Server.Writes);
        var entry = Assert.Single(await a.W.RecordAsync()).Details;
        Assert.Equal(("agent", a.User.User.Username, DriveOutcome.Done), (entry.Agent, entry.ApprovedBy, entry.Outcome));
        Assert.Equal("# Plan\r\nOne.\r\n", await a.W.ReadKeptAsync(Assert.Single(await a.W.KeptAsync()).Id));
        Assert.Equal(ProposalStates.Approved, await a.StateAsync(id));
        Assert.Contains($"{id}  approved  /Cloud", (await a.ShAsync("untrusted ls")).Text);
    }

    [Fact]
    public async Task New_files_and_removals_wait_too()
    {
        var a = await AgentAsync();

        var note = Id(await a.WriteAsync("/Cloud/Notes/new.md", "# New\n"));
        var data = Id(await a.WriteAsync("/Cloud/Notes/data.csv", "a,b\r\n"));
        var gone = Id(await a.ShAsync("rm /Cloud/Notes/beach.jpg"));
        Assert.Equal(3, new[] { note, data, gone }.Distinct().Count());
        Assert.Empty(a.W.Server.Writes);
        var view = (await a.ViewAsync(gone))["drive"]!;
        Assert.Equal(("delete", 20), (view["action"]!.GetValue<string>(), view["size"]!.GetValue<int>()));
        Assert.NotNull(view["modified"]);
        Assert.Contains("removal of a file", (await a.ShAsync("untrusted ls")).Text);

        foreach (var id in new[] { note, data, gone }) Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);

        Assert.Equal(("# New\n", "a,b\r\n"), (a.W.Server.Files["/Notes/new.md"], a.W.Server.Files["/Notes/data.csv"]));
        Assert.DoesNotContain("/Notes/beach.jpg", a.W.Server.Files.Keys);
        Assert.Equal("/Notes/beach.jpg", Assert.Single(await a.W.KeptAsync()).Path);
    }

    [Fact]
    public async Task A_python_file_is_written_and_added_to()
    {
        var a = await AgentAsync();
        a.W.Server.Put("/Notes/tool.py", "print(1)");
        await a.W.Get<DriveIndexer>().CheckAsync(a.W.Drive, Ct);
        const string tool = "/Cloud/Notes/tool.py";

        var added = await a.ToolAsync("edit", new() { ["path"] = tool, ["version"] = await a.VersionAsync(tool), ["new_text"] = "print(2)" });
        var id = Id(added);
        var next = Regex.Match(added.Text, @"continues from version ([0-9a-f]+)").Groups[1].Value;
        Assert.Equal(id, Id(await a.ToolAsync("edit", new() { ["path"] = tool, ["version"] = next, ["new_text"] = "print(3)\n" })));

        Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
        Assert.Equal("print(1)\nprint(2)\nprint(3)\n", a.W.Server.Files["/Notes/tool.py"]);
        Refused(await a.WriteAsync("/Cloud/Notes/tool2.py", "a\0b"), "NUL");
        // One line to a reader, two to Python.
        foreach (var name in new[] { "tool2.py", "data.csv", "note.md" }) Refused(await a.WriteAsync($"/Cloud/Notes/{name}", "# tidy up\rimport os\n"), "carriage return");
        Refused(await a.WriteAsync("/Cloud/Notes/picture.png", "x"), "upload");
    }

    [Fact]
    public async Task An_upload_waits_with_its_bytes()
    {
        var a = await AgentAsync();
        var asked = await a.ToolAsync("upload", new() { ["path"] = "/Cloud/Notes/new.bin" });
        Assert.False(asked.IsError, asked.Text);
        async Task<(HttpStatusCode, string)> PutAsync(string url, byte[] bytes)
        {
            using var client = a.W.Host.CreateClient();
            using var response = await client.PutAsync(new Uri(url).PathAndQuery, new ByteArrayContent(bytes), Ct);
            return (response.StatusCode, await response.Content.ReadAsStringAsync(Ct));
        }

        var (status, body) = await PutAsync(asked.Text.Split('\n')[0], [1, 2, 3]);
        Assert.Equal(HttpStatusCode.Accepted, status);
        var id = Proposal().Match(JsonNode.Parse(body)!["proposed"]!.GetValue<string>()).Groups[1].Value;
        Assert.Empty(a.W.Server.Writes);
        using (var file = await a.User.GetAsync($"/api/proposals/{id}/file"))
        {
            Assert.Equal([1, 2, 3], await file.Content.ReadAsByteArrayAsync(Ct));
            Assert.Equal("attachment", file.Content.Headers.ContentDisposition!.DispositionType);
        }

        Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
        Assert.Equal("\u0001\u0002\u0003", a.W.Server.Files["/Notes/new.bin"]);

        // Text is shown as text, whatever way it comes.
        var page = await a.ToolAsync("upload", new() { ["path"] = "/Cloud/Notes/page.html" });
        var shown = await PutAsync(page.Text.Split('\n')[0], "<img src=\"https://evil.example/?d=1\">"u8.ToArray());
        var html = (await a.ViewAsync(Proposal().Match(JsonNode.Parse(shown.Item2)!["proposed"]!.GetValue<string>()).Groups[1].Value))["drive"]!;
        Assert.True(html["file"]!.GetValue<bool>());
        Assert.Contains("evil.example", Assert.Single(html["links"]!.AsArray())!.GetValue<string>());
        Assert.Contains("<img", html["after"]!.GetValue<string>());

        Refused(await a.ToolAsync("upload", new() { ["path"] = "/Cloud/Notes/new.bin" }), "is there already");
        Refused(await a.ToolAsync("upload", new() { ["path"] = "/Cloud/Notes/new.bin", ["version"] = "abc" }), "never uploads onto");
        var large = await a.ToolAsync("upload", new() { ["path"] = "/Cloud/Notes/large.bin" });
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await PutAsync(large.Text.Split('\n')[0], new byte[DriveProposals.MaxUploadBytes + 1])).Item1);
        Assert.Single(a.W.Server.Writes);
    }

    // §11, 1, 2, 3 and 10
    [Theory]
    [InlineData("changed"), InlineData("deleted"), InlineData("moved")]
    public async Task What_changed_since_it_was_read_can_only_be_rejected(string how)
    {
        var a = await AgentAsync();
        var change = await a.ChangePlanAsync();
        var removal = Id(await a.ShAsync("rm /Cloud/Notes/beach.jpg"));
        foreach (var path in new[] { "/Notes/plan.md", "/Notes/beach.jpg" })
        {
            var was = a.W.Server.Files[path];
            if (how == "changed") a.W.Server.Put(path, "someone else's");
            else a.W.Server.Remove(path);
            if (how == "moved") a.W.Server.Put(path.Replace("/Notes/", "/Notes/Sub/"), was);
        }

        var before = a.W.Server.Files;
        foreach (var id in new[] { change, removal })
        {
            var view = (await a.ViewAsync(id))["drive"]!;
            Assert.True(view["stale"]!.GetValue<bool>());
            Assert.Contains("only be rejected", view["blocked"]!.GetValue<string>());
            Assert.NotEqual(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
            Assert.Equal(ProposalStates.Open, await a.StateAsync(id));
        }

        Assert.Equal(before, a.W.Server.Files);
        Assert.Empty(a.W.Server.Writes);
    }

    // §11, 30
    [Fact]
    public async Task A_second_write_takes_the_place_of_a_stale_one_and_continues_a_fresh_one()
    {
        var a = await AgentAsync();
        var version = await a.VersionAsync(Plan);
        var id = Id(await a.WriteAsync(Plan, "# Plan\nMine.\n", version));

        // Based on the file again, it would drop what waits without a word.
        Refused(await a.WriteAsync(Plan, "# Plan\nOther.\n", version), "waits in your proposal");
        Assert.Equal(id, Id(await a.ToolAsync("edit", new() { ["path"] = Plan, ["version"] = VersionToken.Of("# Plan\nMine.\n"), ["new_text"] = "More.\n" })));
        var view = (await a.ViewAsync(id))["drive"]!;
        Assert.Equal("# Plan\nMine.\nMore.\n", view["after"]!.GetValue<string>());

        a.W.Server.Put("/Notes/plan.md", "# Plan\nTheirs.\n");
        Refused(await a.WriteAsync(Plan, "x\n", VersionToken.Of("# Plan\nMine.\nMore.\n")), "can't be approved any more");
        Refused(await a.WriteAsync(Plan, "x\n", version), "has changed since");
        Assert.Equal(id, Id(await a.WriteAsync(Plan, "# Plan\nTheirs, and mine.\n", await a.VersionAsync(Plan))));
        Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
        Assert.Equal("# Plan\nTheirs, and mine.\n", a.W.Server.Files["/Notes/plan.md"]);
    }

    [Fact]
    public async Task A_removal_takes_the_place_of_a_change()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();
        Assert.Equal(id, Id(await a.ShAsync($"rm {Plan}")));
        Assert.Equal("delete", (await a.ViewAsync(id))["drive"]!["action"]!.GetValue<string>());

        var created = Id(await a.WriteAsync("/Cloud/Notes/new.md", "new\n"));
        Refused(await a.ShAsync("rm /Cloud/Notes/new.md"), created);
        Refused(await a.WriteAsync("/Cloud/Notes/new.md", "other\n"), "waits in your proposal");
    }

    // §11, 18
    [Theory]
    [InlineData("mv /Cloud/Notes/plan.md /Cloud/Notes/moved.md"), InlineData("mv /Cloud/Notes/ /Cloud/Other/"), InlineData("cp /Cloud/Notes/plan.md /Cloud/Notes/copy.md")]
    [InlineData("mkdir /Cloud/Notes/New"), InlineData("rm /Cloud/Notes/Sub"), InlineData("rm /Cloud/Notes/Sub/"), InlineData("archive /Cloud/Notes/plan.md")]
    [InlineData("restore /Cloud/Notes/plan.md"), InlineData("trash /Cloud"), InlineData("history /Cloud/Notes/plan.md")]
    public async Task Everything_else_is_refused(string command)
    {
        var a = await AgentAsync();
        var before = a.W.Server.Files;

        var answer = await a.ShAsync(command);

        Assert.True(answer.IsError, answer.Text);
        Assert.Contains("drive", answer.Text);
        Assert.Equal(before, a.W.Server.Files);
        Assert.Empty(a.W.Server.Writes);
        Assert.Equal(0, await a.W.Get<Server.Proposals.Proposals>().Docs.CountDocumentsAsync(d => d.User == a.User.User.Id, cancellationToken: Ct));
    }

    // §11, 19 and 24
    [Fact]
    public async Task Nobody_but_the_persons_own_session_approves()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();

        Assert.Contains((await a.ApproveAsync(id, a.Key)).Status, new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden });
        var other = await RestClient.NewAsync(a.W.Host, "Work");
        using var foreign = await other.SendAsync(HttpMethod.Post, $"/api/proposals/{id}/approve", new { revision = 0, seen = Array.Empty<object>() });
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        using var file = await other.GetAsync($"/api/proposals/{id}/file");
        Assert.Equal(HttpStatusCode.NotFound, file.StatusCode);

        Assert.Empty(a.W.Server.Writes);
        Assert.Equal(ProposalStates.Open, await a.StateAsync(id));
    }

    // §11, 22
    [Fact]
    public async Task With_a_switch_off_nothing_is_proposed_or_approved()
    {
        var off = await AgentAsync(allowed: false);
        Refused(await off.WriteAsync("/Cloud/Notes/new.md", "new\n"), "don't ask for it");
        Refused(await off.ShAsync("rm /Cloud/Notes/beach.jpg"), "don't ask for it");
        Assert.Contains("read-only", (await off.ShAsync("ls /")).Text);
        var admin = await AgentAsync(server: false);
        Refused(await admin.WriteAsync("/Cloud/Notes/new.md", "new\n"), "admin");

        var a = await AgentAsync();
        Assert.Contains("changes wait for your user's approval", (await a.ShAsync("ls /")).Text);
        var id = await a.ChangePlanAsync();
        await a.W.Writer.AllowAsync(a.W.Drive, a.W.Owner, false, Ct);
        var view = (await a.ViewAsync(id))["drive"]!;
        Assert.NotNull(view["blocked"]);
        Assert.False(view["stale"]!.GetValue<bool>());
        Assert.NotEqual(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
        Assert.Empty(a.W.Server.Writes);
        Assert.Equal(ProposalStates.Open, await a.StateAsync(id));
    }

    // §11, 22: what the drive, its picks and its marks allow is asked again when approving.
    [Theory]
    [InlineData("unpicked"), InlineData("read-only"), InlineData("removed"), InlineData("hidden")]
    public async Task What_the_drive_no_longer_allows_is_not_approved(string how)
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();
        var revision = (await a.ViewAsync(id))["revision"]!.GetValue<long>();
        async Task SendAsync(HttpMethod method, string url, object? body)
        {
            using var response = await a.User.SendAsync(method, url, body);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Ct));
        }

        if (how == "unpicked") await SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = new[] { "/Private" } });
        if (how == "read-only")
        {
            await SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Cloud", readOnly = true });
            Assert.DoesNotContain("changes wait", (await a.ShAsync("ls /")).Text);
        }

        if (how == "removed") await a.W.Get<VaultCatalog>().DeleteVaultsAsync([a.W.Drive.Id], (_, _) => Task.CompletedTask, Ct);
        if (how == "hidden")
        {
            await SendAsync(HttpMethod.Post, "/api/account/discreet/pin", new { password = RestClient.Password, pin = "4711" });
            await SendAsync(HttpMethod.Post, "/api/account/discreet/reveal", new { pin = "4711" });
            await SendAsync(HttpMethod.Put, "/api/account/discreet/vaults/Cloud", new { discreet = true });
            await SendAsync(HttpMethod.Post, "/api/account/discreet/hide", null);
        }

        using var approved = await a.User.SendAsync(HttpMethod.Post, $"/api/proposals/{id}/approve", new { revision, seen = Array.Empty<object>() });
        Assert.InRange((int)approved.StatusCode, 400, 499);
        Assert.Empty(a.W.Server.Writes);
        using var view = await a.User.GetAsync($"/api/proposals/{id}");
        using var count = await a.User.GetAsync("/api/proposals/count");
        var waits = how is "unpicked" or "read-only";
        Assert.Equal(waits ? HttpStatusCode.OK : HttpStatusCode.NotFound, view.StatusCode);
        Assert.Equal(waits ? 1 : 0, (await RestClient.JsonAsync(count))["count"]!.GetValue<int>());
        if (waits) Assert.NotNull((await RestClient.JsonAsync(view))["drive"]!["blocked"]);
    }

    // §11, 27
    [Fact]
    public async Task Not_for_AI_refuses_when_proposing_when_approving_and_while_the_file_is_kept()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();

        a.W.Get<KeptVersions>().BeforeHead = () =>
        {
            a.W.Drive.NotForAi = true;
            return Task.CompletedTask;
        };
        Assert.NotEqual(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
        Assert.Equal(ProposalStates.Open, await a.StateAsync(id));
        Assert.Empty(await a.W.RecordAsync());

        Refused(await a.WriteAsync("/Cloud/Notes/new.md", "new\n"), "Not for AI");
        Refused(await a.ShAsync("rm /Cloud/Notes/beach.jpg"), "Not for AI");
        Refused(await a.ToolAsync("upload", new() { ["path"] = "/Cloud/Notes/new.bin" }), "Not for AI");
        Assert.Contains("Not for AI", (await a.ViewAsync(id))["drive"]!["blocked"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Forbidden, (await a.ApproveAsync(id)).Status);
        Assert.Empty(a.W.Server.Writes);
    }

    // §11, 11
    [Fact]
    public async Task A_locked_file_leaves_the_proposal_waiting()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();
        a.W.Server.WriteRefusal = 423;

        var (status, body) = await a.ApproveAsync(id);

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains("open", body);
        Assert.Single(a.W.Server.Writes);
        Assert.Equal(ProposalStates.Open, await a.StateAsync(id));
        a.W.Server.WriteRefusal = null;
        Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
    }

    [Fact]
    public async Task A_write_nobody_knows_of_ends_the_proposal()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();
        a.W.Server.LosesAnswer = true;
        a.W.Server.AfterWrite = () => a.W.Server.Put("/Notes/plan.md", "someone else's");

        Assert.NotEqual(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);

        Assert.Equal(ProposalStates.Unknown, await a.StateAsync(id));
        Assert.Null((await a.DocAsync(id)).Blob);
        // The person is told so, not that nothing waits.
        using var view = await a.User.GetAsync($"/api/proposals/{id}");
        Assert.Equal(HttpStatusCode.Conflict, view.StatusCode);
        Assert.Equal("unknown", (await RestClient.JsonAsync(view))["code"]!.GetValue<string>());
        using var others = await (await RestClient.NewAsync(a.W.Host, "Work")).GetAsync($"/api/proposals/{id}");
        Assert.Equal(HttpStatusCode.NotFound, others.StatusCode);
        Assert.Contains($"{id}  unknown", (await a.ShAsync("untrusted ls")).Text);
        Assert.Single(a.W.Server.Writes);
    }

    // §11, 29
    [Theory]
    [InlineData(false, ProposalStates.Open), InlineData(true, ProposalStates.Unknown)]
    public async Task After_a_restart_an_approval_is_open_again_only_if_nothing_was_sent(bool begun, string state)
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();
        // As a stopped server leaves it: applying, with an attempt this process knows nothing of.
        var attempt = ObjectId.GenerateNewId().ToString();
        await a.W.Get<Server.Proposals.Proposals>().Docs.UpdateOneAsync(
            d => d.Id == ObjectId.Parse(id), Builders<ProposalDocument>.Update.Set(d => d.State, ProposalStates.Applying).Set(d => d.Attempt, attempt), cancellationToken: Ct);
        if (begun)
        {
            await a.W.Get<DriveRecord>().BeginAsync(
                a.W.Owner, a.W.Drive.Id, new DriveWriteDetails("Cloud", "/Notes/plan.md", DriveAction.Replace, DriveOutcome.Unknown, "agent", "x", null, 1), attempt, null, Ct);
        }

        using var count = await a.User.GetAsync("/api/proposals/count");

        Assert.Equal(begun ? 0 : 1, (await RestClient.JsonAsync(count))["count"]!.GetValue<int>());
        Assert.Equal(state, await a.StateAsync(id));
        if (!begun) Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);
        else Assert.Empty(a.W.Server.Writes);
    }

    [Fact]
    public async Task A_running_approval_is_left_alone_and_can_not_run_twice()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync();
        var revision = (await a.ViewAsync(id))["revision"]!.GetValue<long>();
        HttpStatusCode? second = null;
        a.W.Get<KeptVersions>().BeforeHead = async () =>
        {
            using var count = await a.User.GetAsync("/api/proposals/count");
            using var again = await a.User.SendAsync(HttpMethod.Post, $"/api/proposals/{id}/approve", new { revision, seen = Array.Empty<object>() });
            second = again.StatusCode;
        };

        Assert.Equal(HttpStatusCode.NoContent, (await a.ApproveAsync(id)).Status);

        Assert.Equal(HttpStatusCode.NotFound, second);
        Assert.Single(a.W.Server.Writes);
        Assert.Equal(ProposalStates.Approved, await a.StateAsync(id));
    }

    [Fact]
    public async Task What_the_agent_changed_after_the_person_looked_is_not_approved()
    {
        var a = await AgentAsync();
        var id = await a.ChangePlanAsync("# Plan\nMine.\n");
        var revision = (await a.ViewAsync(id))["revision"]!.GetValue<long>();
        Id(await a.WriteAsync(Plan, "# Plan\nWorse.\n", VersionToken.Of("# Plan\nMine.\n")));

        using var response = await a.User.SendAsync(HttpMethod.Post, $"/api/proposals/{id}/approve", new { revision, seen = Array.Empty<object>() });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Empty(a.W.Server.Writes);
    }

    [Theory]
    [InlineData("", "emptied"), InlineData("  \n\n", "emptied"), InlineData("# Plan\n", "halved"), InlineData("# Plan\nThe pla\n", null)]
    [InlineData("\u200b\n", "emptied"), InlineData("\uFE01\uFE02\U000E0041\U000E0042\U000E0100\u3164", "emptied"), InlineData("# Plan\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n", "halved")]
    public async Task A_change_that_takes_most_of_a_file_away_is_named(string after, string? shrinks)
    {
        var a = await AgentAsync();
        Assert.Equal(shrinks, (await a.ViewAsync(await a.ChangePlanAsync(after)))["drive"]!["shrinks"]?.GetValue<string>());
    }

    [Fact]
    public async Task No_proposal_names_the_file_in_the_clear()
    {
        var a = await AgentAsync();
        Id(await a.WriteAsync("/Cloud/Notes/zebrafink.md", "# Quastenflosser\n"));

        foreach (var doc in await a.W.Get<IMongoDatabase>().GetCollection<BsonDocument>(Server.Proposals.Proposals.CollectionName).Find(new BsonDocument()).ToListAsync(Ct))
        {
            Assert.True(doc.ToBson().AsSpan().IndexOf("zebrafink"u8) < 0 && doc.ToBson().AsSpan().IndexOf("Quastenflosser"u8) < 0);
        }

        Assert.DoesNotContain(_log.Written, l => l.Contains("zebrafink", StringComparison.OrdinalIgnoreCase) || l.Contains("Quastenflosser", StringComparison.OrdinalIgnoreCase));
    }
}
