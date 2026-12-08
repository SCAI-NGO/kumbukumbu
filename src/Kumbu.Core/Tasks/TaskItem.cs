// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tasks;

/// <summary>Obsidian Tasks' priorities, in the order a list shows them: no priority sits between medium and low, as there.</summary>
public enum TaskPriority { Highest, High, Medium, None, Low, Lowest }

/// <summary>Where a task falls by its date as seen on the caller's today (tasks design §5).</summary>
public enum TaskGroup { Overdue, Today, Week, Later, NoDate }

/// <summary>
/// A task list item of a note (tasks design §1): its 1-based <see cref="Line"/>; <see cref="Status"/> the character between
/// the brackets; <see cref="Text"/> what follows them as written, by which a tick finds it again; <see cref="Title"/> that text
/// without the dates, priority, recurrence and block id read from it; <see cref="Tags"/> the tags on its line and in the
/// note's frontmatter, without '#'.
/// </summary>
public sealed record TaskItem(
    VaultPath Path, int Line, char Status, string Text, string Title,
    DateOnly? Due, DateOnly? Scheduled, DateOnly? Start, DateOnly? Done,
    TaskPriority Priority, string? Recurrence, IReadOnlyList<string> Tags)
{
    /// <summary><c>[x]</c> and <c>[-]</c> (cancelled) are done; every other status, <c>[/]</c> among them, is open.</summary>
    public bool Open => Status is not ('x' or 'X' or '-');

    /// <summary>The day the task is sorted by: its due date, else its scheduled date, else its start date.</summary>
    public DateOnly? Date => Due ?? Scheduled ?? Start;

    /// <summary>
    /// Its group on <paramref name="today"/>. A start date alone says when it may begin, not when it is due: once that day
    /// has come it has no date to keep, and it is never overdue.
    /// </summary>
    public TaskGroup GroupOn(DateOnly today)
    {
        if (Date is not { } date) return TaskGroup.NoDate;
        var dueBy = Due ?? Scheduled;
        if (dueBy is null && date <= today) return TaskGroup.NoDate;
        if (date < today) return TaskGroup.Overdue;
        if (date == today) return TaskGroup.Today;
        return date <= today.AddDays(7) ? TaskGroup.Week : TaskGroup.Later;
    }
}
