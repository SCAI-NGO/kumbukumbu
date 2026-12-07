// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Tags;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Tags;

/// <summary>Rename tag… (teamwork design §3): a tag and every tag nested below it, in the text as <see cref="TagReader"/>
/// reads tags and in the frontmatter's <c>tags</c>, through a previewed plan.</summary>
public class TagRenamerTests
{
    private readonly InMemoryNoteStore _store = new(
        ("/Work/a.md", "---\ntags:\n  - projekt\n  - other\n---\nNotes on #projekt and #projekt/x.\n"),
        ("/Work/sub/b.md", "Only #Projekt here.\n"),
        ("/Work/c.md", "No tag at all.\n"),
        ("/Ideas/d.md", "#projekt elsewhere\n"));

    private readonly FakeTimeProvider _time = new(InMemoryNoteStore.Seeded.AddDays(1));
    private readonly Plans _plans = new();

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private TagRenamer Renamer(ICaller? caller = null) => new(_store, _time, _plans, caller ?? new FixedCaller(Writers.Dev));

    private async Task<string> Content(string path) => (await _store.ReadAsync(P(path), Ct))!;

    private static string? Renamed(string content, string from, string to) => TagRenamer.Rewrite(content, from, to)?.Content;

    [Theory]
    // Inline, as the reader reads tags: after whitespace or at a line's start, the new spelling as typed.
    [InlineData("#projekt", "projekt", "project", "#project")]
    [InlineData("text #Projekt, more #PROJEKT.", "projekt", "Project", "text #Project, more #Project.")]
    [InlineData("- [ ] task #projekt\n", "projekt", "project", "- [ ] task #project\n")]
    // Nested tags keep what follows the renamed prefix; a parent is not renamed for its child.
    [InlineData("#projekt/x #projekt/X/y", "projekt", "project/kumbu", "#project/kumbu/x #project/kumbu/X/y")]
    [InlineData("#a #a/b", "a/b", "c", "#a #c")]
    [InlineData("#projekt/", "projekt", "project", "#project/")]
    // A tag that only begins with the name is another tag.
    [InlineData("#projekt-other #projekte #projektx/y", "projekt", "project", null)]
    // Code, comments, HTML and links are left alone.
    [InlineData("`#projekt` #projekt", "projekt", "p", "`#projekt` #p")]
    [InlineData("```\n#projekt\n```\n#projekt", "projekt", "p", "```\n#projekt\n```\n#p")]
    [InlineData("text\n\n    #projekt code", "projekt", "p", null)]
    [InlineData("<!-- #projekt --> %% #projekt %% #projekt", "projekt", "p", "<!-- #projekt --> %% #projekt %% #p")]
    [InlineData("<span title=\"x #projekt\">y</span> [[Note#projekt]] word#projekt", "projekt", "p", null)]
    [InlineData("# projekt heading\n## projekt", "projekt", "p", null)]
    // Line endings and the rest of a line stay byte for byte.
    [InlineData("one #projekt\r\ntwo #projekt\r\n", "projekt", "p", "one #p\r\ntwo #p\r\n")]
    // Unicode, matched without regard to case.
    [InlineData("#Grüße #grüsse", "grüße", "hallo", "#hallo #grüsse")]
    public void Inline(string content, string from, string to, string? expected) => Assert.Equal(expected, Renamed(content, from, to));

    [Theory]
    // A block list, at either indent, quoted or with a '#', the rest of the frontmatter byte for byte.
    [InlineData("---\ntitle: X\ntags:\n  - projekt\n  - other\ndate: 2026-01-01\n---\n", "projekt", "project",
        "---\ntitle: X\ntags:\n  - project\n  - other\ndate: 2026-01-01\n---\n")]
    [InlineData("---\ntags:\n- Projekt/a\n- \"projekt\"\n- '#projekt/b'\n---\n", "projekt", "p",
        "---\ntags:\n- p/a\n- \"p\"\n- '#p/b'\n---\n")]
    // An inline list, a single value and the older "a, b" and "a b".
    [InlineData("---\ntags: [projekt, \"#projekt/x\", other]\n---\n", "projekt", "p", "---\ntags: [p, \"#p/x\", other]\n---\n")]
    [InlineData("---\ntags: projekt\n---\n", "projekt", "p", "---\ntags: p\n---\n")]
    [InlineData("---\ntags: other, projekt\n---\n", "projekt", "p", "---\ntags: other, p\n---\n")]
    [InlineData("---\ntags: other projekt\n---\n", "projekt", "p", "---\ntags: other p\n---\n")]
    [InlineData("---\n\"tags\": [projekt]\n---\n", "projekt", "p", "---\n\"tags\": [p]\n---\n")]
    // Other keys holding the word are not tags.
    [InlineData("---\ntitle: projekt\naliases: [projekt]\n---\n", "projekt", "p", null)]
    // The frontmatter reads "true" as text, but "null" as no value: that one is quoted, so it stays a tag.
    [InlineData("---\ntags: [projekt]\n---\n", "projekt", "true", "---\ntags: [true]\n---\n")]
    [InlineData("---\ntags:\n  - projekt\n---\n", "projekt", "null", "---\ntags:\n  - \"null\"\n---\n")]
    // Frontmatter and text together.
    [InlineData("---\ntags: [projekt]\n---\n#projekt", "projekt", "p", "---\ntags: [p]\n---\n#p")]
    public void Frontmatter(string content, string from, string to, string? expected) => Assert.Equal(expected, Renamed(content, from, to));

    [Theory]
    // Renaming into a tag the list holds is a merge: the list keeps it once, the first place it stands.
    [InlineData("---\ntags:\n  - a\n  - b\n  - c\n---\n", "a", "b", "---\ntags:\n  - b\n  - c\n---\n")]
    [InlineData("---\ntags:\n  - b\n  - A\n---\n", "a", "B", "---\ntags:\n  - b\n---\n")]
    [InlineData("---\ntags: [a, b, c]\n---\n", "a", "b", "---\ntags: [b, c]\n---\n")]
    [InlineData("---\ntags: [c, b, a]\n---\n", "a", "b", "---\ntags: [c, b]\n---\n")]
    [InlineData("---\ntags: a, b\n---\n", "a", "b", "---\ntags: b\n---\n")]
    [InlineData("---\ntags: [a/x, b/x]\n---\n", "a", "b", "---\ntags: [b/x]\n---\n")]
    // Duplicates the rename didn't make are not its business.
    [InlineData("---\ntags: [c, c, a]\n---\n", "a", "b", "---\ntags: [c, c, b]\n---\n")]
    // The text is not merged: two tags on a line stay two.
    [InlineData("#a #b", "a", "b", "#b #b")]
    public void Merge(string content, string from, string to, string? expected) => Assert.Equal(expected, Renamed(content, from, to));

    [Fact]
    public void The_changed_lines_show_before_and_after_and_a_merged_list_item_goes()
    {
        var rewrite = TagRenamer.Rewrite("---\ntags:\n  - a\n  - b\n---\ntext #a\nno\n", "a", "b")!;

        Assert.Equal(
            [new TagRenameLine(3, "  - a", "  - b"), new TagRenameLine(4, "  - b", null), new TagRenameLine(6, "text #a", "text #b")],
            rewrite.Lines);
        Assert.Equal(2, rewrite.Count);
    }

    [Fact]
    public async Task Preview_lists_every_changed_line_by_note_and_writes_nothing()
    {
        var (preview, error) = await Renamer().PreviewAsync("/Work", "#projekt", "project/kumbu", Ct);

        Assert.Null(error);
        Assert.Equal(["/Work/a.md", "/Work/sub/b.md"], preview!.Notes.Select(n => n.Path));
        Assert.Equal(
            [new TagRenameLine(3, "  - projekt", "  - project/kumbu"), new TagRenameLine(6, "Notes on #projekt and #projekt/x.", "Notes on #project/kumbu and #project/kumbu/x.")],
            preview.Notes[0].Lines);
        Assert.Equal(4, preview.Total);
        Assert.NotNull(preview.Plan);
        Assert.Empty(preview.LeftOut);
        Assert.Equal("Only #Projekt here.\n", await Content("/Work/sub/b.md"));
    }

    [Fact]
    public async Task Preview_without_the_tag_has_no_plan()
    {
        var (preview, error) = await Renamer().PreviewAsync("/Work", "absent", "present", Ct);

        Assert.Null(error);
        Assert.Empty(preview!.Notes);
        Assert.Null(preview.Plan);
    }

    [Theory]
    [InlineData("projekt", "two words")]
    [InlineData("projekt", "123")]
    [InlineData("projekt", "a.b")]
    [InlineData("12", "project")]
    public async Task A_name_that_cannot_be_a_tag_is_refused(string from, string to)
    {
        var (preview, error) = await Renamer().PreviewAsync("/Work", from, to, Ct);

        Assert.Null(preview);
        Assert.Contains("can't be a tag", error!.Output);
    }

    [Fact]
    public async Task A_rename_to_itself_is_refused_but_a_new_case_is_a_rename()
    {
        var (same, error) = await Renamer().PreviewAsync("/Work", "projekt", "#projekt", Ct);
        var (cased, _) = await Renamer().PreviewAsync("/Work", "projekt", "Projekt", Ct);

        Assert.Null(same);
        Assert.Contains("nothing to do", error!.Output);
        Assert.Equal(["/Work/a.md"], cased!.Notes.Select(n => n.Path));
    }

    [Fact]
    public async Task Apply_renames_in_one_batch_under_the_callers_changeset()
    {
        var renamer = Renamer();
        var (preview, _) = await renamer.PreviewAsync("/Work", "projekt", "project", Ct);
        var commits = _store.Commits;

        var (result, error, changed) = await renamer.ApplyAsync("/Work", "projekt", "project", preview!.Plan!, Ct);

        Assert.Null(error);
        Assert.Empty(changed);
        Assert.Equal(4, result!.Renamed);
        Assert.Equal(["/Work/a.md", "/Work/sub/b.md"], result.Versions.Select(v => v.Path));
        Assert.Equal(commits + 1, _store.Commits);
        Assert.Equal("---\ntags:\n  - project\n  - other\n---\nNotes on #project and #project/x.\n", await Content("/Work/a.md"));
        Assert.Equal("Only #project here.\n", await Content("/Work/sub/b.md"));
        Assert.Equal("#projekt elsewhere\n", await Content("/Ideas/d.md"));
        var a = (await _store.GetAsync(P("/Work/a.md"), Ct))!;
        var b = (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!;
        Assert.Equal("dev (tags rename)", a.LastWriter);
        Assert.NotNull(a.Changeset);
        Assert.Equal(a.Changeset, b.Changeset);
    }

    [Fact]
    public async Task A_stale_plan_answers_the_changed_notes_and_changes_nothing()
    {
        var renamer = Renamer();
        var (preview, _) = await renamer.PreviewAsync("/Work", "projekt", "project", Ct);
        var b = (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!;
        await _store.TryReplaceAsync(b, NoteWriter.Next(b, "Only #projekt, changed.\n", "other", WriterRef.Server, _time.GetUtcNow().UtcDateTime), Ct);

        var (result, error, changed) = await renamer.ApplyAsync("/Work", "projekt", "project", preview!.Plan!, Ct);

        Assert.Null(result);
        Assert.Contains("changed since the preview", error!.Output);
        Assert.Equal(["/Work/sub/b.md"], changed);
        Assert.Contains("#projekt and", await Content("/Work/a.md"));
    }

    [Fact]
    public async Task A_plan_is_for_its_own_call_and_works_once()
    {
        var renamer = Renamer();
        var (preview, _) = await renamer.PreviewAsync("/Work", "projekt", "project", Ct);

        var (_, other, _) = await renamer.ApplyAsync("/Work", "projekt", "projects", preview!.Plan!, Ct);
        var (first, _, _) = await renamer.ApplyAsync("/Work", "projekt", "project", preview.Plan!, Ct);
        var (_, again, _) = await renamer.ApplyAsync("/Work", "projekt", "project", preview.Plan!, Ct);

        Assert.Contains("another path", other!.Output);
        Assert.NotNull(first);
        Assert.Contains("already applied", again!.Output);
    }

    [Fact]
    public async Task Board_md_is_left_out_below_maintain_and_named()
    {
        var store = new InMemoryNoteStore(("/Work/Board/Board.md", "## Doing\n\n- [ ] card #projekt\n"), ("/Work/a.md", "#projekt\n"));
        TagRenamer Renamer(ICaller caller) => new(store, _time, _plans, caller);
        var writer = new FixedCaller("member", LevelOf: _ => AccessLevel.Write);
        var maintainer = new FixedCaller("maintainer", LevelOf: _ => AccessLevel.Maintain);

        var (asWriter, _) = await Renamer(writer).PreviewAsync("/Work", "projekt", "project", Ct);
        var (asMaintainer, _) = await Renamer(maintainer).PreviewAsync("/Work", "projekt", "project", Ct);

        Assert.DoesNotContain("/Work/Board/Board.md", asWriter!.Notes.Select(n => n.Path));
        Assert.Equal([new TagLeftOut("/Work/Board/Board.md", TagLeftOut.Structural)], asWriter.LeftOut);
        Assert.Contains("/Work/Board/Board.md", asMaintainer!.Notes.Select(n => n.Path));
        Assert.Empty(asMaintainer.LeftOut);

        var (result, error, _) = await Renamer(writer).ApplyAsync("/Work", "projekt", "project", asWriter.Plan!, Ct);
        Assert.Null(error);
        Assert.DoesNotContain("/Work/Board/Board.md", result!.Versions.Select(v => v.Path));
        Assert.Equal("## Doing\n\n- [ ] card #projekt\n", await store.ReadAsync(P("/Work/Board/Board.md"), Ct));
        Assert.Equal("#project\n", await store.ReadAsync(P("/Work/a.md"), Ct));
    }

    [Fact]
    public async Task A_note_whose_frontmatter_tags_it_cannot_follow_is_left_out_and_named()
    {
        var store = new InMemoryNoteStore(("/Work/odd.md", "---\ntags: \"projekt\n  other\"\n---\n#projekt\n"), ("/Work/a.md", "#projekt\n"));

        var (preview, _) = await new TagRenamer(store, _time, _plans, new FixedCaller(Writers.Dev)).PreviewAsync("/Work", "projekt", "project", Ct);

        Assert.Equal(["/Work/a.md"], preview!.Notes.Select(n => n.Path));
        Assert.Equal([new TagLeftOut("/Work/odd.md", TagLeftOut.Frontmatter)], preview.LeftOut);
    }

    [Fact]
    public async Task A_reader_may_not_rename()
    {
        var reader = new FixedCaller("reader", LevelOf: _ => AccessLevel.Read);

        var (preview, error) = await Renamer(reader).PreviewAsync("/Work", "projekt", "project", Ct);

        Assert.Null(preview);
        Assert.NotNull(error!.Code);
    }

    [Fact]
    public async Task A_path_that_is_not_there_is_no_such_file()
    {
        var (_, error) = await Renamer().PreviewAsync("/Work/nowhere", "projekt", "project", Ct);

        Assert.EndsWith("No such file or directory", error!.Output);
    }
}
