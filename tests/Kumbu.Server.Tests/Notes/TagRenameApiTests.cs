// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Notes;

/// <summary>Rename tag… for the web app (teamwork design §3): sessions only, write access to the vault, thin over
/// <see cref="Kumbu.Core.Tags.TagRenamer"/>.</summary>
[Collection("app")]
public sealed class TagRenameApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static object Call(string from, string to, string path = "/Work") => new { path, from, to };

    private static object Apply(string from, string to, string plan, string path = "/Work") => new { path, from, to, plan };

    private static async Task<JsonNode> PreviewAsync(RestClient user, object body)
    {
        using var response = await user.SendAsync(HttpMethod.Post, "/api/tags/rename/preview", body);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        return await JsonAsync(response);
    }

    [Fact]
    public async Task Preview_lists_the_changed_lines_by_note_and_apply_renames_them()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", "---\ntags: [projekt, other]\n---\nSee #projekt/x.\n");
        await alice.CreateAsync("B.md", "No tags.\n");

        var preview = await PreviewAsync(alice, Call("projekt", "project/kumbu"));

        Assert.Equal(2, preview["total"]!.GetValue<int>());
        var note = Assert.Single(preview["notes"]!.AsArray())!;
        Assert.Equal("/Work/A.md", note["path"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(note["version"]!.GetValue<string>()));
        var lines = note["lines"]!.AsArray();
        Assert.Equal(2, lines[0]!["line"]!.GetValue<int>());
        Assert.Equal("tags: [projekt, other]", lines[0]!["before"]!.GetValue<string>());
        Assert.Equal("tags: [project/kumbu, other]", lines[0]!["after"]!.GetValue<string>());
        Assert.Equal("See #project/kumbu/x.", lines[1]!["after"]!.GetValue<string>());
        Assert.Empty(preview["leftOut"]!.AsArray());

        using var response = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename", Apply("projekt", "project/kumbu", preview["plan"]!.GetValue<string>()));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var answer = await JsonAsync(response);
        Assert.Equal(2, answer["renamed"]!.GetValue<int>());
        Assert.Equal("/Work/A.md", answer["versions"]![0]!["path"]!.GetValue<string>());
        Assert.Equal("---\ntags: [project/kumbu, other]\n---\nSee #project/kumbu/x.\n", (await alice.ReadAsync("A.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task Apply_after_a_change_is_409_with_the_note()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var version = await alice.CreateAsync("A.md", "#cat\n");
        await alice.CreateAsync("B.md", "#cat\n");
        var plan = (await PreviewAsync(alice, Call("cat", "lion")))["plan"]!.GetValue<string>();
        using (var edit = await alice.SendAsync(HttpMethod.Put, alice.Url("A.md"), new { content = "#cat changed\n", version }))
            Assert.Equal(HttpStatusCode.OK, edit.StatusCode);

        using var response = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename", Apply("cat", "lion", plan));

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var answer = await JsonAsync(response);
        Assert.Equal(["/Work/A.md"], answer["changed"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Contains("changed since the preview", answer["error"]!.GetValue<string>());
        Assert.Equal("#cat\n", (await alice.ReadAsync("B.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task Api_key_is_refused()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var key = await alice.KeyAsync("laptop", KeyRight.Write);

        using var preview = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename/preview", Call("cat", "lion"), bearer: key);
        using var apply = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename", Apply("cat", "lion", "x"), bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, preview.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, apply.StatusCode);
    }

    [Fact]
    public async Task Bad_names_and_paths_are_400_or_404()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", "#cat\n");

        using var invalid = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename/preview", Call("cat", "two words"));
        using var same = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename/preview", Call("cat", "#cat"));
        using var missing = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename/preview", Call("cat", "lion", path: "/Work/Nowhere"));
        using var unknown = await alice.SendAsync(HttpMethod.Post, "/api/tags/rename", Apply("cat", "lion", "nope"));

        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        Assert.Contains("can't be a tag", await ErrorAsync(invalid));
        Assert.Equal(HttpStatusCode.BadRequest, same.StatusCode);
        Assert.Contains("nothing to do", await ErrorAsync(same));
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
    }

    [Fact]
    public async Task Read_only_member_may_not_rename()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var bob = await NewAsync(app.PublicApi, vault: "Own");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Read);
        await alice.CreateAsync("A.md", "#cat\n");

        using var preview = await bob.SendAsync(HttpMethod.Post, "/api/tags/rename/preview", Call("cat", "lion", path: "/Shared"));

        Assert.Equal(HttpStatusCode.Forbidden, preview.StatusCode);
    }

    [Fact]
    public async Task A_writing_member_renames_but_Board_md_is_left_out_and_named()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var bob = await NewAsync(app.PublicApi, vault: "Own");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Write);
        await alice.CreateAsync("A.md", "#cat\n");
        await alice.CreateAsync("Board/Board.md", "## Doing\n\n- [ ] card #cat\n");

        var preview = await PreviewAsync(bob, Call("cat", "lion", path: "/Shared"));

        Assert.Equal(["/Shared/A.md"], preview["notes"]!.AsArray().Select(n => n!["path"]!.GetValue<string>()));
        var leftOut = Assert.Single(preview["leftOut"]!.AsArray())!;
        Assert.Equal("/Shared/Board/Board.md", leftOut["path"]!.GetValue<string>());
        Assert.Equal("structural", leftOut["reason"]!.GetValue<string>());

        using var response = await bob.SendAsync(HttpMethod.Post, "/api/tags/rename", Apply("cat", "lion", preview["plan"]!.GetValue<string>(), path: "/Shared"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("#lion\n", (await alice.ReadAsync("A.md"))["content"]!.GetValue<string>());
        Assert.Equal("## Doing\n\n- [ ] card #cat\n", (await alice.ReadAsync("Board/Board.md"))["content"]!.GetValue<string>());
    }
}
