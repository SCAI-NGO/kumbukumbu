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

    [Fact]
    public async Task The_free_name_for_a_paste_is_a_copy_name()
    {
        var target = await CopyTarget.ResolveAsync(_store, P("/W/Ideas.md"), false, P("/W/"), targetIsFolder: true, freeName: true, Ct);
        await Run("cp /W/Ideas.md \"/W/Copy of Ideas.md\"");
        var next = await CopyTarget.ResolveAsync(_store, P("/W/Ideas.md"), false, P("/W/"), targetIsFolder: true, freeName: true, Ct);
        var folder = await CopyTarget.ResolveAsync(_store, P("/W/Trip"), true, P("/W/"), targetIsFolder: true, freeName: true, Ct);

        Assert.Equal((P("/W/Copy of Ideas.md"), P("/W/Copy of Ideas 2.md"), P("/W/Copy of Trip")), (target, next, folder));
    }

    // The drive guard (WebDAV drives design §7) looks at each path's vault; "/" has none, and keeps its own sentence.
    [Theory]
    [InlineData("cp /W/Ideas.md /", "cp: a vault can't be copied, nor copied onto")]
    [InlineData("mv /W/Ideas.md /", "mv: a vault can't be copied, nor copied onto")]
    [InlineData("mv / /W/x", "mv: // is a vault; a vault can't be moved")]
    [InlineData("rm /", "rm: /: Is a directory holding 7 entries (rm removes notes, files and empty folders; there is no -r)")]
    public async Task The_root_path_keeps_its_own_sentence(string line, string expected)
    {
        var result = await Run(line);

        Assert.True(result.IsError);
        Assert.Equal(expected, result.Output);
    }

    [Theory]
    [InlineData("mv / /W/x", "mv: // is a vault; a vault can't be moved")]
    [InlineData("rm /", "rm: /: Is a directory (rm doesn't remove folders with notes in them; there is no -r)")]
    public async Task The_root_path_of_an_empty_account_keeps_its_own_sentence(string line, string expected)
    {
        var result = await TestShell.Of(new InMemoryNoteStore()).RunAsync(line, Ct);

        Assert.True(result.IsError);
        Assert.Equal(expected, result.Output);
    }

    private static NoteSource Source(string item, string title) => new(
        NoteSources.Wikipedia, item, new Dictionary<string, SourceLanguage> { ["en"] = new(title, 1, InMemoryNoteStore.Seeded) },
        "en", new Dictionary<string, string> { ["en"] = $"{title} was a writer.\n" });

    /// <summary>An article, a note of the source's, at <paramref name="path"/>.</summary>
    private StoredNote Article(string path, string item, string title)
    {
        var article = new StoredNote(P(path), $"{title} was a writer, see [[Other]].\n", 1, "Wikipedia", InMemoryNoteStore.Seeded, [], Ref: WriterRef.ForSource(NoteSources.Wikipedia), Source: Source(item, title));
        _store.Put(article);
        return article;
    }

    [Fact]
    public async Task An_article_isnt_copied_within_its_vault()
    {
        Article("/W/Schiller.md", "Q22670", "Friedrich Schiller");

        var result = await Run("cp /W/Schiller.md /W/Other/");

        Assert.Equal((ShellErrorKind.Refused, Refusals.SourceCopied), (result.Kind, result.Code));
        Assert.Equal("cp: /W/Schiller.md: The Wikipedia article is already in /W, at /W/Schiller.md; a vault holds each article once.", result.Output);
        Assert.Null(await Content("/W/Other/Schiller.md"));
    }

    [Fact]
    public async Task An_article_copied_to_another_vault_keeps_its_source_and_its_text()
    {
        var article = Article("/W/Schiller.md", "Q22670", "Friedrich Schiller");

        var result = await Run("cp /W/Schiller.md /P/");

        Assert.False(result.IsError, result.Output);
        var copy = (await _store.GetAsync(P("/P/Schiller.md"), Ct))!;
        Assert.Same(article.Source, copy.Source);
        Assert.Equal(article.Content, copy.Content);
        Assert.Equal(P("/W/Schiller.md"), _store.LastBatch!.SourceCopies[P("/P/Schiller.md")]);
    }

    [Fact]
    public async Task An_article_the_other_vault_holds_isnt_copied_there()
    {
        Article("/W/Schiller.md", "Q22670", "Friedrich Schiller");
        Article("/P/Dichter.md", "Q22670", "Friedrich Schiller");

        var result = await Run("cp /W/Schiller.md /P/");

        Assert.Equal((ShellErrorKind.Refused, Refusals.SourceCopied), (result.Kind, result.Code));
        Assert.Equal("cp: /W/Schiller.md: The Wikipedia article is already in /P, at /P/Dichter.md; a vault holds each article once.", result.Output);
        Assert.Null(await Content("/P/Schiller.md"));
    }

    [Fact]
    public async Task A_folder_copy_skips_the_articles_the_target_holds_and_names_them()
    {
        Article("/W/Thinkers/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");
        Article("/W/Thinkers/Ayn Rand.md", "Q132524", "Ayn Rand");
        Article("/P/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");

        var result = await Run("cp /W/Thinkers/ /P/");

        Assert.False(result.IsError, result.Output);
        Assert.Contains("/W/Thinkers/Friedrich Schiller.md (already in /P/Friedrich Schiller.md)", result.Output);
        Assert.NotNull((await _store.GetAsync(P("/P/Thinkers/Ayn Rand.md"), Ct))!.Source);
        Assert.Null(await Content("/P/Thinkers/Friedrich Schiller.md"));
    }

    [Fact]
    public async Task A_folder_copy_within_the_vault_skips_its_articles()
    {
        Article("/W/Thinkers/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");
        _store.Put(new StoredNote(P("/W/Thinkers/mine.md"), "Mine\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server));

        var result = await Run("cp /W/Thinkers/ /W/More/");

        Assert.False(result.IsError, result.Output);
        Assert.Contains("/W/Thinkers/Friedrich Schiller.md (already in /W/Thinkers/Friedrich Schiller.md)", result.Output);
        Assert.Equal("Mine\n", await Content("/W/More/Thinkers/mine.md"));
        Assert.Null(await Content("/W/More/Thinkers/Friedrich Schiller.md"));
    }

    [Fact]
    public async Task A_folder_move_leaves_a_skipped_article_where_it_is()
    {
        Article("/W/Thinkers/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");
        Article("/W/Thinkers/Ayn Rand.md", "Q132524", "Ayn Rand");
        Article("/P/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");

        var result = await Run("mv /W/Thinkers/ /P/");

        Assert.False(result.IsError, result.Output);
        Assert.Contains("/W/Thinkers/Friedrich Schiller.md (already in /P/Friedrich Schiller.md)", result.Output);
        Assert.NotNull(await Content("/W/Thinkers/Friedrich Schiller.md"));
        Assert.Null(await Content("/W/Thinkers/Ayn Rand.md"));
        Assert.NotNull((await _store.GetAsync(P("/P/Thinkers/Ayn Rand.md"), Ct))!.Source);
    }

    [Fact]
    public async Task A_folder_moves_though_an_article_it_leaves_has_a_picture_not_for_AI()
    {
        Article("/W/Thinkers/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");
        Article("/P/Friedrich Schiller.md", "Q22670", "Friedrich Schiller");
        _store.Put(_store.AddAttachment("/W/Thinkers/.wikipedia/Friedrich Schiller/a.png") with { SourceOf = P("/W/Thinkers/Friedrich Schiller.md"), NotForAi = new(Mine: true, Owner: false) });

        var result = await Run("mv /W/Thinkers/ /P/");

        Assert.False(result.IsError, result.Output);
    }
}
