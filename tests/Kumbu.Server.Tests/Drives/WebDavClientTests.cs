// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Server.Drives;
using Microsoft.Extensions.Logging;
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

    private static (WebDavClient Client, FakeWebDav Server) Drive(TimeSpan? timeout = null, ILogger<WebDavClient>? log = null)
    {
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", "# Plan");
        server.Put("/Notes/Archive/2025.md", "old");
        server.Put("/Photos/beach.jpg", new string('x', 4000));
        return (new WebDavClient(new Factory(server), log ?? NullLogger<WebDavClient>.Instance) { Timeout = timeout ?? WebDavClient.RequestTimeout }, server);
    }

    [Fact]
    public void No_record_prints_a_password()
    {
        const string Secret = "s3cret-app-password";
        var settings = new DriveSettings(FakeWebDav.Base, "chris", Secret, ["/Notes"], "{\"/Notes\":\"t1\"}", DriveStatus.Ok, true);
        object[] records =
        [
            settings,
            settings with { Missing = ["/Gone"] },
            new DriveSettingsPayload(FakeWebDav.Base.ToString(), "chris", Secret, ["/Notes"], null, DriveStatus.Ok),
            new DriveCredentials("chris", Secret),
            new NextcloudGrant(FakeWebDav.Base, "chris", Secret),
            new LoginStart(FakeWebDav.Base, FakeWebDav.Base, FakeWebDav.Base, Secret),
            new Kumbu.Server.Api.ConnectDriveRequest(FakeWebDav.Base.ToString(), "chris", Secret),
            new Kumbu.Server.Api.DrivePasswordRequest(Secret),
        ];

        Assert.All(records, r => Assert.DoesNotContain(Secret, r.ToString(), StringComparison.Ordinal));
        Assert.Contains("chris", settings.ToString(), StringComparison.Ordinal);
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
        Assert.Equal("identity", request.AcceptEncoding);
    }

    [Fact]
    public async Task A_compressed_answer_is_refused()
    {
        var (client, server) = Drive();
        server.ContentEncoding = "gzip";

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Equal(DriveException.NotWebDav, refused.Code);
        Assert.Contains("compressed", refused.Message);
        refused = await Assert.ThrowsAsync<DriveException>(() => client.GetAsync(FakeWebDav.Base, Chris, "/Notes/plan.md", 1024, Ct));
        Assert.Equal(DriveException.NotWebDav, refused.Code);
    }

    [Fact]
    public void A_username_with_a_colon_is_refused()
    {
        var refused = Assert.Throws<ArgumentException>(() => new DriveCredentials("chris:admin", "app-password"));
        Assert.StartsWith("A username can't contain a colon (:).", refused.Message);
        Assert.DoesNotContain("app-password", Chris.ToString());
    }

    private sealed class CapturingLogger : ILogger<WebDavClient>
    {
        public List<string> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            Lines.Add(formatter(state, exception));
            if (state is IEnumerable<KeyValuePair<string, object?>> values) Lines.AddRange(values.Select(v => $"{v.Key}={v.Value}"));
            if (exception is not null) Lines.Add(exception.ToString());
        }
    }

    [Fact]
    public async Task The_log_holds_neither_password_nor_path()
    {
        var log = new CapturingLogger();
        var (client, _) = Drive(log: log);

        await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris with { Password = "wrong-secret" }, Ct));
        await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
        await using (var file = await client.GetAsync(FakeWebDav.Base, Chris, "/Notes/plan.md", 1024, Ct))
            await file.Content.CopyToAsync(Stream.Null, Ct);

        Assert.NotEmpty(log.Lines);
        var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes("chris:app-password"));
        foreach (var line in log.Lines)
            foreach (var secret in new[] { "app-password", "wrong-secret", basic, "remote.php", "Notes", "plan.md", "dav.example.org" })
                Assert.DoesNotContain(secret, line);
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

        // Only an https target is named, and no longer than an address may be.
        server.RedirectTo = "http://cloud.example.org/dav/";
        refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Equal(DriveException.Redirect, refused.Code);
        Assert.Contains("without saying where", refused.Message);

        server.RedirectTo = "https://cloud.example.org/" + new string('a', 5000);
        refused = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        Assert.Contains("https://cloud.example.org/aaa", refused.Message);
        Assert.True(refused.Message.Length < 2200);
    }

    [Fact]
    public async Task No_answer_within_ten_seconds_reads_as_a_server_out_of_reach()
    {
        Assert.Equal(TimeSpan.FromSeconds(10), WebDavClient.RequestTimeout);
        var (client, server) = Drive(TimeSpan.FromMilliseconds(100));
        server.Delay = TimeSpan.FromSeconds(30);

        var silent = await Assert.ThrowsAsync<DriveException>(() => client.ProbeAsync(FakeWebDav.Base, Chris, Ct));
        var closed = await Assert.ThrowsAsync<DriveException>(() => new WebDavClient(new Factory(new Closed()), NullLogger<WebDavClient>.Instance)
            .ProbeAsync(FakeWebDav.Base, Chris, Ct));

        Assert.Equal(DriveException.Unreachable, silent.Code);
        Assert.Equal((closed.Code, closed.Message), (silent.Code, silent.Message));
    }

    private sealed class Closed : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new HttpRequestException("Connection refused", new System.Net.Sockets.SocketException(111));
    }

    [Fact]
    public async Task A_file_read_for_the_index_is_read_within_its_deadline_in_all()
    {
        Assert.Equal(TimeSpan.FromMinutes(2), WebDavClient.FileDeadline);
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", new string('x', 1000));
        // Each byte within the read timeout, the whole file far beyond the deadline.
        server.Trickle = TimeSpan.FromMilliseconds(20);
        var client = new WebDavClient(new Factory(server), NullLogger<WebDavClient>.Instance) { Timeout = TimeSpan.FromMilliseconds(500), FileTimeout = TimeSpan.FromMilliseconds(300) };

        await using var file = await client.GetAsync(FakeWebDav.Base, Chris, "/Notes/plan.md", 1024 * 1024, Ct, deadline: true);
        var started = DateTime.UtcNow;
        var refused = await Assert.ThrowsAsync<DriveException>(() => file.Content.CopyToAsync(Stream.Null, Ct));

        Assert.Equal(DriveException.Timeout, refused.Code);
        Assert.True(DateTime.UtcNow - started < TimeSpan.FromSeconds(5));
    }

    [Fact]
    public async Task A_persons_read_has_no_deadline_in_all()
    {
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", new string('x', 40));
        // Each byte within the read timeout, the whole file beyond the indexer's deadline.
        server.Trickle = TimeSpan.FromMilliseconds(20);
        var client = new WebDavClient(new Factory(server), NullLogger<WebDavClient>.Instance) { Timeout = TimeSpan.FromMilliseconds(500), FileTimeout = TimeSpan.FromMilliseconds(300) };

        await using var file = await client.GetAsync(FakeWebDav.Base, Chris, "/Notes/plan.md", 1024 * 1024, Ct);
        var read = new MemoryStream();
        await file.Content.CopyToAsync(read, Ct);

        Assert.Equal(40, read.Length);
    }

    [Fact]
    public async Task A_body_that_stalls_is_a_timeout()
    {
        var (client, server) = Drive(TimeSpan.FromMilliseconds(100));
        server.Stall = true;

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ListAsync(FakeWebDav.Base, Chris, "/", Ct));
        Assert.Equal(DriveException.Timeout, refused.Code);

        await using var file = await client.GetAsync(FakeWebDav.Base, Chris, "/Notes/plan.md", 1024, Ct);
        refused = await Assert.ThrowsAsync<DriveException>(() => file.Content.CopyToAsync(Stream.Null, Ct));
        Assert.Equal(DriveException.Timeout, refused.Code);
    }

    [Fact]
    public async Task A_listing_that_trickles_is_given_up_after_three_timeouts_in_all()
    {
        Assert.Equal(3, WebDavClient.ListingReads);
        var (client, server) = Drive(TimeSpan.FromMilliseconds(100));
        // Each byte within the timeout, the whole listing far beyond three of them.
        server.Trickle = TimeSpan.FromMilliseconds(40);

        var started = DateTime.UtcNow;
        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ListAsync(FakeWebDav.Base, Chris, "/", Ct));
        Assert.Equal(DriveException.Timeout, refused.Code);
        Assert.True(DateTime.UtcNow - started < TimeSpan.FromSeconds(5));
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
            "/remote.php/dav/files/chris/Notes/back%5Cslash.md",
            "/remote.php/dav/files/chris/Notes/..%5C..%5Cz.md",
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

    [Fact]
    public void A_file_too_large_or_gone_fails_alone_with_its_own_reason()
    {
        // The drive answers: what lists its files reads the others on (LiveReads), and says why this one has no text.
        var large = new DriveException(DriveException.TooLarge, "This file is too large.");
        Assert.Equal((false, "the file is too large to read here"), (large.WholeDrive, large.Why));
        var gone = new DriveException(DriveException.Gone, "This file or folder is no longer on the server.");
        Assert.Equal((false, "the file is no longer on the server"), (gone.WholeDrive, gone.Why));

        var down = new DriveException(DriveException.Unreachable, "The server can't be reached.");
        Assert.Equal((true, "the drive can't be reached"), (down.WholeDrive, down.Why));
        var refused = new DriveException(DriveException.Unauthorised, "The server refused the password.");
        Assert.Equal((true, "the server refused the password"), (refused.WholeDrive, refused.Why));
    }

    [Theory]
    [InlineData("/../other")]
    [InlineData("/Notes/../../other")]
    [InlineData("Notes")]
    [InlineData("/Notes/./plan.md")]
    [InlineData("/Notes/..\\..\\other")]
    [InlineData("/Notes/a\\b.md")]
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
    [InlineData(415)]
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
    public async Task ETags_of_a_listing_and_a_get_compare()
    {
        var (client, server) = Drive();
        server.Put("/Notes/weak.md", "w", "W/\"abc\"");
        server.Put("/Notes/strong.md", "s", "\"def\"");

        foreach (var listing in new Func<string, string>[] { e => e, e => "W/" + e.Replace("W/", ""), e => e.Replace("W/", "").Trim('"') })
        {
            server.ListingETag = listing;
            var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
            foreach (var (path, expected) in new[] { ("/Notes/weak.md", "\"abc\""), ("/Notes/strong.md", "\"def\"") })
            {
                Assert.Equal(expected, notes.Single(e => e.Path == path).ETag);
                await using var file = await client.GetAsync(FakeWebDav.Base, Chris, path, 1024, Ct);
                Assert.Equal(expected, file.ETag);
            }
        }
    }

    [Fact]
    public async Task Get_of_a_missing_file_is_gone()
    {
        var (client, _) = Drive();

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.GetAsync(FakeWebDav.Base, Chris, "/Notes/missing.md", 1024, Ct));
        Assert.Equal(DriveException.Gone, refused.Code);
    }

    [Fact]
    public async Task An_answer_of_too_many_entries_is_refused()
    {
        Assert.Equal(20_000, WebDavClient.MaxResponses);
        var (client, server) = Drive();
        server.PropfindBody = string.Concat(Enumerable.Repeat("<d:response/>", 200_000));

        var refused = await Assert.ThrowsAsync<DriveException>(() => client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct));
        Assert.Equal(DriveException.TooLarge, refused.Code);
    }

    [Fact]
    public async Task Elements_an_entry_doesnt_need_are_passed_over()
    {
        var (client, server) = Drive();
        var noise = string.Concat(Enumerable.Repeat("<x:a xmlns:x=\"urn:x\"><x:b/>text</x:a>", 10_000));
        server.PropfindBody =
            $"<d:response>{noise}<d:href>{FakeWebDav.Base.AbsolutePath}Notes/a.md</d:href>{noise}<d:propstat><d:prop>{noise}<d:resourcetype/>"
            + $"<d:getcontentlength>12</d:getcontentlength><d:getetag>\"one\"</d:getetag><d:getetag>\"two\"</d:getetag></d:prop>"
            + "<d:status>HTTP/1.1 200 OK</d:status></d:propstat><d:propstat><d:prop><d:getlastmodified>never</d:getlastmodified></d:prop>"
            + $"<d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>{noise}"
            + $"<d:response><d:href>{FakeWebDav.Base.AbsolutePath}Notes/Sub/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype>"
            + "<oc:size>77</oc:size></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>";

        var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);

        Assert.Equal(
            [new DavEntry("/Notes/Sub", true, null, null, null, 77), new DavEntry("/Notes/a.md", false, 12, null, "\"one\"", null) { StrongETag = "\"one\"" }],
            notes.OrderBy(e => e.Path, StringComparer.Ordinal));
    }

    [Fact]
    public async Task A_folder_with_an_etag_longer_than_a_files_is_kept_without_it()
    {
        var (client, server) = Drive();
        server.PropfindBody =
            $"<d:response><d:href>{FakeWebDav.Base.AbsolutePath}Notes/Sub/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype>"
            + $"<d:getetag>\"{new string('e', 10_000)}\"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>";

        var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);

        Assert.Equal([new DavEntry("/Notes/Sub", true, null, null, null, null)], notes);
    }

    [Fact]
    public async Task Entries_with_a_name_path_or_etag_longer_than_a_files_are_left_out()
    {
        var (client, server) = Drive();
        server.Put("/Notes/" + new string('n', 1025) + ".md", "long name");
        server.Put("/Notes/" + new string('ü', 512) + ".md", "long in UTF-8");
        server.Put("/Notes/" + new string('o', 1000) + ".md", "fits");
        server.Put("/Notes/huge-etag.md", "etag", "\"" + new string('e', 10_000) + "\"");
        server.Put("/Notes/fine.md", "fine", "\"" + new string('e', 254) + "\"");
        var deep = "/Notes/" + string.Join('/', Enumerable.Repeat(new string('d', 1000), 4));
        server.Put(deep + "/" + new string('f', 100) + ".md", "too deep");

        var notes = await client.ListAsync(FakeWebDav.Base, Chris, "/Notes", Ct);
        var tooDeep = await client.ListAsync(FakeWebDav.Base, Chris, deep, Ct);

        Assert.Equal(
            ["/Notes/Archive", "/Notes/" + new string('d', 1000), "/Notes/fine.md", "/Notes/" + new string('o', 1000) + ".md", "/Notes/plan.md"],
            notes.Select(e => e.Path).Order(StringComparer.Ordinal));
        Assert.Empty(tooDeep);
    }
}
