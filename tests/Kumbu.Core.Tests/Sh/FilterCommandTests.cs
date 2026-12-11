// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Curl;
using Kumbu.Core.Filters;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary>Import filters (import filters spec §4, §5): the header, <c>filter</c> and <c>curl --filter</c>, against a fake runner.</summary>
public class FilterCommandTests
{
    private const string Data = "time,temp\n1,690\n2,691\n3,550\n4,690\n";

    private const string Above = """"
        #!/usr/bin/env python3
        # A filter of the team's.
        """
        ---
        type: filter
        description: Keeps the rows above a threshold. Use it for alarms.
        params:
          column: { type: text, required: true }
          threshold: { type: number, default: 80 }
        input: csv
        output: csv
        ---
        How it works, for people.
        """
        import sys
        print(sys.stdin.read())
        """";

    private const string Source = """
        ---
        type: source
        url: https://sensors.example.com/xc001.csv
        filter: deadband
        filter_args: { column: temp, band: 5 }
        ---
        The machine's temperatures.
        """;

    private readonly InMemoryNoteStore _store = new(("/Work/Sources/xc001.md", Source), ("/Work/plan.md", "# Plan\n"));
    private readonly FakeRunner _runner = new();
    private readonly FakeFetcher _fetcher = new();
    private readonly FakeTimeProvider _time = new(InMemoryNoteStore.Seeded.AddDays(1));

    public FilterCommandTests()
    {
        _store.AddTextFile("/Work/Data/xc001.csv", Data);
        _store.AddTextFile("/Work/Filters/above.py", Above);
        _store.AddTextFile("/Work/Filters/helpers.py", "def helper():\n    return 1\n");
    }

    private Task<ShellResult> Run(string line, bool runner = true) =>
        new Shell(_store, new NoteWriter(_store, _time, new FixedCaller(Writers.Dev)), new NoteMover(_store, _time, new FixedCaller(Writers.Dev)),
            fetcher: _fetcher, filters: runner ? _runner : null).RunAsync(line, CancellationToken.None);

    private async Task<string> Ok(string line)
    {
        var result = await Run(line);
        Assert.False(result.IsError, result.Output);
        return result.Output;
    }

    private async Task<string> Fails(string line, bool runner = true)
    {
        var result = await Run(line, runner);
        Assert.True(result.IsError, result.Output);
        return result.Output;
    }

    private async Task<string> Text(string path)
    {
        var attachment = await _store.GetAttachmentAsync(Path(path), CancellationToken.None);
        Assert.NotNull(attachment);
        await using var blob = await _store.OpenBlobAsync(path.Split('/')[1], attachment.Current.BlobId!, CancellationToken.None);
        using var reader = new StreamReader(blob!, Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    private static VaultPath Path(string text) => VaultPath.TryParse(text, out var path) ? path : throw new ArgumentException(text);

    // The header

    [Fact]
    public void The_header_is_read_from_the_docstring_after_a_shebang_and_comments()
    {
        var script = FilterScript.Read(Above);

        Assert.Empty(script.Problems);
        Assert.True(script.IsMarked);
        Assert.Equal("Keeps the rows above a threshold. Use it for alarms.", script.Description);
        Assert.Equal(["column", "threshold"], script.Params.Select(p => p.Name));
        Assert.True(script.Params[0].Required);
        Assert.Equal(PropertyType.Number, script.Params[1].Type);
        Assert.Equal("csv", script.Input);
        Assert.Equal("How it works, for people.", script.Prose);
    }

    [Theory]
    [InlineData("import sys\n", "doesn't start with a docstring")]
    [InlineData("\"\"\"Just prose.\"\"\"\n", "no header between two '---' lines")]
    [InlineData("'''\n---\ndescription: x\n---\n'''\n", "no 'type: filter'")]
    [InlineData("r\"\"\"\n---\ntype: filter\n---\n\"\"\"\n", "no description")]
    [InlineData("\"\"\"\n---\ntype: filter\ndescription: x\nparams:\n  n: { type: multitext }\n---\n\"\"\"\n", "multitext")]
    public void A_script_without_a_good_header_has_its_problem(string code, string problem)
    {
        var script = FilterScript.Read(code);

        Assert.Contains(script.Problems, p => p.Contains(problem, StringComparison.Ordinal));
    }

    [Fact]
    public void Every_built_in_filter_reads_without_problems()
    {
        Assert.Equal(["deadband", "lttb", "outside", "resample", "spikes", "swinging-door"], BuiltinFilters.All.Select(f => f.Name));
        Assert.All(BuiltinFilters.All, f =>
        {
            Assert.Empty(f.Script.Problems);
            Assert.Equal("csv", f.Script.Input);
            Assert.Contains("Use it", f.Script.Description, StringComparison.Ordinal);
        });
    }

    // filter ls and inspect

    [Fact]
    public async Task Ls_lists_the_built_ins_first_then_the_vault_files_that_say_they_are_filters()
    {
        var lines = (await Ok("filter ls")).Split('\n');

        Assert.StartsWith("deadband (built-in)  column: text, required; band: number, required; sep: text, default ,  — Keeps a row", lines[0]);
        Assert.Equal(7, lines.Length);
        Assert.StartsWith("/Work/Filters/above.py  column: text, required; threshold: number, default 80  — Keeps the rows above a threshold. Use it for alarms.", lines[6]);
        Assert.DoesNotContain("helpers.py", string.Join('\n', lines));
    }

    [Fact]
    public async Task Ls_below_a_path_still_lists_the_built_ins()
    {
        var output = await Ok("filter ls /Elsewhere");

        Assert.Equal(6, output.Split('\n').Length);
    }

    [Fact]
    public async Task Inspect_shows_description_prose_parameters_and_how_to_run_it()
    {
        var output = await Ok("filter inspect above");

        Assert.StartsWith("/Work/Filters/above.py\n\nKeeps the rows above a threshold. Use it for alarms.\n\nHow it works, for people.\n\nParameters:\n  column: text, required\n", output);
        Assert.Contains("Input: csv\nOutput: csv\n", output);
        Assert.EndsWith("Run it: filter run /Work/Filters/above.py <file> --arg column=<text>", output);
    }

    [Fact]
    public async Task Inspect_of_a_py_file_without_a_header_shows_its_problem()
    {
        var output = await Ok("filter inspect /Work/Filters/helpers.py");

        Assert.Contains("Problems:\n  - The file doesn't start with a docstring", output);
        Assert.DoesNotContain("Run it", output);
    }

    [Fact]
    public async Task A_built_in_name_means_the_built_in_even_with_a_vault_file_of_that_name()
    {
        _store.AddTextFile("/Work/Filters/deadband.py", Above.Replace("Keeps the rows above", "Something else", StringComparison.Ordinal));

        var output = await Ok("filter inspect deadband");

        Assert.StartsWith("deadband (built-in)", output);
        Assert.StartsWith("/Work/Filters/deadband.py", await Ok("filter inspect /Work/Filters/deadband.py"));
    }

    [Fact]
    public async Task An_unknown_name_is_refused_with_the_way_to_list_them()
    {
        Assert.Equal("filter: there is no filter named 'nope'; filter ls lists them, or give its path", await Fails("filter inspect nope"));
    }

    // filter run

    [Fact]
    public async Task Run_prints_the_output_and_hands_the_runner_the_typed_parameters()
    {
        _runner.Answer = job => FilterResult.Done(Encoding.UTF8.GetBytes("time,temp\n3,550\n"), TimeSpan.FromSeconds(1));

        var output = await Ok("filter run above /Work/Data/xc001.csv --arg column=temp --arg threshold=600");

        Assert.Equal("time,temp\n3,550\n", output);
        var job = Assert.Single(_runner.Jobs);
        Assert.Equal("/Work/Filters/above.py", job.Name);
        Assert.Equal(Above, job.Code);
        Assert.Equal(Data, Encoding.UTF8.GetString(job.Input.Span));
        Assert.Equal(new TextValue("temp"), job.Params["column"]);
        Assert.Equal(new NumberValue(600), job.Params["threshold"]);
    }

    [Fact]
    public async Task Run_with_o_writes_the_output_and_answers_one_line()
    {
        _runner.Answer = _ => FilterResult.Done(Encoding.UTF8.GetBytes("time,temp\n3,550\n"), TimeSpan.FromSeconds(1));

        var output = await Ok("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5 -o /Work/Data/changes.csv");

        Assert.Equal("time,temp\n3,550\n", await Text("/Work/Data/changes.csv"));
        Assert.Matches(@"^created /Work/Data/changes\.csv  16 B \(from 34 B through deadband\)  version \S+$", output);
    }

    [Fact]
    public async Task Run_with_o_over_its_input_makes_a_new_version_of_it()
    {
        _runner.Answer = _ => FilterResult.Done(Encoding.UTF8.GetBytes("time,temp\n3,550\n"), TimeSpan.FromSeconds(1));

        var output = await Ok("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5 -o /Work/Data/xc001.csv");

        Assert.StartsWith("wrote /Work/Data/xc001.csv", output);
        Assert.Equal("time,temp\n3,550\n", await Text("/Work/Data/xc001.csv"));
    }

    [Fact]
    public async Task Arguments_are_checked_before_anything_runs()
    {
        Assert.Equal("filter: The filter needs the parameter 'column', text.", await Fails("filter run above /Work/Data/xc001.csv"));
        Assert.Equal("filter: The filter has no parameter 'colour'; it takes column, threshold.", await Fails("filter run above /Work/Data/xc001.csv --arg colour=red"));
        Assert.Contains("--arg band: give a filter's parameter as name=value", await Fails("filter run deadband /Work/Data/xc001.csv --arg band"));
        Assert.Empty(_runner.Jobs);
    }

    [Fact]
    public async Task A_note_is_no_input()
    {
        Assert.Equal("filter: /Work/plan.md is a note; a filter reads a data file, such as a .csv or .json", await Fails("filter run deadband /Work/plan.md --arg column=x --arg band=1"));
    }

    [Fact]
    public async Task A_failure_with_a_target_never_quotes_the_data()
    {
        _runner.Answer = _ => new FilterResult(FilterOutcome.Failed, [], TimeSpan.FromSeconds(2.3),
            new FilterError("ValueError", 14, "could not convert string to float: 'secret'", "Traceback ...\nValueError: could not convert string to float: 'secret'"));

        var written = await Fails("filter run above /Work/Data/xc001.csv --arg column=temp -o /Work/Data/out.csv");
        var printed = await Fails("filter run above /Work/Data/xc001.csv --arg column=temp");

        Assert.Equal("filter: /Work/Filters/above.py failed after 2.3 s: ValueError at line 14; nothing was written", written);
        Assert.Null(await _store.GetAttachmentAsync(Path("/Work/Data/out.csv"), CancellationToken.None));
        Assert.Contains("'secret'", printed);
    }

    [Fact]
    public async Task A_failure_without_a_target_shows_what_the_filter_printed_above_the_traceback()
    {
        _runner.Answer = _ => new FilterResult(FilterOutcome.Failed, [], TimeSpan.FromSeconds(1.2),
            new FilterError("ValueError", 43, "invalid numeral: 'IIII'", "Traceback ...\nValueError: invalid numeral: 'IIII'", "12 = XII\n"));

        var written = await Fails("filter run above /Work/Data/xc001.csv --arg column=temp -o /Work/Data/out.csv");
        var printed = await Fails("filter run above /Work/Data/xc001.csv --arg column=temp");

        Assert.Equal("filter: /Work/Filters/above.py failed after 1.2 s: ValueError at line 43; nothing was written", written);
        Assert.Equal("""
            filter: /Work/Filters/above.py failed after 1.2 s: ValueError at line 43
            It printed before the error:
            12 = XII

            Traceback ...
            ValueError: invalid numeral: 'IIII'
            """, printed);
    }

    [Fact]
    public async Task A_run_stopped_by_a_limit_says_which()
    {
        _runner.Answer = _ => new FilterResult(FilterOutcome.Stopped, [], TimeSpan.FromSeconds(60), Reason: "stopped after 60 s, the limit for a run");

        Assert.Equal("filter: deadband stopped after 60 s, the limit for a run; nothing was written",
            await Fails("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5 -o /Work/Data/out.csv"));
    }

    [Fact]
    public async Task A_run_from_the_shell_stops_45_seconds_after_the_command_came_in()
    {
        var running = _runner.Hang();
        var run = Run("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5");
        await running;

        _time.Advance(TimeSpan.FromSeconds(44));
        Assert.False(run.IsCompleted);
        _time.Advance(TimeSpan.FromSeconds(1));
        var result = await run;

        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.Refused, result.Kind);
        Assert.Equal("filter: deadband stopped after 45 s, the limit for a command that runs a filter, waiting for the server and starting Python included", result.Output);
        Assert.True(_runner.Cancelled);
    }

    [Fact]
    public async Task Curl_counts_the_fetch_into_the_45_seconds()
    {
        _fetcher.Taking = () => _time.Advance(TimeSpan.FromSeconds(30));
        var running = _runner.Hang();
        var run = Run("curl https://sensors.example.com/a.csv --filter deadband --arg column=temp --arg band=5 -o /Work/Data/a.csv");
        await running;

        _time.Advance(TimeSpan.FromSeconds(14));
        Assert.False(run.IsCompleted);
        _time.Advance(TimeSpan.FromSeconds(1));

        Assert.Equal("curl: deadband stopped after 45 s, the limit for a command that runs a filter, waiting for the server and starting Python included; nothing was written",
            (await run).Output);
        Assert.Null(await _store.GetAttachmentAsync(Path("/Work/Data/a.csv"), CancellationToken.None));
    }

    [Fact]
    public async Task A_filter_that_cannot_run_names_its_problems_at_once()
    {
        _store.AddTextFile("/Work/Filters/roman.py", "\"\"\"\n---\ntype: filter\ndescription: Roman numerals. Use it for years.\nparams:\n  selftest: { type: boolean }\n---\n\"\"\"\nprint(1)\n");
        const string problem = "'boolean' is no type for the parameter 'selftest': text, multitext, number, checkbox, date or datetime.";

        Assert.Equal($"filter: /Work/Filters/roman.py can't run ('filter inspect /Work/Filters/roman.py' shows its header): {problem}",
            await Fails("filter run /Work/Filters/roman.py /Work/Data/xc001.csv"));
        Assert.Equal($"curl: the filter /Work/Filters/roman.py can't run ('filter inspect /Work/Filters/roman.py' shows its header): {problem}",
            await Fails("curl https://sensors.example.com/a.csv --filter /Work/Filters/roman.py"));
        Assert.Empty(_runner.Jobs);
        Assert.Empty(_fetcher.Requests);
    }

    [Fact]
    public async Task A_source_that_cannot_run_names_its_problems_at_once()
    {
        const string bad = "---\ntype: source\nurl: https://x.example.com/\nfilter_args: { a: 1 }\n---\n";
        _store.Put(new StoredNote(Path("/Work/Sources/bad.md"), bad, 1, Writers.Seed, InMemoryNoteStore.Seeded, [], bad, Ref: WriterRef.Server));

        Assert.Equal("curl: /Work/Sources/bad.md can't run ('curl inspect /Work/Sources/bad.md' shows its header): filter_args is set without a filter.",
            await Fails("curl /Work/Sources/bad.md"));
        Assert.Empty(_fetcher.Requests);
    }

    [Fact]
    public async Task Output_that_is_not_text_is_refused()
    {
        _runner.Answer = _ => FilterResult.Done([0xff, 0xfe, 0x00], TimeSpan.Zero);

        Assert.Contains("wrote something that isn't UTF-8 text", await Fails("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5"));
    }

    [Fact]
    public async Task Switched_off_it_still_lists_but_never_runs()
    {
        Assert.Contains("deadband", (await Run("filter ls", runner: false)).Output);
        Assert.Equal("filter: filters are switched off on this server", await Fails("filter run deadband /Work/Data/xc001.csv", runner: false));
    }

    [Fact]
    public async Task In_a_pipeline_it_prints_and_never_writes()
    {
        Assert.Contains("nothing is written in a pipeline", await Fails("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5 -o /Work/x.csv | head"));
        Assert.Equal("time,temp", await Ok("filter run deadband /Work/Data/xc001.csv --arg column=temp --arg band=5 | head -1"));
    }

    // curl --filter

    [Fact]
    public async Task Curl_runs_the_filter_on_the_body_before_writing_it()
    {
        _runner.Answer = _ => FilterResult.Done(Encoding.UTF8.GetBytes("time,temp\n3,550\n"), TimeSpan.FromSeconds(1));

        var output = await Ok("curl https://sensors.example.com/a.csv --filter spikes --arg column=temp -o /Work/Data/a.csv");

        Assert.Equal("time,temp\n3,550\n", await Text("/Work/Data/a.csv"));
        Assert.Matches(@"^created /Work/Data/a\.csv  200 OK  16 B \(from 34 B through spikes\)  text/csv  version \S+$", output);
        Assert.Equal(Data, Encoding.UTF8.GetString(Assert.Single(_runner.Jobs).Input.Span));
    }

    [Fact]
    public async Task A_source_runs_its_own_filter_and_its_arguments()
    {
        await Ok("curl xc001 -o /Work/Data/a.csv");

        var job = Assert.Single(_runner.Jobs);
        Assert.Equal("deadband", job.Name);
        Assert.Equal(new TextValue("temp"), job.Params["column"]);
        Assert.Equal(new NumberValue(5), job.Params["band"]);
    }

    [Fact]
    public async Task Filter_on_the_line_replaces_the_sources_and_none_runs_without()
    {
        await Ok("curl xc001 --filter lttb --arg column=temp --arg points=100 -o /Work/Data/a.csv");
        await Ok("curl xc001 --filter none -o /Work/Data/b.csv");

        var job = Assert.Single(_runner.Jobs);
        Assert.Equal("lttb", job.Name);
        Assert.False(job.Params.ContainsKey("band"));
        Assert.Equal(Data, await Text("/Work/Data/b.csv"));
    }

    [Fact]
    public async Task Curl_checks_the_filter_before_it_fetches()
    {
        Assert.Equal("curl: there is no filter named 'nope'; filter ls lists them, or give its path", await Fails("curl https://sensors.example.com/a.csv --filter nope"));
        Assert.StartsWith("curl: The filter needs the parameter 'band', number", await Fails("curl https://sensors.example.com/a.csv --filter deadband --arg column=temp"));
        Assert.Contains("--arg goes with --filter", await Fails("curl https://sensors.example.com/a.csv --arg band=5"));
        Assert.Empty(_fetcher.Requests);
    }

    [Fact]
    public async Task Curl_with_filters_switched_off_names_the_way_round_a_sources_filter()
    {
        Assert.Equal("curl: filters are switched off on this server; /Work/Sources/xc001.md names the filter deadband, and --filter none runs it without",
            await Fails("curl xc001 -o /Work/Data/a.csv", runner: false));
        Assert.False((await Run("curl xc001 --filter none -o /Work/Data/a.csv", runner: false)).IsError);
    }

    [Fact]
    public async Task Inspect_of_a_source_shows_its_filter()
    {
        Assert.Contains("Filter: deadband --arg column=temp --arg band=5", await Ok("curl inspect xc001"));
    }

    [Fact]
    public void Filter_args_without_a_filter_are_a_problem_of_the_source()
    {
        var source = SourceNote.Read("---\ntype: source\nurl: https://x.example.com/\nfilter_args: { a: 1 }\n---\n");

        Assert.Contains("filter_args is set without a filter.", source.Problems);
    }

    private sealed class FakeRunner : IFilterRunner
    {
        public List<FilterJob> Jobs { get; } = [];

        public Func<FilterJob, FilterResult> Answer { get; set; } = job => FilterResult.Done(job.Input.ToArray(), TimeSpan.FromSeconds(1));

        private TaskCompletionSource? _hanging;

        /// <summary>True once a hanging run saw its token cancelled, as the real runner kills its process then.</summary>
        public bool Cancelled { get; private set; }

        /// <summary>Lets the next run wait until its token is cancelled; the task completes when the run has begun.</summary>
        public Task Hang()
        {
            _hanging = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            return _hanging.Task;
        }

        public async Task<FilterResult> RunAsync(FilterJob job, CancellationToken ct)
        {
            Jobs.Add(job);
            if (_hanging is null) return Answer(job);
            _hanging.SetResult();
            try
            {
                await Task.Delay(Timeout.Infinite, ct);
            }
            catch (OperationCanceledException)
            {
                Cancelled = true;
                throw;
            }

            throw new InvalidOperationException("unreachable");
        }
    }

    private sealed class FakeFetcher : IFetcher
    {
        public List<FetchRequest> Requests { get; } = [];

        /// <summary>What the fetch does to the clock, such as taking 30 s.</summary>
        public Action? Taking { get; set; }

        public Task<FetchResult> FetchAsync(FetchRequest request, CancellationToken ct)
        {
            Requests.Add(request);
            Taking?.Invoke();
            return Task.FromResult(FetchResult.Answer(200, "OK", Encoding.UTF8.GetBytes(Data), "text/csv", "text/csv"));
        }

        public Task<FetchSite?> SiteAsync(Uri url, CancellationToken ct) => Task.FromResult<FetchSite?>(null);
    }
}
