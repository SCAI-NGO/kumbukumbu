// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Board;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Handoffs;

/// <summary>
/// The hand-off's writes (ADR 0100), for <c>sh handoff</c> and the REST API alike. As the calendar's: it reads the note, changes
/// only the hand-off's keys through <see cref="Frontmatter.Set"/> (every other byte stays), and writes it back with
/// compare-and-swap as the caller, retrying on the new state. Each write leaves a version, which is who asked and who did it.
/// </summary>
public sealed class HandoffService(INoteStore store, NoteWriter writer, Func<DateTime> now, ICallerZone zone)
{
    private const string Tool = "handoff";
    private const int Attempts = 3;

    private ICaller Caller => writer.Caller;

    /// <summary>Hands the note to the agent with <paramref name="task"/>, or gives an open hand-off a new task; a done one is
    /// handed off again (its done day and reply go).</summary>
    public Task<ShellResult> SetAsync(string path, string task, CancellationToken ct)
    {
        task = (task ?? "").Trim();
        if (task.Length == 0) return Task.FromResult(Error("a hand-off needs a task: what the agent is to do with the note"));
        if (task.Length > HandoffKeys.MaxText) return Task.FromResult(Error($"a task has at most {HandoffKeys.MaxText} characters; this one has {task.Length}"));
        return WriteAsync(path, (p, _) => new Plan(
            [(HandoffKeys.Task, FrontmatterWrites.Scalar(task)), (HandoffKeys.Done, null), (HandoffKeys.Reply, null)],
            $"handed {p.Value} to the agent"), ct);
    }

    /// <summary>Takes the hand-off off the note, open or done; the note stays.</summary>
    public Task<ShellResult> RemoveAsync(string path, CancellationToken ct) =>
        WriteAsync(path, (p, keys) => keys is null
            ? new Plan([], "", Unchanged: $"{p.Value} has no hand-off; nothing changed")
            : new Plan([.. HandoffKeys.Names.Select(k => (k, (string?)null))], $"took the hand-off off {p.Value}; the note stays"), ct);

    /// <summary>Marks the hand-off done today, in the caller's zone, with what was done (<paramref name="reply"/>, optional).</summary>
    public async Task<ShellResult> DoneAsync(string path, string? reply, CancellationToken ct)
    {
        reply = string.IsNullOrWhiteSpace(reply) ? null : reply.Trim();
        if (reply is { Length: > HandoffKeys.MaxText }) return Error($"a reply has at most {HandoffKeys.MaxText} characters; this one has {reply.Length}");
        var today = Zones.ToLocal(now(), await zone.ZoneAsync(ct)).Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return await WriteAsync(path, (p, keys) =>
        {
            if (keys is null) return Plan.Refused(Error($"{p.Value} has no hand-off; handoff ls lists the open ones"));
            if (keys.Value.Done is { } done && reply is null) return new Plan([], "", Unchanged: $"{p.Value} is done already ({done})");
            List<(string Key, string? Yaml)> changes = [(HandoffKeys.Done, keys.Value.Done ?? today), (HandoffKeys.Reply, reply is null ? null : FrontmatterWrites.Scalar(reply))];
            return new Plan(changes, $"marked the hand-off of {p.Value} done");
        }, ct);
    }

    private sealed record Plan(IReadOnlyList<(string Key, string? Yaml)> Changes, string Message, ShellResult? Error = null, string? Unchanged = null)
    {
        public static Plan Refused(ShellResult error) => new([], "", error);
    }

    private async Task<ShellResult> WriteAsync(string pathText, Func<VaultPath, (string Task, string? Done, string? Reply)?, Plan> plan, CancellationToken ct)
    {
        if (!VaultPath.TryParse(pathText ?? "", out var path) || path.Segments.Count < 2 || !path.IsNote)
            return Error($"{pathText} is not a note's path; give one such as /Work/Plan.md");
        if (Caller.Refuse(Tool, path) is { } refused) return refused with { Kind = ShellErrorKind.Refused };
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
                return Error($"{path.Value}: the frontmatter does not parse, so the hand-off leaves it alone (fix it with edit): {read.Problem}", ShellErrorKind.Conflict);

            var planned = plan(path, HandoffKeys.Read(read.Values));
            if (planned.Error is not null) return planned.Error;
            if (planned.Changes.Count == 0) return Written(planned.Unchanged ?? $"{path.Value} is unchanged", note);
            if (!FrontmatterWrites.TryOwnedKeys(Tool, path, note.Content, planned.Changes, out var content, out var error)) return error;
            // A block that held only the hand-off goes with it; one that was empty before stays.
            if (EmptyBlock(content) is var empty and > 0 && EmptyBlock(note.Content) == 0) content = content[empty..];
            if (content == note.Content) return Written(planned.Unchanged ?? $"{path.Value} is unchanged", note);

            var next = NoteWriter.Next(note, content, Caller.WriterIn(vault), Caller.ReferenceIn(vault), writer.Now, await writer.ChangesetAsync(path, ct));
            if (!await store.TryReplaceAsync(note, next, ct)) continue;
            return Written(planned.Message, next);
        }

        return Error($"{path.Value} kept changing; try again", ShellErrorKind.Conflict);
    }

    private static int EmptyBlock(string content) =>
        content.StartsWith("---\n---\n", StringComparison.Ordinal) ? "---\n---\n".Length
        : content.StartsWith("---\r\n---\r\n", StringComparison.Ordinal) ? "---\r\n---\r\n".Length
        : 0;

    private static ShellResult Error(string message, ShellErrorKind kind = ShellErrorKind.Invalid) =>
        ShellResult.Error($"{Tool}: {message}") with { Kind = kind };

    private static ShellResult Written(string message, StoredNote note) =>
        ShellResult.Ok($"{Tool}: {message}") with { Version = new NoteVersion(note.Path.Value, note.Version) };
}
