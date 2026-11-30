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
/// log of), of a source (its path), since a time (UTC).</summary>
public sealed record FetchLogQuery(string? Vault, VaultPath? Source, DateTime? Since);

/// <summary>A row of the summary: how many fetches a person's app made of a source (null for URLs given as they are),
/// and when the last was. <paramref name="Person"/> is "deleted user" for a redacted entry.</summary>
public sealed record FetchSummaryRow(int Count, string Person, string App, VaultPath? Source, DateTime Last);

/// <summary>One fetch tried: who, with which app, the source (if any), the URL's host and path without its query string,
/// the target (if written), the status (the HTTP status, or a refusal's reason as <see cref="FetchRefusals"/> names it),
/// bytes, duration, and the content types declared and sniffed.</summary>
public sealed record FetchLogEntry(
    DateTime At, string Person, string App, VaultPath? Source, string Host, string Path, VaultPath? Target, string Status, long Bytes, TimeSpan Duration,
    string? ContentType = null, string? Sniffed = null);
