// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;

namespace Kumbu.Core.Curl;

/// <summary>
/// The fetch log for <c>curl log</c> (named sources spec §7), implemented by the server: one entry per fetch tried,
/// refusals included. Which entries the caller sees is the server's to decide (a vault's owner and maintainers all of
/// its entries, a member her own); <c>curl</c> only formats them.
/// </summary>
public interface IFetchLog
{
    /// <summary>The entries <paramref name="query"/> asks for, counted by person, app and source, the most recent first.</summary>
    Task<IReadOnlyList<FetchSummaryRow>> SummaryAsync(FetchLogQuery query, CancellationToken ct);

    /// <summary>The entries <paramref name="query"/> asks for, newest first, at most <paramref name="limit"/>.</summary>
    Task<IReadOnlyList<FetchLogEntry>> ListAsync(FetchLogQuery query, int limit, CancellationToken ct);
}

/// <summary>Which entries: of a vault (by its name, as the caller names it; null for every vault the caller can see the
/// log of), of a source (its path), since a time (UTC), older than <paramref name="Before"/> (paging), and with
/// <paramref name="Own"/> only the caller's own, of every vault and none ("Fetches of my apps").</summary>
public sealed record FetchLogQuery(string? Vault, VaultPath? Source, DateTime? Since, FetchCursor? Before = null, bool Own = false);

/// <summary>Where a page of the list ends: the entries older than <paramref name="At"/>, and at that time those whose id
/// sorts below <paramref name="Id"/> (none: every entry at that time is left out).</summary>
public sealed record FetchCursor(DateTime At, string? Id = null)
{
    /// <summary>As the web app passes it back: ticks and the id.</summary>
    public override string ToString() => $"{At.Ticks}-{Id}";

    public static FetchCursor? Parse(string? text)
    {
        if (text is null) return null;
        var dash = text.IndexOf('-');
        return dash > 0 && long.TryParse(text.AsSpan(0, dash), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var ticks)
            && ticks >= DateTime.MinValue.Ticks && ticks <= DateTime.MaxValue.Ticks
            ? new FetchCursor(new DateTime(ticks, DateTimeKind.Utc), text[(dash + 1)..] is { Length: > 0 } id ? id : null)
            : null;
    }
}

/// <summary>A row of the summary: how many fetches a person's app made of a source (null for URLs given as they are),
/// and when the last was. <paramref name="Person"/> is "deleted user" for a redacted entry.</summary>
public sealed record FetchSummaryRow(int Count, string Person, string App, VaultPath? Source, DateTime Last);

/// <summary>One fetch tried: who, with which app, the source (if any), the URL's host and path without its query string,
/// the target (if written), the status (the HTTP status, or a refusal's reason as <see cref="FetchRefusals"/> names it),
/// bytes, duration, and the content types declared and sniffed; <paramref name="Id"/> for paging, and
/// <paramref name="Tries"/>, how many refusals of the same kind the entry stands for (refusals past a bound are counted
/// in the last one, not logged one by one).</summary>
public sealed record FetchLogEntry(
    DateTime At, string Person, string App, VaultPath? Source, string Host, string Path, VaultPath? Target, string Status, long Bytes, TimeSpan Duration,
    string? ContentType = null, string? Sniffed = null, string? Id = null, int Tries = 1);
