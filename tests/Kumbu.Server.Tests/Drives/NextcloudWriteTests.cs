// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Paths;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The client's writes, and <see cref="DriveWriter"/>'s, against a real Nextcloud (writing to drives design §11), where
/// <c>KUMBU_TEST_NEXTCLOUD</c> names one: <c>http://user:password@127.0.0.1:8088</c>. The client itself goes on speaking
/// https only and to no loopback address; the handler here sends its requests to that one.</summary>
[Collection("app")]
public sealed class NextcloudWriteTests(KumbuAppFactory app) : IAsyncDisposable
{
    private readonly List<WebApplicationFactory<Program>> _hosts = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed class Kept(Uri address, string path, string etag) : KeptVersion(address, path, etag, default, System.Diagnostics.Stopwatch.GetTimestamp());

    private sealed class ToHttp(Uri server) : DelegatingHandler(Unchecked())
    {
        /// <summary>The server's own handler but for the address check, which refuses loopback.</summary>
        private static SocketsHttpHandler Unchecked()
        {
            var handler = WebDavServices.Handler([], System.Net.Dns.GetHostAddressesAsync);
            handler.ConnectCallback = null;
            return handler;
        }

        /// <summary>Runs once, before the next write but the check's goes out.</summary>
        public Func<Task>? BeforeWrite { get; set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (request.Method.Method is "PUT" or "DELETE" && BeforeWrite is { } before)
            {
                BeforeWrite = null;
                await before();
            }

            request.RequestUri = new Uri(server, request.RequestUri!.PathAndQuery);
            return await base.SendAsync(request, ct);
        }
    }

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static (Uri Server, DriveCredentials User) Named()
    {
        var server = Environment.GetEnvironmentVariable("KUMBU_TEST_NEXTCLOUD");
        Assert.SkipWhen(string.IsNullOrEmpty(server), "Set KUMBU_TEST_NEXTCLOUD to a Nextcloud's address with a user's name and password.");
        var uri = new Uri(server!);
        var user = uri.UserInfo.Split(':', 2);
        return (new Uri($"http://{uri.Host}:{uri.Port}"), new DriveCredentials(user[0], user[1]));
    }

    private static Uri Home(DriveCredentials user) => new($"https://nextcloud.example.org/remote.php/dav/files/{user.Username}/");

    private static (WebDavClient Client, Uri Address, DriveCredentials Chris) Nextcloud()
    {
        var (server, user) = Named();
        return (new WebDavClient(new Factory(new ToHttp(server)), NullLogger<WebDavClient>.Instance), Home(user), user);
    }

    /// <summary>A drive Cloud on that Nextcloud, which picked a folder of its own holding plan.md and beach.jpg, and someone else who
    /// changes that folder.</summary>
    private sealed record World(WebApplicationFactory<Program> Host, DriveJob Job, ToHttp Way, HttpClient Outside, Uri Files)
    {
        public T Get<T>() where T : notnull => Host.Services.GetRequiredService<T>();

        public DriveWriter Writer => Get<DriveWriter>();

        public static VaultPath P(string folder, string name) => VaultPath.TryParse($"/Cloud{folder}/{name}", out var p) ? p : throw new ArgumentException(name);

        public required string Folder { get; init; }

        public async Task<int> SendAsync(string method, string name, string? body = null, Action<HttpRequestMessage>? with = null)
        {
            using var request = new HttpRequestMessage(new HttpMethod(method), new Uri(Files, name));
            if (body is not null) request.Content = new StringContent(body);
            with?.Invoke(request);
            using var response = await Outside.SendAsync(request, Ct);
            return (int)response.StatusCode;
        }

        public Task<string> TextAsync(string name) => Outside.GetStringAsync(new Uri(Files, name), Ct);

        public async Task<DriveTextVersion> VersionAsync(string name) => (await Get<DriveReader>().ReadForChangeAsync(Job.Drive, P(Folder, name), Ct)).Version;

        public Task<DriveWritten> ReplaceAsync(string text, DriveTextVersion based) => Writer.ReplaceAsync(Job, P(Folder, "plan.md"), based, text, Ct);

        public Task<DriveWritten> DeleteAsync(string name, string etag) => Writer.DeleteAsync(Job, P(Folder, name), etag, Ct);

        public async Task<string> ETagAsync(string name)
        {
            var settings = await Get<DriveStore>().SettingsAsync(Job.Drive, Ct);
            var listed = Job.Drive.Drive!.Listing.Files[P(Folder, name)];
            return (await Get<WebDavClient>().StateAsync(settings.Address, new DriveCredentials(settings.Username, settings.Password), listed.Path, Ct))!.StrongETag!;
        }

        public async Task<DriveWritten> RestoreAsync(string id, string? etag)
        {
            var (info, content) = (await Get<KeptVersions>().OpenAsync(Job.Owner, id, HiddenDrives.None, Ct, "restore"))!.Value;
            await using var _ = content;
            return await Writer.RestoreAsync(Job, info, content, etag, token => Get<KeptVersions>().HoldAsync(id, "restore", token), Ct);
        }
    }

    private async Task<World> WorldAsync()
    {
        var (server, user) = Named();
        var outside = new HttpClient();
        outside.DefaultRequestHeaders.Authorization = new("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{user.Username}:{user.Password}")));
        var folder = $"/Drive {Guid.NewGuid():N}";
        var files = new Uri(server, $"/remote.php/dav/files/{user.Username}{Uri.EscapeDataString(folder).Replace("%2F", "/")}/");
        using (var made = await outside.SendAsync(new HttpRequestMessage(new HttpMethod("MKCOL"), files), Ct)) Assert.Equal(201, (int)made.StatusCode);
        using (var plan = await outside.PutAsync(new Uri(files, "plan.md"), new StringContent("# Plan\n"), Ct)) Assert.Equal(201, (int)plan.StatusCode);
        using (var beach = await outside.PutAsync(new Uri(files, "beach.jpg"), new StringContent("a picture"), Ct)) Assert.Equal(201, (int)beach.StatusCode);

        var way = new ToHttp(server);
        var (host, person, drive) = await DriveWorld.ConnectAsync(app, _hosts, new LogLines(), way, new DriveSettings(Home(user), user.Username, user.Password, [folder], null, DriveStatus.Ok));
        Assert.Equal((DriveStatus.Ok, 2), ((await host.Services.GetRequiredService<DriveStore>().SettingsAsync(drive, Ct)).Status, drive.Drive!.Listing.Files.Count));
        var w = new World(host, new DriveJob(drive, new DriveOwner(person.User.Id, person.UserKey)), way, outside, files) { Folder = folder };
        Assert.True((await w.Writer.AllowAsync(drive, w.Job.Owner, true, Ct)).Allowed);
        return w;
    }

    private static async Task RefusedAsync(string code, Func<Task> write) => Assert.Equal(code, (await Assert.ThrowsAsync<DriveException>(write)).Code);

    // §11, 1 to 3
    [Fact]
    public async Task What_is_no_longer_the_file_it_was_meant_for_is_left_alone()
    {
        var w = await WorldAsync();
        var (based, beach) = (await w.VersionAsync("plan.md"), await w.ETagAsync("beach.jpg"));

        await w.SendAsync("PUT", "plan.md", "# Someone else's\n");
        await RefusedAsync(DriveException.Changed, () => w.ReplaceAsync("mine", based));
        Assert.Equal("# Someone else's\n", await w.TextAsync("plan.md"));

        Assert.Equal(201, await w.SendAsync("MOVE", "beach.jpg", with: r => r.Headers.Add("Destination", new Uri(w.Files, "moved.jpg").AbsoluteUri)));
        await RefusedAsync(DriveException.Gone, () => w.DeleteAsync("beach.jpg", beach));
        Assert.Equal("a picture", await w.TextAsync("moved.jpg"));

        based = await w.VersionAsync("plan.md");
        Assert.Equal(204, await w.SendAsync("DELETE", "plan.md"));
        await RefusedAsync(DriveException.Gone, () => w.ReplaceAsync("mine", based));
        Assert.Equal(404, await w.SendAsync("HEAD", "plan.md"));
    }

    // §11, 4 and 16
    [Fact]
    public async Task Two_writers_at_once_lose_nothing()
    {
        var w = await WorldAsync();
        var based = await w.VersionAsync("plan.md");
        var both = await Task.WhenAll(new[] { "one", "two" }.Select(async t =>
        {
            try
            {
                await w.ReplaceAsync(t, based);
                return "done";
            }
            catch (DriveException e)
            {
                return e.Code;
            }
        }));
        Assert.Equal([DriveException.Changed, "done"], both.Order());

        // One of them outside, just before ours goes out.
        based = await w.VersionAsync("plan.md");
        w.Way.BeforeWrite = () => w.SendAsync("PUT", "plan.md", "# Someone else's\n");
        await RefusedAsync(DriveException.Changed, () => w.ReplaceAsync("mine", based));
        Assert.Equal("# Someone else's\n", await w.TextAsync("plan.md"));
        var beach = await w.ETagAsync("beach.jpg");
        w.Way.BeforeWrite = () => w.SendAsync("PUT", "beach.jpg", "another picture");
        await RefusedAsync(DriveException.Changed, () => w.DeleteAsync("beach.jpg", beach));
        Assert.Equal("another picture", await w.TextAsync("beach.jpg"));
    }

    // §11, 17 and 20
    [Fact]
    public async Task A_new_file_and_a_restored_one_land_on_none_that_is_there()
    {
        var w = await WorldAsync();
        Assert.Equal(201, await w.SendAsync("PUT", "unlisted.bin", "theirs"));
        await RefusedAsync(DriveException.Exists, () => w.Writer.CreateAsync(w.Job, World.P(w.Folder, "unlisted.bin"), new MemoryStream(new byte[3]), 3, Ct));
        Assert.Equal("theirs", await w.TextAsync("unlisted.bin"));

        var plan = (await w.ReplaceAsync("mine", await w.VersionAsync("plan.md"))).Version!;
        await RefusedAsync(DriveException.Exists, () => w.RestoreAsync(plan, null));
        var second = (await w.RestoreAsync(plan, await w.ETagAsync("plan.md"))).Version!;
        Assert.Equal("# Plan\n", await w.TextAsync("plan.md"));
        Assert.Equal("mine".Length, (await w.Get<KeptVersions>().ListAsync(w.Job.Owner, null, HiddenDrives.None, Ct)).Single(v => v.Id == second).Size);

        var beach = (await w.DeleteAsync("beach.jpg", await w.ETagAsync("beach.jpg"))).Version!;
        Assert.Equal(404, await w.SendAsync("HEAD", "beach.jpg"));
        await w.RestoreAsync(beach, null);
        Assert.Equal("a picture", await w.TextAsync("beach.jpg"));
    }

    // §11, 11
    [Fact]
    public async Task A_locked_file_is_left_alone()
    {
        var w = await WorldAsync();
        const string Lock = """<?xml version="1.0"?><d:lockinfo xmlns:d="DAV:"><d:lockscope><d:exclusive/></d:lockscope><d:locktype><d:write/></d:locktype><d:owner>else</d:owner></d:lockinfo>""";
        Assert.Equal(200, await w.SendAsync("LOCK", "plan.md", Lock, r => { r.Headers.Add("Depth", "0"); r.Headers.Add("Timeout", "Second-600"); }));
        // Taken after the lock, which gives the file another ETag: a version from before is refused as changed, nothing sent.
        var (based, etag) = (await w.VersionAsync("plan.md"), await w.ETagAsync("plan.md"));

        await RefusedAsync(DriveException.Locked, () => w.ReplaceAsync("mine", based));
        await RefusedAsync(DriveException.Locked, () => w.DeleteAsync("plan.md", etag));
        Assert.Equal("# Plan\n", await w.TextAsync("plan.md"));
    }

    [Fact]
    public async Task The_check_passes_and_leaves_nothing()
    {
        var (client, address, chris) = Nextcloud();
        string? name = null;

        var check = await client.CheckConditionsAsync(address, chris, "/", n => { name = n; return Task.CompletedTask; }, Ct);

        Assert.Equal(new ConditionCheck(null, LeftBehind: false), check);
        Assert.Null(await client.StateAsync(address, chris, name!, Ct));
    }

    [Fact]
    public async Task A_file_is_made_kept_replaced_and_deleted_and_an_old_etag_does_nothing()
    {
        var (client, address, chris) = Nextcloud();
        var path = $"/grün & 100% {Guid.NewGuid():N}.md";
        byte[] text = Encoding.UTF8.GetBytes("# Grün\r\n");

        Assert.Equal(201, (await client.CreateFileAsync(address, chris, path, new MemoryStream(text), text.Length, Ct)).Status);
        Assert.Equal(412, (await client.CreateFileAsync(address, chris, path, new MemoryStream(text), text.Length, Ct)).Status);
        var state = await client.StateAsync(address, chris, path, Ct);
        await using (var file = await client.GetForKeepingAsync(address, chris, state!, 1024, Ct))
        {
            var stored = new MemoryStream();
            await file.Content.CopyToAsync(stored, Ct);
            Assert.Equal(text, stored.ToArray());
        }

        var old = state!.StrongETag!;
        Assert.Equal(204, (await client.ReplaceFileAsync(chris, new Kept(address, path, old), "new"u8.ToArray(), Ct)).Status);
        Assert.Equal(412, (await client.ReplaceFileAsync(chris, new Kept(address, path, old), "newer"u8.ToArray(), Ct)).Status);
        Assert.Equal(412, (await client.DeleteFileAsync(chris, new Kept(address, path, old), Ct)).Status);
        var now = await client.StateAsync(address, chris, path, Ct);
        Assert.Equal(3, now!.Size);
        Assert.Equal(204, (await client.DeleteFileAsync(chris, new Kept(address, path, now.StrongETag!), Ct)).Status);
        Assert.Null(await client.StateAsync(address, chris, path, Ct));
    }

    /// <summary>A body that breaks off leaves no file: the runtime declared its length, so the server knows.</summary>
    [Fact]
    public async Task A_body_that_ends_early_makes_no_file()
    {
        var (client, address, chris) = Nextcloud();
        var path = $"/short-{Guid.NewGuid():N}.md";

        Assert.Null((await client.CreateFileAsync(address, chris, path, new MemoryStream(new byte[100_000]), 200_000, Ct)).Status);

        Assert.Null(await client.StateAsync(address, chris, path, Ct));
    }
}
