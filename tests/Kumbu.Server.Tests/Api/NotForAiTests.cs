// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Protocol;

namespace Kumbu.Server.Tests.Api;

/// <summary>
/// Not for AI on files (ADR 0148): the owner marks a note or attachment for every agent, a member for her own; for an
/// agent the store treats a marked file as absent, while sessions and paired devices see it as before.
/// </summary>
[Collection("app")]
public sealed class NotForAiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<JsonNode> MarkAsync(RestClient user, string path, bool notForAi, HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path, notForAi });
        Assert.Equal(expected, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static string Text(CallToolResult result) => Assert.IsType<TextContentBlock>(result.Content[0]).Text;

    private async Task<(RestClient Alice, string Key)> HiddenNoteAsync()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("Tagebuch.md", "# Tagebuch\n\nGeheimnis Hecate\n");
        await alice.CreateAsync("index.md", "# Index\n\nSee [diary](/Tagebuch.md) and Hecate.\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/Tagebuch.md", true);
        return (alice, key);
    }

    [Fact]
    public async Task The_owner_marks_a_note_and_the_views_say_so()
    {
        var (alice, _) = await HiddenNoteAsync();

        var note = await alice.ReadAsync("Tagebuch.md");
        Assert.True(note["notForAiMine"]!.GetValue<bool>());
        Assert.False(note["notForAiOwner"]!.GetValue<bool>());
        var tree = await RestClient.JsonAsync(await alice.GetAsync("/api/vaults/Work/tree"));
        var entry = tree["root"]!["notes"]!.AsArray().Single(n => n!["name"]!.GetValue<string>() == "Tagebuch.md")!;
        Assert.True(entry["notForAiMine"]!.GetValue<bool>());

        await MarkAsync(alice, "/Work/Tagebuch.md", false);
        Assert.False((await alice.ReadAsync("Tagebuch.md"))["notForAiMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task An_agent_reads_lists_and_searches_as_if_it_werent_there()
    {
        var (alice, key) = await HiddenNoteAsync();

        var (_, ls) = await alice.ShAsync("ls -l /Work", key);
        Assert.DoesNotContain("Tagebuch", ls, StringComparison.Ordinal);
        Assert.Contains("index.md", ls, StringComparison.Ordinal);

        var (catFailed, cat) = await alice.ShAsync("cat /Work/Tagebuch.md", key);
        Assert.True(catFailed);
        Assert.DoesNotContain("Geheimnis", cat, StringComparison.Ordinal);

        var (_, rg) = await alice.ShAsync("rg Hecate /Work", key);
        // index.md's own text names the diary; no line of the diary itself is found.
        Assert.Contains("index.md", rg, StringComparison.Ordinal);
        Assert.DoesNotContain("/Work/Tagebuch.md:", rg, StringComparison.Ordinal);

        var (_, files) = await alice.ShAsync("rg --files /Work", key);
        Assert.DoesNotContain("Tagebuch", files, StringComparison.Ordinal);

        var (_, history) = await alice.ShAsync("history /Work", key);
        Assert.DoesNotContain("Tagebuch", history, StringComparison.Ordinal);

        using (var r = await alice.GetAsync("/api/notes/Work/Tagebuch.md", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await alice.GetAsync("/api/vaults/Work/tree", key))
            Assert.DoesNotContain("Tagebuch", await r.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_person_and_her_paired_device_still_see_it()
    {
        var (alice, _) = await HiddenNoteAsync();
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);

        using (var r = await alice.GetAsync("/api/notes/Work/Tagebuch.md", device)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Contains("Geheimnis", (await alice.ReadAsync("Tagebuch.md"))["content"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Links_to_it_read_hidden_and_cat_keeps_the_visible_text()
    {
        var (alice, key) = await HiddenNoteAsync();

        var (_, cat) = await alice.ShAsync("cat /Work/index.md", key);
        Assert.Contains("[diary](/Tagebuch.md)", cat, StringComparison.Ordinal);

        var (_, links) = await alice.ShAsync("links /Work/index.md", key);
        Assert.Contains("[hidden]", links, StringComparison.Ordinal);
        Assert.DoesNotContain("/Work/Tagebuch.md", links, StringComparison.Ordinal);

        var (_, graph) = await alice.ShAsync("graph /Work/index.md", key);
        Assert.DoesNotContain("Tagebuch", graph, StringComparison.Ordinal);

        var (backFailed, back) = await alice.ShAsync("backlinks /Work/Tagebuch.md", key);
        Assert.True(backFailed || !back.Contains("index.md", StringComparison.Ordinal), back);
    }

    [Theory]
    [InlineData("write")]
    [InlineData("mv onto")]
    [InlineData("mv folder")]
    [InlineData("rm folder")]
    public async Task An_agent_cant_write_where_a_hidden_file_is(string route)
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("Privat/Tagebuch.md", "Geheimnis\n");
        await alice.CreateAsync("other.md", "other\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/Privat/Tagebuch.md", true);

        string text;
        switch (route)
        {
            case "write":
                var written = await alice.ToolAsync("write", new Dictionary<string, object?> { ["path"] = "/Work/Privat/Tagebuch.md", ["content"] = "neu\n" }, key);
                Assert.True(written.IsError);
                text = Text(written);
                break;
            case "mv onto":
                (var failed, text) = await alice.ShAsync("mv /Work/other.md /Work/Privat/Tagebuch.md", key);
                Assert.True(failed);
                break;
            case "mv folder":
                (var moveFailed, text) = await alice.ShAsync("mv /Work/Privat/ /Work/Alt/", key);
                Assert.True(moveFailed);
                break;
            default:
                (var rmFailed, text) = await alice.ShAsync("rm /Work/Privat/", key);
                Assert.True(rmFailed);
                break;
        }

        Assert.Contains("not for AI", text, StringComparison.Ordinal);
        Assert.Equal("Geheimnis\n", (await alice.ReadAsync("Privat/Tagebuch.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_members_mark_hides_it_from_her_agents_alone()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        await owner.CreateAsync("plan.md", "# Plan\n");
        var ownerKey = await owner.KeyAsync("Owner's Claude", KeyRight.Write);
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Write);
        var vaultId = await owner.VaultIdAsync();
        var memberKey = (await app.PublicApi.Services.GetRequiredService<ApiKeys>().CreateAsync(
            member.User, member.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Write }, Ct)).Key;

        var marked = await MarkAsync(member, "/Team/plan.md", true);
        Assert.True(marked["notForAiMine"]!.GetValue<bool>());

        var (_, memberLs) = await member.ShAsync("ls /Team", memberKey);
        Assert.DoesNotContain("plan.md", memberLs, StringComparison.Ordinal);
        var (_, ownerLs) = await owner.ShAsync("ls /Work", ownerKey);
        Assert.Contains("plan.md", ownerLs, StringComparison.Ordinal);
        Assert.False((await owner.ReadAsync("plan.md"))["notForAiOwner"]!.GetValue<bool>());

        // The owner's own mark hides it from the member's agents too, and the member sees it locked.
        await MarkAsync(member, "/Team/plan.md", false);
        await MarkAsync(owner, "/Work/plan.md", true);
        var (_, again) = await member.ShAsync("ls /Team", memberKey);
        Assert.DoesNotContain("plan.md", again, StringComparison.Ordinal);
        Assert.True((await RestClient.JsonAsync(await member.GetAsync("/api/notes/Team/plan.md")))["notForAiOwner"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_move_still_rewrites_links_inside_a_hidden_note()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("target.md", "# Target\n");
        await alice.CreateAsync("Tagebuch.md", "See [target](/target.md)\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/Tagebuch.md", true);

        var (failed, text) = await alice.ShAsync("mv /Work/target.md /Work/Done/target.md", key);

        Assert.False(failed, text);
        Assert.DoesNotContain("Tagebuch", text, StringComparison.Ordinal);
        Assert.Equal("See [target](/Done/target.md)\n", (await alice.ReadAsync("Tagebuch.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task An_agent_cant_clear_a_mark()
    {
        var (alice, key) = await HiddenNoteAsync();

        using var response = await alice.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/Tagebuch.md", notForAi = false }, bearer: key);

        Assert.NotEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.True((await alice.ReadAsync("Tagebuch.md"))["notForAiMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_hidden_attachment_is_left_out_for_agents()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateFileAsync("scan.png", FileApiTests.Png(4, 4));
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        await MarkAsync(alice, "/Work/scan.png", true);

        var (_, ls) = await alice.ShAsync("ls /Work", key);
        Assert.DoesNotContain("scan.png", ls, StringComparison.Ordinal);
        using (var r = await alice.GetAsync("/api/files/Work/scan.png", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await alice.GetAsync("/api/files/Work/scan.png")) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }
}
