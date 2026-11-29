// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>callouts</c>: the callouts Obsidian renders, and the lines that look like one but lack their '>'.</summary>
public class CalloutsCommandTests
{
    private static Task<ShellResult> Run(Shell shell, string line) => shell.RunAsync(line, CancellationToken.None);

    private static async Task<string> Out(string line, params (string Path, string Content)[] notes)
    {
        var result = await Run(TestShell.Of(notes), line);
        Assert.False(result.IsError, result.Output);
        return result.Output;
    }

    [Fact]
    public async Task Lists_callouts_at_any_depth_with_path_line_type_and_title()
    {
        Assert.Equal("""
            /Work/a.md:1  question  Why?
            /Work/a.md:3  tip  Nested
            /Work/a.md:4  note  Tight
            /Work/a.md:5  warning  Indented
            """, await Out("callouts", ("/Work/a.md", "> [!question] Why?\n>\n> > [!tip] Nested\n>>[!note] Tight\n   > [!warning]   Indented  \n")));
    }

    [Fact]
    public async Task The_type_is_case_insensitive_and_printed_in_lower_case()
    {
        var note = ("/Work/a.md", "> [!Question] Big\n> [!QUESTION]- Folded\n");
        Assert.Equal("/Work/a.md:1  question  Big\n/Work/a.md:2  question-  Folded", await Out("callouts", note));
        Assert.Equal("/Work/a.md:1  question  Big", await Out("callouts --type Question", note));
    }

    [Fact]
    public async Task A_callout_needs_a_space_or_the_lines_end_after_its_mark()
    {
        Assert.Equal("/Work/a.md:1  note  (no title)\n/Work/a.md:2  note+  (no title)", await Out("callouts", ("/Work/a.md", "> [!note]\n> [!note]+\n> [!note]x\n> text [!note] later\n")));
    }

    [Fact]
    public async Task Code_blocks_comments_and_frontmatter_hold_no_callouts()
    {
        var note = ("/Work/a.md", """
            ---
            x: > [!question] in frontmatter
            ---
            > [!question] Real
            ```
            > [!question] in code
            ```
            %%
            > [!question] in a comment
            %%
            %% one-line comment %%
            > [!question] Real too
            """);
        Assert.Equal("/Work/a.md:4  question  Real\n/Work/a.md:12  question  Real too", await Out("callouts", note));
    }

    [Fact]
    public async Task Aliases_are_not_merged_into_question()
    {
        Assert.Equal("no open questions", await Out("callouts --type question", ("/Work/a.md", "> [!faq] A\n> [!help] B\n")));
    }

    [Fact]
    public async Task Questions_are_open_answered_or_both()
    {
        var note = ("/Work/a.md", "> [!question] Open\n> [!question]+ Open too\n> [!question]- Done\n> [!answer]- The answer\n");
        Assert.Equal("/Work/a.md:1  question  Open\n/Work/a.md:2  question+  Open too", await Out("callouts --type question", note));
        Assert.Equal("/Work/a.md:3  question-  Done", await Out("callouts --type question --answered", note));
        Assert.Equal("/Work/a.md:1  question  Open\n/Work/a.md:2  question+  Open too\n/Work/a.md:3  question-  Done", await Out("callouts --type question --all", note));
        Assert.Equal("/Work/a.md:4  answer-  The answer", await Out("callouts --type answer", note));
    }

    [Fact]
    public async Task Says_when_nothing_is_found()
    {
        var note = ("/Work/a.md", "# Nothing\n");
        Assert.Equal("no callouts", await Out("callouts", note));
        Assert.Equal("no open questions", await Out("callouts --type question", note));
        Assert.Equal("no answered questions", await Out("callouts --type question --answered", note));
        Assert.Equal("no question callouts", await Out("callouts --type question --all", note));
        Assert.Equal("no tip callouts", await Out("callouts --type tip", note));
    }

    [Fact]
    public async Task Answered_and_all_need_type_question()
    {
        var shell = TestShell.Of(("/Work/a.md", "> [!question] A\n"));
        foreach (var line in new[] { "callouts --answered", "callouts --all", "callouts --type tip --all", "callouts --answered --all --type question" })
        {
            var result = await Run(shell, line);
            Assert.True(result.IsError, line);
        }

        Assert.Contains("--type question", (await Run(shell, "callouts --answered")).Output);
    }

    [Fact]
    public async Task Lines_without_their_gt_are_listed_apart_with_a_hint()
    {
        var note = ("/Work/a.md", "[!question] Forgot the mark\n> [!tip] Fine\n  [!tip]- Also forgot\n");
        Assert.Equal("""
            /Work/a.md:2  tip  Fine
            Not callouts (no '>'):
            /Work/a.md:1  question  Forgot the mark
            /Work/a.md:3  tip-  Also forgot
            add '>' at the line's start
            """, await Out("callouts", note));
        Assert.Equal("""
            no open questions
            Not callouts (no '>'):
            /Work/a.md:1  question  Forgot the mark
            add '>' at the line's start
            """, await Out("callouts --type question", note));
    }

    [Fact]
    public async Task Reads_below_a_path_sorted_by_path_then_line()
    {
        var notes = new[] { ("/Work/b.md", "> [!tip] B\n"), ("/Work/a.md", "x\n> [!tip] A2\n> [!tip] A3\n"), ("/Home/c.md", "> [!tip] C\n") };
        Assert.Equal("/Home/c.md:1  tip  C\n/Work/a.md:2  tip  A2\n/Work/a.md:3  tip  A3\n/Work/b.md:1  tip  B", await Out("callouts", notes));
        Assert.Equal("/Work/a.md:2  tip  A2\n/Work/a.md:3  tip  A3\n/Work/b.md:1  tip  B", await Out("callouts /Work", notes));
        Assert.Equal("/Work/b.md:1  tip  B", await Out("callouts /Work/b.md", notes));
        Assert.True((await Run(TestShell.Of(notes), "callouts /Nowhere")).IsError);
        Assert.True((await Run(TestShell.Of(notes), "callouts /Work /Home")).IsError);
    }

    [Fact]
    public async Task The_archive_is_left_out_unless_asked_for()
    {
        var notes = new[] { ("/Work/a.md", "> [!tip] Here\n"), ("/Work/_archive/old.md", "> [!tip] Old\n") };
        Assert.Equal("/Work/a.md:1  tip  Here", await Out("callouts /Work", notes));
        Assert.Equal("/Work/_archive/old.md:1  tip  Old\n/Work/a.md:1  tip  Here", await Out("callouts --archive /Work", notes));
        Assert.Equal("/Work/_archive/old.md:1  tip  Old", await Out("callouts /Work/_archive", notes));
    }

    [Fact]
    public async Task A_long_title_is_cut()
    {
        var title = new string('x', 130);
        Assert.Equal($"/Work/a.md:1  tip  {new string('x', 120)}…", await Out("callouts", ("/Work/a.md", $"> [!tip] {title}\n")));
    }

    [Fact]
    public async Task A_long_list_stops_with_how_many_more()
    {
        var content = string.Concat(Enumerable.Range(0, 400).Select(i => $"> [!question] Question number {i} {new string('q', 80)}\n"));
        var output = await Out("callouts", ("/Work/a.md", content));
        Assert.True(output.Length <= OutputLimit.MaxChars, output.Length.ToString());
        var last = output.Split('\n')[^1];
        Assert.Matches(@"^\[\d+ more callouts; narrow the path or use --type\]$", last);
        var shown = output.Split('\n').Length - 1;
        Assert.Equal(400 - shown, int.Parse(last[1..last.IndexOf(' ')]));
    }

    [Fact]
    public async Task A_callout_in_a_note_last_written_by_another_user_is_marked()
    {
        var store = SharedVaults.SharedGarten(asMember: true);
        store.Put(new StoredNote(P("/Garten/frage.md"), "> [!question] Wann säen?\n", 1, "", InMemoryNoteStore.Seeded, [], "> [!question] Wann säen?\n", Ref: WriterRef.ForMember("w-carol")));
        store.Put(new StoredNote(P("/Garten/meine.md"), "> [!question] Welche Erde?\n", 1, "", InMemoryNoteStore.Seeded, [], "> [!question] Welche Erde?\n", Ref: WriterRef.ForMember("w-bob")));
        var bob = SharedVaults.AsBob(store);

        Assert.Equal("[/Garten/frage.md: last written by another user]\n/Garten/frage.md:1  question  Wann säen?\n/Garten/meine.md:1  question  Welche Erde?",
            (await Run(bob, "callouts --type question /Garten")).Output);
    }

    [Fact]
    public async Task Reads_a_checkpoint()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "> [!question] Before\n"));
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        var writer = new NoteWriter(store, time, new FixedCaller(Writers.Dev));
        var shell = new Shell(store, writer, new NoteMover(store, time, new FixedCaller(Writers.Dev)));
        Assert.False((await Run(shell, "mkcp /Work cp")).IsError);
        var content = await store.ReadAsync(P("/Work/a.md"), CancellationToken.None);
        Assert.False((await writer.WriteAsync("/Work/a.md", "> [!question]- Before\n", VersionToken.Of(content!), CancellationToken.None)).IsError);

        Assert.Equal("no open questions", (await Run(shell, "callouts --type question /Work")).Output);
        Assert.Equal("/Work/a.md:1  question  Before", (await Run(shell, "callouts --checkpoint cp --type question /Work")).Output);
        Assert.Contains("callouts", (await Run(shell, "help checkpoints")).Output);
    }

    [Fact]
    public async Task Works_in_a_pipeline_as_rg_does()
    {
        Assert.Equal("2", await Out("callouts | wc -l", ("/Work/a.md", "> [!tip] A\n> [!tip] B\n")));
    }

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);
}
