// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Calendar;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Core.Tests.Fakes;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>tasks</c>: the open tasks of the notes, grouped by date in the caller's zone.</summary>
public class TasksCommandTests
{
    // Tuesday, 8 December 2026, 23:30 in UTC: already Wednesday the 9th in Vienna.
    private static readonly DateTime Now = new(2026, 12, 8, 23, 30, 0, DateTimeKind.Utc);

    private static readonly (string, string)[] Notes =
    [
        ("/Work/Plan.md", "# Plan\n- [ ] Ship ⏫ 📅 2026-12-09 #release\n- [x] Done 📅 2026-12-01\n- [ ] Late 📅 2026-12-02\n- [/] Soon [due:: 2026-12-12]\n"),
        ("/Work/Ideas.md", "- [ ] Someday\n- [ ] Far 📅 2027-01-20 🔁 every year\n"),
        ("/Work/Templates/Daily.md", "- [ ] Template task 📅 2026-12-09\n"),
        ("/Home/List.md", "---\ntags: [house]\n---\n- [ ] Milk ⏳ 2026-12-09\n"),
    ];

    private static async Task<ShellResult> Run(params string[] args)
    {
        var command = new TasksCommand(new InMemoryNoteStore(Notes), () => Now, new FixedZone(Zones.Find("Europe/Vienna")!));
        return await command.RunAsync(args, null, CancellationToken.None);
    }

    private static async Task<string> Out(params string[] args)
    {
        var result = await Run(args);
        Assert.False(result.IsError, result.Output);
        return result.Output;
    }

    [Fact]
    public async Task Lists_the_open_tasks_of_every_vault_by_group()
    {
        Assert.Equal("""
            Overdue
              /Work/Plan.md:4  [ ] Late  due 2026-12-02
            Today · Wed 9 Dec 2026
              /Work/Plan.md:2  [ ] Ship #release  due 2026-12-09 · high
              /Home/List.md:4  [ ] Milk  scheduled 2026-12-09
            Next 7 days
              /Work/Plan.md:5  [/] Soon  due 2026-12-12
            Later
              /Work/Ideas.md:2  [ ] Far  due 2027-01-20 · repeats every year
            No date
              /Work/Ideas.md:1  [ ] Someday
            """, await Out());
    }

    [Fact]
    public async Task Narrows_by_path_due_and_tag()
    {
        Assert.Equal("Today · Wed 9 Dec 2026\n  /Home/List.md:4  [ ] Milk  scheduled 2026-12-09", await Out("/Home"));
        Assert.Equal("Overdue\n  /Work/Plan.md:4  [ ] Late  due 2026-12-02", await Out("--due", "overdue"));
        Assert.Equal(
            "Today · Wed 9 Dec 2026\n  /Work/Plan.md:2  [ ] Ship #release  due 2026-12-09 · high\n  /Home/List.md:4  [ ] Milk  scheduled 2026-12-09",
            await Out("--due", "today"));
        Assert.Contains("Next 7 days", await Out("--due", "week"));
        Assert.DoesNotContain("Overdue", await Out("--due", "week"));
        Assert.Equal("Today · Wed 9 Dec 2026\n  /Home/List.md:4  [ ] Milk  scheduled 2026-12-09", await Out("--tag", "house"));
        Assert.Equal("Today · Wed 9 Dec 2026\n  /Work/Plan.md:2  [ ] Ship #release  due 2026-12-09 · high", await Out("--tag", "#release"));
    }

    [Fact]
    public async Task Says_when_there_are_none() => Assert.Equal("no open tasks with --due overdue below /Home", await Out("/Home", "--due", "overdue"));

    [Fact]
    public async Task Refuses_what_it_cant_read()
    {
        Assert.Contains("--due is today, week or overdue", (await Run("--due", "soon")).Output);
        Assert.True((await Run("/Nowhere")).IsError);
    }
}
