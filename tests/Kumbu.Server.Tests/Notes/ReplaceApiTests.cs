// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Notes;

/// <summary>Find and replace across notes for the web app (find and replace design, REST): sessions only, thin over the
/// engine the <c>replace</c> tool uses.</summary>
[Collection("app")]
public sealed class ReplaceApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static object Call(string find, string? replace = null, bool regex = false, bool ignoreCase = false, string path = "/Work") =>
        new { path, find, replace, regex, ignoreCase, word = false };

    private static async Task<JsonNode> PreviewAsync(RestClient user, object body)
    {
        using var response = await user.SendAsync(HttpMethod.Post, "/api/replace/preview", body);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        return await JsonAsync(response);
    }

    private static object Apply(string find, string replace, string plan, string[] notes) =>
        new { path = "/Work", find, replace, regex = false, ignoreCase = false, word = false, plan, notes };

    [Fact]
    public async Task Preview_lists_matches_per_note()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", "one cat\nno\ntwo cat cat\n");
        await alice.CreateAsync("B.md", "a cat\n");
        await alice.CreateAsync("C.md", "dog\n");

        var preview = await PreviewAsync(alice, Call("cat", "lion"));

        Assert.Equal(4, preview["total"]!.GetValue<int>());
        var notes = preview["notes"]!.AsArray();
        Assert.Equal(["/Work/A.md", "/Work/B.md"], notes.Select(n => n!["path"]!.GetValue<string>()));
        Assert.False(string.IsNullOrEmpty(notes[0]!["version"]!.GetValue<string>()));
        var match = notes[0]!["matches"]!.AsArray()[0]!;
        Assert.Equal(1, match["line"]!.GetValue<int>());
        Assert.Equal("one cat", match["lineText"]!.GetValue<string>());
        Assert.Equal(4, match["start"]!.GetValue<int>());
        Assert.Equal(7, match["end"]!.GetValue<int>());
        Assert.Equal("lion", match["replacement"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(preview["plan"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Preview_without_replace_has_no_plan()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", "one cat\n");

        var preview = await PreviewAsync(alice, Call("cat"));

        Assert.Equal(1, preview["total"]!.GetValue<int>());
        Assert.Null(preview["plan"]);
    }

    [Fact]
    public async Task Apply_changes_the_ticked_notes()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", "one cat\n");
        await alice.CreateAsync("B.md", "a cat\n");
        var plan = (await PreviewAsync(alice, Call("cat", "lion")))["plan"]!.GetValue<string>();

        using var response = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("cat", "lion", plan, ["/Work/A.md"]));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var answer = await JsonAsync(response);
        Assert.Equal(1, answer["replaced"]!.GetValue<int>());
        Assert.Equal(1, answer["notes"]!.GetValue<int>());
        Assert.Equal("/Work/A.md", answer["versions"]![0]!["path"]!.GetValue<string>());
        Assert.Equal("one lion\n", (await alice.ReadAsync("A.md"))["content"]!.GetValue<string>());
        Assert.Equal("a cat\n", (await alice.ReadAsync("B.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_plan_is_no_good_to_another_account_with_the_same_vault_and_note()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var bob = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", "one cat\n");
        await bob.CreateAsync("A.md", "one cat\n");
        var plan = (await PreviewAsync(alice, Call("cat", "lion")))["plan"]!.GetValue<string>();

        using var response = await bob.SendAsync(HttpMethod.Post, "/api/replace", Apply("cat", "lion", plan, ["/Work/A.md"]));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("one cat\n", (await bob.ReadAsync("A.md"))["content"]!.GetValue<string>());
        using var own = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("cat", "lion", plan, ["/Work/A.md"]));
        Assert.Equal(HttpStatusCode.OK, own.StatusCode);
    }

    [Fact]
    public async Task Apply_after_a_change_is_409_with_the_note()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var version = await alice.CreateAsync("A.md", "one cat\n");
        await alice.CreateAsync("B.md", "a cat\n");
        var plan = (await PreviewAsync(alice, Call("cat", "lion")))["plan"]!.GetValue<string>();
        using (var edit = await alice.SendAsync(HttpMethod.Put, alice.Url("A.md"), new { content = "two cats\n", version }))
            Assert.Equal(HttpStatusCode.OK, edit.StatusCode);

        using var response = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("cat", "lion", plan, ["/Work/A.md", "/Work/B.md"]));

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var answer = await JsonAsync(response);
        Assert.Equal(["/Work/A.md"], answer["changed"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Equal("a cat\n", (await alice.ReadAsync("B.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task Api_key_is_refused()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var key = await alice.KeyAsync("laptop", KeyRight.Write);

        using var preview = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call("cat", "lion"), bearer: key);
        using var apply = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("cat", "lion", "x", ["/Work/A.md"]), bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, preview.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, apply.StatusCode);
    }

    [Fact]
    public async Task Bad_pattern_is_400()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");

        using var pattern = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call("a(b", "x", regex: true));
        using var empty = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call(""));
        using var none = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("a", "b", "x", []));
        using var twice = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("a", "b", "x", ["/Work/A.md", "/Work/A.md"]));
        using var missing = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call("a", path: "/Work/Nowhere"));

        Assert.Equal(HttpStatusCode.BadRequest, pattern.StatusCode);
        Assert.Contains("regular expression", await ErrorAsync(pattern));
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, twice.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
    }

    [Fact]
    public async Task Read_only_member_may_find_but_not_replace()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var bob = await NewAsync(app.PublicApi, vault: "Own");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Read);
        await alice.CreateAsync("A.md", "one cat\n");
        var plan = (await PreviewAsync(alice, Call("cat", "lion")))["plan"]!.GetValue<string>();

        using var find = await bob.SendAsync(HttpMethod.Post, "/api/replace/preview", Call("cat", path: "/Shared"));
        using var preview = await bob.SendAsync(HttpMethod.Post, "/api/replace/preview", Call("cat", "lion", path: "/Shared"));
        using var apply = await bob.SendAsync(HttpMethod.Post, "/api/replace",
            new { path = "/Shared", find = "cat", replace = "lion", regex = false, ignoreCase = false, word = false, plan, notes = new[] { "/Shared/A.md" } });

        Assert.Equal(HttpStatusCode.OK, find.StatusCode);
        Assert.Equal(1, (await JsonAsync(find))["total"]!.GetValue<int>());
        Assert.Equal(HttpStatusCode.Forbidden, preview.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, apply.StatusCode);
        Assert.Equal("one cat\n", (await alice.ReadAsync("A.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task Long_find_or_replace_is_400()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var tooLong = new string('a', 1001);

        using var find = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call(tooLong));
        using var replace = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call("a", tooLong));
        using var apply = await alice.SendAsync(HttpMethod.Post, "/api/replace", Apply("a", tooLong, "x", ["/Work/A.md"]));
        using var longest = await alice.SendAsync(HttpMethod.Post, "/api/replace/preview", Call(new string('a', 1000), new string('b', 1000)));

        Assert.Equal(HttpStatusCode.BadRequest, find.StatusCode);
        Assert.Contains("1,000", await ErrorAsync(find));
        Assert.Equal(HttpStatusCode.BadRequest, replace.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, apply.StatusCode);
        Assert.Equal(HttpStatusCode.OK, longest.StatusCode);
    }

    [Fact]
    public async Task Preview_of_a_long_line_shows_a_window_and_clips_a_long_match()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("A.md", new string('x', 200) + "cat" + new string('y', 200) + "\n" + new string('z', 500) + "\n");

        var preview = await PreviewAsync(alice, Call("cat", "lion"));
        var whole = await PreviewAsync(alice, Call("z+", new string('w', 500), regex: true));

        var match = preview["notes"]![0]!["matches"]![0]!;
        Assert.Equal("…" + new string('x', 80) + "cat" + new string('y', 80) + "…", match["lineText"]!.GetValue<string>());
        Assert.Equal((81, 84), (match["start"]!.GetValue<int>(), match["end"]!.GetValue<int>()));
        var clipped = whole["notes"]![0]!["matches"]![0]!;
        Assert.Equal(new string('z', 100) + "…" + new string('z', 100), clipped["lineText"]!.GetValue<string>());
        Assert.Equal((0, 201), (clipped["start"]!.GetValue<int>(), clipped["end"]!.GetValue<int>()));
        Assert.Equal(new string('w', 100) + "…" + new string('w', 100), clipped["replacement"]!.GetValue<string>());
    }
}
