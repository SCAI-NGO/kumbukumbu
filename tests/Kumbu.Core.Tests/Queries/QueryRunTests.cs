// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Core.Queries;

namespace Kumbu.Core.Tests.Queries;

/// <summary>The cells and the cut that the conformance case a-run-as-the-app-receives-it.yaml can't write in its notation.</summary>
public class QueryRunTests
{
    private static readonly DateTime Now = new(2026, 1, 1, 12, 0, 0);
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private static string Json(Value value) => JsonSerializer.Serialize(Cell.Of(value, _ => false), Web);

    private static QueryNote Note(string path) => new(path, "", Properties.Read("", PropertyTypes.None));

    [Fact]
    public void NaN_and_the_infinities_are_written_as_JavaScript_writes_them()
    {
        Assert.Equal("""{"t":"number","v":"NaN"}""", Json(new NumberValue(double.NaN)));
        Assert.Equal("""{"t":"number","v":"-Infinity"}""", Json(new NumberValue(double.NegativeInfinity)));
    }

    [Fact]
    public void A_regex_is_written_as_JavaScript_writes_it() =>
        Assert.Equal("/a+/i", JsonNode.Parse(Json(new RegexValue(new Regex("a+"), false, "/a+/i", null, 2)))!["v"]!.GetValue<string>());

    [Fact]
    public void This_is_written_as_its_file() =>
        Assert.Equal("""{"t":"file","path":"People/Ann.md"}""", Json(new NoteRefValue(Note("People/Ann.md"))));

    [Fact]
    public void A_moment_keeps_its_fraction_only_when_it_has_one() =>
        Assert.Equal("""{"t":"date","v":"2026-11-03T14:30:00.5","time":true}""", Json(new DateValue(new DateTime(2026, 11, 3, 14, 30, 0, 500), true)));

    private readonly IReadOnlyList<QueryNote> _notes = new[] { "a.md", "b.md", "c.md", "d.md" }.Select(Note).ToList();
    private readonly Base _base = Base.Parse("views:\n  - type: table\n    name: Two\n    limit: 2\n");

    [Fact]
    public void Rows_replace_the_view_s_limit_in_either_direction_and_leave_the_total_alone()
    {
        Assert.Equal(2, _base.Run(null, _notes, null, Now, TestContext.Current.CancellationToken).Rows.Count);
        Assert.Single(_base.Run(null, _notes, null, Now, TestContext.Current.CancellationToken, rows: 1).Rows);
        var all = _base.Run(null, _notes, null, Now, TestContext.Current.CancellationToken, rows: 10);
        Assert.Equal((4, 4, (int?)2), (all.Rows.Count, all.Total, all.Limit));
    }

    [Fact]
    public void Rows_below_zero_are_refused() =>
        Assert.Throws<ArgumentOutOfRangeException>(() => _base.Run(null, _notes, null, Now, TestContext.Current.CancellationToken, rows: -1));

    [Fact]
    public void The_one_table_of_a_base_without_views_is_named()
    {
        var run = QueryRun.From(Base.Parse("").Run(null, _notes, null, Now, TestContext.Current.CancellationToken), [], _ => false);
        Assert.Equal("Table", run.View);
        Assert.Equal(["Table"], run.Views);
        Assert.Null(run.Limit);
    }

    private static readonly QueryNote[] Numbered =
        [.. new[] { ("a.md", "---\nn: 2\n---\n"), ("b.md", "---\nn: 1\n---\n"), ("c.md", ""), ("d.md", "---\nn: 3\n---\n") }
            .Select(n => new QueryNote(n.Item1, n.Item2, Properties.Read(n.Item2, PropertyTypes.None)))];

    private static readonly Base Sorted = Base.Parse("views:\n  - type: table\n    name: T\n    limit: 2\n    order: [file.name, n]\n    sort:\n      - property: file.name\n        direction: DESC\n");

    private static IEnumerable<string> Paths(RunSort? sort, int? rows = null) =>
        Sorted.Run(null, Numbered, null, Now, TestContext.Current.CancellationToken, rows, sort).Rows.Select(r => r.Note.Path);

    [Fact]
    public void A_sort_replaces_the_views_before_the_cut_with_empties_last_in_either_direction()
    {
        Assert.Equal(["d.md", "c.md"], Paths(null));
        Assert.Equal(["b.md", "a.md"], Paths(new RunSort("n", "ASC")));
        Assert.Equal(["d.md", "a.md", "b.md", "c.md"], Paths(new RunSort("n", "DESC"), 10));
        Assert.Equal(["b.md", "a.md", "d.md", "c.md"], Paths(new RunSort("n", "ASC"), 10));
    }

    [Fact]
    public void A_sort_by_a_column_the_view_doesnt_show_is_unknown_column() =>
        Assert.Equal("unknown-column", Assert.Throws<QueryError>(() => Paths(new RunSort("file.path", "ASC")).ToList()).Code);

    [Fact]
    public void A_sort_direction_other_than_asc_or_desc_is_refused() =>
        Assert.Throws<ArgumentException>(() => Paths(new RunSort("n", "desc")).ToList());

    private static readonly QueryNote[] Grouped =
        [.. new[] { ("a.md", "---\ns: x\nn: 2\n---\n"), ("b.md", "---\ns: y\nn: 1\n---\n"), ("c.md", "---\ns: x\nn: 1\n---\n") }
            .Select(n => new QueryNote(n.Item1, n.Item2, Properties.Read(n.Item2, PropertyTypes.None)))];

    private static (string Groups, string Rows) GroupedBy(RunSort sort)
    {
        var result = Base.Parse("views:\n  - type: table\n    name: T\n    groupBy: { property: s }\n    order: [file.name, s, n]\n")
            .Run(null, Grouped, null, Now, TestContext.Current.CancellationToken, sort: sort);
        return (string.Join(",", result.Groups!.Select(g => ((TextValue)g.Value).Text)), string.Join(",", result.Rows.Select(r => r.Note.Path)));
    }

    [Fact]
    public void A_sort_by_the_grouped_column_orders_the_groups_and_the_rows_keep_the_views_sort() =>
        Assert.Equal(("y,x", "b.md,a.md,c.md"), GroupedBy(new RunSort("s", "DESC")));

    [Fact]
    public void A_sort_by_another_column_sorts_the_rows_within_the_groups() =>
        Assert.Equal(("x,y", "c.md,a.md,b.md"), GroupedBy(new RunSort("n", "ASC")));
}
