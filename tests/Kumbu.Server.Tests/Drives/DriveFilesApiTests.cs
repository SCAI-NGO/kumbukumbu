// SPDX-License-Identifier: AGPL-3.0-or-later
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Mvc.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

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
            (HttpMethod.Post, $"{Versions}/{id}/restore"), (HttpMethod.Get, Versions + "/export"), (HttpMethod.Get, "/api/account/drive-writes/export"),
        ];
        foreach (var (method, path) in routes)
        {
            using var byKey = await w.User.SendAsync(method, path, method == HttpMethod.Put || method == HttpMethod.Post ? new { } : null, key);
            Assert.Contains(byKey.StatusCode, new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden });
        }

        var other = await RestClient.NewAsync(w.Host, "Work");
        foreach (var path in new[] { Text, "/api/drives/Cloud/state/Notes/plan.md", $"{Versions}/{id}/content" })
        {
            using var hers = await other.GetAsync(path);
            Assert.Equal(HttpStatusCode.NotFound, hers.StatusCode);
        }

        using (var delete = await other.SendAsync(HttpMethod.Delete, $"{Versions}/{id}")) Assert.Equal(HttpStatusCode.NotFound, delete.StatusCode);
        using (var restore = await other.SendAsync(HttpMethod.Post, $"{Versions}/{id}/restore", new { etag = (string?)null })) Assert.Equal(HttpStatusCode.NotFound, restore.StatusCode);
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

    private static Task<JsonNode> RestoreAsync(DriveWorld w, string path, string? etag, HttpStatusCode expected = HttpStatusCode.OK) =>
        RestoreAsync(w, id: null, path, etag, expected);

    private static async Task<JsonNode> RestoreAsync(DriveWorld w, string? id, string path, string? etag, HttpStatusCode expected)
    {
        id ??= (await KeptAsync(w)).Last(v => v!["path"]!.GetValue<string>() == path)!["id"]!.GetValue<string>();
        return await JsonAsync(w, HttpMethod.Post, $"{Versions}/{id}/restore", new { etag }, expected);
    }

    // §11, 20
    [Fact]
    public async Task A_version_goes_back_over_the_changed_file_which_is_kept_first()
    {
        var w = await WorldAsync();
        w.Server.Put("/Notes/plan.md", "\uFEFF# Plan\r\nmixed\n");
        var before = w.Server.Files["/Notes/plan.md"];
        await w.Writer.DeleteAsync(w.Job, Kumbu.Core.Paths.VaultPath.TryParse("/Cloud/Notes/plan.md", out var p) ? p : throw new InvalidOperationException(), w.ETag("/Notes/plan.md"), Ct);
        w.Server.Put("/Notes/plan.md", "Someone's new one\n");
        await w.Get<DriveIndexer>().CheckAsync(w.Drive, Ct);
        w.Server.Writes.Clear();

        // Not the file she saw: refused, and nothing is sent.
        var stale = await RestoreAsync(w, "/Notes/plan.md", "\"old\"", HttpStatusCode.Conflict);
        Assert.Equal(DriveException.Changed, stale["code"]!.GetValue<string>());
        // There is one: it isn't taken for a new file either.
        var taken = await RestoreAsync(w, "/Notes/plan.md", null, HttpStatusCode.Conflict);
        Assert.Equal(DriveException.Exists, taken["code"]!.GetValue<string>());
        Assert.Empty(w.Server.Writes);

        var id = Assert.Single(await KeptAsync(w))!["id"]!.GetValue<string>();
        var done = await RestoreAsync(w, id, "", w.ETag("/Notes/plan.md"), HttpStatusCode.OK);

        // Byte for byte, whatever its line ends are.
        Assert.Equal(before, w.Server.Files["/Notes/plan.md"]);
        Assert.Equal("Someone's new one\n", await w.ReadKeptAsync(done["kept"]!.GetValue<string>()));
        Assert.Equal(2, (await KeptAsync(w)).Count);
        var entry = (await JsonAsync(w, HttpMethod.Get, "/api/account/drive-writes")).AsArray()[0]!;
        Assert.Equal(("restore", "done"), (entry["action"]!.GetValue<string>(), entry["outcome"]!.GetValue<string>()));
        Assert.NotNull(entry["keptUntil"]);
    }

    [Fact]
    public async Task A_deleted_file_of_any_type_goes_back_as_a_new_one_but_over_none_that_is_there()
    {
        var w = await WorldAsync();
        await DeleteBeachAsync(w);
        await RestoreAsync(w, "/Notes/beach.jpg", null);
        Assert.Equal("not really a picture", w.Server.Files["/Notes/beach.jpg"]);
        Assert.Equal("*", w.Server.Writes[^1].IfNoneMatch);

        w.Server.Put("/Notes/beach.jpg", "another picture");
        await RestoreAsync(w, "/Notes/beach.jpg", null, HttpStatusCode.Conflict);
        // Only a text is written over: this one she downloads.
        var refused = await RestoreAsync(w, "/Notes/beach.jpg", w.ETag("/Notes/beach.jpg"), HttpStatusCode.BadRequest);
        Assert.Equal(DriveException.NotWritable, refused["code"]!.GetValue<string>());
        Assert.Equal("another picture", w.Server.Files["/Notes/beach.jpg"]);
    }

    [Fact]
    public async Task A_version_goes_back_only_where_her_changes_go()
    {
        var w = await WorldAsync();
        await DeleteBeachAsync(w);
        var id = Assert.Single(await KeptAsync(w))!["id"]!.GetValue<string>();
        w.Server.Writes.Clear();

        await JsonAsync(w, HttpMethod.Put, "/api/protection", new { path = "/Cloud", readOnly = true });
        await RestoreAsync(w, id, "", null, HttpStatusCode.Forbidden);
        await JsonAsync(w, HttpMethod.Put, "/api/protection", new { path = "/Cloud", readOnly = false });
        await w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct);
        await RestoreAsync(w, id, "", null, HttpStatusCode.Forbidden);
        await JsonAsync(w, HttpMethod.Post, "/api/vaults/Cloud/delete", new { confirm = "Cloud", password = RestClient.Password });
        var removed = await RestoreAsync(w, id, "", null, HttpStatusCode.Conflict);

        Assert.Contains("Download it", removed["error"]!.GetValue<string>());
        Assert.Empty(w.Server.Writes);
        Assert.Equal("not really a picture", await w.ReadKeptAsync(id));
    }

    [Fact]
    public async Task What_is_kept_comes_as_a_zip_with_the_password()
    {
        var w = await WorldAsync();
        await w.ReplaceAsync("one");
        await w.ReplaceAsync("two");
        await DeleteBeachAsync(w);
        await JsonAsync(w, HttpMethod.Get, Versions + "/export", null, HttpStatusCode.Forbidden);

        var files = await ZipAsync(w, "&vault=Cloud");
        Assert.Equal(["# Plan\nThe plan.\n", "not really a picture", "one"], files.Values.Order(StringComparer.Ordinal));
        Assert.All(files.Keys, name => Assert.Matches(@"^Cloud/Notes/(plan|beach) \(\d{4}-\d\d-\d\d \d{6}( 2)?\)\.(md|jpg)$", name));

        // Of a removed drive too: they are hers, not the drive's.
        await JsonAsync(w, HttpMethod.Post, "/api/vaults/Cloud/delete", new { confirm = "Cloud", password = RestClient.Password });
        Assert.Equal(3, (await ZipAsync(w)).Count);
    }

    private static async Task<Dictionary<string, string>> ZipAsync(DriveWorld w, string query = "")
    {
        var ticket = (await JsonAsync(w, HttpMethod.Post, "/api/export/ticket", new { password = RestClient.Password }))["ticket"]!.GetValue<string>();
        using var response = await w.User.GetAsync($"{Versions}/export?ticket={Uri.EscapeDataString(ticket)}{query}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var zip = new ZipArchive(new MemoryStream(await response.Content.ReadAsByteArrayAsync(Ct)));
        return zip.Entries.ToDictionary(e => e.FullName, e => new StreamReader(e.Open()).ReadToEnd());
    }

    [Fact]
    public async Task A_damaged_version_costs_the_zip_no_other_and_is_named_in_it()
    {
        var w = await WorldAsync();
        await w.ReplaceAsync("one");
        await w.ReplaceAsync("two");
        await DeleteBeachAsync(w);
        var kept = await w.KeptAsync();
        var db = w.Get<IMongoDatabase>();
        var (one, beach) = (Id("one"), Id("not really a picture"));
        await db.GetCollection<BsonDocument>(KeptVersions.CollectionName).UpdateOneAsync(d => d["_id"] == one, Builders<BsonDocument>.Update.Set("blob", new byte[40]), cancellationToken: Ct);
        await db.GetCollection<BsonDocument>(KeptVersions.ChunksName).UpdateOneAsync(d => d["head"] == beach, Builders<BsonDocument>.Update.Set("blob", new byte[40]), cancellationToken: Ct);

        var files = await ZipAsync(w);

        Assert.Contains("# Plan\nThe plan.\n", files.Values);
        Assert.Contains("Cloud/Notes/beach (", files["MISSING.txt"], StringComparison.Ordinal);
        Assert.Contains("1 version whose name doesn't open either", files["MISSING.txt"], StringComparison.Ordinal);

        ObjectId Id(string content) => ObjectId.Parse(kept.Single(v => v.Size == content.Length).Id);
    }

    [Fact]
    public async Task A_version_being_restored_cant_be_deleted()
    {
        var w = await WorldAsync();
        await DeleteBeachAsync(w);
        var id = Assert.Single(await w.KeptAsync()).Id;
        var deleted = HttpStatusCode.OK;
        w.Server.BeforeWrite = () =>
        {
            w.Server.BeforeWrite = null;
            deleted = w.User.SendAsync(HttpMethod.Delete, $"{Versions}/{id}").GetAwaiter().GetResult().StatusCode;
        };

        await RestoreAsync(w, id, "", null, HttpStatusCode.OK);

        Assert.Equal(HttpStatusCode.Conflict, deleted);
        Assert.Equal("not really a picture", w.Server.Files["/Notes/beach.jpg"]);
        // The write is over, so she may delete it.
        await JsonAsync(w, HttpMethod.Delete, $"{Versions}/{id}", null, HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task A_restore_that_waited_long_holds_its_version_again_before_it_writes()
    {
        var w = await WorldAsync();
        await w.ReplaceAsync("mine");
        var id = Assert.Single(await w.KeptAsync()).Id;
        // As if keeping what is there now had taken hours: the hold of the version's read is over.
        w.Server.AfterGet = () => Heads(w).UpdateOne(new BsonDocument("_id", ObjectId.Parse(id)), new BsonDocument("$set", new BsonDocument("restores.$[].until", DateTime.UtcNow.AddHours(-1))));
        var deleted = HttpStatusCode.OK;
        w.Server.BeforeWrite = () => deleted = w.User.SendAsync(HttpMethod.Delete, $"{Versions}/{id}").GetAwaiter().GetResult().StatusCode;

        await RestoreAsync(w, id, "", w.ETag("/Notes/plan.md"), HttpStatusCode.OK);

        Assert.Equal(HttpStatusCode.Conflict, deleted);
    }

    [Fact]
    public async Task A_version_deleted_before_its_restore_writes_changes_nothing()
    {
        var w = await WorldAsync();
        await w.ReplaceAsync("mine");
        var id = Assert.Single(await w.KeptAsync()).Id;
        w.Server.AfterGet = () => Heads(w).DeleteOne(new BsonDocument("_id", ObjectId.Parse(id)));
        var before = w.Server.Files;

        await RestoreAsync(w, id, "", w.ETag("/Notes/plan.md"), HttpStatusCode.BadRequest);

        Assert.Equal(before, w.Server.Files);
        Assert.Empty(await w.KeptAsync());
    }

    [Theory]
    [InlineData(true), InlineData(false)]
    public async Task A_version_whose_restore_may_still_land_cant_be_deleted_yet(bool made)
    {
        var w = await WorldAsync();
        await DeleteBeachAsync(w);
        var id = Assert.Single(await w.KeptAsync()).Id;
        w.Server.LosesAnswer = made;
        // Made, but nobody can look; or not made so far.
        if (made) w.Server.BlindAfterWrites = w.Server.Writes.Count + 1;

        using var response = await w.User.SendAsync(HttpMethod.Post, $"{Versions}/{id}/restore", new { etag = (string?)null });

        Assert.False(response.IsSuccessStatusCode);
        await JsonAsync(w, HttpMethod.Delete, $"{Versions}/{id}", null, HttpStatusCode.Conflict);
    }

    private static IMongoCollection<BsonDocument> Heads(DriveWorld w) => w.Get<IMongoDatabase>().GetCollection<BsonDocument>(KeptVersions.CollectionName);

    [Theory]
    [InlineData("/Notes/plan.md", true), InlineData("/Notes/beach.jpg", false)]
    public async Task A_damaged_version_is_said_to_be_damaged_and_changes_nothing(string path, bool there)
    {
        var w = await WorldAsync();
        await (there ? w.ReplaceAsync("mine") : w.DeleteAsync(path));
        var id = Assert.Single(await w.KeptAsync()).Id;
        await w.Get<IMongoDatabase>().GetCollection<BsonDocument>(KeptVersions.ChunksName).UpdateOneAsync(new BsonDocument("head", ObjectId.Parse(id)), Builders<BsonDocument>.Update.Set("blob", new byte[40]), cancellationToken: Ct);
        var before = w.Server.Files;

        var refused = await RestoreAsync(w, id, "", there ? w.ETag(path) : null, HttpStatusCode.BadRequest);

        Assert.Contains("is damaged", refused["error"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Equal(before, w.Server.Files);
        await JsonAsync(w, HttpMethod.Delete, $"{Versions}/{id}", null, HttpStatusCode.NoContent);
    }

    [Theory]
    [InlineData("plain", "plain"), InlineData("=1", "'=1"), InlineData("\t=1", "\"'\t'=1\""), InlineData("a;=1", "\"a;'=1\""), InlineData("a\t@x", "\"a\t'@x\"")]
    [InlineData("a;\"=1\"", "\"a;'\"\"=1\"\"\""), InlineData("a\n-1", "\"a\n'-1\""), InlineData("\uFF1D1", "'\uFF1D1"), InlineData("a-b=c", "a-b=c"), InlineData(null, "")]
    public void No_cell_of_the_table_is_a_formula(string? text, string cell) => Assert.Equal(cell, DriveFilesApi.Cell(text));

    [Fact]
    public async Task The_record_comes_as_a_table_and_says_what_is_no_longer_kept()
    {
        var w = await WorldAsync();
        // As a pre-release of 1.1.0 entered an agent's write; its kept version is gone.
        var entry = await w.Get<DriveRecord>().BeginAsync(
            w.Owner, w.Drive.Id, new DriveWriteDetails("Cloud", "/Notes/plan.md", DriveAction.Replace, "", "=cmd,\"x\"", "ada", MongoDB.Bson.ObjectId.GenerateNewId().ToString(), 4), Ct);
        await w.Get<DriveRecord>().SettleAsync(entry, DriveOutcome.Done, Ct);

        using var response = await w.User.GetAsync("/api/account/drive-writes/export");
        var lines = (await response.Content.ReadAsStringAsync(Ct)).TrimStart('\uFEFF').Split("\r\n", StringSplitOptions.RemoveEmptyEntries);

        Assert.Equal("attachment", response.Content.Headers.ContentDisposition!.DispositionType);
        Assert.Equal(2, lines.Length);
        Assert.StartsWith("time,by,approved by,", lines[0], StringComparison.Ordinal);
        Assert.EndsWith(",\"'=cmd,\"\"x\"\"\",ada,Cloud,/Notes/plan.md,replace,done,4,no longer kept", lines[1], StringComparison.Ordinal);
    }
}
