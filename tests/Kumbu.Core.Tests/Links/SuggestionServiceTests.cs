// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Kumbu.Core.Tests.Sh;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Links;

public class SuggestionServiceTests
{
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 11, 22, 21, 0, 0, TimeSpan.Zero));

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private SuggestionService Service(InMemoryNoteStore store, ICaller? caller = null) =>
        new(store, new NoteWriter(store, _time, caller ?? new FixedCaller(Writers.Dev)));

    private static async Task<string?> Content(InMemoryNoteStore store, string path) => await store.ReadAsync(P(path), Ct);

    private static void Ok(ShellResult result) => Assert.False(result.IsError, result.Output);

    [Fact]
    public async Task Add_link_starts_a_related_section_at_the_end()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "# A\n\nText.\n"), ("/Work/Deep/b.md", "B\n"));

        var result = await Service(store).AddLinkAsync("/Work/a.md", "/Work/Deep/b.md", Ct);

        Ok(result);
        Assert.Equal("# A\n\nText.\n\n## Related\n\n- [[b]]\n", await Content(store, "/Work/a.md"));
        Assert.Equal((await store.GetAsync(P("/Work/a.md"), Ct))!.Version, result.Version?.Token);
    }

    [Fact]
    public async Task Add_link_appends_to_an_existing_related_section_before_the_next_heading()
    {
        const string before = "# A\n\n## related\n\n- [[x]]\n\n## Later\nMore.\n";
        var store = new InMemoryNoteStore(("/Work/a.md", before), ("/Work/b.md", "B\n"), ("/Work/x.md", "X\n"));

        Ok(await Service(store).AddLinkAsync("/Work/a.md", "/Work/b.md", Ct));

        Assert.Equal("# A\n\n## related\n\n- [[x]]\n- [[b]]\n\n## Later\nMore.\n", await Content(store, "/Work/a.md"));
    }

    [Fact]
    public async Task Add_link_keeps_crlf_and_a_note_without_a_final_newline()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "Line\r\nLast"), ("/Work/b.md", "B\n"));

        Ok(await Service(store).AddLinkAsync("/Work/a.md", "/Work/b.md", Ct));

        Assert.Equal("Line\r\nLast\r\n\r\n## Related\r\n\r\n- [[b]]\r\n", await Content(store, "/Work/a.md"));
    }

    [Fact]
    public async Task Add_link_writes_the_path_when_the_name_is_ambiguous()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A\n"), ("/Work/One/b.md", "B\n"), ("/Work/Two/b.md", "B too\n"));

        Ok(await Service(store).AddLinkAsync("/Work/a.md", "/Work/Two/b.md", Ct));

        Assert.EndsWith("- [[Two/b]]\n", await Content(store, "/Work/a.md"));
    }

    [Fact]
    public async Task Add_link_writes_the_path_when_a_note_of_the_name_lies_in_another_folder()
    {
        // The resolver prefers the note beside the source, but the bare name would still name two notes of the vault.
        var store = new InMemoryNoteStore(("/Work/Diving/a.md", "A\n"), ("/Work/Diving/b.md", "B\n"), ("/Work/Furniture/B.md", "B elsewhere\n"));

        Ok(await Service(store).AddLinkAsync("/Work/Diving/a.md", "/Work/Diving/b.md", Ct));

        Assert.EndsWith("- [[Diving/b]]\n", await Content(store, "/Work/Diving/a.md"));
    }

    [Fact]
    public async Task Add_link_again_writes_nothing()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A\n\n## Related\n\n- [[b]]\n"), ("/Work/b.md", "B\n"));
        var before = (await store.GetAsync(P("/Work/a.md"), Ct))!.Revision;

        Ok(await Service(store).AddLinkAsync("/Work/a.md", "/Work/b.md", Ct));

        Assert.Equal(before, (await store.GetAsync(P("/Work/a.md"), Ct))!.Revision);
    }

    [Theory]
    [InlineData("/Work/a.md", "/Other/b.md")]
    [InlineData("/Work/a.md", "/Work/a.md")]
    [InlineData("/Work/a.md", "/Work/missing.md")]
    [InlineData("/Work/missing.md", "/Work/b.md")]
    [InlineData("/Work/a.md", "/Work/pic.png")]
    public async Task Add_link_refuses_what_is_no_pair_of_notes_in_one_vault(string path, string target)
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A\n"), ("/Work/b.md", "B\n"), ("/Other/b.md", "B\n"));

        Assert.True((await Service(store).AddLinkAsync(path, target, Ct)).IsError);
        Assert.Equal("A\n", await Content(store, "/Work/a.md"));
    }

    [Fact]
    public async Task Add_link_needs_the_right_to_write()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A\n"), ("/Work/b.md", "B\n"));

        store.Infos["Work"] = new VaultInfo("\"Alice\"", AccessLevel.Read, true);

        var result = await Service(store, new FixedCaller("bob", LevelOf: _ => AccessLevel.Read)).AddLinkAsync("/Work/a.md", "/Work/b.md", Ct);

        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.Refused, result.Kind);
    }

    [Fact]
    public async Task Not_related_is_kept_in_the_properties_and_undone()
    {
        const string before = "---\ntitle: A\n---\nText.\n";
        var store = new InMemoryNoteStore(("/Work/a.md", before), ("/Work/Deep/b.md", "B\n"), ("/Work/c.md", "C\n"));
        var service = Service(store);

        Ok(await service.NotRelatedAsync("/Work/a.md", "/Work/Deep/b.md", undo: false, Ct));
        Ok(await service.NotRelatedAsync("/Work/a.md", "/Work/c.md", undo: false, Ct));
        Assert.Equal("---\ntitle: A\nnot-related: [\"Deep/b\", c]\n---\nText.\n", await Content(store, "/Work/a.md"));

        Ok(await service.NotRelatedAsync("/Work/a.md", "/Work/Deep/b.md", undo: true, Ct));
        Ok(await service.NotRelatedAsync("/Work/a.md", "/Work/c.md", undo: true, Ct));
        Assert.Equal(before, await Content(store, "/Work/a.md"));
    }

    [Fact]
    public async Task Not_related_is_undone_for_a_note_that_is_gone()
    {
        // The properties' (x) takes out an entry whose note was deleted since: undoing needs no note to point at.
        var store = new InMemoryNoteStore(("/Work/a.md", "---\nnot-related: [gone, c]\n---\nText.\n"), ("/Work/c.md", "C\n"));
        var service = Service(store);

        Ok(await service.NotRelatedAsync("/Work/a.md", "/Work/gone.md", undo: true, Ct));
        Assert.Equal("---\nnot-related: [c]\n---\nText.\n", await Content(store, "/Work/a.md"));
        Assert.Equal(ShellErrorKind.NotFound, (await service.NotRelatedAsync("/Work/a.md", "/Work/gone.md", undo: false, Ct)).Kind);
    }

    [Fact]
    public async Task Not_related_refuses_a_note_whose_frontmatter_does_not_parse()
    {
        const string broken = "---\ntitle: [A\n---\nText.\n";
        var store = new InMemoryNoteStore(("/Work/a.md", broken), ("/Work/b.md", "B\n"));

        Assert.True((await Service(store).NotRelatedAsync("/Work/a.md", "/Work/b.md", undo: false, Ct)).IsError);
        Assert.Equal(broken, await Content(store, "/Work/a.md"));
    }

    [Fact]
    public void Not_related_reads_paths_names_and_links()
    {
        var a = P("/Work/a.md");
        var read = NotRelated.Of(a, "---\nnot-related:\n  - Deep/b\n  - \"[[c]]\"\n  - Deep/d.md\n---\n");

        Assert.Equal(["/Work/Deep/b.md", "/Work/Deep/d.md", "/Work/c.md"], read.Select(p => p.Value).Order(StringComparer.Ordinal));
        Assert.Empty(NotRelated.Of(a, "No frontmatter, not-related: b\n"));
    }

    [Fact]
    public void A_pair_is_rejected_from_either_side()
    {
        var a = new Note(P("/Work/a.md"), "---\nnot-related: [b]\n---\n");
        var b = new Note(P("/Work/b.md"), "B\n");
        var c = new Note(P("/Work/c.md"), "---\nnot-related: [a]\n---\n");

        var leftOut = NotRelated.LeftOutFor(a);

        Assert.True(leftOut(b));
        Assert.True(leftOut(c));
        Assert.False(leftOut(new Note(P("/Work/d.md"), "D\n")));
    }

    [Fact]
    public void A_not_related_entry_names_a_note_of_its_own_vault_only()
    {
        const string Entries = "---\nnot-related: [\"../Home/Mine\", \"Deep/../../Home/Mine\", \"[[../Home/Mine]]\", \"./b\", \"Deep/c\"]\n---\n";

        Assert.Equal([P("/Work/Deep/c.md")], NotRelated.Of(P("/Work/a.md"), Entries));
    }

    [Theory]
    [InlineData("/Work/C# tips.md", "- [C# tips](/C%23%20tips.md)")]
    [InlineData("/Work/Plan#Budget.md", "- [Plan#Budget](/Plan%23Budget.md)")]
    [InlineData("/Work/a^b.md", "- [a^b](/a%5Eb.md)")]
    [InlineData("/Work/x]] and [[Plan.md", @"- [x\]\] and \[\[Plan](/x%5D%5D%20and%20%5B%5BPlan.md)")]
    [InlineData("/Work/[draft] notes.md", @"- [\[draft\] notes](/%5Bdraft%5D%20notes.md)")]
    [InlineData("/Work/Deep/C# tips.md", "- [C# tips](/Deep/C%23%20tips.md)")]
    public async Task Add_link_links_a_note_whose_name_holds_a_sign_a_wiki_link_reads_as_its_own_with_a_markdown_link_to_its_path(
        string target, string line)
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A\n"), ("/Work/Plan.md", "Plan\n"), ("/Work/Budget.md", "Budget\n"), (target, "Target\n"));

        Ok(await Service(store).AddLinkAsync("/Work/a.md", target, Ct));

        var written = await Content(store, "/Work/a.md");
        Assert.Equal($"A\n\n## Related\n\n{line}\n", written);
        var resolver = new LinkResolver("Work", await store.ListNotesUnderAsync(P("/Work"), Ct));
        var link = Assert.Single(NoteLink.Parse(written!));
        var resolved = resolver.Resolve(P("/Work/a.md"), link);
        Assert.Equal(LinkKind.Note, resolved.Kind);
        Assert.Equal(P(target), resolved.Target);
    }

    [Theory]
    [InlineData("/Work/a|b.md", "'a|b.md' contains '|', which Windows can't store")]
    [InlineData("/Work/x\n- [[Plan]].md", "'x\n- [[Plan]].md' contains a control character")]
    public async Task Add_link_refuses_a_target_whose_name_no_writer_could_make(string target, string problem)
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A\n"), ("/Work/Plan.md", "Plan\n"), (target, "Target\n"));

        var result = await Service(store).AddLinkAsync("/Work/a.md", target, Ct);

        Assert.True(result.IsError);
        Assert.Equal($"similar: {problem}", result.Output);
        Assert.Equal("A\n", await Content(store, "/Work/a.md"));
    }
}
