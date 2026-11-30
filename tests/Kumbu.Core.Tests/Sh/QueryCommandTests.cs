// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>query</c>: how a named query is found and shown; what it gives is in the conformance cases.</summary>
public class QueryCommandTests
{
    private const string Birthdays = """
        ---
        type: query
        params:
          month:
            type: number
            required: true
            min: 1
            max: 12
            description: The month, 1 to 12.
          kind:
            type: text
            options: [friend, family]
            default: friend
        ---
        # Birthdays

        The people whose birthday is in a month, by day.

        ```base
        filters:
          and:
            - file.inFolder("People")
            - birthday.month == this.month
            - kind == this.kind
        views:
          - type: table
            name: By day
            order: [file.basename, birthday]
            sort:
              - property: birthday
        ```
        """;

    private readonly InMemoryNoteStore _store = new(
        ("/V/Queries/Birthdays.md", Birthdays),
        ("/V/Queries/Loud.md", "```base\nformulas:\n  loud: name.shout()\nviews:\n  - type: table\n    name: Loud\n    order: [formula.loud]\n```\n"),
        ("/V/Queries/Draft.md", "# Draft\n\n```base\nviews:\n  - type: table\n```\n"),
        ("/V/People/Ann.md", "---\nbirthday: 1980-11-23\nkind: friend\nage: 46\n---\n# Ann\n"),
        ("/V/People/Cleo.md", "---\nbirthday: 1990-11-03\nkind: friend\nage: forty\n---\n# Cleo | C.\n"),
        ("/V/People/Dora.md", "---\nbirthday: 1985-11-12\nkind: family\n---\n"),
        ("/V/_archive/People/Old.md", "---\nbirthday: 1950-11-01\nkind: friend\n---\n"),
        ("/V/Queries/First.md", "```base\nfilters: file.inFolder(\"People\")\nviews:\n  - type: table\n    name: First\n    limit: 1\n    order: [file.basename]\n```\n"),
        ("/W/Queries/birthdays.md", "---\ntype: query\n---\n```base\nviews:\n  - type: table\n```\n"));

    private readonly Shell _sh;

    public QueryCommandTests()
    {
        _store.AddTextFile("/V/Lists/All notes.base", "views:\n  - type: table\n    name: All\n    order: [file.name]\n");
        _store.AddTextFile("/V/.obsidian/types.json", "{\"types\": {\"birthday\": \"date\"}}");
        _sh = TestShell.Of(_store);
    }

    private Task<ShellResult> Run(string line) => _sh.RunAsync(line, CancellationToken.None);

    private void AddNote(string path, string content) =>
        _store.Put(new StoredNote(VaultPath.TryParse(path, out var parsed) ? parsed : throw new ArgumentException(path), content, 1, Writers.Seed, InMemoryNoteStore.Seeded, [], content, Ref: WriterRef.Server));

    [Fact]
    public async Task Ls_lists_the_marked_queries_and_base_files_with_their_parameters()
    {
        Assert.Equal(ShellResult.Ok("""
            /V/Lists/All notes.base: All notes
            /V/Queries/Birthdays.md: Birthdays (month: number, required; kind: text, default friend)
            """), await Run("query ls /V"));
        Assert.Contains("/W/Queries/birthdays.md: birthdays", (await Run("query ls")).Output);
    }

    [Fact]
    public async Task Inspect_shows_the_prose_the_parameters_the_views_and_a_call()
    {
        var shown = await Run("query inspect /V/Queries/Birthdays.md");

        Assert.False(shown.IsError, shown.Output);
        Assert.StartsWith("/V/Queries/Birthdays.md\n\n# Birthdays\n\nThe people whose birthday is in a month, by day.\n\n```base\n", shown.Output);
        Assert.EndsWith("""

            Parameters:
              month: number, required, from 1 to 12. The month, 1 to 12.
              kind: text, default friend, one of friend, family
            Views: By day
            Run it: query execute /V/Queries/Birthdays.md --param month=<number>
            """, shown.Output);
    }

    [Fact]
    public async Task Execute_gives_the_view_and_a_table_led_by_each_note_s_path()
    {
        Assert.Equal(ShellResult.Ok("""
            By day: 2 rows
            | path | file.basename | birthday |
            | --- | --- | --- |
            | /V/People/Ann.md | Ann | 1980-11-23 |
            | /V/People/Cleo.md | Cleo | 1990-11-03 |
            """), await Run("query execute /V/Queries/Birthdays.md --param month=11"));
    }

    [Fact]
    public async Task Execute_tells_how_many_rows_the_limit_cut()
    {
        var result = await Run("query execute /V/Queries/First.md");

        Assert.Equal("First: 1 of 3 rows\n| path | file.basename |\n| --- | --- |\n| /V/People/Ann.md | Ann |", result.Output);
    }

    [Fact]
    public async Task Execute_names_each_row_s_group()
    {
        _store.AddTextFile("/V/Lists/By kind.base", "filters: file.inFolder(\"People\")\nviews:\n  - type: table\n    name: By kind\n    groupBy: { property: kind, direction: DESC }\n    order: [file.basename]\n");

        Assert.Equal(ShellResult.Ok("""
            By kind: 3 rows in 2 groups
            | path | group: kind | file.basename |
            | --- | --- | --- |
            | /V/People/Ann.md | friend | Ann |
            | /V/People/Cleo.md | friend | Cleo |
            | /V/People/Dora.md | family | Dora |
            """), await Run("query execute '/V/Lists/By kind.base'"));
    }

    [Fact]
    public async Task Execute_tells_the_view_s_summaries_before_the_table()
    {
        _store.AddTextFile("/V/Lists/Kinds.base", "filters: file.inFolder(\"People\")\nviews:\n  - type: table\n    name: Kinds\n    order: [file.basename, kind]\n    summaries:\n      file.basename: Filled\n      kind: Sum\n");

        Assert.Equal(ShellResult.Ok("""
            Kinds: 3 rows
            summaries: file.basename Filled 3; kind Sum (empty), 3 skipped
            | path | file.basename | kind |
            | --- | --- | --- |
            | /V/People/Ann.md | Ann | friend |
            | /V/People/Cleo.md | Cleo | friend |
            | /V/People/Dora.md | Dora | family |
            """), await Run("query execute /V/Lists/Kinds.base"));
    }

    [Fact]
    public async Task Execute_holds_the_rows_to_the_view_s_filters()
    {
        var result = await Run("query execute /V/Queries/Birthdays.md --param month=11 --param kind=family");

        Assert.Equal("By day: 1 row\n| path | file.basename | birthday |\n| --- | --- | --- |\n| /V/People/Dora.md | Dora | 1985-11-12 |", result.Output);
    }

    [Fact]
    public async Task Execute_runs_over_every_file_of_the_vault_archived_ones_too()
    {
        _store.AddAttachment("/V/Photos/photo.png");
        _store.AddTextFile("/V/Empty/.vaultkeep", "");

        Assert.Equal(ShellResult.Ok("""
            All: 10 rows
            | path | file.name |
            | --- | --- |
            | /V/Lists/All notes.base | All notes.base |
            | /V/People/Ann.md | Ann |
            | /V/People/Cleo.md | Cleo |
            | /V/People/Dora.md | Dora |
            | /V/Photos/photo.png | photo.png |
            | /V/Queries/Birthdays.md | Birthdays |
            | /V/Queries/Draft.md | Draft |
            | /V/Queries/First.md | First |
            | /V/Queries/Loud.md | Loud |
            | /V/_archive/People/Old.md | Old |
            """), await Run("query execute 'All notes'"));
    }

    [Fact]
    public async Task Execute_gives_each_file_its_size_and_times_in_the_caller_s_zone()
    {
        // Histories are newest first: a file came into being with its oldest state.
        DateTime At(int day, int hour) => new(2026, 11, day, hour, 0, 0, DateTimeKind.Utc);
        var store = new InMemoryNoteStore();
        Assert.True(VaultPath.TryParse("/V/Times/Grün.md", out var recorded));
        store.Put(new StoredNote(recorded!, "grün\n", 3, Writers.Seed, new DateTime(2026, 11, 20, 10, 30, 0, DateTimeKind.Utc), [],
            Ref: WriterRef.Server, CreatedAt: At(1, 8)));
        Assert.True(VaultPath.TryParse("/V/Times/Old.md", out var old));
        store.Put(new StoredNote(old!, "c", 3, Writers.Seed, At(12, 9), [new HistoryEntry("b", Writers.Seed, At(5, 9)), new HistoryEntry("a", Writers.Seed, At(2, 9))],
            Ref: WriterRef.Server));
        var photo = store.AddAttachment("/V/Times/photo.png");
        store.Put(photo with
        {
            LastWriteAt = At(14, 9),
            History = [new AttachmentVersion(photo.Current, Writers.Seed, At(7, 9), null), new AttachmentVersion(photo.Current, Writers.Seed, At(3, 9), null)],
        });
        store.AddTextFile("/V/Times.base", "filters: file.inFolder(\"Times\")\nviews:\n  - type: table\n    name: Times\n    order: [file.size, file.ctime, file.mtime]\n");
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(60));
        var zone = new ServerZone(TimeZoneInfo.CreateCustomTimeZone("Plus two", TimeSpan.FromHours(2), "Plus two", "Plus two"));
        var sh = new Shell(store, new NoteWriter(store, time, new FixedCaller(Writers.Dev)), new NoteMover(store, time, new FixedCaller(Writers.Dev)), zone: zone);

        Assert.Equal(ShellResult.Ok("""
            Times: 3 rows
            | path | file.size | file.ctime | file.mtime |
            | --- | --- | --- | --- |
            | /V/Times/Grün.md | 6 | 2026-11-01T10:00:00 | 2026-11-20T12:30:00 |
            | /V/Times/Old.md | 1 | 2026-11-02T11:00:00 | 2026-11-12T11:00:00 |
            | /V/Times/photo.png | 8 | 2026-11-03T11:00:00 | 2026-11-14T11:00:00 |
            """), await sh.RunAsync("query execute /V/Times.base", CancellationToken.None));
    }

    [Fact]
    public async Task Execute_reads_the_notes_times_only_for_a_query_that_uses_them()
    {
        var before = _store.Gets;
        Assert.False((await Run("query execute 'All notes'")).IsError);
        Assert.Equal(before, _store.Gets);

        _store.AddTextFile("/V/Lists/Changed.base", "views:\n  - type: table\n    name: Changed\n    order: [file.mtime]\n");
        Assert.False((await Run("query execute /V/Lists/Changed.base")).IsError);
        Assert.True(_store.Gets > before);
    }

    [Fact]
    public async Task A_query_is_found_by_its_name_once_it_is_the_only_one()
    {
        var all = await Run("query execute 'All notes'");
        Assert.False(all.IsError, all.Output);
        Assert.StartsWith("All: ", all.Output);

        var two = await Run("query execute birthdays --param month=11");
        Assert.True(two.IsError);
        Assert.Contains("/V/Queries/Birthdays.md", two.Output);
        Assert.Contains("/W/Queries/birthdays.md", two.Output);

        var none = await Run("query execute nothing");
        Assert.True(none.IsError);
        Assert.Contains("query ls", none.Output);
    }

    [Theory]
    [InlineData("query execute /V/Queries/Birthdays.md", "missing-param")]
    [InlineData("query execute /V/Queries/Birthdays.md --param month=eleven", "param-value")]
    [InlineData("query execute /V/Queries/Birthdays.md --param month", "name=value")]
    [InlineData("query execute /V/Queries/Birthdays.md --param month=11 --view Map", "unknown-view")]
    [InlineData("query execute /V/People/Ann.md", "no-base")]
    public async Task Execute_says_what_is_wrong_with_the_call(string line, string says)
    {
        var result = await Run(line);

        Assert.True(result.IsError);
        Assert.Contains(says, result.Output);
    }

    [Fact]
    public async Task Execute_tells_before_the_table_how_many_cells_of_each_column_hold_an_error()
    {
        _store.AddTextFile("/V/Ages.base", """
            filters: file.inFolder("People")
            formulas:
              double: age * 2
              loud: file.name.shout()
            views:
              - type: table
                name: Ages
                order: [file.name, formula.double, formula.loud]
            """);

        Assert.Equal(ShellResult.Ok("""
            Ages: 3 rows
            1 error in formula.double: Invalid operator between String and Number
            3 errors in formula.loud: Cannot find function "shout" on type String
            | path | file.name | formula.double | formula.loud |
            | --- | --- | --- | --- |
            | /V/People/Ann.md | Ann | 92 | error: Cannot find function "shout" on type String |
            | /V/People/Cleo.md | Cleo | error: Invalid operator between String and Number | error: Cannot find function "shout" on type String |
            | /V/People/Dora.md | Dora |  | error: Cannot find function "shout" on type String |
            """), await Run("query execute /V/Ages.base"));
    }

    [Fact]
    public async Task Execute_tells_an_error_on_one_line_however_many_lines_the_note_text_in_it_has()
    {
        _store.AddTextFile("/V/Numbers.base", """
            filters: file.name == "Eve"
            formulas:
              n: number(age)
            views:
              - type: table
                name: Numbers
                order: [formula.n]
            """);
        AddNote("/V/People/Eve.md", "---\nage: \"1\\n| /V/Fake.md | injected |\\n\"\n---\n");

        var lines = (await Run("query execute /V/Numbers.base")).Output.Split('\n');

        Assert.Equal("Numbers: 1 row", lines[0]);
        Assert.StartsWith("1 error in formula.n: ", lines[1]);
        Assert.Contains("1 | /V/Fake.md | injected |", lines[1]);
        Assert.Equal("| path | formula.n |", lines[2]);
        Assert.Equal(5, lines.Length);
    }

    [Fact]
    public async Task Execute_clips_a_long_error_message_and_still_shows_the_table()
    {
        _store.AddTextFile("/V/Numbers.base", """
            filters: file.name == "Eve"
            formulas:
              n: number(age)
            views:
              - type: table
                name: Numbers
                order: [formula.n]
            """);
        AddNote("/V/People/Eve.md", $"---\nage: {new string('x', 30_000)}\n---\n");

        var result = await Run("query execute /V/Numbers.base");

        Assert.False(result.IsError, result.Output);
        var lines = result.Output.Split('\n');
        Assert.StartsWith("1 error in formula.n: Unable to parse", lines[1]);
        Assert.EndsWith("…", lines[1]);
        Assert.True(lines[1].Length <= 300, $"{lines[1].Length} characters");
        Assert.Equal("| path | formula.n |", lines[2]);
    }

    [Fact]
    public async Task Check_says_an_error_in_a_multi_line_expression_on_one_line()
    {
        _store.AddTextFile("/V/Broken.base", "views:\n  - type: table\n    name: Broken\n    filters: |\n      a &&\n      b &\n");

        var broken = await Run("query check /V/Broken.base");

        Assert.True(broken.IsError);
        Assert.DoesNotContain('\n', broken.Output);
        Assert.StartsWith("query: /V/Broken.base: view Broken: syntax in 'a && b &", broken.Output);
    }

    [Fact]
    public async Task Execute_tells_no_errors_when_no_cell_holds_one()
    {
        _store.AddTextFile("/V/Ages.base", """
            filters: file.inFolder("People") && file.name == "Ann"
            formulas:
              double: age * 2
            views:
              - type: table
                name: Ages
                order: [file.name, formula.double]
            """);

        Assert.Equal(ShellResult.Ok("""
            Ages: 1 row
            | path | file.name | formula.double |
            | --- | --- | --- |
            | /V/People/Ann.md | Ann | 92 |
            """), await Run("query execute /V/Ages.base"));
    }

    [Fact]
    public async Task Check_says_ok_or_each_error_with_its_expression_and_position()
    {
        Assert.Equal("/V/Queries/Birthdays.md: ok, 1 view (By day), 2 parameters (month, kind)", (await Run("query check /V/Queries/Birthdays.md")).Output);

        _store.AddTextFile("/V/Broken.base", "views:\n  - type: table\n    name: Broken\n    filters: \"a &\"\n");
        var broken = await Run("query check /V/Broken.base");

        Assert.True(broken.IsError);
        Assert.Equal("query: /V/Broken.base: view Broken: syntax in 'a &' at 2: " + Message("a &"), broken.Output);
    }

    [Fact]
    public async Task Check_warns_of_each_unknown_function_method_and_formula_and_the_query_still_runs()
    {
        _store.AddTextFile("/V/Unknown.base", """
            formulas:
              a: formula.b
              b: formula.a
              loud: name.shout() + nothing(1)
            views:
              - type: table
                name: Loud
                order: [formula.loud, formula.missing]
              - type: table
                name: Circle
                order: [formula.a]
            """);

        Assert.Equal(ShellResult.Ok("""
            /V/Unknown.base: ok, 2 views (Loud, Circle), 0 parameters; 4 warnings
            warning: view Loud: unknown-method in 'name.shout() + nothing(1)' at 4: There is no method 'shout'.
            warning: view Loud: unknown-function in 'name.shout() + nothing(1)' at 15: There is no function 'nothing'.
            warning: view Loud: unknown-formula in 'formula.missing' at 7: There is no formula 'missing'.
            warning: view Circle: formula-cycle in 'formula.a' at 7: The formulas use each other in a circle: a → b → a.
            """), await Run("query check /V/Unknown.base"));
        Assert.False((await Run("query execute /V/Unknown.base")).IsError);
    }

    [Fact]
    public async Task Check_warns_of_each_regular_expression_that_is_null_and_the_query_still_runs()
    {
        _store.AddTextFile("/V/Patterns.base", """
            views:
              - type: table
                name: Patterns
                order: ['file.name + /a(?=b)/.matches(file.name)', 'file.name + /a/x.matches(file.name)']
            """);

        var check = (await Run("query check /V/Patterns.base")).Output.Split('\n');

        Assert.Equal("/V/Patterns.base: ok, 1 view (Patterns), 0 parameters; 2 warnings", check[0]);
        Assert.StartsWith("warning: view Patterns: regex in 'file.name + /a(?=b)/.matches(file.name)' at 12: The regular expression has syntax at character 4 outside the part of RE2 that runs here", check[1]);
        Assert.Equal("warning: view Patterns: regex in 'file.name + /a/x.matches(file.name)' at 12: The regular expression has the unknown or repeated flag 'x' (flags are g, i, m, s, u), so it is null.", check[2]);
        Assert.False((await Run("query execute /V/Patterns.base")).IsError);
    }

    [Fact]
    public async Task Check_warns_of_a_sort_direction_that_is_neither_ASC_nor_DESC_and_the_query_still_runs()
    {
        _store.AddTextFile("/V/Sorts.base", "views:\n  - type: table\n    name: Sorts\n    order: [file.name]\n    sort:\n      - { property: file.name, direction: up }\n");

        Assert.Equal(ShellResult.Ok("""
            /V/Sorts.base: ok, 1 view (Sorts), 0 parameters; 1 warning
            warning: view Sorts: sort-direction in 'file.name' at 0: sort direction "up" is neither ASC nor DESC; sorting ascending
            """), await Run("query check /V/Sorts.base"));
        Assert.False((await Run("query execute /V/Sorts.base")).IsError);
    }

    [Fact]
    public async Task A_view_without_a_name_makes_the_whole_base_an_error()
    {
        _store.AddTextFile("/V/Unnamed.base", "views:\n  - type: table\n    name: Named\n  - type: table\n");

        Assert.Equal("query: /V/Unnamed.base: base: Missing or invalid \"name\" in view 2", (await Run("query check /V/Unnamed.base")).Output);
        Assert.Equal("query: /V/Unnamed.base: base: Missing or invalid \"name\" in view 2", (await Run("query execute /V/Unnamed.base")).Output);
    }

    [Fact]
    public async Task Check_gives_the_warnings_beside_the_errors_of_a_query_that_can_t_run()
    {
        _store.AddTextFile("/V/Both.base", "formulas:\n  loud: name.shout()\nviews:\n  - type: table\n    name: Loud\n    order: [formula.loud]\n  - type: table\n    name: Broken\n    filters: \"a &\"\n");

        var both = await Run("query check /V/Both.base");

        Assert.True(both.IsError);
        Assert.Equal($"""
            query: /V/Both.base: view Broken: syntax in 'a &' at 2: {Message("a &")}
            query: /V/Both.base: warning: view Loud: unknown-method in 'name.shout()' at 4: There is no method 'shout'.
            """, both.Output);
    }

    private static string Message(string expression) => Assert.Throws<QuerySyntaxError>(() => ExpressionParser.Parse(expression)).Message;

    // A vault of its own whose types.json declares rating and done, with values that fit and values that don't.
    private void AddRatings()
    {
        _store.AddTextFile("/T/.obsidian/types.json", "{\"types\": {\"rating\": \"number\", \"done\": \"checkbox\", \"colour\": \"number\"}}");
        AddNote("/T/A.md", "---\nrating: \"4,50\"\ncolour: red\n---\n");
        AddNote("/T/B.md", "---\nrating: high\ndone: \"FALSE\"\n---\n");
        AddNote("/T/C.md", "---\nrating: \"4.50\"\ndone: maybe\n---\n");
        _store.AddTextFile("/T/Ratings.base", "filters: file.ext == \"md\"\nviews:\n  - type: table\n    name: Ratings\n    order: [rating, done]\n");
    }

    [Fact]
    public async Task Check_warns_about_values_that_do_not_fit_their_declared_type()
    {
        AddRatings();

        Assert.Equal(ShellResult.Ok("""
            /T/Ratings.base: ok, 1 view (Ratings), 0 parameters; 2 warnings
            warning: type-mismatch: 1 note has done values that aren't checkbox
              /T/C.md: maybe
            warning: type-mismatch: 2 notes have rating values that aren't number
              /T/A.md: 4,50
              /T/B.md: high
            """), await Run("query check /T/Ratings.base"));
    }

    [Fact]
    public async Task Check_names_the_first_20_notes_whose_values_do_not_fit_and_counts_the_rest()
    {
        _store.AddTextFile("/T/.obsidian/types.json", "{\"types\": {\"rating\": \"number\"}}");
        for (var i = 1; i <= 22; i++) AddNote($"/T/N{i:D2}.md", $"---\nrating: bad {i}\n---\n");
        _store.AddTextFile("/T/Ratings.base", "views:\n  - type: table\n    name: Ratings\n    order: [rating]\n");

        var lines = (await Run("query check /T/Ratings.base")).Output.Split('\n');

        Assert.Equal("warning: type-mismatch: 22 notes have rating values that aren't number", lines[1]);
        Assert.Equal("  /T/N20.md: bad 20", lines[21]);
        Assert.Equal("  and 2 more", lines[22]);
        Assert.Equal(23, lines.Length);
    }

    [Fact]
    public async Task A_run_warns_about_values_that_do_not_fit_with_the_notes_that_hold_them()
    {
        AddRatings();
        var command = new QueryCommand(_store, () => InMemoryNoteStore.Seeded, new FixedZone(TimeZoneInfo.Utc), new NoSearchIndex());

        var run = await command.RunAsync(VaultPath.TryParse("/T/Ratings.base", out var path) ? path : throw new InvalidOperationException(), null, new Dictionary<string, IReadOnlyList<string>>(), null, CancellationToken.None);

        var warnings = run!.Warnings.Where(w => w.Code == "type-mismatch").ToList();
        Assert.Equal(["done: 1 value isn't a checkbox", "rating: 2 values aren't a number"], warnings.Select(w => w.Message));
        Assert.Equal([null, null], warnings.Select(w => w.View));
        Assert.Equal(["done", "rating"], warnings.Select(w => w.Expression));
        Assert.Equal([new RunWarningNote("A.md", "4,50"), new RunWarningNote("B.md", "high")], warnings[1].Notes);
        Assert.Equal(2, warnings[1].NoteCount);
    }

    private async Task<string> TypesJson(string vault) =>
        Encoding.UTF8.GetString(await StoreAttachments.ReadBytesAsync(_store, VaultPath.TryParse($"/{vault}/.obsidian/types.json", out var p) ? p : throw new InvalidOperationException(),
            (await StoreAttachments.GetAsync(_store, p, CancellationToken.None))!.Current, CancellationToken.None) ?? []);

    [Fact]
    public async Task Properties_set_declares_a_type_creating_types_json()
    {
        AddNote("/N/A.md", "---\nrating: 4\n---\n");

        Assert.Equal(ShellResult.Ok("rating: declared number, in /N/.obsidian/types.json"), await Run("query properties set rating number /N"));
        Assert.Equal("{\n  \"types\": {\n    \"rating\": \"number\"\n  }\n}", await TypesJson("N"));
        Assert.Contains("rating: number (declared), number, 1 note", (await Run("query properties /N")).Output);
    }

    [Fact]
    public async Task Properties_set_keeps_every_other_key_and_the_name_as_written()
    {
        _store.AddTextFile("/V/.obsidian/types.json", "{\"types\": {\"Birthday\": \"date\", \"kind\": \"text\"}, \"other\": [1, 2]}");

        Assert.False((await Run("query properties set birthday datetime /V/People")).IsError);
        Assert.False((await Run("query properties set done checkbox /V")).IsError);

        Assert.Equal("""
            {
              "types": {
                "Birthday": "datetime",
                "kind": "text",
                "done": "checkbox"
              },
              "other": [
                1,
                2
              ]
            }
            """, await TypesJson("V"));
    }

    [Fact]
    public async Task Properties_set_tells_a_types_json_with_a_key_twice_or_too_large_to_fix_first()
    {
        _store.AddTextFile("/V/.obsidian/types.json", "{\"types\": {\"age\": \"text\", \"age\": \"number\"}}");
        var twice = await Run("query properties set due date /V");
        _store.AddTextFile("/V/.obsidian/types.json", "{\"types\": {\"a\": \"text\"}, \"x\": \"" + new string('x', PropertyTypes.MaxFileBytes) + "\"}");
        var large = await Run("query properties set due date /V");

        Assert.Equal("query: /V/.obsidian/types.json: types.json has a key twice. Obsidian's file is a map with a map of types; fix it first.", twice.Output);
        Assert.True(twice.IsError);
        Assert.Equal($"query: /V/.obsidian/types.json: types.json is larger than {PropertyTypes.MaxFileBytes / 1024} KB. Obsidian's file is a map with a map of types; fix it first.", large.Output);
        Assert.True(large.IsError);
    }

    [Fact]
    public async Task A_types_json_too_large_declares_nothing_and_check_says_so()
    {
        AddNote("/V/Q.md", "---\ntype: query\n---\n```base\nviews:\n  - type: table\n    name: All\n```\n");
        _store.AddTextFile("/V/.obsidian/types.json", "{\"types\": {\"birthday\": \"date\"}, \"x\": \"" + new string('x', PropertyTypes.MaxFileBytes) + "\"}");

        Assert.Empty(await QueryCommand.DeclaredTypesAsync(_store, "V", CancellationToken.None));
        Assert.Contains($"warning: types-too-large: /V/.obsidian/types.json is larger than {PropertyTypes.MaxFileBytes / 1024} KB, so none of its types are read",
            (await Run("query check /V/Q.md")).Output);
    }

    // Whether the query mentions a property walks the whole base: asked once for each property, the warnings of many notes
    // over a large base take a moment (each value asked it: about half a minute).
    [Fact]
    public async Task A_runs_mismatch_warnings_ask_the_base_once_for_each_property()
    {
        var query = new StringBuilder("```base\nviews:\n  - type: table\n    name: All\n    limit: 1\n    order: [p0, file.name]\n  - type: table\n    name: Wide\n    order:\n");
        for (var i = 0; i < 8_000; i++) query.Append("      - c").Append(i).Append(new string('c', 100)).Append('\n');
        query.Append("```\n");
        var properties = string.Concat(Enumerable.Range(0, 20).Select(i => $"p{i}: forty\n"));
        var store = new InMemoryNoteStore([("/W/Q.md", query.ToString()), .. Enumerable.Range(0, 4_000).Select(i => ($"/W/n{i}.md", $"---\n{properties}---\n"))]);
        store.AddTextFile("/W/.obsidian/types.json", "{\"types\": {" + string.Join(",", Enumerable.Range(0, 20).Select(i => $"\"p{i}\": \"number\"")) + "}}");
        var command = new QueryCommand(store, () => InMemoryNoteStore.Seeded, new FixedZone(TimeZoneInfo.Utc), new NoSearchIndex());
        var clock = System.Diagnostics.Stopwatch.StartNew();

        var run = await command.RunAsync(VaultPath.TryParse("/W/Q.md", out var path) ? path : throw new InvalidOperationException(), null, new Dictionary<string, IReadOnlyList<string>>(), 1, CancellationToken.None);

        Assert.Equal("p0: 4,000 values aren't a number", Assert.Single(run!.Warnings, w => w.Code == "type-mismatch").Message);
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(10), $"Took {clock.Elapsed}.");
    }

    [Theory]
    [InlineData("query properties set rating money /V", "query: money is not a type: text, multitext, number, checkbox, date, datetime, aliases or tags")]
    [InlineData("query properties set rating semantic /V", "query: semantic is not a type: which properties are searched by meaning is a list of the vault's own, not a type")]
    [InlineData("query properties set rating number", "query: properties set needs a path in the vault (query properties set <property> <type> <path>)")]
    [InlineData("query properties set '' number /V", "query: properties set needs a property's name")]
    [InlineData("query properties set rating number /Nope", "query: /Nope: no such vault")]
    public async Task Properties_set_refuses_what_it_cannot_declare(string line, string error)
    {
        _store.AddTextFile("/W/x.base", "");

        var result = await Run(line);

        Assert.True(result.IsError);
        Assert.Equal(error, result.Output);
    }

    [Fact]
    public async Task Properties_set_refuses_a_vault_the_caller_may_only_read()
    {
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        var reader = new FixedCaller(Writers.Dev, CanWriteVault: _ => false);
        var sh = new Shell(_store, new NoteWriter(_store, time, reader), new NoteMover(_store, time, reader));

        var result = await sh.RunAsync("query properties set rating number /V", CancellationToken.None);

        Assert.True(result.IsError);
        Assert.StartsWith("query: ", result.Output);
        Assert.DoesNotContain("rating", await TypesJson("V"));
    }

    [Fact]
    public void Declaring_a_type_in_a_file_that_is_not_obsidian_s_is_an_error()
    {
        Assert.Throws<FormatException>(() => PropertyTypes.Declare("[1, 2]", "rating", "number"));
        Assert.Throws<FormatException>(() => PropertyTypes.Declare("{\"types\": 3}", "rating", "number"));
        Assert.Throws<FormatException>(() => PropertyTypes.Declare("{nope", "rating", "number"));
    }

    [Fact]
    public async Task Check_does_not_warn_about_a_property_the_query_does_not_use()
    {
        AddRatings();

        Assert.DoesNotContain("colour", (await Run("query check /T/Ratings.base")).Output);
    }

    [Fact]
    public async Task Execute_reads_the_declared_types_anew_when_types_json_changes()
    {
        AddRatings();
        Assert.Contains("| /T/C.md | 4.5 | maybe |", (await Run("query execute /T/Ratings.base")).Output);

        _store.AddTextFile("/T/.obsidian/types.json", "{\"types\": {\"rating\": \"text\"}}");

        Assert.Contains("| /T/C.md | 4.50 | maybe |", (await Run("query execute /T/Ratings.base")).Output);
    }

    [Fact]
    public async Task Execute_is_unchanged_by_a_mismatch()
    {
        AddRatings();

        Assert.Equal(ShellResult.Ok("""
            Ratings: 3 rows
            | path | rating | done |
            | --- | --- | --- |
            | /T/A.md | 4,50 |  |
            | /T/B.md | high | false |
            | /T/C.md | 4.5 | maybe |
            """), await Run("query execute /T/Ratings.base"));
    }

    [Fact]
    public async Task Properties_lists_each_with_its_type_and_how_many_notes_have_it()
    {
        Assert.Equal(ShellResult.Ok("""
            birthday: date (declared), date, 3 notes
            kind: text, 3 notes
            age: number 1, text 1, 2 notes
            """), await Run("query properties /V/People"));
    }

    [Fact]
    public async Task Help_lists_every_function_method_and_field_of_the_language()
    {
        var help = (await Run("help query")).Output;

        foreach (var entry in Evaluator.FunctionReference.Concat(Evaluator.MethodReference).Concat(Evaluator.FieldReference))
            Assert.Contains(entry.Written, help);
    }

    private const string Related = """
        ---
        type: query
        params:
          topic:
            type: text
            required: true
        meaning:
          property: summary
          text: topic
          min: 0.5
        ---
        # Related

        The notes whose summary is close to a topic.

        ```base
        filters:
          and:
            - file.inFolder("Notes")
        views:
          - type: table
            name: Closest
            order: [file.basename, closeness]
            sort:
              - property: closeness
                direction: DESC
        ```
        """;

    /// <summary>An index that gives the text's vector [1, 0] and the vectors it was given, and records each call.</summary>
    private sealed class MeaningIndex(SemanticState state, Dictionary<string, float[]> vectors, string? reason = null, IReadOnlyList<string>? semantic = null) : ISearchIndex
    {
        public List<(VaultPath Vault, string Property, string Text)> Calls { get; } = [];

        public Task<IReadOnlyList<string>> SemanticPropertiesAsync(VaultPath vault, CancellationToken ct) => Task.FromResult(semantic ?? PropertyTexts.Defaults);

        public Task<SemanticResult> SearchAsync(VaultPath scope, string query, int limit, CancellationToken ct) => throw new NotSupportedException();

        public Task<MeaningResult> MeaningAsync(VaultPath vault, string property, string text, CancellationToken ct)
        {
            Calls.Add((vault, property, text));
            return Task.FromResult(state == SemanticState.Ready
                ? new MeaningResult(state, [1, 0], vectors.ToDictionary(v => VaultPath.TryParse(v.Key, out var p) ? p : throw new ArgumentException(v.Key), v => v.Value), null)
                : new MeaningResult(state, null, new Dictionary<VaultPath, float[]>(), reason));
        }
    }

    private static (Shell Shell, InMemoryNoteStore Store) MeaningShell(ISearchIndex? index)
    {
        var store = new InMemoryNoteStore(
            ("/V/Queries/Related.md", Related),
            ("/V/Notes/Sync.md", "---\nsummary: Offline sync conflicts\n---\n# Sync\n"),
            ("/V/Notes/Hens.md", "---\nsummary: Hens at night\n---\n# Hens\n"),
            ("/V/Notes/Plain.md", "# Plain\n"));
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        return (new Shell(store, new NoteWriter(store, time, new FixedCaller(Writers.Dev)), new NoteMover(store, time, new FixedCaller(Writers.Dev)), search: index), store);
    }

    [Fact]
    public async Task Execute_ranks_by_meaning()
    {
        var index = new MeaningIndex(SemanticState.Ready, new() { ["/V/Notes/Sync.md"] = [1, 0], ["/V/Notes/Hens.md"] = [0.6f, 0.8f], ["/V/Queries/Related.md"] = [0, 1] });
        var (sh, _) = MeaningShell(index);

        var result = await sh.RunAsync("query execute Related --param \"topic=offline sync\"", CancellationToken.None);

        Assert.Equal(ShellResult.Ok("""
            Closest: 2 rows
            | path | file.basename | closeness |
            | --- | --- | --- |
            | /V/Notes/Sync.md | Sync | 1 |
            | /V/Notes/Hens.md | Hens | 0.6 |
            """), result);
        Assert.Equal([(VaultPath.TryParse("/V", out var v) ? v : default, "summary", "offline sync")], index.Calls);
    }

    [Fact]
    public async Task A_run_that_may_not_search_by_meaning_refuses_one_that_does_and_sends_no_text()
    {
        var index = new MeaningIndex(SemanticState.Ready, []);
        var (_, store) = MeaningShell(index);
        var command = new QueryCommand(store, () => InMemoryNoteStore.Seeded, new FixedZone(TimeZoneInfo.Utc), index);
        var path = VaultPath.TryParse("/V/Queries/Related.md", out var p) ? p : throw new InvalidOperationException();
        var args = new Dictionary<string, IReadOnlyList<string>> { ["topic"] = ["the diary's first page"] };

        var e = await Assert.ThrowsAsync<QueryError>(() => command.RunAsync(path, null, args, null, CancellationToken.None, meaning: false));

        Assert.Equal("meaning-refused", e.Code);
        Assert.Empty(index.Calls);
        // A query without meaning runs as ever.
        Assert.NotNull(await command.RunAsync(VaultPath.TryParse("/V/Notes/Plain.md", out var plain) ? plain : throw new InvalidOperationException(), null, new Dictionary<string, IReadOnlyList<string>>(), null, CancellationToken.None, source: "# Plain\n```base\nviews:\n  - type: table\n    name: All\n```\n", meaning: false));
    }

    [Fact]
    public async Task An_unknown_view_sends_no_text()
    {
        var index = new MeaningIndex(SemanticState.Ready, []);
        var (sh, _) = MeaningShell(index);

        var result = await sh.RunAsync("query execute Related --view Nope --param topic=sync", CancellationToken.None);

        Assert.True(result.IsError);
        Assert.Contains("unknown-view", result.Output);
        Assert.Empty(index.Calls);
    }

    [Fact]
    public async Task Execute_without_a_provider_is_meaning_unavailable()
    {
        var (sh, _) = MeaningShell(null);

        var result = await sh.RunAsync("query execute Related --param topic=sync", CancellationToken.None);

        Assert.True(result.IsError);
        Assert.Equal("query: /V/Queries/Related.md: meaning-unavailable: Search by meaning isn't available: search by meaning is off on this server.", result.Output);
    }

    [Fact]
    public async Task Inspect_shows_meaning()
    {
        var (sh, _) = MeaningShell(null);

        var shown = await sh.RunAsync("query inspect Related", CancellationToken.None);

        Assert.False(shown.IsError, shown.Output);
        Assert.Contains("\nMeaning: closeness, how close summary is to the parameter topic; at least 0.5\n", shown.Output);
    }

    [Fact]
    public async Task Inspect_shows_a_literal_text_on_one_line_and_clipped()
    {
        var (sh, store) = MeaningShell(null);
        var literal = "first line\\nsecond line " + new string('a', 300);
        store.Put(new StoredNote(VaultPath.TryParse("/V/Queries/Fixed.md", out var fixedPath) ? fixedPath : throw new ArgumentException(),
            $"---\ntype: query\nmeaning:\n  property: description\n  text: \"{literal}\"\n---\n# Fixed\n\n```base\nviews:\n  - type: table\n    name: All\n```\n",
            1, Writers.Seed, InMemoryNoteStore.Seeded, [], "", Ref: WriterRef.Server));

        var shown = await sh.RunAsync("query inspect /V/Queries/Fixed.md", CancellationToken.None);

        Assert.False(shown.IsError, shown.Output);
        Assert.Contains($"\nMeaning: closeness, how close description is to \"first line second line {new string('a', 176)}…\"\n", shown.Output);
    }

    [Fact]
    public async Task Check_warns_when_as_shadows_a_property_below_the_query_folder()
    {
        var (sh, store) = MeaningShell(null);
        store.Put(new StoredNote(VaultPath.TryParse("/V/Queries/Old/Rated.md", out var rated) ? rated : throw new ArgumentException(), "---\ncloseness: high\n---\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], "", Ref: WriterRef.Server));
        // Outside the query's folder: notes elsewhere may use the word for other things.
        store.Put(new StoredNote(VaultPath.TryParse("/V/Notes/Rated.md", out var elsewhere) ? elsewhere : throw new ArgumentException(), "---\ncloseness: low\n---\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], "", Ref: WriterRef.Server));

        Assert.Equal(ShellResult.Ok("""
            /V/Queries/Related.md: ok, 1 view (Closest), 1 parameter (topic); 1 warning
            warning: meaning: /V/Queries/Old/Rated.md has a property closeness of its own, which the score hides in a run
            """), await sh.RunAsync("query check Related", CancellationToken.None));
    }

    [Fact]
    public async Task A_meaning_text_over_2000_is_param_value()
    {
        var index = new MeaningIndex(SemanticState.Ready, []);
        var (sh, _) = MeaningShell(index);

        var result = await sh.RunAsync($"query execute Related --param topic={new string('a', 2001)}", CancellationToken.None);

        Assert.True(result.IsError);
        Assert.StartsWith("query: /V/Queries/Related.md: param-value: ", result.Output);
        Assert.Empty(index.Calls);
    }

    [Fact]
    public async Task A_property_the_vault_lists_as_semantic_ranks()
    {
        var index = new MeaningIndex(SemanticState.Ready, new() { ["/V/Notes/Sync.md"] = [1, 0] }, semantic: ["abstract"]);
        var (sh, store) = MeaningShell(index);
        store.Put(new StoredNote(VaultPath.TryParse("/V/Queries/Related.md", out var related) ? related : throw new ArgumentException(),
            Related.Replace("property: summary", "property: abstract"), 2, Writers.Seed, InMemoryNoteStore.Seeded, [], "", Ref: WriterRef.Server));

        var result = await sh.RunAsync("query execute Related --param \"topic=offline sync\"", CancellationToken.None);

        Assert.False(result.IsError, result.Output);
        Assert.Equal([(VaultPath.TryParse("/V", out var v) ? v : default, "abstract", "offline sync")], index.Calls);
    }

    [Fact]
    public async Task A_property_the_vault_doesnt_list_as_semantic_fails_and_sends_no_text()
    {
        var index = new MeaningIndex(SemanticState.Ready, [], semantic: ["description"]);
        var (sh, _) = MeaningShell(index);

        var run = await sh.RunAsync("query execute Related --param topic=sync", CancellationToken.None);
        var check = await sh.RunAsync("query check Related", CancellationToken.None);

        Assert.Equal("query: /V/Queries/Related.md: meaning: summary isn't searched by meaning in this vault: description is.", run.Output);
        Assert.Equal("query: /V/Queries/Related.md: meaning: summary isn't searched by meaning in this vault: description is.", check.Output);
        Assert.True(check.IsError);
        Assert.Empty(index.Calls);
    }
}
