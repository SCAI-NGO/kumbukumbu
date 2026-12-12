// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;

namespace Kumbu.Core.Tests.Sh;

/// <summary>
/// A path taken from what the shell printed: a place as rg, callouts and tasks print it ("note.md:3"), a note named
/// without its ".md", and a path with spaces pasted unquoted. Reading commands find the note; the others, and every
/// unquoted path with spaces, say the command that works instead of guessing.
/// </summary>
public class PastedPathTests
{
    private const string Note = "# What we want\n\n> [!question] Is this a good example?\n\n## Next\n\nship it\n";

    private static readonly (string Path, string Content)[] Notes =
    [
        ("/Work/UX design/what do we want.md", Note),
        ("/Work/plan.md", "# Plan\n\n## Goals\n\nmore\n"),
        ("/Work/proj/inside.md", "in the folder\n"),
        ("/Work/proj.md", "the note beside the folder\n"),
    ];

    private static Task<ShellResult> Run(string line, InMemoryNoteStore? store = null) =>
        TestShell.Of(store ?? new InMemoryNoteStore(Notes)).RunAsync(line, CancellationToken.None);

    [Theory]
    [InlineData("cat \"/Work/UX design/what do we want.md:3\"")]
    [InlineData("cat \"/Work/UX design/what do we want.md:3:\"")]
    [InlineData("cat \"/Work/UX design/what do we want\"")]
    [InlineData("cat \"/Work/UX design/what do we want.md\"")]
    public async Task Cat_reads_a_note_named_by_its_place_or_without_md(string line)
    {
        var result = await Run(line);

        Assert.False(result.IsError, result.Output);
        Assert.Equal(Note, result.Output);
        Assert.Equal("/Work/UX design/what do we want.md", result.Version?.Path);
    }

    [Theory]
    [InlineData("cat /Work/plan#Goals", "## Goals\n\nmore")]
    [InlineData("outline /Work/plan", "1-5  # Plan")]
    [InlineData("head -n 1 /Work/plan.md:4", "# Plan")]
    [InlineData("cat /Work/plan | wc -l", "5")]
    [InlineData("rg -n more /Work/plan", "/Work/plan.md:5:more")]
    public async Task Reading_commands_take_the_same_short_forms(string line, string expected)
    {
        var result = await Run(line);

        Assert.False(result.IsError, result.Output);
        Assert.StartsWith(expected, result.Output);
    }

    [Fact]
    public async Task A_folder_wins_over_the_note_beside_it()
    {
        var result = await Run("ls /Work/proj");

        Assert.Equal("inside.md", result.Output);
    }

    [Fact]
    public async Task A_path_with_spaces_pasted_unquoted_answers_with_the_command_that_works()
    {
        var result = await Run("cat /Work/UX design/what do we want.md:3");

        Assert.True(result.IsError);
        Assert.Equal("cat: a path with spaces needs quotes: cat \"/Work/UX design/what do we want.md\"", result.Output);
    }

    [Fact]
    public async Task The_quoted_suggestion_keeps_the_other_arguments()
    {
        var result = await Run("head -n 2 /Work/UX design/what do we want");

        Assert.Equal("head: a path with spaces needs quotes: head -n 2 \"/Work/UX design/what do we want.md\"", result.Output);
    }

    [Fact]
    public async Task A_changing_command_names_the_note_but_leaves_it_alone()
    {
        var store = new InMemoryNoteStore(Notes);

        var result = await Run("rm /Work/plan", store);

        Assert.True(result.IsError);
        Assert.EndsWith(" (did you mean: rm /Work/plan.md)", result.Output);
        Assert.NotNull(await store.ReadAsync(VaultPath.TryParse("/Work/plan.md", out var p) ? p : null!, CancellationToken.None));
    }

    [Fact]
    public async Task A_path_that_names_nothing_keeps_its_error()
    {
        var result = await Run("cat /Work/missing");

        Assert.Equal("cat: /Work/missing: No such file or directory", result.Output);
    }

    /// <summary>Each path that names nothing is tried with the words after it, and each try asks the store what lies below
    /// it: without a bound, one long failing line made the store walk the vault thousands of times.</summary>
    [Fact]
    public async Task A_long_failing_line_asks_the_store_a_bounded_number_of_times()
    {
        var store = new InMemoryNoteStore(Notes);
        var line = "cat " + string.Join(' ', Enumerable.Repeat("/Work/nope " + string.Join(' ', Enumerable.Repeat("w", 31)), 40));

        var result = await Run(line, store);

        Assert.True(result.IsError);
        Assert.InRange(store.Listings, 1, 100);
    }

    [Fact]
    public async Task A_path_of_many_words_is_still_put_together()
    {
        var name = string.Join(' ', Enumerable.Range(1, 30).Select(i => $"w{i}"));
        var store = new InMemoryNoteStore([.. Notes, ($"/Work/{name}.md", "long\n")]);

        var result = await Run($"cat /Work/{name}.md", store);

        Assert.Equal($"cat: a path with spaces needs quotes: cat \"/Work/{name}.md\"", result.Output);
    }

    [Theory]
    [InlineData("/Work/plan")]
    [InlineData("/Work/plan.md:3")]
    public async Task Edit_names_the_note_a_short_path_means(string path)
    {
        var store = new InMemoryNoteStore(Notes);
        var writer = new NoteWriter(store, new Microsoft.Extensions.Time.Testing.FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1)), new FixedCaller(Writers.Dev));

        var result = await writer.EditAsync(path, "v", "more", "less", CancellationToken.None);

        Assert.True(result.IsError);
        Assert.EndsWith(" (did you mean /Work/plan.md?)", result.Output);
    }
}
