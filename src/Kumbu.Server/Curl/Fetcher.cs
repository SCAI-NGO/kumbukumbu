// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Unicode;
using Kumbu.Core.Attachments;
using Kumbu.Core.Curl;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Net;
using Kumbu.Server.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Curl;

public static class FetcherServices
{
    public const string HttpClientName = "curl";

    /// <summary>The fetcher, its limits and the one HTTP client it uses (named sources and curl design §8.1): no redirects
    /// (the fetcher decides each hop), cookies or proxy, and connections only to a public address it resolved itself. The
    /// client's own logging is removed: it would write the URL, query string included, to the server's log.</summary>
    public static IServiceCollection AddFetcher(this IServiceCollection services)
    {
        services.AddHttpClient(HttpClientName, c => c.Timeout = Timeout.InfiniteTimeSpan)
            .ConfigurePrimaryHttpMessageHandler(() => Fetcher.Handler(Dns.GetHostAddressesAsync, allowLoopback: false))
            .RemoveAllLoggers();
        services.AddSingleton<FetchLimits>();
        services.AddScoped<IFetcher, Fetcher>();
        services.AddScoped<IFetchLog>(sp => new FetchLog.ForCaller(
            sp.GetRequiredService<FetchLog>(), sp.GetRequiredService<RequestCaller>(), sp.GetRequiredService<ApiKeys>(), sp.GetRequiredService<Connections>()));
        return services;
    }
}

/// <summary>
/// <c>curl</c>'s fetches (named sources and curl design §3.3, §3.4, §8), for the caller of this request: only if she may
/// fetch, only to a site she allowed (or any public host, where both she and the server allow that), with that site's
/// headers only, over https, by GET, to a public address. Each redirect is a new decision of its own, with its own site's
/// headers; never the previous hop's. A header's value is never in an answer, a message or the log: the server's log
/// gets the host, the status or refusal, and the size. Every fetch tried, refused or given up included, is an entry of
/// the fetch log (<see cref="FetchLog"/>).
/// </summary>
public sealed class Fetcher(
    RequestCaller caller, FetchSites sites, FetchLimits limits, IHttpClientFactory http, IHttpContextAccessor context, IOptions<KumbuOptions> options,
    TimeProvider time, ILogger<Fetcher> log, ApiKeys keys, Connections connections, FetchLog fetchLog, SourceConfirmations confirmations, FetchKeys fetchKeys) : IFetcher
{
    public const int MaxBytes = 15 * 1024 * 1024;
    public const int MaxRedirects = 5;
    public const int MaxHeadersKilobytes = 64;
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(15);

    /// <summary>A non-2xx body is shown as at most this many characters (curl's excerpt), so only as many bytes as they can
    /// take in UTF-8 are read.</summary>
    private const int ExcerptChars = 500;

    private const int ExcerptBytes = ExcerptChars * 4;

    /// <summary>The most of a declared content type kept and shown: its media type and charset, cut here (audit 0.8.0, L8-09).</summary>
    internal const int MaxContentType = 100;

    /// <summary>The longest first path segment the allow link suggests as a prefix; a longer one is left out of the link.</summary>
    private const int MaxSuggestedSegment = 64;

    /// <summary>Kumbu² without its ², which a header's token can't hold (RFC 9110 §5.6.2).</summary>
    private static readonly string UserAgent = $"Kumbu/{BuildVersion.Semver} (+curl)";

    /// <summary>The handler of <see cref="FetcherServices.HttpClientName"/>. <paramref name="resolve"/>,
    /// <paramref name="allowLoopback"/> and <paramref name="port"/> (every connection to this port, whatever the URL's) are
    /// the tests' way to a server on this machine, and <paramref name="connectTimeout"/> their way to a shorter bound; the
    /// server passes DNS, false and none.</summary>
    internal static SocketsHttpHandler Handler(Func<string, CancellationToken, Task<IPAddress[]>> resolve, bool allowLoopback, int? port = null, TimeSpan? connectTimeout = null) => new()
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        UseProxy = false,
        // No traceparent, tracestate or baggage: the server's trace and span ids are no business of a third-party site.
        ActivityHeadersPropagator = DistributedContextPropagator.CreateNoOutputPropagator(),
        // Decompressed as it is read, so the bound counts what a compressed answer becomes.
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate | DecompressionMethods.Brotli,
        MaxResponseHeadersLength = MaxHeadersKilobytes,
        // The whole connection, resolving and every address tried included: an attempt outlives the request that started it
        // (the handler runs it apart), so it needs a bound of its own.
        ConnectTimeout = connectTimeout ?? ConnectTimeout,
        ConnectCallback = (c, ct) => PublicAddresses.ConnectAsync(c.DnsEndPoint.Host, port ?? c.DnsEndPoint.Port, allowLoopback, resolve, PublicAddresses.Curl, ct),
    };

    public async Task<FetchResult> FetchAsync(FetchRequest request, CancellationToken ct)
    {
        var url = request.Url;
        var started = time.GetTimestamp();
        var attempt = new Attempt();
        FetchResult result;
        try
        {
            result = await PermissionAsync(url, ct) ?? UrlProblem(url) ?? await UnconfirmedAsync(request, ct) ?? await LimitedAsync(request, attempt, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Given up by the caller, no answer to give: logged all the same, since the site may have been reached.
            await RecordAsync(request, FetchResult.Refused(FetchRefusals.Cancelled, ""), attempt, started);
            throw;
        }
        catch (Exception e)
        {
            // Whatever else went wrong (the handler's connect timeout, a failure no one foresaw) is an answer too, never an
            // error past this exit. Logged by its type only: a runtime's text may hold the URL.
            log.LogWarning("curl fetch from {Host} failed with {Exception}", HostOf(url), e.GetType().Name);
            result = Unreachable(url);
        }

        // The one exit of every fetch, refusals included: the fetch log's entry goes here too.
        log.LogInformation("curl fetch from {Host}: {Status}, {Bytes} bytes", HostOf(url), result.Refusal ?? result.Status.ToString(System.Globalization.CultureInfo.InvariantCulture), result.Body.Length);
        await RecordAsync(request, result, attempt, started);
        return result;
    }

    /// <summary>What the fetch learnt on its way that its answer doesn't carry: the site its URL matched.</summary>
    private sealed class Attempt
    {
        public string? SiteId { get; set; }
    }

    /// <summary>The fetch's entry in the fetch log. A write that fails never changes the fetch's answer: it is the
    /// server's error, logged by the exception's type only, as above. Written whatever happens to the request now.</summary>
    private async Task RecordAsync(FetchRequest request, FetchResult result, Attempt attempt, long started)
    {
        try
        {
            await fetchLog.RecordAsync(caller, request, result, attempt.SiteId, time.GetElapsedTime(started), CancellationToken.None);
        }
        catch (Exception e)
        {
            log.LogError("The fetch log's entry of a fetch from {Host} wasn't written: {Exception}", HostOf(request.Url), e.GetType().Name);
        }
    }

    public async Task<FetchSite?> SiteAsync(Uri url, CancellationToken ct)
    {
        if (url.Scheme != Uri.UriSchemeHttps || await PermissionAsync(url, ct) is not null) return null;
        var state = await sites.ReadAsync(caller.User!.Id, await fetchKeys.ForCallerAsync(caller, ct), ct);
        return FetchSites.Match(state.Sites, url)?.View()
            ?? (AnyHostReaches(state, url) ? new FetchSite(null, [], [], [], AnyHost: true) : null);
    }

    /// <summary>
    /// Whether the caller may fetch from the web (design §3.4): a person's own session may; an API key or a connection
    /// only while its "May fetch from the web" is on, read afresh for each fetch; a device key, a WebDAV share and the dev
    /// token never (a flag planted on a device's key counts for nothing). The refusal links to one window that allows the
    /// app and <paramref name="url"/>'s site together (allow in one step design §2): whether the site is already hers can't
    /// be told here, the app holding no slot of her fetch key, so the window, in her session, tells.
    /// </summary>
    internal async Task<FetchResult?> PermissionAsync(Uri url, CancellationToken ct) => caller.Kind == CallerKind.Session ? null : caller.Credential switch
    {
        ApiKeyCredential { Device: true } => NotPermitted(),
        ApiKeyCredential key => await keys.MayFetchAsync(key.KeyId, caller.User!.Id, ct) ? null : NotPermitted($"key-{key.KeyId}", url),
        ConnectionCredential connection => await connections.MayFetchAsync(connection.ConnectionId, caller.User!.Id, ct) ? null : NotPermitted($"app-{connection.ConnectionId}", url),
        _ => NotPermitted(),
    };

    private FetchResult NotPermitted(string? app = null, Uri? url = null) =>
        FetchResult.Refused(
            FetchRefusals.NotPermitted,
            "This app may not fetch from the web." + (app is null || url is null ? "" : $" Allow it to fetch from {HostOf(url)}: {AllowLink(url, app)}"));

    /// <summary>Checked here as well as by <c>curl</c>: the server doesn't rely on its caller.</summary>
    private static FetchResult? UrlProblem(Uri url) =>
        url.OriginalString.Length > FetchRequest.MaxUrl ? FetchResult.Refused(FetchRefusals.NotAllowed, $"curl: a URL is at most {FetchRequest.MaxUrl} characters long")
        : url.Scheme != Uri.UriSchemeHttps ? FetchResult.Refused(FetchRefusals.NotAllowed, "curl: only https URLs are fetched")
        : url.UserInfo.Length > 0
            ? FetchResult.Refused(FetchRefusals.NotAllowed, "curl: a URL with user info isn't fetched; a key goes in a site's headers, in Settings → Fetching from the web")
        : null;

    /// <summary>
    /// A named source another user last wrote runs with her sites and keys only once she confirmed this version of it in
    /// the app (audit 0.8.0, D5): its URL and target are another member's words. The refusal names what it would fetch
    /// where and links to the confirmation, filled in; the person only confirms. Her own session is the person.
    /// </summary>
    private async Task<FetchResult?> UnconfirmedAsync(FetchRequest request, CancellationToken ct)
    {
        if (caller.Kind == CallerKind.Session || request.SourceByOther is not { } digest || request.Source is not { } source) return null;
        if (await confirmations.IsConfirmedAsync(caller.User!.Id, digest, ct)) return null;
        var url = request.Url;
        return FetchResult.Refused(
            FetchRefusals.NotConfirmed,
            $"curl: {source.Value} was last changed by another user; it fetches {HostOf(url)}{url.AbsolutePath} with your sites and keys into {request.Target?.Value ?? "the output"}. "
            + $"It runs once the person confirms this version of it: {Origin()}/settings/fetching?confirm={Uri.EscapeDataString(source.Value)}");
    }

    private async Task<FetchResult> LimitedAsync(FetchRequest request, Attempt attempt, CancellationToken ct)
    {
        var userId = caller.User!.Id;
        if (limits.TryEnter(userId) is { } busy) return FetchResult.Refused(FetchRefusals.RateLimited, $"curl: {busy}");
        try
        {
            using var timeout = new CancellationTokenSource(Timeout, time);
            using var either = CancellationTokenSource.CreateLinkedTokenSource(ct, timeout.Token);
            try
            {
                var state = await sites.ReadAsync(userId, await fetchKeys.ForCallerAsync(caller, either.Token), either.Token);
                // Her sites are sealed under her fetch key, and this app holds no slot of it yet (fetch keys at rest design
                // §2 #6): which site the URL is, and with which headers, can't be told; her next visit makes the slot, if a
                // pin vouches for the app's key. Whether one does, only her fetch key tells, which isn't at hand here.
                if (state.Locked)
                {
                    return FetchResult.Refused(
                        FetchRefusals.NotAllowed,
                        $"curl: this app can use your saved sites once you open Kumbu² again: {Origin()}/settings/fetching (if it still can't after that, it needs a new API key or connection)");
                }
                return await FollowAsync(request, state, attempt, either.Token);
            }
            catch (OperationCanceledException) when (timeout.IsCancellationRequested && !ct.IsCancellationRequested)
            {
                return FetchResult.Refused(FetchRefusals.Timeout, $"curl: {HostOf(request.Url)} took longer than {Timeout.TotalSeconds:0} s; nothing was kept");
            }
        }
        finally
        {
            limits.Leave(userId);
        }
    }

    /// <summary>The request and the redirects it leads to, each hop a decision of its own.</summary>
    private async Task<FetchResult> FollowAsync(FetchRequest request, FetchSitesState state, Attempt attempt, CancellationToken ct)
    {
        var client = http.CreateClient(FetcherServices.HttpClientName);
        var first = HostOf(request.Url);
        var current = request.Url;
        for (var hop = 0; ; hop++)
        {
            var site = FetchSites.Match(state.Sites, current);
            if (hop == 0) attempt.SiteId = site?.Id;
            if (site is null && !AnyHostReaches(state, current))
            {
                if (hop == 0 && state.Unopenable)
                {
                    return FetchResult.Refused(FetchRefusals.NotAllowed, $"Your saved sites can't be opened on this server any more; add them again: {Origin()}/settings/fetching");
                }

                var allow = $"isn't among the sites you let your agents fetch from. Allow it: {AllowLink(current)}";
                return hop == 0
                    ? FetchResult.Refused(FetchRefusals.NotAllowed, $"curl: {first} {allow}")
                    : FetchResult.Refused(FetchRefusals.Redirects, $"curl: {first} redirected to {HostOf(current)}, which {allow}");
            }

            using var message = new HttpRequestMessage(HttpMethod.Get, current);
            foreach (var header in site?.Headers ?? []) message.Headers.TryAddWithoutValidation(header.Name, header.Sent);
            if (!message.Headers.Contains("User-Agent")) message.Headers.TryAddWithoutValidation("User-Agent", UserAgent);

            HttpResponseMessage response;
            try
            {
                response = await client.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, ct);
            }
            catch (HttpRequestException e) when (e.InnerException is NotPublicAddressException)
            {
                return hop == 0
                    ? FetchResult.Refused(FetchRefusals.NotPublic, $"curl: {first} resolves to no public address; the server fetches only from the public internet")
                    : FetchResult.Refused(FetchRefusals.Redirects, $"curl: {first} redirected to {HostOf(current)}, which resolves to no public address; not followed");
            }
            catch (HttpRequestException e) when (e.HttpRequestError == HttpRequestError.ConfigurationLimitExceeded)
            {
                return FetchResult.Refused(FetchRefusals.TooLarge, $"curl: the headers of the answer from {HostOf(current)} are larger than {MaxHeadersKilobytes} KB");
            }
            catch (HttpRequestException)
            {
                // The exception's text is left out: it is the runtime's, not ours to pass on.
                return Unreachable(current);
            }

            using (response)
            {
                if (!IsRedirect(response.StatusCode) || response.Headers.Location is not { } location)
                {
                    try
                    {
                        return await AnswerAsync(response, request, ct);
                    }
                    catch (Exception e) when (e is not OperationCanceledException)
                    {
                        // Reset mid-body, or a gzip (InvalidDataException) or brotli (InvalidOperationException) stream that
                        // doesn't decode. The text stays the runtime's.
                        return FetchResult.Refused(FetchRefusals.Unreachable, $"curl: the answer from {HostOf(current)} broke off; nothing was kept");
                    }
                }

                if (hop == MaxRedirects)
                {
                    return FetchResult.Refused(FetchRefusals.Redirects, $"curl: {first} redirected more than {MaxRedirects} times; not followed");
                }

                if (!Uri.TryCreate(current, location, out var next) || next.Scheme != Uri.UriSchemeHttps)
                {
                    return FetchResult.Refused(FetchRefusals.Redirects, $"curl: {first} redirected to a URL that isn't https; not followed");
                }

                if (next.UserInfo.Length > 0)
                {
                    return FetchResult.Refused(FetchRefusals.Redirects, $"curl: {first} redirected to a URL with user info; not followed");
                }

                current = next;
            }
        }
    }

    private static FetchResult Unreachable(Uri url) =>
        FetchResult.Refused(FetchRefusals.Unreachable, $"curl: {HostOf(url)} couldn't be reached; nothing was kept");

    /// <summary>Any public site (design §3.3), where she and the server allow it: on port 443 only; another port needs a site.</summary>
    private static bool AnyHostReaches(FetchSitesState state, Uri url) => state.AnyHost && url.Scheme == Uri.UriSchemeHttps && url.Port == 443;

    private static bool IsRedirect(HttpStatusCode status) => (int)status is 301 or 302 or 303 or 307 or 308;

    /// <summary>The answer: a 2xx body whole, up to <see cref="MaxBytes"/> after decompression, counted as it arrives;
    /// any other status, only the start of its body, as text.</summary>
    private async Task<FetchResult> AnswerAsync(HttpResponseMessage response, FetchRequest request, CancellationToken ct)
    {
        var status = (int)response.StatusCode;
        var success = status is >= 200 and < 300;
        var bound = success ? MaxBytes : ExcerptBytes;
        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var body = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while (body.Length <= bound && (read = await stream.ReadAsync(chunk.AsMemory(0, (int)Math.Min(chunk.Length, bound + 1 - body.Length)), ct)) > 0)
        {
            body.Write(chunk, 0, read);
        }

        var contentType = ContentType(response.Content.Headers.ContentType);
        // The standard phrase for the status, never the site's own words, which reach the agent and the log (L8-09).
        var reason = Microsoft.AspNetCore.WebUtilities.ReasonPhrases.GetReasonPhrase(status) is { Length: > 0 } phrase ? phrase : null;
        if (!success) return FetchResult.Answer(status, reason, Excerpt(body.GetBuffer().AsSpan(0, (int)Math.Min(body.Length, bound))), contentType);
        if (body.Length > MaxBytes)
        {
            return FetchResult.Refused(FetchRefusals.TooLarge, $"curl: the answer from {HostOf(request.Url)} is larger than {MaxBytes / 1024 / 1024} MB; nothing was kept");
        }

        // The stream's own buffer, not a copy of it: a running fetch holds its body once (L8-14).
        var bytes = body.GetBuffer().AsMemory(0, (int)body.Length);
        var dimensions = request.Target is { } target && AttachmentFormat.ForPath(target) is { Kind: AttachmentKind.Image } format && format != AttachmentFormat.Svg
            ? ImageHeader.Read(bytes.Span, out _)
            : null;
        return FetchResult.Answer(status, reason, bytes, contentType, Sniff(bytes.Span)) with { Dimensions = dimensions };
    }

    /// <summary>The declared content type as kept: its media type and charset, nothing else the site put in it, and at most
    /// <see cref="MaxContentType"/> characters; null for none.</summary>
    internal static string? ContentType(System.Net.Http.Headers.MediaTypeHeaderValue? declared)
    {
        if (declared?.MediaType is not { } media) return null;
        var kept = declared.CharSet is { Length: > 0 } charset ? $"{media}; charset={charset}" : media;
        return kept.Length <= MaxContentType ? kept : kept[..MaxContentType];
    }

    /// <summary>At most <see cref="ExcerptChars"/> characters of the start of a body, as UTF-8: a sequence cut at the end
    /// is left out, and so is a surrogate pair the bound would split.</summary>
    private static byte[] Excerpt(ReadOnlySpan<byte> start)
    {
        var chars = new char[Encoding.UTF8.GetMaxCharCount(start.Length)];
        var count = Encoding.UTF8.GetDecoder().GetChars(start, chars, flush: false);
        count = Math.Min(count, ExcerptChars);
        if (count > 0 && char.IsHighSurrogate(chars[count - 1])) count--;
        return Encoding.UTF8.GetBytes(chars, 0, count);
    }

    /// <summary>What the bytes look like (design §2 #9, recorded, never refused): a few signatures, else text or not.</summary>
    internal static string? Sniff(ReadOnlySpan<byte> body)
    {
        if (body.IsEmpty) return null;
        if (body.StartsWith("%PDF-"u8)) return "application/pdf";
        if (body.StartsWith((ReadOnlySpan<byte>)[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
        if (body.StartsWith((ReadOnlySpan<byte>)[0xff, 0xd8, 0xff])) return "image/jpeg";
        if (body.StartsWith("GIF87a"u8) || body.StartsWith("GIF89a"u8)) return "image/gif";
        if (body.Length >= 12 && body.StartsWith("RIFF"u8) && body[8..12].SequenceEqual("WEBP"u8)) return "image/webp";
        if (body.StartsWith((ReadOnlySpan<byte>)[0x50, 0x4b, 0x03, 0x04])) return "application/zip";
        if (body.StartsWith((ReadOnlySpan<byte>)[0x1f, 0x8b])) return "application/gzip";
        if (body.Contains((byte)0) || !Utf8.IsValid(body)) return "application/octet-stream";

        var text = Encoding.UTF8.GetString(body[..Math.Min(body.Length, 512)]).TrimStart('﻿', ' ', '\t', '\r', '\n');
        if (text.StartsWith('{') || text.StartsWith('[')) return "application/json";
        if (text.StartsWith("<!doctype html", StringComparison.OrdinalIgnoreCase) || text.StartsWith("<html", StringComparison.OrdinalIgnoreCase)) return "text/html";
        if (text.StartsWith("<svg", StringComparison.Ordinal)) return "image/svg+xml";
        if (text.StartsWith("<?xml", StringComparison.Ordinal)) return "application/xml";
        return "text/plain";
    }

    /// <summary>The settings form for <paramref name="url"/>'s host, filled in (design §6.2), with its first path segment as
    /// the suggested prefix; with <paramref name="app"/> (<c>key-…</c>, <c>app-…</c>), the window that allows that app too.</summary>
    private string AllowLink(Uri url, string? app = null)
    {
        // A prefix only for a path with more below its first segment: "/fixed.csv/" would never match "/fixed.csv", and
        // the fetch the link was for would be refused again with the same link.
        var segment = url.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        if (segment?.Length > MaxSuggestedSegment || (segment is not null && !url.AbsolutePath.StartsWith($"/{segment}/", StringComparison.Ordinal))) segment = null;
        return $"{Origin()}/settings/fetching?" + (app is null ? "" : $"app={app}&") + $"add={Uri.EscapeDataString(HostOf(url))}"
            + (segment is null ? "" : $"&path={Uri.EscapeDataString($"/{segment}/")}");
    }

    private string Origin() =>
        context.HttpContext is { } c ? OAuthUrls.Origin(c, options.Value.PublicUrl) : options.Value.PublicUrl?.TrimEnd('/') ?? "";

    /// <summary>The host as a site names it: with its port unless that is 443.</summary>
    private static string HostOf(Uri url) => url.IsDefaultPort ? url.IdnHost : $"{url.IdnHost}:{url.Port}";
}

/// <summary>
/// How much is fetched (design §8.3): per person at most <see cref="CurlOptions.PerHour"/> fetches in any hour (a sliding
/// window: each fetch counts for the hour after it started) and <see cref="CurlOptions.PerUser"/> at once; on the server
/// <see cref="CurlOptions.Server"/> at once. Beyond, a fetch is refused at once rather than queued: an agent can try again.
/// An agent's requests to external sources count in an instance of their own (<see cref="Wikipedia.WikipediaArticles.Limits"/>).
/// </summary>
public sealed class FetchLimits(IOptions<KumbuOptions> options, TimeProvider time)
{
    private static readonly TimeSpan Hour = TimeSpan.FromHours(1);

    private readonly Lock _lock = new();
    private readonly Dictionary<string, Person> _people = new(StringComparer.Ordinal);
    private int _running;

    private sealed class Person
    {
        public Queue<DateTimeOffset> Started { get; } = new();

        public int Running { get; set; }
    }

    /// <summary>Null when the fetch, of <paramref name="requests"/> requests made one after another, may start (then
    /// <see cref="Leave"/> follows); else why not, as a sentence for the command's prefix. One whose requests are counted
    /// as they are sent (<see cref="TryCount"/>, <paramref name="requests"/> 0) starts only while one more fits; one
    /// <paramref name="counted"/> already, with an earlier fetch of the same request of hers, whatever the hour holds.</summary>
    public string? TryEnter(string userId, int requests = 1, bool counted = false)
    {
        var curl = options.Value.Curl;
        var now = time.GetUtcNow();
        lock (_lock)
        {
            if (!_people.TryGetValue(userId, out var person)) _people[userId] = person = new Person();
            while (person.Started.Count > 0 && now - person.Started.Peek() >= Hour) person.Started.Dequeue();
            if (!counted && person.Started.Count + Math.Max(requests, 1) > curl.PerHour) return Hourly(curl);

            if (person.Running >= curl.PerUser)
            {
                return $"{curl.PerUser} of your fetches are running, the most this server runs at once for one person; try again when one has finished";
            }

            if (_running >= curl.Server) return "the server is fetching for too many people at once; try again in a moment";
            for (var i = 0; i < requests; i++) person.Started.Enqueue(now);
            person.Running++;
            _running++;
            return null;
        }
    }

    /// <summary>One more request of a fetch that has entered (<see cref="TryEnter"/>), counted as it is sent, for a fetch
    /// whose requests depend on the answers: null when it may be sent, else why not.</summary>
    public string? TryCount(string userId)
    {
        var curl = options.Value.Curl;
        var now = time.GetUtcNow();
        lock (_lock)
        {
            var started = _people[userId].Started;
            while (started.Count > 0 && now - started.Peek() >= Hour) started.Dequeue();
            if (started.Count >= curl.PerHour) return Hourly(curl);
            started.Enqueue(now);
            return null;
        }
    }

    private static string Hourly(CurlOptions curl) => $"you've fetched {curl.PerHour} times in the last hour, the most this server allows; try again later";

    public void Leave(string userId)
    {
        lock (_lock)
        {
            _running--;
            _people[userId].Running--;
        }
    }
}
