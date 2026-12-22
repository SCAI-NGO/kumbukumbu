// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Sockets;
using System.Text;
using Kumbu.Server.Drives;
using Microsoft.Extensions.Logging.Abstractions;

namespace Kumbu.Server.Tests.Drives;

/// <summary>What the writes put on the wire (writing to drives design §3, §4), which a handler in the process can't tell: how
/// much of a body arrives when its source goes wrong, and that a dropped connection gets no second request.</summary>
public sealed class WebDavSocketTests
{
    private static readonly DriveCredentials Chris = new("chris", "app-password");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed class Kept(string path, string etag) : KeptVersion(new Uri("https://dav.example.org/"), path, etag, default, System.Diagnostics.Stopwatch.GetTimestamp());

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class ToHttp(int port, HttpMessageHandler inner) : DelegatingHandler(inner)
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            request.RequestUri = new Uri($"http://127.0.0.1:{port}{request.RequestUri!.PathAndQuery}");
            return base.SendAsync(request, ct);
        }
    }

    /// <summary>Answers the first request on each connection 201 if <paramref name="keepsFirst"/>, and drops the connection
    /// once any other request has arrived whole.</summary>
    private sealed class Server : IAsyncDisposable
    {
        private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
        private readonly bool _keepsFirst;
        private readonly Task _serving;

        /// <summary>Each request's method, and how much of its body came.</summary>
        public List<(string Method, long Declared, long Body)> Requests { get; } = [];

        private readonly TaskCompletionSource _received = new(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>The first request has ended, whole or not: the client may give up before its connection is even accepted.</summary>
        public Task Received => _received.Task;

        public Server(bool keepsFirst)
        {
            _keepsFirst = keepsFirst;
            _listener.Start();
            _serving = ServeAsync();
        }

        public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

        private async Task ServeAsync()
        {
            while (true)
            {
                try
                {
                    using var connection = await _listener.AcceptTcpClientAsync();
                    await RequestsAsync(connection.GetStream());
                }
                catch (IOException)
                {
                }
                catch (Exception e) when (e is SocketException or InvalidOperationException)
                {
                    return;
                }
            }
        }

        private async Task RequestsAsync(NetworkStream stream)
        {
            var buffer = new byte[65536];
            for (var first = _keepsFirst; ; first = false)
            {
                var head = new List<byte>();
                while (!Encoding.ASCII.GetString([.. head.TakeLast(4)]).Equals("\r\n\r\n", StringComparison.Ordinal))
                {
                    if (await stream.ReadAsync(buffer.AsMemory(0, 1)) == 0) return;
                    head.Add(buffer[0]);
                }

                var lines = Encoding.ASCII.GetString([.. head]).Split("\r\n");
                var declared = long.Parse(lines.Single(l => l.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase)).Split(':')[1]);
                long body = 0;
                try
                {
                    for (int read; body < declared && (read = await stream.ReadAsync(buffer)) > 0;) body += read;
                }
                finally
                {
                    lock (Requests) Requests.Add((lines[0].Split(' ')[0], declared, body));
                    _received.TrySetResult();
                }

                if (!first) return;
                await stream.WriteAsync("HTTP/1.1 201 Created\r\nContent-Length: 0\r\n\r\n"u8.ToArray());
            }
        }

        public async ValueTask DisposeAsync()
        {
            _listener.Dispose();
            await _serving;
        }
    }

    private static (WebDavClient Client, SocketsHttpHandler Handler) Client(Server server)
    {
        var handler = WebDavServices.Handler([], Dns.GetHostAddressesAsync);
        handler.ConnectCallback = null;
        return (new WebDavClient(new Factory(new ToHttp(server.Port, handler)), NullLogger<WebDavClient>.Instance), handler);
    }

    /// <summary>Ends, runs on or fails after so many bytes.</summary>
    private sealed class Source(int length, Exception? fails) : MemoryStream(new byte[length])
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) =>
            await base.ReadAsync(buffer, ct) is var read && read == 0 && fails is not null ? throw fails : read;
    }

    [Theory]
    [InlineData(300_000, false), InlineData(200_001, false), InlineData(199_999, false), InlineData(200_000, true)]
    public async Task A_source_that_goes_wrong_never_arrives_whole(int length, bool fails)
    {
        await using (var server = new Server(keepsFirst: false))
        {
            var (client, handler) = Client(server);
            using (handler)
            {
                var source = new Source(length, fails ? new System.Security.Cryptography.CryptographicException() : null);

                Assert.Null((await client.CreateFileAsync(new Uri("https://dav.example.org/"), Chris, "/a.bin", source, 200_000, Ct)).Status);
            }

            await server.Received.WaitAsync(TimeSpan.FromSeconds(30), Ct);
            await server.DisposeAsync();
            var request = Assert.Single(server.Requests);
            Assert.Equal(200_000, request.Declared);
            Assert.InRange(request.Body, 0, 199_999);
        }
    }

    /// <summary>The runtime would send a request again whose reused connection was dropped before an answer.</summary>
    [Theory]
    [InlineData("PUT"), InlineData("PUT empty"), InlineData("DELETE")]
    public async Task A_write_on_a_dropped_connection_is_not_sent_again(string write)
    {
        await using var server = new Server(keepsFirst: true);
        var (client, handler) = Client(server);
        using var _ = handler;
        var address = new Uri("https://dav.example.org/");
        Assert.Equal(201, (await client.CreateFileAsync(address, Chris, "/first.md", new MemoryStream([1]), 1, Ct)).Status);

        var kept = new Kept("/a.md", "\"a\"");
        var answer = write == "DELETE" ? await client.DeleteFileAsync(Chris, kept, Ct)
            : await client.ReplaceFileAsync(Chris, kept, new byte[write == "PUT" ? 5 : 0], Ct);

        Assert.Null(answer.Status);
        Assert.Equal(2, server.Requests.Count);
    }
}
