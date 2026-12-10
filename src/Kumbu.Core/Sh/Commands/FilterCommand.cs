// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Filters;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Sections;

namespace Kumbu.Core.Sh.Commands;

/// <summary>
/// <c>filter</c> (import filters spec §5.2): lists and describes import filters, Python scripts that thin data, and runs one
/// on a file of the vault. The run is the server's, behind <see cref="IFilterRunner"/>; this command finds the filter and the
/// input, checks the target and writes the output with upload semantics, or prints it.
/// </summary>
public sealed class FilterCommand(INoteStore notes, TimeProvider time, AttachmentWriter? files, IFilterRunner? runner, WriterMarks? marks = null) : ICommand
{
    private static readonly Option[] RunSpec = [new('o', "output", TakesValue: true), new(null, "arg", TakesValue: true)];

    private readonly TargetFile _target = new(notes, files, "filter", "filter's output");

    public string Name => "filter";

    public string Usage => "filter ls [path] | inspect <filter> | run <filter> <file> [--arg n=v]... [-o <path>]";

    public string Summary => "import filters, Python scripts that thin data: list, describe, run one on a file (help filter)";

    public string Help => """"
        filter ls [path]
          The import filters: the built-in ones, then the .py files below a path (default: every vault)
          whose docstring header says 'type: filter'. Each with its parameters and what it does, and
          when to use it.
        filter inspect <filter>
          Its description, its prose, its parameters, the input and output it expects, its problems,
          and the line that runs it.
        filter run <filter> <file> [--arg <name>=<value>]... [-o <path>]
          Runs the filter on a text file of the vault (a CSV, JSON, ...; not a note). Without -o the
          output is printed: for small results. With -o <path> it goes into that file and only one
          line comes back, so the data stays out of the model; -o may name the input itself, whose
          history then keeps the unfiltered version. A failure without -o shows what the filter
          printed before it (the last 2,000 characters) above the traceback; with -o it names the
          exception and its line, never the data.

        A filter is a built-in's name, a path to a .py file, or the file name (without .py) of
        exactly one listed filter. A built-in's name always means the built-in; a file of the same
        name runs by its path. curl --filter runs filters on what it fetches (help curl).
        Filters run on the server in Python (Pyodide: the standard library, numpy, pandas, scipy),
        each in a sandbox of its own: no network, nothing of the vault but its input, a time and
        memory limit.

        A filter of your own, e.g. /Work/Filters/above.py:
          """
          ---
          type: filter
          description: Keeps the rows whose value is above a threshold. Use it for alarms.
          params:
            column: { type: text, required: true }
            threshold: { type: number, default: 80 }
          input: csv
          output: csv
          ---
          """
          import sys
          import pandas as pd
          df = pd.read_csv(sys.stdin)
          df[df[params["column"]] > params["threshold"]].to_csv(sys.stdout, index=False)
        It reads its input from sys.stdin and prints its output; params holds the parameters, typed
        (numbers as float), with the queries' schema (help query).

        filter ls /Work
        filter inspect deadband
        filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5 -o /Work/Data/xc001-changes.csv
        filter run spikes /Work/Data/xc001.csv --arg column=temp | csv
        """";

    public bool ReadsInput => false;

    public Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct) => RunAsync(args, piped: false, ct);

    /// <param name="piped">The output goes on to another command: it is printed, and nothing is written.</param>
    internal async Task<ShellResult> RunAsync(IReadOnlyList<string> args, bool piped, CancellationToken ct)
    {
        var rest = args.Skip(1).ToList();
        return args.FirstOrDefault() switch
        {
            "ls" => await ListAsync(rest, ct),
            "inspect" => await InspectAsync(rest, ct),
            "run" => await RunFilterAsync(rest, piped, ct),
            _ => ShellResult.Error($"filter: give ls, inspect or run ({Usage})") with { Kind = ShellErrorKind.Invalid },
        };
    }

    private async Task<ShellResult> ListAsync(List<string> args, CancellationToken ct)
    {
        if (CommandArgs.CheckOptions(Name, args) is { } optionError) return optionError;
        if (args.Count > 1) return ShellResult.Error($"filter: ls takes one path (filter ls [path]){CommandArgs.QuoteHint}");
        var scope = VaultPath.Root;
        if (args.Count == 1 && !CommandArgs.TryParsePath(Name, args[0], out scope, out var pathError)) return pathError!;

        var filters = await new Filters.Filters(notes, Name).ListAsync(scope, ct);
        var lines = filters.Select(f => string.Join("  ", new[]
        {
            f.Name + (f.IsBuiltin ? " (built-in)" : ""),
            f.Script.Params.Count > 0 ? string.Join("; ", f.Script.Params.Select(QueryCommand.Short)) : null,
            f.Script.Problems.Count > 0 ? "(has problems: filter inspect)" : null,
            f.Script.Description is { } d ? "— " + OneLine(d) : null,
        }.OfType<string>()));
        var notice = marks is null ? null : await marks.NoticeAsync(filters.Where(f => f.Path is not null).Select(f => f.Path!), ct);
        return ShellResult.Ok(Lines.Join(lines)) with { Notice = notice };
    }

    private async Task<ShellResult> InspectAsync(List<string> args, CancellationToken ct)
    {
        if (CommandArgs.CheckOptions(Name, args) is { } optionError) return optionError;
        if (args.Count != 1) return ShellResult.Error($"filter: inspect takes one filter (filter inspect <filter>){CommandArgs.QuoteHint}");
        var (found, error) = await new Filters.Filters(notes, Name).FindAsync(args[0], ct);
        if (found is null) return error!;
        var script = found.Script;

        var output = new List<string> { found.Name + (found.IsBuiltin ? " (built-in)" : "") };
        if (script.Description is { } description) output.AddRange(["", description.Trim()]);
        if (script.Prose.Length > 0) output.AddRange(["", script.Prose]);
        output.Add("");
        if (script.Params.Count > 0)
        {
            output.Add("Parameters:");
            output.AddRange(script.Params.Select(p => "  " + QueryCommand.Long(p)));
        }

        if (script.Input is { } input) output.Add($"Input: {input}");
        if (script.Output is { } shape) output.Add($"Output: {shape}");
        if (script.Problems.Count > 0)
        {
            output.Add("Problems:");
            output.AddRange(script.Problems.Select(p => "  - " + p));
        }
        else
        {
            var name = found.Path is { } path ? SectionLookup.Quote(path) : found.Name;
            output.Add($"Run it: filter run {name} <file>" + string.Concat(script.Params.Where(p => p.Required).Select(p => $" --arg {p.Name}=<{Query.Name(p.Type)}>")));
        }

        var notice = marks is null || found.Path is null ? null : await marks.NoticeAsync([found.Path], ct);
        return ShellResult.Ok(Lines.Join(output)) with { Notice = notice };
    }

    private async Task<ShellResult> RunFilterAsync(List<string> args, bool piped, CancellationToken ct)
    {
        var deadline = FilterDeadline.From(time);
        if (!Options.TryParse(Name, args, RunSpec, out var options, out var optionError)) return optionError;
        if (options.Operands.Count != 2)
        {
            return Invalid($"filter: run takes a filter and a file (filter run <filter> <file> [--arg n=v]... [-o <path>]){CommandArgs.QuoteHint}");
        }

        var outputText = options.Value("output");
        if (piped && outputText is { } and not "-")
        {
            return Invalid("filter: -o writes into the vault, and nothing is written in a pipeline; leave out -o, or run filter on its own");
        }

        if (runner is null) return ShellResult.Error($"filter: {FilterRun.SwitchedOff}") with { Kind = ShellErrorKind.Refused };
        var (filter, findError) = await new Filters.Filters(notes, Name).FindAsync(options.Operands[0], ct);
        if (filter is null) return findError!;
        var (arguments, argError) = FilterRun.ParseArgs(Name, options.Values("arg"));
        if (argError is not null) return argError;

        if (!CommandArgs.TryParsePath(Name, options.Operands[1], out var inputPath, out var pathError)) return pathError!;
        var (bytes, readError) = await ReadInputAsync(inputPath, ct);
        if (bytes is null) return readError!;

        VaultPath? target = null;
        if (outputText is { } and not "-" && !piped)
        {
            var (checkedTarget, refusal) = await _target.CheckAsync(outputText, ct);
            if (refusal is not null) return refusal;
            target = checkedTarget;
        }

        var (output, failure) = await FilterRun.RunAsync(Name, runner, filter, arguments, bytes, quote: target is null, deadline, ct);
        if (failure is not null) return failure;

        var result = target is null
            ? ShellResult.Ok(StoreAttachments.Text(output!))
            : await _target.WriteAsync(target, output!, null, size => $"{AttachmentText.Size(size)} ({FilterRun.Through(filter, bytes.Length)})", ct);
        if (result.IsError) return result;
        var marked = new List<VaultPath> { inputPath };
        if (filter.Path is { } filterPath) marked.Add(filterPath);
        return result with { Notice = marks is null ? null : await marks.NoticeAsync(marked, ct) };
    }

    /// <summary>The input: a text file of the vault the caller may read, never a note (filters are for data).</summary>
    private async Task<(byte[]? Bytes, ShellResult? Error)> ReadInputAsync(VaultPath path, CancellationToken ct)
    {
        if (await StoreAttachments.GetAsync(notes, path, ct) is not { } file)
        {
            var note = await CommandArgs.ReadNoteAsync(Name, notes, path, ct);
            return (null, note.IsError ? note : Invalid($"filter: {path.Value} is a note; a filter reads a data file, such as a .csv or .json"));
        }

        var state = file.Current;
        if (state.MediaType != AttachmentFormat.TextMediaType) return (null, Invalid($"filter: {path.Value} isn't a text file; a filter reads UTF-8 text"));
        if (state.Size > AttachmentFormat.MaxBytes) return (null, Invalid($"filter: {path.Value} is larger than 15 MB, the limit for a filter's input"));
        var bytes = await StoreAttachments.ReadBytesAsync(notes, path, state, ct);
        return bytes is null ? (null, ShellResult.Error($"filter: {path.Value}: the file's content is missing")) : (bytes, null);
    }

    private static string OneLine(string text)
    {
        var line = string.Join(' ', text.Split((char[])['\n', '\r'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        return line.Length <= 200 ? line : line[..199] + "…";
    }

    private static ShellResult Invalid(string message) => ShellResult.Error(message) with { Kind = ShellErrorKind.Invalid };
}
