// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Auth;

/// <summary>Marks an endpoint the web app calls in the background (the open note's version, the open board, the
/// socket's ticket): with a session, it never counts as the session's use, so the idle timeout still ends a session
/// left alone. A request elsewhere counts only when it is a person's: see <see cref="SessionUse"/>.</summary>
public sealed class BackgroundMetadata
{
    public static readonly BackgroundMetadata Instance = new();
}

/// <summary>
/// The web app's word on which requests a person made: only those count as a session's use, which keeps the session
/// and its password window going. A write from Kumbu²'s own pages is a person's unless the app sends it as its own
/// (<see cref="BackgroundHeader"/>);
/// a read only when the app marks it (<see cref="UseHeader"/>, on a request that starts shortly after the person's
/// own input in the tab) or the browser says a person started the navigation (<c>Sec-Fetch-User: ?1</c>, which no
/// script can set). The app's refetches on reconnect, on focus or on an interval carry neither.
/// </summary>
public static class SessionUse
{
    public const string UseHeader = "Kumbu-Use";
    public const string BackgroundHeader = "Kumbu-Background";
}

/// <summary>
/// Resolves every request that needs one to a <see cref="RequestCaller"/>: a bearer key (the dev token when
/// configured, or an API key) or, under <c>/api</c> only, the session cookie; on a connection's URL only that
/// connection's access tokens. Which requests need one
/// fails closed:
/// <list type="bullet">
/// <item>every matched endpoint, unless it is marked <c>AllowAnonymous()</c> (<c>/healthz</c>,
/// <c>/api/openapi.json</c>, <c>POST /api/session</c>, <c>POST /api/join</c>, <c>POST /api/invitations/peek</c>,
/// <c>POST /api/recover</c>, the access request endpoints <c>/api/access-requests</c>),
/// so a path spelled differently but routed to <c>MapMcp</c> is still guarded;</item>
/// <item>every path under <c>/mcp</c> or <c>/api</c> (case-insensitively: endpoint routing matches literal
/// segments case-insensitively, so <c>/MCP</c> reaches <c>MapMcp("/mcp")</c>), also without an endpoint, unless an
/// anonymous endpoint is mapped there itself (an anonymous fallback doesn't count).</item>
/// </list>
/// Everything else (the web app's static files, later) is anonymous. A connection's URL, <c>/mcp/c/{id}</c>, everything
/// under <c>/dav</c> and an agent's upload, <c>PUT /api/agent-upload/{token}</c>, are answered before all that
/// (<see cref="ConnectionUrlAsync"/>, <see cref="DavAsync"/>, <see cref="AgentUploadAsync"/>).
/// Runs after routing and before the MCP SDK sees the request; never logs a key, a share's password, an upload token or a cookie.
/// </summary>
public sealed class CallerMiddleware(
    RequestDelegate next, IOptions<KumbuOptions> options, Sessions sessions, ApiKeys apiKeys, VaultCatalog catalog, WrongKeyLimiter wrongKeys,
    Connections connections, OAuthTokens tokens, Rekeying rekeying, DavShares davShares, Api.UploadTickets uploads, IHostEnvironment environment,
    MirrorSlots mirrors, ILogger<CallerMiddleware> log)
{
    /// <summary>With <c>__Host-</c>, a sibling subdomain can't set it for this host (L10-04).</summary>
    public const string SessionCookie = "__Host-kumbu_session";

    /// <summary>What <c>/api</c> answers, with a 401, a request without a caller: also a session ended meanwhile.</summary>
    internal const string SignInSentence = "Sign in, or send an API key.";

    /// <summary>What <c>/mcp</c> answers a paired device's key.</summary>
    internal const string DeviceOnMcp = "This key belongs to a paired device, not to an agent. Make a key for the agent in Settings.";

    /// <summary>What <c>/dav</c> answers without a share's credentials (WebDAV design §3.3). Not ASCII: Kestrel sends this
    /// header in ISO-8859-1 (Program.cs).</summary>
    public const string DavChallenge = "Basic realm=\"Kumbu²\", charset=\"UTF-8\"";

    private const string Scheme = "Bearer ";

    private const string BasicScheme = "Basic ";

    /// <summary>For a Basic header's credentials: bytes that aren't UTF-8 make the header malformed.</summary>
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    private readonly string? _devToken = string.IsNullOrEmpty(options.Value.DevToken) ? null : options.Value.DevToken;

    /// <summary>What a late save's <c>Origin</c> must be, as <see cref="Api.Security.UseCallerRules"/> checks after this.</summary>
    private readonly string? _ownOrigin = Api.Security.OwnOrigin(options.Value.PublicUrl);

    private readonly byte[]? _devTokenHash = string.IsNullOrEmpty(options.Value.DevToken) ? null : Hash(options.Value.DevToken);

    public async Task InvokeAsync(HttpContext context)
    {
        if (ConnectionIdSegment(context) is { } segment)
        {
            await ConnectionUrlAsync(context, segment);
            return;
        }

        if (IsUnder(context, "/dav"))
        {
            await DavAsync(context);
            return;
        }

        if (context.Request.Path.StartsWithSegments(AgentUploadPrefix, StringComparison.OrdinalIgnoreCase, out var token) && (HttpMethods.IsPut(context.Request.Method) || (!context.Request.IsHttps && !environment.IsDevelopment())))
        {
            await AgentUploadAsync(context, token.Value is { Length: > 0 } t ? t[1..] : "");
            return;
        }

        if (!NeedsCaller(context))
        {
            await next(context);
            return;
        }

        var header = context.Request.Headers.Authorization.ToString();
        RequestCaller? caller = null;
        if (header.StartsWith(Scheme, StringComparison.OrdinalIgnoreCase))
        {
            var ip = WrongKeyLimiter.Partition(context.Connection.RemoteIpAddress);
            if (wrongKeys.TryReserve(ip) is { } retryAfter)
            {
                await TooManyAsync(context, retryAfter);
                return;
            }

            try
            {
                caller = await ResolveBearerAsync(header[Scheme.Length..], context.RequestAborted);
            }
            catch (VaultBusyException e)
            {
                // A known key whose vault can't be opened just now: not a wrong key, and not a fault.
                wrongKeys.Release(ip);
                await BusyAsync(context, e);
                return;
            }
            catch
            {
                // MongoDB unreachable or the request aborted: not a wrong key.
                wrongKeys.Release(ip);
                throw;
            }

            if (caller is null) wrongKeys.Failed(ip);
            else wrongKeys.Release(ip);

            // Only agents speak MCP, and a device's key counts as its person: here it would write past her approval (ADR 0208).
            if (caller?.Credential is ApiKeyCredential { Device: true } && IsUnder(context, "/mcp"))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                await context.Response.WriteAsJsonAsync(new ApiError(DeviceOnMcp));
                return;
            }
        }
        else if (IsUnder(context, "/api"))
        {
            // Only the web app's API takes the cookie. MCP clients send bearer keys; a cookie on /mcp would let a
            // page on a sibling subdomain (same site, so SameSite=Strict doesn't stop it) post a blind no-cors
            // tools/call with the user's session.
            if (context.Request.Cookies.TryGetValue(SessionCookie, out var secret)
                && await sessions.ResolveAsync(secret, context.RequestAborted, touch: CountsAsUse(context))
                    is var (user, userKey, readAt, windowOpen, discreet))
            {
                if (await LateSaveAsync(context, secret, user.Id, userKey, discreet) is { } taken)
                {
                    // From the take on, a late save that doesn't succeed puts the marker back, whatever fails.
                    await LateSaveRequestAsync(context, secret, taken, () =>
                    {
                        context.Features.Set(RequestCaller.ForSession(user, userKey, readAt, windowOpen, catalog, discreet, log, taken.VaultId));
                        rekeying.ResumeOnce(user, userKey);
                        return next(context);
                    });
                    return;
                }

                caller = RequestCaller.ForSession(user, userKey, readAt, windowOpen, catalog, discreet, log);
                // A remembered session may see no sign-in for 30 days, so its first request in this process resumes
                // what a sign-in would.
                rekeying.ResumeOnce(user, userKey);
            }
        }

        if (caller is null)
        {
            if (await MirrorGoneAsync(context))
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                var gone = ApiErrors.MirrorGone(StatusCodes.Status401Unauthorized);
                await context.Response.WriteAsJsonAsync(new ApiError(gone.Message, Code: gone.Code));
                return;
            }

            await UnauthorisedAsync(context);
            return;
        }

        context.Features.Set(caller);
        await next(context);
    }

    /// <summary>
    /// Whether a request without a caller hands in, in <see cref="ApiErrors.MirrorHeader"/>, the token of a mirror slot
    /// that no longer exists (removed, the account deleted, its key rotated): its 401 then tells the browser to purge its
    /// offline copy (offline mode design §4.4), where a session that merely ended keeps it until the next sign-in. Only
    /// on <c>/api</c> without a bearer key, and a malformed token is no signal.
    /// </summary>
    private async Task<bool> MirrorGoneAsync(HttpContext context)
    {
        if (!IsUnder(context, "/api") || context.Request.Headers.Authorization.Count > 0) return false;
        var header = context.Request.Headers[ApiErrors.MirrorHeader];
        return header.Count == 1 && MirrorSlots.DecodeToken(header[0]) is { } token && !await mirrors.ExistsAsync(token, context.RequestAborted);
    }

    /// <summary>
    /// A late save, its marker taken: <paramref name="run"/> builds its caller and runs it. If it doesn't succeed (a
    /// conflict, say, or a fault) the marker goes back for one more try (ruling 10), before the answer starts, so a
    /// retry made at once finds it.
    /// </summary>
    private async Task LateSaveRequestAsync(HttpContext context, string secret, (string VaultId, byte[] Marker, DateTime RevealUntil) taken, Func<Task> run)
    {
        var putBack = false;
        async Task PutBackAsync()
        {
            if (putBack) return;
            putBack = true;
            try
            {
                await sessions.PutBackLateSaveAsync(secret, taken.Marker, taken.RevealUntil, CancellationToken.None);
            }
            catch (Exception e)
            {
                // Not to hide what failed the save; the tab's next try then finds no marker.
                log.LogWarning("A late save's marker could not be put back: {Reason}", e.GetType().Name);
            }
        }

        context.Response.OnStarting(() => context.Response.StatusCode is >= 200 and < 300 ? Task.CompletedTask : PutBackAsync());
        var saved = false;
        try
        {
            await run();
            saved = context.Response.StatusCode is >= 200 and < 300;
        }
        finally
        {
            if (!saved) await PutBackAsync();
        }
    }

    /// <summary>
    /// The late save of discreet vaults design, Decision 12: a session whose timed reveal ended less than
    /// <see cref="Api.LateSave.Grace"/> ago, whose marker names exactly the note this <c>PUT /api/notes/{vault}/{**path}</c>
    /// (<see cref="Api.LateSaveMetadata"/>) writes, takes the marker (atomically, so only one request does) and answers the
    /// vault's id, which this request's credential then opens too, with what to put back. Null for every other request,
    /// which goes on unchanged; a marker met past its grace goes.
    /// </summary>
    private async Task<(string VaultId, byte[] Marker, DateTime RevealUntil)?> LateSaveAsync(
        HttpContext context, string secret, string userId, byte[] userKey, SessionDiscreet discreet)
    {
        if (discreet is not { Revealed: false, LateSave: { } sealedMarker, RevealUntil: { } until }) return null;
        if (sessions.Now >= until + Api.LateSave.Grace)
        {
            await sessions.ForgetLateSaveAsync(secret, sealedMarker, context.RequestAborted);
            return null;
        }

        // A forged request (from a sibling subdomain, which SameSite=Strict lets through) is refused after this; it
        // mustn't take the marker first, or the put-back would spend the tab's one more try.
        if (context.GetEndpoint()?.Metadata.GetMetadata<Api.LateSaveMetadata>() is null || !Api.Security.FromOwnPages(context, _ownOrigin)) return null;
        if (context.Request.RouteValues["vault"] is not string vault
            || Api.LateSave.Of(vault, context.Request.RouteValues["path"] as string) is not { } note
            || Sessions.SubjectOf(secret) is not { } subject
            || Api.LateSave.Open(userId, userKey, subject, sealedMarker) is not { } marker
            || marker.Name != note.Vault || marker.Path != note.Path)
        {
            return null;
        }

        return await sessions.TakeLateSaveAsync(secret, sealedMarker, until, context.RequestAborted) ? (marker.VaultId, sealedMarker, until) : null;
    }

    /// <summary>The third segment of <c>/mcp/c/{id}…</c> (the prefix case-insensitive, as routing is), else null.</summary>
    private static string? ConnectionIdSegment(HttpContext context)
    {
        var path = context.Request.Path;
        if (!path.StartsWithSegments("/mcp/c", StringComparison.OrdinalIgnoreCase, out var rest)) return null;
        var segments = rest.Value!.Split('/', 3, StringSplitOptions.RemoveEmptyEntries);
        return segments.Length == 0 ? null : segments[0];
    }

    /// <summary>
    /// A connection's own URL takes only its access tokens (spec §4): API keys, the dev token and the cookie are not
    /// resolved here, so a credential for <c>/mcp</c> opens nothing on it, and an access token is resolved nowhere
    /// else. An id that is no connection's is a 404 (Ruling 18), like its metadata URL; a known one, in any state,
    /// answers a request without a valid token with a 401 and the challenge that leads an app to the metadata. An
    /// access token is looked up under the wrong-key limit; one that is known but no longer valid here (expired,
    /// another connection's, revoked meanwhile) isn't a guess and gives its permit back (Ruling 12), an unknown one
    /// uses it up. Any other bearer is refused without a lookup.
    /// </summary>
    private async Task ConnectionUrlAsync(HttpContext context, string id)
    {
        if (!OAuthUrls.IsConnectionId(id) || await connections.FindAsync(id, context.RequestAborted) is null)
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            await context.Response.WriteAsJsonAsync(new { error = "Not found." });
            return;
        }

        var header = context.Request.Headers.Authorization.ToString();
        var bearer = header.StartsWith(Scheme, StringComparison.OrdinalIgnoreCase) ? header[Scheme.Length..] : null;
        if (bearer is not null && bearer.StartsWith(OAuthTokens.AccessPrefix, StringComparison.Ordinal))
        {
            var ip = WrongKeyLimiter.Partition(context.Connection.RemoteIpAddress);
            if (wrongKeys.TryReserve(ip) is { } retryAfter)
            {
                await TooManyAsync(context, retryAfter);
                return;
            }

            RequestCaller? caller;
            bool known;
            try
            {
                (caller, known) = await ResolveAccessAsync(context, bearer, id);
            }
            catch (VaultBusyException e)
            {
                wrongKeys.Release(ip);
                await BusyAsync(context, e);
                return;
            }
            catch
            {
                // MongoDB unreachable or the request aborted: not a wrong key.
                wrongKeys.Release(ip);
                throw;
            }

            if (known) wrongKeys.Release(ip);
            else wrongKeys.Failed(ip);
            if (caller is not null)
            {
                context.Features.Set(caller);
                await next(context);
                return;
            }
        }

        var challenge = $"Bearer resource_metadata=\"{OAuthUrls.ResourceMetadata(OAuthUrls.Origin(context, options.Value.PublicUrl), id)}\", scope=\"{OAuthScopes.Challenge}\"";
        if (bearer is not null) challenge += ", error=\"invalid_token\"";
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        context.Response.Headers.WWWAuthenticate = challenge;
    }

    /// <summary>A connection's access token on its own URL: the caller, or null, and whether the token was known at all
    /// (known but no longer valid there, or opening no vault).</summary>
    private async Task<(RequestCaller? Caller, bool Known)> ResolveAccessAsync(HttpContext context, string bearer, string connectionId)
    {
        var origin = OAuthUrls.Origin(context, options.Value.PublicUrl);
        var resolution = await tokens.ResolveAccessAsync(bearer, connectionId, OAuthUrls.Resource(origin, connectionId), context.RequestAborted);
        return (resolution.Connection is { } connection ? await RequestCaller.ForConnectionAsync(connection, bearer, catalog, context.RequestAborted) : null, resolution.Known);
    }

    private const string AgentUploadPrefix = "/api/agent-upload";

    /// <summary>
    /// <c>PUT /api/agent-upload/{token}</c> (binary upload design): the token alone authorises; no cookie and no
    /// <c>Authorization</c> header is read. Only over HTTPS outside Development, as for <c>/dav</c>; a token sent in the
    /// clear is spent all the same, by any method, as whoever saw it on the way could use it. The ticket is taken out of the store under
    /// the wrong-key limit, an unknown, used or expired one counting as a wrong key, and its credential then resolved as
    /// the same credential in a bearer header (on <c>/mcp</c>) or on its connection's URL is: its slots opened afresh,
    /// revocation, expiry, user, membership and right all checked by that code. The ticket's copy of the credential is
    /// zeroed as soon as that is done, whatever its outcome. Every refusal says to ask for a new URL.
    /// </summary>
    private async Task AgentUploadAsync(HttpContext context, string token)
    {
        if (!context.Request.IsHttps && !environment.IsDevelopment())
        {
            // Before the wrong-key limit: a URL seen in the clear is spent even when rate-limited, and the answer is the same whether the token exists, so a guess learns nothing.
            if (uploads.Take(token) is { } spent) uploads.Zero(spent);
            await AskAgainAsync(context, StatusCodes.Status403Forbidden, "Uploads need HTTPS; this URL was sent in the clear and is spent.");
            return;
        }

        var ip = WrongKeyLimiter.Partition(context.Connection.RemoteIpAddress);
        if (wrongKeys.TryReserve(ip) is { } retryAfter)
        {
            await TooManyAsync(context, retryAfter);
            return;
        }

        if (uploads.Take(token) is not { } ticket)
        {
            wrongKeys.Failed(ip);
            await AskAgainAsync(context, StatusCodes.Status401Unauthorized, "This upload URL is unknown, used or expired.");
            return;
        }

        // A ticket found isn't a guess, whatever its credential resolves to now.
        wrongKeys.Release(ip);
        RequestCaller? caller;
        try
        {
            var bearer = Encoding.UTF8.GetString(ticket.Bearer);
            caller = ticket.ConnectionId is { } id ? (await ResolveAccessAsync(context, bearer, id)).Caller : await ResolveBearerAsync(bearer, context.RequestAborted);
        }
        catch (VaultBusyException e)
        {
            // The ticket is spent: 503 with Retry-After, but the agent asks for a new URL rather than retrying this one.
            context.Response.Headers.RetryAfter = ((int)Api.ApiErrors.BusyRetryAfter.TotalSeconds).ToString(System.Globalization.CultureInfo.InvariantCulture);
            await AskAgainAsync(context, StatusCodes.Status503ServiceUnavailable, e.Message);
            return;
        }
        finally
        {
            uploads.Zero(ticket);
        }

        if (caller is null)
        {
            await AskAgainAsync(context, StatusCodes.Status403Forbidden, "The key or connection this upload URL was made for no longer opens anything (revoked, expired or re-encrypted).");
            return;
        }

        context.Features.Set(caller);
        context.Features.Set(ticket);
        await next(context);
    }

    private static Task AskAgainAsync(HttpContext context, int status, string sentence)
    {
        context.Response.StatusCode = status;
        return context.Response.WriteAsJsonAsync(new Api.ApiError($"{sentence} {Api.AgentUploadApi.AskAgain}"));
    }

    /// <summary>
    /// Everything under <c>/dav</c> (WebDAV design §3.3): a WebDAV share's username and password in HTTP Basic, nothing
    /// else (no bearer, no cookie), and only over HTTPS outside Development (after the forwarded headers, when the proxy
    /// is trusted). <c>OPTIONS</c> goes on without a caller: Windows asks before it authenticates, and the answer is the
    /// same on every path, so it tells nothing of which vaults exist. A password is checked under the wrong-key limit as
    /// a bearer key is; a share whose username and password match but that is refused (revoked, expired, its user
    /// inactive, or opening no vault) isn't a guess and gives its permit back. No response here is cached by a shared
    /// cache or sets a cookie.
    /// </summary>
    private async Task DavAsync(HttpContext context)
    {
        var response = context.Response;
        response.Headers.CacheControl = "private";
        response.OnStarting(() =>
        {
            response.Headers.Remove(Microsoft.Net.Http.Headers.HeaderNames.SetCookie);
            return Task.CompletedTask;
        });

        if (!options.Value.Dav.Enabled)
        {
            response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }

        if (!context.Request.IsHttps && !environment.IsDevelopment())
        {
            response.StatusCode = StatusCodes.Status403Forbidden;
            response.ContentType = "text/plain; charset=utf-8";
            await response.WriteAsync("WebDAV needs HTTPS.");
            return;
        }

        if (HttpMethods.IsOptions(context.Request.Method))
        {
            await next(context);
            return;
        }

        if (BasicCredentials(context.Request.Headers.Authorization.ToString()) is not var (username, password))
        {
            DavUnauthorised(context);
            return;
        }

        var ip = WrongKeyLimiter.Partition(context.Connection.RemoteIpAddress);
        if (wrongKeys.TryReserve(ip) is { } retryAfter)
        {
            await TooManyAsync(context, retryAfter);
            return;
        }

        RequestCaller? caller = null;
        DavShareResolution resolution;
        try
        {
            resolution = await davShares.ResolveAsync(username, password, context.RequestAborted);
            if (resolution.Share is { } share)
            {
                caller = await RequestCaller.ForDavShareAsync(share, DavTokens.Normalise(password)!, catalog, context.RequestAborted);
            }
        }
        catch (VaultBusyException e)
        {
            // A known share whose vault can't be opened just now: not a wrong password, and not a fault.
            wrongKeys.Release(ip);
            await BusyAsync(context, e);
            return;
        }
        catch
        {
            // MongoDB unreachable or the request aborted: not a wrong password.
            wrongKeys.Release(ip);
            throw;
        }

        // A right username and password that open nothing are refused, but weren't guessed.
        if (resolution.Share is not null || resolution.Known) wrongKeys.Release(ip);
        else wrongKeys.Failed(ip);
        if (caller is null)
        {
            DavUnauthorised(context);
            return;
        }

        context.Features.Set(caller);
        await next(context);
    }

    /// <summary>The username and password of an HTTP Basic header (RFC 7617: base64 of UTF-8 <c>username:password</c>,
    /// split at the first colon), or null for any other header or a malformed one.</summary>
    private static (string Username, string Password)? BasicCredentials(string header)
    {
        if (!header.StartsWith(BasicScheme, StringComparison.OrdinalIgnoreCase)) return null;
        var encoded = header[BasicScheme.Length..].Trim();
        var bytes = new byte[encoded.Length];
        if (!Convert.TryFromBase64String(encoded, bytes, out var length)) return null;
        string text;
        try
        {
            text = StrictUtf8.GetString(bytes, 0, length);
        }
        catch (DecoderFallbackException)
        {
            return null;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(bytes);
        }

        var colon = text.IndexOf(':', StringComparison.Ordinal);
        return colon <= 0 ? null : (text[..colon], text[(colon + 1)..]);
    }

    private static void DavUnauthorised(HttpContext context)
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        context.Response.Headers.WWWAuthenticate = DavChallenge;
    }

    /// <summary>Whether a session's request is a person's (<see cref="SessionUse"/>): a write only from Kumbu²'s own
    /// pages, as only those may write (<see cref="Api.Security.UseCallerRules"/>, which refuses the others later on).</summary>
    private bool CountsAsUse(HttpContext context)
    {
        var request = context.Request;
        if (context.GetEndpoint()?.Metadata.GetMetadata<BackgroundMetadata>() is not null || request.Headers.ContainsKey(SessionUse.BackgroundHeader))
            return false;
        var safe = HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method) || HttpMethods.IsOptions(request.Method);
        return (!safe && Api.Security.FromOwnPages(context, _ownOrigin)) || request.Headers[SessionUse.UseHeader] == "1" || request.Headers["Sec-Fetch-User"] == "?1";
    }

    private static bool NeedsCaller(HttpContext context)
    {
        var endpoint = context.GetEndpoint();
        var anonymous = endpoint?.Metadata.GetMetadata<IAllowAnonymous>() is not null;
        foreach (var prefix in GuardedPrefixes)
        {
            // Under /mcp and /api only an endpoint mapped there may be anonymous. An anonymous fallback (the web
            // app's MapFallbackToFile) matches unmapped /api and /mcp paths too, and must not answer them.
            if (IsUnder(context, "/" + prefix)) return !(anonymous && IsMappedUnder(endpoint!, prefix));
        }

        return endpoint is not null && !anonymous;
    }

    private static readonly string[] GuardedPrefixes = ["mcp", "api"];

    /// <summary>A route of its own under <paramref name="prefix"/>: its first segment is that literal, and it
    /// isn't a fallback (MapFallback gives its endpoints the last order, int.MaxValue).</summary>
    private static bool IsMappedUnder(Endpoint endpoint, string prefix) =>
        endpoint is RouteEndpoint { Order: < int.MaxValue } route
        && route.RoutePattern.PathSegments is [{ IsSimple: true, Parts: [Microsoft.AspNetCore.Routing.Patterns.RoutePatternLiteralPart literal] }, ..]
        && literal.Content.Equals(prefix, StringComparison.OrdinalIgnoreCase);

    private static bool IsUnder(HttpContext context, string prefix) =>
        context.Request.Path.StartsWithSegments(prefix, StringComparison.OrdinalIgnoreCase);

    private async Task<RequestCaller?> ResolveBearerAsync(string presented, CancellationToken ct)
    {
        // Hashes of equal length, so that a key of the wrong length takes as long to refuse as one of the right length.
        if (_devToken is not null && CryptographicOperations.FixedTimeEquals(Hash(presented), _devTokenHash))
        {
            return RequestCaller.ForDevToken(_devToken, catalog);
        }

        if (ApiKeys.LooksLikeKey(presented) && await apiKeys.ResolveAsync(presented, ct) is { } key)
        {
            return await RequestCaller.ForApiKeyAsync(key, presented, catalog, ct);
        }

        return null;
    }

    private static byte[] Hash(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));

    private static Task UnauthorisedAsync(HttpContext context)
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        if (IsUnder(context, "/api")) return context.Response.WriteAsJsonAsync(new { error = SignInSentence });
        context.Response.Headers.WWWAuthenticate = "Bearer";
        return Task.CompletedTask;
    }

    /// <summary>A vault of the caller is being or was just re-encrypted (<see cref="VaultBusyException"/>): 503 with
    /// <c>Retry-After</c>, as <see cref="Api.ApiErrors"/> answers it behind the endpoints.</summary>
    private static Task BusyAsync(HttpContext context, VaultBusyException e)
    {
        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        context.Response.Headers.RetryAfter = ((int)Api.ApiErrors.BusyRetryAfter.TotalSeconds).ToString(System.Globalization.CultureInfo.InvariantCulture);
        return IsUnder(context, "/api") ? context.Response.WriteAsJsonAsync(new Api.ApiError(e.Message)) : Task.CompletedTask;
    }

    private static Task TooManyAsync(HttpContext context, TimeSpan retryAfter)
    {
        context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        context.Response.Headers.RetryAfter = ((int)Math.Ceiling(Math.Max(1, retryAfter.TotalSeconds))).ToString(System.Globalization.CultureInfo.InvariantCulture);
        return IsUnder(context, "/api")
            ? context.Response.WriteAsJsonAsync(new { error = "Too many wrong keys from this address; try again later." })
            : Task.CompletedTask;
    }
}
