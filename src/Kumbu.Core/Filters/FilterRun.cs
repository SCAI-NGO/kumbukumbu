// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Queries;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Filters;

/// <summary>One run of a filter for a command (<c>curl --filter</c>, <c>filter run</c>, Update from source), with the words
/// of its outcome: the output, or the error to answer with.</summary>
public static class FilterRun
{
    public const string SwitchedOff = "filters are switched off on this server";

    /// <summary>The arguments of <c>--arg name=value</c>, repeated: by name, each value as given; or the refusal.</summary>
    public static (Dictionary<string, IReadOnlyList<string>> Arguments, ShellResult? Error) ParseArgs(string command, IEnumerable<string> args)
    {
        var arguments = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        foreach (var arg in args)
        {
            var eq = arg.IndexOf('=');
            if (eq <= 0) return (arguments, Invalid($"{command}: --arg {arg}: give a filter's parameter as name=value (--arg band=5)"));
            arguments[arg[..eq]] = [.. arguments.GetValueOrDefault(arg[..eq]) ?? [], arg[(eq + 1)..]];
        }

        return (arguments, null);
    }

    /// <summary>Runs <paramref name="filter"/> on <paramref name="input"/> with <paramref name="arguments"/>.</summary>
    /// <param name="quote">Whether a failure may quote the data: false when the output goes into a file, so that nothing
    /// of the data reaches the model (spec §3, 9).</param>
    /// <param name="deadline">For a command of the shell: when it must have answered, the run stopped by then.</param>
    public static async Task<(byte[]? Output, ShellResult? Error)> RunAsync(
        string command, IFilterRunner runner, ListedFilter filter, IReadOnlyDictionary<string, IReadOnlyList<string>> arguments, ReadOnlyMemory<byte> input, bool quote,
        FilterDeadline? deadline, CancellationToken ct)
    {
        IReadOnlyDictionary<string, Value> values;
        try
        {
            values = filter.Script.Bind(arguments);
        }
        catch (QueryError e)
        {
            return (null, Invalid(e.Code == "filter" ? CantRun(command, filter) : $"{command}: {e.Message}"));
        }

        if (input.Length > AttachmentFormat.MaxBytes) return (null, Invalid($"{command}: the input is larger than 15 MB, the limit for a filter"));
        if (AttachmentFormat.TextProblem("", input.Span) is not null) return (null, Invalid($"{command}: {filter.Name} takes text, and the input isn't UTF-8 text"));

        var nothing = quote ? "" : "; nothing was written";
        using var budget = deadline?.Start();
        using var linked = budget is null ? null : CancellationTokenSource.CreateLinkedTokenSource(ct, budget.Token);
        FilterResult result;
        try
        {
            result = await runner.RunAsync(new FilterJob(filter.Name, filter.Script.Code, values, input), linked?.Token ?? ct);
        }
        catch (OperationCanceledException) when (budget is { IsCancellationRequested: true } && !ct.IsCancellationRequested)
        {
            return (null, ShellResult.Error($"{command}: {filter.Name} stopped after {FilterDeadline.Shell.TotalSeconds:0} s, the limit for a command that runs a filter, waiting for the server and starting Python included{nothing}")
                with { Kind = ShellErrorKind.Refused });
        }

        var after = Seconds(result.Duration);
        switch (result.Outcome)
        {
            case FilterOutcome.Done when AttachmentFormat.TextProblem("", result.Output) is not null:
                return (null, Invalid($"{command}: {filter.Name} wrote something that isn't UTF-8 text{nothing}"));
            case FilterOutcome.Done:
                return (result.Output, null);
            case FilterOutcome.Busy:
                return (null, ShellResult.Error($"{command}: {result.Reason ?? "the server is running as many filters as it may"}; try again in a minute") with { Kind = ShellErrorKind.Unavailable });
            case FilterOutcome.Stopped:
                return (null, ShellResult.Error($"{command}: {filter.Name} {result.Reason ?? "was stopped"}{nothing}") with { Kind = ShellErrorKind.Refused });
            default:
                var error = result.Error ?? new FilterError("Error", null, "", "");
                var where = error.Line is { } line ? $" at line {line.ToString(CultureInfo.InvariantCulture)}" : "";
                var head = $"{command}: {filter.Name} failed after {after}: {error.Type}{where}";
                if (!quote) return (null, ShellResult.Error(head + nothing) with { Kind = ShellErrorKind.Invalid });
                var printed = error.Printed.TrimEnd('\n');
                if (printed.Length > 0) head += "\nIt printed before the error:\n" + printed + (error.Traceback.Length > 0 ? "\n" : "");
                return (null, ShellResult.Error(error.Traceback.Length > 0 ? head + "\n" + error.Traceback.TrimEnd() : head) with { Kind = ShellErrorKind.Invalid });
        }
    }

    /// <summary>The answer to a filter whose header has problems: the problems themselves, so that one call says what to fix.</summary>
    public static string CantRun(string command, ListedFilter filter, string what = "") =>
        $"{command}: {what}{filter.Name} can't run ('filter inspect {SectionQuote(filter)}' shows its header): {string.Join(" ", filter.Script.Problems)}";

    /// <summary>"3.1 MB through deadband": what the filter made of the input, for the answer line.</summary>
    public static string Through(ListedFilter filter, int inputBytes) => $"from {AttachmentText.Size(inputBytes)} through {filter.Name}";

    private static string Seconds(TimeSpan duration) => duration.TotalSeconds.ToString("0.0", CultureInfo.InvariantCulture) + " s";

    private static string SectionQuote(ListedFilter filter) => filter.Path is { } path ? Sections.SectionLookup.Quote(path) : filter.Name;

    private static ShellResult Invalid(string message) => ShellResult.Error(message) with { Kind = ShellErrorKind.Invalid };
}

/// <summary>
/// When a filter run started from the shell must have answered (ADR 0159): <see cref="Shell"/> after the command came in,
/// fetching, waiting for a slot and starting Python included. MCP clients give up on a call after 60 s (Claude Code's
/// <c>tools/call</c> does), and the server's own limit counts from the process's start, so without it an agent would read
/// "the operation timed out" instead of why.
/// </summary>
public sealed record FilterDeadline(TimeProvider Time, DateTimeOffset At)
{
    public static readonly TimeSpan Shell = TimeSpan.FromSeconds(45);

    /// <summary>The deadline of a command that came in now.</summary>
    public static FilterDeadline From(TimeProvider time) => new(time, time.GetUtcNow() + Shell);

    /// <summary>A token source cancelled at the deadline, by this deadline's clock.</summary>
    internal CancellationTokenSource Start()
    {
        var left = At - Time.GetUtcNow();
        return new CancellationTokenSource(left > TimeSpan.Zero ? left : TimeSpan.Zero, Time);
    }
}
