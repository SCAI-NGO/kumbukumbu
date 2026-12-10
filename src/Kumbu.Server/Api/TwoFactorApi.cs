// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>The account's second factor (ADR 0135): <c>enabled</c>, how many recovery codes are left, since when.</summary>
public sealed record TwoFactorView(bool Enabled, int RecoveryCodesLeft, DateTime? EnabledAt);

/// <summary>A new secret for the authenticator app, in Base32 and as the <c>otpauth://</c> URI its QR code shows. Nothing
/// is stored: the browser sends the secret back with the first code.</summary>
public sealed record TwoFactorSetupView(string Secret, string Uri);

/// <summary>The secret from <c>POST /api/account/two-factor/setup</c>, a current code it makes, and the password: the
/// password window alone would let a stolen session enrol a factor of its own, which then passes every step-up.</summary>
public sealed record EnableTwoFactorRequest(string Secret, string Code, string Password);

/// <summary>New recovery codes take the password or a current code: a stolen session alone could otherwise make a set of its own.</summary>
public sealed record NewRecoveryCodesRequest(string? Password = null, string? Code = null);

/// <summary>The recovery codes, shown here once and never again.</summary>
public sealed record RecoveryCodesView(IReadOnlyList<string> RecoveryCodes);

/// <summary>Turning a second factor off, one's own or, for an admin, someone else's: the acting person's password, or a
/// current code of their own second factor (ADR 0136).</summary>
public sealed record TwoFactorOffRequest(string? Password = null, string? Code = null);

/// <summary>The second factor's endpoints, for a signed-in session only; each may be called while the server requires a
/// second factor and the session has none yet (<see cref="TwoFactorSetupMetadata"/>), but the admin's removal.</summary>
public static class TwoFactorApi
{
    public static void MapTwoFactorApi(this IEndpointRouteBuilder app)
    {
        var account = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        account.MapGet("/account/two-factor", StatusAsync).WithMetadata(TwoFactorSetupMetadata.Instance).Errors(401, 403);
        // A new secret stores nothing and needs the password lately given; turning it on takes the password itself, and new
        // recovery codes the password or a code: never the window alone (two-factor design §3).
        account.MapPost("/account/two-factor/setup", Setup).WithMetadata(TwoFactorSetupMetadata.Instance, PasswordWindowMetadata.Instance).Errors(401, 403);
        account.MapPost("/account/two-factor", EnableAsync).WithMetadata(TwoFactorSetupMetadata.Instance).Errors(400, 401, 403, 409, 429);
        account.MapPost("/account/two-factor/recovery-codes", NewRecoveryCodesAsync).Errors(400, 401, 403, 409, 429);
        // Takes the password or a code itself (ADR 0136).
        account.MapPost("/account/two-factor/delete", DisableAsync).Errors(400, 401, 403, 404, 429);
        account.MapPost("/admin/users/{id}/two-factor/delete", RemoveAsync).Errors(400, 401, 403, 404, 429);
    }

    private static async Task<Ok<TwoFactorView>> StatusAsync(RequestCaller caller, UserCatalog users, CancellationToken ct)
    {
        var (enabled, left, since) = await users.TwoFactor.StatusAsync(caller.User!.Id, ct) ?? (false, 0, null);
        return TypedResults.Ok(new TwoFactorView(enabled, left, since));
    }

    private static Ok<TwoFactorSetupView> Setup(RequestCaller caller)
    {
        var secret = TwoFactor.NewSecret();
        return TypedResults.Ok(new TwoFactorSetupView(secret, Totp.Uri(TwoFactor.Issuer, caller.User!.Username, secret)));
    }

    private static async Task<Ok<RecoveryCodesView>> EnableAsync(
        EnableTwoFactorRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, ILoggerFactory logs,
        CancellationToken ct)
    {
        var user = caller.User!;
        // The password itself, not a code: there is none yet. Every try counts against the password checks, the code's too.
        await AccountApi.RequirePasswordAsync(http, caller, new StepUp(body.Password), "Turning on two-factor sign-in needs your password.", users, sessions, limits, ct);
        IReadOnlyList<string> codes;
        try
        {
            codes = await users.TwoFactor.EnableAsync(user.Id, caller.UserKey!, body.Secret, body.Code, ct);
        }
        catch (TwoFactorWrongException e)
        {
            // A 400, not the sign-in's 401, which would sign the web app out.
            throw ApiErrors.BadRequest(e.Message);
        }

        Log(logs).LogInformation("User {UserId} turned on two-factor sign-in", user.Id);
        return TypedResults.Ok(new RecoveryCodesView(codes));
    }

    private static async Task<Ok<RecoveryCodesView>> NewRecoveryCodesAsync(
        NewRecoveryCodesRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, ILoggerFactory logs,
        CancellationToken ct)
    {
        await AccountApi.RequirePasswordAsync(http, caller, new(body.Password, body.Code), "New recovery codes need your password or a code.", users, sessions, limits, ct);
        var codes = await users.TwoFactor.NewRecoveryCodesAsync(caller.User!.Id, ct)
            ?? throw new ApiException(StatusCodes.Status409Conflict, "Two-factor sign-in is off.");
        Log(logs).LogInformation("User {UserId} made new recovery codes for two-factor sign-in", caller.User!.Id);
        return TypedResults.Ok(new RecoveryCodesView(codes));
    }

    private static async Task<NoContent> DisableAsync(
        TwoFactorOffRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, ILoggerFactory logs,
        CancellationToken ct)
    {
        var user = caller.User!;
        await AccountApi.RequirePasswordAsync(http, caller, new(body.Password, body.Code), "Turning off two-factor sign-in needs your password or a code.", users, sessions, limits, ct);
        if (!await users.TwoFactor.DisableAsync(user.Id, byAdmin: false, ct)) throw ApiErrors.NotFound("Two-factor sign-in is off already.");
        Log(logs).LogInformation("User {UserId} turned off two-factor sign-in", user.Id);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// An admin removes a member's second factor, for a lost phone with no recovery codes left (two-factor design §7):
    /// with the admin's own password or code, checked before anything about the target. Not one's own, which goes in
    /// Settings, nor the primary admin's (L10-03). Logged with both ids; the member is told at their next sign-in.
    /// </summary>
    private static async Task<NoContent> RemoveAsync(
        string id, TwoFactorOffRequest body, HttpContext http, RequestCaller caller, Admin admin, UserCatalog users, Sessions sessions, AccountLimits limits,
        ILoggerFactory logs, CancellationToken ct)
    {
        await admin.RequireAdminAsync(caller.User!, ct);
        await AccountApi.RequirePasswordAsync(http, caller, new(body.Password, body.Code), "Removing someone's two-factor sign-in needs your password.", users, sessions, limits, ct);
        if (id == caller.User!.Id) throw new NotPermittedException("Turn your own two-factor sign-in off in Settings.");
        if (!await users.TwoFactor.DisableAsync(id, byAdmin: true, ct)) throw ApiErrors.NotFound("This user has no two-factor sign-in.");
        Log(logs).LogWarning("Admin {AdminId} removed the two-factor sign-in of user {UserId}", caller.User!.Id, id);
        return TypedResults.NoContent();
    }

    private static ILogger Log(ILoggerFactory logs) => logs.CreateLogger(typeof(TwoFactorApi).FullName!);
}
