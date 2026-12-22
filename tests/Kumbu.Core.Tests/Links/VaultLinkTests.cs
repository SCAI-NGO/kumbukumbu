// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Links;

/// <summary>Links by web address (links across vaults design): reading them, where they lead, what links to a note, and mv.</summary>
public class VaultLinkTests
{
    private const string Work = "0123456789abcdef0123456789abcdef";
    private const string Home = "fedcba9876543210fedcba9876543210";
    private const string Foreign = "11111111111111111111111111111111";

    private static string At(string id, string path) => $"https://kumbu.example.org/n/{id}/{path}";

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    [Theory]
    [InlineData("[Plan]({0})", "a/My%20Plan.md", "/a/My Plan.md", "")]
    [InlineData("[Plan](<{0}> \"title\")", "a/plan.md#Next%20steps", "/a/plan.md", "#Next%20steps")]
    [InlineData("see {0}.", "plan.md", "/plan.md", "")]
    [InlineData("see <{0}>", "plan.md#^goal", "/plan.md", "#^goal")]
    [InlineData("| {0} |", "caf%C3%A9.md", "/café.md", "")]
    // The same cases as web/src/note/VaultAddressLink.test.tsx: both read an address alike.
    [InlineData("参照{0}", "plan.md", "/plan.md", "")]
    [InlineData("_{0}_", "plan.md", "/plan.md", "")]
    [InlineData("(see {0})", "plan(b).md", "/plan(b).md", "")]
    [InlineData("[x](<{0}>)", "My Plan.md", "/My Plan.md", "")]
    [InlineData("[x]({0})", "a(b).md", "/a(b).md", "")]
    [InlineData("[x]({0})", "a\\_b.md", "/a_b.md", "")]
    public void An_address_is_read_in_every_form(string line, string path, string expected, string subpath)
    {
        var link = Assert.Single(VaultLink.Parse("x\n" + string.Format(line, At(Work, path)) + "\n"));

        Assert.Equal((1, At(Work, path), Work, expected, subpath), (link.Line, link.Raw, link.VaultId, link.Path.Value, link.Subpath));
        Assert.Equal(string.Format(line, link.Raw).IndexOf(link.Raw, StringComparison.Ordinal), link.Start);
    }

    [Theory]
    [InlineData("`https://kumbu.example.org/n/0123456789abcdef0123456789abcdef/a.md`")]
    [InlineData("```\nhttps://kumbu.example.org/n/0123456789abcdef0123456789abcdef/a.md\n```")]
    [InlineData("https://kumbu.example.org/n/0123456789ABCDEF0123456789ABCDEF/a.md")]
    [InlineData("https://kumbu.example.org/n/0123/a.md")]
    [InlineData("https://kumbu.example.org/x/n/0123456789abcdef0123456789abcdef/a.md")]
    [InlineData("https://kumbu.example.org/n/0123456789abcdef0123456789abcdef/a/../../b.md")]
    [InlineData("https://kumbu.example.org/n/0123456789abcdef0123456789abcdef/a%2Fb.md")]
    [InlineData("https://kumbu.example.org/n/0123456789abcdef0123456789abcdef/%2E%2E/b.md")]
    [InlineData("/n/0123456789abcdef0123456789abcdef/a.md")]
    public void Anything_else_is_no_address(string content) => Assert.Empty(VaultLink.Parse(content));

    private readonly InMemoryNoteStore _store = new(
        ("/Work/projects/plan.md", "The plan\n"),
        ("/Work/list.md", $"[p]({At(Work, "projects/plan.md")}) and [[plan]]\n"),
        ("/Home/diary.md", $"Did [Plan]({At(Work, "projects/plan.md")}#Goal) today\n{At(Foreign, "secret.md")}\n{At(Work, "gone.md")}\n"));

    private readonly Shell _sh;

    public VaultLinkTests()
    {
        _store.Ids["Work"] = Work;
        _store.Ids["Home"] = Home;
        _sh = Shell(new FixedCaller(Writers.Dev));
    }

    private Shell Shell(ICaller caller)
    {
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        return new Shell(_store, new NoteWriter(_store, time, caller), new NoteMover(_store, time, caller));
    }

    private async Task<string> Run(string line) => (await _sh.RunAsync(line, CancellationToken.None)).Output;

    private async Task<string> Content(string path) => (await _store.ReadAsync(P(path), CancellationToken.None))!;

    [Fact]
    public async Task Links_says_where_an_address_leads_and_never_mentions_a_vault_that_cant_be_opened()
    {
        Assert.Equal(
            $"1: {At(Work, "projects/plan.md")}#Goal → /Work/projects/plan.md\n3: {At(Work, "gone.md")} → not found: /Work/gone.md",
            (await Run("links /Home/diary.md")).TrimEnd());
        Assert.Equal($"/Home/diary.md:3: {At(Work, "gone.md")} → not found: /Work/gone.md", (await Run("links /Home")).TrimEnd());
    }

    [Fact]
    public async Task Backlinks_come_from_every_vault_once_a_line()
    {
        Assert.Equal(
            $"/Work/list.md:1:[p]({At(Work, "projects/plan.md")}) and [[plan]]\n/Home/diary.md:1:Did [Plan]({At(Work, "projects/plan.md")}#Goal) today",
            (await Run("backlinks /Work/projects/plan.md")).TrimEnd());

        _store.Ids.Remove("Home");
        Assert.DoesNotContain("Home", await Run("backlinks /Work/projects/plan.md"));
    }

    [Fact]
    public async Task Without_the_targets_id_nothing_crosses()
    {
        _store.Ids.Remove("Work");

        Assert.Equal("(no links)", await Run("links /Home/diary.md"));
        Assert.DoesNotContain("Home", await Run("backlinks /Work/projects/plan.md"));
    }

    [Fact]
    public async Task A_drives_files_are_no_backlinks_and_arent_read()
    {
        _store.Infos["Home"] = new VaultInfo(null, AccessLevel.Owner, Shared: false, Drive: true);
        _store.DrivesDown = true;

        Assert.DoesNotContain("Home", await Run("backlinks /Work/projects/plan.md"));
    }

    [Fact]
    public async Task A_move_rewrites_the_address_in_its_vault_and_in_ones_own()
    {
        var said = await Run("mv /Work/projects/plan.md \"/Work/My Plan.md\"");

        Assert.Equal($"[p]({At(Work, "My%20Plan.md")}) and [[My Plan]]\n", await Content("/Work/list.md"));
        Assert.StartsWith($"Did [Plan]({At(Work, "My%20Plan.md")}#Goal) today\n", await Content("/Home/diary.md"));
        Assert.EndsWith("; rewrote 3 links in /Home/diary.md, /Work/list.md", said);
    }

    [Fact]
    public async Task In_a_vault_others_read_the_address_stays_and_is_followed()
    {
        _store.Infos["Home"] = new VaultInfo(null, AccessLevel.Owner, Shared: true);
        var before = await Content("/Home/diary.md");

        var said = await Run("mv /Work/projects/ /Work/plans/");

        Assert.Equal(before, await Content("/Home/diary.md"));
        Assert.EndsWith("; 1 link in Home keeps the old web address, as others read that vault: it leads here for 30 days", said);
        Assert.Contains("→ /Work/plans/plan.md (moved from /Work/projects/plan.md)", await Run("links /Home/diary.md"));
        Assert.Contains("/Home/diary.md:1:", await Run("backlinks /Work/plans/plan.md"));

        await Run("mv /Work/plans/plan.md /Work/p.md");
        Assert.Contains("→ /Work/p.md (moved from /Work/projects/plan.md)", await Run("links /Home/diary.md"));
    }

    [Fact]
    public async Task A_member_of_another_persons_vault_never_changes_it_by_a_move()
    {
        _store.Infos["Home"] = new VaultInfo("\"Bob\"", AccessLevel.Owner, Shared: false);
        var before = await Content("/Home/diary.md");

        await Run("mv /Work/projects/plan.md /Work/p.md");

        Assert.Equal(before, await Content("/Home/diary.md"));
    }

    [Fact]
    public async Task What_lies_at_the_old_place_now_comes_first()
    {
        _store.Infos["Home"] = new VaultInfo(null, AccessLevel.Owner, Shared: true);
        await Run("mv /Work/projects/plan.md /Work/p.md");
        _store.Put(new StoredNote(P("/Work/projects/plan.md"), "new\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server));

        Assert.Contains("→ /Work/projects/plan.md\n", await Run("links /Home/diary.md"));
        Assert.DoesNotContain("Home", await Run("backlinks /Work/p.md"));
    }

    [Fact]
    public async Task A_move_stands_where_an_address_cant_be_rewritten()
    {
        var sh = Shell(new FixedCaller(Writers.Dev, v => v == "Work"));

        var said = await sh.RunAsync("mv /Work/projects/plan.md /Work/p.md", CancellationToken.None);

        Assert.False(said.IsError);
        Assert.EndsWith("; the old web address may still stand in /Home/diary.md and leads here for 30 days", said.Output);
        Assert.NotNull(await Content("/Work/p.md"));
    }

    [Fact]
    public async Task A_move_stands_where_another_writer_or_the_database_stops_the_rewrite()
    {
        _store.Contended = p => p == P("/Home/diary.md");
        var changed = await _sh.RunAsync("mv /Work/projects/plan.md /Work/p.md", CancellationToken.None);
        Assert.False(changed.IsError);
        Assert.EndsWith("; the old web address may still stand in /Home/diary.md and leads here for 30 days", changed.Output);

        _store.Contended = p => p == P("/Home/diary.md") ? throw new TimeoutException() : false;
        _store.Put(new StoredNote(P("/Home/diary.md"), At(Work, "p.md") + "\n", 5, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server));
        var failed = await _sh.RunAsync("mv /Work/p.md /Work/q.md", CancellationToken.None);
        Assert.False(failed.IsError);
        Assert.EndsWith("; the old web address may still stand in Home and leads here for 30 days", failed.Output);
        Assert.NotNull(await Content("/Work/q.md"));
        Assert.Contains("→ /Work/q.md (moved from /Work/p.md)", await Run("links /Home/diary.md"));
    }

    [Fact]
    public async Task A_line_that_may_mean_the_note_and_holds_its_address_means_it()
    {
        _store.Put(new StoredNote(P("/Work/other/plan.md"), "Other\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server));

        Assert.DoesNotContain("ambiguous", (await Run("backlinks /Work/projects/plan.md")).Split("/Home/")[0]);
    }

    [Fact]
    public async Task Keep_links_keeps_addresses()
    {
        var before = await Content("/Home/diary.md");
        await Run("mv --keep-links /Work/projects/plan.md /Work/p.md");
        Assert.Equal(before, await Content("/Home/diary.md"));
    }

    [Fact]
    public async Task A_moved_note_that_names_itself_answers_with_its_last_version()
    {
        _store.Put(new StoredNote(P("/Work/self.md"), $"me: {At(Work, "self.md")}\n", 1, Writers.Seed, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server));

        var said = await _sh.RunAsync("mv /Work/self.md /Work/me.md", CancellationToken.None);

        Assert.Equal($"me: {At(Work, "me.md")}\n", await Content("/Work/me.md"));
        Assert.Equal((await _store.GetAsync(P("/Work/me.md"), CancellationToken.None))!.Version, said.Version!.Token);
    }
}
