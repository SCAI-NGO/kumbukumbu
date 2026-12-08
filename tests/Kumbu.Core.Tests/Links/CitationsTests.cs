// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tests.Links;

public class CitationsTests
{
    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    [Theory]
    [InlineData("smith2024")]
    [InlineData("Smith_2024a")]
    [InlineData("_x")]
    [InlineData("2024smith")]
    [InlineData("doi:10.1000/182")]
    [InlineData("a-b.c")]
    public void Takes_pandoc_keys(string key) => Assert.True(Citations.IsKey(key));

    [Theory]
    [InlineData("")]
    [InlineData("-smith")]
    [InlineData("smith.")]
    [InlineData("smith 2024")]
    [InlineData("smith;doe")]
    [InlineData("smith]")]
    [InlineData("@smith")]
    public void Refuses_what_is_no_key(string key) => Assert.False(Citations.IsKey(key));

    [Fact]
    public void A_key_is_at_most_200_characters()
    {
        Assert.True(Citations.IsKey(new string('k', 200)));
        Assert.False(Citations.IsKey(new string('k', 201)));
    }

    [Fact]
    public void Finds_the_notes_by_citekey_or_by_name()
    {
        Note[] notes =
        [
            new(P("/Work/Literature/Smith 2024.md"), "---\ncitekey: smith2024\n---\n# Smith\n"),
            new(P("/Work/@smith2024.md"), "# Also Smith\n"),
            new(P("/Work/Draft.md"), "See [@smith2024].\n"),
            new(P("/Work/Other.md"), "---\ncitekey: doe2020\n---\n"),
            new(P("/Work/_archive/Old Smith.md"), "---\ncitekey: smith2024\n---\n"),
            new(P("/Home/Smith.md"), "---\ncitekey: smith2024\n---\n"),
        ];

        Assert.Equal([P("/Work/@smith2024.md"), P("/Work/Literature/Smith 2024.md")], Citations.NotesWith(notes, "Work", "smith2024"));
    }

    [Theory]
    [InlineData("---\ncitekey: SMITH2024\n---\n")]
    [InlineData("---\ncitekey: \" smith2024 \"\n---\n")]
    public void The_citekey_matches_ignoring_case_and_surrounding_space(string content) =>
        Assert.Equal([P("/Work/Smith.md")], Citations.NotesWith([new(P("/Work/Smith.md"), content)], "Work", "smith2024"));

    [Theory]
    [InlineData("---\ncitekey: [smith2024]\n---\n")]
    [InlineData("---\nCitekey: smith2024\n---\n")]
    [InlineData("---\nnested:\n  citekey: smith2024\n---\n")]
    [InlineData("citekey: smith2024\n")]
    [InlineData("---\ncitekey: [unclosed\n---\n")]
    public void Only_a_top_level_citekey_text_counts(string content) =>
        Assert.Empty(Citations.NotesWith([new(P("/Work/Smith.md"), content)], "Work", "smith2024"));
}
