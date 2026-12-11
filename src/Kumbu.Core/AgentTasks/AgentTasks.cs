// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Board;
using Kumbu.Core.Calendar;
using Kumbu.Core.Handoffs;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.AgentTasks;

/// <summary>A note that is an agent task (ADR 0168): its <see cref="Key"/> from the frontmatter key <c>agent_task</c>, and
/// <see cref="Done"/>, the day an agent marked it done (<c>agent_task_done</c>).</summary>
public sealed record AgentTask(VaultPath Path, string Key, string? Done)
{
    public bool IsDone => Done is not null;
}

/// <summary>The frontmatter keys of an agent task and finding them. Not <c>task</c>: that is the calendar's (<c>task: open</c>).</summary>
public static class AgentTaskKeys
{
    public const string Key = "agent_task";
    public const string Done = "agent_task_done";

    /// <summary>The note's task, or null when its frontmatter holds no key (or doesn't parse, or holds something that is no key).</summary>
    public static AgentTask? Read(VaultPath path, string content)
    {
        if (!content.StartsWith("---", StringComparison.Ordinal) || !content.Contains(Key, StringComparison.Ordinal)) return null;
        var read = Frontmatter.Read(content);
        if (read.Problem is not null || AgentTaskKey.Parse(HandoffKeys.Text(read.Values.GetValueOrDefault(Key))) is not { } key) return null;
        return new AgentTask(path, key, HandoffKeys.Text(read.Values.GetValueOrDefault(Done)));
    }

    /// <summary>Every agent task in the vaults the caller reads, open or done, archived ones included (they still hold their
    /// key), in path order. Read on demand, as hand-offs are: no index, no stored copy.</summary>
    public static async Task<IReadOnlyList<AgentTask>> ListAsync(INoteReader store, CancellationToken ct)
    {
        var found = new List<AgentTask>();
        foreach (var vault in await store.ListVaultsAsync(ct))
        {
            foreach (var note in (await store.ReadNotesUnderAsync(VaultPath.Root.Child(vault), ct)).OrderBy(n => n.Path.Value, StringComparer.Ordinal))
            {
                ct.ThrowIfCancellationRequested();
                if (Read(note.Path, note.Content) is { } task) found.Add(task);
            }
        }

        return found;
    }
}

/// <summary>
/// The agent task's writes, for <c>sh agent-task</c>: as the hand-off's, it changes only its own keys through
/// <see cref="FrontmatterWrites.TryOwnedKeys"/> and writes back with compare-and-swap as the caller, retrying on the new state.
/// </summary>
public sealed class AgentTaskService(INoteStore store, NoteWriter writer, Func<DateTime> now, ICallerZone zone)
{
    private const string Tool = "agent-task";
    private const int Attempts = 3;

    private ICaller Caller => writer.Caller;

    /// <summary>
    /// Gives the note a new key, one that no note the caller reads holds, open or done: a done task keeps its key in its note,
    /// so a key is not drawn again while that note exists (the cooldown), and after that only by a 1 in 5.5 × 10¹⁰ chance.
    /// A note that has a key keeps it; a done one is opened again.
    /// </summary>
    public async Task<ShellResult> CreateAsync(VaultPath path, CancellationToken ct)
    {
        if (Caller.Refuse(Tool, path) is { } refused) return refused with { Kind = ShellErrorKind.Refused };
        var taken = (await AgentTaskKeys.ListAsync(store, ct)).Select(t => t.Key).ToHashSet(StringComparer.Ordinal);
        string fresh;
        do fresh = AgentTaskKey.New(); while (taken.Contains(fresh));

        return await WriteAsync(path, (note, read) =>
        {
            if (read.Values.ContainsKey(AgentTaskKeys.Key) && AgentTaskKeys.Read(path, note.Content) is null)
                return Plan.Refused(Error($"{path.Value}: its {AgentTaskKeys.Key} holds no key ({AgentTaskKey.Length} letters); fix or remove it with edit", ShellErrorKind.Conflict));
            if (AgentTaskKeys.Read(path, note.Content) is { } task)
            {
                return task.IsDone
                    ? new Plan(task.Key, [(AgentTaskKeys.Done, null)], $"{path.Value} had the task key {AgentTaskKey.Show(task.Key)} already, done; it is open again")
                    : new Plan(task.Key, [], $"{path.Value} has the task key {AgentTaskKey.Show(task.Key)} already");
            }

            return new Plan(fresh, [(AgentTaskKeys.Key, fresh)], $"gave {path.Value} the task key {AgentTaskKey.Show(fresh)}");
        }, created: true, ct);
    }

    /// <summary>Marks the task done today, in the caller's zone; its key stays in the note.</summary>
    public async Task<ShellResult> DoneAsync(AgentTask task, CancellationToken ct)
    {
        if (Caller.Refuse(Tool, task.Path) is { } refused) return refused with { Kind = ShellErrorKind.Refused };
        var today = Zones.ToLocal(now(), await zone.ZoneAsync(ct)).Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return await WriteAsync(task.Path, (note, _) => AgentTaskKeys.Read(task.Path, note.Content) is { } current && current.Key == task.Key
            ? current.Done is { } done
                ? new Plan(current.Key, [], $"{AgentTaskKey.Show(current.Key)} is done already ({done})")
                : new Plan(current.Key, [(AgentTaskKeys.Done, today)], $"marked {AgentTaskKey.Show(current.Key)} ({task.Path.Value}) done")
            : Plan.Refused(Error($"{task.Path.Value} no longer has the key {AgentTaskKey.Show(task.Key)}", ShellErrorKind.Conflict)), created: false, ct);
    }

    private sealed record Plan(string Key, IReadOnlyList<(string Key, string? Yaml)> Changes, string Message, ShellResult? Error = null)
    {
        public static Plan Refused(ShellResult error) => new("", [], "", error);
    }

    private async Task<ShellResult> WriteAsync(VaultPath path, Func<StoredNote, FrontmatterValues, Plan> plan, bool created, CancellationToken ct)
    {
        var vault = path.Segments[0];
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            var note = await store.GetAsync(path, ct);
            if (note is null)
            {
                return await store.IsDamagedAsync(path, ct)
                    ? ShellResult.Error(Damage.Message(Tool, path)) with { Kind = ShellErrorKind.Conflict }
                    : Error($"{path.Value}: No such note", ShellErrorKind.NotFound);
            }

            var read = Frontmatter.Read(note.Content);
            if (read.Problem is not null)
                return Error($"{path.Value}: the frontmatter does not parse, so the task key leaves it alone (fix it with edit): {read.Problem}", ShellErrorKind.Conflict);

            var planned = plan(note, read);
            if (planned.Error is not null) return planned.Error;
            if (planned.Changes.Count == 0) return Written(planned, note, created);
            if (!FrontmatterWrites.TryOwnedKeys(Tool, path, note.Content, planned.Changes, out var content, out var error)) return error;

            var next = NoteWriter.Next(note, content, Caller.WriterIn(vault), Caller.ReferenceIn(vault), writer.Now, await writer.ChangesetAsync(path, ct));
            if (!await store.TryReplaceAsync(note, next, ct)) continue;
            return Written(planned, next, created);
        }

        return Error($"{path.Value} kept changing; try again", ShellErrorKind.Conflict);
    }

    private static ShellResult Error(string message, ShellErrorKind kind = ShellErrorKind.Invalid) =>
        ShellResult.Error($"{Tool}: {message}") with { Kind = kind };

    // The key leads what create prints, alone on its line, for the agent to pass on as it is.
    private static ShellResult Written(Plan plan, StoredNote note, bool created) =>
        ShellResult.Ok(created
            ? $"{AgentTaskKey.Show(plan.Key)}\n{Tool}: {plan.Message}. Tell your user the key {AgentTaskKey.Show(plan.Key)} now: with it, they hand this task to any agent (agent-task get {AgentTaskKey.Show(plan.Key)})."
            : $"{Tool}: {plan.Message}") with { Version = new NoteVersion(note.Path.Value, note.Version) };
}
