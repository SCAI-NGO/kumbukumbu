// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary>cp, and mv into another vault (ADR 0103): within a vault a plain copy; across, the files the notes link to
/// come along and links to what was copied lead to the copies.</summary>
public class CpTests
{
    private readonly InMemoryNoteStore _store = new(
        ("/W/Trip/day.md", "![[beach.png]] see [[plan]] and [[Ideas]]\n![m](/Docs/map.pdf)\n"),
        ("/W/Trip/plan.md", "# Plan\n"),
        ("/W/Ideas.md", "# Ideas\n"),
        ("/W/inbox.md", "[[day]]\n"),
        ("/P/Welcome.md", "hi\n"));

    private readonly Shell _shell;

    public CpTests()
    {
        _store.AddAttachment("/W/Trip/beach.png");
        _store.AddAttachment("/W/Docs/map.pdf");
        _shell = TestShell.Of(_store);
    }

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private Task<ShellResult> Run(string line) => _shell.RunAsync(line, Ct);

    private async Task<string?> Content(string path) => await _store.ReadAsync(P(path), Ct);

    [Fact]
    public async Task Within_a_vault_a_copy_is_the_text_as_it_was_and_changes_no_link()
    {
        var result = await Run("cp /W/Trip/day.md /W/Archive/");

        Assert.False(result.IsError, result.Output);
        Assert.Equal("copied /W/Trip/day.md to /W/Archive/day.md", result.Output);
        Assert.Equal(await Content("/W/Trip/day.md"), await Content("/W/Archive/day.md"));
        Assert.Equal("[[day]]\n", await Content("/W/inbox.md"));
    }

    [Fact]
    public async Task Into_another_vault_the_files_come_along_and_links_to_notes_left_behind_are_counted()
    {
        var result = await Run("cp /W/Trip/day.md /P/");

        Assert.False(result.IsError, result.Output);
        Assert.Equal(
            "copied /W/Trip/day.md to /P/day.md; brought along 2 files it links to: /P/Trip/beach.png, /P/Docs/map.pdf; 2 links lead to what stayed in W, and now nowhere",
            result.Output);
        // Each file sits at its own path in P, where the links as written find it.
        Assert.Equal("![[beach.png]] see [[plan]] and [[Ideas]]\n![m](/Docs/map.pdf)\n", await Content("/P/day.md"));
        var copied = (await _store.GetAttachmentAsync(P("/P/Trip/beach.png"), Ct))!;
        var original = (await _store.GetAttachmentAsync(P("/W/Trip/beach.png"), Ct))!;
        Assert.Equal(original.Current.Version, copied.Current.Version);
        Assert.NotNull(await _store.GetAttachmentAsync(P("/W/Trip/beach.png"), Ct));
        Assert.Equal("# Plan\n", await Content("/W/Trip/plan.md"));
    }

    [Fact]
    public async Task A_folder_into_another_vault_keeps_its_links_inside_it()
    {
        var result = await Run("cp /W/Trip/ /P/Holidays/");

        Assert.False(result.IsError, result.Output);
        Assert.Equal("# Plan\n", await Content("/P/Holidays/Trip/plan.md"));
        Assert.NotNull(await _store.GetAttachmentAsync(P("/P/Holidays/Trip/beach.png"), Ct));
        // beach.png and plan sit beside the note as before; only the file outside the folder came along at its own path.
        Assert.Equal("![[beach.png]] see [[plan]] and [[Ideas]]\n![m](/Docs/map.pdf)\n", await Content("/P/Holidays/Trip/day.md"));
        Assert.NotNull(await _store.GetAttachmentAsync(P("/P/Docs/map.pdf"), Ct));
    }

    [Fact]
    public async Task The_same_file_already_there_is_used_and_another_one_there_is_not_overwritten()
    {
        _store.AddAttachment("/P/Trip/beach.png");
        _store.AddTextFile("/P/Docs/map.pdf", "not the map");

        var result = await Run("cp /W/Trip/day.md /P/");

        Assert.False(result.IsError, result.Output);
        Assert.Contains("brought along 1 file it links to: /P/Docs/Copy of map.pdf", result.Output);
        Assert.Equal("![[beach.png]] see [[plan]] and [[Ideas]]\n![m](/Docs/Copy%20of%20map.pdf)\n", await Content("/P/day.md"));
    }

    [Fact]
    public async Task A_file_there_whose_token_matches_but_whose_bytes_differ_is_not_taken_for_the_same()
    {
        // L10-08: the version token is a truncated hash; the bytes decide.
        var original = (await _store.GetAttachmentAsync(P("/W/Trip/beach.png"), Ct))!;
        _store.AddFile("/P/Trip/beach.png", [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00], original.Current.Version);

        var result = await Run("cp /W/Trip/day.md /P/");

        Assert.False(result.IsError, result.Output);
        Assert.Contains("/P/Trip/Copy of beach.png", result.Output);
    }

    [Fact]
    public async Task A_link_that_would_find_another_file_there_is_rewritten_to_the_copy()
    {
        _store.AddAttachment("/P/Other/beach.png");

        var result = await Run("cp /W/Trip/day.md /P/");

        Assert.Contains("; rewrote 1 link;", result.Output);
        Assert.Equal("![[Trip/beach.png]] see [[plan]] and [[Ideas]]\n![m](/Docs/map.pdf)\n", await Content("/P/day.md"));
    }

    [Fact]
    public async Task Nothing_is_overwritten_and_a_folder_needs_its_slash()
    {
        Assert.Equal("cp: /P/Welcome.md already exists", (await Run("cp /W/Ideas.md /P/Welcome.md")).Output);
        Assert.Equal("cp: /W/Trip: Is a directory (to copy the folder, write /W/Trip/)", (await Run("cp /W/Trip /P/")).Output);
        Assert.Equal("cp: /W/Ideas.md/: Not a directory (to copy the note, leave out the '/')", (await Run("cp /W/Ideas.md/ /P/")).Output);
    }

    [Fact]
    public async Task A_vault_the_caller_may_only_read_takes_no_copy()
    {
        var shell = new Shell(_store, new NoteWriter(_store, TimeProvider.System, new FixedCaller(Writers.Dev, v => v == "W")),
            new NoteMover(_store, TimeProvider.System, new FixedCaller(Writers.Dev, v => v == "W")));

        var result = await shell.RunAsync("cp /W/Ideas.md /P/", Ct);

        Assert.True(result.IsError);
        Assert.Null(await Content("/P/Ideas.md"));
    }

    [Fact]
    public async Task Skills_cross_vaults_on_the_Skills_screen_only()
    {
        _store.AddTextFile("/W/_skills/x/notes.txt", "t");

        var result = await Run("cp /W/_skills/x/ /P/");

        Assert.Equal("cp: skills go to another vault on the Skills screen (Copy to… or Move to…), not with cp", result.Output);
    }

    [Fact]
    public async Task Moving_into_another_vault_trashes_the_original_with_its_history()
    {
        var result = await Run("mv /W/Ideas.md /P/");

        Assert.False(result.IsError, result.Output);
        Assert.Equal("moved /W/Ideas.md to /P/Ideas.md; the original, with its history, is in W's trash", result.Output);
        Assert.Null(await Content("/W/Ideas.md"));
        Assert.Equal("# Ideas\n", await Content("/P/Ideas.md"));
        Assert.Contains(await _store.ListTrashAsync(P("/W"), Ct), t => t.Note.Path == P("/W/Ideas.md"));
    }

    [Fact]
    public async Task A_move_whose_original_changed_meanwhile_takes_its_copy_back()
    {
        // The copy's batch only creates; the first note a batch finds in place is the original, as the trash takes it.
        _store.Interfere = n => n with { Content = "changed" };

        var result = await Run("mv /W/Ideas.md /P/");

        Assert.Equal("mv: nothing was moved: /W/Ideas.md changed meanwhile; try again", result.Output);
        Assert.Null(await Content("/P/Ideas.md"));
        Assert.Equal("changed", await Content("/W/Ideas.md"));
    }

    [Theory]
    [InlineData("mv", true)]
    [InlineData("cp", false)]
    public async Task A_mark_Not_for_AI_set_while_the_files_are_copied_goes_with_a_move(string how, bool goes)
    {
        var file = _store.AddAttachment("/W/F/big.pdf");
        await _store.TryCreateAsync((await _store.GetAsync(P("/W/Ideas.md"), Ct))! with { Path = P("/W/F/a.md") }, Ct);
        _store.BlobReadToEnd = () =>
        {
            _store.BlobReadToEnd = null;
            _store.Put(_store.GetAsync(P("/W/F/a.md"), Ct).Result! with { NotForAi = new(Mine: true, Owner: false) });
            _store.Put(file with { NotForAi = new(Mine: true, Owner: false) });
        };
        NoteBatch? copy = null;
        _store.OnCommit = batch => copy ??= batch;

        var result = await Run($"{how} /W/F/ /P/G/");

        Assert.False(result.IsError, result.Output);
        Assert.Equal(goes ? ["/P/G/F/a.md", "/P/G/F/big.pdf"] : [], copy!.NotForAi.Select(p => p.Value).Order());
    }

    [Fact]
    public async Task A_note_marked_Not_for_AI_just_before_it_goes_stays()
    {
        _store.OnCommit = _ =>
        {
            _store.OnCommit = null;
            _store.Put(_store.GetAsync(P("/W/Ideas.md"), Ct).Result! with { NotForAi = new(Mine: true, Owner: false) });
        };

        var result = await Run("mv /W/Ideas.md /P/");

        Assert.Equal("mv: nothing was moved: /W/Ideas.md changed meanwhile; try again", result.Output);
        Assert.NotNull(await Content("/W/Ideas.md"));
        Assert.Null(await Content("/P/Ideas.md"));
        // What was there of it is as hidden in the trash.
        Assert.Equal(["/P/Ideas.md"], _store.LastBatch!.NotForAi.Select(p => p.Value));
    }

    [Fact]
    public async Task The_free_name_for_a_paste_is_a_copy_name()
    {
        var target = await CopyTarget.ResolveAsync(_store, P("/W/Ideas.md"), false, P("/W/"), targetIsFolder: true, freeName: true, Ct);
        await Run("cp /W/Ideas.md \"/W/Copy of Ideas.md\"");
        var next = await CopyTarget.ResolveAsync(_store, P("/W/Ideas.md"), false, P("/W/"), targetIsFolder: true, freeName: true, Ct);
        var folder = await CopyTarget.ResolveAsync(_store, P("/W/Trip"), true, P("/W/"), targetIsFolder: true, freeName: true, Ct);

        Assert.Equal((P("/W/Copy of Ideas.md"), P("/W/Copy of Ideas 2.md"), P("/W/Copy of Trip")), (target, next, folder));
    }
}
