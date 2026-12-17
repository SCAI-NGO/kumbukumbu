// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;

namespace Kumbu.Server.Drives;

/// <summary>
/// A person's requests through the web app that reach a drive's server, at most <see cref="PerPerson"/> at once: neither
/// a script nor a slow server makes the server hold many listings for one person. One more waits up to
/// <see cref="Wait"/> for a turn, as the picker asks for several folders at once, and is refused after it.
/// </summary>
public sealed class DriveCalls
{
    public const int PerPerson = 2;

    public static readonly TimeSpan Wait = TimeSpan.FromSeconds(30);

    private readonly ConcurrentDictionary<string, SemaphoreSlim> _people = new(StringComparer.Ordinal);

    /// <summary>The tests' way to a shorter <see cref="Wait"/>.</summary>
    internal TimeSpan WaitTime { get; init; } = Wait;

    /// <summary>A turn, disposed of when the request is done; null where none came free in time.</summary>
    public async Task<IDisposable?> EnterAsync(string userId, CancellationToken ct)
    {
        var gate = _people.GetOrAdd(userId, _ => new SemaphoreSlim(PerPerson));
        return await gate.WaitAsync(WaitTime, ct) ? new Turn(gate) : null;
    }

    private sealed class Turn(SemaphoreSlim gate) : IDisposable
    {
        private int _left;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _left, 1) == 0) gate.Release();
        }
    }
}
