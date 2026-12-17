// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;

namespace Kumbu.Server.Drives;

/// <summary>
/// A person's requests through the web app that reach a drive's server, at most <see cref="PerPerson"/> at once, and
/// besides them at most <see cref="CountsPerPerson"/> of the picker's folder counts, each of which walks up to a thousand
/// folders: neither a script nor a slow server makes the server hold many listings for one person, and counts under way
/// don't keep her from browsing, adding a drive or changing its folders. One more waits up to <see cref="Wait"/> for a
/// turn, as the picker asks for several folders at once, and is refused after it.
/// </summary>
public sealed class DriveCalls
{
    public const int PerPerson = 2, CountsPerPerson = 2;

    public static readonly TimeSpan Wait = TimeSpan.FromSeconds(30);

    private readonly ConcurrentDictionary<(string User, bool Count), SemaphoreSlim> _people = new();

    /// <summary>The tests' way to a shorter <see cref="Wait"/>.</summary>
    internal TimeSpan WaitTime { get; init; } = Wait;

    /// <summary>A turn, for a folder count where <paramref name="count"/>, disposed of when the request is done; null where
    /// none came free in time.</summary>
    public async Task<IDisposable?> EnterAsync(string userId, bool count, CancellationToken ct)
    {
        var gate = _people.GetOrAdd((userId, count), k => new SemaphoreSlim(k.Count ? CountsPerPerson : PerPerson));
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
