// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Board;
using YamlDotNet.Core;
using YamlDotNet.RepresentationModel;

namespace Kumbu.Core.Queries;

/// <summary>One row of a result: the note and its cells, in the order of <see cref="QueryResult.Columns"/>.</summary>
public sealed record QueryRow(QueryNote Note, IReadOnlyList<Value> Cells);

/// <summary>A sort a screen asks for (queries UI plan §1): one column of the view as written in <c>order</c>, ASC or DESC,
/// in place of the view's own <c>sort</c> for one run.</summary>
public sealed record RunSort(string Column, string Direction);

/// <summary>One summary of a view: the column as written in <c>order</c>, the summary's name as the view names it, what it
/// gives, and how many of the column's values it leaves out (neither empty nor of the kind it takes, as a text is to Sum).</summary>
public sealed record QuerySummary(string Column, string Fn, Value Value, int Skipped);

/// <summary>One group of a view with <c>groupBy</c>: the property as written, the value its rows share, how many rows it
/// holds, and the view's summaries over the group's rows.</summary>
public sealed record QueryGroup(string Property, Value Value, int Count, IReadOnlyList<QuerySummary> Summaries);

/// <summary>What a view of a base gives: its name, its columns as written in <c>order</c>, its rows (by group, then by
/// sort), what its expressions name that doesn't exist, how many rows the filters let through before any cut
/// (<c>Total</c>), the view's own <c>limit</c> (null without one), its groups in order (null without <c>groupBy</c>;
/// their counts add up to the rows), and its summaries. A summary takes the rows the view's <c>limit</c> keeps, never
/// fewer for a screen's <c>rows</c>, so it doesn't change with how much of the view a screen shows.</summary>
public sealed record QueryResult(string View, IReadOnlyList<string> Columns, IReadOnlyList<QueryRow> Rows, IReadOnlyList<QueryWarning> Warnings, int Total, int? Limit, IReadOnlyList<QueryGroup>? Groups = null, IReadOnlyList<QuerySummary>? Summaries = null);

/// <summary>A base in Obsidian's format (a <c>.base</c> file, or a <c>```base</c> block of a query note): filters,
/// formulas and views with their columns, sort and limit. A view without a name or a filter group that isn't one makes the
/// whole base an error (as in Obsidian); any other fault is found when a view runs, so one broken view or formula
/// doesn't take the others down. The cases are in <c>tests/query-conformance/bases</c>.</summary>
public sealed partial class Base
{
    private const int MaxNodes = 10_000;

    private readonly YamlNode? root;
    private readonly YamlNode? filters;
    private readonly IReadOnlyDictionary<string, string> formulas;
    private readonly IReadOnlyList<YamlMappingNode> views;
    private readonly IReadOnlyDictionary<string, string> summaries;

    private Base(YamlNode? root, YamlNode? filters, IReadOnlyDictionary<string, string> formulas, IReadOnlyList<YamlMappingNode> views, IReadOnlyDictionary<string, string> summaries)
    {
        this.root = root;
        this.filters = filters;
        this.formulas = formulas;
        this.views = views;
        this.summaries = summaries;
    }

    /// <summary>Whether a text of the base holds <paramref name="word"/>, as YAML reads its values: what reads something
    /// costly for every row (a file's times) does so only when an expression could ask for it.</summary>
    public bool Mentions(string word)
    {
        var stack = new Stack<YamlNode>(root is null ? [] : [root]);
        while (stack.TryPop(out var node))
        {
            switch (node)
            {
                case YamlScalarNode s when s.Value?.Contains(word, StringComparison.Ordinal) == true:
                    return true;
                case YamlMappingNode m:
                    foreach (var (key, value) in m.Children) { stack.Push(key); stack.Push(value); }
                    break;
                case YamlSequenceNode q:
                    foreach (var item in q.Children) stack.Push(item);
                    break;
            }
        }

        return false;
    }

    public IReadOnlyList<string> ViewNames => views.Select(v => Scalar(v, "name")!).ToList();

    /// <summary>Reads a base; throws <see cref="QueryError"/> (code <c>base</c>) when it isn't one.</summary>
    public static Base Parse(string yaml)
    {
        YamlNode? root;
        if (YamlNesting.TooDeep(yaml, ExpressionParser.MaxDepth)) throw Invalid("The base is too large or nested too deeply.");
        try
        {
            var stream = new YamlStream();
            stream.Load(new StringReader(yaml));
            root = stream.Documents.FirstOrDefault()?.RootNode;
        }
        catch (YamlException e)
        {
            throw Invalid($"The base isn't valid YAML: {e.Message}");
        }

        if (root is null) return new Base(null, null, new Dictionary<string, string>(), [], new Dictionary<string, string>());
        if (root is not YamlMappingNode map) throw Invalid("The base is not a map of keys and values.");
        Budget(map);

        var formulas = Child(map, "formulas") switch
        {
            null => new Dictionary<string, string>(),
            YamlMappingNode f => f.Children.ToDictionary(e => Text(e.Key), e => Text(e.Value), StringComparer.Ordinal),
            _ => throw Invalid("formulas is not a map of names and expressions."),
        };
        // A base's own summaries, beside formulas: a name and a formula over values, which a view names as it does a built-in.
        var summaries = Child(map, "summaries") switch
        {
            null => new Dictionary<string, string>(),
            YamlMappingNode f => f.Children.ToDictionary(e => Text(e.Key), e => Text(e.Value), StringComparer.Ordinal),
            _ => throw Invalid("summaries is not a map of names and expressions."),
        };
        var views = Child(map, "views") switch
        {
            null => [],
            YamlSequenceNode v when v.Children.All(c => c is YamlMappingNode) => v.Children.Cast<YamlMappingNode>().ToList(),
            _ => throw Invalid("views is not a list of views."),
        };
        for (var i = 0; i < views.Count; i++)
        {
            if (Child(views[i], "name") is not YamlScalarNode { Value: { Length: > 0 } name } node || !IsText(node.Style, name)) throw Invalid($"Missing or invalid \"name\" in view {i + 1}");
        }

        if (Child(map, "filters") is { } all) CheckGroups(all, 0);
        foreach (var view in views)
        {
            if (Child(view, "filters") is { } own) CheckGroups(own, 0);
        }

        return new Base(map, Child(map, "filters"), formulas, views, summaries);
    }

    // A name is a text, as YAML reads it: one that is quoted, or plain and neither null, a boolean nor a number.
    private static bool IsText(ScalarStyle style, string value) =>
        style is not (ScalarStyle.Plain or ScalarStyle.Any) || !NotText().IsMatch(value);

    [GeneratedRegex(@"^(~|null|Null|NULL|true|True|TRUE|false|False|FALSE|[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?|0x[0-9a-fA-F]+|0o[0-7]+|[-+]?\.(inf|Inf|INF)|\.(nan|NaN|NAN))$")]
    private static partial Regex NotText();

    // A filter is an expression or a group of exactly one of and, or and not, whose items are filters, as Obsidian reads it.
    private static void CheckGroups(YamlNode node, int depth)
    {
        if (depth > ExpressionParser.MaxDepth) throw Invalid("The filters are nested too deeply.");
        if (node is YamlScalarNode) return;
        if (node is not YamlMappingNode { Children.Count: 1 } group
            || group.Children.Single() is not (YamlScalarNode { Value: "and" or "or" or "not" }, YamlSequenceNode items))
            throw Invalid("\"filters\" may only have one of an \"and\", \"or\", or \"not\" keys");
        foreach (var item in items.Children) CheckGroups(item, depth + 1);
    }

    /// <summary>Runs a view (by name; the first when null) over the notes; a cancelled token stops it at the next row.
    /// <paramref name="rows"/>, when given, replaces the view's <c>limit</c> for this run: how many rows a screen wants
    /// worked out (queries UI plan §1); <paramref name="sort"/> replaces the view's <c>sort</c>, and is the call error
    /// <c>unknown-column</c> for a column the view doesn't show.</summary>
    public QueryResult Run(string? viewName, IEnumerable<QueryNote> notes, QueryNote? self, DateTime now, CancellationToken ct = default, int? rows = null, RunSort? sort = null)
    {
        if (sort is not null && sort.Direction is not ("ASC" or "DESC"))
            throw new ArgumentException("The sort direction is neither ASC nor DESC.", nameof(sort));
        ArgumentOutOfRangeException.ThrowIfNegative(rows ?? 0, nameof(rows));
        var index = viewName is null ? 0 : ViewNames.ToList().IndexOf(viewName);
        if (index < 0) throw new QueryError("unknown-view", $"The base has no view '{viewName}'.", 0);
        var view = views.Count > 0 ? views[index] : null;
        var name = view is null ? "Table" : ViewNames[index];

        var evaluator = new Evaluator(formulas);
        var filter = new List<Func<Scope, bool?>>();
        if (filters is not null) filter.Add(Filter(filters, evaluator, 0));
        if (view is not null && Child(view, "filters") is { } own) filter.Add(Filter(own, evaluator, 0));

        var columns = view is not null && Child(view, "order") is YamlSequenceNode order ? order.Children.Select(Text).ToList() : ["file.name"];
        var cells = columns.Select(c => Column(c, evaluator)).ToList();
        var sortWarnings = new List<QueryWarning>();
        // A key without a direction sorts ascending, and the direction ignores case; Obsidian sorts nothing for either (finding 20).
        // A direction that is neither warns, and the key sorts ascending. Case is ASCII's only, in both engines: "deſc" is neither.
        var written = view is not null && Child(view, "sort") is YamlSequenceNode sortKeys
            ? sortKeys.Children.Select(k => k is YamlMappingNode m && Scalar(m, "property") is { } p
                    ? (Property: p, Direction: Scalar(m, "direction"))
                    : throw Invalid("A sort key needs a property."))
                .Select(k =>
                {
                    if (k.Direction is not null && !Ascii.EqualsIgnoreCase(k.Direction, "ASC") && !Ascii.EqualsIgnoreCase(k.Direction, "DESC"))
                        sortWarnings.Add(new QueryWarning("sort-direction", $"sort direction \"{k.Direction}\" is neither ASC nor DESC; sorting ascending", k.Property, 0));
                    return (Expr: Column(k.Property, evaluator), Descending: k.Direction is not null && Ascii.EqualsIgnoreCase(k.Direction, "DESC"));
                }).ToList()
            : [];
        // The screen sorts the rows the engine has, not the ones it sent: a run cut at 50 of 240 would sort the wrong 50.
        if (sort is not null && !columns.Contains(sort.Column))
            throw new QueryError("unknown-column", $"The view shows no column '{sort.Column}'.", 0);
        // groupBy: one property, its groups by value. A direction is read as a sort key's is.
        (string Property, Expr Expr, bool Descending)? groupBy = null;
        if (view is not null && Child(view, "groupBy") is { } groupNode)
        {
            if (groupNode is not YamlMappingNode g || Scalar(g, "property") is not { } property) throw Invalid("groupBy needs a property.");
            var direction = Scalar(g, "direction");
            if (direction is not null && !Ascii.EqualsIgnoreCase(direction, "ASC") && !Ascii.EqualsIgnoreCase(direction, "DESC"))
                sortWarnings.Add(new QueryWarning("sort-direction", $"groupBy direction \"{direction}\" is neither ASC nor DESC; grouping ascending", property, 0));
            groupBy = (property, Column(property, evaluator), direction is not null && Ascii.EqualsIgnoreCase(direction, "DESC"));
        }

        // A header sort by the grouped column orders the groups, and the rows keep the view's sort within them (spec 5.4).
        var byGroup = sort is not null && groupBy is { } grouped && sort.Column == grouped.Property;
        if (byGroup) groupBy = groupBy!.Value with { Descending = sort!.Direction == "DESC" };
        var keys = sort is null || byGroup ? written : [(Expr: cells[columns.IndexOf(sort.Column)], Descending: sort.Direction == "DESC")];
        int? limit = view is not null && Scalar(view, "limit") is { } l
            ? int.TryParse(l, out var n) && n >= 0 ? n : throw Invalid("limit is not a whole number.")
            : null;
        // The view's summaries: a column it shows and a summary of the base's or a built-in (the base's first); any other
        // warns, and is left out.
        var summaryWarnings = new List<QueryWarning>();
        var asked = new List<(int Index, Func<List<Value>, QuerySummary> Summary)>();
        var files = notes.ToList();
        var vault = new QueryVault(files);
        // A summary's formula reads values as a property of a note of its own, and this as the view's other expressions do.
        Scope SummaryScope(List<Value> values) =>
            new(new QueryNote("", "", new NoteProperties(new Dictionary<string, Value> { ["values"] = new ListValue(values) }, null)), self, now) { Vault = vault };
        switch (view is null ? null : Child(view, "summaries"))
        {
            case null: break;
            case YamlMappingNode summaryMap:
                foreach (var (k, v) in summaryMap.Children)
                {
                    var (column, fn) = (Text(k), Text(v));
                    var at = columns.IndexOf(column);
                    if (at < 0) summaryWarnings.Add(new QueryWarning("unknown-summary", $"The view shows no column '{column}' to summarise; its summary is left out.", column, 0));
                    else if (summaries.TryGetValue(fn, out var formula))
                    {
                        var expr = QueryError.In(formula, () => evaluator.Compile(formula));
                        asked.Add((at, values => new QuerySummary(column, fn, evaluator.Evaluate(expr, SummaryScope(values)), 0)));
                    }
                    else if (BuiltIns.TryGetValue(fn, out var builtIn))
                        asked.Add((at, values => new QuerySummary(column, fn, builtIn.Gives(values), values.Count(x => x is not NullValue && !builtIn.Takes(x)))));
                    else summaryWarnings.Add(new QueryWarning("unknown-summary", $"Kumbu² knows no summary '{fn}'; it is left out.", fn, 0));
                }

                break;
            default: throw Invalid("summaries is not a map of columns and summaries.");
        }

        var kept = files
            .OrderBy(note => note.Path, StringComparer.Ordinal)
            .Select(note =>
            {
                ct.ThrowIfCancellationRequested();
                return new Scope(note, self, now) { Vault = vault };
            })
            .Where(scope => filter.All(f => f(scope) == true))
            .Select(scope => (Scope: scope, Keys: keys.Select(k => evaluator.Evaluate(k.Expr, scope)).ToList()))
            .ToList();
        // A stable sort: ties keep the notes in path order.
        var sorted = keys.Count == 0 ? kept : kept.OrderBy(r => r, new KeyOrder(keys.Select(k => k.Descending).ToList())).ToList();

        // The limit cuts the sorted rows, and what it keeps is grouped (spec §0b item 2). Rows of one value make one group,
        // in the view's sort; the groups go by their value as a sort key does, those of values without an order
        // (checkboxes, lists) as their first rows came.
        // The summaries take the rows the view's limit keeps (and each group's of them), whatever a screen shows of them.
        var shown = sorted.Take(rows ?? limit ?? int.MaxValue).ToList();
        var summarised = sorted.Take(limit ?? int.MaxValue).ToList();
        List<QuerySummary> SummariesOf(List<(Scope Scope, List<Value> Keys)> of) =>
            asked.Select(a => a.Summary(of.Select(r => evaluator.Evaluate(cells[a.Index], r.Scope)).ToList())).ToList();
        List<QueryGroup>? groups = null;
        if (groupBy is { } by)
        {
            List<(string Key, Value Value, List<(Scope Scope, List<Value> Keys)> Rows)> BucketsOf(List<(Scope Scope, List<Value> Keys)> of)
            {
                var buckets = new List<(string Key, Value Value, List<(Scope Scope, List<Value> Keys)> Rows)>();
                var byKey = new Dictionary<string, int>(StringComparer.Ordinal);
                foreach (var r in of)
                {
                    var value = evaluator.Evaluate(by.Expr, r.Scope);
                    var key = Evaluator.UniqueKey(value);
                    if (byKey.TryGetValue(key, out var at)) buckets[at].Rows.Add(r);
                    else
                    {
                        byKey[key] = buckets.Count;
                        buckets.Add((key, value, [r]));
                    }
                }

                return buckets;
            }

            var ordered = BucketsOf(shown).OrderBy(b => (b.Rows[0].Scope, new List<Value> { b.Value }), new KeyOrder([by.Descending])).ToList();
            var whole = asked.Count == 0 ? [] : BucketsOf(summarised).ToDictionary(b => b.Key, b => b.Rows, StringComparer.Ordinal);
            groups = ordered.Select(b => new QueryGroup(by.Property, b.Value, b.Rows.Count, asked.Count == 0 ? [] : SummariesOf(whole[b.Key]))).ToList();
            shown = ordered.SelectMany(b => b.Rows).ToList();
        }

        var shownRows = shown
            .Select(r =>
            {
                ct.ThrowIfCancellationRequested();
                return new QueryRow(r.Scope.Note, cells.Select(c => evaluator.Evaluate(c, r.Scope)).ToList());
            })
            .ToList();
        var summaryResults = SummariesOf(summarised);
        return new QueryResult(name, columns, shownRows, [.. view is null ? [] : ViewWarnings(view), .. evaluator.Warnings, .. sortWarnings, .. summaryWarnings], kept.Count, limit, groups, summaryResults);
    }

    // Obsidian 1.15.1's summaries, each over a column's values: what it takes of them, and what it gives. The numeric ones
    // take the numbers (Average divides by them, ADR 0041), Checked and Unchecked the checkboxes, the others every value.
    // Their work is the cells', which the evaluator charges as it works them out (ADR 0040); a pass over them adds no more
    // than a cell costs. A base's own summaries go through the evaluator, which charges theirs.
    private static Value Hundredths(Value v) => v is NumberValue n ? new NumberValue(Math.Floor(n.Number * 100 + 0.5) / 100) : v;

    private static List<double> NumbersOf(List<Value> values) =>
        values.OfType<NumberValue>().Select(n => n.Number).Where(n => !double.IsNaN(n)).ToList();

    private static bool IsNumber(Value v) => v is NumberValue n && !double.IsNaN(n.Number);

    private static readonly Dictionary<string, (Func<Value, bool> Takes, Func<List<Value>, Value> Gives)> BuiltIns = new(StringComparer.Ordinal)
    {
        ["Average"] = (IsNumber, v => Hundredths(Evaluator.OfNumbers("mean", NumbersOf(v)))),
        ["Empty"] = (_ => true, v => new NumberValue(v.Count(x => x is NullValue))),
        ["Filled"] = (_ => true, v => new NumberValue(v.Count(x => x is not NullValue))),
        ["Max"] = (IsNumber, v => Evaluator.OfNumbers("max", NumbersOf(v))),
        ["Median"] = (IsNumber, v => Evaluator.OfNumbers("median", NumbersOf(v))),
        ["Min"] = (IsNumber, v => Evaluator.OfNumbers("min", NumbersOf(v))),
        ["Range"] = (IsNumber, v => NumbersOf(v) is { Count: > 0 } n ? new NumberValue(n.Max() - n.Min()) : NullValue.Instance),
        ["Stddev"] = (IsNumber, v => Hundredths(Evaluator.OfNumbers("stddev", NumbersOf(v)))),
        ["Sum"] = (IsNumber, v => Hundredths(Evaluator.OfNumbers("sum", NumbersOf(v)))),
        ["Unique"] = (_ => true, v => new NumberValue(v.Select(Evaluator.UniqueKey).Distinct(StringComparer.Ordinal).Count())),
        ["Checked"] = (x => x is BooleanValue, v => new NumberValue(v.Count(x => x is BooleanValue { Boolean: true }))),
        ["Unchecked"] = (x => x is BooleanValue, v => new NumberValue(v.Count(x => x is BooleanValue { Boolean: false }))),
    };

    // The keys a view may have in Obsidian 1.15.1: those of every view, then the options of Table (rowHeight), Cards, List
    // and Kanban (spec §0b item 6), and Kumbu²'s own <c>chart</c>, which the app draws (ADR 0063). Kumbu² shows a table
    // only, so a table's own option is ignored without a word, and another type's options go with that type's view-type
    // warning.
    private static readonly HashSet<string> ViewKeys =
    [
        "type", "name", "filters", "order", "sort", "limit", "groupBy", "summaries", "columnSize",
        "chart",
        "rowHeight",
        "cardSize", "image", "imageFit", "imageAspectRatio",
        "markers", "indentProperties", "separator",
        "columnWidth",
    ];

    private static readonly Dictionary<string, string> Later = new()
    {
        ["cards"] = "Cards view arrives in Kumbu² 1.0; shown as a table until then.",
        ["list"] = "List view arrives in a later Kumbu²; shown as a table until then.",
        ["kanban"] = "Kanban view arrives in a later Kumbu²; shown as a table until then.",
    };

    // What Kumbu² leaves out of a view it shows as a table: its type, if not a table, and the keys no view type has.
    private static List<QueryWarning> ViewWarnings(YamlMappingNode view)
    {
        var warnings = new List<QueryWarning>();
        if (Scalar(view, "type") is { } type && type != "table")
            warnings.Add(new QueryWarning("view-type", Later.TryGetValue(type, out var later) ? later : $"Kumbu² has no '{type}' view; shown as a table.", type, 0));
        foreach (var key in view.Children.Keys)
        {
            var name = (key as YamlScalarNode)?.Value ?? "";
            if (!ViewKeys.Contains(name)) warnings.Add(new QueryWarning("view-option", $"Kumbu² knows no view option '{name}'; it is ignored.", name, 0));
        }

        return warnings;
    }

    // A filter is an expression, or a group (Parse has checked its shape): and (all), or (one), not (none of its items). Null is an error, which
    // drops the row whatever the group, as && and || pass an error on; the items are read in order, as they read theirs.
    private static Func<Scope, bool?> Filter(YamlNode node, Evaluator evaluator, int depth)
    {
        if (depth > ExpressionParser.MaxDepth) throw Invalid("The filters are nested too deeply.");
        if (node is YamlScalarNode scalar)
        {
            var text = scalar.Value ?? "";
            var expr = QueryError.In(text, () => evaluator.Compile(text));
            return scope => evaluator.Evaluate(expr, scope) is var value and not ErrorValue ? Evaluator.Truthy(value) : null;
        }

        var (key, value) = ((YamlMappingNode)node).Children.Single();
        var kind = ((YamlScalarNode)key).Value;
        var parts = ((YamlSequenceNode)value).Children.Select(i => Filter(i, evaluator, depth + 1)).ToList();

        // and is settled by the first item that fails, or and not by the first that holds.
        var settles = kind != "and";
        return scope =>
        {
            foreach (var part in parts)
            {
                var holds = part(scope);
                if (holds is null) return null;
                if (holds == settles) return kind == "or";
            }

            return kind != "or";
        };
    }

    // file.x and formula.x are expressions; note.x and any other name are a property, so a name with spaces needs no quotes.
    private static Expr Column(string id, Evaluator evaluator) =>
        id.StartsWith("file.", StringComparison.Ordinal) || id.StartsWith("formula.", StringComparison.Ordinal)
            ? QueryError.In(id, () => evaluator.Compile(id))
            : new IndexExpr(new NameExpr("note", 0), new LiteralExpr(new TextValue(id.StartsWith("note.", StringComparison.Ordinal) ? id[5..] : id), 0), 0);

    /// <summary>Orders rows by their sort keys: within a type as <see cref="Evaluator.Compare"/> does, empty values and
    /// then errors last in either direction, values of different types by type.</summary>
    private sealed class KeyOrder(IReadOnlyList<bool> descending) : IComparer<(Scope Scope, List<Value> Keys)>
    {
        public int Compare((Scope Scope, List<Value> Keys) x, (Scope Scope, List<Value> Keys) y)
        {
            for (var i = 0; i < descending.Count; i++)
            {
                var (a, b) = (x.Keys[i], y.Keys[i]);
                if (Last(a) + Last(b) > 0)
                {
                    if (Last(a) == Last(b)) continue;
                    return Last(a).CompareTo(Last(b));
                }

                var order = Evaluator.Order(a, b);
                if (order != 0) return descending[i] ? -order : order;
            }

            return 0;
        }

        // Empty values go after the others, and errors after them, whichever the direction.
        private static int Last(Value v) => v switch
        {
            NullValue => 1,
            ErrorValue => 2,
            _ => 0,
        };
    }

    // Anchors can expand a few lines into millions of nodes; a base is anyone's input.
    private static void Budget(YamlNode root)
    {
        var count = 0;
        var stack = new Stack<(YamlNode Node, int Depth)>([(root, 0)]);
        while (stack.TryPop(out var item))
        {
            if (++count > MaxNodes || item.Depth > ExpressionParser.MaxDepth) throw Invalid("The base is too large or nested too deeply.");
            var children = item.Node switch
            {
                YamlMappingNode m => m.Children.SelectMany(c => new[] { c.Key, c.Value }),
                YamlSequenceNode s => s.Children,
                _ => [],
            };
            foreach (var child in children) stack.Push((child, item.Depth + 1));
        }
    }

    private static YamlNode? Child(YamlMappingNode map, string key) => map.Children.TryGetValue(key, out var node) ? node : null;

    private static string? Scalar(YamlMappingNode map, string key) => Child(map, key) is YamlScalarNode s ? s.Value : null;

    private static string Text(YamlNode node) => node is YamlScalarNode s ? s.Value ?? "" : throw Invalid("Expected a text, found a list or a map.");

    private static QueryError Invalid(string message) => new("base", message, 0);
}
