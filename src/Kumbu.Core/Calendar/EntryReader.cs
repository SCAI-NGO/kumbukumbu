// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Kumbu.Core.Board;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Core.Tags;

namespace Kumbu.Core.Calendar;

/// <summary>
/// The one place that decides whether a note is a calendar entry (spec §2): by <c>when</c>, by its name as a day or week note,
/// or as a board card with <c>due</c>. A value it can't read makes a problem, never a silently dropped entry. Pure; changes nothing.
/// </summary>
public static partial class EntryReader
{
    /// <summary>A note's frontmatter as the calendar reads it; the key lines are looked for only when the values can't be read.</summary>
    private sealed record ReadFrontmatter(FrontmatterValues Values, bool CalendarKeyLine, bool DueKeyLine);

    // Keyed by the content string, as TagReader's: a read lives as long as that version of the note is held. Readers at the
    // same time share one.
    private static readonly ConditionalWeakTable<string, Lazy<ReadFrontmatter>> Cache = new();

    private static readonly FrontmatterValues TooLargeValues = new(new Dictionary<string, object?>(), Frontmatter.TooLargeProblem);

    private const string DateHint = "write 2026-11-20, 2026-11-20T14:00 or 2026-W47";

    /// <summary>The parsed frontmatter of <paramref name="content"/>, remembered for as long as that text is held.</summary>
    internal static FrontmatterValues Parsed(string content) => ReadOf(content).Values;

    private static ReadFrontmatter ReadOf(string content) =>
        Cache.GetValue(content, c => new Lazy<ReadFrontmatter>(() => Compute(c), LazyThreadSafetyMode.ExecutionAndPublication)).Value;

    // Frontmatter longer than aliases are read from is too large for the calendar too.
    private static ReadFrontmatter Compute(string content)
    {
        var lines = Lines.Split(content);
        var end = Outline.FrontmatterEnd(lines);
        var values = lines.Take(end).Sum(l => l.Length + 1) > NoteAliases.MaxFrontmatterLength ? TooLargeValues : Frontmatter.Read(content);
        if (values.Problem is null) return new ReadFrontmatter(values, false, false);

        bool calendar = false, due = false;
        for (var i = 1; i < end - 1; i++)
        {
            if (CalendarKeyLine().Match(lines[i]) is not { Success: true } match) continue;
            if (match.Groups["key"].Value == "due") due = true;
            else calendar = true;
        }

        return new ReadFrontmatter(values, calendar, due);
    }

    /// <summary>Exactly one of Entry and Problem is set, or neither (not an entry). A card's task key gives both: the entry, and the problem.</summary>
    public static (Entry? Entry, CalendarProblem? Problem) Read(Note note, BoardDefinition? board)
    {
        var (entry, problem) = ReadEntry(note, board);
        return (entry is null ? null : entry with { Tags = TagsOf(note.Content) }, problem);
    }

    /// <summary>The note's tags, once each and sorted, without its flag: a flag is a mark, not a topic to filter What's on by.</summary>
    private static IReadOnlyList<string> TagsOf(string content) =>
        [.. TagReader.Of(content).Select(u => u.Tag).Where(t => Flags.NameOf(t) is null).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)];

    private static (Entry? Entry, CalendarProblem? Problem) ReadEntry(Note note, BoardDefinition? board)
    {
        var path = note.Path;
        if (ArchiveFolder.Contains(path)) return (null, null);

        var title = path.Name.EndsWith(".md", StringComparison.Ordinal) ? path.Name[..^".md".Length] : path.Name;
        var named = IsDayOrWeekName(path.Name, out var byName);
        var cardPlace = board is not null && IsCardPlace(path);

        var frontmatter = ReadOf(note.Content);
        var read = frontmatter.Values;
        if (read.Problem is not null)
        {
            return named || frontmatter.CalendarKeyLine || (cardPlace && frontmatter.DueKeyLine)
                ? (null, new CalendarProblem(path, title, $"the frontmatter does not parse: {read.Problem}",
                    "I can't read this note's properties; fix them in the note", new Dictionary<string, string>()))
                : (null, null);
        }

        // On a card, reason is the board's key (BoardReader reads it as written).
        var (values, twice) = CalendarKeys.Fold(read.Values, cardPlace && HasColumn(read.Values) ? "reason" : null);
        var problems = new Problems(path, title);
        problems.Twice(read.Values, twice);
        if (cardPlace && HasColumn(values))
            return ReadCard(values, problems, board!, (values["column"] as string ?? Text(values["column"])).Trim());
        // A card of a board that can't be read: its due would otherwise be nobody's (anti-goal 1).
        if (board is null && IsCard(path, values) && Given(values, "due") is { } due)
        {
            return (null, new CalendarProblem(path, title, $"due: {Text(due)} is on a card of a board that can't be read (Board.md); fix the board",
                "This card's date can't be shown until its board can be read again", new Dictionary<string, string>()));
        }

        var whenValue = Given(values, "when");
        var untilValue = Given(values, "until");
        CalendarTime? when = null;
        if (whenValue is not null)
        {
            if (CalendarTime.TryParse(whenValue, out var parsed))
            {
                problems.Readable("when", whenValue);
                when = parsed;
            }
            else
            {
                problems.Add($"when: {Text(whenValue)} is not a date; {DateHint}", $"`when: {Text(whenValue)}` – I need a date like 2026-11-20");
            }
        }
        else if (named)
        {
            when = byName;
        }
        else if (untilValue is not null)
        {
            problems.Add("until without when; give the start as when too", "This has an end but no start – I need the start too");
        }
        else
        {
            return (null, null);
        }

        var zone = ReadZone(values, problems);

        CalendarTime? until = null;
        if (untilValue is not null)
        {
            if (!CalendarTime.TryParse(untilValue, out var end))
            {
                problems.Add($"until: {Text(untilValue)} is not a date; {DateHint}", $"`until: {Text(untilValue)}` – I need a date like 2026-11-20");
            }
            else if (when is { } start && end.Kind != start.Kind)
            {
                problems.Add($"until is a {KindName(end.Kind)} but when is a {KindName(start.Kind)}; give both the same kind",
                    $"`until` is a {KindName(end.Kind)} but `when` is a {KindName(start.Kind)} – I need both of the same kind");
            }
            else if (when is { } from && Before(end, from, zone ?? TimeZoneInfo.Utc))
            {
                problems.Add($"until {Text(untilValue)} is before when {(whenValue is null ? from.Write() : Text(whenValue))}",
                    $"The end, {Human(end)}, is before the start, {Human(from)}");
            }
            else
            {
                problems.Readable("until", untilValue);
                until = end;
            }
        }

        var task = TaskMark.None;
        if (Given(values, "task") is { } taskValue)
        {
            var status = taskValue is string text ? text.Trim().ToLowerInvariant() : null;
            if (status is "open" or "closed")
            {
                problems.Readable("task", taskValue);
                task = status == "open" ? TaskMark.Open : TaskMark.Closed;
            }
            else
            {
                problems.Add($"task: {Text(taskValue)} is neither open nor closed", $"`task: {Text(taskValue)}` – I need open or closed");
            }
        }

        DateOnly? closed = null;
        if (Given(values, "closed") is { } closedValue)
        {
            if (CalendarTime.TryParse(closedValue, out var day) && day.Kind == TimeKind.Day)
            {
                problems.Readable("closed", closedValue);
                closed = day.Date;
            }
            else
            {
                problems.Add($"closed: {Text(closedValue)} is not a day; write 2026-11-20", $"`closed: {Text(closedValue)}` – I need a day like 2026-11-20");
            }
        }

        var reason = ReadReason(values, problems);
        var upcoming = ReadUpcoming(values, problems);
        if (problems.Any) return (null, problems.Problem());

        return (new Entry(path, title, task == TaskMark.None ? EntryKind.Dated : EntryKind.Task, when!, until, task, closed, reason,
            upcoming, zone, named && whenValue is null, null), null);
    }

    /// <summary>Whether <paramref name="name"/> is exactly <c>YYYY-MM-DD.md</c> or <c>YYYY-Www.md</c> of a real day or week.</summary>
    public static bool IsDayOrWeekName(string name, out CalendarTime when)
    {
        when = default!;
        return DayOrWeekName().IsMatch(name)
            && CalendarTime.TryParse(name[..^".md".Length], out when)
            && when.Kind is TimeKind.Day or TimeKind.Week;
    }

    /// <summary>Whether a note is a board card by its place and its <c>column</c>, whether or not its board can be read: the
    /// calendar never writes a card's status or date (spec §2.5).</summary>
    internal static bool IsCard(VaultPath path, IReadOnlyDictionary<string, object?> values) =>
        IsCardPlace(path) && HasColumn(values);

    // Any column value makes a card, a number or a list too; only an empty one doesn't.
    private static bool HasColumn(IReadOnlyDictionary<string, object?> values) => Given(values, "column") is not null;

    // The board decides by place (spec §4): directly in /<vault>/Board/, not Board.md itself.
    private static bool IsCardPlace(VaultPath path) =>
        path.Segments.Count == 3 && BoardPaths.Folder(path.Segments[0]).Child(path.Name) == path && path != BoardPaths.Definition(path.Segments[0]);

    /// <summary>A card's <c>due</c> is its <c>when</c>; its column is its status (spec §2.5).</summary>
    private static (Entry? Entry, CalendarProblem? Problem) ReadCard(
        IReadOnlyDictionary<string, object?> values, Problems problems, BoardDefinition board, string written)
    {
        var marked = Given(values, "task") is not null || Given(values, "closed") is not null;
        if (Given(values, "due") is not { } dueValue)
        {
            // A card's date is its due; a when or a task on it would otherwise vanish without a word (anti-goal 1).
            if (Given(values, "when") is null && !marked) return (null, null);
            problems.Add("on a card the date is its due; set it with the board tool", "On a card the date goes in `due`; set it on the board");
            return (null, problems.Problem());
        }

        CalendarTime? due = null;
        if (CalendarTime.TryParse(dueValue, out var day) && day.Kind == TimeKind.Day)
        {
            problems.Readable("due", dueValue);
            due = day;
        }
        else
        {
            problems.Add($"due: {Text(dueValue)} is not a date; write 2026-11-20", $"`due: {Text(dueValue)}` – I need a date like 2026-11-20");
        }

        var reason = ReadReason(values, problems);
        var upcoming = ReadUpcoming(values, problems);
        if (marked) problems.Add(CardMarked, CardMarkedPlain);
        if (problems.Twofold || due is null || upcoming is null && Given(values, "upcoming") is not null) return (null, problems.Problem());

        // A column the board doesn't have is the board's problem; for the calendar the deadline is still open.
        var column = board.Find(written);
        var closed = column is { Archivable: true } or { NeedsReason: true };
        var entry = new Entry(problems.Path, problems.Title, EntryKind.Card, due!, null, closed ? TaskMark.Closed : TaskMark.Open, null,
            closed ? reason : null, upcoming, null, false, column?.Name ?? written);

        return (entry, problems.Any ? problems.Problem() : null);
    }

    private const string CardMarked = "on a card the column is the status; move it with the board tool";
    private const string CardMarkedPlain = "Whether this card is done is its column on the board; change it there";

    private static TimeZoneInfo? ReadZone(IReadOnlyDictionary<string, object?> values, Problems problems)
    {
        if (Given(values, "tz") is not { } value) return null;
        if (Zones.Find(value as string) is { } zone)
        {
            problems.Readable("tz", value);
            return zone;
        }

        problems.Add($"tz: {Text(value)} is not a time zone (an IANA name such as Europe/Vienna)",
            $"`tz: {Text(value)}` – I need a time zone like Europe/Vienna");
        return null;
    }

    private static string? ReadReason(IReadOnlyDictionary<string, object?> values, Problems problems)
    {
        if (Given(values, "reason") is not string reason) return null;
        problems.Readable("reason", reason);
        return Cut(reason);
    }

    /// <summary>The longest value the calendar answers with, as long as a write may make a reason (CalendarService's MaxReason);
    /// a longer hand-written one is cut, never at half a character.</summary>
    private const int MaxShown = 2000;

    private static string Cut(string text)
    {
        if (text.Length <= MaxShown) return text;
        return text[..(char.IsHighSurrogate(text[MaxShown - 1]) ? MaxShown - 1 : MaxShown)];
    }

    private static Upcoming? ReadUpcoming(IReadOnlyDictionary<string, object?> values, Problems problems)
    {
        if (Given(values, "upcoming") is not { } value) return null;
        if (value is string text && Upcoming.TryParse(text, out var upcoming))
        {
            problems.Readable("upcoming", value);
            return upcoming;
        }

        problems.Add($"upcoming: {Text(value)} is not a span; write 7d, 2w or 12h", $"`upcoming: {Text(value)}` – I need a span like 7d");
        return null;
    }

    // An empty key ("when:", as templates leave it) is no value.
    private static object? Given(IReadOnlyDictionary<string, object?> values, string key) =>
        values.GetValueOrDefault(key) switch
        {
            string text when string.IsNullOrWhiteSpace(text) => null,
            var value => value,
        };

    private const int ShownLength = 60;

    /// <summary>A value as the person wrote it, on one line and cut short: it is shown back, not stored.</summary>
    private static string Text(object? value)
    {
        var text = value switch
        {
            string s => s,
            IReadOnlyList<object?> list => "[" + string.Join(", ", list.Take(10).Select(Text)) + (list.Count > 10 ? ", …" : "") + "]",
            IReadOnlyDictionary<string, object?> => "{…}",
            _ => value?.ToString() ?? "",
        };
        text = new string([.. text.Select(c => char.IsControl(c) ? ' ' : c)]).Trim();
        return text.Length > ShownLength ? text[..ShownLength].TrimEnd() + "…" : text;
    }

    private static string KindName(TimeKind kind) => kind switch
    {
        TimeKind.Day => "day",
        TimeKind.Time => "time",
        _ => "week",
    };

    private static string Human(CalendarTime value) => value.Kind switch
    {
        TimeKind.Day => value.Date.ToString("d MMM", CultureInfo.InvariantCulture),
        TimeKind.Time => value.Date.ToString("d MMM", CultureInfo.InvariantCulture) + " " + value.Clock.ToString("HH:mm", CultureInfo.InvariantCulture),
        _ => $"Week {value.IsoWeek}",
    };

    // Two local times compare as written; once an offset is involved, as instants (in the note's zone, else UTC).
    private static bool Before(CalendarTime until, CalendarTime when, TimeZoneInfo zone) =>
        until.Kind != TimeKind.Time ? until.Date < when.Date
        : until.Offset is null && when.Offset is null ? until.Date.ToDateTime(until.Clock) < when.Date.ToDateTime(when.Clock)
        : until.StartUtc(zone) < when.StartUtc(zone);

    // The calendar's keys in any case; due, the board's, only as written.
    [GeneratedRegex(@"^(?<q>[""']?)(?<key>(?i:when|until|task)|due)\k<q>[ \t]*:")]
    private static partial Regex CalendarKeyLine();

    [GeneratedRegex(@"^([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{4}-W[0-9]{2})\.md\z")]
    private static partial Regex DayOrWeekName();

    /// <summary>What is wrong with a note's calendar keys, and the keys that read.</summary>
    private sealed class Problems(VaultPath path, string title)
    {
        private readonly List<(string What, string Plain)> found = [];
        private readonly Dictionary<string, string> readable = [];
        private readonly HashSet<string> twice = [];

        public VaultPath Path => path;

        public string Title => title;

        public bool Any => found.Count > 0;

        /// <summary>Whether a calendar key is written in two spellings: then no spelling wins, and the note is no entry.</summary>
        public bool Twofold => twice.Count > 0;

        public void Add(string what, string plain) => found.Add((what, plain));

        /// <summary>A problem for each key of <paramref name="names"/>, written in more than one spelling in <paramref name="values"/>.</summary>
        public void Twice(IReadOnlyDictionary<string, object?> values, IReadOnlyList<string> names)
        {
            foreach (var name in names)
            {
                var spellings = CalendarKeys.Spellings(values, name);
                var quoted = spellings.Select(s => $"`{Text(s)}`").ToList();
                Add($"{name} is written {(spellings.Count == 2 ? "twice" : $"{spellings.Count} times")} ({string.Join(", ", spellings.Select(Text))}); keep one",
                    $"{string.Join(", ", quoted[..^1])} and {quoted[^1]} are {(spellings.Count == 2 ? "both" : "all")} there – I need just one");
                twice.Add(name);
            }
        }

        public void Readable(string key, object value)
        {
            if (value is string written && !twice.Contains(key)) readable[key] = Cut(written);
        }

        public CalendarProblem Problem() =>
            new(path, title, string.Join(". ", found.Select(f => f.What)), string.Join(". ", found.Select(f => f.Plain)), readable);
    }
}
