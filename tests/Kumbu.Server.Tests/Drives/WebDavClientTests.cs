// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Server.Drives;
using Microsoft.Extensions.Logging.Abstractions;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The WebDAV client against <see cref="FakeWebDav"/> (the WebDAV drives design §3.2, §3.3, §5): what it reads of
/// a server's answers, and the refusal each failure becomes.</summary>
public sealed class WebDavClientTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DriveCredentials Chris = new(FakeWebDav.Username, FakeWebDav.Password);

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static (WebDavClient Client, FakeWebDav Server) Drive(TimeSpan? timeout = null)
    {
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", "# Plan");
        server.Put("/Notes/Archive/2025.md", "old");
        server.Put("/Photos/beach.jpg", new string('x', 4000));
        return (new WebDavClient(new Factory(server), NullLogger<WebDavClient>.Instance) { Timeout = timeout ?? WebDavClient.RequestTimeout }, server);
    }

    [Fact]
    public async Task Probe_answers_a_collection()
    {
        var (client, server) = Drive();

        var root = await client.ProbeAsync(FakeWebDav.Base, Chris, Ct);

        Assert.Equal("/", root.Path);
        Assert.True(root.IsFolder);
        var request = Assert.Single(server.Requests);
        Assert.Equal(("PROPFIND", "/", "0"), (request.Method, request.Path, request.Depth));
        Assert.Equal("Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("chris:app-password")), request.Authorization);
    }

    [Fact]
    public async Task Probe_of_a_plain_web_page_is_not_webdav()
    {
        var (client, server) = Drive();
        server.PlainWebPage = true;

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Equal(DriveException.NotWebDav, refused.Code);
    }

    [Fact]
    public async Task Probe_of_a_file_or_an_unreadable_answer_is_not_webdav()
    {
        var (client, server) = Drive();
        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(new Uri(FakeWebDav.Base, "Notes/plan.md"), Chris, Ct));
        Assert.Equal(DriveException.NotWebDav, refused.Code);

        // A document type declaration is refused outright: no entity of the server's is expanded.
        server.PropfindBody = "<!DOCTYPE d [<!ENTITY a \"aaaa\">]><d:multistatus xmlns:d=\"DAV:\">&a;</d:multistatus>";
        refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Equal(DriveException.NotWebDav, refused.Code);
    }

    [Fact]
    public async Task A_401_is_unauthorised()
    {
        var (client, _) = Drive();

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris with { Password = "wrong" }, Ct));
        Assert.Equal(DriveException.Unauthorised, refused.Code);
        Assert.DoesNotContain("wrong", refused.Message);
    }

    [Fact]
    public async Task A_redirect_is_refused_and_names_its_target()
    {
        var (client, server) = Drive();
        server.RedirectTo = "https://cloud.example.org/remote.php/dav/files/chris/";

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Equal(DriveException.Redirect, refused.Code);
        Assert.Contains("https://cloud.example.org/remote.php/dav/files/chris/", refused.Message);
        Assert.Single(server.Requests);

        server.RedirectTo = "/elsewhere/";
        refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Contains("https://dav.example.org/elsewhere/", refused.Message);
    }

    [Fact]
    public async Task No_answer_within_ten_seconds_is_a_timeout()
    {
        Assert.Equal(TimeSpan.FromSeconds(10), WebDavClient.RequestTimeout);
        var (client, server) = Drive(TimeSpan.FromMilliseconds(100));
        server.Delay = TimeSpan.FromSeconds(30);

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Equal(DriveException.Timeout, refused.Code);
    }

    [Theory]
    [InlineData("quota")]
    [InlineData("oc")]
    [InlineData(null)]
    public async Task List_returns_children_with_sizes_etags_and_folder_sizes(string? folderSizes)
    {
        var (client, server) = Drive();
        server.FolderSizes = folderSizes;

        var root = await client.ListAsync(FakeWebDav.Base, Chris, "/", Ct);
        Assert.Equal(["/Notes", "/Photos"], root.Select(e => e.Path));
        Assert.All(root, e => Assert.True(e.IsFolder));
        Assert.Equal(folderSizes is null ? [null, null] : [6 + 3, 4000L], root.Select(e => e.FolderSize));

        var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
        Assert.Equal(["/Notes/Archive", "/Notes/plan.md"], notes.Select(e => e.Path));
        var plan = notes[1];
        Assert.False(plan.IsFolder);
        Assert.Equal(6, plan.Size);
        Assert.Null(plan.FolderSize);
        Assert.Equal(server.ETagOf("/Notes/plan.md"), plan.ETag);
        Assert.Equal(new DateTimeOffset(2026, 12, 1, 10, 0, 0, TimeSpan.Zero), plan.Modified);
        Assert.Equal("1", server.Requests[^1].Depth);
    }

    [Fact]
    public async Task Propfind_decodes_hrefs_and_round_trips_them()
    {
        var (client, server) = Drive();
        server.Put("/Notes/Über uns.md", "über");
        server.Put("/Notes/C++ & a#b.md", "plus hash");
        server.Put("/Notes/50% off.md", "percent");
        // A server that leaves a '+' unencoded in its href.
        server.ExtraHrefs.Add(FakeWebDav.Base.AbsolutePath + "Notes/raw+plus.md");

        var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
        var paths = notes.Select(e => e.Path).ToList();
        Assert.Contains("/Notes/Über uns.md", paths);
        Assert.Contains("/Notes/C++ & a#b.md", paths);
        Assert.Contains("/Notes/50% off.md", paths);
        Assert.Contains("/Notes/raw+plus.md", paths);

        foreach (var (path, text) in new[] { ("/Notes/Über uns.md", "über"), ("/Notes/C++ & a#b.md", "plus hash"), ("/Notes/50% off.md", "percent") })
        {
            await using var file = await client.GetAsync(FakeWebDav.Base, Chris, path, 1024, Ct);
            Assert.Equal(text, await new StreamReader(file.Content).ReadToEndAsync(Ct));
            Assert.Equal(path, server.Requests[^1].Path);
        }

        var umlaut = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
        Assert.Contains(umlaut, e => e.Path == "/Notes/Über uns.md");
    }

    [Fact]
    public async Task Propfind_ignores_hrefs_outside_the_base_and_caps_the_body()
    {
        var (client, server) = Drive();
        server.ExtraHrefs.AddRange([
            "/remote.php/dav/files/other/secret.md",
            "https://evil.example/remote.php/dav/files/chris/Notes/x.md",
            "/remote.php/dav/files/chris/../other/y.md",
            "/remote.php/dav/files/chris/Notes/%2E%2E/%2E%2E/%2E%2E/z.md",
            "/remote.php/dav/files/chris/Notes/a%2Fb.md",
            "/remote.php/dav/files/chris/Notes/line%0Abreak.md",
            "/remote.php/dav/files/chris/Notes/Archive/deeper.md",
        ]);

        var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
        Assert.Equal(["/Notes/Archive", "/Notes/plan.md"], notes.Select(e => e.Path));

        server.Padding = 9 * 1024 * 1024;
        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct));
        Assert.Equal(DriveException.TooLarge, refused.Code);

        // Without a Content-Length, reading finds it out.
        server.Unsized = true;
        refused = await Assert.ThrowsAsync<DriveException>(() => client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct));
        Assert.Equal(DriveException.TooLarge, refused.Code);
    }

    [Theory]
    [InlineData("/../other")]
    [InlineData("/Notes/../../other")]
    [InlineData("Notes")]
    [InlineData("/Notes/./plan.md")]
    public async Task A_path_that_could_leave_the_base_is_refused_unsent(string path)
    {
        var (client, server) = Drive();

        await Assert.ThrowsAsync<ArgumentException>(() => client.ListAsync(FakeWebDav.Base, Chris, path, Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => client.GetAsync(FakeWebDav.Base, Chris, path, 1024, Ct));
        Assert.Empty(server.Requests);
    }

    [Fact]
    public async Task Sync_returns_changes_and_a_new_token()
    {
        var (client, server) = Drive();

        var first = await client.SyncAsync(FakeWebDav.Base, Chris, "/Notes", null, Ct);
        Assert.NotNull(first);
        Assert.Equal(["/Notes/Archive/2025.md", "/Notes/plan.md"], first.Changed.Select(e => e.Path));
        Assert.Empty(first.Removed);
        Assert.Equal(server.Token, first.Token);

        server.Put("/Notes/new.md", "new");
        server.Remove("/Notes/Archive/2025.md");
        server.Put("/Photos/sea.jpg", "elsewhere");

        var next = await client.SyncAsync(FakeWebDav.Base, Chris, "/Notes", first.Token, Ct);
        Assert.NotNull(next);
        var changed = Assert.Single(next.Changed);
        Assert.Equal("/Notes/new.md", changed.Path);
        Assert.Equal(server.ETagOf("/Notes/new.md"), changed.ETag);
        Assert.Equal(["/Notes/Archive/2025.md"], next.Removed);
        Assert.NotEqual(first.Token, next.Token);
        Assert.Equal("REPORT", server.Requests[^1].Method);
    }

    [Theory]
    [InlineData(403)]
    [InlineData(405)]
    [InlineData(501)]
    public async Task Sync_without_support_returns_null(int status)
    {
        var (client, server) = Drive();
        server.SyncRefusal = status;

        Assert.Null(await client.SyncAsync(FakeWebDav.Base, Chris, "/", null, Ct));
    }

    [Fact]
    public async Task Sync_with_a_token_the_server_no_longer_knows_returns_null()
    {
        var (client, _) = Drive();

        Assert.Null(await client.SyncAsync(FakeWebDav.Base, Chris, "/", "expired", Ct));
    }

    [Fact]
    public async Task Get_streams_and_refuses_over_the_cap()
    {
        var (client, server) = Drive();

        await using (var file = await client.GetAsync(FakeWebDav.Base, Chris, "/Photos/beach.jpg", 5000, Ct))
        {
            Assert.Equal(4000, file.Length);
            Assert.Equal(server.ETagOf("/Photos/beach.jpg"), file.ETag);
            Assert.Equal("text/markdown", file.ContentType);
            using var copy = new MemoryStream();
            await file.Content.CopyToAsync(copy, Ct);
            Assert.Equal(4000, copy.Length);
        }

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.GetAsync(FakeWebDav.Base, Chris, "/Photos/beach.jpg", 1000, Ct));
        Assert.Equal(DriveException.TooLarge, refused.Code);

        // A server that doesn't say how much it sends is cut off where the cap is passed.
        server.Unsized = true;
        await using var unsized = await client.GetAsync(FakeWebDav.Base, Chris, "/Photos/beach.jpg", 1000, Ct);
        Assert.Null(unsized.Length);
        refused = await Assert.ThrowsAsync<DriveException>(() => unsized.Content.CopyToAsync(Stream.Null, Ct));
        Assert.Equal(DriveException.TooLarge, refused.Code);
    }

    [Fact]
    public async Task Get_of_a_missing_file_is_gone()
    {
        var (client, _) = Drive();

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.GetAsync(FakeWebDav.Base, Chris, "/Notes/missing.md", 1024, Ct));
        Assert.Equal(DriveException.Gone, refused.Code);
    }
}
