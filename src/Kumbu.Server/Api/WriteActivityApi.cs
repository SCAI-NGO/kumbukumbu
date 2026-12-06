// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Calendar;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>One day: <c>day</c> as <c>yyyy-MM-dd</c> in the zone asked for; the viewer's own writes, other people's and agents'.</summary>
public sealed record WriteActivityDayView(string Day, int You, int Others, int Agents);

/// <summary>A vault's days, oldest first, under the caller's name for it.</summary>
public sealed record WriteActivityVaultView(string Name, IReadOnlyList<WriteActivityDayView> Days);

/// <summary>The chart's days (<c>KUMBU_ACTIVITY_DAYS</c>) and each vault's counts over them.</summary>
public sealed record WriteActivityView(int Days, IReadOnlyList<WriteActivityVaultView> Vaults);

/// <summary>
/// The activity chart (activity chart design §4): how much was written per day into each vault the session shows, split
/// into her own writes by hand, other people's and agents'. Sessions only, as the History is: it tells writers apart.
/// </summary>
public static class WriteActivityApi
{
    public static void MapWriteActivityApi(this IEndpointRouteBuilder app) =>
        app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter)
            .MapGet("/write-activity", GetAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 503);

    /// <summary><c>zone</c>: the IANA zone whose days the counts fall on (the browser's), UTC without one. <c>vault</c>: that
    /// vault alone; without, every vault the session shows, so a hidden discreet vault is never counted in.</summary>
    private static async Task<Ok<WriteActivityView>> GetAsync(string? zone, string? vault, RequestCaller caller, VaultCatalog catalog, CancellationToken ct)
    {
        var tz = zone is null ? TimeZoneInfo.Utc : Zones.Find(zone) ?? throw ApiErrors.BadRequest("zone is an IANA time zone, such as Europe/Vienna.");
        var hidden = await caller.HiddenIdsAsync(ct);
        var vaults = (await caller.OpenVaultsAsync(ct)).Where(a => !hidden.Contains(a.Id) && (vault is null || a.Name == vault)).ToList();
        if (vault is not null && vaults.Count == 0) throw ApiErrors.NotFound($"You have no vault named '{vault}'.");

        var now = catalog.Now;
        var views = new List<WriteActivityVaultView>();
        foreach (var access in vaults.OrderBy(a => a.Name, StringComparer.Ordinal))
        {
            var you = WriteActivity.PersonTag(access.IsOwner && access.Membership is null, access.WriterId);
            var days = await catalog.Activity.DaysAsync(access.Vault, you, tz, now, ct);
            views.Add(new WriteActivityVaultView(access.Name, [.. days.Select(d => new WriteActivityDayView(d.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), d.You, d.Others, d.Agents))]));
        }

        return TypedResults.Ok(new WriteActivityView(catalog.Activity.Days, views));
    }
}
