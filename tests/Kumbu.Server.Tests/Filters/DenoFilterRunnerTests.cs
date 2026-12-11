// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using Kumbu.Core.Filters;
using Kumbu.Core.Queries;
using Kumbu.Server.Filters;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Filters;

/// <summary>
/// The import filters' sandbox (import filters spec §7) with the real Deno and Pyodide: <c>KUMBU_FILTERS_DENO</c> and
/// <c>KUMBU_FILTERS_PYODIDE</c> (a folder with Pyodide's files, numpy, pandas and scipy); skipped without them. CI's
/// "Import filters" job has both.
/// </summary>
public class DenoFilterRunnerTests
{
    private static readonly string? Deno = Environment.GetEnvironmentVariable("KUMBU_FILTERS_DENO");
    private static readonly string? Pyodide = Environment.GetEnvironmentVariable("KUMBU_FILTERS_PYODIDE");

    private static FiltersOptions Options(int seconds = 60, int memoryMb = 1024) =>
        new() { Enabled = true, Deno = Deno!, Pyodide = Pyodide!, Seconds = seconds, MemoryMb = memoryMb, Server = 2 };

    private static DenoFilterRunner Runner(FiltersOptions? options = null, FilterSlots? slots = null, string user = "u1")
    {
        Assert.SkipUnless(Deno is not null && File.Exists(Deno) && Pyodide is not null && File.Exists(Path.Combine(Pyodide, "pyodide.mjs")),
            "KUMBU_FILTERS_DENO and KUMBU_FILTERS_PYODIDE not set");
        options ??= Options();
        return new DenoFilterRunner(options, slots ?? new FilterSlots(Microsoft.Extensions.Options.Options.Create(new KumbuOptions { Filters = options })), user, NullLogger<DenoFilterRunner>.Instance);
    }

    private static Task<FilterResult> Run(DenoFilterRunner runner, string code, string input = "", IReadOnlyDictionary<string, Value>? parameters = null) =>
        runner.RunAsync(new FilterJob("test", code, parameters ?? new Dictionary<string, Value>(), Encoding.UTF8.GetBytes(input)), TestContext.Current.CancellationToken);

    private static string Text(FilterResult result) => Encoding.UTF8.GetString(result.Output);

    [Fact]
    public async Task A_filter_reads_stdin_and_its_typed_parameters_and_its_output_comes_back()
    {
        var result = await Run(Runner(), """
            import sys, datetime
            text = sys.stdin.read()
            print(text.upper(), params["n"] * 2, params["on"], params["day"] == datetime.date(2026, 12, 7), params["none"], sep="|", end="")
            """, "abc", new Dictionary<string, Value>
        {
            ["n"] = new NumberValue(21), ["on"] = new BooleanValue(true), ["day"] = new DateValue(new DateOnly(2026, 12, 7)), ["none"] = NullValue.Instance,
        });

        Assert.Equal(FilterOutcome.Done, result.Outcome);
        Assert.Equal("ABC|42.0|True|True|None", Text(result));
    }

    [Fact]
    public async Task Pandas_and_scipy_are_there()
    {
        var result = await Run(Runner(), """
            import sys
            import pandas as pd
            from scipy.signal import find_peaks
            df = pd.read_csv(sys.stdin)
            peaks, _ = find_peaks(df["v"], height=5)
            df.iloc[peaks].to_csv(sys.stdout, index=False)
            """, "t,v\n1,0\n2,9\n3,0\n4,1\n5,0\n");

        Assert.Equal(FilterOutcome.Done, result.Outcome);
        Assert.Equal("t,v\n2,9\n", Text(result));
    }

    [Fact]
    public async Task An_exception_comes_back_with_its_type_line_and_traceback()
    {
        var result = await Run(Runner(), "import sys\nx = 1\nraise KeyError('temp')\n");

        Assert.Equal(FilterOutcome.Failed, result.Outcome);
        Assert.Equal("KeyError", result.Error!.Type);
        Assert.Equal(3, result.Error.Line);
        Assert.Contains("KeyError: 'temp'", result.Error.Traceback);
        Assert.Empty(result.Output);
    }

    [Fact]
    public async Task A_failure_keeps_what_the_filter_printed_before_it_the_last_2000_characters()
    {
        var some = await Run(Runner(), "print('12 = XII')\nraise ValueError('bad')\n");
        var much = await Run(Runner(), "print('x' * 5000, end='')\nprint('last', end='')\nraise ValueError('bad')\n");

        Assert.Equal("12 = XII\n", some.Error!.Printed);
        Assert.Equal("…" + new string('x', 1995) + "last", much.Error!.Printed);
        Assert.Empty(some.Output);
    }

    [Fact]
    public async Task A_package_that_is_not_there_is_a_ModuleNotFoundError()
    {
        var result = await Run(Runner(), "import requests\n");

        Assert.Equal("ModuleNotFoundError", result.Error!.Type);
    }

    [Theory]
    [InlineData("Deno.readTextFileSync('/etc/passwd')")]
    [InlineData("Deno.env.get('HOME')")]
    [InlineData("Deno.writeTextFileSync('/tmp/kumbu-filter-escape', 'x')")]
    [InlineData("Deno.hostname()")]
    [InlineData("Deno.Command.new('/bin/ls').outputSync()")]
    [InlineData("Deno.dlopen('/lib/x86_64-linux-gnu/libc.so.6', {})")]
    public async Task Python_reaches_nothing_beyond_its_input(string call)
    {
        var result = await Run(Runner(), $"""
            from js import Deno
            try:
                {call}
                print("reached", end="")
            except Exception as e:
                print("refused" if "NotCapable" in str(e) else str(e), end="")
            """);

        Assert.Equal("refused", Text(result));
    }

    [Fact]
    public async Task Python_can_not_connect()
    {
        var result = await Run(Runner(), """
            from js import fetch
            try:
                await fetch("https://example.com/")
                print("reached", end="")
            except Exception as e:
                print("refused" if "NotCapable" in str(e) else str(e), end="")
            """);

        Assert.Equal("refused", Text(result));
    }

    [Fact]
    public async Task A_loop_is_stopped_at_the_time_limit()
    {
        var result = await Run(Runner(Options(seconds: 10)), "while True:\n    pass\n");

        Assert.Equal(FilterOutcome.Stopped, result.Outcome);
        Assert.Equal("stopped after 10 s, the limit for a run", result.Reason);
    }

    [Fact]
    public async Task Growing_memory_is_stopped_at_the_memory_limit()
    {
        var result = await Run(Runner(Options(memoryMb: 400)), "x = []\nwhile True:\n    x.append(bytearray(10_000_000))\n");

        // Whichever limit is reached first: the watch of the resident memory, or V8's cap on the Wasm memory (L10-09),
        // which Python reports as a MemoryError.
        if (result.Outcome == FilterOutcome.Stopped) Assert.Equal("used more than 400 MB, the limit for a run", result.Reason);
        else Assert.Equal((FilterOutcome.Failed, "MemoryError"), (result.Outcome, result.Error?.Type));
    }

    [Fact]
    public async Task One_allocation_past_the_limit_is_refused_by_V8_before_the_watch_could_see_it()
    {
        // L10-09: Wasm memory is capped at the run's limit, so a single 1.5 GB block never comes to be: Python is told
        // so, rather than the process being caught by the watch after the fact.
        var result = await Run(Runner(Options(memoryMb: 400)), "x = bytearray(1536 * 1024**2)\nprint('allocated')\n");

        Assert.Equal(FilterOutcome.Failed, result.Outcome);
        Assert.Equal("MemoryError", result.Error?.Type);
    }

    [Fact]
    public async Task A_filter_writing_much_to_stderr_still_ends_with_its_error()
    {
        // stderr is drained past what is kept, so the filter never blocks on a full pipe.
        var result = await Run(Runner(Options(seconds: 30)), "import sys\nfor _ in range(20_000):\n    print('x' * 100, file=sys.stderr)\nraise ValueError('done')\n");

        Assert.Equal(FilterOutcome.Failed, result.Outcome);
        Assert.NotEqual("stopped after 30 s, the limit for a run", result.Reason);
        // What it wrote goes into the traceback, cut to its end, so the error itself still comes back.
        Assert.Equal("ValueError", result.Error!.Type);
        Assert.Equal("done", result.Error.Message);
        Assert.Equal(4, result.Error.Line);
        Assert.EndsWith("ValueError: done\n", result.Error.Traceback);
    }

    [Fact]
    public async Task A_long_message_is_cut_and_the_error_still_comes_back()
    {
        var result = await Run(Runner(), "raise ValueError('\\x00' * 50_000)\n");

        Assert.Equal(FilterOutcome.Failed, result.Outcome);
        Assert.Equal("ValueError", result.Error!.Type);
        Assert.Equal(1, result.Error.Line);
        Assert.True(result.Error.Message.Length <= 1024, $"message of {result.Error.Message.Length} characters");
    }

    [Fact]
    public async Task A_person_runs_one_filter_at_a_time()
    {
        var options = Options();
        var slots = new FilterSlots(Microsoft.Extensions.Options.Options.Create(new KumbuOptions { Filters = options }));
        var first = Run(Runner(options, slots), "import time\ntime.sleep(3)\n");
        await Task.Delay(500, TestContext.Current.CancellationToken);

        var second = await Run(Runner(options, slots), "print('x')");

        Assert.Equal(FilterOutcome.Busy, second.Outcome);
        Assert.Equal(FilterOutcome.Done, (await first).Outcome);
    }

    /// <summary>The case the feature started from (spec §1): 100,000 rows, a plateau and a drop.</summary>
    [Fact]
    public async Task The_built_in_filters_keep_the_drop_out_of_a_plateau()
    {
        var rows = new StringBuilder("time,temp\n");
        var random = new Random(1);
        for (var i = 0; i < 100_000; i++)
        {
            var value = i is > 50_000 and < 50_300 ? 550 + random.NextDouble() * 10 - 5 : 691 + random.NextDouble() * 4 - 2;
            rows.Append(CultureInfo.InvariantCulture, $"{i},{value:0.00}\n");
        }

        var runner = Runner();
        foreach (var (name, args, most) in new (string, Dictionary<string, IReadOnlyList<string>>, int)[]
        {
            ("deadband", new() { ["column"] = ["temp"], ["band"] = ["5"] }, 200),
            ("outside", new() { ["column"] = ["temp"], ["low"] = ["685"], ["high"] = ["695"] }, 302),
            ("spikes", new() { ["column"] = ["temp"], ["z"] = ["4"] }, 50),
            ("lttb", new() { ["column"] = ["temp"], ["points"] = ["500"] }, 500),
            ("swinging-door", new() { ["column"] = ["temp"], ["deviation"] = ["5"] }, 200),
        })
        {
            var filter = BuiltinFilters.Find(name)!;
            var result = await runner.RunAsync(new FilterJob(name, filter.Script.Code, filter.Script.Bind(args), Encoding.UTF8.GetBytes(rows.ToString())), TestContext.Current.CancellationToken);

            Assert.True(result.Outcome == FilterOutcome.Done, $"{name}: {result.Outcome} {result.Error} {result.Reason}");
            var kept = Text(result).Split('\n', StringSplitOptions.RemoveEmptyEntries)[1..];
            Assert.InRange(kept.Length, 3, most);
            Assert.Contains(kept, r => double.Parse(r.Split(',')[1], CultureInfo.InvariantCulture) < 600);
            Assert.StartsWith("0,", kept[0]);
            Assert.StartsWith("99999,", kept[^1]);
        }
    }

    [Fact]
    public async Task Resample_makes_one_row_per_interval()
    {
        var filter = BuiltinFilters.Find("resample")!;
        var input = "time,temp\n2026-12-07T10:00:00,1\n2026-12-07T10:30:00,3\n2026-12-07T11:10:00,5\n";
        var result = await Runner().RunAsync(new FilterJob("resample", filter.Script.Code,
            filter.Script.Bind(new Dictionary<string, IReadOnlyList<string>> { ["time"] = ["time"], ["every"] = ["1h"], ["how"] = ["max"] }),
            Encoding.UTF8.GetBytes(input)), TestContext.Current.CancellationToken);

        Assert.Equal("time,temp\n2026-12-07 10:00:00,3\n2026-12-07 11:00:00,5\n", Text(result));
    }
}
