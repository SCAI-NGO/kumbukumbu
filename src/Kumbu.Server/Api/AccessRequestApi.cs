// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Api;

/// <summary>Whether this server takes access requests, for the sign-in page; and the days an unanswered one is kept.</summary>
public sealed record AccessRequestsView(bool Enabled, int Days);

/// <summary>A proof of work to do before sending a request: a number <c>n</c> such that SHA-256 of
/// <c>"{challenge}:{n}"</c> starts with <c>difficulty</c> zero bits.</summary>
public sealed record AccessChallengeView(string Challenge, int Difficulty);

/// <summary>
/// An access request. <c>website</c> is a field the form hides from people: one that fills it in is a script, and is
/// answered as if the request had been taken. <c>nonce</c> is the answer to <c>challenge</c>, in decimal digits.
/// </summary>
public sealed record AccessRequestSubmission(string Name, string Email, string Challenge, string Nonce, string? Message = null, string? Website = null);

public sealed record AdminAccessRequestView(string Id, string Name, string Email, string? Message, DateTime CreatedAt, DateTime ExpiresAt);

/// <summary>The open requests; <c>full</c> while new ones are turned away, and <c>dropped</c>, how many were since one was
/// last taken (L10-05).</summary>
public sealed record AdminAccessRequestListView(AdminAccessRequestView[] Requests, bool Full, long Dropped);

/// <summary>The invitation an access request was answered with, and to whom to send its link; shown once.</summary>
public sealed record AccessRequestInvitedView(string Link, string Name, string Email, AdminInvitationView Invitation);

/// <summary>
/// Access requests (access requests design §4; ADR 0093). Three anonymous endpoints for the sign-in page, which answer 404
/// while <c>KUMBU_ALLOW_ACCESS_REQUEST</c> is off (all but whether it is on); four for admins, which work either way so
/// that the requests left when it was switched off can still be answered until they expire.
/// </summary>
public static class AccessRequestApi
{
    private const string Off = "This server takes no access requests.";

    public static void MapAccessRequestApi(this IEndpointRouteBuilder app)
    {
        var open = app.MapGroup("/api/access-requests").AddEndpointFilter(ApiErrors.Filter).AllowAnonymous();
        open.MapGet("", (IOptions<KumbuOptions> options) => TypedResults.Ok(new AccessRequestsView(options.Value.AccessRequests.Enabled, options.Value.AccessRequests.Days)));
        // POST, so that no cache keeps one and hands it to two people.
        open.MapPost("/challenge", ChallengeAsync).Errors(404);
        open.MapPost("", SubmitAsync).Errors(400, 404, 429);

        var admin = app.MapGroup("/api/admin/access-requests").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        admin.MapGet("", ListAsync).Errors(401, 403);
        admin.MapPost("/{id}/invite", InviteAsync).Errors(401, 403, 404);
        admin.MapPost("/{id}/decline", DeclineAsync).Errors(401, 403, 404);
        admin.MapPost("/decline-all", DeclineAllAsync).Errors(401, 403);
    }

    private static async Task<Ok<AccessChallengeView>> ChallengeAsync(AccessChallenges challenges, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!options.Value.AccessRequests.Enabled) throw ApiErrors.NotFound(Off);
        return TypedResults.Ok(new AccessChallengeView(await challenges.IssueAsync(ct), AccessChallenges.Difficulty));
    }

    /// <summary>
    /// Takes a request. Every request that passes the checks gets the same 202, whether it was taken, its address has one
    /// open already, the list is full or the hidden field was filled in: the answer never tells whether an address asked.
    /// </summary>
    private static async Task<Accepted> SubmitAsync(
        AccessRequestSubmission body, HttpContext http, AccessRequests requests, AccessChallenges challenges, AccountLimits limits, IOptions<KumbuOptions> options,
        CancellationToken ct)
    {
        if (!options.Value.AccessRequests.Enabled) throw ApiErrors.NotFound(Off);
        if (limits.AccessRequest(http) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many requests from your network; try again in an hour.");
        switch (await challenges.CheckAsync(body.Challenge, body.Nonce, ct))
        {
            case ChallengeOutcome.TooSoon:
                throw ApiErrors.BadRequest("That was quicker than anyone types; please send it again.");
            case ChallengeOutcome.Failed:
                throw ApiErrors.BadRequest("The check that you are a person failed; please send it again.");
        }

        if (!string.IsNullOrEmpty(body.Website)) return TypedResults.Accepted((string?)null);
        await requests.SubmitAsync(body.Name, body.Email, body.Message, ct);
        return TypedResults.Accepted((string?)null);
    }

    private static async Task<Ok<AdminAccessRequestListView>> ListAsync(RequestCaller caller, AccessRequests requests, CancellationToken ct)
    {
        var list = await requests.ListAsync(caller.User!, ct);
        return TypedResults.Ok(new AdminAccessRequestListView([.. list.Requests.Select(View)], list.Full, list.Dropped));
    }

    /// <summary>An invitation is a new way in, so it needs the password window, as making one by hand does.</summary>
    private static async Task<Ok<AccessRequestInvitedView>> InviteAsync(string id, RequestCaller caller, AccessRequests requests, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        Security.RequirePasswordWindow(caller);
        var (code, invitation, request) = await requests.InviteAsync(caller.User!, id, ct) ?? throw ApiErrors.NotFound("There is no such open request.");
        return TypedResults.Ok(new AccessRequestInvitedView(Invitations.Link(options.Value.PublicUrl, code), request.Name, request.Email, AccountApi.InvitationView(invitation)));
    }

    private static async Task<NoContent> DeclineAsync(string id, RequestCaller caller, AccessRequests requests, CancellationToken ct) =>
        await requests.DeclineAsync(caller.User!, id, ct) ? TypedResults.NoContent() : throw ApiErrors.NotFound("There is no such open request.");

    private static async Task<NoContent> DeclineAllAsync(RequestCaller caller, AccessRequests requests, CancellationToken ct)
    {
        await requests.DeclineAllAsync(caller.User!, ct);
        return TypedResults.NoContent();
    }

    private static AdminAccessRequestView View(AccessRequestInfo r) => new(r.Id, r.Name, r.Email, r.Message, r.CreatedAt, r.ExpiresAt);
}
