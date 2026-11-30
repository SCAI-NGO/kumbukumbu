// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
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
}
