// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;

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

        return (store, TestShell.Of(store));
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
        Assert.Equal(2, note.Revision);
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
    public async Task Two_notes_that_came_from_one_place_are_not_chosen_between()
    {
        var (store, shell) = With(("/W/a.md", "[b](/F/b.md)\n"), ("/W/F/b.md", "one\n"));
        await RunAsync(shell, "mv /W/F/b.md /P/one.md");
        store.Put((await store.GetAsync(P("/W/a.md"), Ct))! with { Path = P("/W/F/b.md"), Content = "two\n" });
        await RunAsync(shell, "mv /W/F/b.md /P/two.md");

        await RunAsync(shell, "mv /W/a.md /P/a.md");

        Assert.Equal("[b](/F/b.md)\n", await store.ReadAsync(P("/P/a.md"), Ct));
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
}
