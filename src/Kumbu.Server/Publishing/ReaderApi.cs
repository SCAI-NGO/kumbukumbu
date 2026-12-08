// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Attachments;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Skills;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Publishing;

/// <summary><c>code</c> as the reader typed or pasted it (case, spaces and hyphens don't matter); <c>password</c>, the
/// reader password, for a link that asks for one (ADR 0128).</summary>
public sealed record ReaderCodeRequest(string Code, string? Password = null);

/// <summary>The published copy: its title, its filtered Markdown, when the snapshot was taken, its files, each read
/// through <c>GET /api/s/files/{index}</c>, and its copy id, which the page sends with each (<see cref="ReaderApi.CopyHeader"/>).</summary>
/// <para><c>notes</c>: a bundle's notes in walk order, the start (id 0) first, each with its files' indices in the copy
/// (<c>files[n]</c> is what its <c>f/n</c> shows); null for a single note. Links between them are <c>#kn-id</c>.</para>
public sealed record ReaderView(string Title, string Markdown, DateTime SnapshotAt, ReaderFileView[] Files, string Copy, ReaderNoteView[]? Notes = null);

/// <summary>A note of a bundle as its reader gets it; how it links to the others stays the server's (never the edges).</summary>
public sealed record ReaderNoteView(int Id, string Title, string Markdown, int Depth, int[] Files);

/// <summary>A file of the copy: its index and media type, never its name in the vault.</summary>
public sealed record ReaderFileView(int Index, string MediaType);

/// <summary>An AI link (<see cref="AiLinkApi"/>) and when it expires.</summary>
public sealed record AiLinkView(string Link, DateTime ExpiresAt);

/// <summary>The paths strangers open (publish spec §3.12, skills design §3.12, AI link spec §3.4): the reader page, the
/// skill page, their endpoints and the AI links. They get the reader's headers and are left out of the HTTP metrics.</summary>
public static class ReaderPaths
{
    public static bool Is(PathString path) => IsPage(path, "/s") || IsPage(path, "/k")
        || path.StartsWithSegments(ReaderApi.CookiePath, StringComparison.OrdinalIgnoreCase)
        || path.StartsWithSegments(SkillPageApi.CookiePath, StringComparison.OrdinalIgnoreCase)
        || path.StartsWithSegments(AiLinkApi.Path, StringComparison.OrdinalIgnoreCase);

    private static bool IsPage(PathString path, string page) =>
        (path.StartsWithSegments(page, StringComparison.OrdinalIgnoreCase, out var rest) && rest.Value is null or "" or "/")
        || path.Equals(page + ".html", StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// The anonymous reader endpoint (publish spec §3.12, §3.13). The code opens the copy, and the answer sets a reader
/// cookie of its own (decision 11), so a reload needs no code. A malformed, wrong or withdrawn code, a dead cookie and a
/// deactivated owner all answer the same 404 (decision 13), count as a wrong code towards the limits, as pairing's do,
/// and clear the cookie. No caller is asked for: a session beside it neither helps nor hinders. Nothing about a reader
/// is stored, counted or logged; the code, its lookup id and the cookie never reach a log.
/// </summary>
public static class ReaderApi
{
    public const string Cookie = "kumbu_reader";
    public const string CookiePath = "/api/s";

    /// <summary>The copy id (<see cref="ShareCode.CopyId"/>) the page sends with each file: the file opens only if it is
    /// the reader cookie's copy's. Never logged, as the cookie isn't.</summary>
    public const string CopyHeader = "X-Kumbu-Copy";
    public const string NotFoundSentence = "This link doesn't open a published note: the code is wrong, or the note is no longer published.";
    public const string OffSentence = "Published notes can't be read on this server.";
    public const string PasswordNeededSentence = "This link asks for a password.";
    public const string PasswordWrongSentence = "The password is wrong.";

    /// <summary>The <see cref="ApiError.Type"/> of the server's switch: a fact about the server, not about the link.</summary>
    public const string OffType = "publishing-off";

    /// <summary>The 403 of a link that asks for its reader password (ADR 0128): none was given, or the cookie's proof is
    /// of a password changed since.</summary>
    public const string PasswordNeededType = "reader-password-needed";

    /// <summary>The 403 of a wrong reader password.</summary>
    public const string PasswordWrongType = "reader-password-wrong";

    public static void MapReaderApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup(CookiePath).AddEndpointFilter(ApiErrors.Filter).AllowAnonymous();
        // A code and a little JSON around it: a larger body is refused before it is bound.
        api.MapPost("", ReadWithCodeAsync).WithMetadata(new RequestSizeLimitAttribute(1024)).Errors(400, 403, 404, 413, 429);
        api.MapGet("", ReadAgainAsync).Errors(403, 404, 429);
        // Only images are published (decision 1); a file opened in a tab of its own runs nothing.
        api.MapGet("/files/{index}", FileAsync)
            .Produces(StatusCodes.Status200OK, typeof(byte[]), ImageTypes[0], ImageTypes[1..])
            .WithMetadata(FileContentMetadata.Instance)
            .Errors(403, 404, 429);
        api.MapPost("/ai-links", MakeAiLinkAsync).WithMetadata(new RequestSizeLimitAttribute(1024)).Errors(403, 404, 413, 429);
    }

    private static readonly string[] ImageTypes = [.. AttachmentFormat.All.Where(f => f.Kind == AttachmentKind.Image).Select(f => f.MediaType).Distinct()];

    /// <summary>The code, and the reader password where the link asks for one; the cookie then carries the code and a
    /// proof of the password (<see cref="ReaderPasswords.Proof"/>), never the password.</summary>
    private static async Task<Ok<ReaderView>> ReadWithCodeAsync(
        ReaderCodeRequest body, HttpContext http, PublicationStore store, UserCatalog users, AccountLimits limits, Argon2Kdf kdf, IOptions<KumbuOptions> options,
        ILoggerFactory logs, CancellationToken ct)
    {
        var (code, opened, proof) = await OpenAsync(new Typed(body.Code, body.Password, null), limits.ReaderRead, http, store, users, limits, kdf, options, logs, ct);
        http.Response.Cookies.Append(Cookie, proof is null ? code : $"{code}{ProofSeparator}{proof}", CookieOptions());
        return TypedResults.Ok(View(code, opened.Copy));
    }

    private static async Task<Ok<ReaderView>> ReadAgainAsync(
        HttpContext http, PublicationStore store, UserCatalog users, AccountLimits limits, Argon2Kdf kdf, IOptions<KumbuOptions> options, ILoggerFactory logs,
        CancellationToken ct)
    {
        var (code, opened, _) = await OpenAsync(FromCookie(http), limits.ReaderRead, http, store, users, limits, kdf, options, logs, ct);
        return TypedResults.Ok(View(code, opened.Copy));
    }

    /// <summary>Parts the code and the proof in the cookie; the code's alphabet has no dot.</summary>
    private const char ProofSeparator = '.';

    /// <summary>What the reader sent: a code as typed or from the cookie, a password, a proof of one.</summary>
    private sealed record Typed(string? Code, string? Password, string? Proof);

    private static Typed? FromCookie(HttpContext http)
    {
        if (http.Request.Cookies[Cookie] is not { } value) return null;
        var dot = value.IndexOf(ProofSeparator);
        return dot < 0 ? new Typed(value, null, null) : new Typed(value[..dot], null, value[(dot + 1)..]);
    }

    /// <summary>A file of the reader cookie's copy, if <see cref="CopyHeader"/> names that copy: one cookie serves every
    /// tab of a browser, and the copy read last set it.</summary>
    private static async Task<FileContentHttpResult> FileAsync(
        string index, [FromHeader(Name = CopyHeader)] string? copy, HttpContext http, PublicationStore store, UserCatalog users, AccountLimits limits,
        Argon2Kdf kdf, IOptions<KumbuOptions> options, ILoggerFactory logs, CancellationToken ct)
    {
        var (code, opened, _) = await OpenAsync(FromCookie(http), limits.ReaderFileRead, http, store, users, limits, kdf, options, logs, ct);
        // Another copy's id or a bad index with a live cookie is no guess: the same answer, but the cookie stays and
        // nothing is counted.
        if (!string.Equals(copy, ShareCode.CopyId(code), StringComparison.Ordinal)
            || !int.TryParse(index, NumberStyles.None, CultureInfo.InvariantCulture, out var n)
            || await store.OpenFileAsync(opened, n, ct) is not { } file)
        {
            throw ApiErrors.NotFound(NotFoundSentence);
        }

        return TypedResults.File(file.Bytes, file.MediaType);
    }

    /// <summary>An AI link to the reader cookie's copy (AI link spec §3.2), if <see cref="CopyHeader"/> names that copy,
    /// as for a file; a read of the copy towards the limits. Each request makes a new one.</summary>
    private static async Task<Ok<AiLinkView>> MakeAiLinkAsync(
        [FromHeader(Name = CopyHeader)] string? copy, HttpContext http, PublicationStore store, UserCatalog users, AccountLimits limits,
        Argon2Kdf kdf, IOptions<KumbuOptions> options, ILoggerFactory logs, CancellationToken ct)
    {
        var (code, opened, _) = await OpenAsync(FromCookie(http), limits.ReaderRead, http, store, users, limits, kdf, options, logs, ct);
        // As for a file: another copy's id is no guess, the cookie stays. A copy withdrawn since it opened makes none.
        if (!string.Equals(copy, ShareCode.CopyId(code), StringComparison.Ordinal) || await store.CreateAiLinkAsync(opened, ct) is not { } made)
        {
            throw ApiErrors.NotFound(NotFoundSentence);
        }

        return TypedResults.Ok(new AiLinkView($"{Publications.BaseUrl(http, options.Value)}{AiLinkApi.Path}/{made.Token}", made.ExpiresAt));
    }

    /// <summary>
    /// The limits first, as pairing's redeem: the read's own (<paramref name="allowance"/>: a copy's or a file's,
    /// each per address, network and server), then the wrong codes per network and server-wide; then the switch.
    /// No cookie at all is no guess and opens nothing: it takes no allowance, so that it can't use up the server's,
    /// and answers alike all the same. The copy opens only if its owner's account is active (spec §3.7): deactivation
    /// hides it. A link with a reader password (ADR 0128) opens with the cookie's proof of it, or with the password,
    /// tried at most <see cref="AccountLimits.ReaderPasswordsPerPublication"/> times a minute per publication; a wrong
    /// one counts as a wrong code.
    /// </summary>
    private static async Task<(string Code, OpenedPublication Opened, string? Proof)> OpenAsync(
        Typed? sent, Func<HttpContext, TimeSpan?> allowance, HttpContext http, PublicationStore store, UserCatalog users, AccountLimits limits,
        Argon2Kdf kdf, IOptions<KumbuOptions> options, ILoggerFactory logs, CancellationToken ct)
    {
        var typed = sent?.Code;
        if (typed is not null)
        {
            if (allowance(http) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
            if (limits.ReadersBlocked(http)) throw ApiErrors.TooMany(AccountLimits.RedeemRetryAfter);
        }

        if (!options.Value.Publish.Enabled) throw new ApiException(StatusCodes.Status404NotFound, OffSentence, type: OffType);

        if (typed is not null)
        {
            if (ShareCode.Parse(typed) is { } code && await store.OpenPublicationAsync(code, ct) is { } opened
                && await users.Users.Find(u => u.Id == opened.Owner).Project(u => u.Active).FirstOrDefaultAsync(ct))
            {
                if (opened.Lock is not { } readerLock) return (code, opened, null);
                if (ReaderPasswords.Proves(readerLock, code, sent!.Proof)) return (code, opened, sent.Proof);
                if (sent.Password is not { } password)
                {
                    http.Response.Cookies.Delete(Cookie, CookieOptions());
                    throw new ApiException(StatusCodes.Status403Forbidden, PasswordNeededSentence, type: PasswordNeededType);
                }

                if (limits.ReaderPassword(Convert.ToHexStringLower(opened.Lookup)) is { } wait) throw ApiErrors.TooMany(wait);
                if (await ReaderPasswords.OpensAsync(kdf, readerLock, password, ct)) return (code, opened, ReaderPasswords.Proof(readerLock, code));
                Failed(http, limits, logs);
                http.Response.Cookies.Delete(Cookie, CookieOptions());
                throw new ApiException(StatusCodes.Status403Forbidden, PasswordWrongSentence, type: PasswordWrongType);
            }

            Failed(http, limits, logs);
        }

        http.Response.Cookies.Delete(Cookie, CookieOptions());
        throw ApiErrors.NotFound(NotFoundSentence);
    }

    private static void Failed(HttpContext http, AccountLimits limits, ILoggerFactory logs)
    {
        // The network goes unnamed, as every address does in the log, and so does the code.
        switch (limits.ReaderFailed(http))
        {
            case RedeemBlock.Network:
                logs.CreateLogger(typeof(ReaderApi).FullName!).LogWarning(
                    "{Count} wrong share codes within a minute from one network: its reads of published notes are refused until it eases", AccountLimits.ReaderFailuresPerNetwork);
                break;
            case RedeemBlock.Server:
                logs.CreateLogger(typeof(ReaderApi).FullName!).LogWarning(
                    "{Count} wrong share codes within a minute: every read of a published note is refused until it eases", AccountLimits.ReaderFailuresPerServer);
                break;
        }
    }

    /// <summary>Decision 11: a session cookie (no Max-Age), sent only to the reader endpoint, which
    /// <c>/api/session</c> doesn't path-match.</summary>
    private static CookieOptions CookieOptions() => new() { Path = CookiePath, Secure = true, SameSite = SameSiteMode.Strict, HttpOnly = true };

    private static ReaderView View(string code, PublishedCopy copy) =>
        new(copy.Title, copy.Markdown, copy.SnapshotAt, [.. copy.Files.Select(f => new ReaderFileView(f.Index, f.MediaType))], ShareCode.CopyId(code),
            copy.Notes is null ? null : [.. copy.Notes.Select(n => new ReaderNoteView(n.Id, n.Title, n.Markdown, n.Depth, [.. n.Files]))]);
}
