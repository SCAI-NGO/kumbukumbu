// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Ai;

namespace Kumbu.Core.Tests.Ai;

public class GlossaryTests
{
    [Fact]
    public void Reads_a_table_and_skips_its_header()
    {
        var entries = Glossary.ParseTerms("# Glossary\n\n| Term | What it is |\n|---|---|\n| Kumbu² | note-taking app |\n| Ines Varga | volunteer coordinator |\n", out var problem);

        Assert.Null(problem);
        Assert.Equal([new GlossaryTerm("Kumbu²", "note-taking app"), new GlossaryTerm("Ines Varga", "volunteer coordinator")], entries);
    }

    [Theory]
    [InlineData("- **Kumbu²**: note-taking app")]
    [InlineData("- Kumbu² — note-taking app")]
    [InlineData("* Kumbu² - note-taking app")]
    public void Reads_a_list_leniently(string line)
    {
        var entries = Glossary.ParseTerms(line, out _);

        Assert.Equal([new GlossaryTerm("Kumbu²", "note-taking app")], entries);
    }

    [Fact]
    public void Terms_and_notes_longer_than_a_personal_glossarys_are_left_out()
    {
        var entries = Glossary.ParseTerms(
            $"| Term | What it is |\n|---|---|\n| {new string('t', 101)} | x |\n| Long | {new string('n', 201)} |\n| {new string('t', 100)} | {new string('n', 200)} |\n", out _);

        Assert.Equal([new GlossaryTerm(new string('t', 100), new string('n', 200))], entries);
    }

    [Fact]
    public void Translation_rows_with_an_overlong_term_or_entry_are_left_out()
    {
        var table = Glossary.ParseTranslations(
            $"| Term | English |\n|---|---|\n| {new string('t', 101)} | x |\n| Long | {new string('e', 201)} |\n| Zeitwarp | Timewarp |\n", out _);

        Assert.Equal(["Zeitwarp"], table.Rows.Select(r => r.Term));
    }

    [Fact]
    public void A_list_item_without_a_description_is_a_bare_term()
    {
        Assert.Equal([new GlossaryTerm("Zeitwarp", "")], Glossary.ParseTerms("- Zeitwarp", out _));
    }

    [Fact]
    public void Text_without_terms_is_a_problem()
    {
        Assert.Empty(Glossary.ParseTerms("Just some prose.", out var problem));
        Assert.NotNull(problem);
    }

    [Fact]
    public void The_frontmatter_is_not_read_as_terms()
    {
        Assert.Equal([new GlossaryTerm("A", "b")], Glossary.ParseTerms("---\nglossary: true\n---\n- A: b", out _));
    }

    [Fact]
    public void Over_long_terms_are_left_out_and_said_so()
    {
        var terms = Glossary.ParseTerms($"- Kumbu²: app\n- {new string('t', Glossary.MaxTerm + 1)}\n- Zeitwarp: {new string('n', Glossary.MaxNote + 1)}\n", out var problem);

        Assert.Equal([new GlossaryTerm("Kumbu²", "app")], terms);
        Assert.Equal($"2 terms are left out: a term is at most {Glossary.MaxTerm} characters, its note at most {Glossary.MaxNote}.", problem);
    }

    [Fact]
    public void Over_long_fixed_translations_are_left_out_and_said_so()
    {
        var table = Glossary.ParseTranslations($"| Term | English |\n|---|---|\n| Zeitwarp | Timewarp |\n| Lang | {new string('e', Glossary.MaxNote + 1)} |\n", out var problem);

        Assert.Equal("Zeitwarp", Assert.Single(table.Rows).Term);
        Assert.Equal($"1 row is left out: a term is at most {Glossary.MaxTerm} characters, an entry at most {Glossary.MaxNote}.", problem);
    }

    [Fact]
    public void Merge_lets_the_vault_win_and_caps_the_terms()
    {
        var vault = new[] { new GlossaryTerm("Kumbu²", "the vault's") };
        var personal = new[] { new GlossaryTerm("kumbu²", "mine"), new GlossaryTerm("Tidesson", "studio") };

        var merged = Glossary.Merge(vault, personal, 300);

        Assert.Equal([new GlossaryTerm("Kumbu²", "the vault's"), new GlossaryTerm("Tidesson", "studio")], merged);
        Assert.Equal(2, Glossary.Merge(Enumerable.Range(0, 5).Select(i => new GlossaryTerm($"t{i}", "")).ToList(), [], 2).Count);
    }

    [Fact]
    public void Reads_fixed_translations_with_never_translated_rows()
    {
        var table = Glossary.ParseTranslations(
            "| Term | English | Deutsch | Wiener Dialekt |\n|---|---|---|---|\n| freak rotwelsch | | | |\n| Zeitwarp | Timewarp | | |\n", out var problem);

        Assert.Null(problem);
        Assert.Equal(["English", "Deutsch", "Wiener Dialekt"], table.Targets);
        Assert.Equal(2, table.Rows.Count);
        Assert.True(table.Rows[0].Never);
        Assert.Equal("Timewarp", table.Rows[1].For(table.Column("English")));
        Assert.Null(table.Rows[1].For(table.Column("Deutsch")));
    }

    [Theory]
    [InlineData("English", "Timewarp")]
    [InlineData("english", "Timewarp")]
    [InlineData("en", "Timewarp")]
    [InlineData("Deutsch", null)]
    public void A_target_matches_a_column_by_name_or_code(string target, string? expected)
    {
        var table = Glossary.ParseTranslations("| Term | English | Deutsch |\n|---|---|---|\n| Zeitwarp | Timewarp | |\n", out _);

        Assert.Equal(expected, table.Rows[0].For(table.Column(target)));
    }
}
