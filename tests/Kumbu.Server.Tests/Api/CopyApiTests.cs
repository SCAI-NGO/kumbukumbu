// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Kumbu.Server.Tests.Api;

/// <summary><c>POST /api/copy</c>, and <c>/api/move</c> into another vault (ADR 0101): the copy is stored sealed under
/// the other vault's key, its embedded files with it.</summary>
[Collection("app")]
public sealed class CopyApiTests(KumbuAppFactory app)
{
    private WebApplicationFactory<Program> Api => app.PublicApi;

    private static Task<JsonNode> JsonAsync(HttpResponseMessage response) => RestClient.JsonAsync(response);

    private async Task<RestClient> UserAsync()
    {
        var user = await RestClient.NewAsync(Api);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Privat" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return user;
    }

    [Fact]
    public async Task A_note_copied_into_another_vault_brings_its_image_along()
    {
        var user = await UserAsync();
        var png = FileApiTests.Png(4, 4);
        await user.CreateFileAsync("img/shot.png", png);
        await user.CreateAsync("plan.md", "# Plan\n\n![[shot.png]]\n");

        using var copied = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/plan.md", to = "/Privat/" });

        Assert.Equal(HttpStatusCode.OK, copied.StatusCode);
        Assert.Equal("/Privat/plan.md", (await JsonAsync(copied))["path"]!.GetValue<string>());
        using var note = await user.GetAsync("/api/notes/Privat/plan.md");
        Assert.Equal("# Plan\n\n![[shot.png]]\n", (await JsonAsync(note))["content"]!.GetValue<string>());
        using var file = await user.GetAsync("/api/files/Privat/img/shot.png");
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal(png, await file.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal("# Plan\n\n![[shot.png]]\n", (await user.ReadAsync("plan.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_paste_where_the_name_is_taken_takes_a_copy_name()
    {
        var user = await UserAsync();
        await user.CreateAsync("plan.md", "# Plan\n");

        using var first = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/plan.md", to = "/Arbeit/", freeName = true });
        using var taken = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/plan.md", to = "/Arbeit/Copy of plan.md" });

        Assert.Equal("/Arbeit/Copy of plan.md", (await JsonAsync(first))["path"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Conflict, taken.StatusCode);
    }

    [Fact]
    public async Task A_folder_moves_into_another_vault_and_leaves_its_original_in_the_trash()
    {
        var user = await UserAsync();
        await user.CreateAsync("Trip/day.md", "[[plan]]\n");
        await user.CreateAsync("Trip/plan.md", "# Plan\n");

        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/Trip/", to = "/Privat/Trip", exact = true });

        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        using var there = await user.GetAsync("/api/notes/Privat/Trip/day.md");
        Assert.Equal("[[plan]]\n", (await JsonAsync(there))["content"]!.GetValue<string>());
        using var gone = await user.GetAsync(user.Url("Trip/day.md"));
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
    }

    [Fact]
    public async Task A_vault_the_caller_has_no_way_into_is_a_404()
    {
        var user = await UserAsync();
        await user.CreateAsync("plan.md", "# Plan\n");

        using var copied = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/plan.md", to = "/Elsewhere/" });

        Assert.Equal(HttpStatusCode.NotFound, copied.StatusCode);
    }
}
