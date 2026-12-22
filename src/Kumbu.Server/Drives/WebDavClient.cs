// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Authentication;
using System.Text;
using System.Xml;
using Kumbu.Server.Net;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Drives;

/// <summary>A drive's username and app password. A username can't hold a colon, which HTTP Basic takes as the end of the
/// username (RFC 7617). Its text leaves the password out, so a record printed by mistake shows none.</summary>
public sealed record DriveCredentials(string Username, string Password)
{
    public string Username { get; } = Username.Contains(':')
        ? throw new ArgumentException("A username can't contain a colon (:).", nameof(Username))
        : Username;

    public override string ToString() => $"DriveCredentials {{ Username = {Username} }}";
}

/// <summary>A file or folder on a drive's server. <see cref="Path"/> is relative to the drive's address, decoded, starting
/// with <c>/</c> (the address itself is <c>/</c>), without a trailing slash. <see cref="FolderSize"/> is a folder's size as
/// the server tells it without a walk (<c>quota-used-bytes</c>, RFC 4331, or Nextcloud's <c>oc:size</c>). <see cref="ETag"/>
/// is in the form <see cref="DavFile.ETag"/> has, so the two compare.</summary>
public sealed record DavEntry(string Path, bool IsFolder, long? Size, DateTimeOffset? Modified, string? ETag, long? FolderSize)
{
    /// <summary>A file's ETag exactly as the server sent it, where it is one strong, quoted tag: what a write's condition
    /// may name. Null: this file can't be written.</summary>
    public string? StrongETag { get; init; }
}

/// <summary>What changed below a folder since a sync token (RFC 6578), and the token to ask with next time.</summary>
public sealed record SyncResult(string Token, IReadOnlyList<DavEntry> Changed, IReadOnlyList<string> Removed);

/// <summary>A file as the server sends it, read as it arrives. <see cref="Content"/> refuses to read past the cap it was
/// asked with (<see cref="DriveException.TooLarge"/>) and gives each read the drive's read timeout.</summary>
public sealed class DavFile(HttpResponseMessage response, Stream content) : IAsyncDisposable
{
    public Stream Content { get; } = content;
    public string? ETag { get; init; }

    /// <summary>As <see cref="DavEntry.StrongETag"/>.</summary>
    public string? StrongETag { get; init; }
    public long? Length { get; init; }
    public string? ContentType { get; init; }

    public async ValueTask DisposeAsync()
    {
        await Content.DisposeAsync();
        response.Dispose();
    }
}

public static class WebDavServices
{
    public const string HttpClientName = "webdav";

    /// <summary>The client and the one HTTP handler it uses (ADR 0202): no redirects, cookies or proxy, and connections
    /// only to an address it resolved and checked itself, public or in a private network the admin listed. The handler
    /// is built once, with the admin's networks read once; its pooled connections are renewed, while the names are
    /// resolved by the connection itself anyway. The client's own logging is removed: it would write file paths to the
    /// server's log.</summary>
    public static IServiceCollection AddWebDavClient(this IServiceCollection services)
    {
        services.AddHttpClient(HttpClientName, c => c.Timeout = Timeout.InfiniteTimeSpan)
            .ConfigurePrimaryHttpMessageHandler(sp => Handler(sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Drives.Networks, Dns.GetHostAddressesAsync))
            .SetHandlerLifetime(Timeout.InfiniteTimeSpan)
            .RemoveAllLoggers();
        services.AddSingleton<WebDavClient>();
        services.AddSingleton<DriveCalls>();
        return services;
    }

    internal static SocketsHttpHandler Handler(IReadOnlyList<IPNetwork> privateNetworks, Func<string, CancellationToken, Task<IPAddress[]>> resolve) => new()
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        UseProxy = false,
        // No traceparent, tracestate or baggage: the server's trace ids are no business of a drive's server.
        ActivityHeadersPropagator = DistributedContextPropagator.CreateNoOutputPropagator(),
        MaxResponseHeadersLength = 64,
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        // The whole connection, resolving included: an attempt outlives the request that started it, so it needs its own bound.
        ConnectTimeout = WebDavClient.RequestTimeout,
        ConnectCallback = (c, ct) => PublicAddresses.ConnectAsync(c.DnsEndPoint.Host, c.DnsEndPoint.Port, privateNetworks, resolve, PublicAddresses.Drive, ct),
        // The name "Kumbu² (drive)" as UTF-8, which Nextcloud shows as the device's name; every other header stays ASCII.
        RequestHeaderEncodingSelector = (name, _) => name.Equals("User-Agent", StringComparison.OrdinalIgnoreCase) ? Encoding.UTF8 : null,
    };
}

/// <summary>
/// The server's only way to a drive (the WebDAV drives design §3.2, ADR 0202): PROPFIND, REPORT <c>sync-collection</c> and
/// GET below the drive's address, and the conditional writes (in <c>WebDavClient.Writes.cs</c>), with the drive's credentials as HTTP Basic on each request, and the requests of
/// Nextcloud's sign-in (<see cref="NextcloudLogin"/>) through the same checks. Every answer is waited for
/// at most <see cref="RequestTimeout"/>, and so is every read of its body; a listing is read to at most
/// <see cref="MaxListingBytes"/> within <see cref="ListingReads"/> times that in all, a file to the caller's cap, and for
/// the indexer within <see cref="FileDeadline"/>. Answers come uncompressed. XML is read as it comes, without a document type, so no entity
/// of the server's is expanded, and only what an entry needs is kept, of at most <see cref="MaxResponses"/> entries. An
/// href outside the address, one whose decoded name could leave its folder, and an entry whose name or path, or a file
/// whose ETag, is longer than a file's could sensibly be (<see cref="MaxNameBytes"/>, <see cref="MaxPathBytes"/>,
/// <see cref="MaxETag"/>) are ignored. Every failure is a <see cref="DriveException"/> with its sentence; the server's
/// log gets the method and the status only.
/// </summary>
public sealed partial class WebDavClient(IHttpClientFactory http, ILogger<WebDavClient> log)
{
    public static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(10);
    public const int MaxListingBytes = 8 * 1024 * 1024;

    /// <summary>A listing's body is read within this many times the timeout in all.</summary>
    public const int ListingReads = 3;

    /// <summary>A file the indexer reads is read within this in all, however steadily it comes. A person's read has no such
    /// bound: a large file streamed to her browser may take longer, each read within the timeout.</summary>
    public static readonly TimeSpan FileDeadline = TimeSpan.FromMinutes(2);

    /// <summary>Entries one answer may hold: far more than 8 MB of real entries, which take some 600 bytes each.</summary>
    public const int MaxResponses = 20_000;

    /// <summary>The longest name (in UTF-8), path below the address (in UTF-8) and ETag an entry may have.</summary>
    public const int MaxNameBytes = 1024, MaxPathBytes = 4096, MaxETag = 256;

    private const int MaxRedirectTarget = 2048;

    /// <summary>The tests' way to a shorter wait; the server keeps <see cref="RequestTimeout"/>.</summary>
    internal TimeSpan Timeout { get; init; } = RequestTimeout;

    /// <summary>The tests' way to a shorter <see cref="FileDeadline"/>.</summary>
    internal TimeSpan FileTimeout { get; init; } = FileDeadline;

    private const string Dav = "DAV:", OwnCloud = "http://owncloud.org/ns";
    private static readonly HttpMethod Propfind = new("PROPFIND"), Report = new("REPORT");
    /// <summary>How a drive's server sees Kumbu²: Nextcloud names a signed-in device by it (ADR 0204).</summary>
    public const string UserAgent = "Kumbu² (drive)";

    private const string Props =
        "<d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/><d:quota-used-bytes/><oc:size/></d:prop>";

    private static readonly XmlReaderSettings XmlSettings = new()
    {
        DtdProcessing = DtdProcessing.Prohibit,
        XmlResolver = null,
        MaxCharactersInDocument = MaxListingBytes,
        IgnoreComments = true,
        IgnoreProcessingInstructions = true,
    };

    /// <summary>One PROPFIND (Depth 0) to the address: it must be a collection. An address the server doesn't have
    /// (404, 410) isn't one: a wrong path is the commonest mistake, and "no longer on the server" would mislead.</summary>
    public async Task<DavEntry> ProbeAsync(Uri address, DriveCredentials c, CancellationToken ct)
    {
        var (url, _) = Target(address, "/", folder: true);
        IReadOnlyList<DavEntry> entries;
        try
        {
            entries = await PropfindAsync(address, url, c, "0", ct);
        }
        catch (DriveException e) when (e.Code == DriveException.Gone)
        {
            throw NotWebDav();
        }

        return entries.FirstOrDefault(e => e.Path == "/") is { IsFolder: true } root ? root : throw NotWebDav();
    }

    /// <summary>What names the server's software and version, so that a change of it is noticed: Nextcloud's <c>status.php</c>, asked
    /// without credentials, else the <c>Server</c> header; empty for a server that tells neither.</summary>
    public async Task<string> VersionAsync(Uri address, DriveCredentials c, CancellationToken ct)
    {
        if (NextcloudLogin.InstanceOf(address) is { } instance)
        {
            try
            {
                using var status = new HttpRequestMessage(HttpMethod.Get, new Uri(instance, "status.php"));
                var (code, body) = await ExchangeAsync(status, null, ct);
                using var parsed = code == 200 ? System.Text.Json.JsonDocument.Parse(body) : null;
                if (parsed?.RootElement is { ValueKind: System.Text.Json.JsonValueKind.Object } json
                    && json.TryGetProperty("version", out var version) && version.ValueKind == System.Text.Json.JsonValueKind.String)
                {
                    return Short("nextcloud " + version.GetString());
                }
            }
            catch (Exception e) when (e is DriveException or System.Text.Json.JsonException)
            {
                // Not there, or not Nextcloud's: the header says what there is to know.
            }
        }

        using var request = new HttpRequestMessage(Propfind, address);
        request.Headers.Add("Depth", "0");
        using var response = await SendAsync(request, c, ct);
        if ((int)response.StatusCode != 207) throw Failed((int)response.StatusCode);
        return Short(response.Headers.Server.ToString());

        static string Short(string s) => s.Length <= MaxETag ? s : s[..MaxETag];
    }

    /// <summary>The folder's children (PROPFIND, Depth 1), the folder itself and anything deeper left out.</summary>
    public async Task<IReadOnlyList<DavEntry>> ListAsync(Uri address, DriveCredentials c, string folder, CancellationToken ct)
    {
        var (url, path) = Target(address, folder, folder: true);
        return [.. (await PropfindAsync(address, url, c, "1", ct)).Where(e => ParentOf(e.Path) == path)];
    }

    /// <summary>What changed below the folder since <paramref name="token"/> (none: everything there), by REPORT
    /// <c>sync-collection</c>. Null where the server can't say: it doesn't support the report (403, 405, 501, Nextcloud's 415, a
    /// <c>DAV:valid-sync-token</c> error, which comes as a 403) or answers without a token; the caller then walks.</summary>
    public async Task<SyncResult?> SyncAsync(Uri address, DriveCredentials c, string folder, string? token, CancellationToken ct)
    {
        var (url, path) = Target(address, folder, folder: true);
        var body = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:sync-collection xmlns:d=\"DAV:\" xmlns:oc=\"http://owncloud.org/ns\">"
            + $"<d:sync-token>{System.Security.SecurityElement.Escape(token ?? "")}</d:sync-token><d:sync-level>infinite</d:sync-level>{Props}</d:sync-collection>";
        using var request = new HttpRequestMessage(Report, url) { Content = new StringContent(body, Encoding.UTF8, "application/xml") };
        request.Headers.Add("Depth", "0");
        using var response = await SendAsync(request, c, ct);
        if ((int)response.StatusCode is 403 or 405 or 415 or 501) return null;
        var (answers, next) = await MultistatusAsync(response, ct);

        if (string.IsNullOrWhiteSpace(next)) return null;
        var changed = new List<DavEntry>();
        var removed = new List<string>();
        foreach (var answer in answers)
        {
            if (Status(answer.Status) is 404 && Relative(url, address, answer.Href) is { } gone && Below(gone, path)) removed.Add(gone);
            else if (Entry(url, address, answer) is { } entry && Below(entry.Path, path)) changed.Add(entry);
        }
        return new SyncResult(next.Trim(), changed, removed);
    }

    /// <summary>The file at <paramref name="path"/>, refused before a byte is read where the server says it is larger
    /// than <paramref name="maxBytes"/>; with <paramref name="deadline"/>, read within <see cref="FileDeadline"/> in all.</summary>
    public async Task<DavFile> GetAsync(Uri address, DriveCredentials c, string path, long maxBytes, CancellationToken ct, bool deadline = false)
    {
        var (url, _) = Target(address, path, folder: false);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        var response = await SendAsync(request, c, ct);
        try
        {
            if (!response.IsSuccessStatusCode) throw Failed((int)response.StatusCode);
            var length = response.Content.Headers.ContentLength;
            if (length > maxBytes) throw FileTooLarge(maxBytes);
            var content = new DriveStream(await response.Content.ReadAsStreamAsync(ct), maxBytes, Timeout, () => FileTooLarge(maxBytes), deadline ? FileTimeout : null);
            return new DavFile(response, content)
            {
                ETag = Normalised(response.Headers.ETag?.Tag),
                StrongETag = Strong(SentETag(response)),
                Length = length,
                ContentType = response.Content.Headers.ContentType?.MediaType,
            };
        }
        catch
        {
            response.Dispose();
            throw;
        }
    }

    /// <summary>A request of Nextcloud's sign-in (<see cref="NextcloudLogin"/>), with <paramref name="c"/> where it
    /// authenticates: its status and its body, read as a listing is. A redirect, a 401 and a 404 are refusals as for any
    /// drive request.</summary>
    internal async Task<(int Status, byte[] Body)> ExchangeAsync(HttpRequestMessage request, DriveCredentials? c, CancellationToken ct)
    {
        using var response = await SendAsync(request, c, ct);
        using var body = await BodyAsync(response, AnswerTooLarge, ct);
        return ((int)response.StatusCode, body.ToArray());
    }

    private async Task<List<DavEntry>> PropfindAsync(Uri address, Uri url, DriveCredentials c, string depth, CancellationToken ct)
    {
        var body = $"<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\" xmlns:oc=\"http://owncloud.org/ns\">{Props}</d:propfind>";
        using var request = new HttpRequestMessage(Propfind, url) { Content = new StringContent(body, Encoding.UTF8, "application/xml") };
        request.Headers.Add("Depth", depth);
        using var response = await SendAsync(request, c, ct);
        var (answers, _) = await MultistatusAsync(response, ct);
        return [.. answers.Select(a => Entry(url, address, a)).OfType<DavEntry>()];
    }

    /// <summary>Sends with the credentials and waits at most <see cref="Timeout"/> for the answer's headers. A redirect, a
    /// 401 and a 404 or 410 are refusals here; any other answer is the caller's to judge.</summary>
    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, DriveCredentials? c, CancellationToken ct)
    {
        Prepare(request, c);
        using var client = http.CreateClient(WebDavServices.HttpClientName);
        using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
        wait.CancelAfter(Timeout);
        HttpResponseMessage response;
        try
        {
            response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, wait.Token);
        }
        // No answer in time and a connection refused are one failure to the person: which of them it was would tell a
        // closed port from a filtered one, of any host she names.
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw Refused(request, DriveException.Unreachable, Unreachable);
        }
        catch (HttpRequestException e) when (e.InnerException is NotPublicAddressException)
        {
            throw Refused(request, DriveException.PrivateAddress, "Drives reach public addresses and the private networks your admin allows, never loopback or link-local ones.");
        }
        catch (HttpRequestException e) when (e.InnerException is AuthenticationException)
        {
            throw Refused(request, DriveException.Certificate, "The server's certificate isn't trusted, so Kumbu² doesn't send it the password.");
        }
        catch (Exception e) when (e is HttpRequestException or IOException)
        {
            // The type only: a runtime's message may carry the address.
            log.LogInformation("WebDAV {Method} failed with {Exception}", request.Method.Method, e.GetType().Name);
            throw new DriveException(DriveException.Unreachable, Unreachable);
        }

        var status = (int)response.StatusCode;
        log.LogInformation("WebDAV {Method}: {Status}", request.Method.Method, status);
        if (status is >= 300 and < 400)
        {
            // Named only where it could be a drive's address, and only as long as an address may be.
            var target = response.Headers.Location is { } location && Uri.TryCreate(request.RequestUri, location, out var to) && to.Scheme == Uri.UriSchemeHttps
                ? to.GetComponents(UriComponents.HttpRequestUrl, UriFormat.UriEscaped) : null;
            if (target?.Length > MaxRedirectTarget) target = target[..MaxRedirectTarget] + "…";
            response.Dispose();
            throw new DriveException(DriveException.Redirect, target is null
                ? "The server sends this address elsewhere without saying where, and Kumbu² follows no redirects."
                : $"The server sends this address to {target}. Use that address.");
        }
        if (status == 401)
        {
            response.Dispose();
            throw new DriveException(DriveException.Unauthorised, "The server refused the username or password.");
        }
        if (status is 404 or 410)
        {
            response.Dispose();
            throw new DriveException(DriveException.Gone, "This file or folder is no longer on the server.");
        }
        if (response.Content.Headers.ContentEncoding.Any(e => !e.Equals("identity", StringComparison.OrdinalIgnoreCase)))
        {
            response.Dispose();
            throw new DriveException(DriveException.NotWebDav, "The server sent its answer compressed, though Kumbu² asked it not to.");
        }
        return response;
    }

    private static void Prepare(HttpRequestMessage request, DriveCredentials? c)
    {
        if (c is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{c.Username}:{c.Password}")));
        request.Headers.TryAddWithoutValidation("User-Agent", UserAgent);
        // Uncompressed only, so the caps count what is read; a server that compresses all the same is refused.
        request.Headers.AcceptEncoding.ParseAdd("identity");
    }

    private DriveException Refused(HttpRequestMessage request, string code, string message)
    {
        log.LogInformation("WebDAV {Method} refused: {Code}", request.Method.Method, code);
        return new DriveException(code, message);
    }

    /// <summary>A <c>DAV:response</c> as read: its href, its own status (a sync's removed entry has one), and the
    /// properties of its 2xx propstats, the first of each.</summary>
    private sealed class Answer
    {
        public string? Href, Status, Length, Modified, ETag, Quota, Size;

        /// <summary>A 2xx propstat named a property; <see cref="Folder"/>: its resource type was a collection.</summary>
        public bool Found, Folder;

        public void Take(Answer props)
        {
            Found |= props.Found;
            Folder |= props.Folder;
            Length ??= props.Length;
            Modified ??= props.Modified;
            ETag ??= props.ETag;
            Quota ??= props.Quota;
            Size ??= props.Size;
        }
    }

    /// <summary>A 207's body, read to at most <see cref="MaxListingBytes"/> and within <see cref="ListingReads"/> times the
    /// timeout in all, as XML without a document type. The bound in all keeps a server that trickles a byte at a time from
    /// holding a listing open for as long as it likes. The XML is read as it comes and only an entry's few values are kept,
    /// so a body of many small elements takes no more memory than its text; more than <see cref="MaxResponses"/> entries
    /// are refused.</summary>
    private async Task<(List<Answer> Answers, string? SyncToken)> MultistatusAsync(HttpResponseMessage response, CancellationToken ct)
    {
        if ((int)response.StatusCode != 207) throw Failed((int)response.StatusCode);
        using var buffer = await BodyAsync(response, ListingTooLarge, ct);
        try
        {
            using var reader = XmlReader.Create(buffer, XmlSettings);
            if (reader.MoveToContent() != XmlNodeType.Element || !Is(reader, Dav, "multistatus")) throw NotWebDav();
            var answers = new List<Answer>();
            string? token = null;
            Children(reader, r =>
            {
                if (Is(r, Dav, "response"))
                {
                    if (answers.Count == MaxResponses) throw TooManyEntries();
                    answers.Add(ReadAnswer(r));
                }
                else if (Is(r, Dav, "sync-token"))
                {
                    token = Text(r);
                }
                else
                {
                    r.Skip();
                }
            });
            return (answers, token);
        }
        catch (XmlException)
        {
            throw NotWebDav();
        }
    }

    private static Answer ReadAnswer(XmlReader reader)
    {
        var answer = new Answer();
        Children(reader, r =>
        {
            if (Is(r, Dav, "href")) First(ref answer.Href, Text(r));
            else if (Is(r, Dav, "status")) First(ref answer.Status, Text(r));
            else if (Is(r, Dav, "propstat")) ReadPropstat(r, answer);
            else r.Skip();
        });
        return answer;
    }

    /// <summary>A propstat's properties into <paramref name="answer"/>, where its status is 2xx.</summary>
    private static void ReadPropstat(XmlReader reader, Answer answer)
    {
        string? status = null;
        var props = new Answer();
        Children(reader, r =>
        {
            if (Is(r, Dav, "status")) First(ref status, Text(r));
            else if (Is(r, Dav, "prop")) Children(r, p => ReadProp(p, props));
            else r.Skip();
        });
        if (Status(status) is >= 200 and < 300) answer.Take(props);
    }

    private static void ReadProp(XmlReader r, Answer props)
    {
        props.Found = true;
        if (Is(r, Dav, "resourcetype"))
        {
            Children(r, t =>
            {
                props.Folder |= Is(t, Dav, "collection");
                t.Skip();
            });
            return;
        }

        if (Is(r, Dav, "getcontentlength")) First(ref props.Length, Text(r));
        else if (Is(r, Dav, "getlastmodified")) First(ref props.Modified, Text(r));
        else if (Is(r, Dav, "getetag")) First(ref props.ETag, Text(r));
        else if (Is(r, Dav, "quota-used-bytes")) First(ref props.Quota, Text(r));
        else if (Is(r, OwnCloud, "size")) First(ref props.Size, Text(r));
        else r.Skip();
    }

    /// <summary>The first value of a name counts. The value is read either way, so the reader moves on.</summary>
    private static void First(ref string? field, string value) => field ??= value;

    private static bool Is(XmlReader r, string ns, string name) => r.LocalName == name && r.NamespaceURI == ns;

    /// <summary>Calls <paramref name="child"/> on each child element of the element the reader is on, which must read that
    /// child whole; anything else is passed over. The reader ends after the element.</summary>
    private static void Children(XmlReader r, Action<XmlReader> child)
    {
        if (r.IsEmptyElement)
        {
            r.Read();
            return;
        }

        var depth = r.Depth;
        r.Read();
        while (r.Depth > depth)
        {
            if (r.NodeType == XmlNodeType.Element) child(r);
            else r.Read();
        }

        r.Read();
    }

    /// <summary>The element's text, its descendants' included; the reader ends after the element.</summary>
    private static string Text(XmlReader r)
    {
        if (r.IsEmptyElement)
        {
            r.Read();
            return "";
        }

        var depth = r.Depth;
        var text = new StringBuilder();
        while (r.Read() && r.Depth > depth)
        {
            if (r.NodeType is XmlNodeType.Text or XmlNodeType.CDATA or XmlNodeType.Whitespace or XmlNodeType.SignificantWhitespace) text.Append(r.Value);
        }

        r.Read();
        return text.ToString();
    }

    /// <summary>An answer's body, read to at most <see cref="MaxListingBytes"/> and within <see cref="ListingReads"/> times
    /// the timeout in all.</summary>
    private async Task<MemoryStream> BodyAsync(HttpResponseMessage response, Func<DriveException> tooLarge, CancellationToken ct)
    {
        if (response.Content.Headers.ContentLength > MaxListingBytes) throw tooLarge();

        var buffer = new MemoryStream();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(Timeout * ListingReads);
        try
        {
            await using var body = new DriveStream(await response.Content.ReadAsStreamAsync(deadline.Token), MaxListingBytes, Timeout, tooLarge);
            await body.CopyToAsync(buffer, deadline.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            await buffer.DisposeAsync();
            throw new DriveException(DriveException.Timeout, TimedOut());
        }
        catch
        {
            await buffer.DisposeAsync();
            throw;
        }
        buffer.Position = 0;
        return buffer;
    }

    /// <summary>A <c>DAV:response</c> as an entry: its href inside the address, and the properties of its 2xx propstats;
    /// null where it has none, or is a file with an ETag longer than <see cref="MaxETag"/>. A folder's such ETag is
    /// dropped, not the folder: leaving it out would leave out all below it.</summary>
    private static DavEntry? Entry(Uri requested, Uri address, Answer answer)
    {
        if (Relative(requested, address, answer.Href) is not { } path || !answer.Found) return null;
        var folder = answer.Folder;
        var etag = Normalised(answer.ETag);
        if (etag?.Length > MaxETag)
        {
            if (!folder) return null;
            etag = null;
        }

        DateTimeOffset? modified = DateTimeOffset.TryParseExact(answer.Modified?.Trim(), "r", CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal, out var at) ? at : null;
        return new DavEntry(path, folder,
            folder ? null : Number(answer.Length),
            modified,
            etag,
            folder ? Number(answer.Quota) ?? Number(answer.Size) : null)
        { StrongETag = folder ? null : Strong(answer.ETag) };
    }

    /// <summary>An ETag as both a listing and a GET give it: quoted, without the weak marker <c>W/</c>, which says how the
    /// server compares, not what the file is.</summary>
    private static string? Normalised(string? etag)
    {
        etag = etag?.Trim();
        if (etag?.StartsWith("W/", StringComparison.Ordinal) == true) etag = etag[2..];
        if (string.IsNullOrEmpty(etag)) return null;
        return etag.Length >= 2 && etag.StartsWith('"') && etag.EndsWith('"') ? etag : $"\"{etag.Trim('"')}\"";
    }

    // Negative quotas (-1, -2, -3: not computed, unknown, unlimited) are no size.
    private static long? Number(string? value) =>
        long.TryParse(value, NumberStyles.AllowLeadingWhite | NumberStyles.AllowTrailingWhite, CultureInfo.InvariantCulture, out var n) ? n : null;

    private static int? Status(string? status) =>
        status?.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries) is [_, var code, ..]
        && int.TryParse(code, CultureInfo.InvariantCulture, out var n) ? n : null;

    /// <summary>The answer's href as a path below the address, decoded; null for an href elsewhere (another host, outside
    /// the address's path), with a name that couldn't be a file's, or longer than <see cref="MaxNameBytes"/> or
    /// <see cref="MaxPathBytes"/>.</summary>
    private static string? Relative(Uri requested, Uri address, string? href)
    {
        href = href?.Trim();
        if (string.IsNullOrEmpty(href) || !Uri.TryCreate(requested, href, out var uri)) return null;
        if (uri.Scheme != address.Scheme || !string.Equals(uri.Host, address.Host, StringComparison.OrdinalIgnoreCase) || uri.Port != address.Port) return null;

        var segments = Decoded(uri.AbsolutePath);
        var root = Decoded(address.AbsolutePath);
        if (segments.Length < root.Length || !segments.AsSpan(0, root.Length).SequenceEqual(root)) return null;
        var rest = segments[root.Length..];
        if (!rest.All(n => Acceptable(n) && Encoding.UTF8.GetByteCount(n) <= MaxNameBytes)) return null;
        var path = "/" + string.Join('/', rest);
        return Encoding.UTF8.GetByteCount(path) <= MaxPathBytes ? path : null;
    }

    private static string[] Decoded(string path) => [.. path.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.UnescapeDataString)];

    private static bool Acceptable(string name) => name is not ("." or "..") && !name.Contains('/') && !name.Contains('\\') && !name.Any(char.IsControl);

    /// <summary>The URL of a drive path and the path as entries name it. A path must start with <c>/</c>, and no name in it
    /// may be <c>.</c> or <c>..</c>: each is escaped whole, so the URL stays below the address.</summary>
    private static (Uri Url, string Path) Target(Uri address, string path, bool folder)
    {
        if (address.Scheme != Uri.UriSchemeHttps) throw new ArgumentException("A drive's address is https.", nameof(address));
        var names = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (!path.StartsWith('/') || !names.All(Acceptable)) throw new ArgumentException("Not a path on a drive.", nameof(path));
        if (names.Length == 0) return (address, "/");

        var root = address.GetLeftPart(UriPartial.Path);
        var url = (root.EndsWith('/') ? root : root + "/") + string.Join('/', names.Select(Uri.EscapeDataString)) + (folder ? "/" : "");
        return (new Uri(url), "/" + string.Join('/', names));
    }

    private static string? ParentOf(string path) => path == "/" ? null : path[..Math.Max(1, path.LastIndexOf('/'))];

    private static bool Below(string path, string folder) => folder == "/" ? path != "/" : path.StartsWith(folder + "/", StringComparison.Ordinal);

    private const string Unreachable = "The server can't be reached right now, or didn't answer within 10 seconds.";

    private static string TimedOut() => $"The server didn't answer within {RequestTimeout.TotalSeconds:0} seconds.";

    private static DriveException NotWebDav() =>
        new(DriveException.NotWebDav, "This address isn't a WebDAV folder. Use the WebDAV address your server shows (Nextcloud: Files › Settings).");

    /// <summary>A status no request here expects: the server's trouble (5xx), or not a WebDAV server.</summary>
    private static DriveException Failed(int status) => status is 408 or 423 or 425 or 429 or >= 500
        ? new(DriveException.Unreachable, $"The server answered with an error ({status}). Try again later.")
        : NotWebDav();

    private static DriveException ListingTooLarge() =>
        new(DriveException.TooLarge, $"The server's listing of this folder is larger than {MaxListingBytes / 1024 / 1024} MB, more than Kumbu² reads.");

    private static DriveException TooManyEntries() =>
        new(DriveException.TooLarge, string.Create(CultureInfo.InvariantCulture, $"The server's listing of this folder holds more than {MaxResponses:N0} entries, more than Kumbu² reads."));

    private static DriveException AnswerTooLarge() =>
        new(DriveException.TooLarge, $"The server's answer is larger than {MaxListingBytes / 1024 / 1024} MB, more than Kumbu² reads.");

    private static DriveException FileTooLarge(long maxBytes) =>
        new(DriveException.TooLarge, $"This file is larger than {Size(maxBytes)}, the most Kumbu² reads of a drive file.");

    private static string Size(long bytes) => bytes >= 1024 * 1024
        ? string.Create(CultureInfo.InvariantCulture, $"{bytes / (1024.0 * 1024):0.#} MB")
        : string.Create(CultureInfo.InvariantCulture, $"{bytes / 1024.0:0.#} KB");

    /// <summary>A body read through the drive's bounds: at most <c>cap</c> bytes, each read within <c>timeout</c> and all
    /// of them within <c>total</c> (none: the caller bounds the whole), and a connection that breaks off is
    /// <see cref="DriveException.Unreachable"/>, as is a body that ends before <c>exact</c> bytes, where given.</summary>
    private sealed class DriveStream(Stream inner, long cap, TimeSpan timeout, Func<DriveException> tooLarge, TimeSpan? total = null, long? exact = null) : Stream
    {
        private readonly CancellationTokenSource _deadline = new(total ?? System.Threading.Timeout.InfiniteTimeSpan);
        private long _read;

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => _read; set => throw new NotSupportedException(); }

        public override int Read(byte[] buffer, int offset, int count) => ReadAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            using var wait = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _deadline.Token);
            wait.CancelAfter(timeout);
            int read;
            try
            {
                read = await inner.ReadAsync(buffer, wait.Token);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                throw new DriveException(DriveException.Timeout, _deadline.IsCancellationRequested
                    ? string.Create(CultureInfo.InvariantCulture, $"The server took more than {total!.Value.TotalMinutes:0.#} minutes to send this file.")
                    : TimedOut());
            }
            catch (Exception e) when (e is IOException or HttpRequestException)
            {
                throw new DriveException(DriveException.Unreachable, Unreachable);
            }
            _read += read;
            if (_read > cap) throw tooLarge();
            if (read == 0 && buffer.Length > 0 && _read < exact) throw new DriveException(DriveException.Unreachable, "The server broke off while sending this file.");
            return read;
        }

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                inner.Dispose();
                _deadline.Dispose();
            }

            base.Dispose(disposing);
        }

        public override async ValueTask DisposeAsync()
        {
            await inner.DisposeAsync();
            _deadline.Dispose();
            await base.DisposeAsync();
        }
    }
}
