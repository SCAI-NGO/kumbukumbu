// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;

namespace Kumbu.Server.Tests.Api;

/// <summary>
/// A folder in the trash (UX package spec §2): any folder goes there with everything in it, the trash lists it as one
/// entry, and restoring or purging that entry takes the whole folder.
/// </summary>
[Collection("app")]
public sealed class FolderTrashTests(KumbuAppFactory app)
{
    private static Task<HttpResponseMessage> TrashFolderAsync(RestClient user, string path) =>
        user.SendAsync(HttpMethod.Post, "/api/folders/trash", new { path });

    private static async Task<JsonArray> TrashAsync(RestClient user)
    {
        using var trash = await user.GetAsync($"/api/vaults/{user.Vault}/trash");
        Assert.Equal(HttpStatusCode.OK, trash.StatusCode);
        return (await RestClient.JsonAsync(trash))["notes"]!.AsArray();
    }

    private static string[] Paths(JsonArray entries) => [.. entries.Select(e => e!["path"]!.GetValue<string>()).Order(StringComparer.Ordinal)];

    private static async Task<bool> ExistsAsync(RestClient user, string path)
    {
        using var read = await user.GetAsync(path.EndsWith(".md", StringComparison.Ordinal) ? $"/api/notes/Work/{path}" : $"/api/version/Work/{path}");
        return read.StatusCode == HttpStatusCode.OK;
    }

    private static async Task<RestClient> PlansAsync(KumbuAppFactory app)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("Plans/a.md", "# A\n");
        await user.CreateAsync("Plans/Sub/b.md", "# B\n");
        await user.CreateFileAsync("Plans/shot.png", FileApiTests.Png(2, 2));
        await user.CreateAsync("Inbox.md", "# Inbox\n");
        return user;
    }

    [Fact]
    public async Task Any_folder_goes_to_the_trash_as_one_entry()
    {
        var user = await PlansAsync(app);

        using (var trashed = await TrashFolderAsync(user, "/Work/Plans/")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);

        Assert.False(await ExistsAsync(user, "Plans/a.md"));
        Assert.False(await ExistsAsync(user, "Plans/shot.png"));
        var entry = Assert.Single(await TrashAsync(user));
        Assert.Equal("/Work/Plans/.vaultkeep", entry!["path"]!.GetValue<string>());
        Assert.Equal("folder", entry["kind"]!.GetValue<string>());
        // The notes and files it holds, not the folders' markers.
        Assert.Equal(3, entry["files"]!.GetValue<int>());
    }

    [Fact]
    public async Task Restoring_the_folder_brings_back_everything_in_it()
    {
        var user = await PlansAsync(app);
        using (var trashed = await TrashFolderAsync(user, "/Work/Plans/")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);

        using (var restored = await user.SendAsync(HttpMethod.Post, "/api/restore/Work/Plans/.vaultkeep", new { })) Assert.Equal(HttpStatusCode.OK, restored.StatusCode);

        Assert.True(await ExistsAsync(user, "Plans/a.md"));
        Assert.True(await ExistsAsync(user, "Plans/Sub/b.md"));
        Assert.True(await ExistsAsync(user, "Plans/shot.png"));
        Assert.Empty(await TrashAsync(user));
    }

    [Fact]
    public async Task What_went_to_the_trash_before_stays_its_own_entry()
    {
        var user = await PlansAsync(app);
        using (var deleted = await user.SendAsync(HttpMethod.Delete, "/api/notes/Work/Plans/a.md")) Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        using (var trashed = await TrashFolderAsync(user, "/Work/Plans/")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);

        var trash = await TrashAsync(user);
        Assert.Equal(["/Work/Plans/.vaultkeep", "/Work/Plans/a.md"], Paths(trash));
        Assert.Equal(2, trash.Single(e => e!["path"]!.GetValue<string>() == "/Work/Plans/.vaultkeep")!["files"]!.GetValue<int>());

        using (var restored = await user.SendAsync(HttpMethod.Post, "/api/restore/Work/Plans/.vaultkeep", new { })) Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        Assert.True(await ExistsAsync(user, "Plans/Sub/b.md"));
        Assert.False(await ExistsAsync(user, "Plans/a.md"));
        Assert.Equal(["/Work/Plans/a.md"], Paths(await TrashAsync(user)));
    }

    [Fact]
    public async Task Purging_the_folder_purges_everything_in_it()
    {
        var user = await PlansAsync(app);
        using (var trashed = await TrashFolderAsync(user, "/Work/Plans/")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        var entry = Assert.Single(await TrashAsync(user))!;

        using var purged = await user.SendAsync(
            HttpMethod.Post, "/api/vaults/Work/trash/purge",
            new { password = RestClient.Password, entries = new[] { new { path = entry["path"]!.GetValue<string>(), version = entry["version"]!.GetValue<string>() } } });
        Assert.Equal(HttpStatusCode.OK, purged.StatusCode);

        Assert.Empty(await TrashAsync(user));
        // The marker, its subfolder's, two notes and the file.
        Assert.Equal(5, (await RestClient.JsonAsync(purged))["deleted"]!.GetValue<int>());
    }

    [Theory]
    [InlineData("/Work/")]
    [InlineData("/Work/Plans")]
    [InlineData("/Work/Inbox.md/")]
    public async Task Folder_trash_takes_only_a_folder_below_the_vault(string path)
    {
        var user = await PlansAsync(app);
        using var trashed = await TrashFolderAsync(user, path);
        Assert.Equal(HttpStatusCode.BadRequest, trashed.StatusCode);
        Assert.Empty(await TrashAsync(user));
    }
}
