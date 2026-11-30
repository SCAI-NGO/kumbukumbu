// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Search;
using Kumbu.Core.Sections;

namespace Kumbu.Core.Sh.Commands;

/// <summary>A named query as <c>query ls</c> lists it: its path, its title (the first heading, else the file name), the
/// first sentence of its prose (null for a <c>.base</c> file or a note without prose) and its parameters.</summary>
public sealed record ListedQuery(VaultPath Path, string Title, string? Sentence, IReadOnlyList<QueryParam> Params);

/// <summary><c>query</c> (queries spec §7): the named queries, one surface for every one of them, so an agent finds and
/// calls them as it finds notes. A query runs over every file of its own vault, as Obsidian's Bases do (bases spec
/// 2026-11-25 §1): its notes, archived ones too, typed by their YAML and the vault's declared types (bases-without-
/// obsidian-bugs spec §2 item 4), and its other files.</summary>
/// <param name="marks">Marks what another user wrote last, as cat does: the queries <c>ls</c> lists, the query note
/// <c>inspect</c> and <c>execute</c> read, and the notes of the rows <c>execute</c> shows; none if null.</param>
/// <param name="heavy">The caller's places of the calls that cost seconds of CPU, which <c>execute</c> and <c>check</c> take; none if null.</param>
public sealed partial class QueryCommand(INoteStore notes, Func<DateTime> now, ICallerZone zone, ISearchIndex search, AttachmentWriter? files = null, WriterMarks? marks = null,
    IHeavyCalls? heavy = null) : ICommand
{
    internal const string Busy = "query: the server is busy running queries; try again in a moment";

    private const string TypesFile = ".obsidian/types.json";

    private static readonly Option[] ExecuteSpec = [new(null, "view", TakesValue: true), new(null, "param", TakesValue: true)];

    public string Name => "query";

    public string Usage => "query ls [path] | inspect|check <query> | execute <query> [--view V] [--param name=value]... | properties [path] | properties set <property> <type> <path>";

    public string Summary => "the named queries: list, inspect, check and run them; the properties notes have, and their types";

    public string Help { get; } = $"""
        query ls [path]
          The named queries below a path (default: every vault): notes with 'type: query' in their
          frontmatter and .base files, each with its title and its parameters.
        query inspect <query>
          The query note as its author explains it, its parameters (type, required or default, the
          values it is held to, what it means), its views, and how to run it.
        query execute <query> [--view <view>] [--param <name>=<value>]...
          Runs the query's first view, or the one named, over every file of its vault, archived
          notes, attachments and .base files too (file.ext == "md" keeps the notes,
          !file.inFolder("_archive") leaves out the archive): the view, how many rows ("20 of 240
          rows" when its limit cut some), for each column with errors in its cells how many and
          the first one's message, then a table led
          by each file's path. Each --param gives a parameter; a list parameter takes
          one --param per item. A value is only ever a value, never an expression.
        query check <query>
          Compiles every view without running it and needing no arguments: ok, or each error with
          its code, the expression it is in and the position there. A function, method or formula
          that doesn't exist, formulas that use each other in a circle, a regular expression that is
          null and a sort direction that is neither ASC nor DESC are warnings: the query runs, with an error
          value (or null) in the cells they touch. So is a property the query uses, declared in
          {TypesFile}, with values that don't fit its type, once for each, with how many notes and
          the first 20 of them with their values: those values keep their own.
        query properties [path]
          The properties of the notes below a path (default: every vault): each with the types of
          its values, as they are written, the type declared in the vault's {TypesFile} before them
          (a run converts the values that fit it), and how many notes have it.
        query properties set <property> <type> <path>
          Declares the property's type in {TypesFile} of the path's vault, as Obsidian does,
          creating the file and keeping its other keys: text, multitext, number, checkbox, date,
          datetime, aliases or tags. Only where you may maintain the vault, as the types are its
          structure: every query of the vault reads its properties by them.

        A query is a path, or the name of exactly one listed query (its file name, ignoring case).

        A query note:
          ---
          type: query
          params:
            month:
              type: number          text, multitext, number, checkbox, date or datetime
              required: true        or a default: 11; options: [..] holds it to values
              min: 1                a number's range, both ends included
              max: 12
              description: The month, 1 to 12.
          ---
          # Birthdays
          What it gives and why, for whoever calls it.
          ```base
          filters:
            and:
              - file.inFolder("People")
              - birthday.month == this.month
          views:
            - type: table
              name: By day
              order: [file.basename, birthday]
              sort:
                - property: birthday
                  direction: ASC
          ```
        The base block is Obsidian's Bases, unchanged: a parameter is read as this.<name>, so the
        query renders in Obsidian too. Filters: an expression, or and/or/not with a list; views:
        order (the columns), sort, limit. Columns: file.<field>, formula.<name>, or a property. Every
        view needs a name, or the whole base is an error; a filter group has exactly one of and, or,
        not. A sort key's direction is ASC or DESC in any case; without one the key sorts ascending.
        Any other direction sorts ascending too, and query check warns.

        A property is typed by how it is written: a plain 11 is a number, a quoted "11" text,
        2026-11-23 a date, 2026-11-23T14:30 a date with its time. A type declared in {TypesFile}
        converts a value that fits it cleanly: a number a plain decimal ("4.50"; not "4,50" or
        "1e3"), a checkbox the text true or false in any case, a date or datetime an ISO date, a
        text a number or date as it is written (01010 keeps its zero), a list (multitext) a single
        value, as a list of one. tags, aliases and cssclasses are lists in every vault. Any other
        value keeps its own, and query check warns of it. this.<name> reads the query note's own
        properties as they are written, without the declared types.

        The language (JavaScript's operators: == != < <= > >= + - * / % && || !; a single = is a
        syntax error). && and || give an operand, as in JavaScript: a || b is a when it is truthy,
        else b, so nick || "none" is a fallback (Obsidian gives true or false); ! gives true or
        false. A text that reads as a number compares as that number, and - * / % read it
        as one; a date plus or minus "1d", "2 hours" or "1y 2M" is a date (units y M w d h m s, or
        their names), a date minus a date a duration, shown in milliseconds. A regular expression
        is /pattern/flags, and matches through its own method: /^ann/i.matches(name). In filter,
        map and reduce, value is the item, index its place and acc (reduce) what came so far:
        tags.filter(value.startsWith("#project")), nums.reduce(acc + value, 0):
        {Reference("Functions", Evaluator.FunctionReference)}
        {Reference("Methods", Evaluator.MethodReference)}
        {Reference("Fields", Evaluator.FieldReference)}
          As in Obsidian, what an expression can't give for a note is an error value in its cell
          (error: Invalid operator between String and Number): a function, method or field its value
          hasn't, a formula that doesn't exist or uses itself, a calculation between types that don't
          fit, number() of a text that isn't one. Whatever uses an error is that error (false && and
          true || stop before it, as in JavaScript); a filter that gives one drops the row; a sort
          puts it after the empty values. null passes through most of it: a method or field of null
          is null. A regular expression is null, and query check says why, when it doesn't compile
          or goes beyond the part of RE2 both engines run alike: no lookaround, backreferences,
          named groups or Unicode classes, and at most 64 positions written out (a count multiplies
          its body). Only what can't be read (syntax) and the limits are an error of the query:
          too-deep past 64 levels of nesting, or 512 with the formulas it uses added up; too-large
          past 1,000,000 steps or characters for one note and expression, or 5,000,000 steps for
          the run.

        By meaning: a query note may rank its rows by how close each note's summary (or another
        property the vault searches by meaning: summary and description unless its owner
        changed the list) is to a text, beside params:
          meaning:
            property: summary       a property the vault searches by meaning
            text: topic             a text parameter's name, or a text of its own in quotes
            min: 0.5                optional: leaves out the notes less close (or without one)
            as: closeness           optional: the score's name in the base, default closeness
        The text, at most 2,000 characters, is embedded once with the vault's provider, as a
        search's query is; each note gets its score (the cosine, -1 to 1, null for a note
        without that property's vector, or whose property changed and isn't embedded yet) as the
        property named by as, which the base filters, sorts and shows as any property:
        sort by closeness DESC. The score hides a note's own property of that name for the run,
        and query check warns of the notes in the query's folder that have one. When the provider
        can't be reached, or doesn't answer (5 seconds, one retry after a timeout), the query fails with
        meaning-unavailable; offline it fails with meaning-offline. In Obsidian the same note
        renders, unranked.

          query ls
          query inspect Birthdays
          query execute Birthdays --param month=11
          query check "/Work/Queries/Open tasks.md"
          query properties /Work/People
        """;

    private static string Reference(string title, IReadOnlyList<LanguageEntry> entries) =>
        $"  {title}:\n" + string.Join('\n', entries.Select(e => $"    {e.Written,-28} {e.Gives}"));

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (CommandArgs.RefuseVersion(Name, args, "a query runs over the notes as they are now") is { } versionError)
            return versionError;
        if (args.Count == 0) return ShellResult.Error($"query: missing operand ({Usage})");
        var rest = args.Skip(1).ToList();
        return args[0] switch
        {
            "ls" => await LsAsync(rest, ct),
            "inspect" => await InspectAsync(rest, ct),
            "execute" => await HeavyAsync(() => ExecuteAsync(rest, ct), ct),
            "check" => await HeavyAsync(() => CheckAsync(rest, ct), ct),
            "properties" => await PropertiesAsync(rest, ct),
            var other => ShellResult.Error(
                $"query: {other} is not a form of query: ls, inspect, execute, check or properties (help query)"),
        };
    }

    private async Task<ShellResult> LsAsync(List<string> args, CancellationToken ct)
    {
        if (args.Count > 1) return ShellResult.Error($"query: too many arguments (query ls [path]){CommandArgs.QuoteHint}");
        var scope = VaultPath.Root;
        if (args.Count == 1 && !CommandArgs.TryParsePath(Name, args[0], out scope, out var pathError)) return pathError!;

        var lines = new List<string>();
        var listed = await ListedAsync(scope, ct);
        foreach (var (path, query) in listed)
        {
            lines.Add($"{path.Value}: {Title(path, query.Note)}" + (query.Params.Count > 0 ? $" ({string.Join("; ", query.Params.Select(Short))})" : ""));
        }

        if (lines.Count == 0) return ShellResult.Ok($"(no queries{(scope.IsRoot ? "" : $" below {scope.Value}")}; a note with 'type: query' and a ```base block is one, help query says how)");
        return await MarkedAsync(ShellResult.Ok(Lines.Join(lines)), listed.Select(q => q.Path), ct);
    }

    private async Task<ShellResult> InspectAsync(List<string> args, CancellationToken ct)
    {
        if (args.Count != 1) return ShellResult.Error($"query: inspect takes one query (query inspect <query>){CommandArgs.QuoteHint}");
        var (found, error) = await FindAsync(args[0], ct);
        if (found is null) return error!;
        var (path, note) = found.Value;
        Query query;
        try
        {
            query = Query.Read(note);
        }
        catch (QueryError e)
        {
            return Failed(path, e);
        }

        var lines = Lines.Split(note.Content);
        var prose = string.Join('\n', lines.Skip(Outline.FrontmatterEnd(lines))).Trim('\n');
        var output = new List<string> { path.Value, "", prose, "" };
        if (query.Params.Count > 0) output.AddRange(["Parameters:", .. query.Params.Select(p => $"  {Long(p)}")]);
        if (query.Meaning is { } meaning)
        {
            var to = meaning.Param is { } param ? $"the parameter {param}" : $"\"{Clip(OneLine(meaning.Text!))}\"";
            output.Add($"Meaning: {meaning.As}, how close {meaning.Property} is to {to}" + (meaning.Min is { } min ? $"; at least {min.ToString(CultureInfo.InvariantCulture)}" : ""));
        }

        output.Add($"Views: {(query.ViewNames.Count > 0 ? string.Join(", ", query.ViewNames) : "one table of every note")}");
        output.Add($"Run it: query execute {SectionLookup.Quote(path)}" + string.Concat(query.Params.Where(p => p.Required).Select(p => $" --param {p.Name}=<{Query.Name(p.Type)}>")));
        return await MarkedAsync(ShellResult.Ok(Lines.Join(output)), [path], ct);
    }

    // A run and a check read the whole vault and evaluate text its writers chose: each takes one of the caller's places of
    // the calls that cost seconds of CPU, as a run from the app does (POST …/query), so an agent can't start many at once.
    private async Task<ShellResult> HeavyAsync(Func<Task<ShellResult>> work, CancellationToken ct)
    {
        using var place = heavy is null ? null : await heavy.TryStartAsync(ct);
        if (heavy is not null && place is null) return ShellResult.Error(Busy);
        return await work();
    }

    private async Task<ShellResult> ExecuteAsync(List<string> args, CancellationToken ct)
    {
        if (!Options.TryParse(Name, args, ExecuteSpec, out var options, out var optionError)) return optionError;
        if (options.Operands.Count != 1) return ShellResult.Error($"query: execute takes one query (query execute <query> [--view V] [--param name=value]...){CommandArgs.QuoteHint}");

        var arguments = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var param in options.Values("param"))
        {
            var eq = param.IndexOf('=');
            if (eq <= 0) return ShellResult.Error($"query: --param {param}: give a parameter as name=value (--param month=11)");
            if (!arguments.TryGetValue(param[..eq], out var values)) arguments[param[..eq]] = values = [];
            values.Add(param[(eq + 1)..]);
        }

        var (found, error) = await FindAsync(options.Operands[0], ct);
        if (found is null) return error!;
        var (path, note) = found.Value;
        QueryResult result;
        Dictionary<QueryNote, VaultPath> vault;
        try
        {
            (result, _, vault, _) = await RunAsync(path, note, options.Value("view"), arguments.ToDictionary(a => a.Key, a => (IReadOnlyList<string>)a.Value), null, ct);
        }
        catch (QueryError e)
        {
            return Failed(path, e);
        }

        // The rows the limit cut are told, so a reader knows the table isn't all there is (queries UI spec X2).
        var count = (result.Total > result.Rows.Count ? $"{result.Rows.Count:N0} of {result.Total:N0} rows"
            : result.Rows.Count == 1 ? "1 row" : $"{result.Rows.Count:N0} rows")
            + (result.Groups is { } g ? g.Count == 1 ? " in 1 group" : $" in {g.Count:N0} groups" : "");
        // The view's name is the query note's text too.
        if (result.Total == 0) return await MarkedAsync(ShellResult.Ok($"{result.View}: no rows"), [path], ct);
        if (result.Rows.Count == 0) return await MarkedAsync(ShellResult.Ok($"{result.View}: {count}"), [path], ct);
        // An error in a cell is a value, as in Obsidian; told before the table, so a reader can't overlook it in a long column.
        var errors = result.Columns.Select((column, i) => (Column: column, Errors: result.Rows.Select(r => r.Cells[i]).OfType<ErrorValue>().ToList()))
            .Where(c => c.Errors.Count > 0)
            .Select(c => $"{(c.Errors.Count == 1 ? "1 error" : $"{c.Errors.Count:N0} errors")} in {c.Column}: {Clip(c.Errors[0].Message)}");
        // With groupBy, each row names its group's value in a column of its own after the path.
        var groupOf = result.Groups?.SelectMany(g => Enumerable.Repeat(Evaluator.Display(g.Value), g.Count)).ToList();
        string[] group = result.Groups is { Count: > 0 } groups ? [$"group: {groups[0].Property}"] : [];
        // The view's summaries, over the rows its limit keeps, with what each left out.
        string[] summaries = result.Summaries is { Count: > 0 } all
            ? ["summaries: " + string.Join("; ", all.Select(x => $"{x.Column} {x.Fn} {(x.Value is NullValue ? "(empty)" : Clip(Evaluator.Display(x.Value)))}{(x.Skipped > 0 ? $", {x.Skipped:N0} skipped" : "")}"))]
            : [];
        string[] header = [$"{result.View}: {count}", .. summaries, .. errors, Row(["path", .. group, .. result.Columns]), Row([.. Enumerable.Repeat("---", result.Columns.Count + 1 + group.Length)])];
        // By path, not by instance: a run with meaning gives each note anew, with its score.
        var stored = vault.ToDictionary(v => v.Key.Path, v => v.Value, StringComparer.Ordinal);
        var rows = result.Rows.Select((r, i) => Row([stored[r.Note.Path].Value, .. groupOf is null ? [] : new[] { groupOf[i] }, .. r.Cells.Select(Evaluator.Display)])).ToList();
        var listed = TextFiles.Listed(Name, rows, "\n", "rows", "a limit in the view, or a filter, narrows it", Lines.Join(header).Length + 1);
        // The query note (its view, columns and formulas) and the notes of the rows the output limit left in: a row is one line.
        var shown = listed.Output.Split('\n').Count(l => l.StartsWith("| ", StringComparison.Ordinal));
        var marked = result.Rows.Take(Math.Max(1, shown)).Select(r => stored[r.Note.Path]).Prepend(path);
        return await MarkedAsync(ShellResult.Ok(Lines.Join(header) + "\n" + listed.Output), marked, ct);
    }

    private async Task<ShellResult> MarkedAsync(ShellResult result, IEnumerable<VaultPath> paths, CancellationToken ct) =>
        marks is not null && await marks.NoticeAsync(paths, ct) is { } notice ? result with { Notice = notice } : result;

    /// <summary>
    /// Runs the query or base at <paramref name="path"/> as the app receives it (<c>POST /api/vaults/{vault}/query</c>):
    /// null when there is no note or <c>.base</c> file there. <paramref name="rows"/> replaces the view's <c>limit</c>
    /// for this run (queries UI plan §1). Throws <see cref="QueryError"/> for a call that can't run, and
    /// <see cref="OperationCanceledException"/> at the next row once <paramref name="ct"/> is cancelled. Without
    /// <paramref name="meaning"/> a query that ranks by meaning fails before its text goes anywhere: a Python block's
    /// runs, as search by meaning isn't in the Python preview (audit 0.8.0 D7).
    /// </summary>
    public async Task<QueryRun?> RunAsync(VaultPath path, string? view, IReadOnlyDictionary<string, IReadOnlyList<string>> arguments, int? rows, CancellationToken ct, string? source = null, int? block = null, RunSort? sort = null, bool meaning = true)
    {
        QueryNote? note;
        if (Query.IsBaseFile(path.Value)) note = await BaseFileAsync(path, ct);
        else note = path.IsNote && await notes.ReadAsync(path, ct) is { } content ? NoteOf(path, content) : null;
        if (note is null) return null;
        // The text being edited, as this note: read only once the note itself is the caller's to read.
        if (source is not null) note = Query.IsBaseFile(path.Value) ? new QueryNote(note.Path, source, NoProperties) : NoteOf(path, source);
        var (result, query, vault, types) = await RunAsync(path, note, view, arguments, rows, ct, block, sort, meaning);
        var files = vault.Keys.Select(n => n.Path).ToHashSet(StringComparer.Ordinal);
        var run = QueryRun.From(result, query.ViewNames, files.Contains);
        return run with { Warnings = [.. run.Warnings, .. MismatchWarnings(query, vault, types, ct)] };
    }

    // One run, for the shell and the app alike: the vault read with its declared types, the query note as this with its
    // row's size and times, and the vectors for meaning.
    private async Task<(QueryResult Result, Query Query, Dictionary<QueryNote, VaultPath> Vault, IReadOnlyDictionary<string, PropertyType> Types)> RunAsync(
        VaultPath path, QueryNote note, string? view, IReadOnlyDictionary<string, IReadOnlyList<string>> given, int? rows, CancellationToken ct, int? block = null, RunSort? sort = null, bool meaningAllowed = true)
    {
        var query = Query.Read(note);
        if (block is { } index) query = query.Block(index);
        if (!meaningAllowed && query.Meaning is not null)
            throw new QueryError("meaning-refused", "This query searches by meaning, which a Python block can't run in the preview.", 0);
        // Before anything is read or sent: a property the vault doesn't search by meaning, or a text that may not go to
        // the provider, fails here.
        await SemanticAsync(path, query, ct);
        var text = query.Meaning is null ? null : query.MeaningText(given);
        query.CheckView(view);
        var types = await TypesAsync(path.Segments[0], ct);
        var vault = await VaultAsync(path, types, query.Mentions("ctime") || query.Mentions("mtime"), ct);
        // The query note as this, with its size and times as its row has them.
        if (vault.Keys.FirstOrDefault(n => n.Path == note.Path) is { } row)
        {
            query = Query.Read(new QueryNote(note.Path, note.Content, note.Properties, row.Size, row.Created, row.Modified));
            if (block is { } again) query = query.Block(again);
        }
        var vectors = query.Meaning is { } meaning ? await VectorsAsync(path, meaning, text!, vault, ct) : null;
        return (query.Run(view, given, vault.Keys, await LocalNowAsync(ct), ct, vectors, rows, sort), query, vault, types);
    }

    // The meaning's property must be one of the vault's semantic properties (ADR 0054): another has no vectors.
    private async Task SemanticAsync(VaultPath path, Query query, CancellationToken ct)
    {
        if (query.Meaning is not { } meaning) return;
        var listed = await search.SemanticPropertiesAsync(VaultPath.Root.Child(path.Segments[0]), ct);
        if (listed.Contains(meaning.Property, StringComparer.Ordinal)) return;
        var named = listed.Count switch { 0 => "none is", 1 => $"{listed[0]} is", _ => $"{string.Join(", ", listed.SkipLast(1))} and {listed[^1]} are" };
        throw new QueryError("meaning", $"{meaning.Property} isn't searched by meaning in this vault: {named}.", 0);
    }

    // The text's vector and each file's, by its path in the vault as the query reads it.
    private async Task<MeaningVectors> VectorsAsync(VaultPath query, QueryMeaning meaning, string text, Dictionary<QueryNote, VaultPath> vault, CancellationToken ct)
    {
        var found = await search.MeaningAsync(VaultPath.Root.Child(query.Segments[0]), meaning.Property, text, ct);
        if (found.State != SemanticState.Ready || found.Query is null)
            throw new QueryError("meaning-unavailable", $"Search by meaning isn't available: {found.Reason ?? "the server didn't say why"}.", 0);
        var byPath = new Dictionary<string, float[]>(StringComparer.Ordinal);
        foreach (var (file, stored) in vault)
        {
            if (found.Vectors.TryGetValue(stored, out var vector)) byPath[file.Path] = vector;
        }

        return new MeaningVectors(found.Query, byPath);
    }

    private async Task<ShellResult> CheckAsync(List<string> args, CancellationToken ct)
    {
        if (args.Count != 1) return ShellResult.Error($"query: check takes one query (query check <query>){CommandArgs.QuoteHint}");
        var (found, error) = await FindAsync(args[0], ct);
        if (found is null) return error!;
        var (path, note) = found.Value;
        try
        {
            var query = Query.Read(note);
            await SemanticAsync(path, query, ct);
            var problems = query.Check(await LocalNowAsync(ct));
            var warnings = problems.SelectMany(p => p.Warnings.Select(w => $"view {p.View ?? "(the table)"}: {Says(w.Code, w.Message, w.Expression, w.Position)}")).ToList();
            if (query.Meaning is { } meaning) warnings.AddRange(await ShadowedAsync(path, meaning.As, ct));
            var types = await TypesAsync(path.Segments[0], ct);
            var typesFile = VaultPath.Root.Child(path.Segments[0]).Child(".obsidian").Child("types.json");
            if (await StoreAttachments.GetAsync(notes, typesFile, ct) is { Current.Size: > PropertyTypes.MaxFileBytes })
                warnings.Add($"types-too-large: {typesFile.Value} is larger than {PropertyTypes.MaxFileBytes / 1024} KB, so none of its types are read");
            warnings.AddRange(Mismatched(query, await VaultAsync(path, types, noteTimes: false, ct), types, ct));
            // Warnings leave a query that runs: each names what gives an error value in the cells it touches.
            if (problems.Any(p => p.Error is not null))
                return ShellResult.Error(Lines.Join(problems.Where(p => p.Error is not null).Select(p => $"query: {path.Value}: view {p.View ?? "(the table)"}: {Says(p.Error!)}")
                    .Concat(warnings.Select(w => $"query: {path.Value}: warning: {w}"))));
            var views = query.ViewNames.Count == 1 ? "1 view" : $"{query.ViewNames.Count} views";
            var parameters = query.Params.Count == 1 ? "1 parameter" : $"{query.Params.Count} parameters";
            var warned = warnings.Count switch { 0 => "", 1 => "; 1 warning", var n => $"; {n} warnings" };
            return ShellResult.Ok(Lines.Join([$"{path.Value}: ok, {views}{(query.ViewNames.Count > 0 ? $" ({string.Join(", ", query.ViewNames)})" : "")}, {parameters}{(query.Params.Count > 0 ? $" ({string.Join(", ", query.Params.Select(p => p.Name))})" : "")}{warned}",
                .. warnings.Select(w => $"warning: {w}")]));
        }
        catch (QueryError e)
        {
            return Failed(path, e);
        }
    }

    // The notes in the query's folder or below with a property the score hides for the run (decision 7): a warning, as
    // notes elsewhere may use the word for other things.
    private async Task<IEnumerable<string>> ShadowedAsync(VaultPath query, string name, CancellationToken ct)
    {
        var folder = query.Segments.SkipLast(1).Aggregate(VaultPath.Root, (p, s) => p.Child(s));
        return (await notes.ReadNotesUnderAsync(folder, ct))
            .Where(n => n.Path != query && Properties.Read(n.Content).Values.ContainsKey(name))
            .OrderBy(n => n.Path.Value, TextOrder.Default)
            .Select(n => $"meaning: {n.Path.Value} has a property {name} of its own, which the score hides in a run");
    }

    // The properties the query mentions whose values don't fit their declared type in the notes a run reads: one warning
    // each, as such a value keeps its own and the query runs (bases-without-obsidian-bugs spec §2 item 4), with the first
    // 20 notes and their values and how many there are (queries UI spec T1). A property the query doesn't read can't
    // change its rows, so it isn't told.
    private const int MismatchedShown = 20;

    // Whether the query mentions a property walks the whole base: asked once for each name, not for each value, and the
    // caller's token looked at for each note, as the rows do.
    private static List<(string Property, PropertyType Type, List<(QueryNote Note, VaultPath Path, Value Value)> Notes)> Mismatches(
        Query query, Dictionary<QueryNote, VaultPath> vault, IReadOnlyDictionary<string, PropertyType> types, CancellationToken ct)
    {
        var mentioned = new Dictionary<string, bool>(StringComparer.Ordinal);
        var found = new List<(string Name, PropertyType? Type, Value Value, QueryNote Note, VaultPath Path)>();
        foreach (var (note, path) in vault)
        {
            ct.ThrowIfCancellationRequested();
            foreach (var (name, value) in note.Properties.Values)
            {
                if (PropertyTypes.Of(name, types) is not { } type || Properties.Fits(value, type)) continue;
                if (!mentioned.TryGetValue(name, out var mentions)) mentioned[name] = mentions = query.Mentions(name);
                if (mentions) found.Add((name, type, value, note, path));
            }
        }

        return found
            .OrderBy(p => p.Path.Value, TextOrder.Default)
            .GroupBy(p => p.Name, StringComparer.OrdinalIgnoreCase)
            .OrderBy(g => g.Key, TextOrder.Default)
            .Select(g => (g.Key, g.First().Type!.Value, g.Select(p => (p.Note, p.Path, p.Value)).ToList()))
            .ToList();
    }

    private static IEnumerable<string> Mismatched(Query query, Dictionary<QueryNote, VaultPath> vault, IReadOnlyDictionary<string, PropertyType> types, CancellationToken ct) =>
        Mismatches(query, vault, types, ct).Select(m =>
        {
            var notes = m.Notes.Count == 1 ? "1 note has" : $"{m.Notes.Count:N0} notes have";
            // The property's name and the values are a note's text: each on one line, and short.
            return Lines.Join([
                $"type-mismatch: {notes} {Clip(m.Property)} values that aren't {Query.Name(m.Type)}",
                .. m.Notes.Take(MismatchedShown).Select(n => $"  {n.Path.Value}: {Clip(Evaluator.Display(n.Value))}"),
                .. m.Notes.Count > MismatchedShown ? new[] { $"  and {m.Notes.Count - MismatchedShown:N0} more" } : [],
            ]);
        });

    // The same for a run as the app receives it, so its badge can tell them: the notes by their path in the vault, as its rows.
    private static IEnumerable<RunWarning> MismatchWarnings(Query query, Dictionary<QueryNote, VaultPath> vault, IReadOnlyDictionary<string, PropertyType> types, CancellationToken ct) =>
        Mismatches(query, vault, types, ct).Select(m => new RunWarning(
            "type-mismatch",
            $"{m.Property}: {(m.Notes.Count == 1 ? "1 value isn't" : $"{m.Notes.Count:N0} values aren't")} a {Query.Name(m.Type)}",
            null, m.Property, null,
            m.Notes.Take(MismatchedShown).Select(n => new RunWarningNote(n.Note.Path, Clip(Evaluator.Display(n.Value)))).ToList(),
            m.Notes.Count));

    private async Task<ShellResult> PropertiesAsync(List<string> args, CancellationToken ct)
    {
        if (args.Count > 0 && args[0] == "set") return await SetTypeAsync(args.Skip(1).ToList(), ct);
        if (args.Count > 1) return ShellResult.Error($"query: too many arguments (query properties [path]){CommandArgs.QuoteHint}");
        var scope = VaultPath.Root;
        if (args.Count == 1 && !CommandArgs.TryParsePath(Name, args[0], out scope, out var pathError)) return pathError!;
        var (below, _, readError) = await TagsCommand.ReadScopeAsync(notes, Name, scope, archive: false, ct);
        if (below is null) return readError!;

        var types = new Dictionary<string, IReadOnlyDictionary<string, PropertyType>>(StringComparer.Ordinal);
        var found = new Dictionary<string, (bool Declared, PropertyType Type, Dictionary<string, int> Kinds, int Notes)>(StringComparer.Ordinal);
        foreach (var note in below)
        {
            var vault = note.Path.Segments[0];
            if (!types.TryGetValue(vault, out var declared)) types[vault] = declared = await TypesAsync(vault, ct);
            foreach (var (name, value) in Properties.Read(note.Content).Values)
            {
                if (!found.TryGetValue(name, out var entry))
                    entry = (declared.TryGetValue(name, out var t), t, new Dictionary<string, int>(StringComparer.Ordinal), 0);
                if (value is not NullValue) entry.Kinds[PropertyOverview.Kind(value)] = entry.Kinds.GetValueOrDefault(PropertyOverview.Kind(value)) + 1;
                found[name] = entry with { Notes = entry.Notes + 1 };
            }
        }

        if (found.Count == 0) return ShellResult.Ok($"(no properties{(scope.IsRoot ? "" : $" below {scope.Value}")})");
        return ShellResult.Ok(Lines.Join(found
            .OrderByDescending(f => f.Value.Notes).ThenBy(f => f.Key, TextOrder.Default)
            .Select(f =>
            {
                var kinds = f.Value.Kinds.Count switch
                {
                    0 => "empty",
                    1 => f.Value.Kinds.Keys.Single(),
                    _ => string.Join(", ", f.Value.Kinds.OrderByDescending(k => k.Value).ThenBy(k => k.Key, StringComparer.Ordinal).Select(k => $"{k.Key} {k.Value}")),
                };
                // The values as written, beside the declared type a run converts the values that fit to, so both are told.
                var type = f.Value.Declared ? $"{Query.Name(f.Value.Type)} (declared), {kinds}" : kinds;
                return $"{f.Key}: {type}, {(f.Value.Notes == 1 ? "1 note" : $"{f.Value.Notes:N0} notes")}";
            })));
    }

    private const string SetUsage = "query properties set <property> <type> <path>";

    private async Task<ShellResult> SetTypeAsync(List<string> args, CancellationToken ct)
    {
        if (args.Count < 2) return ShellResult.Error($"query: properties set needs a property and a type ({SetUsage})");
        if (args.Count > 3) return ShellResult.Error($"query: too many arguments ({SetUsage}){CommandArgs.QuoteHint}");
        if (args.Count == 2) return ShellResult.Error($"query: properties set needs a path in the vault ({SetUsage})");
        if (!CommandArgs.TryParsePath(Name, args[2], out var place, out var pathError)) return pathError!;
        if (place.IsRoot || !(await notes.ListVaultsAsync(ct)).Contains(place.Segments[0])) return ShellResult.Error($"query: {(place.IsRoot ? "/" : "/" + place.Segments[0])}: no such vault");
        if (files is null) return ShellResult.Error("query: this server keeps no files besides notes");
        return await DeclareTypeAsync(notes, files, place.Segments[0], args[0], args[1], ct);
    }

    /// <summary>
    /// Declares a property's type in the vault's <c>.obsidian/types.json</c>, creating the file, for <c>query properties
    /// set</c> and the app alike: an Obsidian type name only, never <c>semantic</c> (which properties are searched by
    /// meaning is the vault's list, ADR 0054), and only where the caller may maintain the vault (ADR 0066).
    /// </summary>
    public static async Task<ShellResult> DeclareTypeAsync(INoteStore notes, AttachmentWriter files, string vault, string property, string type, CancellationToken ct)
    {
        if (property.Length == 0 || property.Any(char.IsControl)) return ShellResult.Error("query: properties set needs a property's name");
        if (property.Length > 256) return ShellResult.Error("query: a property's name is at most 256 characters");
        if (type == "semantic") return ShellResult.Error("query: semantic is not a type: which properties are searched by meaning is a list of the vault's own, not a type");
        if (PropertyTypes.Named(type) is null) return ShellResult.Error($"query: {Clip(type)} is not a type: {string.Join(", ", PropertyTypes.TypeNames.SkipLast(1))} or {PropertyTypes.TypeNames[^1]}");

        var path = VaultPath.Root.Child(vault).Child(".obsidian").Child("types.json");
        var stored = await StoreAttachments.GetAsync(notes, path, ct);
        if (stored is not null && stored.Current.MediaType != AttachmentFormat.TextMediaType) return ShellResult.Error($"query: {path.Value} isn't a text file");
        if (stored is not null && stored.Current.Size > PropertyTypes.MaxFileBytes)
            return ShellResult.Error($"query: {path.Value}: types.json is larger than {PropertyTypes.MaxFileBytes / 1024} KB. Obsidian's file is a map with a map of types; fix it first.");
        string json;
        try
        {
            var text = stored is null ? null : await StoreAttachments.ReadBytesAsync(notes, path, stored.Current, ct) is { } bytes ? StoreAttachments.Text(bytes) : null;
            json = PropertyTypes.Declare(text, property, type);
        }
        catch (FormatException e)
        {
            return ShellResult.Error($"query: {path.Value}: {e.Message} Obsidian's file is a map with a map of types; fix it first.");
        }

        var (written, _) = await files.WriteAsync(path.Value, Encoding.UTF8.GetBytes(json), null, stored?.Current.Version, ct);
        if (written.IsError)
            return written.Output.StartsWith("upload:", StringComparison.Ordinal) ? written with { Output = "query" + written.Output["upload".Length..] } : written;
        return ShellResult.Ok($"{Clip(property)}: declared {type}, in {path.Value}");
    }

    // The queries below a scope that say they are one, with the notes they are read from, in path order.
    /// <summary>The named queries below <paramref name="scope"/>, as <c>query ls</c> lists them, for the web app's
    /// search, palette and tree (queries UI spec 5.7).</summary>
    public async Task<IReadOnlyList<ListedQuery>> ListAsync(VaultPath scope, CancellationToken ct) =>
        [.. (await ListedAsync(scope, ct)).Select(q => new ListedQuery(q.Path, Title(q.Path, q.Query.Note), Query.IsBaseFile(q.Path.Value) ? null : Sentence(q.Query.Note), q.Query.Params))];

    private async Task<List<(VaultPath Path, (QueryNote Note, IReadOnlyList<QueryParam> Params) Query)>> ListedAsync(VaultPath scope, CancellationToken ct)
    {
        var listed = new List<(VaultPath, (QueryNote, IReadOnlyList<QueryParam>))>();
        var candidates = (await notes.ReadNotesUnderAsync(scope, ct))
            .Where(n => !ArchiveFolder.Contains(n.Path) && n.Content.Contains("query", StringComparison.Ordinal))
            .Select(n => (n.Path, Content: (string?)n.Content))
            .ToList();
        foreach (var file in await StoreAttachments.UnderAsync(notes, scope, ct))
        {
            if (Query.IsBaseFile(file.Path.Value) && !ArchiveFolder.Contains(file.Path) && file.Current.MediaType == AttachmentFormat.TextMediaType)
                candidates.Add((file.Path, null));
        }

        foreach (var (path, content) in candidates.OrderBy(c => c.Path.Value, TextOrder.Default))
        {
            var note = content is null ? await BaseFileAsync(path, ct) : NoteOf(path, content);
            if (note is null || !Query.IsQuery(note)) continue;
            // A query that doesn't read is still listed: check says what is wrong with it.
            IReadOnlyList<QueryParam> parameters;
            try
            {
                parameters = Query.Read(note).Params;
            }
            catch (QueryError)
            {
                parameters = [];
            }

            listed.Add((path, (note, parameters)));
        }

        return listed;
    }

    // A query by its path, or by the file name of the one listed query that has it.
    private async Task<((VaultPath Path, QueryNote Note)? Found, ShellResult? Error)> FindAsync(string arg, CancellationToken ct)
    {
        if (arg.StartsWith('/'))
        {
            if (!CommandArgs.TryParsePath(Name, arg, out var path, out var pathError)) return (null, pathError);
            if (Query.IsBaseFile(path.Value))
            {
                if (await BaseFileAsync(path, ct) is { } file) return ((path, file), null);
                var text = await TextFiles.ReadAsync(Name, ".base", notes, arg, ct);
                return (null, text.IsError ? text : ShellResult.Error($"query: {path.Value}: the file's content is missing"));
            }

            var read = await CommandArgs.ReadNoteAsync(Name, notes, path, ct);
            return read.IsError ? (null, read) : ((path, NoteOf(path, read.Output)), null);
        }

        var named = (await ListedAsync(VaultPath.Root, ct))
            .Where(q => string.Equals(Path.GetFileNameWithoutExtension(q.Path.Name), arg, StringComparison.OrdinalIgnoreCase))
            .ToList();
        return named.Count switch
        {
            1 => ((named[0].Path, named[0].Query.Note), null),
            0 => (null, ShellResult.Error($"query: there is no query named '{arg}'; query ls lists them, or give its path")),
            _ => (null, ShellResult.Error($"query: '{arg}' names {named.Count} queries; give one by its path:\n{Lines.Join(named.Select(n => n.Path.Value))}")),
        };
    }

    private async Task<QueryNote?> BaseFileAsync(VaultPath path, CancellationToken ct)
    {
        if (await StoreAttachments.GetAsync(notes, path, ct) is not { Current: var state } || state.MediaType != AttachmentFormat.TextMediaType) return null;
        return await StoreAttachments.ReadBytesAsync(notes, path, state, ct) is { } bytes
            ? new QueryNote(InVault(path), StoreAttachments.Text(bytes), NoProperties)
            : null;
    }

    private static QueryNote NoteOf(VaultPath path, string content) => new(InVault(path), content, Properties.Read(content));

    // The files a query of this vault runs over, each with its path in the store; times in the caller's zone, as now() is.
    // A note's times take a read of each note, so only a query that may ask for them pays it; an attachment's come with its listing.
    private async Task<Dictionary<QueryNote, VaultPath>> VaultAsync(VaultPath query, IReadOnlyDictionary<string, PropertyType> types, bool noteTimes, CancellationToken ct)
    {
        var vault = VaultPath.Root.Child(query.Segments[0]);
        var local = await zone.ZoneAsync(ct);
        DateTime Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), local);

        var all = new Dictionary<QueryNote, VaultPath>(ReferenceEqualityComparer.Instance);
        foreach (var note in await notes.ReadNotesUnderAsync(vault, ct))
        {
            if (!InObsidian(note.Path)) continue;
            var stored = noteTimes ? await notes.GetAsync(note.Path, ct) : null;
            all[new QueryNote(InVault(note.Path), note.Content, Properties.Read(note.Content, types), null,
                stored is null ? null : Local(NoteCreation.Of(stored).At), stored is null ? null : Local(stored.LastWriteAt))] = note.Path;
        }

        foreach (var file in await StoreAttachments.UnderAsync(notes, vault, ct))
        {
            if (!InObsidian(file.Path)) continue;
            all[new QueryNote(InVault(file.Path), "", NoProperties, file.Current.Size, Local(NoteCreation.Of(file)), Local(file.LastWriteAt))] = file.Path;
        }

        return all;
    }

    private static readonly NoteProperties NoProperties = new(new Dictionary<string, Value>(), null);

    // Obsidian's vault leaves out every name that starts with a dot and what lies below it: its own .obsidian/, and so the
    // folder markers (.vaultkeep) too.
    private static bool InObsidian(VaultPath path) => !path.Segments.Skip(1).Any(s => s.StartsWith('.'));

    private Task<IReadOnlyDictionary<string, PropertyType>> TypesAsync(string vault, CancellationToken ct) => DeclaredTypesAsync(notes, vault, ct);

    /// <summary>The types the vault's .obsidian/types.json declares; none when it has none, it isn't text, or it is larger
    /// than <see cref="PropertyTypes.MaxFileBytes"/> (<c>query check</c> tells).</summary>
    public static async Task<IReadOnlyDictionary<string, PropertyType>> DeclaredTypesAsync(INoteReader notes, string vault, CancellationToken ct)
    {
        var path = VaultPath.Root.Child(vault).Child(".obsidian").Child("types.json");
        if (await StoreAttachments.GetAsync(notes, path, ct) is not { Current: var state } || state.MediaType != AttachmentFormat.TextMediaType
            || state.Size > PropertyTypes.MaxFileBytes) return PropertyTypes.None;
        return await StoreAttachments.ReadBytesAsync(notes, path, state, ct) is { } bytes ? PropertyTypes.Read(StoreAttachments.Text(bytes)) : PropertyTypes.None;
    }

    private async Task<DateTime> LocalNowAsync(CancellationToken ct) =>
        TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(now(), DateTimeKind.Utc), await zone.ZoneAsync(ct));

    // The path inside the vault, as Obsidian's file.path gives it.
    private static string InVault(VaultPath path) => string.Join('/', path.Segments.Skip(1));

    private static string Title(VaultPath path, QueryNote note) =>
        Lines.Split(note.Content).FirstOrDefault(l => l.StartsWith("# ", StringComparison.Ordinal)) is { } heading && !Query.IsBaseFile(path.Value)
            ? heading[2..].Trim()
            : Path.GetFileNameWithoutExtension(path.Name);

    // The first sentence of the note's prose: its first paragraph that is neither a heading nor code, cut after the
    // first full stop, question or exclamation mark followed by a space, and kept short.
    private static string? Sentence(QueryNote note)
    {
        var lines = Lines.Split(note.Content);
        var paragraph = new List<string>();
        var fenced = false;
        foreach (var line in lines.Skip(Outline.FrontmatterEnd(lines)))
        {
            var text = line.Trim();
            if (text.StartsWith("```", StringComparison.Ordinal) || text.StartsWith("~~~", StringComparison.Ordinal))
            {
                if (paragraph.Count > 0) break;
                fenced = !fenced;
                continue;
            }

            if (fenced || text.StartsWith('#')) continue;
            if (text.Length == 0)
            {
                if (paragraph.Count > 0) break;
                continue;
            }

            paragraph.Add(text);
        }

        if (paragraph.Count == 0) return null;
        var prose = string.Join(' ', paragraph);
        var end = SentenceEnd().Match(prose);
        return Clip(end.Success ? prose[..(end.Index + 1)] : prose);
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"[.!?](?=\s)")]
    private static partial System.Text.RegularExpressions.Regex SentenceEnd();

    internal static string Short(QueryParam p) =>
        $"{p.Name}: {Query.Name(p.Type)}" + (p.Required ? ", required" : p.Default is not null ? $", default {Evaluator.Display(p.Default)}" : "");

    internal static string Long(QueryParam p) =>
        Short(p) + (p.Options.Count > 0 ? $", one of {string.Join(", ", p.Options)}" : "") + (Query.Range(p) is { } r ? $", {r}" : "") + (p.Description is { } d ? $". {d}" : "");

    private static string Says(QueryError e) => Says(e.Code, e.Message, e.Expression, e.Position);

    // On one line, as each of query check's lines is: a YAML expression can span several. The expression keeps its length,
    // so the position still points into it.
    private static string Says(string code, string message, string? expression, int position) =>
        code + (expression is { } x ? $" in '{OneLine(x)}' at {position.ToString(CultureInfo.InvariantCulture)}" : "") + $": {Clip(message)}";

    // A message can quote a note's text (Unable to parse "…" as a number): on one line, so it can't make lines of the
    // table, and short, so a long property can't push the table past the output limit.
    private static string Clip(string message)
    {
        var line = message.ReplaceLineEndings(" ");
        return line.Length <= 200 ? line : line[..199] + "…";
    }

    private static string OneLine(string text) => string.Create(text.Length, text, (span, t) =>
    {
        for (var i = 0; i < t.Length; i++) span[i] = t[i] is '\r' or '\n' or '\f' or '\u0085' or '\u2028' or '\u2029' ? ' ' : t[i];
    });

    private static ShellResult Failed(VaultPath path, QueryError e) => ShellResult.Error($"query: {path.Value}: {Says(e)}");

    private static string Row(IEnumerable<string> cells) => "| " + string.Join(" | ", cells.Select(c => c.Replace("|", "\\|").ReplaceLineEndings(" "))) + " |";
}
