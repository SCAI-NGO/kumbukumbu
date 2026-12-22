// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Server.Drives;
using Microsoft.Extensions.Logging.Abstractions;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The client's writes against a real Nextcloud (writing to drives design §11), where
/// <c>KUMBU_TEST_NEXTCLOUD</c> names one: <c>http://user:password@127.0.0.1:8088</c>. The client itself goes on speaking
/// https only and to no loopback address; the handler here sends its requests to that one.</summary>
public sealed class NextcloudWriteTests
{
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

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            request.RequestUri = new Uri(server, request.RequestUri!.PathAndQuery);
            return base.SendAsync(request, ct);
        }
    }

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static (WebDavClient Client, Uri Address, DriveCredentials Chris) Nextcloud()
    {
        var server = Environment.GetEnvironmentVariable("KUMBU_TEST_NEXTCLOUD");
        Assert.SkipWhen(string.IsNullOrEmpty(server), "Set KUMBU_TEST_NEXTCLOUD to a Nextcloud's address with a user's name and password.");
        var uri = new Uri(server!);
        var user = uri.UserInfo.Split(':', 2);
        return (new WebDavClient(new Factory(new ToHttp(new Uri(uri.GetLeftPart(UriPartial.Authority).Replace(uri.UserInfo + "@", "")))), NullLogger<WebDavClient>.Instance),
            new Uri($"https://nextcloud.example.org/remote.php/dav/files/{user[0]}/"), new DriveCredentials(user[0], user[1]));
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
