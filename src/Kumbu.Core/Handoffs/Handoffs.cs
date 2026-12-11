// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Handoffs;

/// <summary>Who wrote one of a hand-off's keys, as the caller is shown it, and when; <see cref="Own"/>: the caller's own user
/// (her sessions, agents and devices), by the write's reference, never its label.</summary>
public sealed record HandoffWriter(string Display, string? Kind, DateTime At, bool Own);

/// <summary>
/// A note handed to the agent (ADR 0100): <see cref="Task"/> what to do, from the key <c>handoff</c>; <see cref="Done"/> the day
/// an agent marked it done (<c>handoff_done</c>), with <see cref="Reply"/>, what it did (<c>handoff_reply</c>). Who asked is the
/// writer of the <c>handoff</c> line and who did it that of <c>handoff_done</c>, from the note's record of who wrote what: no
/// name is stored in the note, so a shared vault shows each person as its labels do. Null where the line isn't recorded.
/// </summary>
public sealed record Handoff(VaultPath Path, string Task, string? Done, string? Reply, HandoffWriter? RequestedBy, HandoffWriter? DoneBy)
{
    public bool IsDone => Done is not null;
}

/// <summary>The frontmatter keys of a hand-off and how they are read.</summary>
public static class HandoffKeys
{
    public const string Task = "handoff";
    public const string Done = "handoff_done";
    public const string Reply = "handoff_reply";

    public static readonly IReadOnlyList<string> Names = [Task, Done, Reply];

    /// <summary>The longest task or reply taken: a few paragraphs.</summary>
    public const int MaxText = 4000;

    /// <summary>The task, done day and reply a note's frontmatter holds; null without a task. A value that isn't text (a list,
    /// a map) is no task. The keys are read as written, lower case, as Obsidian's properties are.</summary>
    public static (string Task, string? Done, string? Reply)? Read(IReadOnlyDictionary<string, object?> values)
    {
        if (Text(values.GetValueOrDefault(Task)) is not { } task) return null;
        return (task, Text(values.GetValueOrDefault(Done)), Text(values.GetValueOrDefault(Reply)));
    }

    // YAML reads 2026-12-07 as a date and 12 as a number; both are text here.
    internal static string? Text(object? value) => value switch
    {
        string s when !string.IsNullOrWhiteSpace(s) => s.Trim(),
        DateTime d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        bool or int or long or double or decimal => Convert.ToString(value, CultureInfo.InvariantCulture),
        _ => null,
    };
}

/// <summary>Reads hand-offs on demand, as the calendar reads its entries: every note of a vault, no index, no stored copy.</summary>
public static class HandoffReader
{
    /// <summary>The note's hand-off, open or done, or null when it has none (or its frontmatter doesn't parse).</summary>
    public static async Task<Handoff?> ReadAsync(StoredNote note, IWriterLabels labels, CancellationToken ct)
    {
        var read = Frontmatter.Read(note.Content);
        if (read.Problem is not null || HandoffKeys.Read(read.Values) is not { } keys) return null;
        var (task, done, reply) = keys;
        var lines = Lines.Split(note.Content);
        var byLine = Authorship.Of(note).ByLine();
        var vault = note.Path.Segments[0];
        var requestedBy = await SetterAsync(note, lines, byLine, HandoffKeys.Task, labels, ct);
        return new Handoff(note.Path, task, done, reply, requestedBy,
            done is null ? null : await WriterAsync(vault, lines, byLine, HandoffKeys.Done, labels, ct));
    }

    /// <summary>Who set the frontmatter key <paramref name="key"/> of the note: its lines' newest writer, the caller's own only
    /// as <see cref="AllOwnAsync"/> has it (ADR 0157). Null without the key or a recorded writer.</summary>
    internal static Task<HandoffWriter?> SetterAsync(StoredNote note, string key, IWriterLabels labels, CancellationToken ct) =>
        SetterAsync(note, Lines.Split(note.Content), Authorship.Of(note).ByLine(), key, labels, ct);

    private static async Task<HandoffWriter?> SetterAsync(
        StoredNote note, IReadOnlyList<string> lines, IReadOnlyList<Authorship.Write?> byLine, string key, IWriterLabels labels, CancellationToken ct)
    {
        var vault = note.Path.Segments[0];
        var writer = await WriterAsync(vault, lines, byLine, key, labels, ct);
        return writer is { Own: true } && !await AllOwnAsync(vault, note, lines, byLine, key, labels, ct) ? writer with { Own = false } : writer;
    }

    /// <summary>
    /// Whether the task is the caller's own (S10-05): every writer of its lines is her own user, and no other user set or
    /// changed the task in a version the history still keeps. A changed line goes to whoever changed it, so the owner's
    /// move or <c>replace</c> that rewrites a link in a member's task would otherwise make it hers; as for skills, any
    /// other writer counts, not only the newest. A version that has aged out of the history is no longer asked.
    /// </summary>
    private static async Task<bool> AllOwnAsync(
        string vault, StoredNote note, IReadOnlyList<string> lines, IReadOnlyList<Authorship.Write?> byLine, string key, IWriterLabels labels, CancellationToken ct)
    {
        if (KeyLines(lines, key) is not var (start, end)) return false;
        for (var i = start; i < end; i++)
        {
            if (byLine[i] is not { } write || !await labels.IsOwnAsync(vault, write.Ref, ct)) return false;
        }

        // Oldest first: a state by another user whose task differs from the state before it set or changed the task.
        string? before = null;
        foreach (var state in note.History.Reverse())
        {
            var task = ValueOf(state.Content, key);
            if (task is not null && task != before && !await labels.IsOwnAsync(vault, state.Ref, ct)) return false;
            before = task;
        }

        return true;
    }

    private static string? ValueOf(string content, string key)
    {
        var read = Frontmatter.Read(content);
        return read.Problem is null ? HandoffKeys.Text(read.Values.GetValueOrDefault(key)) : null;
    }

    /// <summary>The hand-offs of <paramref name="vault"/> (null: every vault the caller reads), the open ones only unless
    /// <paramref name="done"/>, in path order. Archived notes are left out.</summary>
    public static async Task<IReadOnlyList<Handoff>> ListAsync(INoteStore store, IWriterLabels labels, string? vault, bool done, CancellationToken ct)
    {
        var found = new List<Handoff>();
        foreach (var name in vault is null ? await store.ListVaultsAsync(ct) : [vault])
        {
            var notes = await store.ReadNotesUnderAsync(VaultPath.Root.Child(name), ct);
            foreach (var candidate in notes.OrderBy(n => n.Path.Value, StringComparer.Ordinal))
            {
                ct.ThrowIfCancellationRequested();
                if (ArchiveFolder.Contains(candidate.Path) || !Mentions(candidate.Content)) continue;
                var values = Frontmatter.Read(candidate.Content);
                if (values.Problem is not null || HandoffKeys.Read(values.Values) is not { } keys || (keys.Done is not null && !done)) continue;
                // Only the few notes with a hand-off are read whole, for who wrote it.
                if (await store.GetAsync(candidate.Path, ct) is { } note && await ReadAsync(note, labels, ct) is { } handoff) found.Add(handoff);
            }
        }

        return found;
    }

    // The cheap test first: most notes have no frontmatter that names a hand-off.
    private static bool Mentions(string content) => content.StartsWith("---", StringComparison.Ordinal) && content.Contains(HandoffKeys.Task, StringComparison.Ordinal);

    /// <summary>The newest writer of the key's lines (its own and those its value runs on to), as the caller is shown it.</summary>
    private static async Task<HandoffWriter?> WriterAsync(
        string vault, IReadOnlyList<string> lines, IReadOnlyList<Authorship.Write?> byLine, string key, IWriterLabels labels, CancellationToken ct)
    {
        if (KeyLines(lines, key) is not var (start, end)) return null;
        Authorship.Write? newest = byLine[start];
        for (var j = start + 1; j < end; j++)
        {
            if (byLine[j] is { } write && (newest is null || write.At > newest.At)) newest = write;
        }

        if (newest is null) return null;
        var (display, kind) = await labels.RenderAsync(vault, newest.Label, newest.Ref, ct);
        return new HandoffWriter(display, kind, newest.At, await labels.IsOwnAsync(vault, newest.Ref, ct));
    }

    /// <summary>The key's lines, its own and those its value runs on to, as [start, end); null without the key.</summary>
    private static (int Start, int End)? KeyLines(IReadOnlyList<string> lines, string key)
    {
        var end = Outline.FrontmatterEnd(lines);
        for (var i = 1; i < end - 1; i++)
        {
            if (!StartsKey(lines[i], key)) continue;
            var j = i + 1;
            while (j < end - 1 && (lines[j].Length == 0 || char.IsWhiteSpace(lines[j][0]))) j++;
            return (i, j);
        }

        return null;
    }

    private static bool StartsKey(string line, string key)
    {
        foreach (var written in (string[])[key, $"\"{key}\"", $"'{key}'"])
        {
            if (line.StartsWith(written, StringComparison.Ordinal) && line.AsSpan(written.Length).TrimStart(' ').StartsWith(":")) return true;
        }

        return false;
    }
}
