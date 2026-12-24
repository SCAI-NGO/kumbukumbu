// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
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
    public async Task An_agent_cannot_restore_a_hidden_note_from_the_trash()
    {
        var (alice, key) = await HiddenNoteAsync();
        using (var trashed = await alice.SendAsync(HttpMethod.Delete, "/api/notes/Work/Tagebuch.md")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);

        using var restore = await alice.SendAsync(HttpMethod.Post, "/api/restore/Work/Tagebuch.md", new { }, bearer: key);

        Assert.Equal(HttpStatusCode.NotFound, restore.StatusCode);
        using var read = await alice.GetAsync("/api/notes/Work/Tagebuch.md");
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
    }

    [Fact]
    public async Task An_agent_purging_the_whole_trash_leaves_a_hidden_note_in_it()
    {
        var (alice, key) = await HiddenNoteAsync();
        using (var trashed = await alice.SendAsync(HttpMethod.Delete, "/api/notes/Work/Tagebuch.md")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        using (var trashed = await alice.SendAsync(HttpMethod.Delete, "/api/notes/Work/index.md")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var agent = await RequestCaller.ForApiKeyAsync((await app.PublicApi.Services.GetRequiredService<ApiKeys>().ResolveAsync(key, Ct))!, key, catalog, Ct);

        Assert.Equal(1, await new EncryptedNoteStore(catalog, agent.Credential).PurgeTrashAsync("Work", null, Ct));

        var trash = await new EncryptedNoteStore(catalog, new UserCredential(alice.User.Id, alice.UserKey)).ListTrashAsync(VaultPath.Root.Child("Work"), Ct);
        Assert.Equal(["/Work/Tagebuch.md"], trash.Select(t => t.Note.Path.Value));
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

    [Theory]
    [InlineData("Tagebuch (conflict Laptop 2026-10-27 10-15).md")]
    [InlineData("Tagebuch (conflict 2026-10-27 10-15) 2.md")]
    public async Task A_conflict_copy_of_a_marked_note_is_marked_too(string copy)
    {
        var (alice, key) = await HiddenNoteAsync();
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);

        using (var r = await alice.SendAsync(HttpMethod.Put, alice.Url(copy), new { content = "Geheimnis Hecate, vom Laptop\n" }, bearer: device))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        Assert.True((await alice.ReadAsync(copy))["notForAiMine"]!.GetValue<bool>());
        using (var r = await alice.GetAsync(alice.Url(copy), key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
    }

    [Fact]
    public async Task A_conflict_copy_of_a_marked_file_is_marked_too()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateFileAsync("scan.png", FileApiTests.Png(4, 4));
        await MarkAsync(alice, "/Work/scan.png", true);
        var key = await alice.KeyAsync("Claude", KeyRight.Read);
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);

        using (var r = await alice.PutFileAsync("scan (conflict Laptop 2026-10-27 10-15).png", FileApiTests.Png(5, 5), bearer: device))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        var (_, ls) = await alice.ShAsync("ls /Work", key);
        Assert.DoesNotContain("scan", ls, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_conflict_copy_has_no_read_only_mark_and_none_beside_an_unmarked_note()
    {
        var (alice, key) = await HiddenNoteAsync();
        using (var r = await alice.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/index.md", readOnly = true })) Assert.Equal(HttpStatusCode.OK, r.StatusCode);

        await alice.CreateAsync("index (conflict 2026-10-27 10-15).md", "# Index, vom Laptop\n");

        var copy = await alice.ReadAsync("index (conflict 2026-10-27 10-15).md");
        Assert.False(copy["readOnlyMine"]!.GetValue<bool>());
        Assert.False(copy["notForAiMine"]!.GetValue<bool>());
        using var read = await alice.GetAsync(alice.Url("index (conflict 2026-10-27 10-15).md"), key);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
    }

    [Fact]
    public async Task An_agents_note_with_a_conflict_copys_name_tells_it_nothing()
    {
        var (alice, key) = await HiddenNoteAsync();

        using (var r = await alice.SendAsync(HttpMethod.Put, alice.Url("Tagebuch (conflict 2026-10-27 10-15).md"), new { content = "probe\n" }, bearer: key))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        using var read = await alice.GetAsync(alice.Url("Tagebuch (conflict 2026-10-27 10-15).md"), key);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_conflict_copy_that_comes_after_its_original_went_is_marked_too(bool moved)
    {
        var (alice, key) = await HiddenNoteAsync();
        await TakeAwayAsync(alice, "Tagebuch.md", moved);
        const string Copy = "Tagebuch (conflict Laptop 2026-10-27 10-15).md";
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);

        using (var r = await alice.SendAsync(HttpMethod.Put, alice.Url(Copy), new { content = "Geheimnis Hecate, vom Laptop\n" }, bearer: device))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        Assert.True((await alice.ReadAsync(Copy))["notForAiMine"]!.GetValue<bool>());
        using var read = await alice.GetAsync(alice.Url(Copy), key);
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
    }

    /// <summary>Another file had the name before, and one has it again: the copy may be any of theirs.</summary>
    [Fact]
    public async Task A_conflict_copy_is_marked_if_any_file_of_its_originals_name_was()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("Heute.md", "gestern\n");
        using (var moved = await alice.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Work/Heute.md", to = "/Work/Gestern.md" })) Assert.True(moved.IsSuccessStatusCode);
        await alice.CreateAsync("Heute.md", "Geheimnis\n");
        await MarkAsync(alice, "/Work/Heute.md", true);
        using (var trashed = await alice.SendAsync(HttpMethod.Delete, "/api/notes/Work/Heute.md")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        await alice.CreateAsync("Heute.md", "neu\n");

        await alice.CreateAsync("Heute (conflict Laptop 2026-10-27 10-15).md", "Geheimnis, vom Laptop\n");

        Assert.True((await alice.ReadAsync("Heute (conflict Laptop 2026-10-27 10-15).md"))["notForAiMine"]!.GetValue<bool>());
        Assert.False((await alice.ReadAsync("Heute.md"))["notForAiMine"]!.GetValue<bool>());
    }

    /// <summary>A device's change of a note that went elsewhere meanwhile puts the note back (ADR 0225).</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_note_a_device_puts_back_is_marked_as_it_was(bool moved)
    {
        var (alice, key) = await HiddenNoteAsync();
        await TakeAwayAsync(alice, "Tagebuch.md", moved);
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);

        using (var r = await alice.SendAsync(HttpMethod.Put, alice.Url("Tagebuch.md"), new { content = "Geheimnis Hecate, vom Laptop\n", again = true }, bearer: device))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        Assert.True((await alice.ReadAsync("Tagebuch.md"))["notForAiMine"]!.GetValue<bool>());
        using var read = await alice.GetAsync(alice.Url("Tagebuch.md"), key);
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
    }

    [Fact]
    public async Task A_file_a_device_puts_back_is_marked_as_it_was()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateFileAsync("scan.png", FileApiTests.Png(4, 4));
        await MarkAsync(alice, "/Work/scan.png", true);
        await TakeAwayAsync(alice, "scan.png", moved: false);
        var key = await alice.KeyAsync("Claude", KeyRight.Read);
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);

        using (var r = await alice.PutFileAsync("scan.png", FileApiTests.Png(5, 5), bearer: device, again: true))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        var (_, ls) = await alice.ShAsync("ls /Work", key);
        Assert.DoesNotContain("scan", ls, StringComparison.Ordinal);
    }

    /// <summary>An agent that says so is not told by it that a note was marked, and a new note of an old name is a new one.</summary>
    [Fact]
    public async Task Only_a_persons_note_put_back_is_marked()
    {
        var (alice, key) = await HiddenNoteAsync();
        await TakeAwayAsync(alice, "Tagebuch.md", moved: false);

        using (var r = await alice.SendAsync(HttpMethod.Put, alice.Url("Tagebuch.md"), new { content = "probe\n", again = true }, bearer: key))
            Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync(Ct));

        using (var read = await alice.GetAsync(alice.Url("Tagebuch.md"), key)) Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        await TakeAwayAsync(alice, "Tagebuch.md", moved: false);
        await alice.CreateAsync("Tagebuch.md", "ein neues\n");
        Assert.False((await alice.ReadAsync("Tagebuch.md"))["notForAiMine"]!.GetValue<bool>());
    }

    /// <summary>Removes the file, or moves it into a folder.</summary>
    private static async Task TakeAwayAsync(RestClient alice, string name, bool moved)
    {
        using var gone = moved
            ? await alice.SendAsync(HttpMethod.Post, "/api/move", new { from = $"/Work/{name}", to = $"/Work/Alt/{name}" })
            : await alice.SendAsync(HttpMethod.Delete, name.EndsWith(".md", StringComparison.Ordinal) ? $"/api/notes/Work/{name}" : $"/api/files/Work/{name}");
        Assert.True(gone.IsSuccessStatusCode, await gone.Content.ReadAsStringAsync(Ct));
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

    private static async Task<(bool Mine, bool Owner)> MarksAsync(RestClient user, string url)
    {
        var view = await RestClient.JsonAsync(await user.GetAsync(url));
        return (view["notForAiMine"]!.GetValue<bool>(), view["notForAiOwner"]!.GetValue<bool>());
    }

    [Theory]
    [InlineData("/Work/Privat/Tagebuch.md", "/Privat/Tagebuch.md")]
    [InlineData("/Work/Privat/", "/")]
    public async Task A_mark_goes_along_into_another_vault_and_so_does_its_pictures(string from, string to)
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        using (var made = await alice.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Second" })) Assert.True(made.IsSuccessStatusCode);
        await alice.CreateAsync("Privat/Tagebuch.md", "# Tagebuch\n\n![scan](/Privat/scan.png) ![map](/Privat/map.png)\n");
        await alice.CreateFileAsync("Privat/scan.png", FileApiTests.Png(4, 4));
        await alice.CreateFileAsync("Privat/map.png", FileApiTests.Png(5, 5));
        await MarkAsync(alice, "/Work/Privat/Tagebuch.md", true);
        await MarkAsync(alice, "/Work/Privat/scan.png", true);

        using (var moved = await alice.SendAsync(HttpMethod.Post, "/api/move", new { from, to = "/Second" + to })) Assert.Equal(HttpStatusCode.OK, moved.StatusCode);

        Assert.Equal((true, false), await MarksAsync(alice, "/api/notes/Second/Privat/Tagebuch.md"));
        var tree = await RestClient.JsonAsync(await alice.GetAsync("/api/vaults/Second/tree"));
        var files = tree["root"]!["folders"]!.AsArray().Single()!["notes"]!.AsArray().Where(n => n!["name"]!.GetValue<string>() != "Tagebuch.md");
        Assert.Equal(
            [("map.png", false), ("scan.png", true)],
            files.Select(f => (f!["name"]!.GetValue<string>(), f["notForAiMine"]?.GetValue<bool>() == true)).Order());
    }

    [Fact]
    public async Task What_the_owner_keeps_from_agents_stays_so_in_a_members_vault_and_hers_in_the_shared_one()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        await owner.CreateAsync("plan.md", "# Plan\n");
        await MarkAsync(owner, "/Work/plan.md", true);
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Write);
        await member.CreateAsync("mine.md", "# Mine\n");
        await MarkAsync(member, "/Own/mine.md", true);

        using (var moved = await member.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Team/plan.md", to = "/Own/plan.md" })) Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        using (var moved = await member.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Own/mine.md", to = "/Team/mine.md" })) Assert.Equal(HttpStatusCode.OK, moved.StatusCode);

        Assert.Equal((true, false), await MarksAsync(member, "/api/notes/Own/plan.md"));
        Assert.Equal((true, false), await MarksAsync(member, "/api/notes/Team/mine.md"));
        // Hers binds her own agents, never the owner's.
        Assert.Equal((false, false), await MarksAsync(owner, "/api/notes/Work/mine.md"));
    }

    [Fact]
    public async Task What_a_move_taken_back_leaves_in_the_trash_is_hidden()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("a.md", "A\n");
        var store = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), new UserCredential(alice.User.Id, alice.UserKey));
        var path = VaultPath.Root.Child("Work").Child("a.md");
        var note = (await store.GetAsync(path, Ct))!;

        Assert.Empty(await store.TryCommitAsync(new NoteBatch { Trashes = { note }, NotForAi = { path } }, note.LastWriter, note.Ref!, DateTime.UtcNow, Ct));

        Assert.True(Assert.Single(await store.ListTrashAsync(path, Ct)).Note.Protection?.NotForAi);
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

    private async Task<(RestClient Alice, string Key, string Device)> HiddenInCheckpointAsync()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("Tagebuch.md", "# Tagebuch\n\nGeheimnis Hecate\n");
        await alice.CreateFileAsync("scan.png", FileApiTests.Png(4, 4));
        await alice.CreateAsync("index.md", "# Index\n\nSee [diary](/Tagebuch.md) and ![scan](/scan.png).\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);
        await MarkAsync(alice, "/Work/Tagebuch.md", true);
        await MarkAsync(alice, "/Work/scan.png", true);
        using var made = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints", new { name = "before" });
        Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        return (alice, key, device);
    }

    [Theory]
    [InlineData("as it was")]
    [InlineData("moved since")]
    [InlineData("removed since")]
    [InlineData("unmarked since")]
    public async Task A_checkpoint_keeps_what_was_hidden_then_from_agents(string since)
    {
        var (alice, key, device) = await HiddenInCheckpointAsync();
        switch (since)
        {
            case "moved since":
                foreach (var name in new[] { "Tagebuch.md", "scan.png" })
                {
                    using var moved = await alice.SendAsync(HttpMethod.Post, "/api/move", new { from = $"/Work/{name}", to = $"/Work/Alt/{name}" }, device);
                    Assert.True(moved.IsSuccessStatusCode, await moved.Content.ReadAsStringAsync(Ct));
                }

                break;
            case "removed since":
                foreach (var file in new[] { "notes/Work/Tagebuch.md", "files/Work/scan.png" })
                {
                    using var removed = await alice.SendAsync(HttpMethod.Delete, $"/api/{file}", bearer: device);
                    Assert.True(removed.IsSuccessStatusCode, await removed.Content.ReadAsStringAsync(Ct));
                }

                break;
            case "unmarked since":
                await MarkAsync(alice, "/Work/Tagebuch.md", false);
                await MarkAsync(alice, "/Work/scan.png", false);
                break;
        }

        using (var r = await alice.GetAsync("/api/vaults/Work/checkpoints/before/files/scan.png", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await alice.GetAsync("/api/vaults/Work/checkpoints/before/notes/Tagebuch.md", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await alice.GetAsync("/api/vaults/Work/checkpoints/before/tree", key))
        {
            var tree = await r.Content.ReadAsStringAsync(Ct);
            Assert.DoesNotContain("Tagebuch", tree, StringComparison.Ordinal);
            Assert.DoesNotContain("scan.png", tree, StringComparison.Ordinal);
        }

        var (_, cat) = await alice.ShAsync("cat --checkpoint before /Work/Tagebuch.md", key);
        Assert.DoesNotContain("Geheimnis", cat, StringComparison.Ordinal);
        var (_, diff) = await alice.ShAsync("diff --checkpoint before /Work", key);
        Assert.DoesNotContain("scan.png", diff, StringComparison.Ordinal);
        Assert.DoesNotContain("Tagebuch", diff, StringComparison.Ordinal);

        // The person and her paired device see the checkpoint whole.
        foreach (var bearer in new string?[] { null, device })
        {
            using (var r = await alice.GetAsync("/api/vaults/Work/checkpoints/before/files/scan.png", bearer)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            using (var r = await alice.GetAsync("/api/vaults/Work/checkpoints/before/notes/Tagebuch.md", bearer)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task What_a_person_brings_back_from_a_checkpoint_has_the_marks_it_had_there(bool madeAnew)
    {
        var (alice, key, _) = await HiddenInCheckpointAsync();
        foreach (var file in new[] { "notes/Work/Tagebuch.md", "files/Work/scan.png", "notes/Work/index.md" })
        {
            using var removed = await alice.SendAsync(HttpMethod.Delete, $"/api/{file}");
            Assert.True(removed.IsSuccessStatusCode, await removed.Content.ReadAsStringAsync(Ct));
        }

        if (madeAnew)
        {
            await alice.CreateAsync("Tagebuch.md", "# Something else\n");
            await alice.CreateFileAsync("scan.png", FileApiTests.Png(6, 6));
        }

        using var previewed = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints/before/preview", new { });
        var plan = (await RestClient.JsonAsync(previewed))["plan"]!.GetValue<string>();
        using var restored = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints/before/restore", new { plan });
        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);

        var (_, ls) = await alice.ShAsync("ls /Work", key);
        Assert.Contains("index.md", ls, StringComparison.Ordinal);
        Assert.DoesNotContain("Tagebuch", ls, StringComparison.Ordinal);
        Assert.DoesNotContain("scan.png", ls, StringComparison.Ordinal);
        Assert.Equal((true, false), await MarksAsync(alice, "/api/notes/Work/Tagebuch.md"));
    }

    [Fact]
    public async Task A_read_only_mark_cleared_since_doesnt_come_back_from_a_checkpoint()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("plan.md", "# Plan\n");
        await MarkAsync(alice, "/Work/plan.md", true);
        await ReadOnlyAsync(true);
        using (var made = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints", new { name = "before" })) Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        await ReadOnlyAsync(false);
        using (var removed = await alice.SendAsync(HttpMethod.Delete, "/api/notes/Work/plan.md")) Assert.True(removed.IsSuccessStatusCode);

        using var previewed = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints/before/preview", new { });
        var plan = (await RestClient.JsonAsync(previewed))["plan"]!.GetValue<string>();
        using var restored = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints/before/restore", new { plan });

        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        var store = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), new UserCredential(alice.User.Id, alice.UserKey));
        var back = (await store.GetAsync(VaultPath.Root.Child("Work").Child("plan.md"), Ct))!.Protection!;
        Assert.Equal((false, true), (back.ReadOnly, back.NotForAi));

        async Task ReadOnlyAsync(bool readOnly)
        {
            using var marked = await alice.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/plan.md", readOnly });
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }
    }

    [Fact]
    public async Task What_an_agent_brings_back_one_by_one_keeps_another_members_marks()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        await owner.CreateAsync("plan.md", "# Plan\n");
        await owner.CreateFileAsync("plan.png", FileApiTests.Png(4, 4));
        var key = await owner.KeyAsync("Claude", KeyRight.Maintain);
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Write);
        await MarkAsync(member, "/Team/plan.md", true);
        await MarkAsync(member, "/Team/plan.png", true);
        using (var made = await owner.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints", new { name = "before" })) Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        await Share.TrustAgentsAsync(app.PublicApi.Services, owner.User.Id, await owner.VaultIdAsync());
        foreach (var name in new[] { "plan.md", "plan.png" })
        {
            var (rmFailed, removed) = await owner.ShAsync($"rm /Work/{name}", key);
            Assert.False(rmFailed, removed);
            var (failed, text) = await owner.ShAsync($"restore --checkpoint before /Work/{name}", key);
            Assert.False(failed, text);
            Assert.Contains("it had been removed", text, StringComparison.Ordinal);
        }

        Assert.Equal((true, false), await MarksAsync(member, "/api/notes/Team/plan.md"));
        var tree = await RestClient.JsonAsync(await member.GetAsync("/api/vaults/Team/tree"));
        Assert.All(tree["root"]!["notes"]!.AsArray(), n => Assert.True(n!["notForAiMine"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task An_agents_restore_leaves_a_note_alone_that_the_checkpoint_hides_from_it()
    {
        var (alice, key, _) = await HiddenInCheckpointAsync();
        await MarkAsync(alice, "/Work/Tagebuch.md", false);
        await alice.CreateAsync("Alt/new.md", "new\n");

        var (failed, text) = await alice.ShAsync("restore --checkpoint before /Work/", key);

        Assert.False(failed, text);
        Assert.DoesNotContain("Tagebuch", text, StringComparison.Ordinal);
        Assert.Contains("Geheimnis", (await alice.ReadAsync("Tagebuch.md"))["content"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_agents_checkpoint_holds_the_hidden_files_too_without_naming_them()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await alice.CreateAsync("Tagebuch.md", "# Tagebuch\n\nGeheimnis Hecate\n");
        await alice.CreateFileAsync("scan.png", FileApiTests.Png(4, 4));
        await alice.CreateAsync("index.md", "# Index\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Maintain);
        var device = await alice.KeyAsync("Laptop", KeyRight.Write, ApiKeyKind.Device);
        await MarkAsync(alice, "/Work/Tagebuch.md", true);
        await MarkAsync(alice, "/Work/scan.png", true);

        var (failed, made) = await alice.ShAsync("mkcp /Work cp-agent", key);

        Assert.False(failed, made);
        Assert.Contains("(1 note)", made, StringComparison.Ordinal);
        var (_, list) = await alice.ShAsync("lscp /Work", key);
        Assert.Contains("1 note", list, StringComparison.Ordinal);
        Assert.DoesNotContain("attachment", list, StringComparison.Ordinal);

        // The person's restore finds the hidden files in it and leaves them where they are.
        using var previewed = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Work/checkpoints/cp-agent/preview", new { }, device);
        Assert.Equal(HttpStatusCode.OK, previewed.StatusCode);
        var preview = await previewed.Content.ReadAsStringAsync(Ct);
        Assert.DoesNotContain("Tagebuch", preview, StringComparison.Ordinal);
        Assert.DoesNotContain("scan.png", preview, StringComparison.Ordinal);
        using (var r = await alice.GetAsync("/api/vaults/Work/checkpoints/cp-agent/notes/Tagebuch.md", device)) Assert.Contains("Geheimnis", await r.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        // The agent still reads it as if they weren't there.
        Assert.DoesNotContain("Geheimnis", (await alice.ShAsync("cat --checkpoint cp-agent /Work/Tagebuch.md", key)).Text, StringComparison.Ordinal);
        var (_, ls) = await alice.ShAsync("ls --checkpoint cp-agent /Work", key);
        Assert.DoesNotContain("Tagebuch", ls, StringComparison.Ordinal);
        Assert.DoesNotContain("scan.png", ls, StringComparison.Ordinal);

        // And after an unmark, the agent's restore leaves the note alone, as it does with a person's checkpoint.
        await MarkAsync(alice, "/Work/Tagebuch.md", false);
        using (var written = await alice.SendAsync(HttpMethod.Put, alice.Url("Tagebuch.md"), new { content = "# Tagebuch\n\nGeheimnis Hecate\n\nneu\n", version = (await alice.ReadAsync("Tagebuch.md"))["version"]!.GetValue<string>() }))
        {
            Assert.Equal(HttpStatusCode.OK, written.StatusCode);
        }
        var (restoreFailed, restored) = await alice.ShAsync("restore --checkpoint cp-agent /Work/", key);
        Assert.False(restoreFailed, restored);
        Assert.DoesNotContain("Tagebuch", restored, StringComparison.Ordinal);
        Assert.Contains("neu", (await alice.ReadAsync("Tagebuch.md"))["content"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_note_the_checkpoint_withholds_is_no_such_file_there_not_created_since()
    {
        var (alice, key, _) = await HiddenInCheckpointAsync();
        await MarkAsync(alice, "/Work/Tagebuch.md", false);
        await MarkAsync(alice, "/Work/scan.png", false);

        foreach (var command in new[]
        {
            "cat --checkpoint before /Work/Tagebuch.md", "restore --checkpoint before /Work/Tagebuch.md", "restore --checkpoint before /Work/scan.png",
        })
        {
            var (failed, text) = await alice.ShAsync(command, key);
            Assert.True(failed, command);
            Assert.Contains("No such file or directory", text, StringComparison.Ordinal);
            Assert.DoesNotContain("created since", text, StringComparison.Ordinal);
            Assert.DoesNotContain("rm ", text, StringComparison.Ordinal);
        }

        Assert.Contains("Geheimnis", (await alice.ReadAsync("Tagebuch.md"))["content"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_rest_graph_leaves_hidden_files_out_for_agents()
    {
        var (alice, key, device) = await HiddenInCheckpointAsync();

        using (var r = await alice.GetAsync("/api/graph?vault=Work", key))
        {
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var graph = await r.Content.ReadAsStringAsync(Ct);
            Assert.Contains("index.md", graph, StringComparison.Ordinal);
            Assert.DoesNotContain("Tagebuch", graph, StringComparison.Ordinal);
            Assert.DoesNotContain("scan.png", graph, StringComparison.Ordinal);
            var index = (await RestClient.JsonAsync(r))["nodes"]!.AsArray().Single(n => n!["path"]?.GetValue<string>() == "/Work/index.md")!;
            Assert.Equal(0, index["out"]!.GetValue<int>());
        }

        using (var r = await alice.GetAsync("/api/graph/local?path=/Work/index.md", key))
        {
            var local = await r.Content.ReadAsStringAsync(Ct);
            Assert.DoesNotContain("Tagebuch", local, StringComparison.Ordinal);
            Assert.DoesNotContain("scan.png", local, StringComparison.Ordinal);
        }

        using (var r = await alice.GetAsync("/api/graph/local?path=/Work/Tagebuch.md", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await alice.GetAsync("/api/graph/node?path=/Work/Tagebuch.md", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await alice.GetAsync("/api/graph/paths?from=/Work/index.md&to=/Work/Tagebuch.md", key)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);

        foreach (var bearer in new string?[] { null, device })
        {
            using var r = await alice.GetAsync("/api/graph?vault=Work", bearer);
            var graph = await r.Content.ReadAsStringAsync(Ct);
            Assert.Contains("Tagebuch", graph, StringComparison.Ordinal);
            Assert.Contains("scan.png", graph, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task The_version_list_leaves_hidden_files_out_for_agents()
    {
        var (alice, key, device) = await HiddenInCheckpointAsync();

        using (var r = await alice.GetAsync("/api/vaults/Work/versions?attachments=1", key))
        {
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var cursor = (await RestClient.JsonAsync(r))["cursor"]!.GetValue<string>();
            var all = await r.Content.ReadAsStringAsync(Ct);
            Assert.Contains("index.md", all, StringComparison.Ordinal);
            Assert.DoesNotContain("Tagebuch", all, StringComparison.Ordinal);
            Assert.DoesNotContain("scan.png", all, StringComparison.Ordinal);

            using var written = await alice.SendAsync(HttpMethod.Put, alice.Url("Tagebuch.md"), new { content = "neu\n", version = (await alice.ReadAsync("Tagebuch.md"))["version"]!.GetValue<string>() });
            using var later = await alice.GetAsync($"/api/vaults/Work/versions?attachments=1&since={Uri.EscapeDataString(cursor)}", key);
            Assert.DoesNotContain("Tagebuch", await later.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        }

        using (var r = await alice.GetAsync("/api/vaults/Work/versions?attachments=1", device))
        {
            var all = await r.Content.ReadAsStringAsync(Ct);
            Assert.Contains("Tagebuch", all, StringComparison.Ordinal);
            Assert.Contains("scan.png", all, StringComparison.Ordinal);
        }
    }
}
