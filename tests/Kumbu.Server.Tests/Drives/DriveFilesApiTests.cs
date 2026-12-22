// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Kumbu.Server.Tests.Drives;

/// <summary>A person's own changes to her drive, her kept versions and the record, through the web app's API (writing to drives
/// design §9): her session's alone.</summary>
[Collection("app")]
public sealed class DriveFilesApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Text = "/api/drives/Cloud/text/Notes/plan.md", Beach = "/api/drives/Cloud/files/Notes/beach.jpg", Versions = "/api/account/drive-versions";

    private readonly List<WebApplicationFactory<Program>> _hosts = [];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    private Task<DriveWorld> WorldAsync(bool allowed = true) => DriveWorld.NewAsync(app, _hosts, new LogLines(), allowed);

    private static async Task<JsonNode> JsonAsync(DriveWorld w, HttpMethod method, string path, object? body = null, HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await w.User.SendAsync(method, path, body);
        Assert.Equal(expected, response.StatusCode);
        return expected == HttpStatusCode.NoContent ? new JsonObject() : await RestClient.JsonAsync(response);
    }

    private static Task<JsonNode> DeleteBeachAsync(DriveWorld w) => JsonAsync(w, HttpMethod.Delete, $"{Beach}?etag={Uri.EscapeDataString(w.ETag("/Notes/beach.jpg"))}");

    private static async Task<JsonArray> KeptAsync(DriveWorld w) => (await JsonAsync(w, HttpMethod.Get, Versions))["versions"]!.AsArray();

    [Fact]
    public async Task A_text_is_read_changed_and_changed_again()
    {
        var w = await WorldAsync();
        w.Server.Put("/Notes/plan.md", "# Plan\r\nOne.\r\n");

        var read = await JsonAsync(w, HttpMethod.Get, Text);
        Assert.Equal("# Plan\nOne.\n", read["text"]!.GetValue<string>());
        var written = await JsonAsync(w, HttpMethod.Put, Text, new { text = "# Plan\nTwo.\n", version = read["version"] });
        await JsonAsync(w, HttpMethod.Put, Text, new { text = "# Plan\nThree.\n", version = written["version"] });

        Assert.Equal("# Plan\r\nThree.\r\n", w.Server.Files["/Notes/plan.md"]);
        Assert.Equal(2, (await KeptAsync(w)).Count);
        // Her first text is no longer the file's.
        var stale = await JsonAsync(w, HttpMethod.Put, Text, new { text = "x", version = read["version"] }, HttpStatusCode.Conflict);
        Assert.Equal(DriveException.Changed, stale["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_change_without_what_it_is_based_on_is_refused()
    {
        var w = await WorldAsync();

        await JsonAsync(w, HttpMethod.Put, Text, new { text = "x" }, HttpStatusCode.BadRequest);
        await JsonAsync(w, HttpMethod.Put, Text, new { text = "x", version = new { eTag = "*", sha256 = "", bom = false, crLf = false } }, HttpStatusCode.BadRequest);
        await JsonAsync(w, HttpMethod.Put, Text, new { text = "x", version = new { eTag = "*", sha256 = Convert.ToBase64String(new byte[32]), bom = false, crLf = false } }, HttpStatusCode.Conflict);
        await JsonAsync(w, HttpMethod.Delete, Beach, null, HttpStatusCode.BadRequest);
        await JsonAsync(w, HttpMethod.Get, "/api/drives/Cloud/text/Notes/beach.jpg", null, HttpStatusCode.BadRequest);
        Assert.Empty(w.Server.Writes);
    }

    [Fact]
    public async Task A_file_with_a_weak_etag_is_said_to_be_read_only_before_anything_is_tried()
    {
        var w = await WorldAsync();
        w.Server.Put("/Notes/plan.md", "# Plan\n", "W/\"weak\"");
        w.Server.Put("/Notes/beach.jpg", "not really a picture", "W/\"weak\"");

        Assert.Equal(DriveException.NotWritable, (await JsonAsync(w, HttpMethod.Get, Text, null, HttpStatusCode.BadRequest))["code"]!.GetValue<string>());
        Assert.Null((await JsonAsync(w, HttpMethod.Get, "/api/drives/Cloud/state/Notes/beach.jpg"))["etag"]);
    }

    [Fact]
    public async Task A_file_is_uploaded_once_and_never_onto_another()
    {
        var w = await WorldAsync();
        async Task<HttpStatusCode> UploadAsync(string path, HttpContent content)
        {
            using var response = await w.User.SendContentAsync(HttpMethod.Put, "/api/drives/Cloud/files/" + path, content, followRedirects: false);
            return response.StatusCode;
        }

        Assert.Equal(HttpStatusCode.Created, await UploadAsync("Notes/new.bin", new ByteArrayContent([1, 2, 3])));
        Assert.Equal(HttpStatusCode.Conflict, await UploadAsync("Notes/new.bin", new ByteArrayContent([4])));
        Assert.Equal(HttpStatusCode.Conflict, await UploadAsync("Notes/plan.md", new ByteArrayContent([4])));
        Assert.Equal("\u0001\u0002\u0003", w.Server.Files["/Notes/new.bin"]);
        Assert.Single(w.Server.Writes);
    }

    [Fact]
    public async Task A_deleted_file_is_kept_downloaded_and_let_go()
    {
        var w = await WorldAsync();
        var state = await JsonAsync(w, HttpMethod.Get, "/api/drives/Cloud/state/Notes/beach.jpg");
        Assert.Equal(("beach.jpg", 20), (state["name"]!.GetValue<string>(), state["size"]!.GetValue<int>()));
        Assert.Equal(w.ETag("/Notes/beach.jpg"), state["etag"]!.GetValue<string>());

        await DeleteBeachAsync(w);

        Assert.DoesNotContain("/Notes/beach.jpg", w.Server.Files.Keys);
        var kept = Assert.Single(await KeptAsync(w))!;
        Assert.Equal(("Cloud", "/Notes/beach.jpg", true), (kept["vault"]!.GetValue<string>(), kept["path"]!.GetValue<string>(), kept["deletable"]!.GetValue<bool>()));
        var one = $"{Versions}/{kept["id"]}";
        using (var download = await w.User.GetAsync(one + "/content"))
        {
            Assert.Equal("not really a picture", await download.Content.ReadAsStringAsync(Ct));
            Assert.Equal("attachment", download.Content.Headers.ContentDisposition!.DispositionType);
            Assert.Equal("application/octet-stream", download.Content.Headers.ContentType!.MediaType);
        }

        await JsonAsync(w, HttpMethod.Delete, one, null, HttpStatusCode.NoContent);
        await JsonAsync(w, HttpMethod.Delete, one, null, HttpStatusCode.NotFound);
        await JsonAsync(w, HttpMethod.Get, one + "/content", null, HttpStatusCode.NotFound);
        var entry = Assert.Single((await JsonAsync(w, HttpMethod.Get, "/api/account/drive-writes")).AsArray())!;
        Assert.Equal(("delete", "done", "/Notes/beach.jpg"), (entry["action"]!.GetValue<string>(), entry["outcome"]!.GetValue<string>(), entry["path"]!.GetValue<string>()));
        Assert.Null(entry["agent"]);
    }

    [Fact]
    public async Task A_version_whose_change_may_be_under_way_stays()
    {
        var w = await WorldAsync();
        w.Server.WriteRefusal = 423;
        await JsonAsync(w, HttpMethod.Delete, $"{Beach}?etag={Uri.EscapeDataString(w.ETag("/Notes/beach.jpg"))}", null, HttpStatusCode.Conflict);
        w.Server.WriteRefusal = null;
        await DeleteBeachAsync(w);

        var running = (await KeptAsync(w)).Single(v => !v!["deletable"]!.GetValue<bool>())!;
        await JsonAsync(w, HttpMethod.Delete, $"{Versions}/{running["id"]}", null, HttpStatusCode.Conflict);
        var all = await JsonAsync(w, HttpMethod.Delete, Versions);
        Assert.Equal((1, 1), (all["deleted"]!.GetValue<int>(), all["left"]!.GetValue<int>()));
    }

    [Fact]
    public async Task The_days_go_from_30_to_90()
    {
        var w = await WorldAsync();
        await JsonAsync(w, HttpMethod.Put, Versions + "/days", new { days = 29 }, HttpStatusCode.BadRequest);
        await JsonAsync(w, HttpMethod.Put, Versions + "/days", new { days = 91 }, HttpStatusCode.BadRequest);
        await JsonAsync(w, HttpMethod.Put, Versions + "/days", new { days = 60 }, HttpStatusCode.NoContent);
        Assert.Equal(60, (await JsonAsync(w, HttpMethod.Get, Versions))["days"]!.GetValue<int>());
    }

    // §11, 19 and 24
    [Fact]
    public async Task Nobody_else_reaches_any_of_it()
    {
        var w = await WorldAsync();
        await DeleteBeachAsync(w);
        var id = Assert.Single(await KeptAsync(w))!["id"];
        var key = await w.User.KeyAsync("agent", KeyRight.Maintain);
        (HttpMethod, string)[] routes =
        [
            (HttpMethod.Get, Text), (HttpMethod.Put, Text), (HttpMethod.Get, "/api/drives/Cloud/state/Notes/plan.md"), (HttpMethod.Put, "/api/drives/Cloud/files/Notes/a.md"),
            (HttpMethod.Delete, "/api/drives/Cloud/files/Notes/plan.md?etag=x"), (HttpMethod.Get, Versions), (HttpMethod.Put, Versions + "/days"), (HttpMethod.Get, $"{Versions}/{id}/content"),
            (HttpMethod.Delete, $"{Versions}/{id}"), (HttpMethod.Delete, Versions), (HttpMethod.Get, "/api/account/drive-writes"),
        ];
        foreach (var (method, path) in routes)
        {
            using var byKey = await w.User.SendAsync(method, path, method == HttpMethod.Put ? new { } : null, key);
            Assert.Contains(byKey.StatusCode, new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden });
        }

        var other = await RestClient.NewAsync(w.Host, "Work");
        foreach (var path in new[] { Text, "/api/drives/Cloud/state/Notes/plan.md", $"{Versions}/{id}/content" })
        {
            using var hers = await other.GetAsync(path);
            Assert.Equal(HttpStatusCode.NotFound, hers.StatusCode);
        }

        using (var delete = await other.SendAsync(HttpMethod.Delete, $"{Versions}/{id}")) Assert.Equal(HttpStatusCode.NotFound, delete.StatusCode);
        using (var list = await other.GetAsync("/api/account/drive-writes")) Assert.Empty((await RestClient.JsonAsync(list)).AsArray());
        Assert.Single(await KeptAsync(w));
        Assert.Single(w.Server.Writes);
    }

    [Fact]
    public async Task A_drive_marked_read_only_or_not_opened_for_changes_takes_none()
    {
        var w = await WorldAsync(allowed: false);
        var read = await JsonAsync(w, HttpMethod.Get, Text);
        var off = await JsonAsync(w, HttpMethod.Put, Text, new { text = "x", version = read["version"] }, HttpStatusCode.Forbidden);
        Assert.Equal(DriveException.WritingOff, off["code"]!.GetValue<string>());

        w = await WorldAsync();
        read = await JsonAsync(w, HttpMethod.Get, Text);
        await JsonAsync(w, HttpMethod.Put, "/api/protection", new { path = "/Cloud", readOnly = true });
        await JsonAsync(w, HttpMethod.Put, Text, new { text = "x", version = read["version"] }, HttpStatusCode.Forbidden);
        await JsonAsync(w, HttpMethod.Delete, $"{Beach}?etag=%22x%22", null, HttpStatusCode.Forbidden);
        Assert.Empty(w.Server.Writes);
    }

    [Fact]
    public async Task A_hidden_drives_versions_and_entries_are_hidden_even_once_it_is_removed()
    {
        var w = await WorldAsync();
        await DeleteBeachAsync(w);
        var id = Assert.Single(await KeptAsync(w))!["id"];
        await JsonAsync(w, HttpMethod.Post, "/api/account/discreet/pin", new { password = RestClient.Password, pin = "4711" }, HttpStatusCode.NoContent);
        await JsonAsync(w, HttpMethod.Post, "/api/account/discreet/reveal", new { pin = "4711" });
        await JsonAsync(w, HttpMethod.Put, "/api/account/discreet/vaults/Cloud", new { discreet = true }, HttpStatusCode.NoContent);
        await JsonAsync(w, HttpMethod.Post, "/api/account/discreet/hide", null, HttpStatusCode.NoContent);

        Assert.Empty(await KeptAsync(w));
        Assert.Empty((await JsonAsync(w, HttpMethod.Get, "/api/account/drive-writes")).AsArray());
        await JsonAsync(w, HttpMethod.Get, $"{Versions}/{id}/content", null, HttpStatusCode.NotFound);
        var none = await JsonAsync(w, HttpMethod.Delete, Versions);
        Assert.Equal((0, 0), (none["deleted"]!.GetValue<int>(), none["left"]!.GetValue<int>()));
        await JsonAsync(w, HttpMethod.Post, "/api/account/discreet/reveal", new { pin = "4711" });
        Assert.Single(await KeptAsync(w));
        await JsonAsync(w, HttpMethod.Post, "/api/account/discreet/hide", null, HttpStatusCode.NoContent);

        await w.Get<Kumbu.Server.Vaults.VaultCatalog>().DeleteVaultsAsync([w.Drive.Id], (_, _) => Task.CompletedTask, Ct);
        Assert.Empty(await KeptAsync(w));
    }
}
