// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text.Json.Serialization;
using Kumbu.Server.Accounts;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Api;

/// <summary>Every error the REST API returns: one sentence for a person to read. <c>type</c>, only on errors a client
/// answers by itself: <c>password-required</c> (<see cref="ApiErrors.PasswordRequired"/>), <c>other-account</c>
/// (<see cref="ApiErrors.OtherAccount"/>), or with the code <c>ai-provider-untold</c> or <c>voice-provider-untold</c> the
/// provider the person is asked about first (ADR 0228). <c>code</c>, only on a
/// refused write: why it was refused (<see cref="Kumbu.Core.Notes.Refusals"/>: <c>read-only</c>, <c>structural</c>, …); on a refused
/// fetch of a source for a table: the fetch log's reason (<see cref="Kumbu.Core.Curl.FetchRefusals"/>), or <c>unconfirmed</c>; on a
/// fault (500): its number, which the server's log line names too (<see cref="ApiErrors.FaultsAsync"/>).</summary>
public sealed record ApiError(
    string Error,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Type = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Code = null);

/// <summary>Thrown by a handler to answer with <see cref="Status"/> and an <see cref="ApiError"/>; turned into
/// the response by <see cref="ApiErrors.Filter"/>, so handlers can keep their typed success results.</summary>
public sealed class ApiException(int status, string message, TimeSpan? retryAfter = null, string? type = null, string? code = null) : Exception(message)
{
    public int Status { get; } = status;

    public TimeSpan? RetryAfter { get; } = retryAfter;

    /// <summary>The <see cref="ApiError.Type"/> of the answer, if any.</summary>
    public string? Type { get; } = type;

    /// <summary>The <see cref="ApiError.Code"/> of the answer, if any.</summary>
    public string? Code { get; } = code;
}

public static class ApiErrors
{
    /// <summary>A remembered session whose normal window is closed asked for something that needs the password lately
    /// given (<see cref="Security.RequirePasswordWindow"/>): a 401 that doesn't end the session; the web app asks for the
    /// password, confirms it and repeats the request.</summary>
    public const string PasswordRequired = "password-required";

    /// <summary>A 404 for a consent request that names another account's connection: the web app offers to sign out
    /// and sign in as its owner.</summary>
    public const string OtherAccount = "other-account";

    /// <summary>The 401 of a sign-in or recovery whose password or recovery key was right, from an account with a second
    /// factor on: the web app asks for the code and sends the request again with it (ADR 0135).</summary>
    public const string TwoFactorRequired = "two-factor-required";

    /// <summary>The 401 of a sign-in or recovery whose code was wrong, used already, or not a code.</summary>
    public const string TwoFactorWrong = "two-factor-wrong";

    /// <summary>The 403 of a session that must set up a second factor first (<c>KUMBU_REQUIRE_TWO_FACTOR</c>).</summary>
    public const string TwoFactorSetupRequired = "two-factor-setup-required";

    /// <summary>The 400 of removing another browser's offline copy that has changes waiting, without the password: the
    /// device list asks for it (<see cref="MirrorSlotsApi"/>).</summary>
    public const string ChangesWaiting = "changes-waiting";

    /// <summary>The <see cref="ApiError.Code"/> that tells a browser to purge its whole offline mirror (offline mode design
    /// §4.4): its mirror slot is gone. On the 404 of a contact (<see cref="MirrorSlotsApi"/>), and on the 401 of a request
    /// that hands in the slot's token in <see cref="MirrorHeader"/> when no slot of it exists any more.</summary>
    public const string MirrorWipe = "mirror-wipe";

    /// <summary>The header a browser with an offline mirror sends its slot's token in, so that a 401 can tell it to purge.</summary>
    public const string MirrorHeader = "Kumbu-Mirror";

    public static ApiException MirrorGone(int status) =>
        new(status, "This browser's offline copy was removed; it is deleted here too.", code: MirrorWipe);

    public static ApiException NotFound(string message) => new(StatusCodes.Status404NotFound, message);

    public static ApiException BadRequest(string message) => new(StatusCodes.Status400BadRequest, message);

    public static ApiException TooMany(TimeSpan retryAfter, string message = "Too many attempts; try again in a minute.") =>
        new(StatusCodes.Status429TooManyRequests, message, retryAfter);

    /// <summary>A call that costs seconds of CPU ran out of time: 503, to be tried again in a moment.</summary>
    public static ApiException Busy() =>
        new(StatusCodes.Status503ServiceUnavailable, "The server is busy; try again in a moment.", BusyRetryAfter);

    /// <summary>The refusal of <see cref="AccountLimits.PasswordCheck"/>: successful checks count too, so someone who
    /// deletes several vaults in a row needs to know why the next one waits.</summary>
    public static ApiException TooManyPasswordChecks(TimeSpan retryAfter) =>
        TooMany(retryAfter, $"Your password has been checked {AccountLimits.SignInsPerUsername} times in the last minute; try again in a minute.");

    /// <summary>
    /// The endpoint filter of every <c>/api</c> group: the refusals the account and vault services throw become
    /// statuses. Only these: anything else is a fault and stays a 500, without its message.
    /// </summary>
    public static async ValueTask<object?> Filter(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (ApiException e)
        {
            if (e.RetryAfter is { } retryAfter) SetRetryAfter(context.HttpContext, retryAfter);
            return TypedResults.Json(new ApiError(e.Message, e.Type, e.Code), statusCode: e.Status);
        }
        catch (TwoFactorRequiredException e)
        {
            return TypedResults.Json(new ApiError(e.Message, TwoFactorRequired), statusCode: StatusCodes.Status401Unauthorized);
        }
        catch (TwoFactorWrongException e)
        {
            return TypedResults.Json(new ApiError(e.Message, TwoFactorWrong), statusCode: StatusCodes.Status401Unauthorized);
        }
        catch (TwoFactorThrottledException e)
        {
            SetRetryAfter(context.HttpContext, e.RetryAfter);
            return Result(StatusCodes.Status429TooManyRequests, e.Message);
        }
        catch (CredentialsChangedException e)
        {
            return Result(StatusCodes.Status401Unauthorized, e.Message);
        }
        catch (NotPermittedException e)
        {
            return Result(StatusCodes.Status403Forbidden, e.Message);
        }
        catch (Exception e) when (e is UsernameTakenException or ApiKeyNameTakenException or ConnectionNameTakenException or DavShareLabelTakenException or DavShareLimitException or PrimaryAdminExistsException or VaultNameTakenException
            or TwoFactorExistsException or RotationConflictException or DiscreetListConflictException or RecoveryConflictException or PasswordConflictException
            or Sharing.MemberLimitException or Sharing.PendingLimitException or Sharing.AlreadyMemberException or RekeyRunningException
            or Publishing.PublishingConflictException or Curl.FetchSitesConflictException)
        {
            return Result(StatusCodes.Status409Conflict, e.Message);
        }
        catch (Exception e) when (e is Sharing.InvitationNotFoundException or Sharing.MembershipNotFoundException)
        {
            return Result(StatusCodes.Status404NotFound, e.Message);
        }
        catch (Sharing.SharingRefusedException e)
        {
            return TypedResults.Json(new ApiError(e.Message, Code: e.Code), statusCode: StatusCodes.Status409Conflict);
        }
        catch (InvitationUnusableException e)
        {
            return Result(StatusCodes.Status400BadRequest, e.Message);
        }
        catch (Curl.InvalidSiteException e)
        {
            return TypedResults.Json(new ApiError(e.Message, Code: e.Code), statusCode: StatusCodes.Status400BadRequest);
        }
        catch (Kumbu.Server.Vaults.VaultReadOnlyException e)
        {
            return TypedResults.Json(new ApiError(e.Message, Code: e.Code), statusCode: StatusCodes.Status403Forbidden);
        }
        // A drive's server gave no usable answer (the WebDAV drives design §6.1): a file it no longer has is gone, one
        // larger than Kumbu² reads is the request's to change, and any other answer is the drive's server's fault, not ours.
        catch (Kumbu.Server.Drives.DriveException e)
        {
            var status = e.Code switch
            {
                Kumbu.Server.Drives.DriveException.Gone => StatusCodes.Status404NotFound,
                Kumbu.Server.Drives.DriveException.TooLarge or Kumbu.Server.Drives.DriveException.BadName or Kumbu.Server.Drives.DriveException.BadContent
                    or Kumbu.Server.Drives.DriveException.NotWritable => StatusCodes.Status400BadRequest,
                // A write the file or its folder isn't there for any more, or never was.
                Kumbu.Server.Drives.DriveException.Changed or Kumbu.Server.Drives.DriveException.Exists or Kumbu.Server.Drives.DriveException.NoFolder
                    or Kumbu.Server.Drives.DriveException.Locked => StatusCodes.Status409Conflict,
                Kumbu.Server.Drives.DriveException.WritingOff or Kumbu.Server.Drives.DriveException.CheckFailed
                    or Kumbu.Server.Drives.DriveException.Forbidden => StatusCodes.Status403Forbidden,
                _ => StatusCodes.Status502BadGateway,
            };
            return TypedResults.Json(new ApiError(e.Message, Code: e.Code), statusCode: status);
        }
        // Nothing on her drives changes until her kept versions can be sealed again (writing to drives design §7).
        catch (Kumbu.Server.Drives.DriveKeysUnreadableException e)
        {
            return Result(StatusCodes.Status409Conflict, e.Message);
        }
        // The owner gets the code, which the web app shows her storage's notice for; a member the sentence alone, so she
        // learns nothing of the owner's figures (WebDAV design §3.10). Sync devices too: the plugin treats 507 as final.
        catch (Kumbu.Core.Notes.QuotaExceededException e)
        {
            return TypedResults.Json(new ApiError(e.Message, Code: e.Owner ? Kumbu.Core.Notes.Refusals.Quota : null), statusCode: StatusCodes.Status507InsufficientStorage);
        }
        // Its sentences are the shell's ("…: no such note"), made a sentence of the REST API's.
        catch (Kumbu.Core.Publishing.PublishRefusedException e)
        {
            var sentence = char.ToUpperInvariant(e.Message[0]) + e.Message[1..] + ".";
            return e.Kind switch
            {
                Kumbu.Core.Sh.ShellErrorKind.Refused => TypedResults.Json(new ApiError(sentence, Code: e.Code), statusCode: StatusCodes.Status403Forbidden),
                Kumbu.Core.Sh.ShellErrorKind.NotFound => Result(StatusCodes.Status404NotFound, sentence),
                Kumbu.Core.Sh.ShellErrorKind.Conflict => Result(StatusCodes.Status409Conflict, sentence),
                _ => Result(StatusCodes.Status400BadRequest, sentence),
            };
        }
        // Final: a device must not retry it (publish spec §3.7).
        catch (Kumbu.Core.Publishing.PublishedNoteException e)
        {
            return TypedResults.Json(new ApiError(e.Message, Code: e.Code), statusCode: StatusCodes.Status403Forbidden);
        }
        catch (Kumbu.Server.Vaults.VaultDeletedException e)
        {
            return Result(StatusCodes.Status404NotFound, e.Message);
        }
        catch (OAuth.ClientMetadataUnavailableException e)
        {
            SetRetryAfter(context.HttpContext, BusyRetryAfter);
            return Result(StatusCodes.Status503ServiceUnavailable, e.Message);
        }
        // Only the busy vault of a re-keying: every other VaultUnavailableException keeps its mapping.
        catch (Kumbu.Server.Vaults.VaultBusyException e)
        {
            SetRetryAfter(context.HttpContext, BusyRetryAfter);
            return Result(StatusCodes.Status503ServiceUnavailable, e.Message);
        }
        // Every write slot for a file larger than 15 MB was taken for as long as an upload may wait for one.
        catch (Kumbu.Server.Vaults.TooManyUploadsException e)
        {
            SetRetryAfter(context.HttpContext, Kumbu.Server.Vaults.TooManyUploadsException.RetryAfter);
            return Result(StatusCodes.Status503ServiceUnavailable, e.Message);
        }
        // An attachment's bytes are gone or don't open: the server's fault, not a deletion (a client reads 404 as one).
        catch (Kumbu.Server.Vaults.ContentMissingException e)
        {
            return Result(StatusCodes.Status500InternalServerError, e.Message);
        }
        // A file larger than 15 MB asked for whole, which Kumbu² keeps but doesn't read (files spec, decision 12): the
        // request asked for what this server doesn't do, not a fault of it.
        catch (Kumbu.Core.Attachments.TooLargeToReadException e)
        {
            return Result(StatusCodes.Status400BadRequest, e.Message);
        }
        // A vault this user key can't re-key (not the user's own, or a dev-token vault): the request is at fault.
        catch (Kumbu.Server.Vaults.VaultNotRekeyableException e)
        {
            return Result(StatusCodes.Status400BadRequest, e.Message);
        }
        // Exactly ArgumentException: the services throw it for input they refuse, with a sentence meant for the
        // user. Its subclasses (ArgumentNullException, ...) come from bugs and say nothing a user could act on.
        catch (ArgumentException e) when (e.GetType() == typeof(ArgumentException))
        {
            return Result(StatusCodes.Status400BadRequest, Sentence(e));
        }
        // Counted before the answer, whatever happens to the request now: a remembered session ends at the fifth in a row
        // or the tenth in all.
        catch (WrongPasswordException e)
        {
            await AccountApi.PasswordWrongAsync(context.HttpContext, CancellationToken.None);
            return Result(StatusCodes.Status400BadRequest, e.Message);
        }
    }

    /// <summary>Declares the error responses in the OpenAPI document, all in the one <see cref="ApiError"/> shape.</summary>
    internal static RouteHandlerBuilder Errors(this RouteHandlerBuilder builder, params int[] statuses)
    {
        foreach (var status in statuses) builder.Produces<ApiError>(status);
        return builder;
    }

    /// <summary>How long a client waits before asking a vault being re-encrypted again.</summary>
    internal static readonly TimeSpan BusyRetryAfter = TimeSpan.FromSeconds(5);

    public static IResult Result(int status, string message) => TypedResults.Json(new ApiError(message), statusCode: status);

    public static void SetRetryAfter(HttpContext context, TimeSpan retryAfter) =>
        context.Response.Headers.RetryAfter = ((int)Math.Ceiling(Math.Max(1, retryAfter.TotalSeconds))).ToString(CultureInfo.InvariantCulture);

    /// <summary>
    /// A body that can't be bound (not JSON, a required field missing or null, no body at all) is refused by
    /// minimal APIs before any filter runs; <c>ThrowOnBadRequest</c> makes it an exception, caught here, so
    /// <c>/api</c> answers it in its own shape. Elsewhere (MCP) only the status is kept.
    /// </summary>
    public static async Task BadRequestsAsync(HttpContext context, RequestDelegate next)
    {
        try
        {
            await next(context);
        }
        catch (BadHttpRequestException e) when (!context.Response.HasStarted)
        {
            context.Response.Clear();
            context.Response.StatusCode = e.StatusCode;
            if (context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase))
            {
                // Not e.Message: it names .NET parameter types, which tell a client nothing useful.
                await context.Response.WriteAsJsonAsync(new ApiError(e.StatusCode switch
                {
                    StatusCodes.Status415UnsupportedMediaType => "Send the body as JSON (Content-Type: application/json).",
                    StatusCodes.Status413PayloadTooLarge when context.Request.Path.StartsWithSegments("/api/upload", StringComparison.OrdinalIgnoreCase) => UploadApi.Limits,
                    StatusCodes.Status413PayloadTooLarge when context.Request.Path.StartsWithSegments("/api/files", StringComparison.OrdinalIgnoreCase)
                        || context.Request.Path.StartsWithSegments("/api/agent-upload", StringComparison.OrdinalIgnoreCase) =>
                        new Kumbu.Core.Attachments.FileTooLargeException(context.RequestServices.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>().MaxFileBytes).Message,
                    StatusCodes.Status413PayloadTooLarge => "The request body is too large.",
                    _ => "The request body is missing, not JSON, or lacks a required field.",
                }));
            }
        }
    }

    /// <summary>
    /// A fault in an <c>/api</c> request, anything no filter or middleware made a refusal of: a 500 in the API's own
    /// shape, with a fault number that the log line with the exception carries too. Kestrel's own 500 has no body, which
    /// the web app could only show as "can't be reached", and no number to find the log line by. Logged with the
    /// endpoint's route, not the request's path, which may name a note. A request the client gave up, or one whose
    /// answer has begun, stays the host's.
    /// </summary>
    public static async Task FaultsAsync(HttpContext context, RequestDelegate next)
    {
        try
        {
            await next(context);
        }
        catch (Exception e) when (!context.Response.HasStarted && !context.RequestAborted.IsCancellationRequested
            && context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase))
        {
            var fault = Convert.ToHexStringLower(System.Security.Cryptography.RandomNumberGenerator.GetBytes(4));
            context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(ApiErrors).FullName!)
                .LogError(e, "Fault {Fault} in {Endpoint}", fault, context.GetEndpoint()?.DisplayName ?? context.Request.Method);
            context.Response.Clear();
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            await context.Response.WriteAsJsonAsync(new ApiError(
                $"Something went wrong on the server (fault {fault}). Try again; if it keeps happening, tell your admin this fault number.",
                Code: fault));
        }
    }

    /// <summary>The exception's message without the " (Parameter 'x')" that .NET appends.</summary>
    private static string Sentence(ArgumentException e) =>
        e.ParamName is { } name ? e.Message.Replace($" (Parameter '{name}')", "", StringComparison.Ordinal) : e.Message;
}
