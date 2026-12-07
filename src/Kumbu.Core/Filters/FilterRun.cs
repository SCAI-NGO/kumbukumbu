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
    public static async Task<(byte[]? Output, ShellResult? Error)> RunAsync(
        string command, IFilterRunner runner, ListedFilter filter, IReadOnlyDictionary<string, IReadOnlyList<string>> arguments, ReadOnlyMemory<byte> input, bool quote, CancellationToken ct)
    {
        IReadOnlyDictionary<string, Value> values;
        try
        {
            values = filter.Script.Bind(arguments);
        }
        catch (QueryError e)
        {
            return (null, Invalid(e.Code == "filter"
                ? $"{command}: {filter.Name} can't run; 'filter inspect {SectionQuote(filter)}' shows why"
                : $"{command}: {e.Message}"));
        }

        if (input.Length > AttachmentFormat.MaxBytes) return (null, Invalid($"{command}: the input is larger than 15 MB, the limit for a filter"));
        if (AttachmentFormat.TextProblem("", input.Span) is not null) return (null, Invalid($"{command}: {filter.Name} takes text, and the input isn't UTF-8 text"));

        var result = await runner.RunAsync(new FilterJob(filter.Name, filter.Script.Code, values, input), ct);
        var after = Seconds(result.Duration);
        var nothing = quote ? "" : "; nothing was written";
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
                return (null, ShellResult.Error(quote && error.Traceback.Length > 0 ? head + "\n" + error.Traceback.TrimEnd() : head + nothing) with { Kind = ShellErrorKind.Invalid });
        }
    }

    /// <summary>"3.1 MB through deadband": what the filter made of the input, for the answer line.</summary>
    public static string Through(ListedFilter filter, int inputBytes) => $"from {AttachmentText.Size(inputBytes)} through {filter.Name}";

    private static string Seconds(TimeSpan duration) => duration.TotalSeconds.ToString("0.0", CultureInfo.InvariantCulture) + " s";

    private static string SectionQuote(ListedFilter filter) => filter.Path is { } path ? Sections.SectionLookup.Quote(path) : filter.Name;

    private static ShellResult Invalid(string message) => ShellResult.Error(message) with { Kind = ShellErrorKind.Invalid };
}
