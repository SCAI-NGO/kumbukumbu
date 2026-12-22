// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Jobs;
using Kumbu.Core.Notes;
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Jobs;

/// <summary>The background jobs of the vaults the session shows, what needs her first.</summary>
public sealed record JobsView(IReadOnlyList<Job> Jobs);

/// <summary>
/// The Background jobs page (background jobs design §4). Sessions only, as names of files are told; a hidden discreet
/// vault is neither listed nor found.
/// </summary>
public static class JobsApi
{
    public static void MapJobsApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/jobs").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapGet("", async Task<Ok<JobsView>> (BackgroundJobs jobs, CancellationToken ct) => TypedResults.Ok(new JobsView(await jobs.ListAsync(ct)))).Errors(401, 403, 503);
        api.MapGet("/{kind}/{vault}/files", FilesAsync).Errors(401, 403, 404, 503);
        api.MapPost("/semantic-search/{vault}/retry", RetryAsync).Errors(401, 403, 404, 503);
    }

    private static async Task<Ok<JobFiles>> FilesAsync(string kind, string vault, BackgroundJobs jobs, CancellationToken ct, bool failed = false) =>
        TypedResults.Ok(await jobs.FilesAsync(kind, vault, failed, ct) ?? throw NoVault(vault));

    private static async Task<NoContent> RetryAsync(string vault, BackgroundJobs jobs, CancellationToken ct) => await jobs.RetryAsync(vault, ct) switch
    {
        null => throw NoVault(vault),
        false => throw new ApiException(StatusCodes.Status403Forbidden, $"You may only read '{vault}'.", code: Refusals.ReadOnly),
        true => TypedResults.NoContent(),
    };

    private static Exception NoVault(string vault) => ApiErrors.NotFound($"You have no vault named '{vault}'.");
}
