// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;

namespace Kumbu.Core.Sh;

/// <summary>What <see cref="IHistoryCursors.MoveAsync"/> found: whether the caller keeps cursors at all (an API key or a
/// connected app does, a session doesn't), and the time of its previous call on the path, null on the first.</summary>
public sealed record HistoryCursor(bool Kept, DateTime? Previous);

/// <summary>The cursors of <c>history &lt;folder&gt; --since last</c> (ADR 0129): one time per caller and path, kept by the
/// server, nothing of the notes.</summary>
public interface IHistoryCursors
{
    /// <summary>The previous call's time on <paramref name="path"/>, and the cursor moved to <paramref name="now"/>.</summary>
    Task<HistoryCursor> MoveAsync(VaultPath path, DateTime now, CancellationToken ct);
}

/// <summary>A caller without cursors: the web console, tests.</summary>
public sealed class NoHistoryCursors : IHistoryCursors
{
    public static readonly NoHistoryCursors Instance = new();

    public Task<HistoryCursor> MoveAsync(VaultPath path, DateTime now, CancellationToken ct) => Task.FromResult(new HistoryCursor(false, null));
}
