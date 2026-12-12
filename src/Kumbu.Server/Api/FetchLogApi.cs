// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Curl;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A summary row: how many fetches a person's app made of a source (null for URLs given as they are), and when
/// the last was. <c>person</c> is "deleted user" for a redacted entry, <c>app</c> "-" where it isn't shown.</summary>
public sealed record FetchSummaryView(int Count, string Person, string App, string? Source, DateTimeOffset Last);

/// <summary>One fetch tried: <c>status</c> the HTTP status or a refusal's reason (<c>not_allowed</c>, <c>rate_limited</c>,
/// …); <c>host</c> and <c>path</c> of the URL, never its query string; <c>target</c> the attachment written, if any;
/// <c>tries</c>, how many refusals of one kind the
/// entry stands for.</summary>
public sealed record FetchEntryView(
    DateTimeOffset At, string Person, string App, string? Source, string Host, string Path, string? Target, string Status, long Bytes, long DurationMs,
    string? ContentType, string? Sniffed, int Tries = 1);

/// <summary>A fetch log over <c>days</c>: the summary, and the entries, newest first, 200 at a time; <c>next</c>, passed
/// back as <c>before</c>, gives the older ones (none: there are no more).</summary>
public sealed record FetchLogView(int Days, IReadOnlyList<FetchSummaryView> Summary, IReadOnlyList<FetchEntryView> Entries, string? Next = null);

/// <summary>
/// A vault's fetch log for its window in the web app (named sources and curl design §6.3, §7), as <c>curl log</c> gives
/// it: the owner and maintainers see every entry, a member her own. And a person's own fetches, of every vault and none,
/// for her session only ("Fetches of my apps", audit 0.8.0, D3): the one view of the fetches without a vault. Both stay
/// while curl is off: the Wikipedia articles' fetches (ADR 0060) are logged too.
/// </summary>
public static class FetchLogApi
{
    /// <summary>The periods the window offers.</summary>
    private static readonly int[] Periods = [1, 7, 90];

    public static void MapFetchLogApi(this IEndpointRouteBuilder app)
    {
        // Not behind FetchSitesApi.Switched: the log is what was fetched, and what an agent's Wikipedia fetches wrote (ADR 0060)
        // stays visible where curl was switched off after a key got "May fetch from the web".
        var api = app.MapGroup("/api/vaults/{vault}").AddEndpointFilter(ApiErrors.Filter);
        api.MapGet("fetches", ListAsync).Errors(400, 401, 404);
        app.MapGroup("/api/account").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance)
            .MapGet("/fetches", MineAsync).Errors(400, 401, 403, 404);
    }

    private static async Task<Ok<FetchLogView>> ListAsync(string vault, int? days, string? before, RequestCaller caller, FetchLog log, TimeProvider time, CancellationToken ct)
    {
        if (!(await caller.OpenVaultsAsync(ct)).Any(a => a.Name == vault)) throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        return TypedResults.Ok(await ViewAsync(caller, log, Query(vault, days, before, time, own: false), days ?? 7, null, ct));
    }

    /// <summary>Her own fetches, every vault she has now and none; not those of an app that covers only hidden vaults.</summary>
    private static async Task<Ok<FetchLogView>> MineAsync(
        int? days, string? before, RequestCaller caller, FetchLog log, ApiKeys keys, Connections connections, TimeProvider time, CancellationToken ct) =>
        TypedResults.Ok(await ViewAsync(caller, log, Query(null, days, before, time, own: true), days ?? 7, await FetchSitesApi.HiddenAppsAsync(caller, keys, connections, ct), ct));

    private static FetchLogQuery Query(string? vault, int? days, string? before, TimeProvider time, bool own)
    {
        var period = days ?? 7;
        if (!Periods.Contains(period)) throw ApiErrors.BadRequest("The fetch log is shown over 1, 7 or 90 days.");
        var cursor = before is null ? null : FetchCursor.Parse(before) ?? throw ApiErrors.BadRequest("'before' is the 'next' of an earlier page.");
        return new FetchLogQuery(vault, null, time.GetUtcNow().UtcDateTime.AddDays(-period), cursor, own);
    }

    private static async Task<FetchLogView> ViewAsync(RequestCaller caller, FetchLog log, FetchLogQuery query, int period, IReadOnlySet<string>? hiddenApps, CancellationToken ct)
    {
        var summary = await log.SummaryAsync(caller, query, ct, hiddenApps);
        var entries = await log.ListAsync(caller, query, FetchLog.MaxList, ct, hiddenApps);
        return new FetchLogView(
            period,
            [.. summary.Select(r => new FetchSummaryView(r.Count, r.Person, r.App, r.Source?.Value, Utc(r.Last)))],
            [.. entries.Select(e => new FetchEntryView(
                Utc(e.At), e.Person, e.App, e.Source?.Value, e.Host, e.Path, e.Target?.Value, e.Status, e.Bytes, (long)e.Duration.TotalMilliseconds, e.ContentType, e.Sniffed, e.Tries))],
            entries.Count == FetchLog.MaxList ? new FetchCursor(entries[^1].At, entries[^1].Id).ToString() : null);
    }

    private static DateTimeOffset Utc(DateTime at) => new(DateTime.SpecifyKind(at, DateTimeKind.Utc), TimeSpan.Zero);
}
