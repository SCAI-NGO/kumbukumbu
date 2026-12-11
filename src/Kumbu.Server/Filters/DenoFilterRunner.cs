// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Filters;
using Kumbu.Core.Queries;
using Kumbu.Server.Auth;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Filters;

public static class FilterServices
{
    /// <summary>The runner and its slots, when the operator switched filters on (<c>KUMBU_FILTERS=true</c>).</summary>
    public static IServiceCollection AddFilters(this IServiceCollection services)
    {
        services.AddSingleton<FilterSlots>();
        services.AddScoped<IFilterRunner>(sp => new DenoFilterRunner(
            sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Filters, sp.GetRequiredService<FilterSlots>(), sp.GetRequiredService<RequestCaller>().User?.Id ?? "",
            sp.GetRequiredService<ILogger<DenoFilterRunner>>()));
        return services;
    }
}

/// <summary>
/// Runs a filter in Pyodide under Deno, a new process per run (import filters spec §7, ADR 0087): no permission but reading
/// Pyodide's folder, an empty environment but Deno's own cache folder, the job on stdin; killed with its whole tree past the
/// time limit, past the memory limit (resident, watched every 100 ms) or once it has written more than a file may hold.
/// The server's log gets the filter's name, the outcome, the time and the sizes, never the data or the error's message.
/// </summary>
public sealed class DenoFilterRunner(FiltersOptions options, FilterSlots slots, string userId, ILogger<DenoFilterRunner> log) : IFilterRunner
{
    private static readonly TimeSpan SlotWait = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan Watch = TimeSpan.FromMilliseconds(100);

    /// <summary>The most of stderr kept: the error's JSON line, which runner.mjs cuts to a 1,024-character message, a
    /// 4,096-character traceback and 2,000 printed characters; JSON's escapes take up to six bytes a character, so 48 KB
    /// hold the longest.</summary>
    private const int MaxErrorBytes = 48 * 1024;

    /// <summary>The most of a traceback shown.</summary>
    private const int MaxTraceback = 4 * 1024;

    private static string Runner => Path.Combine(AppContext.BaseDirectory, "Filters", "runner.mjs");

    public async Task<FilterResult> RunAsync(FilterJob job, CancellationToken ct)
    {
        if (!await slots.EnterAsync(userId, SlotWait, ct))
        {
            return new FilterResult(FilterOutcome.Busy, [], TimeSpan.Zero, Reason: $"the server is running as many filters as it may ({options.Server}, one per person)");
        }

        try
        {
            var result = await RunProcessAsync(job, ct);
            log.LogInformation("Filter {Name}: {Outcome} in {Seconds:0.0} s, {InBytes} bytes in, {OutBytes} bytes out",
                job.Name, result.Outcome, result.Duration.TotalSeconds, job.Input.Length, result.Output.Length);
            return result;
        }
        finally
        {
            slots.Leave(userId);
        }
    }

    private async Task<FilterResult> RunProcessAsync(FilterJob job, CancellationToken ct)
    {
        var denoDir = Path.Combine(Path.GetTempPath(), "kumbu-filters-deno");
        var work = Directory.CreateTempSubdirectory("kumbu-filter-");
        var start = new ProcessStartInfo(options.Deno)
        {
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            WorkingDirectory = work.FullName,
        };
        // V8's own caps beside the 100 ms watch, which two runs growing at once could outpace (L10-09): the JS heap,
        // and Pyodide's Wasm memory in 64 KiB pages, both at the run's limit.
        var v8 = string.Create(CultureInfo.InvariantCulture, $"--v8-flags=--max-old-space-size={options.MemoryMb},--wasm-max-mem-pages={options.MemoryMb * 16}");
        foreach (var arg in (string[])["run", "--no-prompt", "--cached-only", "--no-remote", "--no-config", "--no-npm", "--no-lock", v8, $"--allow-read={options.Pyodide}", Runner, options.Pyodide])
            start.ArgumentList.Add(arg);
        start.Environment.Clear();
        start.Environment["DENO_DIR"] = denoDir;
        start.Environment["DENO_NO_UPDATE_CHECK"] = "1";
        start.Environment["NO_COLOR"] = "1";

        var watch = Stopwatch.StartNew();
        using var process = new Process { StartInfo = start };
        try
        {
            process.Start();
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(TimeSpan.FromSeconds(options.Seconds));
            var output = ReadCappedAsync(process.StandardOutput.BaseStream, (int)Kumbu.Core.Attachments.AttachmentFormat.MaxBytes, limit.Token);
            var error = ReadCappedAsync(process.StandardError.BaseStream, MaxErrorBytes, limit.Token, drain: true);
            var memory = WatchMemoryAsync(process, limit.Token);

            await WriteJobAsync(process.StandardInput.BaseStream, job, limit.Token);
            process.StandardInput.Close();

            var ended = process.WaitForExitAsync(limit.Token);
            var first = await Task.WhenAny(ended, memory, output.ContinueWith(t => t.Result.Over, TaskScheduler.Default));
            if (first == memory && memory.Result) return Kill(process, watch, $"used more than {options.MemoryMb} MB, the limit for a run");
            if (first != ended && output.IsCompletedSuccessfully && output.Result.Over) return Kill(process, watch, "wrote more than 15 MB, the limit for a file");
            await ended;
            var (bytes, _) = await output;
            var (errorBytes, _) = await error;
            var duration = watch.Elapsed;
            return process.ExitCode switch
            {
                0 => FilterResult.Done(bytes, duration),
                2 => new FilterResult(FilterOutcome.Failed, [], duration, ReadError(errorBytes)),
                _ => new FilterResult(FilterOutcome.Failed, [], duration, new FilterError("RunnerError", null, "", $"The runner ended with exit code {process.ExitCode.ToString(CultureInfo.InvariantCulture)}.")),
            };
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return Kill(process, watch, $"stopped after {options.Seconds} s, the limit for a run");
        }
        catch (OperationCanceledException)
        {
            Kill(process, watch, "");
            throw;
        }
        finally
        {
            try
            {
                work.Delete(recursive: true);
            }
            catch (IOException)
            {
            }
        }
    }

    private static FilterResult Kill(Process process, Stopwatch watch, string reason)
    {
        try
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
        }
        catch (InvalidOperationException)
        {
        }

        return new FilterResult(FilterOutcome.Stopped, [], watch.Elapsed, Reason: reason);
    }

    /// <summary>True once the process holds more memory than it may; runs until the token ends it or the process exits.</summary>
    private async Task<bool> WatchMemoryAsync(Process process, CancellationToken ct)
    {
        var most = (long)options.MemoryMb * 1024 * 1024;
        try
        {
            while (!process.HasExited)
            {
                process.Refresh();
                if (process.WorkingSet64 > most) return true;
                await Task.Delay(Watch, ct);
            }
        }
        catch (OperationCanceledException)
        {
        }
        catch (InvalidOperationException)
        {
        }

        return false;
    }

    /// <summary>Reads a stream to its end, keeping at most <paramref name="most"/> bytes; Over when there was more. Without
    /// <paramref name="drain"/> it stops there; with it, it reads on and drops the rest, so a filter writing much to stderr
    /// doesn't block on a full pipe.</summary>
    private static async Task<(byte[] Bytes, bool Over)> ReadCappedAsync(Stream stream, int most, CancellationToken ct, bool drain = false)
    {
        using var copy = new MemoryStream();
        var buffer = new byte[81920];
        var over = false;
        int read;
        while ((read = await stream.ReadAsync(buffer, ct)) > 0)
        {
            if (over) continue;
            if (copy.Length + read > most)
            {
                if (!drain) return (copy.ToArray(), true);
                over = true;
                continue;
            }

            copy.Write(buffer, 0, read);
        }

        return (copy.ToArray(), over);
    }

    private static async Task WriteJobAsync(Stream stdin, FilterJob job, CancellationToken ct)
    {
        var parameters = new JsonObject();
        var types = new JsonObject();
        foreach (var (name, value) in job.Params)
        {
            parameters[name] = value switch
            {
                TextValue t => JsonValue.Create(t.Text),
                NumberValue n => JsonValue.Create(n.Number),
                BooleanValue b => JsonValue.Create(b.Boolean),
                DateValue d => JsonValue.Create(Evaluator.Display(d)),
                _ => null,
            };
            if (value is NumberValue) types[name] = "number";
            if (value is DateValue { HasTime: var hasTime }) types[name] = hasTime ? "datetime" : "date";
        }

        var text = Encoding.UTF8.GetString(job.Input.Span);
        var message = new JsonObject
        {
            ["code"] = job.Code,
            ["params"] = parameters,
            ["types"] = types,
            ["input"] = text.StartsWith('﻿') ? text[1..] : text,
        };
        try
        {
            await using var writer = new Utf8JsonWriter(stdin);
            message.WriteTo(writer);
            await writer.FlushAsync(ct);
        }
        catch (IOException)
        {
            // The process ended before it read its job: its exit code and stderr say why.
        }
    }

    private static FilterError ReadError(byte[] stderr)
    {
        var lines = Encoding.UTF8.GetString(stderr).Split('\n', StringSplitOptions.RemoveEmptyEntries);
        try
        {
            var error = JsonNode.Parse(lines.LastOrDefault() ?? "");
            var traceback = error?["traceback"]?.GetValue<string>() ?? "";
            if (traceback.Length > MaxTraceback) traceback = "…" + traceback[^MaxTraceback..];
            return new FilterError(
                error?["type"]?.GetValue<string>() ?? "Error",
                error?["line"]?.GetValueKind() == JsonValueKind.Number ? error["line"]!.GetValue<int>() : null,
                error?["message"]?.GetValue<string>() ?? "",
                traceback,
                error?["printed"]?.GetValue<string>() ?? "");
        }
        catch (JsonException)
        {
            return new FilterError("RunnerError", null, "", "The runner failed without saying why.");
        }
    }
}

/// <summary>The runs at once: <see cref="FiltersOptions.Server"/> on the server, one per person.</summary>
public sealed class FilterSlots(IOptions<KumbuOptions> options)
{
    private readonly SemaphoreSlim _server = new(Math.Max(1, options.Value.Filters.Server));
    private readonly Lock _lock = new();
    private readonly HashSet<string> _running = new(StringComparer.Ordinal);

    public async Task<bool> EnterAsync(string userId, TimeSpan wait, CancellationToken ct)
    {
        lock (_lock)
        {
            if (!_running.Add(userId)) return false;
        }

        try
        {
            if (await _server.WaitAsync(wait, ct)) return true;
        }
        catch (OperationCanceledException)
        {
            lock (_lock) _running.Remove(userId);
            throw;
        }

        lock (_lock) _running.Remove(userId);
        return false;
    }

    public void Leave(string userId)
    {
        _server.Release();
        lock (_lock) _running.Remove(userId);
    }
}
