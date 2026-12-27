// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Notes;

public class NoteWriterTests
{
    private const string Plan = "# Plan\n\n- one\n- two\n";

    private readonly InMemoryNoteStore _store = new(("/Work/plan.md", Plan), ("/Work/sub/deep.md", "deep\n"));
    private readonly FakeTimeProvider _time = new(InMemoryNoteStore.Seeded.AddDays(1));
    private readonly NoteWriter _writer;

    public NoteWriterTests() => _writer = new NoteWriter(_store, _time, new FixedCaller(Writers.Dev));

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private async Task<StoredNote> Get(string path) => (await _store.GetAsync(P(path), Ct))!;

    private static string V(string content) => VersionToken.Of(content);

    private Task<ShellResult> Write(string path, string content, string? version) =>
        _writer.WriteAsync(path, content, version, Ct);

    private Task<ShellResult> Edit(string path, string version, string? oldText, string newText) =>
        _writer.EditAsync(path, version, oldText, newText, Ct);

    [Fact]
    public async Task CreatingANoteSaysWhichLinksItMakesAmbiguous()
    {
        await _store.TryCreateAsync(new StoredNote(P("/Work/links.md"), "[[deep]] and [[sub/deep]] and [[plan]]\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server), Ct);

        var result = await Write("/Work/other/sub/deep.md", "x\n", null);

        // [[sub/deep]] stays unique: a path with a folder prefers the one at that path from the vault's root.
        Assert.Equal(
            "created /Work/other/sub/deep.md (1 line); note: now ambiguous: [[deep]] in /Work/links.md (2 notes) ('links <note>' shows the candidates; a longer path in the link, or mv, makes it unique again)",
            result.Output);
    }

    private const string Moved = "now leads to /Work/Ideas/Kumbu.md (before: /Work/Projects/Kumbukumbu.md by its alias)";

    private async Task Seed(string path, string content) =>
        await _store.TryCreateAsync(new StoredNote(P(path), content, 1, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server), Ct);

    /// <summary>The spec's example (§1): Kumbukumbu goes by Kumbu and K², and the diary links to both.</summary>
    private async Task SeedAliasExample()
    {
        await Seed("/Work/Projects/Kumbukumbu.md", "---\naliases: [Kumbu, K²]\n---\n# Kumbukumbu\n");
        await Seed("/Work/Diary/2026-11-12.md", "Talked with Bob about [[Kumbu]] and the [[K²#Roadmap|roadmap]].\nKumbu needs a calendar.\n");
    }

    [Fact]
    public async Task CreatingANoteNamedLikeAnAliasSaysWhereTheLinksLeadNow()
    {
        await SeedAliasExample();

        var result = await Write("/Work/Ideas/Kumbu.md", "x\n", null);

        Assert.Equal($"created /Work/Ideas/Kumbu.md (1 line); note: [[Kumbu]] in /Work/Diary/2026-11-12.md {Moved}", result.Output);
    }

    [Fact]
    public async Task CreatingANoteWithASharedAliasSaysNowAmbiguous()
    {
        await SeedAliasExample();

        var result = await Write("/Work/People/Kumbu Team.md", "---\naliases: [K²]\n---\n", null);

        Assert.StartsWith(
            "created /Work/People/Kumbu Team.md (3 lines); note: now ambiguous: [[K²#Roadmap|roadmap]] in /Work/Diary/2026-11-12.md (2 notes)",
            result.Output);
    }

    [Fact]
    public async Task TheAliasHintListsFiveAndCountsTheRest()
    {
        await Seed("/Work/Projects/Kumbukumbu.md", "---\naliases: [Kumbu]\n---\n");
        for (var i = 1; i <= 7; i++) await Seed($"/Work/Diary/d{i}.md", "[[Kumbu]]\n");

        var result = await Write("/Work/Ideas/Kumbu.md", "x\n", null);

        var shown = string.Join(", ", Enumerable.Range(1, 5).Select(i => $"[[Kumbu]] in /Work/Diary/d{i}.md {Moved}"));
        Assert.Equal($"created /Work/Ideas/Kumbu.md (1 line); note: {shown} and 2 more", result.Output);
    }

    [Fact]
    public async Task BothClausesStandSideBySide()
    {
        await SeedAliasExample();

        var result = await Write("/Work/Ideas/Kumbu.md", "---\naliases: [K²]\n---\n", null);

        Assert.Equal(
            "created /Work/Ideas/Kumbu.md (3 lines); note: now ambiguous: [[K²#Roadmap|roadmap]] in /Work/Diary/2026-11-12.md (2 notes) ('links <note>' shows the candidates; a longer path in the link, or mv, makes it unique again)"
            + $"; note: [[Kumbu]] in /Work/Diary/2026-11-12.md {Moved}",
            result.Output);
    }

    [Fact]
    public void TokenIsTwelveHexCharactersOfTheSha256() => Assert.Equal("2cf24dba5fb0", VersionToken.Of("hello"));

    // --- write: create ---

    [Fact]
    public async Task CreatesANoteInAnExistingVaultAndReturnsItsToken()
    {
        var result = await Write("/Work/new/idea.md", "# Idea\r\nline\r\n", null);

        Assert.Equal(ShellResult.Ok("created /Work/new/idea.md (2 lines)") with
        {
            Version = new NoteVersion("/Work/new/idea.md", V("# Idea\nline\n")),
        }, result);
        var note = await Get("/Work/new/idea.md");
        Assert.Equal("# Idea\nline\n", note.Content);
        Assert.Equal(Writers.Dev, note.LastWriter);
        Assert.Empty(note.History);
    }

    [Theory]
    [InlineData("/Nope/x.md", "write: there is no vault 'Nope' (ls lists the vaults; writing does not create new ones)")]
    [InlineData("/Work/sub", "write: /Work/sub: note names end in .md; write keeps notes, SVGs, data files (.csv, .tsv, .json, .jsonl, .txt, .yaml, .yml, .toml, .xml, .py) and a skill's text files, and other files are uploaded (the upload tool)")]
    [InlineData("/Work.md", "write: /Work.md: notes live inside a vault, e.g. /Work/plan.md")]
    [InlineData("/Work/plan.md/x.md", "write: /Work/plan.md is a note, not a folder; nothing can be kept below it")]
    [InlineData("/Work/a:b.md", "write: /Work/a:b.md: 'a:b.md' contains ':', which Windows can't store")]
    [InlineData("/Work/q?.md", "write: /Work/q?.md: 'q?.md' contains '?', which Windows can't store")]
    [InlineData("/Work/dir./x.md", "write: /Work/dir./x.md: 'dir.' ends with a dot or space, which Windows can't store")]
    [InlineData("/Work/con.md", "write: /Work/con.md: 'con.md' is a reserved name on Windows")]
    [InlineData("/Work/LPT1/x.md", "write: /Work/LPT1/x.md: 'LPT1' is a reserved name on Windows")]
    [InlineData("/Work/.hidden.md", "write: /Work/.hidden.md: '.hidden.md' starts with '.', which hides it in Obsidian")]
    [InlineData("Work/x.md", "write: Work/x.md: paths must be absolute, e.g. /Work/plan.md (there is no working directory)")]
    [InlineData("/", "write: /: paths must be absolute, e.g. /Work/plan.md (there is no working directory)")]
    public async Task RejectsBadNewNotes(string path, string error) =>
        Assert.Equal(ShellResult.Error(error), await Write(path, "x", null));

    /// <summary>A name taken is the vault's state in the way, as a stale version is: a client may take the note as it is
    /// now and write again.</summary>
    [Fact]
    public async Task RejectsANewNoteWhereOneExistsAsAConflict() =>
        Assert.Equal(
            ShellResult.Error("write: /Work/plan.md already exists; to overwrite it, pass the version from 'cat /Work/plan.md'") with { Kind = ShellErrorKind.Conflict },
            await Write("/Work/plan.md", "x", null));

    [Fact]
    public async Task RejectsAControlCharacter() =>
        Assert.Equal(ShellResult.Error("write: /Work/a\tb.md: 'a\tb.md' contains a control character"), await Write("/Work/a\tb.md", "x", null));

    [Fact]
    public async Task RejectsMoreThanOneMebibyte()
    {
        var result = await Write("/Work/big.md", new string('ä', 600_000), null);
        Assert.Equal(ShellResult.Error("write: the note would be 1200000 bytes; the limit is 1048576 (1 MiB)"), result);
    }

    // --- write: overwrite ---

    [Fact]
    public async Task OverwritesWithTheCurrentTokenAndKeepsTheOldStateInTheHistory()
    {
        var result = await Write("/Work/plan.md", "new\n", V(Plan));

        Assert.Equal("wrote /Work/plan.md (1 line)", result.Output);
        Assert.Equal(V("new\n"), result.Version!.Token);
        var note = await Get("/Work/plan.md");
        Assert.Equal("new\n", note.Content);
        var entry = Assert.Single(note.History);
        Assert.Equal(new HistoryEntry(Plan, Writers.Seed, InMemoryNoteStore.Seeded, Ref: WriterRef.Server), entry);
        Assert.Equal(Plan, note.SeedContent);
    }

    [Fact]
    public async Task StaleTokenIsAConflict() => Assert.Equal(
        ShellResult.Error($"write: /Work/plan.md has changed since version 000000000000 (it is now {V(Plan)}); cat it again and redo the change") with { Kind = ShellErrorKind.Conflict },
        await Write("/Work/plan.md", "new", "000000000000"));

    [Fact]
    public async Task OverwritingAMissingNotePointsToTheTrash() => Assert.Equal(
        ShellResult.Error("write: /Work/gone.md: No such file or directory (if it was removed, 'trash' lists it)"),
        await Write("/Work/gone.md", "x", V("x")));

    [Fact]
    public async Task WritingTheSameContentChangesNothing()
    {
        var result = await Write("/Work/plan.md", Plan, V(Plan));
        Assert.Equal("/Work/plan.md is unchanged", result.Output);
        Assert.Equal(1, (await Get("/Work/plan.md")).Revision);
    }

    [Fact]
    public async Task AWriterThatGetsThereFirstWins()
    {
        _store.Interfere = note => note with { Content = "someone else\n" };

        var result = await Write("/Work/plan.md", "mine\n", V(Plan));

        Assert.Equal(
            ShellResult.Error($"write: /Work/plan.md has changed since version {V(Plan)} (it is now {V("someone else\n")}); cat it again and redo the change") with { Kind = ShellErrorKind.Conflict },
            result);
        Assert.Equal("someone else\n", (await Get("/Work/plan.md")).Content);
    }

    // --- edit ---

    [Fact]
    public async Task ReplacesTheOneOccurrence()
    {
        var result = await Edit("/Work/plan.md", V(Plan), "- two", "- zwei\n- drei");

        Assert.Equal("edited /Work/plan.md at line 4", result.Output);
        Assert.Equal("# Plan\n\n- one\n- zwei\n- drei\n", (await Get("/Work/plan.md")).Content);
        Assert.Equal(V("# Plan\n\n- one\n- zwei\n- drei\n"), result.Version!.Token);
    }

    [Fact]
    public async Task OldTextWithCrLfMatchesLf()
    {
        await Edit("/Work/plan.md", V(Plan), "- one\r\n- two", "- both");
        Assert.Equal("# Plan\n\n- both\n", (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task AppendsOnANewLine()
    {
        var result = await Edit("/Work/plan.md", V(Plan), null, "- three\n");
        Assert.Equal("appended to /Work/plan.md (now 5 lines)", result.Output);
        Assert.Equal(Plan + "- three\n", (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task AppendAddsTheMissingLineBreak()
    {
        var created = await Write("/Work/raw.md", "no newline", null);
        await Edit("/Work/raw.md", created.Version!.Token, null, "next");
        Assert.Equal("no newline\nnext", (await Get("/Work/raw.md")).Content);
    }

    [Fact]
    public async Task OldTextNotFound() => Assert.Equal(
        ShellResult.Error("edit: old_text not found in /Work/plan.md; it must match exactly, including whitespace and line breaks (cat it to see the current text)"),
        await Edit("/Work/plan.md", V(Plan), "- three", "x"));

    [Fact]
    public async Task OldTextMustBeUnique() => Assert.Equal(
        ShellResult.Error("edit: old_text occurs 2 times in /Work/plan.md; include more of the surrounding text so it matches once, or put the section in the path (note.md#Heading)"),
        await Edit("/Work/plan.md", V(Plan), "- ", "* "));

    [Fact]
    public async Task EmptyOldTextIsAnError() =>
        Assert.Equal(ShellResult.Error("edit: old_text is empty; leave it out to append"), await Edit("/Work/plan.md", V(Plan), "", "x"));

    [Fact]
    public async Task EditNeedsTheCurrentToken() =>
        Assert.StartsWith("edit: /Work/plan.md has changed since version abc", (await Edit("/Work/plan.md", "abc", "- one", "x")).Output);

    [Fact]
    public async Task EditOfAMissingNote() => Assert.Equal(
        ShellResult.Error("edit: /Work/nope.md: No such file or directory (if it was removed, 'trash' lists it)"),
        await Edit("/Work/nope.md", "abc", null, "x"));

    [Fact]
    public async Task EditTooLarge() =>
        Assert.StartsWith("edit: the note would be", (await Edit("/Work/plan.md", V(Plan), null, new string('x', 1_048_576))).Output);

    // --- history and coalescing ---

    [Fact]
    public async Task WritesBySameWriterWithinTenMinutesCoalesce()
    {
        var v1 = (await Edit("/Work/plan.md", V(Plan), null, "a")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(9));
        var v2 = (await Edit("/Work/plan.md", v1, null, "b")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(9));
        await Edit("/Work/plan.md", v2, null, "c");

        // Only the state before the session survives; the intermediate ones were one session's steps.
        var note = await Get("/Work/plan.md");
        Assert.Equal([Plan], note.History.Select(h => h.Content));
    }

    [Fact]
    public async Task Several_edits_apply_in_order_as_one_version()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- one", "- uno"), new("- uno", "- eins")], Ct);

        Assert.False(result.IsError, result.Output);
        Assert.Equal("edited /Work/plan.md: 2 changes", result.Output);
        var note = await Get("/Work/plan.md");
        Assert.Equal("# Plan\n\n- eins\n- two\n", note.Content);
        Assert.Equal([Plan], note.History.Select(h => h.Content));
    }

    [Fact]
    public async Task An_edit_without_new_text_is_refused_and_writes_nothing()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- one", "- uno"), new("- two", null!)], Ct);

        Assert.True(result.IsError);
        Assert.Equal("edit: edit 2 of 2: new_text is missing; give \"\" to delete the text", result.Output);
        var note = await Get("/Work/plan.md");
        Assert.Equal(Plan, note.Content);
        Assert.Empty(note.History);
    }

    [Fact]
    public async Task An_empty_new_text_deletes()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- two\n", "")], Ct);

        Assert.False(result.IsError, result.Output);
        Assert.Equal("# Plan\n\n- one\n", (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task A_failing_edit_changes_nothing()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- one", "- uno"), new("- absent", "x")], Ct);

        Assert.True(result.IsError);
        Assert.StartsWith("edit: edit 2 of 2: old_text not found in /Work/plan.md", result.Output, StringComparison.Ordinal);
        var note = await Get("/Work/plan.md");
        Assert.Equal(Plan, note.Content);
        Assert.Equal(V(Plan), note.Version);
        Assert.Empty(note.History);
    }

    [Fact]
    public async Task Edits_stay_in_the_section()
    {
        const string content = "# A\n\nfoo\n\n# B\n\nbar\n";
        await Seed("/Work/sec.md", content);

        var result = await _writer.EditManyAsync("/Work/sec.md#A", V(content), [new("bar", "baz")], Ct);

        Assert.True(result.IsError);
        Assert.StartsWith("edit: edit 1 of 1: old_text not found in section", result.Output, StringComparison.Ordinal);
        Assert.Equal(content, (await Get("/Work/sec.md")).Content);
    }

    [Fact]
    public async Task One_edit_is_one_change()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- one", "- uno")], Ct);

        Assert.Equal("edited /Work/plan.md: 1 change", result.Output);
    }

    [Fact]
    public async Task An_empty_old_text_in_the_list_is_refused()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- one", "- uno"), new("", "x")], Ct);

        Assert.True(result.IsError);
        Assert.Equal("edit: edit 2 of 2: old_text is empty", result.Output);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task An_empty_list_is_refused()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [], Ct);

        Assert.True(result.IsError);
        Assert.Equal("edit: edits is empty; give at least one {old_text, new_text}", result.Output);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task A_null_entry_in_the_list_is_refused()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md", V(Plan), [new("- one", "- uno"), null!], Ct);

        Assert.True(result.IsError);
        Assert.Equal("edit: edit 2 of 2 is empty; give old_text and new_text", result.Output);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task A_list_on_a_missing_section_is_refused()
    {
        var result = await _writer.EditManyAsync("/Work/plan.md#Absent", V(Plan), [new("- one", "- uno")], Ct);
        var single = await _writer.EditAsync("/Work/plan.md#Absent", V(Plan), "- one", "- uno", Ct);

        Assert.True(result.IsError);
        Assert.Equal("edit: edit 1 of 1: " + single.Output["edit: ".Length..], result.Output);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task A_write_message_reaches_history()
    {
        var v1 = (await _writer.WriteAsync("/Work/plan.md", "one\n", V(Plan), Ct, message: "consolidated")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(11));
        await _writer.EditAsync("/Work/plan.md", v1, null, "two", Ct, message: "tidied");

        var note = await Get("/Work/plan.md");
        Assert.Equal("tidied", note.Message);
        Assert.Equal(["consolidated", null], note.History.Select(h => h.Message));
        Assert.Equal(["tidied", "consolidated", null], NoteHistory.Versions(note).Select(v => v.Message));
    }

    [Fact]
    public async Task A_coalesced_write_keeps_the_last_message()
    {
        var v1 = (await _writer.EditAsync("/Work/plan.md", V(Plan), null, "a", Ct, message: "first")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(1));
        await _writer.EditAsync("/Work/plan.md", v1, null, "b", Ct, message: "second");

        var note = await Get("/Work/plan.md");
        Assert.Equal("second", note.Message);
        Assert.Single(note.History);
    }

    [Fact]
    public async Task A_coalesced_write_without_message_keeps_the_earlier_one()
    {
        var v1 = (await _writer.EditAsync("/Work/plan.md", V(Plan), null, "a", Ct, message: "first")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(1));
        await _writer.EditAsync("/Work/plan.md", v1, null, "b", Ct);

        var note = await Get("/Work/plan.md");
        Assert.Equal("first", note.Message);
        Assert.Single(note.History);
    }

    [Theory]
    [InlineData("two\nlines")]
    [InlineData("two\rlines")]
    [InlineData("two\u2028lines")]
    [InlineData("two\u2029lines")]
    [InlineData("two\u0085lines")]
    [InlineData("two\u001b[2Klines")]
    [InlineData("long")]
    public void A_message_is_one_line(string kind)
    {
        var message = kind == "long" ? new string('x', 201) : kind;

        Assert.False(NoteWriter.TryMessage(message, "write", out _, out var error));
        Assert.Equal("write: message is one line of at most 200 characters", error!.Output);
        Assert.True(error.IsError);
        Assert.True(NoteWriter.TryMessage("  " + new string('x', 200) + " ", "write", out var clean, out _));
        Assert.Equal(new string('x', 200), clean);
        Assert.True(NoteWriter.TryMessage("  ", "write", out clean, out _));
        Assert.Null(clean);
    }

    [Theory]
    [InlineData("tidied\u200B  (current)", "tidied (current)")]
    [InlineData("tidied \u00A0\u00A0(restored)", "tidied (restored)")]
    [InlineData("\u202Eevil\u2066 name\uFEFF", "evil name")]
    [InlineData("\u200B", null)]
    public void A_message_loses_format_characters_and_runs_of_spaces_so_it_cant_pass_for_historys_marks(string message, string? expected)
    {
        Assert.True(NoteWriter.TryMessage(message, "write", out var clean, out _));
        Assert.Equal(expected, clean);
    }

    [Fact]
    public async Task A_bad_message_writes_nothing()
    {
        var result = await _writer.WriteAsync("/Work/plan.md", "one\n", V(Plan), Ct, message: "a\nb");
        var edit = await _writer.EditAsync("/Work/plan.md", V(Plan), null, "x", Ct, message: new string('x', 201));

        Assert.True(result.IsError);
        Assert.True(edit.IsError);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task APauseOrAnotherWriterStartsANewVersion()
    {
        var v1 = (await Edit("/Work/plan.md", V(Plan), null, "a")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(10));
        var v2 = (await Edit("/Work/plan.md", v1, null, "b")).Version!.Token;
        await new NoteWriter(_store, _time, new FixedCaller("other") { Reference = WriterRef.ForOwner(WriterRef.Agent, "other") }).EditAsync("/Work/plan.md", v2, null, "c", Ct);

        var note = await Get("/Work/plan.md");
        Assert.Equal([Plan + "a\nb", Plan + "a", Plan], note.History.Select(h => h.Content));
    }

    [Fact]
    public async Task AHumanWritersChangesetEndsAfterTwoIdleMinutes()
    {
        // Obsidian autosaves every few seconds: with an agent's ten minutes, an hour of typing would leave one version.
        var human = new NoteWriter(_store, _time, new FixedCaller("chris", Human: true));
        var v1 = (await human.EditAsync("/Work/plan.md", V(Plan), null, "a", Ct)).Version!.Token;
        _time.Advance(TimeSpan.FromSeconds(110));
        var v2 = (await human.EditAsync("/Work/plan.md", v1, null, "b", Ct)).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(2));
        await human.EditAsync("/Work/plan.md", v2, null, "c", Ct);

        Assert.Equal([Plan + "a\nb", Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task AnAgentsChangesetOutlastsTwoIdleMinutes()
    {
        var v1 = (await Edit("/Work/plan.md", V(Plan), null, "a")).Version!.Token;
        _time.Advance(TimeSpan.FromMinutes(3));
        await Edit("/Work/plan.md", v1, null, "b");

        Assert.Equal([Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task ANotesCreatedStateIsNeverCoalescedAway()
    {
        // A conflict copy, or a note made and edited in one Obsidian session: its first state is a version of its own.
        var created = (await Write("/Work/copy.md", "first\n", null)).Version!.Token;
        _time.Advance(TimeSpan.FromSeconds(5));
        var second = (await Write("/Work/copy.md", "second\n", created)).Version!.Token;
        Assert.Equal(["first\n"], (await Get("/Work/copy.md")).History.Select(h => h.Content));

        // Only creation is special: a third write in the same changeset coalesces as usual.
        _time.Advance(TimeSpan.FromSeconds(5));
        await Write("/Work/copy.md", "third\n", second);
        Assert.Equal(["first\n"], (await Get("/Work/copy.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task A_copied_state_is_kept_by_the_next_write_of_its_changeset()
    {
        // As a publication marks the note it copied: the next write leaves the copied state in the history.
        var created = (await Write("/Work/copy.md", "first\n", null)).Version!.Token;
        var second = (await Write("/Work/copy.md", "second\n", created)).Version!.Token;
        var copied = await Get("/Work/copy.md");
        Assert.True(await _store.TryReplaceAsync(copied, copied with { Revision = copied.Revision + 1, Copied = true }, Ct));

        var third = (await Write("/Work/copy.md", "third\n", second)).Version!.Token;
        var note = await Get("/Work/copy.md");
        Assert.Equal(["second\n", "first\n"], note.History.Select(h => h.Content));
        Assert.Equal(copied.Changeset, note.History[0].Changeset);
        Assert.False(note.Copied);

        // Only once: the write after that coalesces again.
        await Write("/Work/copy.md", "fourth\n", third);
        Assert.Equal(["second\n", "first\n"], (await Get("/Work/copy.md")).History.Select(h => h.Content));
    }

    /// <summary>A long text within the session of the note's second write: usually a step no history keeps.</summary>
    private async Task<(string Text, string Version)> LongSessionAsync()
    {
        var text = "# Diary\n\n" + string.Concat(Enumerable.Range(1, 30).Select(i => $"- line {i} of today\n"));
        var version = (await Write("/Work/plan.md", "# Diary\n", V(Plan))).Version!.Token;
        _time.Advance(TimeSpan.FromSeconds(30));
        version = (await Write("/Work/plan.md", text, version)).Version!.Token;
        _time.Advance(TimeSpan.FromSeconds(30));
        return (text, version);
    }

    [Theory]
    [InlineData("")]
    [InlineData("\n \n")]
    [InlineData("# Diary\n\n- line 1 of today\n")]
    public async Task A_write_that_takes_away_most_of_a_note_keeps_what_was_there(string left)
    {
        // A program that empties a file before it fills it, and never comes to filling it (ADR 0226).
        var (text, version) = await LongSessionAsync();

        await Write("/Work/plan.md", left, version);

        Assert.Equal([text, Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task A_write_that_leaves_half_of_a_note_coalesces()
    {
        var (text, version) = await LongSessionAsync();

        await Write("/Work/plan.md", text[..(text.Length * 2 / 3)], version);

        Assert.Equal([Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task A_few_words_taken_out_of_a_short_note_coalesce()
    {
        // A list being typed loses half of itself all the time; only a loss worth an entry gets one.
        var version = (await Write("/Work/plan.md", "- milk\n- bread and butter\n", V(Plan))).Version!.Token;

        await Write("/Work/plan.md", "- milk\n", version);

        Assert.Equal([Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task A_client_that_empties_a_note_before_each_save_leaves_no_entry_per_save()
    {
        var (text, version) = await LongSessionAsync();
        for (var i = 0; i < NoteWriter.HistoryLimit + 1; i++)
        {
            version = (await Write("/Work/plan.md", "", version)).Version!.Token;
            _time.Advance(TimeSpan.FromSeconds(2));
            version = (await Write("/Work/plan.md", $"{text}- save {i}\n", version)).Version!.Token;
            _time.Advance(TimeSpan.FromSeconds(30));
        }

        Assert.Equal([Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Theory]
    [InlineData(2, "# Diary\n")]
    [InlineData(90, null)]
    public async Task What_an_emptied_note_held_stays_unless_the_text_comes_right_back(int seconds, string? back)
    {
        var (text, version) = await LongSessionAsync();
        version = (await Write("/Work/plan.md", "", version)).Version!.Token;
        _time.Advance(TimeSpan.FromSeconds(seconds));

        await Write("/Work/plan.md", back ?? $"{text}more\n", version);

        Assert.Equal([text, Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task A_copied_state_stays_when_the_note_is_emptied_and_filled_again()
    {
        var (text, version) = await LongSessionAsync();
        var copied = await Get("/Work/plan.md");
        Assert.True(await _store.TryReplaceAsync(copied, copied with { Revision = copied.Revision + 1, Copied = true }, Ct));

        version = (await Write("/Work/plan.md", "", version)).Version!.Token;
        await Write("/Work/plan.md", $"{text}more\n", version);

        Assert.Equal([text, Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task AMoveFollowedByAnEditCoalescesAsBefore()
    {
        var created = (await Write("/Work/a.md", "first\n", null)).Version!.Token;
        _time.Advance(TimeSpan.FromHours(1));
        var mover = new NoteMover(_store, _time, new FixedCaller(Writers.Dev));
        Assert.False((await mover.MoveAsync(P("/Work/a.md"), P("/Work/b.md"), rewriteLinks: true, Ct)).IsError);
        _time.Advance(TimeSpan.FromMinutes(1));
        var second = (await Write("/Work/b.md", "second\n", created)).Version!.Token;
        await Write("/Work/b.md", "third\n", second);

        // The move made no version; the state before the changeset is kept once, the step in between is not.
        Assert.Equal(["first\n"], (await Get("/Work/b.md")).History.Select(h => h.Content));
    }

    [Fact]
    public async Task HistoryKeepsTheLastTenAndWhatTheOneBeforeLeft()
    {
        var version = V(Plan);
        for (var i = 0; i < 12; i++)
        {
            _time.Advance(TimeSpan.FromHours(1));
            version = (await Write("/Work/plan.md", $"v{i}", version)).Version!.Token;
        }

        var note = await Get("/Work/plan.md");
        Assert.Equal(NoteWriter.HistoryLimit, note.History.Count);
        Assert.Equal("v10", note.History[0].Content);
        Assert.Equal("v2", note.History[^2].Content);
        // The seed wrote the first state, and it stays; what was written between it and v2 is marked as gone.
        Assert.Equal(Plan, note.History[^1].Content);
        Assert.True(note.History[^2].Gap);
    }

    private static HistoryEntry By(string content, string writer, int hour) =>
        new(content, writer, new DateTime(2037, 3, 1, hour, 0, 0, DateTimeKind.Utc), Ref: WriterRef.ForMember(writer));

    [Fact]
    public void AFullHistoryKeepsEachWritersLatestStateAndMarksTheGap()
    {
        // Newest first: nine of the agent's, over Bob's last and Bob's first.
        IReadOnlyList<HistoryEntry> history = [.. Enumerable.Range(0, 8).Select(i => By($"agent {8 - i}", "agent", 12 - i)), By("bob 2", "bob", 2), By("bob 1", "bob", 1)];

        var once = NoteWriter.HistoryAfterWrite(history, By("agent 9", "agent", 13), null, null, keepCurrent: true);

        // Bob's first goes: it isn't his latest, and nothing stands below it.
        Assert.Equal("bob 2", once[^1].Content);
        Assert.DoesNotContain(once, h => h.Gap);

        var twice = NoteWriter.HistoryAfterWrite(once, By("agent 10", "agent", 14), null, null, keepCurrent: true);

        Assert.Equal(NoteWriter.HistoryLimit, twice.Count);
        Assert.Equal(["agent 2", "bob 2"], twice.TakeLast(2).Select(h => h.Content));
        Assert.True(twice[^2].Gap);
        Assert.Single(twice, h => h.Gap);
    }

    [Fact]
    public void AStateAnotherWriterLeftIsKeptThoughItsTextIsOnTop()
    {
        // The agent wrote "c", Bob something else and then "c" again; now the agent writes on alone.
        IReadOnlyList<HistoryEntry> history = [By("c", "agent", 3), By("start", "agent", 2)];
        history = NoteWriter.HistoryAfterWrite(history, By("c", "bob", 4), null, null, keepCurrent: true);
        for (var i = 0; i < 15; i++) history = NoteWriter.HistoryAfterWrite(history, By($"agent {i}", "agent", 5), null, null, keepCurrent: true);

        Assert.Equal(("c", "bob"), (history[^1].Content, history[^1].WrittenBy));
        Assert.Equal(NoteWriter.HistoryLimit, history.Count);

        // The same writer's is not kept twice.
        Assert.Same(history, NoteWriter.HistoryAfterWrite(history, By("agent 14", "agent", 6), null, null, keepCurrent: true));
    }

    [Fact]
    public void WithMoreWritersThanPlacesTheOldestStateGoes()
    {
        IReadOnlyList<HistoryEntry> history = [.. Enumerable.Range(0, NoteWriter.HistoryLimit).Select(i => By($"{i}", $"w{i}", 20 - i))];

        var next = NoteWriter.HistoryAfterWrite(history, By("new", "another", 21), null, null, keepCurrent: true);

        Assert.Equal(["new", .. history.Take(NoteWriter.HistoryLimit - 1).Select(h => h.Content)], next.Select(h => h.Content));
        Assert.DoesNotContain(next, h => h.Gap);
    }

    [Fact]
    public async Task RestoreMakesAVersionCurrentAndKeepsTheReplacedOne()
    {
        var v1 = (await Write("/Work/plan.md", "bad\n", V(Plan))).Version!.Token;

        var result = await _writer.RestoreAsync(P("/Work/plan.md"), V(Plan), Ct);

        Assert.Equal($"restored /Work/plan.md to version {V(Plan)}", result.Output);
        var note = await Get("/Work/plan.md");
        Assert.Equal(Plan, note.Content);
        // Not coalesced, although it is the same writer within ten minutes: a restore can be undone.
        Assert.Equal(["bad\n", Plan], note.History.Select(h => h.Content));
        Assert.Equal(v1, VersionToken.Of(note.History[0].Content));
    }

    [Fact]
    public async Task RestoreOfAnUnknownVersion() => Assert.Equal(
        ShellResult.Error("restore: /Work/plan.md has no version abc ('history /Work/plan.md' lists them)"),
        await _writer.RestoreAsync(P("/Work/plan.md"), "abc", Ct));

    [Fact]
    public async Task RestoreToTheCurrentVersionChangesNothing() => Assert.Equal(
        $"/Work/plan.md is already at version {V(Plan)}",
        (await _writer.RestoreAsync(P("/Work/plan.md"), V(Plan), Ct)).Output);

    // --- trash ---

    [Fact]
    public async Task RemoveMovesToTheTrashAndRestoreBringsItBack()
    {
        var removed = await _writer.RemoveAsync(P("/Work/plan.md"), Ct);
        Assert.Equal("removed /Work/plan.md; it stays in the trash for 30 days ('restore /Work/plan.md' brings it back)", removed.Output);
        Assert.Null(await _store.GetAsync(P("/Work/plan.md"), Ct));

        var restored = await _writer.RestoreAsync(P("/Work/plan.md"), null, Ct);

        Assert.Equal("restored /Work/plan.md from the trash", restored.Output);
        Assert.Equal(V(Plan), restored.Version!.Token);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
    }

    [Fact]
    public async Task Remove_with_a_stale_version_trashes_nothing()
    {
        var stale = await _writer.RemoveAsync(P("/Work/plan.md"), Ct, version: "000000000000");

        Assert.Equal(ShellResult.Error($"rm: /Work/plan.md has changed since version 000000000000 (it is now {V(Plan)})"), stale);
        Assert.Equal(Plan, (await Get("/Work/plan.md")).Content);
        Assert.Empty(await _store.ListTrashAsync(P("/Work/plan.md"), Ct));
    }

    [Fact]
    public async Task Remove_with_the_current_version_trashes_it()
    {
        var removed = await _writer.RemoveAsync(P("/Work/plan.md"), Ct, version: V(Plan));

        Assert.False(removed.IsError);
        Assert.Null(await _store.GetAsync(P("/Work/plan.md"), Ct));
    }

    [Fact]
    public async Task RestoreFromTheTrashDoesNotOverwriteANewNote()
    {
        await _writer.RemoveAsync(P("/Work/plan.md"), Ct);
        await Write("/Work/plan.md", "new\n", null);

        Assert.Equal(
            ShellResult.Error("restore: /Work/plan.md exists; to go back to an earlier version, give one from 'history /Work/plan.md'"),
            await _writer.RestoreAsync(P("/Work/plan.md"), null, Ct));
    }

    [Fact]
    public async Task RestoreOfSomethingNotInTheTrash() => Assert.Equal(
        ShellResult.Error("restore: /Work/none.md is not in the trash ('trash' lists what is)"),
        await _writer.RestoreAsync(P("/Work/none.md"), null, Ct));

    [Theory]
    [InlineData("/Work/sub", "rm: /Work/sub: Is a directory (rm doesn't remove folders with notes in them; there is no -r)")]
    [InlineData("/Work/none.md", "rm: /Work/none.md: No such file or directory")]
    public async Task RemoveErrors(string path, string error) =>
        Assert.Equal(ShellResult.Error(error), await _writer.RemoveAsync(P(path), Ct));

    [Fact]
    public async Task AWriteRightAfterARestoreDoesNotSwallowIt()
    {
        var bad = (await Write("/Work/plan.md", "bad\n", V(Plan))).Version!.Token;
        var restored = (await _writer.RestoreAsync(P("/Work/plan.md"), V(Plan), Ct)).Version!.Token;
        Assert.Equal("dev (restore)", (await Get("/Work/plan.md")).LastWriter);

        await Write("/Work/plan.md", "after\n", restored);

        // The restored state stays in the history although the same writer wrote within ten minutes.
        Assert.Equal([Plan, "bad\n", Plan], (await Get("/Work/plan.md")).History.Select(h => h.Content));
        Assert.NotEqual(bad, restored);
    }

    [Fact]
    public void AStateAlreadyOnTopOfTheHistoryIsNotStoredTwice()
    {
        var note = new StoredNote(P("/Work/a.md"), "x", 3, "other", InMemoryNoteStore.Seeded, [new HistoryEntry("x", "seed", InMemoryNoteStore.Seeded, Ref: WriterRef.Server)], Ref: WriterRef.Server);
        var next = NoteWriter.Next(note, "y", Writers.Dev, WriterRef.Server, InMemoryNoteStore.Seeded.AddDays(1));
        Assert.Equal(["x"], next.History.Select(h => h.Content));
    }
}
