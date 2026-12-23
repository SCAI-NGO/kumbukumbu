// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Threading.RateLimiting;
using Kumbu.Server.Auth;
using Kumbu.Server.Publishing;

namespace Kumbu.Server.Api;

/// <summary>Marks the endpoints only a signed-in session may call: account, key management and admin.</summary>
public sealed class SessionOnlyMetadata
{
    public static readonly SessionOnlyMetadata Instance = new();
}

/// <summary>Marks an endpoint that creates a credential, widens what one reaches, or takes vault data out in bulk: a
/// remembered session needs its normal window open (keep-me-signed-in design).</summary>
public sealed class PasswordWindowMetadata
{
    public static readonly PasswordWindowMetadata Instance = new();
}

/// <summary>Marks an endpoint a session may call while it must still set up a second factor (<c>KUMBU_REQUIRE_TWO_FACTOR</c>,
/// ADR 0135): its own session, the password window and the second factor's setup.</summary>
public sealed class TwoFactorSetupMetadata
{
    public static readonly TwoFactorSetupMetadata Instance = new();
}

/// <summary>Marks an anonymous endpoint that carries its own secret and no ambient credential (pairing's redeem):
/// the Origin check, which guards cookies against forged requests, doesn't apply to it.</summary>
public sealed class OriginExemptMetadata
{
    public static readonly OriginExemptMetadata Instance = new();
}

/// <summary>Marks an endpoint whose answers the app's own pages may load into a frame (the gallery's ZIP download,
/// posted into a hidden frame so that an error can be read there instead of replacing the app): its responses get
/// <c>frame-ancestors 'self'</c> instead of <c>'none'</c>. Only the same origin can frame them, so no other site can
/// lay them under its own page.</summary>
public sealed class SameOriginFramesMetadata
{
    public static readonly SameOriginFramesMetadata Instance = new();
}

/// <summary>Marks an endpoint that serves an attachment's bytes: its responses get <see cref="Security.FileContentPolicy"/>
/// instead of the app's policy, so a file opened in a tab of its own runs nothing at the app's origin.</summary>
public sealed class FileContentMetadata
{
    public static readonly FileContentMetadata Instance = new();
}

/// <summary>The HTTP-level protections of the server: security headers, the Origin check, session-only endpoints and
/// the password window.</summary>
public static class Security
{
    /// <summary>
    /// Only the app's own scripts, styles, images and connections. <c>base-uri</c> and <c>form-action</c> don't fall
    /// back to <c>default-src</c>: no <c>&lt;base&gt;</c> may redirect relative URLs, and forms may only post to the app
    /// (the web app's submit through fetch, but for the gallery's ZIP, a same-origin form post). <c>object-src 'none'</c>
    /// is stricter than the <c>'self'</c> it would inherit: no plug-in content at all. <c>blob:</c> images: the web app shows an attachment
    /// it fetched (with its session) through an object URL. <c>worker-src 'self'</c> is what it would inherit, said
    /// explicitly: the only workers are pdf.js's, the password hash's and the app shell's service worker (<c>/sw.js</c>),
    /// files of the app; no <c>blob:</c> worker, and no WebAssembly (pdf.js runs without it, so no <c>'wasm-unsafe-eval'</c>;
    /// the password hash worker and the Python worker have policies of their own, <see cref="KdfWorkerPolicy"/> and
    /// <see cref="PythonWorkerPolicy"/>). Scripts
    /// never get <c>'unsafe-eval'</c>: nothing in a PDF is compiled into code.
    /// </summary>
    public const string ContentSecurityPolicy =
        "default-src 'self'; img-src 'self' data: blob:; worker-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; " +
        "base-uri 'none'; form-action 'self'; object-src 'none'";

    /// <summary>
    /// For the web app's password hash worker (<c>/assets/kdfWorker-*.js</c>, offline mode design §4.2), the one script
    /// that may compile WebAssembly: Argon2id. A dedicated worker takes the policy of its own script, so the app's page
    /// and every other script keep theirs, which compiles nothing. It loads nothing and connects nowhere.
    /// </summary>
    public const string KdfWorkerPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; form-action 'none'; " +
        "frame-ancestors 'none'; object-src 'none'";

    /// <summary>
    /// For the web app's Python worker (<c>/assets/pythonWorker-*.js</c>) and the Pyodide files it loads (<c>/assets/pyodide-*/</c>),
    /// the second script that may compile WebAssembly (Python preview design §7.1). As for <see cref="KdfWorkerPolicy"/>, a dedicated
    /// worker takes the policy of its own script. <c>connect-src</c> falls back to <c>'none'</c>: no network, the app's origin
    /// included; <c>worker-src 'none'</c> keeps Python from starting one of the app's workers, which have the app's policy.
    /// </summary>
    public const string PythonWorkerPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'; base-uri 'none'; " +
        "form-action 'none'; frame-ancestors 'none'; object-src 'none'";

    /// <summary>Whether <paramref name="path"/> is the password hash worker's: a file directly under <c>/assets</c>, as the build names it.</summary>
    internal static bool IsKdfWorker(PathString path) =>
        path.StartsWithSegments("/assets", StringComparison.Ordinal, out var rest) && rest.Value is { } name
        && name.StartsWith("/kdfWorker-", StringComparison.Ordinal) && name.EndsWith(".js", StringComparison.Ordinal) && name.IndexOf('/', 1) < 0;

    /// <summary>Whether <paramref name="path"/> is the Python worker's script (one segment under <c>/assets</c>) or a file of Pyodide.</summary>
    internal static bool IsPythonWorker(PathString path) =>
        IsPyodideFile(path)
        || (path.StartsWithSegments("/assets", StringComparison.Ordinal, out var rest) && rest.Value is { } name
            && name.StartsWith("/pythonWorker-", StringComparison.Ordinal) && name.EndsWith(".js", StringComparison.Ordinal) && name.IndexOf('/', 1) < 0);

    /// <summary>
    /// Whether <paramref name="path"/> is a file of Pyodide, anywhere below <c>/assets/pyodide-*/</c>. Empty segments
    /// before it count as none (<c>/assets//pyodide-…</c>): the static files serve that path as the same file.
    /// </summary>
    internal static bool IsPyodideFile(PathString path) =>
        path.StartsWithSegments("/assets", StringComparison.Ordinal, out var rest) && rest.Value?.TrimStart('/') is { } name
        && name.StartsWith("pyodide-", StringComparison.Ordinal) && name.IndexOf('/') > 0 && name.IndexOf('/') < name.Length - 1;

    /// <summary>The same, for an endpoint marked <see cref="SameOriginFramesMetadata"/>: only its own origin may frame it.</summary>
    public static readonly string SameOriginFramesPolicy = ContentSecurityPolicy.Replace("frame-ancestors 'none'", "frame-ancestors 'self'", StringComparison.Ordinal);

    /// <summary>
    /// For an attachment's bytes (<see cref="FileContentMetadata"/>): a document of its own origin that may load nothing
    /// and run nothing, and that no page may frame. It applies only when the file is opened as a page; the web app
    /// fetches files and shows them through object URLs, which this policy doesn't reach.
    /// </summary>
    public const string FileContentPolicy = "sandbox; default-src 'none'; frame-ancestors 'none'";

    /// <summary>
    /// For the reader page (publish spec §3.12), which strangers open on the app's origin: only its own scripts, styles,
    /// images and fonts and its own endpoint; nothing inline, nothing evaluated, no form, no frame, no plug-in.
    /// <c>blob:</c> and <c>data:</c> images: the page shows a copy's files through object URLs.
    /// </summary>
    public const string ReaderPagePolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; " +
        "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

    /// <summary>One year, and for the subdomains too; no <c>preload</c>, which can't be undone quickly.</summary>
    public const string StrictTransportSecurity = "max-age=31536000; includeSubDomains";

    private static bool IsLoopbackHost(string host) =>
        host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || host is "127.0.0.1" or "[::1]";

    /// <summary>The app's policy with voice's one host (ADR 0099): its sockets, <c>wss://</c> only, as the app's
    /// <c>connect-src</c>, which otherwise falls back to <c>'self'</c>. Without a host, the policy as it is.</summary>
    public static string WithVoice(string policy, string? voiceHost) =>
        voiceHost is null ? policy : policy.Replace("default-src 'self';", $"default-src 'self'; connect-src 'self' wss://{voiceHost};", StringComparison.Ordinal);

    /// <summary>
    /// The security headers, on every response (API, MCP, static files and errors alike), and
    /// <c>Cache-Control: no-store</c> and <c>X-Kumbu-Version</c> on the API's. Added when the response
    /// starts, so that a handler clearing the response doesn't drop them. HSTS when the public URL is https or the
    /// request came over https as the app sees it: behind a trusted proxy that is <c>X-Forwarded-Proto</c>
    /// (see Program.cs), otherwise the connection itself, except to a loopback host (as ASP.NET's own UseHsts):
    /// pinned there, the browser would force https on every local port for a year. Never on plain http: a browser
    /// ignores it there, and on a plain-http localhost it would pin https for every local port.
    /// </summary>
    public static IApplicationBuilder UseSecurityHeaders(this IApplicationBuilder app, string? publicUrl, Func<CancellationToken, Task<string?>>? voiceHost = null)
    {
        var httpsPublicUrl = publicUrl is not null && publicUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
        return app.Use((context, next) =>
        {
            context.Response.OnStarting(async () =>
            {
                var headers = context.Response.Headers;
                headers.XContentTypeOptions = "nosniff";
                // The reader's paths (publish spec §3.12): no index, no referrer, no cache, the page's or a file's policy.
                var reader = ReaderPaths.Is(context.Request.Path);
                if (reader)
                {
                    headers["X-Robots-Tag"] = "noindex, nofollow";
                    headers["Referrer-Policy"] = "no-referrer";
                    headers.CacheControl = "no-store";
                }
                else
                {
                    headers.TryAdd("Referrer-Policy", "same-origin"); // unless stricter already, as on /oauth/authorize
                }

                // Voice's host is asked only for the two policies that carry it, and per response: the page can switch voice on or off.
                var metadata = context.GetEndpoint()?.Metadata;
                headers.ContentSecurityPolicy = metadata?.GetMetadata<FileContentMetadata>() is not null ? FileContentPolicy
                    : reader ? ReaderPagePolicy
                    : metadata?.GetMetadata<SameOriginFramesMetadata>() is not null ? WithVoice(SameOriginFramesPolicy, await VoiceHostAsync())
                    : IsKdfWorker(context.Request.Path) ? KdfWorkerPolicy
                    : IsPythonWorker(context.Request.Path) ? PythonWorkerPolicy
                    : WithVoice(ContentSecurityPolicy, await VoiceHostAsync());
                if (httpsPublicUrl || (context.Request.IsHttps && !IsLoopbackHost(context.Request.Host.Host))) headers.StrictTransportSecurity = StrictTransportSecurity;
                // API answers are per user and some carry a secret shown once (keys, codes, recovery keys):
                // no browser or proxy cache may keep them.
                // The build version on every API answer (errors and 401s too): the web app reloads into a newer one.
                if (context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase))
                {
                    headers.CacheControl = "no-store";
                    headers["X-Kumbu-Version"] = BuildVersion.Full;
                }

                async Task<string?> VoiceHostAsync() => voiceHost is null ? null : await voiceHost(context.RequestAborted);
            });
            return next(context);
        });
    }

    /// <summary>
    /// After <see cref="CallerMiddleware"/>, for <c>/api</c>:
    /// <list type="bullet">
    /// <item>an endpoint marked <see cref="SessionOnlyMetadata"/> refuses every caller but a session (403): an
    /// API key carries its owner's user and role, but must not manage keys, the account or other users;</item>
    /// <item>a state-changing request (not GET, HEAD, OPTIONS) without a bearer caller, i.e. with a session or to
    /// an anonymous endpoint such as sign-in, needs an <c>Origin</c> equal to <c>Kumbu:PublicUrl</c>, else 403;
    /// a missing <c>Origin</c> is refused too (browsers send it on every such request). This is the CSRF check
    /// behind <c>SameSite=Strict</c>. Bearer callers need none: a page in a browser can't make up their header.
    /// Without a <c>PublicUrl</c> (development, tests) the request's own scheme and host stand in for it, so
    /// only same-origin pages pass; behind a proxy that terminates TLS that would refuse everything, which is
    /// one more reason a public instance sets <c>KUMBU_PUBLIC_URL</c>.</item>
    /// <item>after both, an endpoint marked <see cref="PasswordWindowMetadata"/> refuses a session whose normal window
    /// is closed, and every caller that isn't a session, with a 401 of type <see cref="ApiErrors.PasswordRequired"/>
    /// (<see cref="RequirePasswordWindow"/>): a remembered session reads and writes for 30 days, but makes no new way in
    /// and takes nothing out in bulk without the password lately given. After the Origin check, so a forged request
    /// stays a 403 and can't learn whether the window is open.</item>
    /// <item>while the server requires a second factor (<c>KUMBU_REQUIRE_TWO_FACTOR</c>), a session of someone without one gets
    /// a 403 of type <see cref="ApiErrors.TwoFactorSetupRequired"/> from every endpoint not marked
    /// <see cref="TwoFactorSetupMetadata"/>: until it is set up, the session does nothing else (ADR 0135).</item>
    /// </list>
    /// </summary>
    public static IApplicationBuilder UseCallerRules(this IApplicationBuilder app, string? publicUrl)
    {
        var expected = OwnOrigin(publicUrl);
        return app.Use(async (context, next) =>
        {
            if (!context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase))
            {
                await next(context);
                return;
            }

            var caller = context.Features.Get<RequestCaller>();
            if (context.GetEndpoint()?.Metadata.GetMetadata<SessionOnlyMetadata>() is not null && caller?.Kind != CallerKind.Session)
            {
                await RefuseAsync(context, "This needs a signed-in session: API keys, connected apps and the dev token can't do it.");
                return;
            }

            var exempt = caller is null && context.GetEndpoint()?.Metadata.GetMetadata<OriginExemptMetadata>() is not null;
            if (!IsSafe(context.Request.Method) && (caller?.Kind is null or CallerKind.Session) && !exempt)
            {
                if (!FromOwnPages(context, expected))
                {
                    await RefuseAsync(context, "This request didn't come from Kumbu's own pages.");
                    return;
                }
            }

            if (caller is { Kind: CallerKind.Session, User.TwoFactor: false }
                && context.GetEndpoint()?.Metadata is { } gated
                && gated.GetMetadata<TwoFactorSetupMetadata>() is null
                // The anonymous ones (the version, the legal pages, signing in again) answer whoever asks.
                && gated.GetMetadata<Microsoft.AspNetCore.Authorization.IAllowAnonymous>() is null
                && context.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<KumbuOptions>>().Value.TwoFactor.Required)
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                await context.Response.WriteAsJsonAsync(
                    new ApiError("This server requires two-factor sign-in: set it up first.", ApiErrors.TwoFactorSetupRequired));
                return;
            }

            if (context.GetEndpoint()?.Metadata.GetMetadata<PasswordWindowMetadata>() is not null && !WindowOpen(caller))
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                await context.Response.WriteAsJsonAsync(new ApiError(PasswordRequiredSentence, ApiErrors.PasswordRequired));
                return;
            }

            await next(context);
        });
    }

    /// <summary>The origin of <c>Kumbu:PublicUrl</c>, which <see cref="FromOwnPages"/> expects; null without one.</summary>
    internal static string? OwnOrigin(string? publicUrl) =>
        string.IsNullOrEmpty(publicUrl) ? null : new Uri(publicUrl).GetLeftPart(UriPartial.Authority);

    /// <summary>Whether the request's <c>Origin</c> is <paramref name="expected"/> (<see cref="OwnOrigin"/>), else, without
    /// one, the request's own scheme and host: the Origin check of <see cref="UseCallerRules"/>.</summary>
    internal static bool FromOwnPages(HttpContext context, string? expected) =>
        string.Equals(
            context.Request.Headers.Origin.ToString(), expected ?? $"{context.Request.Scheme}://{context.Request.Host}", StringComparison.OrdinalIgnoreCase);

    private const string PasswordRequiredSentence = "This needs your password again: confirm it with POST /api/session/confirm.";

    private static bool WindowOpen(RequestCaller? caller) => caller is { Kind: CallerKind.Session, PasswordWindowOpen: true };

    /// <summary>
    /// The check of <see cref="PasswordWindowMetadata"/>, inline, for an endpoint of which only one half grants
    /// something: the consent decision's Allow, the admin's activation or role change, an invitation. Throws the same
    /// 401 <see cref="ApiErrors.PasswordRequired"/> unless the caller is a session with its normal window open.
    /// </summary>
    public static void RequirePasswordWindow(RequestCaller caller)
    {
        if (!WindowOpen(caller)) throw new ApiException(StatusCodes.Status401Unauthorized, PasswordRequiredSentence, type: ApiErrors.PasswordRequired);
    }

    private static readonly HashSet<string> CodeDestinations = new(StringComparer.OrdinalIgnoreCase)
        { "script", "worker", "sharedworker", "serviceworker", "audioworklet", "paintworklet" };

    /// <summary>
    /// Refuses a request to <c>/api</c>, <c>/mcp</c> or <c>/dav</c> that a browser sends to load a script or a worker
    /// (<c>Sec-Fetch-Dest</c>), 403: no page of the app does. The Python Worker's policy allows the origin's scripts, so
    /// a module <c>import()</c> from there would be a GET with the session's cookie; no code of a note can reach one,
    /// and this keeps it so should a later Pyodide offer one (audit 0.8.0 L8-07).
    /// </summary>
    public static Task RefuseScriptLoadsAsync(HttpContext context, RequestDelegate next)
    {
        var path = context.Request.Path;
        var api = path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase)
            || path.StartsWithSegments("/mcp", StringComparison.OrdinalIgnoreCase)
            || path.StartsWithSegments("/dav", StringComparison.OrdinalIgnoreCase);
        return api && CodeDestinations.Contains(context.Request.Headers["Sec-Fetch-Dest"].ToString())
            ? RefuseAsync(context, "Kumbu's API isn't a script.")
            : next(context);
    }

    private static bool IsSafe(string method) => HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method);

    private static Task RefuseAsync(HttpContext context, string message)
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return context.Response.WriteAsJsonAsync(new ApiError(message));
    }
}

/// <summary>
/// The rate limits of the account endpoints, in memory (one instance): sign-in 5 per minute per username and
/// 20 per minute per address, join and recovery 5 per minute per address; checking the current password of a
/// password change or of a new recovery key 5 per minute per username (together). Every attempt counts,
/// successful or not: each one costs an Argon2 run, so the limits also bound the memory and CPU a client can make
/// the server spend. Searching earlier versions and reading a vault's activity, 60 per minute per user (together).
/// Fetching an OAuth client's metadata document, 10 per minute per address and 10 per host of its URL. Peeking at an
/// account invitation, 20 per minute per network. Renaming a vault, one's own or one shared with one, 30 per minute
/// per user (together). Asking GitHub for a marketplace, 30 per minute per user.
/// Sliding windows, as in <see cref="WrongKeyLimiter"/>.
/// </summary>
public sealed class AccountLimits : IDisposable
{
    public const int SignInsPerUsername = 5;
    public const int SignInsPerAddress = 20;
    public const int JoinsPerAddress = 5;
    public const int RecoveriesPerAddress = 5;

    /// <summary>Recoveries a minute for one username, from any number of addresses: the second factor's throttle is the
    /// account's real bound, this keeps a burst from many addresses off it in the first place (S10-01).</summary>
    public const int RecoveriesPerUsername = 5;
    public const int RedeemsPerAddress = 10;

    /// <summary>
    /// Wrong pairing codes a minute from one network (<see cref="WrongKeyLimiter.Network"/>) before that network's
    /// redeems are refused: what the whole server allowed before, now for one attacker's network alone.
    /// </summary>
    public const int RedeemFailuresPerNetwork = 100;

    /// <summary>
    /// Wrong pairing codes a minute from everywhere before every redeem is refused: the backstop against a guess spread
    /// over many networks. A code is 40 random bits (2^40 ≈ 1.1·10^12 codes) and works for 10 minutes. Any 10 minutes
    /// touch at most 61 of the window's 10-second segments, and any 6 in a row admit at most a minute's allowance, so
    /// at most 11 × 10,000 = 110,000 wrong codes fall into one code's life, however many networks send them. Each guess
    /// hits a given code with the chance 2^-40, so that code is guessed with a chance of at most 110,000 / 2^40 ≈ 1.0·10^-7,
    /// 1 in 10 million; with K codes open at once (one per user and vault being paired), at most K times that.
    /// Kept up without a pause while one code is always open, the attack would need 2^40 / 10,000 minutes, about 209
    /// years, for one expected hit. Holding off pairing for everyone now takes wrong codes from at least 100 networks.
    /// </summary>
    public const int RedeemFailuresPerServer = 10_000;

    /// <summary>
    /// The reader endpoint's limits (publish spec §3.12), as pairing's redeem: reads of a copy a minute per address,
    /// per network and server-wide, against load; reads of its files likewise, apart, since a note may show many images;
    /// and wrong share codes a minute per network and server-wide. A share code is 160 random bits, so
    /// these bound the work strangers make the server do, not guessing.
    /// </summary>
    public const int ReaderReadsPerAddress = 60;

    /// <summary>Tries of a publication's reader password a minute (ADR 0128), from anywhere, as a username's sign-ins:
    /// each costs an Argon2id run, and an attacker spreading guesses over many addresses gets no more of them.</summary>
    public const int ReaderPasswordsPerPublication = 5;

    public const int ReaderReadsPerNetwork = 600;

    public const int ReaderReadsPerServer = 20_000;

    public const int ReaderFilesPerAddress = 600;

    public const int ReaderFilesPerNetwork = 6_000;

    public const int ReaderFilesPerServer = 100_000;

    public const int ReaderFailuresPerNetwork = 100;

    public const int ReaderFailuresPerServer = 10_000;

    /// <summary>
    /// Each of these requests reads every note in its scope with its history. The web app asks once per search that
    /// rested for 200 ms (with the switch for earlier versions on) and once per page of 50 activity rows, and asks
    /// again for each page shown when the window regains focus; a person stays well under 60 a minute, while a stolen
    /// session gets one whole-vault read a second rather than as many as it can open connections for.
    /// </summary>
    public const int HistoryScansPerUser = 60;

    /// <summary>
    /// Peeks at and acceptances of vault invitations, a minute per account and per network (collab design §4.2, L4).
    /// A secret is 256 random bits, so these bound the work a client makes the server do, not guessing; and there is
    /// no server-wide count, which would let anyone hold off every invitation.
    /// </summary>
    public const int InvitePeeksPerAccount = 20;

    public const int InvitePeeksPerNetwork = 60;

    /// <summary>
    /// Peeks at an account invitation (the join page's), a minute per network: anonymous, so there is no account to
    /// count. A code is 256 random bits, so this bounds the work a stranger makes the server do, not guessing.
    /// </summary>
    public const int AccountInvitationPeeksPerNetwork = 20;

    /// <summary>
    /// Fetches of a client's metadata document that an anonymous <c>/oauth/authorize</c> starts, a minute per address
    /// and per host of the <c>client_id</c> URL: each is a request to an address a stranger picks. A document in the
    /// cache needs no fetch and isn't counted, so a known app keeps working while a host is held back.
    /// </summary>
    public const int MetadataFetchesPerAddress = 10;

    public const int MetadataFetchesPerHost = 10;

    /// <summary>
    /// Anonymous requests to <c>/oauth/authorize</c> that would store a pending request, a minute per network (L10-02):
    /// each keeps up to a few KB in MongoDB for ten minutes. Generous, as claude.ai's users all come from one egress
    /// range (Ruling 12): a person starts one, maybe again; a loop gets 60 a minute.
    /// </summary>
    public const int AuthorizationsPerNetwork = 60;

    /// <summary>
    /// A member's renames of vaults shared with her and an owner's renames of her own vaults, together a minute per user
    /// (spec §1.3; rename spec §1.4): each one is a transaction on her member or user slot. A person renames a vault now
    /// and then; a loop of them gets 30 a minute.
    /// </summary>
    public const int AliasRenamesPerUser = 30;

    /// <summary>
    /// A user's requests that may make the server ask GitHub, a minute per user (skills spec §3.9; Decision 30), since
    /// each may spend the server's GitHub allowance, shared by everyone: every browse, preview and install counts once,
    /// whether its commit, listing or archive is in the cache or not; an update check counts once per repository whose
    /// commit isn't in the cache, and not at all when it asks GitHub nothing.
    /// </summary>
    public const int GitHubFetchesPerUser = 30;

    /// <summary>
    /// Checks of a TensorX key of a person's own, a minute per user (BYOK spec): each sends a request to TensorX with a key
    /// she typed. A person saves a key now and then and retypes a wrong one once or twice; a loop of guesses gets 5 a minute.
    /// </summary>
    public const int EmbeddingsKeyChecksPerUser = 5;

    /// <summary>Voice tokens, a minute per user (voice spec, decision 4): each starts a dictation or a reading on someone's
    /// ElevenLabs account; a person starts a few a minute at most, a stolen session no more.</summary>
    public const int VoiceTokensPerUser = 6;

    /// <summary>AI provider keys checked with their provider per user a minute.</summary>
    public const int AiKeyChecksPerUser = 6;

    /// <summary>Blocks read aloud, a minute per user: a block is a paragraph or so, read in several seconds.</summary>
    public const int VoiceBlocksPerUser = 60;

    /// <summary>Characters read aloud, a minute per user (L10-10): read aloud, a minute holds about 1,000; five times that
    /// lets a person skip ahead, and keeps a loop from spending the operator's ElevenLabs credit at 60 blocks of 1,000.</summary>
    public const int VoiceCharactersPerUser = 5_000;

    /// <summary>
    /// Access requests from the sign-in page, an hour per address and per network (access requests design §3): a person
    /// asks once, maybe again after a typo; a script on one network gets 20 an hour, which the proof of work makes cost
    /// a second or two each. No server-wide count, which would let anyone hold off everyone's requests:
    /// <see cref="Accounts.AccessRequests.MaxOpen"/> bounds what many networks together can leave.
    /// </summary>
    public const int AccessRequestsPerAddress = 5;

    public const int AccessRequestsPerNetwork = 20;

    /// <summary>
    /// Requests of a user's that reach a drive's server (WebDAV drives design §3), a minute per user: connecting, browsing,
    /// counting, adding a drive, changing its folders or its password, and starting a Nextcloud sign-in, failed ones too.
    /// Each sends requests to a host and port she names. The picker browses each folder opened and counts each folder
    /// shown, a count one request here however many folders it walks (<see cref="Drives.DriveCalls"/> bounds those at
    /// once), well under this; a loop gets one every half second.
    /// </summary>
    public const int DriveRequestsPerUser = 120;

    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);

    /// <summary>No username is longer; a longer one only needs a partition, not a distinct one.</summary>
    private const int MaxUsernameKey = 64;

    private readonly PartitionedRateLimiter<string> _signInByUsername = Limiter(SignInsPerUsername);
    private readonly PartitionedRateLimiter<string> _signInByAddress = Limiter(SignInsPerAddress);
    private readonly PartitionedRateLimiter<string> _passwordCheckByUsername;
    private readonly PartitionedRateLimiter<string> _pinCheckByUser;
    private readonly PartitionedRateLimiter<string> _joinByAddress = Limiter(JoinsPerAddress);
    private readonly PartitionedRateLimiter<string> _recoveryByAddress = Limiter(RecoveriesPerAddress);
    private readonly PartitionedRateLimiter<string> _recoveryByUsername = Limiter(RecoveriesPerUsername);
    private readonly PartitionedRateLimiter<string> _redeemByAddress = Limiter(RedeemsPerAddress);
    private readonly PartitionedRateLimiter<string> _redeemFailuresByNetwork;
    private readonly PartitionedRateLimiter<string> _redeemFailures;
    private readonly PartitionedRateLimiter<string> _historyScanByUser = Limiter(HistoryScansPerUser);
    private readonly PartitionedRateLimiter<string> _readerPasswordByPublication = Limiter(ReaderPasswordsPerPublication);
    private readonly PartitionedRateLimiter<string> _invitePeekByAccount;
    private readonly PartitionedRateLimiter<string> _invitePeekByNetwork;
    private readonly PartitionedRateLimiter<string> _accountInvitationPeekByNetwork = Limiter(AccountInvitationPeeksPerNetwork);
    private readonly PartitionedRateLimiter<string> _metadataFetchByAddress = Limiter(MetadataFetchesPerAddress);
    private readonly PartitionedRateLimiter<string> _metadataFetchByHost = Limiter(MetadataFetchesPerHost);
    private readonly PartitionedRateLimiter<string> _authorizationByNetwork = Limiter(AuthorizationsPerNetwork);
    private readonly PartitionedRateLimiter<string> _aliasRenameByUser;
    private readonly PartitionedRateLimiter<string> _gitHubFetchByUser = Limiter(GitHubFetchesPerUser);
    private readonly PartitionedRateLimiter<string> _embeddingsKeyCheckByUser = Limiter(EmbeddingsKeyChecksPerUser);
    private readonly PartitionedRateLimiter<string> _voiceTokenByUser = Limiter(VoiceTokensPerUser);
    private readonly PartitionedRateLimiter<string> _aiKeyCheckByUser = Limiter(AiKeyChecksPerUser);
    private readonly PartitionedRateLimiter<string> _voiceBlockByUser = Limiter(VoiceBlocksPerUser);
    private readonly PartitionedRateLimiter<string> _voiceCharactersByUser = Limiter(VoiceCharactersPerUser);
    private readonly PartitionedRateLimiter<string> _accessRequestByAddress = Limiter(AccessRequestsPerAddress, TimeSpan.FromHours(1));
    private readonly PartitionedRateLimiter<string> _accessRequestByNetwork = Limiter(AccessRequestsPerNetwork, TimeSpan.FromHours(1));
    private readonly PartitionedRateLimiter<string> _driveRequestByUser = Limiter(DriveRequestsPerUser);
    private readonly PartitionedRateLimiter<string> _readerReadByAddress;
    private readonly PartitionedRateLimiter<string> _readerReadByNetwork;
    private readonly PartitionedRateLimiter<string> _readerReads;
    private readonly PartitionedRateLimiter<string> _readerFileByAddress;
    private readonly PartitionedRateLimiter<string> _readerFileByNetwork;
    private readonly PartitionedRateLimiter<string> _readerFiles;
    private readonly PartitionedRateLimiter<string> _readerFailuresByNetwork;
    private readonly PartitionedRateLimiter<string> _readerFailures;

    public AccountLimits()
        : this(RedeemFailuresPerNetwork, RedeemFailuresPerServer)
    {
    }

    /// <summary>For tests: other limits on wrong pairing codes, on invitation peeks, on renames, on readers, on PIN entries and on password
    /// checks, so that one can be reached in a few requests, or not at all.</summary>
    internal AccountLimits(
        int redeemFailuresPerNetwork, int redeemFailuresPerServer, int invitePeeksPerAccount = InvitePeeksPerAccount, int invitePeeksPerNetwork = InvitePeeksPerNetwork,
        int aliasRenamesPerUser = AliasRenamesPerUser, int readerReadsPerAddress = ReaderReadsPerAddress, int readerFailuresPerNetwork = ReaderFailuresPerNetwork,
        int readerFailuresPerServer = ReaderFailuresPerServer, int readerFilesPerAddress = ReaderFilesPerAddress, int readerReadsPerNetwork = ReaderReadsPerNetwork,
        int readerReadsPerServer = ReaderReadsPerServer, int readerFilesPerNetwork = ReaderFilesPerNetwork, int readerFilesPerServer = ReaderFilesPerServer,
        int pinChecksPerUser = SignInsPerUsername, int passwordChecksPerUsername = SignInsPerUsername)
    {
        _passwordCheckByUsername = Limiter(passwordChecksPerUsername);
        _pinCheckByUser = Limiter(pinChecksPerUser);
        _readerReadByAddress = Limiter(readerReadsPerAddress);
        _readerReadByNetwork = Limiter(readerReadsPerNetwork);
        _readerReads = Limiter(readerReadsPerServer);
        _readerFileByAddress = Limiter(readerFilesPerAddress);
        _readerFileByNetwork = Limiter(readerFilesPerNetwork);
        _readerFiles = Limiter(readerFilesPerServer);
        _readerFailuresByNetwork = Limiter(readerFailuresPerNetwork);
        _readerFailures = Limiter(readerFailuresPerServer);
        _aliasRenameByUser = Limiter(aliasRenamesPerUser);
        _redeemFailuresByNetwork = Limiter(redeemFailuresPerNetwork);
        _redeemFailures = Limiter(redeemFailuresPerServer);
        _invitePeekByAccount = Limiter(invitePeeksPerAccount);
        _invitePeekByNetwork = Limiter(invitePeeksPerNetwork);
    }

    /// <summary>Null if the sign-in may go ahead, else how long to wait. The address is asked first, so a client
    /// over its own limit uses up nothing of the username's.</summary>
    public TimeSpan? SignIn(HttpContext context, string username) =>
        Take(_signInByAddress, Address(context)) ?? Take(_signInByUsername, UsernameKey(username));

    /// <summary>A password change or a new recovery key checks the current password: limited like the username's
    /// sign-ins (but apart from them, so changing the password doesn't use up the sign-in that follows), so that a
    /// stolen session can't be used to guess the password faster than signing in could.</summary>
    public TimeSpan? PasswordCheck(string username) => Take(_passwordCheckByUsername, UsernameKey(username));

    /// <summary>A PIN entered to show the discreet vaults, counted per user across her sessions, as many a minute as a
    /// username's sign-ins: every user is limited alike, with a PIN or without.</summary>
    public TimeSpan? PinCheck(string userId) => Take(_pinCheckByUser, userId);

    public TimeSpan? Join(HttpContext context) => Take(_joinByAddress, Address(context));

    /// <summary>The address is asked first, as for sign-in, so a client over its own limit uses up nothing of the username's.</summary>
    public TimeSpan? Recovery(HttpContext context, string username) =>
        Take(_recoveryByAddress, Address(context)) ?? Take(_recoveryByUsername, UsernameKey(username));

    /// <summary>Redeeming a pairing code: 10 attempts a minute per address.</summary>
    public TimeSpan? Redeem(HttpContext context) => Take(_redeemByAddress, Address(context));

    /// <summary>A try of a publication's reader password, counted per publication (by its lookup id, never logged).</summary>
    public TimeSpan? ReaderPassword(string publication) => Take(_readerPasswordByPublication, publication);

    /// <summary>Searching earlier versions or reading a vault's activity, counted per user across their sessions.</summary>
    public TimeSpan? HistoryScan(string userId) => Take(_historyScanByUser, userId);

    /// <summary>A peek at or an acceptance of a vault invitation: the account is asked first, so one over its own
    /// limit uses up nothing of its network's.</summary>
    public TimeSpan? InvitePeek(HttpContext context, string userId) =>
        Take(_invitePeekByAccount, userId) ?? Take(_invitePeekByNetwork, Network(context));

    /// <summary>A peek at an account invitation, counted per network.</summary>
    public TimeSpan? AccountInvitationPeek(HttpContext context) => Take(_accountInvitationPeekByNetwork, Network(context));

    /// <summary>A fetch of a client's metadata document from <paramref name="host"/>: the address is asked first, so
    /// one over its own limit uses up nothing of the host's.</summary>
    public TimeSpan? MetadataFetch(HttpContext context, string host) =>
        Take(_metadataFetchByAddress, Address(context)) ?? Take(_metadataFetchByHost, host.ToLowerInvariant());

    /// <summary>A pending authorisation request, counted per network.</summary>
    public TimeSpan? Authorization(HttpContext context) => Take(_authorizationByNetwork, Network(context));

    /// <summary>A member's rename of a vault shared with her, or an owner's of her own vault, counted together per user
    /// across her sessions.</summary>
    public TimeSpan? AliasRename(string userId) => Take(_aliasRenameByUser, userId);

    /// <summary>A request of the user's that asks GitHub, counted per user across her sessions.</summary>
    public TimeSpan? GitHubFetch(string userId) => Take(_gitHubFetchByUser, userId);

    /// <summary>A check of a TensorX key the user typed, counted per user across her sessions.</summary>
    public TimeSpan? EmbeddingsKeyCheck(string userId) => Take(_embeddingsKeyCheckByUser, userId);

    /// <summary>A voice token or a check of an ElevenLabs key, counted per user across their sessions.</summary>
    public TimeSpan? VoiceToken(string userId) => Take(_voiceTokenByUser, userId);

    /// <summary>An AI provider key checked with its provider, counted per user.</summary>
    public TimeSpan? AiKeyCheck(string userId) => Take(_aiKeyCheckByUser, userId);

    /// <summary>A block read aloud, counted per user across their sessions.</summary>
    public TimeSpan? VoiceBlock(string userId) => Take(_voiceBlockByUser, userId);

    /// <summary>The characters of a block read aloud, counted per user across their sessions.</summary>
    public TimeSpan? VoiceCharacters(string userId, int characters)
    {
        using var lease = _voiceCharactersByUser.AttemptAcquire(userId, characters);
        if (lease.IsAcquired) return null;
        return lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter) ? retryAfter : Window;
    }

    /// <summary>An access request: the address is asked first, so one over its own limit uses up nothing of its network's.</summary>
    public TimeSpan? AccessRequest(HttpContext context) =>
        Take(_accessRequestByAddress, Address(context)) ?? Take(_accessRequestByNetwork, Network(context));

    /// <summary>A request that reaches a drive's server, counted per user across her sessions.</summary>
    public TimeSpan? DriveRequest(string userId) => Take(_driveRequestByUser, userId);

    public const string HistoryScansRefused = "Too many searches of earlier versions or reads of activity; try again in a minute.";

    /// <summary>
    /// Whether the client's network has sent <see cref="RedeemFailuresPerNetwork"/> wrong codes in the last minute, or
    /// the server has seen <see cref="RedeemFailuresPerServer"/>. A wrong code can't tell which code it was aimed at, so
    /// there is no count per code; these bound a guess spread over many addresses of one network, and over many
    /// networks. While one holds, every redeem it covers is refused, a right code too: the spec's trade-off, an attack
    /// delays pairing rather than speeding up guessing, and now only for the attacker's own network unless it comes
    /// from a hundred networks at once.
    /// </summary>
    public bool RedeemsBlocked(HttpContext context) => Exhausted(_redeemFailuresByNetwork, Network(context)) || Exhausted(_redeemFailures, ServerWide);

    /// <summary>A wrong or expired code, counted towards <see cref="RedeemsBlocked"/>, for the network and the server;
    /// says which of them it used up the minute's allowance of, for the log.</summary>
    public RedeemBlock RedeemFailed(HttpContext context) => Failed(_redeemFailuresByNetwork, _redeemFailures, context);

    /// <summary>A read of a published note, every one, right code or wrong: per address, then per network, then
    /// server-wide, each asked only if the one before allowed it.</summary>
    public TimeSpan? ReaderRead(HttpContext context) =>
        Take(_readerReadByAddress, Address(context)) ?? Take(_readerReadByNetwork, Network(context)) ?? Take(_readerReads, ServerWide);

    /// <summary>A read of one of a published note's files, every one: as <see cref="ReaderRead"/>, apart from it.</summary>
    public TimeSpan? ReaderFileRead(HttpContext context) =>
        Take(_readerFileByAddress, Address(context)) ?? Take(_readerFileByNetwork, Network(context)) ?? Take(_readerFiles, ServerWide);

    /// <summary>As <see cref="RedeemsBlocked"/>, for wrong share codes: while it holds, every read it covers is refused,
    /// a right code too.</summary>
    public bool ReadersBlocked(HttpContext context) => Exhausted(_readerFailuresByNetwork, Network(context)) || Exhausted(_readerFailures, ServerWide);

    /// <summary>A wrong, withdrawn or hidden share code, counted towards <see cref="ReadersBlocked"/>; says which
    /// allowance it used up, for the log.</summary>
    public RedeemBlock ReaderFailed(HttpContext context) => Failed(_readerFailuresByNetwork, _readerFailures, context);

    private static RedeemBlock Failed(PartitionedRateLimiter<string> perNetwork, PartitionedRateLimiter<string> perServer, HttpContext context)
    {
        var network = Network(context);
        using var byNetwork = perNetwork.AttemptAcquire(network);
        using var byServer = perServer.AttemptAcquire(ServerWide);
        return byServer.IsAcquired && Exhausted(perServer, ServerWide) ? RedeemBlock.Server
            : byNetwork.IsAcquired && Exhausted(perNetwork, network) ? RedeemBlock.Network
            : RedeemBlock.None;
    }

    public static readonly TimeSpan RedeemRetryAfter = Window;

    private const string ServerWide = "*";

    /// <summary>Zero permits only asks whether any are left; it uses none up.</summary>
    private static bool Exhausted(PartitionedRateLimiter<string> limiter, string key)
    {
        using var probe = limiter.AttemptAcquire(key, 0);
        return !probe.IsAcquired;
    }

    private static string Address(HttpContext context) => WrongKeyLimiter.Partition(context.Connection.RemoteIpAddress);

    private static string Network(HttpContext context) => WrongKeyLimiter.Network(context.Connection.RemoteIpAddress);

    private static string UsernameKey(string username)
    {
        var key = username.ToLowerInvariant();
        return key.Length > MaxUsernameKey ? key[..MaxUsernameKey] : key;
    }

    private static TimeSpan? Take(PartitionedRateLimiter<string> limiter, string key)
    {
        using var lease = limiter.AttemptAcquire(key);
        if (lease.IsAcquired) return null;
        return lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter) ? retryAfter : Window;
    }

    private static PartitionedRateLimiter<string> Limiter(int permits) => Limiter(permits, Window);

    private static PartitionedRateLimiter<string> Limiter(int permits, TimeSpan window) => PartitionedRateLimiter.Create<string, string>(key =>
        RateLimitPartition.GetSlidingWindowLimiter(key, _ => new SlidingWindowRateLimiterOptions
        {
            PermitLimit = permits,
            Window = window,
            SegmentsPerWindow = 6,
            QueueLimit = 0,
            AutoReplenishment = true,
        }));

    public void Dispose()
    {
        _signInByUsername.Dispose();
        _accessRequestByAddress.Dispose();
        _accessRequestByNetwork.Dispose();
        _driveRequestByUser.Dispose();
        _signInByAddress.Dispose();
        _passwordCheckByUsername.Dispose();
        _pinCheckByUser.Dispose();
        _joinByAddress.Dispose();
        _recoveryByAddress.Dispose();
        _recoveryByUsername.Dispose();
        _redeemByAddress.Dispose();
        _redeemFailuresByNetwork.Dispose();
        _redeemFailures.Dispose();
        _historyScanByUser.Dispose();
        _readerPasswordByPublication.Dispose();
        _invitePeekByAccount.Dispose();
        _invitePeekByNetwork.Dispose();
        _accountInvitationPeekByNetwork.Dispose();
        _metadataFetchByAddress.Dispose();
        _metadataFetchByHost.Dispose();
        _authorizationByNetwork.Dispose();
        _voiceCharactersByUser.Dispose();
        _aliasRenameByUser.Dispose();
        _gitHubFetchByUser.Dispose();
        _embeddingsKeyCheckByUser.Dispose();
        _voiceTokenByUser.Dispose();
        _aiKeyCheckByUser.Dispose();
        _voiceBlockByUser.Dispose();
        _readerReadByAddress.Dispose();
        _readerReadByNetwork.Dispose();
        _readerReads.Dispose();
        _readerFileByAddress.Dispose();
        _readerFileByNetwork.Dispose();
        _readerFiles.Dispose();
        _readerFailuresByNetwork.Dispose();
        _readerFailures.Dispose();
    }
}

/// <summary>What a wrong pairing code started holding off, if anything: its network's redeems, or everyone's.</summary>
public enum RedeemBlock
{
    None,
    Network,
    Server,
}
