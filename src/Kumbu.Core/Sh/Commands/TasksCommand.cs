// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Tags;
using Kumbu.Core.Tasks;

namespace Kumbu.Core.Sh.Commands;

/// <summary><c>tasks</c> (tasks design §6): the open tasks below a path, grouped by date in the caller's zone, as Me › Tasks shows them.</summary>
public sealed class TasksCommand(INoteReader notes, Func<DateTime> now, ICallerZone zone) : ICommand
{
    public string Name => "tasks";

    private static readonly Option[] Spec = [new(null, "due", TakesValue: true), new(null, "tag", TakesValue: true)];

    // Room left under the shell's limit for the line that says how many more there are.
    private const int Reserve = 1_000;

    public string Usage => "tasks [path] [--due today|week|overdue] [--tag T]";

    public string Summary => "the open tasks (- [ ] lines) of the notes, by date";

    public string Help => """
        tasks [path] [--due today|week|overdue] [--tag T]
          The open tasks below a path (default: every vault): each list item with a checkbox
          that isn't done ([x]) or cancelled ([-]), outside code and %% comments, as
          path:line  [status] title  dates. Grouped Overdue, Today, Next 7 days, Later and No date,
          each by priority, then date. Templates (the vault's Templates/ folder, _template.md)
          and the archive hold none. Days are in your time zone.

          Dates and priority are read as Obsidian Tasks writes them (📅 due, ⏳ scheduled,
          🛫 start, 🔺⏫🔼🔽⏬ priority, 🔁 repeats) and as Dataview's [due:: 2026-12-08].
          A task's date is its due date, else its scheduled date, else its start date.

          --due today    only today's
          --due week     today's and those of the next 7 days
          --due overdue  only the overdue ones
          --tag T        only tasks with the tag on their line or in their note's frontmatter

        Tick one with edit: change its '[ ]' to '[x]', and nothing else of the line.

          tasks --due today
          tasks /Work --tag project/kumbu
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (CommandArgs.RefuseVersion(Name, args, "tasks reads every note below a path") is { } versionError) return versionError;
        if (!Options.TryParse(Name, args, Spec, out var options, out var optionError)) return optionError;
        if (options.Operands.Count > 1) return ShellResult.Error($"tasks: too many arguments ({Usage}){CommandArgs.QuoteHint}");

        TaskGroup[]? groups = options.Value("due") switch
        {
            null => null,
            "today" => [TaskGroup.Today],
            "week" => [TaskGroup.Today, TaskGroup.Week],
            "overdue" => [TaskGroup.Overdue],
            _ => [],
        };
        if (groups is []) return ShellResult.Error($"tasks: --due is today, week or overdue, not {options.Value("due")}");

        string? tag = null;
        if (options.Value("tag") is { } askedTag && (tag = TagFilter.Parse(askedTag)) is null) return ShellResult.Error($"tasks: {TagFilter.NotATag(askedTag)}");

        var scope = VaultPath.Root;
        if (options.Operands.Count == 1 && !CommandArgs.TryParsePath(Name, options.Operands[0], out scope, out var pathError)) return pathError!;
        var (found, _, readError) = await TagsCommand.ReadScopeAsync(notes, Name, scope, archive: false, ct);
        if (found is null) return readError!;

        var zoneNow = await zone.ZoneAsync(ct);
        var today = Zones.ToLocal(now(), zoneNow).Day;
        var tasks = TaskReader.ReadOpen(found).Where(t => tag is null || t.Tags.Any(x => TagMatch.Covers(tag, x)));
        var byGroup = tasks.GroupBy(t => t.GroupOn(today)).Where(g => groups is null || groups.Contains(g.Key)).OrderBy(g => g.Key).ToList();

        if (byGroup.Count == 0)
        {
            var said = string.Concat(groups is null ? "" : $" with --due {options.Value("due")}", tag is null ? "" : $" tagged #{tag}", scope.IsRoot ? "" : $" below {scope.Value}");
            return ShellResult.Ok($"no open tasks{said}");
        }

        var output = new List<string>();
        var length = 0;
        var left = byGroup.Sum(g => g.Count());
        foreach (var group in byGroup)
        {
            var heading = Heading(group.Key, today);
            if (length + heading.Length + 1 > OutputLimit.MaxChars - Reserve) break;
            output.Add(heading);
            length += heading.Length + 1;
            foreach (var task in TaskReader.Sorted(group))
            {
                var row = Row(task);
                if (length + row.Length + 1 > OutputLimit.MaxChars - Reserve) break;
                output.Add(row);
                length += row.Length + 1;
                left--;
            }
        }

        if (left > 0) output.Add($"[{left} more tasks; narrow the path or use --due or --tag]");
        return ShellResult.Ok(Lines.Join(output));
    }

    private static string Heading(TaskGroup group, DateOnly today) => group switch
    {
        TaskGroup.Overdue => "Overdue",
        TaskGroup.Today => $"Today · {today.ToString("ddd d MMM yyyy", CultureInfo.InvariantCulture)}",
        TaskGroup.Week => "Next 7 days",
        TaskGroup.Later => "Later",
        _ => "No date",
    };

    private static string Row(TaskItem t)
    {
        List<string> said = [];
        if (t.Due is { } due) said.Add($"due {Day(due)}");
        if (t.Scheduled is { } scheduled) said.Add($"scheduled {Day(scheduled)}");
        if (t.Start is { } start) said.Add($"starts {Day(start)}");
        if (t.Priority != TaskPriority.None) said.Add(t.Priority.ToString().ToLowerInvariant());
        if (t.Recurrence is { } recurrence) said.Add($"repeats {recurrence}");
        var details = said.Count == 0 ? "" : "  " + string.Join(" · ", said);
        return $"  {t.Path.Value}:{t.Line}  [{t.Status}] {t.Title}{details}";
    }

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
