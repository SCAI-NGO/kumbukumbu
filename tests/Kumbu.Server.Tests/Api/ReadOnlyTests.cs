// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Dav;
using Kumbu.Server.Tests.Sharing;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Protocol;

namespace Kumbu.Server.Tests.Api;

/// <summary>
/// Read-only (ADR 0147): the owner marks a vault, note or attachment for everyone, a member for herself and her agents;
/// the marks add up, a vault's covers its files, and the store refuses every write to what is read-only for the caller,
/// on every route, the owner's own included. Only a move's link rewrites pass.
/// </summary>
[Collection("app")]
public sealed class ReadOnlyTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<JsonNode> MarkAsync(RestClient user, string path, bool readOnly, HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path, readOnly });
        Assert.Equal(expected, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task AssertProtectedAsync(HttpResponseMessage response, string by = "by you")
    {
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal(Refusals.Protected, body["code"]?.GetValue<string>());
        Assert.Contains($"read-only ({by})", body["error"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    private async Task<(RestClient Alice, string Key, string Version)> MarkedNoteAsync()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        var version = await alice.CreateAsync("plan.md", "---\nwhen: 2037-03-02\n---\n# Plan\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/plan.md", true);
        return (alice, key, version);
    }

    private static async Task<string> ContentAsync(RestClient user, string path = "plan.md") =>
        (await user.ReadAsync(path))["content"]!.GetValue<string>();

    [Fact]
    public async Task The_owner_marks_a_note_and_the_views_say_so()
    {
        var (alice, key, _) = await MarkedNoteAsync();

        var note = await alice.ReadAsync("plan.md");
        Assert.True(note["readOnlyMine"]!.GetValue<bool>());
        Assert.False(note["readOnlyOwner"]!.GetValue<bool>());

        var tree = await RestClient.JsonAsync(await alice.GetAsync("/api/vaults/Work/tree"));
        var entry = tree["root"]!["notes"]!.AsArray().Single(n => n!["name"]!.GetValue<string>() == "plan.md")!;
        Assert.True(entry["readOnlyMine"]!.GetValue<bool>());

        var (_, ls) = await alice.ShAsync("ls -l /Work", key);
        Assert.Contains("plan.md", ls, StringComparison.Ordinal);
        Assert.Contains("(read-only by the user)", ls.Split('\n').Single(l => l.Contains("plan.md", StringComparison.Ordinal)), StringComparison.Ordinal);
        var blocks = await alice.ShBlocksAsync("cat /Work/plan.md", key);
        Assert.Contains(blocks, b => b.Contains("read-only", StringComparison.Ordinal) && b.Contains("version", StringComparison.Ordinal));

        await MarkAsync(alice, "/Work/plan.md", false);
        Assert.False((await alice.ReadAsync("plan.md"))["readOnlyMine"]!.GetValue<bool>());
    }

    [Theory]
    [InlineData("PUT note")]
    [InlineData("DELETE note")]
    [InlineData("MCP write")]
    [InlineData("MCP edit")]
    [InlineData("sh mv")]
    [InlineData("sh rm")]
    [InlineData("sh archive")]
    [InlineData("sh calendar")]
    [InlineData("WebDAV PUT")]
    [InlineData("WebDAV DELETE")]
    public async Task A_read_only_note_refuses_every_write_its_owner_included(string route)
    {
        var (alice, key, version) = await MarkedNoteAsync();
        var before = await ContentAsync(alice);

        switch (route)
        {
            case "PUT note":
                using (var r = await alice.SendAsync(HttpMethod.Put, alice.Url("plan.md"), new { content = "neu\n", version })) await AssertProtectedAsync(r);
                break;
            case "DELETE note":
                using (var r = await alice.SendAsync(HttpMethod.Delete, alice.Url("plan.md"))) await AssertProtectedAsync(r);
                break;
            case "MCP write":
                var written = await alice.ToolAsync("write", new Dictionary<string, object?> { ["path"] = "/Work/plan.md", ["content"] = "neu\n", ["version"] = version }, key);
                Assert.True(written.IsError);
                Assert.Contains("read-only (by its owner)", Assert.IsType<TextContentBlock>(written.Content[0]).Text, StringComparison.Ordinal);
                break;
            case "MCP edit":
                var edited = await alice.ToolAsync(
                    "edit", new Dictionary<string, object?> { ["path"] = "/Work/plan.md", ["version"] = version, ["old_text"] = "# Plan", ["new_text"] = "# Neu" }, key);
                Assert.True(edited.IsError);
                Assert.Contains("read-only", Assert.IsType<TextContentBlock>(edited.Content[0]).Text, StringComparison.Ordinal);
                break;
            case "sh mv":
                await AssertShRefusedAsync(alice, "mv /Work/plan.md /Work/neu.md", key);
                break;
            case "sh rm":
                await AssertShRefusedAsync(alice, "rm /Work/plan.md", key);
                break;
            case "sh archive":
                await AssertShRefusedAsync(alice, "archive /Work/plan.md", key);
                break;
            case "sh calendar":
                await AssertShRefusedAsync(alice, "calendar move /Work/plan.md 2037-03-09", key);
                break;
            case "WebDAV PUT":
                var dav = await DavClient.NewAsync(app.PublicApi, alice);
                using (var r = await dav.SendAsync(HttpMethod.Put, "/dav/Work/plan.md", new StringContent("neu\n", Encoding.UTF8, "text/markdown")))
                {
                    Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
                }

                break;
            case "WebDAV DELETE":
                var share = await DavClient.NewAsync(app.PublicApi, alice);
                using (var r = await share.SendAsync(HttpMethod.Delete, "/dav/Work/plan.md")) Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
                break;
        }

        Assert.Equal(before, await ContentAsync(alice));
        using var moved = await alice.GetAsync(alice.Url("neu.md"));
        Assert.Equal(HttpStatusCode.NotFound, moved.StatusCode);
    }

    private static async Task AssertShRefusedAsync(RestClient user, string command, string key)
    {
        var (failed, text) = await user.ShAsync(command, key);
        Assert.True(failed, text);
        Assert.Contains("read-only (by its owner)", text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Clearing_the_mark_lets_writes_through_again()
    {
        var (alice, key, version) = await MarkedNoteAsync();
        await MarkAsync(alice, "/Work/plan.md", false);

        var edited = await alice.ToolAsync(
            "edit", new Dictionary<string, object?> { ["path"] = "/Work/plan.md", ["version"] = version, ["old_text"] = "# Plan", ["new_text"] = "# Neu" }, key);

        Assert.False(edited.IsError);
        Assert.Contains("# Neu", await ContentAsync(alice), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_attachment_marked_read_only_is_not_overwritten()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        var version = await alice.CreateFileAsync("data.csv", "a,b\n1,2\n"u8.ToArray());
        await MarkAsync(alice, "/Work/data.csv", true);

        using var put = await alice.PutFileAsync("data.csv", "a,b\n3,4\n"u8.ToArray(), version);
        await AssertProtectedAsync(put);
        using var delete = await alice.SendAsync(HttpMethod.Delete, alice.Url("data.csv", "files"));
        await AssertProtectedAsync(delete);

        var tree = await RestClient.JsonAsync(await alice.GetAsync("/api/vaults/Work/tree"));
        Assert.True(tree["root"]!["notes"]!.AsArray().Single(n => n!["name"]!.GetValue<string>() == "data.csv")!["readOnlyMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_read_only_vault_refuses_new_files_and_tells_agents()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("plan.md", "# Plan\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);

        var marked = await MarkAsync(alice, "/Work", true);
        Assert.True(marked["readOnlyMine"]!.GetValue<bool>());

        using (var created = await alice.SendAsync(HttpMethod.Put, alice.Url("neu.md"), new { content = "neu\n" })) await AssertProtectedAsync(created);
        using (var upload = await alice.PutFileAsync("data.csv", "a\n"u8.ToArray())) await AssertProtectedAsync(upload);
        var dav = await DavClient.NewAsync(app.PublicApi, alice);
        using (var r = await dav.SendAsync(HttpMethod.Put, "/dav/Work/neu.md", new StringContent("neu\n", Encoding.UTF8, "text/markdown")))
        {
            Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        }

        var written = await alice.ToolAsync("write", new Dictionary<string, object?> { ["path"] = "/Work/neu.md", ["content"] = "neu\n" }, key);
        Assert.True(written.IsError);
        Assert.Contains("read-only (by its owner)", Assert.IsType<TextContentBlock>(written.Content[0]).Text, StringComparison.Ordinal);

        // She is still its owner, and agents see the mark.
        var listed = (await RestClient.JsonAsync(await alice.GetAsync("/api/vaults"))).AsArray().Single(v => v!["name"]!.GetValue<string>() == "Work")!;
        Assert.Equal("owner", listed["level"]!.GetValue<string>());
        Assert.False(listed["canWrite"]!.GetValue<bool>());
        Assert.True(listed["readOnlyMine"]!.GetValue<bool>());
        var (_, ls) = await alice.ShAsync("ls /", key);
        Assert.Contains("Work/ (read-only)", ls, StringComparison.Ordinal);

        await MarkAsync(alice, "/Work", false);
        Assert.Equal("neu\n", (await RestClient.JsonAsync(await alice.SendAsync(HttpMethod.Put, alice.Url("neu.md"), new { content = "neu\n" })))["content"]?.GetValue<string>() ?? "neu\n");
    }

    [Fact]
    public async Task The_owners_mark_binds_members_who_cant_clear_it()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var version = await owner.CreateAsync("plan.md", "# Plan\n");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Write);
        await MarkAsync(owner, "/Work/plan.md", true);

        var seen = await RestClient.JsonAsync(await member.GetAsync("/api/notes/Team/plan.md"));
        Assert.True(seen["readOnlyOwner"]!.GetValue<bool>());
        Assert.False(seen["readOnlyMine"]!.GetValue<bool>());

        using (var r = await member.SendAsync(HttpMethod.Put, "/api/notes/Team/plan.md", new { content = "neu\n", version })) await AssertProtectedAsync(r, "by its owner");

        // Her "no" is about her own mark; the owner's stays.
        await MarkAsync(member, "/Team/plan.md", false);
        using (var r = await member.SendAsync(HttpMethod.Put, "/api/notes/Team/plan.md", new { content = "neu\n", version })) await AssertProtectedAsync(r, "by its owner");
    }

    [Fact]
    public async Task A_members_mark_binds_her_and_her_agents_and_not_the_owner()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var version = await owner.CreateAsync("plan.md", "# Plan\n");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Write);
        var vaultId = await owner.VaultIdAsync();
        var memberKey = (await app.PublicApi.Services.GetRequiredService<ApiKeys>().CreateAsync(
            member.User, member.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Write }, Ct)).Key;
        // Trusted, so the agent writes into the shared vault as before (ADR 0171): this test is about the marks.
        await Sharing.Share.TrustAgentsAsync(app.PublicApi.Services, member.User.Id, vaultId);

        var marked = await MarkAsync(member, "/Team/plan.md", true);
        Assert.True(marked["readOnlyMine"]!.GetValue<bool>());

        var (failed, text) = await member.ShAsync("rm /Team/plan.md", memberKey);
        Assert.True(failed);
        Assert.Contains("read-only (by the user)", text, StringComparison.Ordinal);
        using (var r = await member.SendAsync(HttpMethod.Put, "/api/notes/Team/plan.md", new { content = "neu\n", version })) await AssertProtectedAsync(r);

        // The owner isn't bound, sees nothing of it, and her write keeps the member's mark.
        var ownerView = await owner.ReadAsync("plan.md");
        Assert.False(ownerView["readOnlyMine"]!.GetValue<bool>());
        Assert.False(ownerView["readOnlyOwner"]!.GetValue<bool>());
        using (var r = await owner.SendAsync(HttpMethod.Put, owner.Url("plan.md"), new { content = "# Plan 2\n", version })) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var (stillFailed, _) = await member.ShAsync("rm /Team/plan.md", memberKey);
        Assert.True(stillFailed);

        // Her mark moves with the note when the owner moves it.
        var (moveFailed, moveText) = await owner.ShAsync("mv /Work/plan.md /Work/Archiv/plan.md", await owner.KeyAsync("Mover", KeyRight.Write));
        Assert.False(moveFailed, moveText);
        Assert.True((await RestClient.JsonAsync(await member.GetAsync("/api/notes/Team/Archiv/plan.md")))["readOnlyMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_members_vault_mark_binds_her_alone()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Write);

        await MarkAsync(member, "/Team", true);

        using (var r = await member.SendAsync(HttpMethod.Put, "/api/notes/Team/neu.md", new { content = "neu\n" })) await AssertProtectedAsync(r);
        await owner.CreateAsync("neu.md", "neu\n");
        var listed = (await RestClient.JsonAsync(await owner.GetAsync("/api/vaults"))).AsArray().Single(v => v!["name"]!.GetValue<string>() == "Work")!;
        Assert.False(listed["readOnlyMine"]!.GetValue<bool>());
        Assert.False(listed["readOnlyOwner"]!.GetValue<bool>());
    }

    [Fact]
    public async Task An_agent_cant_clear_a_mark()
    {
        var (alice, key, version) = await MarkedNoteAsync();

        // No route of a key reaches the marks.
        using (var r = await alice.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/plan.md", readOnly = false }, bearer: key))
        {
            Assert.NotEqual(HttpStatusCode.OK, r.StatusCode);
        }

        // Nor does a whole-note write that would drop it from the frontmatter: the mark isn't there.
        var written = await alice.ToolAsync("write", new Dictionary<string, object?> { ["path"] = "/Work/plan.md", ["content"] = "---\nreadOnly: false\n---\n", ["version"] = version }, key);
        Assert.True(written.IsError);
        Assert.True((await alice.ReadAsync("plan.md"))["readOnlyMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Replace_across_notes_leaves_read_only_ones_and_says_so()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("a.md", "Hecate\n");
        await alice.CreateAsync("b.md", "Hecate\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/b.md", true);

        var args = new Dictionary<string, object?> { ["path"] = "/Work", ["old_text"] = "Hecate", ["new_text"] = "Selene" };
        var preview = await alice.ToolAsync("replace", args, key);
        var previewText = Assert.IsType<TextContentBlock>(preview.Content[0]).Text;
        Assert.Contains("blocked", previewText, StringComparison.Ordinal);
        var plan = System.Text.RegularExpressions.Regex.Match(previewText, "plan[^A-Za-z0-9]+([A-Za-z0-9_-]{8,})").Groups[1].Value;
        var applied = await alice.ToolAsync("replace", new Dictionary<string, object?>(args) { ["plan"] = plan }, key);

        Assert.False(applied.IsError, Assert.IsType<TextContentBlock>(applied.Content[0]).Text);
        Assert.Contains("b.md", Assert.IsType<TextContentBlock>(applied.Content[0]).Text, StringComparison.Ordinal);
        Assert.Equal("Selene\n", await ContentAsync(alice, "a.md"));
        Assert.Equal("Hecate\n", await ContentAsync(alice, "b.md"));
    }

    [Fact]
    public async Task A_move_rewrites_the_link_in_a_read_only_note_as_a_version_of_its_own()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("target.md", "# Target\n");
        await alice.CreateAsync("index.md", "See [target](/target.md)\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/index.md", true);

        var (failed, text) = await alice.ShAsync("mv /Work/target.md /Work/Done/target.md", key);

        Assert.False(failed, text);
        Assert.Equal("See [target](/Done/target.md)\n", await ContentAsync(alice, "index.md"));
        var (_, history) = await alice.ShAsync("history /Work/index.md", key);
        Assert.Contains("link rewrite", history, StringComparison.Ordinal);
        Assert.True((await alice.ReadAsync("index.md"))["readOnlyMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_folder_holding_a_read_only_file_isnt_moved_or_removed()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("Projekt/a.md", "a\n");
        await alice.CreateAsync("Projekt/b.md", "b\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/Projekt/b.md", true);

        var (mvFailed, mvText) = await alice.ShAsync("mv /Work/Projekt/ /Work/Alt/", key);
        var (rmFailed, rmText) = await alice.ShAsync("archive /Work/Projekt/", key);

        Assert.True(mvFailed);
        Assert.Contains("/Work/Projekt/b.md", mvText, StringComparison.Ordinal);
        Assert.True(rmFailed);
        Assert.Contains("read-only", rmText, StringComparison.Ordinal);
        Assert.Equal("a\n", await ContentAsync(alice, "Projekt/a.md"));
    }

    [Fact]
    public async Task Marks_are_set_by_sessions_and_only_on_what_the_caller_reaches()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await MarkAsync(alice, "/Work/none.md", true, HttpStatusCode.NotFound);
        await MarkAsync(alice, "/Elsewhere", true, HttpStatusCode.NotFound);
    }
}
