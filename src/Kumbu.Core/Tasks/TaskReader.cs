// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text.RegularExpressions;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Core.Tags;

namespace Kumbu.Core.Tasks;

/// <summary>
/// Reads the tasks of notes (tasks design §1, ADR 0137): every task list item outside the frontmatter, fenced code and
/// <c>%%</c> comments, with the dates and priority of Obsidian Tasks' emoji and of Dataview's inline fields. A vault's
/// templates (its <c>Templates</c> folder, every <c>_template.md</c>) and its archive hold none. Read on demand from the
/// unlocked notes, as the calendar is: no index, no stored copy. Pure; changes nothing.
/// </summary>
public static partial class TaskReader
{
    public const string TemplatesFolder = "Templates";

    /// <summary>Whether a note at <paramref name="path"/> may hold tasks: not a template, not in the archive.</summary>
    public static bool Counts(VaultPath path) =>
        !ArchiveFolder.Contains(path)
        && !(path.Segments.Count > 2 && path.Segments[1] == TemplatesFolder)
        && !path.Name.Equals("_template.md", StringComparison.OrdinalIgnoreCase);

    /// <summary>The note's tasks, open and done, in line order; none for a note that holds none by <see cref="Counts"/>.</summary>
    public static IReadOnlyList<TaskItem> Read(Note note)
    {
        if (!Counts(note.Path)) return [];
        var lines = Lines.Split(note.Content);
        var found = Find(lines);
        if (found.Count == 0) return [];

        var uses = TagReader.Of(note.Content);
        var frontmatterEnd = Outline.FrontmatterEnd(lines);
        return [.. found.Select(f =>
        {
            var tags = uses.Where(u => u.Line < frontmatterEnd || u.Line == f.Line).Select(u => u.Tag).Distinct(StringComparer.Ordinal).ToList();
            return Parse(note.Path, f.Line + 1, f.Status, f.Text, tags);
        })];
    }

    /// <summary>The open tasks of every note given, in path and line order.</summary>
    public static IReadOnlyList<TaskItem> ReadOpen(IEnumerable<Note> notes) =>
        [.. notes.OrderBy(n => n.Path.Value, TextOrder.Default).SelectMany(Read).Where(t => t.Open)];

    /// <summary>The open tasks of the vault <paramref name="vault"/>; <paramref name="tag"/> (normalised, or null for all)
    /// keeps those that carry it, on their line or in their note's frontmatter.</summary>
    public static async Task<IReadOnlyList<TaskItem>> ReadVaultAsync(INoteReader notes, string vault, string? tag, CancellationToken ct)
    {
        var tasks = ReadOpen(await notes.ReadNotesUnderAsync(VaultPath.Root.Child(vault), ct));
        return tag is null ? tasks : [.. tasks.Where(t => t.Tags.Any(x => TagMatch.Covers(tag, x)))];
    }

    /// <summary>Within a group: by priority, then by date (none last), then where it stands.</summary>
    public static IReadOnlyList<TaskItem> Sorted(IEnumerable<TaskItem> tasks) =>
        [.. tasks.OrderBy(t => t.Priority).ThenBy(t => t.Date ?? DateOnly.MaxValue).ThenBy(t => t.Path.Value, TextOrder.Default).ThenBy(t => t.Line)];

    /// <summary>
    /// The content with the status of the task on 1-based <paramref name="line"/> set to <paramref name="status"/>, every
    /// other byte unchanged; null when that line holds no task with the text <paramref name="text"/> (it moved or changed).
    /// </summary>
    public static string? Tick(string content, int line, string text, char status)
    {
        var lines = Lines.Split(content);
        var found = Find(lines).FirstOrDefault(f => f.Line == line - 1);
        if (found.Text is null || found.Text != text) return null;
        var offset = 0;
        for (var i = 0; i < found.Line; i++) offset += lines[i].Length + 1;
        offset += found.At;
        return string.Concat(content.AsSpan(0, offset), status.ToString(), content.AsSpan(offset + 1));
    }

    /// <summary>The task lines: each 0-based line, the index of its status in it, the status and the text after the brackets
    /// (without a line's <c>\r</c>).</summary>
    private static List<(int Line, int At, char Status, string Text)> Find(IReadOnlyList<string> lines)
    {
        var found = new List<(int, int, char, string)>();
        var code = Outline.CodeLines(lines);
        var comment = false;
        for (var i = Outline.FrontmatterEnd(lines); i < lines.Count; i++)
        {
            if (code[i]) continue;
            var line = lines[i].TrimEnd('\r');
            if (!comment && TaskRegex().Match(line) is { Success: true } m)
            {
                var text = m.Groups[3].Value.Trim();
                if (text.Length > 0) found.Add((i, m.Groups[2].Index, m.Groups[2].Value[0], text));
            }

            if (CountComments(line) % 2 == 1) comment = !comment;
        }

        return found;
    }

    private static TaskItem Parse(VaultPath path, int line, char status, string text, IReadOnlyList<string> tags)
    {
        DateOnly? due = null, scheduled = null, start = null, done = null;
        var priority = TaskPriority.None;
        string? recurrence = null;
        var title = text;

        // Dataview's fields first: their values may hold what reads like an emoji's.
        title = FieldRegex().Replace(title, m =>
        {
            var value = m.Groups[2].Value.Trim();
            switch (m.Groups[1].Value.ToLowerInvariant())
            {
                case "due": return Date(value, ref due) ? "" : m.Value;
                case "scheduled": return Date(value, ref scheduled) ? "" : m.Value;
                case "start": return Date(value, ref start) ? "" : m.Value;
                case "completion": return Date(value, ref done) ? "" : m.Value;
                case "created": DateOnly? created = null; return Date(value, ref created) ? "" : m.Value;
                case "repeat": recurrence = value; return "";
                case "priority":
                    if (PriorityOf(value) is not { } p) return m.Value;
                    priority = p;
                    return "";
                default: return m.Value;
            }
        });

        title = DateRegex().Replace(title, m =>
        {
            var value = m.Groups[2].Value;
            return m.Groups[1].Value switch
            {
                "📅" or "📆" or "🗓" => Date(value, ref due) ? "" : m.Value,
                "⏳" or "⌛" => Date(value, ref scheduled) ? "" : m.Value,
                "🛫" => Date(value, ref start) ? "" : m.Value,
                "✅" => Date(value, ref done) ? "" : m.Value,
                _ => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) ? "" : m.Value,
            };
        });

        title = PriorityRegex().Replace(title, m =>
        {
            priority = m.Value.TrimEnd('️') switch
            {
                "🔺" => TaskPriority.Highest,
                "⏫" => TaskPriority.High,
                "🔼" => TaskPriority.Medium,
                "🔽" => TaskPriority.Low,
                _ => TaskPriority.Lowest,
            };
            return "";
        });

        // 🔁 runs to the end, now that the dates, priorities and block id after it are gone.
        title = BlockIdRegex().Replace(title, "");
        var repeat = title.IndexOf("🔁", StringComparison.Ordinal);
        if (repeat >= 0)
        {
            recurrence = title[(repeat + 2)..].TrimStart('️').Trim();
            title = title[..repeat];
            if (recurrence.Length == 0) recurrence = null;
        }

        title = SpacesRegex().Replace(title, " ").Trim();
        return new TaskItem(path, line, status, text, title, due, scheduled, start, done, priority, recurrence, tags);
    }

    private static bool Date(string value, ref DateOnly? into)
    {
        if (!DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)) return false;
        into = date;
        return true;
    }

    private static TaskPriority? PriorityOf(string value) => value.ToLowerInvariant() switch
    {
        "highest" => TaskPriority.Highest,
        "high" => TaskPriority.High,
        "medium" => TaskPriority.Medium,
        "low" => TaskPriority.Low,
        "lowest" => TaskPriority.Lowest,
        _ => null,
    };

    private static int CountComments(string line)
    {
        var count = 0;
        for (var p = line.IndexOf("%%", StringComparison.Ordinal); p >= 0; p = line.IndexOf("%%", p + 2, StringComparison.Ordinal)) count++;
        return count;
    }

    // A list item's checkbox behind any quote markers and indentation, and behind lists nested on the same line, as
    // web/src/note/taskToggle.ts reads it; the status is any one character but a bracket.
    [GeneratedRegex(@"^((?:\s*>)*\s*(?:(?:[-*+]|\d+[.)])\s+)+\[)([^\[\]])\](?:\s+(.*))?$")]
    private static partial Regex TaskRegex();

    [GeneratedRegex(@"[\[(]\s*(due|scheduled|start|completion|created|priority|repeat)\s*::\s*([^\]\)]*)[\])]", RegexOptions.IgnoreCase)]
    private static partial Regex FieldRegex();

    // ➕ created and ❌ cancelled are read only to be left out of the title.
    [GeneratedRegex(@"(📅|📆|🗓|⏳|⌛|🛫|✅|➕|❌)️?\s*(\d{4}-\d{2}-\d{2})")]
    private static partial Regex DateRegex();

    [GeneratedRegex(@"(?:🔺|⏫|🔼|🔽|⏬)️?")]
    private static partial Regex PriorityRegex();

    [GeneratedRegex(@"\s\^[A-Za-z0-9-]+\s*$")]
    private static partial Regex BlockIdRegex();

    [GeneratedRegex(@"\s{2,}")]
    private static partial Regex SpacesRegex();
}
