// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Curl;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A summary row: how many fetches a person's app made of a source (null for URLs given as they are), and when
/// the last was. <c>person</c> is "deleted user" for a redacted entry, <c>app</c> "-" where it isn't shown.</summary>
public sealed record FetchSummaryView(int Count, string Person, string App, string? Source, DateTimeOffset Last);

/// <summary>One fetch tried: <c>status</c> the HTTP status or a refusal's reason (<c>not_allowed</c>, <c>rate_limited</c>,
/// …); <c>host</c> and <c>path</c> of the URL, never its query string; <c>target</c> the attachment written, if any.</summary>
public sealed record FetchEntryView(
    DateTimeOffset At, string Person, string App, string? Source, string Host, string Path, string? Target, string Status, long Bytes, long DurationMs,
    string? ContentType, string? Sniffed);

/// <summary>The vault's fetch log over <c>days</c>: the summary, and the entries, newest first, at most 200.</summary>
public sealed record FetchLogView(int Days, IReadOnlyList<FetchSummaryView> Summary, IReadOnlyList<FetchEntryView> Entries);

/// <summary>
/// A vault's fetch log for its window in the web app (named sources and curl design §6.3, §7), as <c>curl log</c> gives
/// it: the owner and maintainers see every entry, a member her own. Without curl on the server it isn't there (404).
/// </summary>
public static class FetchLogApi
{
    /// <summary>The periods the window offers.</summary>
    private static readonly int[] Periods = [1, 7, 90];

    public static void MapFetchLogApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/vaults/{vault}").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(FetchSitesApi.Switched);
        api.MapGet("fetches", ListAsync).Errors(400, 401, 404);
    }

    private static async Task<Ok<FetchLogView>> ListAsync(string vault, int? days, RequestCaller caller, FetchLog log, TimeProvider time, CancellationToken ct)
    {
        var period = days ?? 7;
        if (!Periods.Contains(period)) throw ApiErrors.BadRequest("The fetch log is shown over 1, 7 or 90 days.");
        if (!(await caller.OpenVaultsAsync(ct)).Any(a => a.Name == vault)) throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        var query = new FetchLogQuery(vault, null, time.GetUtcNow().UtcDateTime.AddDays(-period));
        var summary = await log.SummaryAsync(caller, query, ct);
        var entries = await log.ListAsync(caller, query, FetchLog.MaxList, ct);
        return TypedResults.Ok(new FetchLogView(
            period,
            [.. summary.Select(r => new FetchSummaryView(r.Count, r.Person, r.App, r.Source?.Value, Utc(r.Last)))],
            [.. entries.Select(e => new FetchEntryView(
                Utc(e.At), e.Person, e.App, e.Source?.Value, e.Host, e.Path, e.Target?.Value, e.Status, e.Bytes, (long)e.Duration.TotalMilliseconds, e.ContentType, e.Sniffed))]));
    }

    private static DateTimeOffset Utc(DateTime at) => new(DateTime.SpecifyKind(at, DateTimeKind.Utc), TimeSpan.Zero);
}
