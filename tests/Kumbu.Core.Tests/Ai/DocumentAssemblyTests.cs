// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Ai;

namespace Kumbu.Core.Tests.Ai;

/// <summary>Notes from what a model wrote of a PDF's pages (understanding documents spec §3).</summary>
public sealed class DocumentAssemblyTests
{
    private const string Source = "Source: [Pump.pdf](/Pump.pdf), pages 1–9";

    [Theory]
    [InlineData("```markdown\n# A\n\ntext\n```", "# A\n\ntext")]
    [InlineData("```\n# A\n\ntext\n```", "# A\n\ntext")]
    [InlineData("```\nint x;\n```", "```\nint x;\n```")]
    [InlineData("```md\ntext\n```\n\nafter", "```md\ntext\n```\n\nafter")]
    [InlineData("  text  ", "text")]
    [InlineData("", "")]
    public void A_fence_around_the_whole_answer_goes(string answer, string expected) => Assert.Equal(expected, DocumentAssembly.Clean(answer, []));

    [Fact]
    public void Open_headings_repeated_at_the_start_go_and_the_same_heading_further_down_stays()
    {
        Assert.Equal("more\n\n## Notes", DocumentAssembly.Clean("# Safety\n\n## Notes\n\nmore\n\n## Notes", ["# Safety", "## Notes"]));
        Assert.Equal("more", DocumentAssembly.Clean("## Notes\nmore", ["# Safety", "## Notes"]));
    }

    [Theory]
    [InlineData("the pump is", "switched off.", "the pump is switched off.")]
    [InlineData("the instal-", "lation begins", "the installation begins")]
    [InlineData("It ends.", "a new one", "It ends.\n\na new one")]
    [InlineData("the pump is", "Next", "the pump is\n\nNext")]
    [InlineData("# The pump", "is off", "# The pump\n\nis off")]
    [InlineData("> quoted", "is off", "> quoted\n\nis off")]
    [InlineData("- valve and", "seal", "- valve and seal")]
    [InlineData("```\ncode", "more\n```", "```\ncode\nmore\n```")]
    [InlineData("| A | B |\n|---|---|\n| 1 | 2 |", "| 3 | 4 |", "| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |")]
    [InlineData("| A | B |\n|---|---|\n| 1 | 2 |", "| A | B |\n|---|---|\n| 3 | 4 |", "| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |")]
    [InlineData("a", "", "a")]
    public void Parts_join_where_a_sentence_word_or_table_was_broken(string first, string second, string expected) =>
        Assert.Equal(expected, DocumentAssembly.Join([first, second]));

    [Fact]
    public void Open_headings_are_those_at_the_end_outside_code_also_where_the_code_began_before()
    {
        var text = new DocumentText();
        text.Add("# A\n## X\n# B\n### D\n```\n# not one");
        text.Add("# nor this\n```\n#### E");

        Assert.Equal(["# B", "### D", "#### E"], text.OpenHeadings);
    }

    [Fact]
    public void The_tail_begins_at_a_line_and_never_inside_a_character()
    {
        static string Tail(string part)
        {
            var text = new DocumentText();
            text.Add(part);
            return text.Tail;
        }

        Assert.Equal("short", Tail("short"));
        Assert.Equal(new string('b', 500), Tail(new string('a', 500) + "\n" + new string('b', 500)));
        Assert.False(char.IsLowSurrogate(Tail(string.Concat(Enumerable.Repeat("\U0001F41D", 400)) + "x")[0]));
    }

    [Fact]
    public void A_table_over_three_parts_has_its_header_once() =>
        Assert.Equal(
            "| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |",
            DocumentAssembly.Join(["| A | B |\n|---|---|\n| 1 | 2 |", "| 3 | 4 |", "| A | B |\n|---|---|\n| 5 | 6 |"]));

    [Fact]
    public void What_would_hide_the_rest_as_a_comment_is_escaped_outside_fenced_code() =>
        Assert.Equal(
            "50 \\%\\% of <\\!-- it, a `` \\%\\% ` b\n\n```\n%% init <!-- x\n%% more\n```",
            DocumentAssembly.Join(["50 %% of <!-- it, a `` %% ` b", "```\n%% init <!-- x", "%% more\n```"]));

    private const string Book = """
        # Pump manual

        By the maker.

        ## 1 Safety

        Wait.

        ### Gas

        FIGURE p2-1
        > [!described] Bottle
        > Red.

        ## 2. **Use** & care: A/B

        FIGURE p9-9
        Turn.

        ```
        ## not a chapter
        ```
        """;

    private static string? Known(string id) => id == "p2-1" ? "![](/images/a.png)" : null;

    [Fact]
    public void A_folder_has_an_overview_and_a_note_per_chapter_with_its_headings_moved_up()
    {
        var notes = DocumentAssembly.Folder(Book, "Pump: manual", Source, n => $"/P/{n}.md", Known)!;

        Assert.Equal(3, notes.Count);
        Assert.DoesNotContain(':', notes[0].Name);
        Assert.StartsWith(Source + "\n\n# Pump manual\n\nBy the maker.\n", notes[0].Text);
        Assert.Contains("\n- [1 Safety](/P/01 Safety.md)\n- [2. Use & care: A/B](/P/02 ", notes[0].Text);
        Assert.Equal("01 Safety", notes[1].Name);
        Assert.Equal(Source + "\n\n# 1 Safety\n\nWait.\n\n## Gas\n\n![](/images/a.png)\n\n> [!described] Bottle\n> Red.\n", notes[1].Text);
        Assert.StartsWith("02 Use", notes[2].Name);
        Assert.DoesNotContain('/', notes[2].Name);
        // A figure that isn't there leaves no line; code stays as it was.
        Assert.DoesNotContain("FIGURE", notes[2].Text);
        Assert.Contains("\n## not a chapter\n", notes[2].Text);
    }

    [Fact]
    public void One_note_holds_everything_under_its_source()
    {
        var note = DocumentAssembly.Note(Book, Source, Known);

        Assert.StartsWith(Source + "\n\n# Pump manual", note);
        Assert.Contains("## 1 Safety", note);
        Assert.Contains("![](/images/a.png)\n\n> [!described]", note);
        Assert.Equal(["p2-1", "p9-9"], DocumentAssembly.FiguresIn(Book));
    }

    [Theory]
    [InlineData("just text")]
    [InlineData("# One\n\ntext\n\n## Two")]
    [InlineData("")]
    public void Without_two_chapters_there_is_no_folder(string text)
    {
        Assert.Null(DocumentAssembly.Folder(text, "T", Source, n => n, _ => null));
    }

    [Fact]
    public void Chapters_of_the_same_name_or_none_and_a_very_long_one_still_have_names_of_their_own()
    {
        var text = "# Notes\na\n# Notes\nb\n# ***\nc\n# " + string.Concat(Enumerable.Repeat("long words ", 40)) + "\nd";

        var names = DocumentAssembly.Folder(text, "T", Source, n => n, _ => null)!.Select(n => n.Name).ToList();

        Assert.Equal(names.Count, names.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        Assert.All(names, n => Assert.InRange(n.Length, 1, 90));
    }

    [Fact]
    public void A_heading_above_the_chapters_that_comes_late_begins_a_note_too()
    {
        var notes = DocumentAssembly.Folder("## A\na\n## B\nb\n# Annex\nc", "T", Source, n => n, _ => null)!;

        Assert.Equal(["T", "01 A", "02 B", "03 Annex"], notes.Select(n => n.Name));
        Assert.Contains("# Annex\nc", notes[3].Text);
    }

    [Fact]
    public void A_page_goes_out_with_its_figures_and_text_inside_the_tag()
    {
        var page = PdfPrompt.Page("note-1", 3, 600, 800, [new DocumentFigure("p3-1", 3, 60, 400, 300, 200)], "Hello\n");

        Assert.Equal("<note-1>\nPage 3\nFigure p3-1: 10% from the left, 50% from the top, 50% wide, 25% high\nText:\nHello\n</note-1>", page);
        Assert.DoesNotContain("-before", PdfPrompt.System("note-1", [], ""));
        // The headings come from the PDF as well: data, inside the tag.
        Assert.EndsWith("<note-1-before>\n# A\n## B\n…\nend\n</note-1-before>", PdfPrompt.System("note-1", ["# A", "## B"], "end"));
    }

    [Fact]
    public void What_is_too_long_for_a_note_becomes_several_cut_at_a_heading_or_a_blank_line()
    {
        static string Lines(string word, int n) => string.Join("\n\n", Enumerable.Range(1, n).Select(i => $"{word} {i}"));
        IReadOnlyList<DraftNote> Split(string text) => DocumentAssembly.Folder(text, "T", Source, n => n, _ => null, maxNote: 200)!;

        var plain = Split(Lines("Paragraph", 40));
        var chapters = Split($"# A\n\n{Lines("alpha", 12)}\n\n## Late\n\n{Lines("beta", 12)}\n\n# B\n\nshort");

        Assert.Equal(Enumerable.Range(1, 40).Select(i => $"Paragraph {i}"), plain.Skip(1).SelectMany(n => n.Text.Split('\n')).Where(l => l.StartsWith("Paragraph", StringComparison.Ordinal)));
        Assert.All(plain.Skip(1), n => Assert.InRange(n.Text.Length, 20, 260));
        Assert.Equal(["T", "01 T", "02 T (2)"], plain.Take(3).Select(n => n.Name));
        Assert.Equal(["T", "01 A", "02 A (2)", "03 B"], chapters.Select(n => n.Name));
        Assert.Contains("\n\n## Late\n", chapters[2].Text);
        Assert.Null(DocumentAssembly.Note(new string('x', DocumentAssembly.MaxNote + 1), Source, _ => null));
        // Many pictures make a note long by their links.
        var figures = string.Join("\n\n", Enumerable.Range(1, 400).Select(i => $"FIGURE p{i}-1"));
        Assert.Null(DocumentAssembly.Note(figures, Source, _ => null));
        Assert.Equal(3, DocumentAssembly.Folder(figures, "T", Source, n => n, _ => null)!.Count);
    }
}
