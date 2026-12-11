// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Queries;

namespace Kumbu.Core.Filters;

/// <summary>Runs a filter's code on its input in the server's sandbox (import filters spec §7): Pyodide under Deno, a
/// process per run, no network, nothing of the vault but the input, within a time and memory limit.</summary>
public interface IFilterRunner
{
    Task<FilterResult> RunAsync(FilterJob job, CancellationToken ct);
}

/// <param name="Name">The filter's name as it is shown: a built-in's name, or its path.</param>
public sealed record FilterJob(string Name, string Code, IReadOnlyDictionary<string, Value> Params, ReadOnlyMemory<byte> Input);

public enum FilterOutcome
{
    /// <summary>The code ended well; <see cref="FilterResult.Output"/> is what it printed.</summary>
    Done,

    /// <summary>The code raised; <see cref="FilterResult.Error"/> says what.</summary>
    Failed,

    /// <summary>Stopped by a limit (time, memory, output); <see cref="FilterResult.Reason"/> says which.</summary>
    Stopped,

    /// <summary>No slot came free in time; nothing ran.</summary>
    Busy,
}

/// <param name="Reason">For <see cref="FilterOutcome.Stopped"/> and <see cref="FilterOutcome.Busy"/>: the words after
/// the filter's name, such as "stopped after 60 s, the limit for a run".</param>
public sealed record FilterResult(FilterOutcome Outcome, byte[] Output, TimeSpan Duration, FilterError? Error = null, string? Reason = null)
{
    public static FilterResult Done(byte[] output, TimeSpan duration) => new(FilterOutcome.Done, output, duration);
}

/// <summary>A Python exception: its type, the line of the filter's code it was raised at (null when not in the code),
/// its message, the traceback with what the code wrote to stderr, and what it printed before the exception (its last
/// 2,000 characters), which agents debug a filter with. The message, the traceback and the printed text may quote the data.</summary>
public sealed record FilterError(string Type, int? Line, string Message, string Traceback, string Printed = "");
