// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Sync;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>Whether the session shows the discreet vaults now, and until when: null for a reveal until the session ends
/// or hides them, and whenever they aren't shown. The same for a user with discreet vaults or a PIN and one without.</summary>
public sealed record DiscreetView(bool Revealed, DateTime? Until)
{
    public static readonly DiscreetView Hidden = new(false, null);

    /// <summary>The session's reveal as resolved for this request; never an end that has passed.</summary>
    internal static DiscreetView Of(SessionDiscreet? discreet) => discreet is { Revealed: true } ? new(true, discreet.ShownUntil) : Hidden;
}

/// <summary>The current password and the new PIN, of 4 to 6 digits; it replaces any earlier one.</summary>
public sealed record SetPinRequest(string? Password = null, string? Pin = null, string? Code = null);

/// <summary><c>minutes</c>: 5, 10, 30 or 60; null or left out, until the session ends or hides them.</summary>
public sealed record RevealRequest(string? Pin = null, int? Minutes = null);

public sealed record MarkDiscreetRequest(bool Discreet);

/// <summary>The note open in the tab: its vault and its path in it; a null <c>vault</c> for none.</summary>
public sealed record OpenNoteRequest(string? Vault = null, string? Path = null);

/// <summary>
/// Discreet vaults in the web app (discreet vaults design): the PIN, showing and hiding them in this session, and marking
/// a vault. For a session only. Every answer around the PIN is the same whether or not the user has a PIN or discreet
/// vaults; nothing here logs a PIN or a vault's name.
/// </summary>
public static class DiscreetApi
{
    private const string MinutesSentence = "Choose 5, 10, 30 or 60 minutes, or never.";

    private static readonly int[] Minutes = [5, 10, 30, 60];

    public static void MapDiscreetApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/account/discreet").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapPost("/pin", SetPinAsync).Errors(400, 401, 403, 429);
        api.MapPost("/reveal", RevealAsync).Errors(400, 401, 403, 429);
        api.MapPost("/hide", HideAsync).Errors(401, 403);
        api.MapPut("/vaults/{vault}", MarkAsync).Errors(400, 401, 403, 404, 409);
        api.MapPut("/open-note", OpenNoteAsync).Errors(401, 403);
    }

    /// <summary>The password, checked and limited as every password check behind a session, then the PIN's form.</summary>
    private static async Task<NoContent> SetPinAsync(
        SetPinRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, DiscreetVaults discreet,
        CancellationToken ct)
    {
        var user = caller.User!;
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var proof = new StepUp(body.Password, body.Code);
        if (!await users.CheckStepUpAsync(user.Id, caller.UserKey!, proof, ct)) throw new WrongPasswordException(proof.Wrong());
        await AccountApi.PasswordGivenAsync(http, sessions, ct);
        if (!DiscreetVaults.IsPin(body.Pin)) throw ApiErrors.BadRequest(DiscreetVaults.PinSentence);
        await discreet.SetPinAsync(user.Id, body.Pin!, ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// The PIN shows the discreet vaults (Decisions 4–6): the minutes are checked first, then the user's limit, then the
    /// entry is counted, then, unless that entry ended the session, the PIN derived once, whatever the PIN or the account. Every PIN that doesn't reveal gets one answer. The
    /// tenth entry of a session, right or wrong, ends it, and it answers as any request of an ended session.
    /// </summary>
    private static async Task<Results<Ok<DiscreetView>, JsonHttpResult<ApiError>>> RevealAsync(
        RevealRequest body, HttpContext http, RequestCaller caller, Sessions sessions, DiscreetVaults discreet, AccountLimits limits, Pairings pairings,
        SyncHub hub, ILoggerFactory logs, CancellationToken ct)
    {
        if (body.Minutes is { } chosen && !Minutes.Contains(chosen)) throw ApiErrors.BadRequest(MinutesSentence);
        var user = caller.User!;
        if (limits.PinCheck(user.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
        var secret = http.Request.Cookies[CallerMiddleware.SessionCookie]!;
        var entered = await sessions.PinEnteredAsync(secret, ct);
        if (entered.Ended)
        {
            // Only the entry that ended it says so; a session gone meanwhile was ended by someone else.
            if (entered.UserId is { } ended)
            {
                pairings.DropAll(ended);
                Log(logs).LogInformation("Ended a session of user {UserId} after too many PIN entries", ended);
            }

            return await EndedAsync(http, user.Id, hub);
        }

        if (await discreet.CheckPinAsync(user.Id, body.Pin ?? "", ct) != PinMatch.Reveal) throw ApiErrors.BadRequest(DiscreetVaults.NoneSentence);
        var (revealed, until) = await sessions.RevealAsync(secret, body.Minutes is { } minutes ? TimeSpan.FromMinutes(minutes) : null, ct);
        // Ended meanwhile (a concurrent tenth entry, a sign-out elsewhere): as the request would have been answered later.
        if (!revealed) return await EndedAsync(http, user.Id, hub);
        if (Sessions.SubjectOf(secret) is { } subject) await hub.DiscreetRevealedAsync(subject, CancellationToken.None);
        return TypedResults.Ok(new DiscreetView(true, until));
    }

    /// <summary>Hides the discreet vaults in this session again, revealed or not: always 204.</summary>
    private static async Task<NoContent> HideAsync(HttpContext http, Sessions sessions, SyncHub hub, CancellationToken ct)
    {
        var secret = http.Request.Cookies[CallerMiddleware.SessionCookie]!;
        await sessions.HideAsync(secret, ct);
        if (Sessions.SubjectOf(secret) is { } subject) await hub.DiscreetHiddenAsync(subject, CancellationToken.None);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Marks one of her vaults, her own or one shared with her, discreet or not; only while the session shows the
    /// discreet vaults. Otherwise, and for a name she doesn't have, the 404 of a vault she doesn't have, whether or not
    /// the vault exists or is discreet. The vault Skills never is.
    /// </summary>
    private static async Task<NoContent> MarkAsync(
        string vault, MarkDiscreetRequest body, RequestCaller caller, DiscreetVaults discreet, SyncHub hub, Vaults.VaultCatalog catalog,
        Search.SearchIndex index, MongoDB.Driver.IMongoDatabase db, CancellationToken ct)
    {
        var user = caller.User!;
        var visible = await caller.OpenVaultsAsync(ct);
        var session = caller.Session!;
        var access = (session.Revealed ? visible.FirstOrDefault(v => v.Name == vault) : null)
            ?? throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        if (access.IsSkillsVault) throw ApiErrors.BadRequest("The vault Skills can't be discreet.");

        // Every vault the session opens but Skills, should the list not open (Decision 2).
        var all = visible.Concat(session.Hidden).Where(v => !v.IsSkillsVault).Select(v => v.Id).Distinct(StringComparer.Ordinal).ToList();
        // A discreet vault's text stays on this server (BYOK spec): her own vault leaves TensorX first, decided from its
        // stored meta, so that a choice and a copy of the key kept while BYOK is switched off go too; while the page decides,
        // it moves to the internal model from any provider, and no longer follows the admin's default (the providers admin
        // design §12). Its members are told the provider changed, as for any switch.
        if (body.Discreet && access.IsOwner && access.Membership is null)
        {
            var page = index.Providers.Page is not null;
            var wasOn = page ? access.Vault.EmbeddingProvider != Search.EmbeddingProviders.Internal : access.Vault.EmbeddingProvider == Search.Byok.Provider;
            await (page ? catalog.KeepOnServerAsync(access.Vault, ct) : catalog.LeaveByokAsync(access.Vault, ct));
            index.CatchUp(access.Vault);
            if (wasOn && await catalog.IsSharedAsync(null, access.Id, ct))
            {
                await Sharing.VaultEvents.RecordAsync(db, access.Id, Sharing.VaultEvents.ProviderChanged, null, catalog.Now, ct);
            }
        }

        await discreet.SetAsync(user.Id, caller.UserKey!, access.Id, body.Discreet, all, ct);
        if (access.IsOwner && access.Membership is null) access.Vault.Discreet = body.Discreet;
        await hub.DiscreetChangedAsync(user.Id, access.Id, CancellationToken.None);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// The note open in the tab (Decision 12): while the session shows the discreet vaults and it is a note of one, it is
    /// recorded, sealed, for one late save should the reveal time out; any other note, or none, forgets it. While hidden
    /// nothing changes, so a marker left by a time-out stays for its save. Always 204, whatever the vault or the path:
    /// the answer tells nothing.
    /// </summary>
    private static async Task<NoContent> OpenNoteAsync(OpenNoteRequest body, HttpContext http, RequestCaller caller, Sessions sessions, CancellationToken ct)
    {
        var session = caller.Session!;
        if (!session.Revealed) return TypedResults.NoContent();
        var secret = http.Request.Cookies[CallerMiddleware.SessionCookie]!;
        if (Sessions.SubjectOf(secret) is not { } subject) return TypedResults.NoContent();

        byte[]? marker = null;
        if (body.Vault is not null && LateSave.Of(body.Vault, body.Path) is { } note)
        {
            var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(v => v.Name == note.Vault);
            if (access is not null && session.IsDiscreet(access.Id))
            {
                marker = new LateSave(access.Id, access.Name, note.Path).Seal(caller.User!.Id, caller.UserKey!, subject);
            }
        }

        await sessions.SetLateSaveAsync(secret, marker, ct);
        return TypedResults.NoContent();
    }

    /// <summary>The status and body <see cref="CallerMiddleware"/> gives a request of an ended session; here the cookie
    /// also goes and the session's sockets are checked.</summary>
    private static async Task<JsonHttpResult<ApiError>> EndedAsync(HttpContext http, string userId, SyncHub hub)
    {
        await hub.SubjectsEndedAsync(userId, CancellationToken.None);
        AccountApi.ClearSessionCookie(http);
        return TypedResults.Json(new ApiError(CallerMiddleware.SignInSentence), statusCode: StatusCodes.Status401Unauthorized);
    }

    private static ILogger Log(ILoggerFactory logs) => logs.CreateLogger(typeof(DiscreetApi).FullName!);
}
