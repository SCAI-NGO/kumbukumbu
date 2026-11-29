// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using YamlDotNet.Core;
using YamlDotNet.RepresentationModel;

namespace Kumbu.Core.Queries;

/// <summary>One row of a result: the note and its cells, in the order of <see cref="QueryResult.Columns"/>.</summary>
public sealed record QueryRow(QueryNote Note, IReadOnlyList<Value> Cells);

/// <summary>A sort a screen asks for (queries UI plan §1): one column of the view as written in <c>order</c>, ASC or DESC,
/// in place of the view's own <c>sort</c> for one run.</summary>
public sealed record RunSort(string Column, string Direction);

/// <summary>One group of a view with <c>groupBy</c>: the property as written, the value its rows share, and how many rows
/// it holds.</summary>
public sealed record QueryGroup(string Property, Value Value, int Count);

/// <summary>What a view of a base gives: its name, its columns as written in <c>order</c>, its rows (by group, then by
/// sort), what its expressions name that doesn't exist, how many rows the filters let through before any cut
/// (<c>Total</c>), the view's own <c>limit</c> (null without one), and its groups in order (null without
/// <c>groupBy</c>; their counts add up to the rows).</summary>
public sealed record QueryResult(string View, IReadOnlyList<string> Columns, IReadOnlyList<QueryRow> Rows, IReadOnlyList<QueryWarning> Warnings, int Total, int? Limit, IReadOnlyList<QueryGroup>? Groups = null);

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

    private Base(YamlNode? root, YamlNode? filters, IReadOnlyDictionary<string, string> formulas, IReadOnlyList<YamlMappingNode> views)
    {
        this.root = root;
        this.filters = filters;
        this.formulas = formulas;
        this.views = views;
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

        if (root is null) return new Base(null, null, new Dictionary<string, string>(), []);
        if (root is not YamlMappingNode map) throw Invalid("The base is not a map of keys and values.");
        Budget(map);

        var formulas = Child(map, "formulas") switch
        {
            null => new Dictionary<string, string>(),
            YamlMappingNode f => f.Children.ToDictionary(e => Text(e.Key), e => Text(e.Value), StringComparer.Ordinal),
            _ => throw Invalid("formulas is not a map of names and expressions."),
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

        return new Base(map, Child(map, "filters"), formulas, views);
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

        var files = notes.ToList();
        var vault = new QueryVault(files);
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
        var shown = sorted.Take(rows ?? limit ?? int.MaxValue).ToList();
        List<QueryGroup>? groups = null;
        if (groupBy is { } by)
        {
            var buckets = new List<(Value Value, List<(Scope Scope, List<Value> Keys)> Rows)>();
            var byKey = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var r in shown)
            {
                var value = evaluator.Evaluate(by.Expr, r.Scope);
                var key = Evaluator.UniqueKey(value);
                if (byKey.TryGetValue(key, out var at)) buckets[at].Rows.Add(r);
                else
                {
                    byKey[key] = buckets.Count;
                    buckets.Add((value, [r]));
                }
            }

            var ordered = buckets.OrderBy(b => (b.Rows[0].Scope, new List<Value> { b.Value }), new KeyOrder([by.Descending])).ToList();
            groups = ordered.Select(b => new QueryGroup(by.Property, b.Value, b.Rows.Count)).ToList();
            shown = ordered.SelectMany(b => b.Rows).ToList();
        }

        return new QueryResult(name, columns, shown
            .Select(r =>
            {
                ct.ThrowIfCancellationRequested();
                return new QueryRow(r.Scope.Note, cells.Select(c => evaluator.Evaluate(c, r.Scope)).ToList());
            })
            .ToList(), [.. view is null ? [] : ViewWarnings(view), .. evaluator.Warnings, .. sortWarnings], kept.Count, limit, groups);
    }

    // The keys a view may have in Obsidian 1.15.1: those of every view, then the options of Table (rowHeight), Cards, List
    // and Kanban (spec §0b item 6). Kumbu² shows a table only, so a table's own option is ignored without a word, and
    // another type's options go with that type's view-type warning.
    private static readonly HashSet<string> ViewKeys =
    [
        "type", "name", "filters", "order", "sort", "limit", "groupBy", "summaries", "columnSize",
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
