// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary>Two notes, one linking to the other, moved into another vault one after the other: once both are there, the
/// link leads to its note again (ADR 0221), whichever went first and wherever each one lies now.</summary>
public class LinksAfterMovesAcrossTests
{
    private const string V1 = "0123456789abcdef0123456789abcdef";
    private const string V2 = "fedcba9876543210fedcba9876543210";
    private const string V3 = "00112233445566778899aabbccddeeff";

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static (InMemoryNoteStore Store, Shell Shell) With(params (string Path, string Content)[] notes)
    {
        var store = new InMemoryNoteStore(notes);
        foreach (var (name, id) in new[] { ("W", V1), ("P", V2), ("Q", V3) })
        {
            store.AddVault(name);
            store.Ids[name] = id;
        }

        // A minute passes with every look at the clock, so no two moves are at one time.
        return (store, TestShell.Of(store, new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1)) { AutoAdvanceAmount = TimeSpan.FromMinutes(1) }));
    }

    private static async Task<string> RunAsync(Shell shell, string line)
    {
        var result = await shell.RunAsync(line, Ct);
        Assert.False(result.IsError, result.Output);
        return result.Output;
    }

    /// <summary>Where the one link of the note at <paramref name="path"/> leads.</summary>
    private static async Task<string> LeadsAsync(Shell shell, string path) =>
        (await RunAsync(shell, $"links {path}")).TrimEnd() is var line && line.IndexOf(" → ", StringComparison.Ordinal) is var i and >= 0 ? line[(i + 3)..] : line;

    public static TheoryData<string> Forms => ["[[b]]", "[[F/b]]", "[[/F/b|that]]", "[[./b#Part]]", "[b](b.md)", "[b](/F/b.md#part)", "[[Bee]]", "![[b]]"];

    [Theory]
    [MemberData(nameof(Forms))]
    public async Task The_target_first_then_the_note_that_links_to_it(string link)
    {
        var (_, shell) = With(("/W/F/a.md", $"see {link}\n"), ("/W/F/b.md", "---\naliases: [Bee]\n---\n# Part\n"));

        await RunAsync(shell, "mv /W/F/b.md /P/Elsewhere/b.md");
        await RunAsync(shell, "mv /W/F/a.md /P/Notes/a.md");

        Assert.StartsWith("/P/Elsewhere/b.md", await LeadsAsync(shell, "/P/Notes/a.md"), StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Forms))]
    public async Task The_note_that_links_first_then_its_target(string link)
    {
        var (_, shell) = With(("/W/F/a.md", $"see {link}\n"), ("/W/F/b.md", "---\naliases: [Bee]\n---\n# Part\n"));

        await RunAsync(shell, "mv /W/F/a.md /P/Notes/a.md");
        await RunAsync(shell, "mv /W/F/b.md /P/Elsewhere/b.md");

        Assert.StartsWith("/P/Elsewhere/b.md", await LeadsAsync(shell, "/P/Notes/a.md"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_answer_names_the_note_whose_link_was_mended_and_keeps_a_version_of_it()
    {
        var (store, shell) = With(("/W/F/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));
        await RunAsync(shell, "mv /W/F/a.md /P/a.md");

        var answer = await RunAsync(shell, "mv /W/F/b.md /P/G/c.md");

        Assert.Equal("moved /W/F/b.md to /P/G/c.md; the original, with its history, is in W's trash; 1 link in /P/a.md leads to it again", answer);
        var note = (await store.GetAsync(P("/P/a.md"), Ct))!;
        Assert.Equal("[b](/G/c.md)\n", note.Content);
        Assert.Equal("[b](/F/b.md)\n", Assert.Single(note.History).Content);
    }

    [Fact]
    public async Task A_target_renamed_on_the_way_and_moved_again_there_is_still_found()
    {
        var (store, shell) = With(("/W/a.md", "[[b]]\n"), ("/W/b.md", "B\n"));

        await RunAsync(shell, "mv /W/b.md /P/c.md");
        await RunAsync(shell, "mv /P/c.md /P/G/d.md");
        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal("[[d]]\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task Through_a_third_vault_and_back_home_too()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/home.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));

        await RunAsync(shell, "mv /W/F/b.md /P/b.md");
        await RunAsync(shell, "mv /P/b.md /Q/G/b.md");
        await RunAsync(shell, "mv /W/a.md /Q/a.md");
        Assert.Equal("[b](/G/b.md)\n", await store.ReadAsync(P("/Q/a.md"), Ct));

        await RunAsync(shell, "mv /Q/G/b.md /W/H/b.md");
        Assert.Equal("[b](/H/b.md)\n", await store.ReadAsync(P("/W/home.md"), Ct));
    }

    [Fact]
    public async Task A_note_of_that_name_there_already_does_not_take_the_link()
    {
        var (store, shell) = With(("/W/a.md", "[[b]]\n"), ("/W/b.md", "B\n"), ("/P/b.md", "another\n"));

        await RunAsync(shell, "mv /W/b.md /P/G/b.md");
        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal("[[G/b]]\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task Links_that_lead_somewhere_and_links_of_notes_that_were_never_there_stay_as_they_are()
    {
        var (store, shell) = With(
            ("/W/F/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"), ("/P/F/b.md", "another\n"), ("/P/own.md", "[x](/F/x.md)\n"), ("/W/F/x.md", "X\n"));
        await RunAsync(shell, "mv /W/F/a.md /P/a.md");

        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");
        await RunAsync(shell, "mv /W/F/x.md /P/G/x.md");

        Assert.Equal("[b](/F/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
        Assert.Equal("[x](/F/x.md)\n", await store.ReadAsync(P("/P/own.md"), Ct));
    }

    [Fact]
    public async Task Of_two_notes_that_lay_at_one_place_the_link_leads_to_the_one_it_led_to_last()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "one\n"));
        await RunAsync(shell, "mv /W/F/b.md /P/one.md");
        store.Put((await store.GetAsync(P("/W/a.md"), Ct))! with { Path = P("/W/F/b.md"), Content = "two\n" });
        await RunAsync(shell, "mv /W/F/b.md /P/two.md");

        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal("[b](/two.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_copy_does_not_stand_in_for_the_note()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));
        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");
        await RunAsync(shell, "cp /P/G/b.md /P/copy.md");

        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal("[b](/G/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task Folders_one_after_the_other()
    {
        var (store, shell) = With(("/W/A/a.md", "[b](/B/b.md) [[c]]\n"), ("/W/B/b.md", "[[A/a]]\n"), ("/W/B/c.md", "C\n"));

        await RunAsync(shell, "mv /W/A/ /P/X/");
        await RunAsync(shell, "mv /W/B/ /P/Y/");

        Assert.Equal("[b](/Y/B/b.md) [[c]]\n", await store.ReadAsync(P("/P/X/A/a.md"), Ct));
        Assert.Equal("[[A/a]]\n", await store.ReadAsync(P("/P/Y/B/b.md"), Ct));
        Assert.EndsWith("/P/X/A/a.md", await LeadsAsync(shell, "/P/Y/B/b.md"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_link_written_after_the_move_is_no_way_to_ask_for_a_folder_of_the_other_vault()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"), ("/W/Private/c.md", "C\n"));
        await RunAsync(shell, "mv /W/a.md /P/a.md");
        store.Put((await store.GetAsync(P("/P/a.md"), Ct))! with { Content = "[b](/F/b.md)\n[c](/Private/c.md) [[Private/c]]\n" });

        await RunAsync(shell, "mv /W/Private/c.md /P/G/c.md");
        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");

        Assert.Equal("[b](/G/b.md)\n[c](/Private/c.md) [[Private/c]]\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Theory]
    [InlineData("mv /W/F/secret.md /P/s.md", "mv /P/b.md /W/b.md", "mv /W/b.md /P/b.md")]
    [InlineData("mv /P/b.md /W/b.md", "mv /W/b.md /P/b.md", "mv /W/F/secret.md /P/s.md")]
    [InlineData("mv /P/b.md /W/b.md", "mv /W/F/secret.md /P/s.md", "mv /W/b.md /P/b.md")]
    [InlineData("mv /W/F/secret.md /Q/s.md", "mv /P/b.md /W/b.md", "mv /Q/s.md /W/G/s.md", "mv /W/b.md /P/b.md")]
    public async Task Nor_is_one_whose_note_goes_to_the_other_vault_and_back(params string[] moves)
    {
        // The link is a guess by someone who reads /P only; the owner of all of them moves the notes.
        var (store, shell) = With(("/P/b.md", "[g](/F/secret.md)\n"), ("/W/F/secret.md", "S\n"));

        foreach (var move in moves) await RunAsync(shell, move);

        Assert.Equal("[g](/F/secret.md)\n", await store.ReadAsync(P("/P/b.md"), Ct));
    }

    [Fact]
    public async Task Nor_beyond_the_links_a_note_takes_along()
    {
        var fill = string.Concat(Enumerable.Range(0, Travels.MaxLinks).Select(i => $"[x](/no/{i}.md)\n"));
        foreach (var moves in new string[][]
        {
            ["mv /W/F/secret.md /P/s.md", "mv /P/b.md /W/b.md", "mv /W/b.md /P/b.md"],
            ["mv /P/b.md /W/b.md", "mv /W/b.md /P/b.md", "mv /W/F/secret.md /P/s.md"],
        })
        {
            var (store, shell) = With(("/P/b.md", fill + "[g](/F/secret.md)\n"), ("/W/F/secret.md", "S\n"));

            foreach (var move in moves) await RunAsync(shell, move);

            Assert.EndsWith("[g](/F/secret.md)\n", await store.ReadAsync(P("/P/b.md"), Ct), StringComparison.Ordinal);
        }
    }

    [Theory]
    [InlineData("mv /W/F/secret.md /P/s.md", "mv /P/b.md /W/b.md", "mv /W/b.md /P/b.md")]
    [InlineData("mv /P/b.md /W/b.md", "mv /W/b.md /P/b.md", "mv /W/F/secret.md /P/s.md")]
    public async Task Nor_one_that_could_have_meant_two_notes(params string[] moves)
    {
        var (store, shell) = With(("/P/b.md", "[[F/secret]]\n"), ("/P/A/F/secret.md", "1\n"), ("/P/B/F/secret.md", "2\n"), ("/W/F/secret.md", "S\n"));

        foreach (var move in moves) await RunAsync(shell, move);

        Assert.Equal("[[F/secret]]\n", await store.ReadAsync(P("/P/b.md"), Ct));
    }

    [Theory]
    [InlineData("mv /P/b.md /W/F/b.md", "mv /W/F/ /P/X/")]
    [InlineData("mv /P/b.md /W/F/b.md", "mv /W/F/ /Q/", "mv /Q/F/ /P/X/")]
    public async Task Nor_one_whose_note_comes_back_in_one_folder_with_what_it_named(params string[] moves)
    {
        var (store, shell) = With(("/P/b.md", "[g](/F/secret.md)\n"), ("/W/F/secret.md", "S\n"));

        foreach (var move in moves) await RunAsync(shell, move);

        Assert.Equal("[g](/F/secret.md)\n", await store.ReadAsync(P("/P/X/F/b.md"), Ct));
    }

    [Theory]
    [InlineData("mv", "mv", "/P/b.md")]
    [InlineData("mv", "mv", "/Q/b.md")]
    [InlineData("mv", "cp", "/P/b.md")]
    [InlineData("cp", "mv", "/P/c.md")]
    [InlineData("cp", "cp", "/P/c.md")]
    [InlineData("cp", "cp", "/Q/b.md")]
    public async Task A_file_never_comes_along_for_a_link_written_in_another_vault(string there, string on, string to)
    {
        var (store, shell) = With(("/P/b.md", "![g](/F/secret.pdf)\n"));
        store.AddAttachment("/W/F/secret.pdf");
        await RunAsync(shell, $"{there} /P/b.md /W/b.md");

        var answer = await RunAsync(shell, $"{on} /W/b.md {to}");

        Assert.DoesNotContain("brought along", answer, StringComparison.Ordinal);
        Assert.Contains("1 link leads to what stayed in W", answer, StringComparison.Ordinal);
        Assert.Null(await store.GetAttachmentAsync(P(to[..2] + "/F/secret.pdf"), Ct));
    }

    /// <summary>What its note was through in between: a rename of the file there, another place, a copy, the trash, a third vault.</summary>
    [Theory]
    [InlineData("![g](/F/secret.pdf)", "/P/b.md", "mv /P/b.md /W/b.md", "mv /W/F/secret.pdf /W/G/s.pdf", "mv /W/b.md /P/b.md")]
    [InlineData("![g](F/secret.pdf)", "/P/b.md", "mv /P/b.md /W/b.md", "mv /W/b.md /W/N/b.md", "mv /W/N/b.md /P/b.md")]
    [InlineData("![g](/F/secret.pdf)", "/P/b.md", "mv /P/b.md /W/F/b.md", "mv /W/F/ /Q/", "mv /Q/F/b.md /P/b.md")]
    [InlineData("![g](/F/secret.pdf)", "/P/c.md", "mv /P/b.md /W/b.md", "cp /W/b.md /W/c.md", "mv /W/c.md /P/c.md")]
    [InlineData("![g](/F/secret.pdf)", "/P/b.md", "mv /P/b.md /W/b.md", "rm /W/b.md", "restore /W/b.md", "mv /W/b.md /P/b.md")]
    [InlineData("![[F/secret.pdf]]", "/P/c.md", "cp /P/b.md /W/c.md", "mv /W/c.md /P/c.md")]
    public async Task A_file_never_comes_along_whatever_its_note_was_through(string link, string to, params string[] moves)
    {
        // The last one led to a note of that name where it was written.
        var (store, shell) = With(("/P/b.md", $"{link}\n"), ("/P/F/secret.pdf.md", "a note\n"));
        store.AddAttachment("/W/F/secret.pdf");

        foreach (var move in moves[..^1]) await RunAsync(shell, move);
        var answer = await RunAsync(shell, moves[^1]);

        Assert.DoesNotContain("brought along", answer, StringComparison.Ordinal);
        Assert.NotNull(await store.GetAsync(P(to), Ct));
        Assert.Empty(await store.ListAttachmentsUnderAsync(P("/P"), Ct));
    }

    [Theory]
    [InlineData("/P/X/F/b.md", "mv /P/b.md /W/F/b.md", "mv /W/F/ /P/X/")]
    [InlineData("/P/X/F/b.md", "mv /P/b.md /W/F/b.md", "mv /W/F/ /Q/", "mv /Q/F/ /P/X/")]
    [InlineData("/P/c.md", "mv /W/F/secret.md /P/s.md", "cp /P/b.md /W/c.md", "mv /W/c.md /P/c.md")]
    public async Task Nor_does_a_link_tell_where_it_led_in_between(string at, params string[] moves)
    {
        // There is a note at that place where it was written, too: that one it means.
        var (store, shell) = With(("/P/b.md", "[g](/F/secret.md)\n"), ("/P/F/secret.md", "another\n"), ("/W/F/secret.md", "S\n"));

        foreach (var move in moves) await RunAsync(shell, move);

        Assert.Equal("[g](/F/secret.md)\n", await store.ReadAsync(P(at), Ct));
    }

    [Fact]
    public async Task Two_notes_that_come_home_together_from_different_vaults_find_each_other()
    {
        var (store, shell) = With(("/W/b.md", "[n](/F/n.md)\n"), ("/W/F/n.md", "N\n"));

        foreach (var move in new[] { "mv /W/F/n.md /P/F/n.md", "mv /W/b.md /Q/F/b.md", "mv /P/F/n.md /Q/F/n.md", "mv /Q/F/ /W/X/" }) await RunAsync(shell, move);

        Assert.Equal("[n](/X/F/n.md)\n", await store.ReadAsync(P("/W/X/F/b.md"), Ct));
    }

    [Fact]
    public async Task Beyond_the_links_a_note_takes_along_a_copy_brings_no_file_either()
    {
        var fill = "[a](/a.md) " + string.Concat(Enumerable.Range(1, Travels.MaxLinks - 1).Select(i => $"[x](/no/{i}.md) "));
        var (store, shell) = With(("/P/a.md", "A\n"), ("/P/b.md", fill + "![g](/F/secret.pdf)\n"));
        store.AddAttachment("/W/F/secret.pdf");

        await RunAsync(shell, "cp /P/b.md /W/c.md");
        await RunAsync(shell, "mv /W/c.md /P/c.md");

        Assert.Empty(await store.ListAttachmentsUnderAsync(P("/P"), Ct));
    }

    [Fact]
    public async Task Nor_once_there_is_room_in_the_record_again()
    {
        var fill = string.Concat(Enumerable.Range(0, Travels.MaxLinks).Select(i => $"[x](/no/{i}.md) "));
        var (store, shell) = With(("/P/b.md", fill + "![g](/F/secret.pdf)\n"));
        store.AddAttachment("/W/F/secret.pdf");
        await RunAsync(shell, "mv /P/b.md /W/b.md");
        await RunAsync(shell, "mv /W/b.md /P/b.md");
        store.Put((await store.GetAsync(P("/P/b.md"), Ct))! with { Content = "![g](/F/secret.pdf)\n" });

        await RunAsync(shell, "mv /P/b.md /W/b.md");
        await RunAsync(shell, "cp /W/b.md /W/c.md");
        await RunAsync(shell, "mv /W/b.md /P/b.md");
        await RunAsync(shell, "mv /W/c.md /P/c.md");

        Assert.Empty(await store.ListAttachmentsUnderAsync(P("/P"), Ct));
    }

    [Fact]
    public async Task Many_renames_do_not_fill_the_record()
    {
        var (store, shell) = With([
            ("/P/b.md", string.Concat(Enumerable.Range(0, 100).Select(i => $"[x](/D0/n{i}.md) ")) + "\n"),
            .. Enumerable.Range(0, 100).Select(i => ($"/W/D0/n{i}.md", "N\n"))]);
        store.AddAttachment("/W/i.png");
        await RunAsync(shell, "mv /P/b.md /W/b.md");
        for (var i = 0; i < 12; i++) await RunAsync(shell, $"mv /W/D{i}/ /W/D{i + 1}/");
        var note = (await store.GetAsync(P("/W/b.md"), Ct))!;
        store.Put(note with { Content = note.Content + "![i](/i.png)\n" });

        await RunAsync(shell, "mv /W/b.md /Q/b.md");

        Assert.Equal(["/Q/i.png"], (await store.ListAttachmentsUnderAsync(P("/Q"), Ct)).Select(a => a.Path.Value));
    }

    [Fact]
    public async Task A_copy_was_never_where_another_note_lay_before_it()
    {
        var (store, shell) = With(("/W/a.md", "[c](/c.md)\n"), ("/W/c.md", "C\n"), ("/P/b.md", "[z](/zz.md)\n"));

        foreach (var move in new[] { "mv /P/b.md /W/b.md", "mv /W/a.md /P/a.md", "mv /W/c.md /W/old.md", "cp /W/b.md /W/c.md", "mv /W/c.md /P/H/other.md", "mv /W/old.md /P/H/c.md" }) await RunAsync(shell, move);

        Assert.Equal("[c](/H/c.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_link_that_led_somewhere_else_on_the_way_still_means_its_note_at_home()
    {
        var (store, shell) = With(("/W/b.md", "[n](/F/n.md)\n"), ("/W/F/n.md", "N\n"));

        foreach (var move in new[] { "mv /W/F/n.md /P/F/n.md", "mv /W/b.md /Q/b.md", "mv /P/F/n.md /Q/F/n.md", "mv /Q/b.md /P/b.md", "mv /P/b.md /W/b.md", "mv /Q/F/n.md /W/H/n.md" }) await RunAsync(shell, move);

        Assert.Equal("[n](/H/n.md)\n", await store.ReadAsync(P("/W/b.md"), Ct));
    }

    [Fact]
    public async Task Nor_does_a_copy_forget_it_on_its_second_way()
    {
        var (store, shell) = With(("/P/b.md", "![g](/F/secret.pdf) [n](/F/n.md)\n"), ("/W/F/n.md", "N\n"));
        store.AddAttachment("/W/F/secret.pdf");

        await RunAsync(shell, "mv /P/b.md /W/b.md");
        await RunAsync(shell, "cp /W/b.md /Q/b.md");
        store.AddAttachment("/Q/F/secret.pdf");
        store.Put((await store.GetAsync(P("/W/F/n.md"), Ct))! with { Path = P("/Q/F/n.md") });
        var answer = await RunAsync(shell, "mv /Q/b.md /P/c.md");

        Assert.DoesNotContain("brought along", answer, StringComparison.Ordinal);
        await RunAsync(shell, "mv /Q/F/n.md /P/n.md");
        Assert.Equal("![g](/F/secret.pdf) [n](/F/n.md)\n", await store.ReadAsync(P("/P/c.md"), Ct));
    }

    [Theory]
    [InlineData("mv", true)]
    [InlineData("cp", false)]
    public async Task A_mark_Not_for_AI_set_while_the_files_are_copied_goes_with_them(string how, bool goes)
    {
        var (store, shell) = With(("/W/F/a.md", "A\n"));
        var file = store.AddAttachment("/W/F/big.pdf");
        store.BlobReadToEnd = () =>
        {
            store.BlobReadToEnd = null;
            store.Put(store.GetAsync(P("/W/F/a.md"), Ct).Result! with { NotForAi = new(Mine: true, Owner: false) });
            store.Put(file with { NotForAi = new(Mine: true, Owner: false) });
        };
        NoteBatch? copy = null;
        store.OnCommit = batch => copy ??= batch;

        await RunAsync(shell, $"{how} /W/F/ /P/G/");

        Assert.Equal(goes ? ["/P/G/F/a.md", "/P/G/F/big.pdf"] : [], copy!.NotForAi.Select(p => p.Value).Order());
    }

    [Fact]
    public async Task A_note_marked_Not_for_AI_just_before_it_goes_stays()
    {
        var (store, shell) = With(("/W/a.md", "A\n"));
        store.OnCommit = _ =>
        {
            store.OnCommit = null;
            store.Put(store.GetAsync(P("/W/a.md"), Ct).Result! with { NotForAi = new(Mine: true, Owner: false) });
        };

        var answer = await shell.RunAsync("mv /W/a.md /P/a.md", Ct);

        Assert.Equal("mv: nothing was moved: /W/a.md changed meanwhile; try again", answer.Output);
        Assert.NotNull(await store.GetAsync(P("/W/a.md"), Ct));
        Assert.Null(await store.GetAsync(P("/P/a.md"), Ct));
        // What was there of it is as hidden in the trash.
        Assert.Equal(["/P/a.md"], store.LastBatch!.NotForAi.Select(p => p.Value));
    }

    [Theory]
    [InlineData("mv /P/b.md /W/b.md", "mv /W/b.md /Q/b.md", "mv /W/F/plan.md /Q/plan.md")]
    [InlineData("mv /P/b.md /W/b.md", "mv /W/F/plan.md /Q/plan.md", "mv /W/b.md /Q/b.md")]
    public async Task A_note_made_in_the_wrong_vault_keeps_the_link_it_was_meant_to_have(params string[] moves)
    {
        // Meant as /W's plan, to which it leads once its note is there; then both go on to a third vault.
        var (store, shell) = With(("/P/b.md", "[g](/F/plan.md)\n"), ("/W/F/plan.md", "S\n"));

        foreach (var move in moves) await RunAsync(shell, move);

        Assert.Equal("[g](/plan.md)\n", await store.ReadAsync(P("/Q/b.md"), Ct));
    }

    [Fact]
    public async Task Moved_by_mistake_and_back_to_another_folder()
    {
        var (store, shell) = With(("/W/F/a.md", "[b](b.md) [[./c]]\n"), ("/W/F/b.md", "B\n"), ("/W/F/c.md", "C\n"));

        await RunAsync(shell, "mv /W/F/a.md /P/a.md");
        await RunAsync(shell, "mv /P/a.md /W/G/a.md");

        Assert.Equal("[b](b.md) [[F/c]]\n", await store.ReadAsync(P("/W/G/a.md"), Ct));
    }

    [Fact]
    public async Task Two_links_on_one_line_are_mended_one_after_the_other()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md) [c](/F/c.md)\n"), ("/W/F/b.md", "B\n"), ("/W/F/c.md", "C\n"));

        await RunAsync(shell, "mv /W/a.md /P/a.md");
        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");
        await RunAsync(shell, "mv /W/F/c.md /P/H/c.md");

        Assert.Equal("[b](/G/b.md) [c](/H/c.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task Another_note_that_took_the_old_place_meanwhile_does_not_get_the_link()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"), ("/W/c.md", "C\n"));
        await RunAsync(shell, "mv /W/a.md /P/a.md");
        await RunAsync(shell, "mv /W/F/b.md /W/G/b.md");
        await RunAsync(shell, "mv /W/c.md /W/F/b.md");

        await RunAsync(shell, "mv /W/F/b.md /P/H/c.md");
        Assert.Equal("[b](/F/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));

        await RunAsync(shell, "mv /W/G/b.md /P/H/b.md");
        Assert.Equal("[b](/H/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Theory]
    [MemberData(nameof(Forms))]
    public async Task Renamed_in_the_old_vault_between_the_two_moves(string link)
    {
        var (_, shell) = With(("/W/F/a.md", $"see {link}\n"), ("/W/F/b.md", "---\naliases: [Bee]\n---\n# Part\n"));

        await RunAsync(shell, "mv /W/F/a.md /P/Notes/a.md");
        await RunAsync(shell, "mv /W/F/ /W/G/");
        await RunAsync(shell, "mv /W/G/b.md /P/Elsewhere/c.md");

        Assert.StartsWith("/P/Elsewhere/c.md", await LeadsAsync(shell, "/P/Notes/a.md"), StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Forms))]
    public async Task The_linking_note_moved_within_the_old_vault_between_the_two_moves(string link)
    {
        var (_, shell) = With(("/W/F/a.md", $"see {link}\n"), ("/W/F/b.md", "---\naliases: [Bee]\n---\n# Part\n"));

        await RunAsync(shell, "mv /W/F/b.md /P/Elsewhere/c.md");
        await RunAsync(shell, "mv /W/F/a.md /W/G/a.md");
        await RunAsync(shell, "mv /W/G/a.md /P/Notes/a.md");

        Assert.StartsWith("/P/Elsewhere/c.md", await LeadsAsync(shell, "/P/Notes/a.md"), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("mv /W/F/b.md /P/b.md", "mv /W/F/a.md /Q/a.md", "mv /P/b.md /Q/G/c.md")]
    [InlineData("mv /W/F/b.md /P/b.md", "mv /W/F/a.md /Q/a.md", "mv /P/b.md /P/K/b.md", "mv /P/K/b.md /Q/G/c.md")]
    [InlineData("mv /W/F/a.md /P/a.md", "mv /W/F/b.md /Q/G/c.md", "mv /P/a.md /Q/a.md")]
    public async Task They_meet_in_a_third_vault_by_different_ways(params string[] moves)
    {
        var (store, shell) = With(("/W/F/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));

        foreach (var move in moves) await RunAsync(shell, move);

        Assert.Equal("[b](/G/c.md)\n", await store.ReadAsync(P("/Q/a.md"), Ct));
    }

    [Fact]
    public async Task Home_again_after_its_target_was_renamed_there()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));

        await RunAsync(shell, "mv /W/a.md /P/a.md");
        await RunAsync(shell, "mv /W/F/b.md /W/G/c.md");
        await RunAsync(shell, "mv /P/a.md /W/a.md");

        Assert.Equal("[b](/G/c.md)\n", await store.ReadAsync(P("/W/a.md"), Ct));
    }

    [Fact]
    public async Task A_link_two_notes_there_could_answer_leads_to_the_one_it_meant()
    {
        var (store, shell) = With(("/W/a.md", "[[b]]\n"), ("/W/F/b.md", "B\n"), ("/P/X/b.md", "x\n"), ("/P/Y/b.md", "y\n"));

        await RunAsync(shell, "mv /W/a.md /P/a.md");
        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");

        Assert.Equal("[[G/b]]\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_linking_note_saved_meanwhile_is_mended_all_the_same()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));
        await RunAsync(shell, "mv /W/a.md /P/a.md");
        var conflicts = 0;
        store.Contended = p => p == P("/P/a.md") && conflicts++ == 0;

        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");

        Assert.True(conflicts > 1);
        Assert.Equal("[b](/G/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_link_that_could_not_be_mended_is_told_and_the_move_stands()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));
        await RunAsync(shell, "mv /W/a.md /P/a.md");
        store.Contended = p => p == P("/P/a.md");

        var answer = await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");

        Assert.EndsWith("; links in P that led to it may still lead nowhere", answer, StringComparison.Ordinal);
        Assert.Equal("B\n", await store.ReadAsync(P("/P/G/b.md"), Ct));
    }

    [Fact]
    public async Task The_trash_keeps_what_it_takes_to_mend()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));
        await RunAsync(shell, "mv /W/F/b.md /P/G/b.md");
        await RunAsync(shell, "rm /P/G/b.md");
        await RunAsync(shell, "restore /P/G/b.md");

        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal("[b](/G/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_note_back_from_the_trash_does_not_get_the_link_to_the_one_that_had_its_place()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"), ("/W/c.md", "C\n"));
        foreach (var line in new[] { "rm /W/F/b.md", "mv /W/c.md /W/F/b.md", "mv /W/a.md /P/a.md", "mv /W/F/b.md /W/c.md", "restore /W/F/b.md", "mv /W/F/b.md /P/H/old.md" }) await RunAsync(shell, line);
        Assert.Equal("[b](/F/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));

        await RunAsync(shell, "mv /W/c.md /P/H/c.md");

        Assert.Equal("[b](/H/c.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_note_a_checkpoint_moved_back_is_found_by_the_place_it_had_in_between()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "B\n"));
        foreach (var line in new[] { "mkcp /W/F now", "mv /W/F/b.md /W/F/G/b.md", "mv /W/a.md /P/a.md" }) await RunAsync(shell, line);
        var plan = (await RunAsync(shell, "restore --checkpoint now /W/F")).Split("plan: ")[1].Split('\n')[0].Trim();
        await RunAsync(shell, $"restore --checkpoint now --plan {plan} /W/F");
        await RunAsync(shell, "mv /W/F/b.md /P/H/b.md");

        Assert.Equal("[b](/H/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
    }

    [Fact]
    public async Task A_name_is_looked_up_only_where_notes_left_the_vault()
    {
        var (store, shell) = With(("/W/a.md", "[[b]]\n"), ("/W/F/b.md", "B\n"));
        foreach (var line in new[] { "mv /W/F/b.md /W/G/b.md", "mv /W/G/b.md /P/H/c.md", "mv /W/a.md /P/a.md" }) await RunAsync(shell, line);
        Assert.Equal("[[c]]\n", await store.ReadAsync(P("/P/a.md"), Ct));

        (store, shell) = With(("/W/F/seed.md", "[[b]]\n"), ("/W/F/b.md", "X\n"), ("/W/G/y.md", "B\n"));
        foreach (var line in new[] { "mv /W/F/b.md /W/F/x.md --keep-links", "mv /W/G/y.md /W/G/b.md", "mv /W/F/x.md /P/x.md", "mv /W/G/b.md /P/c.md", "mv /W/F/seed.md /P/seed.md" }) await RunAsync(shell, line);
        Assert.Equal("[[c]]\n", await store.ReadAsync(P("/P/seed.md"), Ct));
    }

    [Fact]
    public async Task Of_very_many_dead_links_only_so_many_are_kept()
    {
        var (store, shell) = With(("/W/a.md", string.Join('\n', Enumerable.Range(0, 1001).Select(i => $"[[n{i}]]")) + "\n"));

        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal(1000, (await store.GetAsync(P("/P/a.md"), Ct))!.Travels!.Links.Count);
    }
}
