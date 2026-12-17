// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Security;
using System.Text;

namespace Kumbu.Server.Tests.Drives;

/// <summary>A WebDAV server in the test process: a tree of files under <see cref="Base"/>, served to PROPFIND (Depth 0 and 1),
/// REPORT <c>sync-collection</c> and GET with Basic auth, ETags, folder sizes and sync tokens, and switches for the ways a
/// server goes wrong.</summary>
internal sealed class FakeWebDav : HttpMessageHandler
{
    public static readonly Uri Base = new("https://dav.example.org/remote.php/dav/files/chris/");
    public const string Username = "chris", Password = "app-password";
    public const string Modified = "Tue, 01 Dec 2026 10:00:00 GMT";

    private readonly Dictionary<string, (byte[] Content, string ETag, int Version)> _files = new(StringComparer.Ordinal);
    private readonly Dictionary<string, int> _removed = new(StringComparer.Ordinal);
    private int _version;

    /// <summary>Which property carries a folder's size: <c>quota</c> (RFC 4331), <c>oc</c> (Nextcloud's) or none.</summary>
    public string? FolderSizes { get; set; } = "quota";

    public TimeSpan Delay { get; set; }

    /// <summary>The address itself is gone (renamed on the server, a proxy sending it nowhere): every request answers 404.</summary>
    public bool AddressGone { get; set; }
    public string? RedirectTo { get; set; }
    public bool PlainWebPage { get; set; }

    /// <summary>Set: REPORT answers this status, with a <c>DAV:valid-sync-token</c> error for 403.</summary>
    public int? SyncRefusal { get; set; }

    /// <summary>REPORT answers more entries than a client reads.</summary>
    public bool SyncTooLarge { get; set; }

    /// <summary>Extra file entries in every Depth 1 answer, their hrefs as written.</summary>
    public List<string> ExtraHrefs { get; } = [];

    /// <summary>Bytes of padding in every multistatus answer.</summary>
    public int Padding { get; set; }

    /// <summary>Answers without a Content-Length, so only reading tells their size.</summary>
    public bool Unsized { get; set; }

    /// <summary>Set: every answer with a body says it is encoded so.</summary>
    public string? ContentEncoding { get; set; }

    /// <summary>Set: a body comes a byte at a time, each after this long.</summary>
    public TimeSpan? Trickle { get; set; }

    /// <summary>A body never comes after the headers.</summary>
    public bool Stall { get; set; }

    /// <summary>Set: how a listing writes a file's ETag, from the one GET sends.</summary>
    public Func<string, string>? ListingETag { get; set; }

    /// <summary>Set: every PROPFIND answers 207 with this body.</summary>
    public string? PropfindBody { get; set; }

    /// <summary>Set: which username and password the server takes, in place of <see cref="Username"/> and <see cref="Password"/>.</summary>
    public Func<string, string, bool>? Accepts { get; set; }

    public List<(string Method, string Path, string? Authorization, string? Depth, string? AcceptEncoding)> Requests { get; } = [];

    public string Token => $"t{_version}";

    public void Put(string path, string content, string? etag = null) => Put(path, Encoding.UTF8.GetBytes(content), etag);

    public void Put(string path, byte[] content, string? etag = null)
    {
        _version++;
        _files[path] = (content, etag ?? $"\"e{_version}\"", _version);
        _removed.Remove(path);
    }

    public void Remove(string path)
    {
        _version++;
        _files.Remove(path);
        _removed[path] = _version;
    }

    public string ETagOf(string path) => _files[path].ETag;

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var path = PathOf(request.RequestUri!);
        request.Headers.TryGetValues("Depth", out var depth);
        lock (Requests) Requests.Add((request.Method.Method, path ?? request.RequestUri!.AbsolutePath, request.Headers.Authorization?.ToString(),
            depth?.Single(), request.Headers.AcceptEncoding.ToString()));
        if (Delay > TimeSpan.Zero) await Task.Delay(Delay, ct);

        if (RedirectTo is not null) return new HttpResponseMessage(HttpStatusCode.MovedPermanently) { Headers = { Location = new Uri(RedirectTo, RedirectTo.StartsWith('/') ? UriKind.Relative : UriKind.Absolute) } };
        if (PlainWebPage) return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("<html><body>Welcome</body></html>", Encoding.UTF8, "text/html") };
        if (!Authorised(request.Headers.Authorization))
            return new HttpResponseMessage(HttpStatusCode.Unauthorized) { Headers = { WwwAuthenticate = { new AuthenticationHeaderValue("Basic", "realm=\"dav\"") } } };
        if (path is null || AddressGone) return new HttpResponseMessage(HttpStatusCode.NotFound);

        return request.Method.Method switch
        {
            "PROPFIND" => Propfind(path, depth?.Single() ?? "1"),
            "REPORT" => Report(path, await request.Content!.ReadAsStringAsync(ct)),
            "GET" when _files.TryGetValue(path, out var file) => Bytes(HttpStatusCode.OK, file.Content, "text/markdown", file.ETag),
            "GET" => new HttpResponseMessage(HttpStatusCode.NotFound),
            _ => new HttpResponseMessage(HttpStatusCode.MethodNotAllowed),
        };
    }

    private bool Authorised(AuthenticationHeaderValue? header)
    {
        if (header is not { Scheme: "Basic", Parameter: { } value }) return false;
        var given = Encoding.UTF8.GetString(Convert.FromBase64String(value));
        var colon = given.IndexOf(':');
        return Accepts?.Invoke(given[..Math.Max(0, colon)], given[(colon + 1)..]) ?? given == $"{Username}:{Password}";
    }

    /// <summary>The decoded path under <see cref="Base"/>, starting with <c>/</c>, without a trailing slash; null outside it.</summary>
    private static string? PathOf(Uri uri)
    {
        if (!uri.AbsolutePath.StartsWith(Base.AbsolutePath, StringComparison.Ordinal)) return null;
        var segments = uri.AbsolutePath[Base.AbsolutePath.Length..].Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.UnescapeDataString);
        return "/" + string.Join('/', segments);
    }

    private static string Href(string path, bool folder) =>
        Base.AbsolutePath + string.Join('/', path.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.EscapeDataString)) + (folder && path != "/" ? "/" : "");

    private bool IsFolder(string path) => path == "/" || _files.Keys.Any(f => f.StartsWith(path + "/", StringComparison.Ordinal));

    private static bool Under(string path, string folder) => folder == "/" ? path != "/" : path.StartsWith(folder + "/", StringComparison.Ordinal);

    private static string? ParentOf(string path) => path == "/" ? null : path[..Math.Max(1, path.LastIndexOf('/'))];

    private IEnumerable<string> Folders() =>
        _files.Keys.SelectMany(f => Ancestors(f)).Distinct();

    private static IEnumerable<string> Ancestors(string path)
    {
        for (var p = ParentOf(path); p is not null; p = ParentOf(p)) yield return p;
    }

    private HttpResponseMessage Propfind(string path, string depth)
    {
        if (PropfindBody is not null) return Multistatus(PropfindBody);
        var folder = IsFolder(path);
        if (!folder && !_files.ContainsKey(path)) return new HttpResponseMessage(HttpStatusCode.NotFound);

        var body = new StringBuilder(Entry(path));
        if (folder && depth == "1")
        {
            foreach (var child in _files.Keys.Concat(Folders()).Distinct().Where(p => p != path && ParentOf(p) == path).Order(StringComparer.Ordinal))
                body.Append(Entry(child));
            foreach (var href in ExtraHrefs) body.Append(FileEntry(href, "extra", "\"x\""));
        }
        return Multistatus(body.ToString());
    }

    private HttpResponseMessage Report(string path, string body)
    {
        if (SyncRefusal is { } refusal)
            return refusal == 403
                ? Xml(HttpStatusCode.Forbidden, "<d:error xmlns:d=\"DAV:\"><d:valid-sync-token/></d:error>")
                : new HttpResponseMessage((HttpStatusCode)refusal);
        if (!IsFolder(path)) return new HttpResponseMessage(HttpStatusCode.NotFound);
        if (SyncTooLarge) return Multistatus(string.Concat(Enumerable.Repeat("<d:response/>", Kumbu.Server.Drives.WebDavClient.MaxResponses + 1)));

        var start = body.IndexOf("<d:sync-token>", StringComparison.Ordinal);
        var token = start < 0 ? "" : body[(start + "<d:sync-token>".Length)..body.IndexOf("</d:sync-token>", StringComparison.Ordinal)];
        var since = 0;
        if (token.Length > 0 && !(token.StartsWith('t') && int.TryParse(token[1..], out since)))
            return Xml(HttpStatusCode.Forbidden, "<d:error xmlns:d=\"DAV:\"><d:valid-sync-token/></d:error>");

        var answer = new StringBuilder();
        foreach (var (file, (_, _, version)) in _files.Where(f => Under(f.Key, path) && f.Value.Version > since).OrderBy(f => f.Key, StringComparer.Ordinal))
            answer.Append(Entry(file));
        if (since > 0)
            foreach (var (gone, _) in _removed.Where(r => Under(r.Key, path) && r.Value > since))
                answer.Append($"<d:response><d:href>{Href(gone, false)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>");
        answer.Append($"<d:sync-token>{Token}</d:sync-token>");
        return Multistatus(answer.ToString());
    }

    private string Entry(string path)
    {
        if (_files.TryGetValue(path, out var file)) return FileEntry(Href(path, false), file.Content.Length.ToString(), ListingETag?.Invoke(file.ETag) ?? file.ETag);

        var size = _files.Where(f => Under(f.Key, path)).Sum(f => (long)f.Value.Content.Length);
        var sizeProp = FolderSizes switch
        {
            "quota" => $"<d:quota-used-bytes>{size}</d:quota-used-bytes>",
            "oc" => $"<oc:size>{size}</oc:size>",
            _ => "",
        };
        return $"<d:response><d:href>{Href(path, true)}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype>"
            + $"<d:getlastmodified>{Modified}</d:getlastmodified><d:getetag>\"f{_version}\"</d:getetag>{sizeProp}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>"
            + "<d:propstat><d:prop><d:getcontentlength/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>";
    }

    private static string FileEntry(string href, string length, string etag) =>
        $"<d:response><d:href>{SecurityElement.Escape(href)}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>{length}</d:getcontentlength>"
        + $"<d:getlastmodified>{Modified}</d:getlastmodified><d:getetag>{SecurityElement.Escape(etag)}</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>";

    private HttpResponseMessage Multistatus(string responses) => Xml((HttpStatusCode)207,
        "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\" xmlns:oc=\"http://owncloud.org/ns\">" + responses
        + (Padding > 0 ? "<!--" + new string('x', Padding) + "-->" : "") + "</d:multistatus>");

    private HttpResponseMessage Xml(HttpStatusCode status, string xml) => Bytes(status, Encoding.UTF8.GetBytes(xml), "application/xml", null);

    private HttpResponseMessage Bytes(HttpStatusCode status, byte[] bytes, string type, string? etag)
    {
        HttpContent content = Trickle is not null || Stall ? new SlowContent(bytes, Trickle ?? Timeout.InfiniteTimeSpan)
            : Unsized ? new UnsizedContent(bytes) : new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue(type);
        if (ContentEncoding is not null) content.Headers.ContentEncoding.Add(ContentEncoding);
        var response = new HttpResponseMessage(status) { Content = content };
        if (etag is not null) response.Headers.ETag = EntityTagHeaderValue.Parse(etag);
        return response;
    }

    private sealed class SlowContent(byte[] bytes, TimeSpan perByte) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) => throw new NotSupportedException();

        protected override Task<Stream> CreateContentReadStreamAsync() => Task.FromResult<Stream>(new SlowStream(bytes, perByte));

        protected override bool TryComputeLength(out long length)
        {
            length = bytes.Length;
            return true;
        }
    }

    private sealed class SlowStream(byte[] bytes, TimeSpan perByte) : Stream
    {
        private int _position;

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            if (_position == bytes.Length || buffer.Length == 0) return 0;
            await Task.Delay(perByte, cancellationToken);
            buffer.Span[0] = bytes[_position++];
            return 1;
        }

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => bytes.Length;
        public override long Position { get => _position; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    private sealed class UnsizedContent(byte[] bytes) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) => stream.WriteAsync(bytes).AsTask();

        protected override Task<Stream> CreateContentReadStreamAsync() => Task.FromResult<Stream>(new MemoryStream(bytes, writable: false));

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }
}
