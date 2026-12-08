// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Tasks;

namespace Kumbu.Core.Tests.Tasks;

public class TaskReaderTests
{
    private static VaultPath P(string text) => VaultPath.TryParse(text, out var path) ? path : throw new ArgumentException(text);

    private static readonly VaultPath Path = P("/Work/Plan.md");

    private static IReadOnlyList<TaskItem> Read(string content, string path = "/Work/Plan.md") =>
        TaskReader.Read(new Note(P(path), content));

    private static TaskItem One(string content) => Assert.Single(Read(content));

    [Fact]
    public void Reads_every_kind_of_list_item_with_a_checkbox()
    {
        var tasks = Read("- [ ] a\n* [x] b\n+ [/] c\n1. [-] d\n> - [ ] quoted\n  - [ ] nested\n1. - [ ] both\n- not a task\n- [ ]\n");
        Assert.Equal(["a", "b", "c", "d", "quoted", "nested", "both"], tasks.Select(t => t.Title));
        Assert.Equal([1, 2, 3, 4, 5, 6, 7], tasks.Select(t => t.Line));
        Assert.Equal(['x', '/'], tasks.Skip(1).Take(2).Select(t => t.Status));
    }

    [Fact]
    public void Open_and_done()
    {
        var tasks = Read("- [ ] a\n- [/] b\n- [?] c\n- [x] d\n- [X] e\n- [-] f\n");
        Assert.Equal([true, true, true, false, false, false], tasks.Select(t => t.Open));
    }

    [Fact]
    public void Leaves_out_frontmatter_fenced_code_and_comments()
    {
        var tasks = Read("---\ntags: [p]\n---\n```\n- [ ] code\n```\n%%\n- [ ] hidden\n%%\n- [ ] real\n");
        Assert.Equal("real", Assert.Single(tasks).Title);
        Assert.Equal(10, tasks[0].Line);
    }

    [Fact]
    public void Reads_the_dates_and_priority_of_obsidian_tasks()
    {
        var task = One("- [ ] Ship it ⏫ 🔁 every week 🛫 2026-12-01 ⏳ 2026-12-05 📅 2026-12-08 ✅ 2026-12-09 ^abc123\n");
        Assert.Equal("Ship it", task.Title);
        Assert.Equal(new DateOnly(2026, 12, 8), task.Due);
        Assert.Equal(new DateOnly(2026, 12, 5), task.Scheduled);
        Assert.Equal(new DateOnly(2026, 12, 1), task.Start);
        Assert.Equal(new DateOnly(2026, 12, 9), task.Done);
        Assert.Equal(TaskPriority.High, task.Priority);
        Assert.Equal("every week", task.Recurrence);
        Assert.StartsWith("Ship it ⏫", task.Text);
    }

    [Theory]
    [InlineData("🔺", TaskPriority.Highest)]
    [InlineData("⏫", TaskPriority.High)]
    [InlineData("🔼", TaskPriority.Medium)]
    [InlineData("🔽", TaskPriority.Low)]
    [InlineData("⏬", TaskPriority.Lowest)]
    [InlineData("⏬️", TaskPriority.Lowest)]
    public void Reads_each_priority(string mark, TaskPriority priority)
    {
        var task = One($"- [ ] Call {mark}\n");
        Assert.Equal(priority, task.Priority);
        Assert.Equal("Call", task.Title);
    }

    [Fact]
    public void Reads_dataview_fields()
    {
        var task = One("- [ ] Pay [due:: 2026-12-08] (scheduled:: 2026-12-07) [priority:: high] [repeat:: every month]\n");
        Assert.Equal("Pay", task.Title);
        Assert.Equal(new DateOnly(2026, 12, 8), task.Due);
        Assert.Equal(new DateOnly(2026, 12, 7), task.Scheduled);
        Assert.Equal(TaskPriority.High, task.Priority);
        Assert.Equal("every month", task.Recurrence);
    }

    [Fact]
    public void A_date_that_isnt_one_stays_in_the_title()
    {
        var task = One("- [ ] Odd 📅 2026-13-40\n");
        Assert.Null(task.Due);
        Assert.Equal("Odd 📅 2026-13-40", task.Title);
    }

    [Fact]
    public void Tags_on_its_line_and_in_the_frontmatter()
    {
        var tasks = Read("---\ntags: [project/kumbu]\n---\n#elsewhere\n- [ ] Write #docs\n- [ ] Plain\n");
        Assert.Equal(["project/kumbu", "docs"], tasks[0].Tags);
        Assert.Equal(["project/kumbu"], tasks[1].Tags);
    }

    [Theory]
    [InlineData("/Work/Templates/Daily.md")]
    [InlineData("/Work/Templates/Sub/Weekly.md")]
    [InlineData("/Work/Meetings/_template.md")]
    [InlineData("/Work/Meetings/_Template.md")]
    [InlineData("/Work/_archive/Old.md")]
    public void Templates_and_the_archive_hold_no_tasks(string path) => Assert.Empty(Read("- [ ] a\n", path));

    [Fact]
    public void A_folder_named_templates_lower_in_the_vault_is_an_ordinary_one() => Assert.Single(Read("- [ ] a\n", "/Work/Projects/Templates/x.md"));

    [Fact]
    public void Crlf_lines_read_as_lf()
    {
        var task = One("- [ ] a 📅 2026-12-08\r\n");
        Assert.Equal("a", task.Title);
        Assert.Equal(new DateOnly(2026, 12, 8), task.Due);
    }

    [Theory]
    [InlineData(null, null, null, TaskGroup.NoDate)]
    [InlineData("2026-12-07", null, null, TaskGroup.Overdue)]
    [InlineData("2026-12-08", null, null, TaskGroup.Today)]
    [InlineData("2026-12-15", null, null, TaskGroup.Week)]
    [InlineData("2026-12-16", null, null, TaskGroup.Later)]
    [InlineData(null, "2026-12-01", null, TaskGroup.Overdue)]
    [InlineData(null, null, "2026-12-01", TaskGroup.NoDate)]
    [InlineData(null, null, "2026-12-08", TaskGroup.NoDate)]
    [InlineData(null, null, "2026-12-10", TaskGroup.Week)]
    public void Groups_by_date(string? due, string? scheduled, string? start, TaskGroup group)
    {
        static DateOnly? D(string? s) => s is null ? null : DateOnly.Parse(s, System.Globalization.CultureInfo.InvariantCulture);
        var task = new TaskItem(Path, 1, ' ', "t", "t", D(due), D(scheduled), D(start), null, TaskPriority.None, null, []);
        Assert.Equal(group, task.GroupOn(new DateOnly(2026, 12, 8)));
    }

    [Fact]
    public void Sorts_by_priority_then_date_then_place()
    {
        var tasks = Read("- [ ] c 📅 2026-12-09\n- [ ] b ⏫ 📅 2026-12-10\n- [ ] d\n- [ ] a 📅 2026-12-09\n- [ ] e 🔽\n");
        Assert.Equal(["b", "c", "a", "d", "e"], TaskReader.Sorted(tasks).Select(t => t.Title));
    }

    [Fact]
    public void Ticks_the_task_on_its_line_and_nothing_else()
    {
        const string content = "# Plan\r\n- [ ] a\r\n  > - [/] b 📅 2026-12-08\r\n";
        Assert.Equal("# Plan\r\n- [ ] a\r\n  > - [x] b 📅 2026-12-08\r\n", TaskReader.Tick(content, 3, "b 📅 2026-12-08", 'x'));
        Assert.Equal("# Plan\r\n- [?] a\r\n  > - [/] b 📅 2026-12-08\r\n", TaskReader.Tick(content, 2, "a", '?'));
    }

    [Fact]
    public void A_tick_on_a_line_that_changed_finds_nothing()
    {
        Assert.Null(TaskReader.Tick("- [ ] a\n", 1, "b", 'x'));
        Assert.Null(TaskReader.Tick("- [ ] a\n", 2, "a", 'x'));
        Assert.Null(TaskReader.Tick("text\n", 1, "text", 'x'));
        Assert.Null(TaskReader.Tick("```\n- [ ] a\n```\n", 2, "a", 'x'));
    }
}
