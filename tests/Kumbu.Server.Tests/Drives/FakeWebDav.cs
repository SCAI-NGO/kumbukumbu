// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Security;
using System.Text;

namespace Kumbu.Server.Tests.Drives;

/// <summary>A WebDAV server in the test process: a tree of files under <see cref="Base"/>, served to PROPFIND (Depth 0 and 1),
/// REPORT <c>sync-collection</c> and GET with Basic auth, ETags, folder sizes and sync tokens, taking PUT and DELETE with their
/// conditions, and switches for the ways a server goes wrong.</summary>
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

    /// <summary>The conditions this server ignores: a method with its header, such as <c>PUT If-Match</c>.</summary>
    public HashSet<string> Ignores { get; } = [];

    /// <summary>The conditions, written as in <see cref="Ignores"/>, that are answered 412 while the write is made all the same.</summary>
    public HashSet<string> WritesDespite412 { get; } = [];

    /// <summary>Set: what a file's ETag is made of, in place of a new one for every write.</summary>
    public Func<byte[], string>? MakesETag { get; set; }

    /// <summary>Set: how GET sends a file's ETag, from the one stored; null: without one.</summary>
    public Func<string, string?>? SentETag { get; set; }

    /// <summary>Set: the Last-Modified GET sends for a file, given the Date it sends; null: neither. Unset, a file is old, but for the
    /// one a check of the conditions just made.</summary>
    public Func<DateTimeOffset, DateTimeOffset?>? LastModified { get; set; }

    /// <summary>Listings tell no file's size.</summary>
    public bool Sizeless { get; set; }

    /// <summary>Set: GET answers a file with this status.</summary>
    public HttpStatusCode GetStatus { get; set; } = HttpStatusCode.OK;

    /// <summary>GET sends only so many bytes of a file and ends, without a Content-Length.</summary>
    public int? CutAfter { get; set; }

    /// <summary>Set: PUT and DELETE answer this status and change nothing.</summary>
    public int? WriteRefusal { get; set; }

    /// <summary>What the Server header names.</summary>
    public string Software { get; set; } = "Fake/1.0";

    /// <summary>Runs when a file was read by GET, before it is answered.</summary>
    public Action? AfterGet { get; set; }

    /// <summary>Paths whose PROPFIND is answered 403.</summary>
    public HashSet<string> Forbids { get; } = [];

    /// <summary>PROPFIND breaks off after this many PUT and DELETE: looking fails too.</summary>
    public int? BlindAfterWrites { get; set; }

    /// <summary>Set: which PUT and DELETE, counted from 1, answers this status and changes nothing.</summary>
    public (int Number, int Status)? RefusesOnly { get; set; }

    /// <summary>Set: PUT and DELETE are made, then answered with this status.</summary>
    public int? WriteAnswer { get; set; }

    /// <summary>Set: where PUT and DELETE alone are sent on to.</summary>
    public string? RedirectWritesTo { get; set; }

    /// <summary>The answer to a PUT or DELETE never comes: made before (<c>true</c>) or not made (<c>false</c>).</summary>
    public bool? LosesAnswer { get; set; }

    /// <summary>Runs before each request is looked at, whatever it asks.</summary>
    public Action? BeforeRequest { get; set; }

    /// <summary>What each PUT and DELETE that was made took the place of.</summary>
    public List<(string Path, string Content)> Replaced { get; } = [];

    /// <summary>Runs when a PUT or DELETE has arrived, before it is judged: someone else was faster.</summary>
    public Action? BeforeWrite { get; set; }

    /// <summary>Runs when a PUT or DELETE was made, before it is answered.</summary>
    public Action? AfterWrite { get; set; }

    /// <summary>What each PUT and DELETE carried: its conditions, its Content-Length and its body.</summary>
    public List<(string Method, string Path, string? IfMatch, string? IfNoneMatch, long? Length, byte[]? Body)> Writes { get; } = [];

    /// <summary>The files as they are, for a test that asserts nothing else changed.</summary>
    public IReadOnlyDictionary<string, string> Files
    {
        get { lock (_files) return _files.ToDictionary(f => f.Key, f => Encoding.UTF8.GetString(f.Value.Content), StringComparer.Ordinal); }
    }

    public List<(string Method, string Path, string? Authorization, string? Depth, string? AcceptEncoding)> Requests { get; } = [];

    public string Token => $"t{_version}";

    public void Put(string path, string content, string? etag = null) => Put(path, Encoding.UTF8.GetBytes(content), etag);

    public void Put(string path, byte[] content, string? etag = null)
    {
        _version++;
        _files[path] = (content, etag ?? MakesETag?.Invoke(content) ?? $"\"e{_version}\"", _version);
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
        BeforeRequest?.Invoke();

        if (RedirectTo is not null) return new HttpResponseMessage(HttpStatusCode.MovedPermanently) { Headers = { Location = new Uri(RedirectTo, RedirectTo.StartsWith('/') ? UriKind.Relative : UriKind.Absolute) } };
        if (PlainWebPage) return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("<html><body>Welcome</body></html>", Encoding.UTF8, "text/html") };
        if (!Authorised(request.Headers.Authorization))
            return new HttpResponseMessage(HttpStatusCode.Unauthorized) { Headers = { WwwAuthenticate = { new AuthenticationHeaderValue("Basic", "realm=\"dav\"") } } };
        if (BlindAfterWrites is { } writes && Writes.Count >= writes && request.Method.Method == "PROPFIND") throw new HttpRequestException("Connection refused");
        if (path is not null && request.Method.Method == "PROPFIND" && Forbids.Contains(path)) return new HttpResponseMessage(HttpStatusCode.Forbidden);
        if (path is null || AddressGone) return new HttpResponseMessage(HttpStatusCode.NotFound);

        return request.Method.Method switch
        {
            "PROPFIND" => Propfind(path, depth?.Single() ?? "1"),
            "REPORT" => Report(path, await request.Content!.ReadAsStringAsync(ct)),
            "GET" when _files.TryGetValue(path, out var file) => Dated(path, Read(file.Content, file.ETag)),
            "GET" => new HttpResponseMessage(HttpStatusCode.NotFound),
            "PUT" or "DELETE" => await WriteAsync(request, path, ct),
            _ => new HttpResponseMessage(HttpStatusCode.MethodNotAllowed),
        };
    }

    private HttpResponseMessage Read(byte[] content, string etag)
    {
        var answer = File(content, etag);
        AfterGet?.Invoke();
        return answer;
    }

    private HttpResponseMessage File(byte[] content, string etag)
    {
        if (CutAfter is { } cut)
        {
            var part = new HttpResponseMessage(GetStatus) { Content = new UnsizedContent(content[..cut]) };
            part.Headers.TryAddWithoutValidation("ETag", etag);
            return part;
        }

        return Bytes(GetStatus, content, "text/markdown", SentETag is null ? etag : SentETag(etag));
    }

    private HttpResponseMessage Dated(string path, HttpResponseMessage response)
    {
        var date = DateTimeOffset.UtcNow;
        if ((LastModified is not null ? LastModified(date) : path.Contains("/kumbu-check-", StringComparison.Ordinal) ? date : date.AddDays(-1)) is not { } modified) return response;
        response.Headers.Date = date;
        response.Content.Headers.LastModified = modified;
        return response;
    }

    private async Task<HttpResponseMessage> WriteAsync(HttpRequestMessage request, string path, CancellationToken ct)
    {
        var method = request.Method.Method;
        var ifMatch = Header(request, "If-Match");
        var ifNoneMatch = Header(request, "If-None-Match");
        var length = request.Content?.Headers.ContentLength;
        var body = request.Content is null ? null : await request.Content.ReadAsByteArrayAsync(ct);
        lock (Writes) Writes.Add((method, path, ifMatch, ifNoneMatch, length, body));
        BeforeWrite?.Invoke();
        if (RedirectWritesTo is not null) return new HttpResponseMessage(HttpStatusCode.TemporaryRedirect) { Headers = { Location = new Uri(RedirectWritesTo) } };
        if (WriteRefusal is { } refusal) return new HttpResponseMessage((HttpStatusCode)refusal);
        if (RefusesOnly is { } only && only.Number == Writes.Count) return new HttpResponseMessage((HttpStatusCode)only.Status);
        if (LosesAnswer is false) await Task.Delay(Timeout.InfiniteTimeSpan, ct);

        HttpResponseMessage answer;
        lock (_files)
        {
            var exists = _files.TryGetValue(path, out var file);
            var holds = (ifMatch is null || Ignores.Contains($"{method} If-Match") || (exists && (ifMatch == "*" || ifMatch == file.ETag) && !ifMatch.StartsWith("W/", StringComparison.Ordinal)))
                && (ifNoneMatch != "*" || Ignores.Contains($"{method} If-None-Match") || !exists);
            if (!holds && !WritesDespite412.Contains($"{method} {(ifMatch is null ? "If-None-Match" : "If-Match")}")) return new HttpResponseMessage(HttpStatusCode.PreconditionFailed);
            if (method == "PUT")
            {
                if (!IsFolder(ParentOf(path)!)) return new HttpResponseMessage(HttpStatusCode.Conflict);
                if (exists) Replaced.Add((path, Encoding.UTF8.GetString(file.Content)));
                Put(path, body!);
            }
            else
            {
                if (!exists) return new HttpResponseMessage(HttpStatusCode.NotFound);
                Replaced.Add((path, Encoding.UTF8.GetString(file.Content)));
                Remove(path);
            }

            answer = new HttpResponseMessage(!holds ? HttpStatusCode.PreconditionFailed : exists ? HttpStatusCode.NoContent : HttpStatusCode.Created);
        }

        AfterWrite?.Invoke();
        if (LosesAnswer is true) await Task.Delay(Timeout.InfiniteTimeSpan, ct);
        return WriteAnswer is { } status ? new HttpResponseMessage((HttpStatusCode)status) : answer;
    }

    private static string? Header(HttpRequestMessage request, string name) =>
        request.Headers.TryGetValues(name, out var values) ? string.Join(", ", values) : null;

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
        if (_files.TryGetValue(path, out var file)) return FileEntry(Href(path, false), Sizeless ? "" : file.Content.Length.ToString(), ListingETag?.Invoke(file.ETag) ?? file.ETag);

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
        response.Headers.TryAddWithoutValidation("Server", Software);
        if (etag is not null) response.Headers.TryAddWithoutValidation("ETag", etag);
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
