// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Queries;

namespace Kumbu.Core.Tests.Queries;

// How a query note's base blocks are found; what a query gives is in the conformance cases.
public class QueryTests
{
    [Theory]
    [InlineData("```base\nviews:\n  - type: table\n    name: A\n```\n", "A")]
    [InlineData("~~~base\nviews:\n  - type: table\n    name: A\n~~~\n", "A")]
    [InlineData("```base\nviews:\n  - type: table\n    name: A\n", "A")]
    [InlineData("````md\n```base\nviews:\n  - type: table\n    name: B\n```\n````\n```base\nviews:\n  - type: table\n    name: A\n```\n", "A")]
    [InlineData("```base\nviews:\n  - type: table\n    name: A\n```\ntext\n```base\nviews:\n  - type: table\n    name: B\n```", "A,B")]
    public void Finds_the_base_blocks_at_the_top_level(string body, string views)
    {
        var query = Query.Read(Note("Q.md", "---\ntype: query\n---\n" + body));

        Assert.Equal(views, string.Join(",", query.ViewNames));
    }

    [Fact]
    public void A_code_block_of_another_language_is_no_base()
    {
        var e = Assert.Throws<QueryError>(() => Query.Read(Note("Q.md", "```yaml\nviews: []\n```\n")));

        Assert.Equal("no-base", e.Code);
    }

    [Fact]
    public void A_note_with_a_base_block_runs_without_the_marker_but_is_not_listed()
    {
        var query = Query.Read(Note("Q.md", "```base\nviews:\n  - type: table\n    name: A\n```\n"));

        Assert.False(query.IsMarked);
        Assert.True(Query.Read(Note("Q.md", "---\ntype: query\n---\n```base\n```\n")).IsMarked);
    }

    [Fact]
    public void Check_names_each_broken_view_and_each_warning_with_its_expression_and_position_and_needs_no_arguments()
    {
        var query = Query.Read(Note("Q.md", """
            ---
            type: query
            params:
              month:
                type: number
                required: true
            ---
            ```base
            formulas:
              loud: name.shout()
            views:
              - type: table
                name: Fine
                filters: birthday.month == this.month
              - type: table
                name: Loud
                order: [formula.loud]
              - type: table
                name: Broken
                filters: "a &"
            ```
            """));

        var problems = query.Check(new DateTime(2026, 1, 1));

        Assert.Equal(
            ["Loud warning unknown-method 'name.shout()' 4", "Broken syntax 'a &' 2"],
            problems.Select(p => p.Error is { } e ? $"{p.View} {e.Code} '{e.Expression}' {e.Position}" : string.Join(", ", p.Warnings.Select(w => $"{p.View} warning {w.Code} '{w.Expression}' {w.Position}"))));
    }

    private const string Ranked = "---\ntype: query\nparams:\n  topic:\n    type: text\nmeaning:\n  property: summary\n  text: topic\n---\n```base\n```\n";

    [Fact]
    public void A_run_with_meaning_and_no_vectors_is_unavailable_and_check_needs_none()
    {
        var query = Query.Read(Note("Q.md", Ranked));
        var arguments = new Dictionary<string, IReadOnlyList<string>> { ["topic"] = ["offline sync"] };

        var e = Assert.Throws<QueryError>(() => query.Run(null, arguments, [], new DateTime(2026, 1, 1), TestContext.Current.CancellationToken));

        Assert.Equal("meaning-unavailable", e.Code);
        Assert.Equal(new QueryMeaning("summary", "topic", null, null, "closeness"), query.Meaning);
        Assert.Equal("offline sync", query.MeaningText(arguments));
        Assert.Empty(query.Check(new DateTime(2026, 1, 1)));
    }

    [Theory]
    [InlineData("abstract")]
    [InlineData("Gist of it")]
    public void Meaning_reads_any_property_a_vault_may_list_as_semantic(string property)
    {
        var query = Query.Read(Note("Q.md", Ranked.Replace("property: summary", $"property: {property}")));

        Assert.Equal(property, query.Meaning!.Property);
    }

    [Theory]
    [InlineData("tags")]
    [InlineData("aliases")]
    [InlineData("cssclasses")]
    public void Meaning_refuses_the_lists_obsidian_keeps(string property)
    {
        var e = Assert.Throws<QueryError>(() => Query.Read(Note("Q.md", Ranked.Replace("property: summary", $"property: {property}"))));

        Assert.Equal("meaning", e.Code);
        Assert.Contains($"'{property}'", e.Message);
    }

    [Fact]
    public void A_note_written_with_crlf_holds_its_base_block()
    {
        const string crlf = "a\r\n```base\r\nviews:\r\n  - type: table\r\n    name: A\r\n```\r\nb\r\n";

        Assert.Equal(["A"], Query.Read(Note("Q.md", crlf)).ViewNames);
    }

    private const string TwoBlocks = "```base\nviews:\n  - type: table\n    name: A\n  - type: table\n    name: B\n```\ntext\n```base\nfilters: file.name == \"b\"\n```\n";

    [Fact]
    public void A_block_runs_with_its_own_views_only()
    {
        var query = Query.Read(Note("Q.md", TwoBlocks));
        var second = query.Block(1);

        Assert.Equal(["A", "B"], query.Block(0).ViewNames);
        Assert.Empty(second.ViewNames);
        var result = second.Run(null, new Dictionary<string, IReadOnlyList<string>>(), [Note("a.md", ""), Note("b.md", "")], new DateTime(2026, 1, 1), TestContext.Current.CancellationToken);
        Assert.Equal("Table", result.View);
        Assert.Equal(["b.md"], result.Rows.Select(r => r.Note.Path));
    }

    [Theory]
    [InlineData(2)]
    [InlineData(-1)]
    public void A_block_the_note_hasnt_is_unknown_view(int index)
    {
        var e = Assert.Throws<QueryError>(() => Query.Read(Note("Q.md", TwoBlocks)).Block(index));

        Assert.Equal("unknown-view", e.Code);
    }

    private static QueryNote Note(string path, string content) => new(path, content, Properties.Read(content));
}
