// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Tags;
using Kumbu.Core.Tasks;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>
/// An open task as Me › Tasks lists it: <c>line</c> 1-based; <c>status</c> the character between its brackets; <c>text</c>
/// what follows them as written, which a tick sends back; <c>title</c> that text without its dates, priority and recurrence;
/// dates as <c>2026-12-08</c>; <c>priority</c> <c>highest</c>, <c>high</c>, <c>medium</c>, <c>none</c>, <c>low</c> or
/// <c>lowest</c>; <c>group</c> <c>overdue</c>, <c>today</c>, <c>week</c>, <c>later</c> or <c>noDate</c> on the caller's today;
/// <c>canWrite</c> whether she may tick it.
/// </summary>
public sealed record TaskView(string Path, string Vault, string Note, int Line, string Status, string Text, string Title,
    string? Due, string? Scheduled, string? Start, string Priority, string? Recurrence, IReadOnlyList<string> Tags, string Group, bool CanWrite);

/// <summary>The open tasks of every vault the session shows, or of one, sorted within their groups; <c>today</c> the caller's day.</summary>
public sealed record TasksView(IReadOnlyList<TaskView> Tasks, string Today);

/// <summary>A tick: the task on <c>line</c> of <c>path</c> whose text is still <c>text</c> gets the status <c>status</c> (one
/// character: <c>x</c> ticks it, the status it had undoes the tick).</summary>
public sealed record TickRequest(string Path, int Line, string Text, string Status);

/// <summary>The note's version after a tick.</summary>
public sealed record TickedView(string Path, string Version);

/// <summary>Tasks across vaults (tasks design §6, ADR 0137), on the reader of <c>sh tasks</c>: read on demand from the
/// unlocked notes, through the session's store, so a discreet vault the session hides is not read.</summary>
public static class TasksApi
{
    public static void MapTasksApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter);
        // Polled while the page is open, as What's on is: it doesn't count as the session's use.
        api.MapGet("/tasks", TasksAsync).WithMetadata(BackgroundMetadata.Instance).Errors(400, 401, 404, 503);
        api.MapPost("/vaults/{vault}/tasks/tick", TickAsync).Errors(400, 401, 403, 404, 409, 503, 507);
    }

    /// <summary><paramref name="vault"/>: one vault only; <paramref name="tag"/>: only tasks with that tag on their line or in
    /// their note's frontmatter.</summary>
    private static async Task<Ok<TasksView>> TasksAsync(
        string? vault, string? tag, INoteStore store, RequestCaller caller, ICallerZone callerZone, TimeProvider time, CancellationToken ct)
    {
        string? asked = null;
        if (!string.IsNullOrWhiteSpace(tag) && (asked = TagFilter.Parse(tag)) is null) throw ApiErrors.BadRequest(TagFilter.NotATag(tag));

        IReadOnlyList<string> vaults;
        if (vault is null) vaults = await store.ListVaultsAsync(ct);
        else
        {
            var root = ApiPaths.Parse(vault, null, note: false);
            await NoteApi.RequireVaultAsync(store, root, ct);
            vaults = [root.Segments[0]];
        }

        var zone = await callerZone.ZoneAsync(ct);
        var today = Zones.ToLocal(time.GetUtcNow().UtcDateTime, zone).Day;
        var views = new List<TaskView>();
        foreach (var name in vaults)
        {
            var canWrite = caller.CanWrite(name);
            foreach (var group in (await TaskReader.ReadVaultAsync(store, name, asked, ct)).GroupBy(t => t.GroupOn(today)))
            {
                views.AddRange(TaskReader.Sorted(group).Select(t => View(t, group.Key, canWrite)));
            }
        }

        // One list: by group, and within it as sorted, across vaults.
        var order = views.Select((v, i) => (v, i)).OrderBy(x => GroupRank(x.v.Group)).ThenBy(x => PriorityRank(x.v.Priority))
            .ThenBy(x => x.v.Due ?? x.v.Scheduled ?? x.v.Start ?? "9999").ThenBy(x => x.i).Select(x => x.v).ToList();
        return TypedResults.Ok(new TasksView(order, Day(today)));
    }

    private static async Task<Ok<TickedView>> TickAsync(string vault, TickRequest body, INoteStore store, NoteWriter writer, CancellationToken ct)
    {
        var path = await CalendarApi.NoteInAsync(vault, body.Path, store, ct);
        if (body.Status is not { Length: 1 } || body.Status[0] is '[' or ']' || char.IsControl(body.Status[0]) || char.IsSurrogate(body.Status[0]))
            throw ApiErrors.BadRequest("A task's status is one character, such as x or a space.");
        if (body.Line < 1 || string.IsNullOrEmpty(body.Text)) throw ApiErrors.BadRequest("A tick names the task's line and its text.");
        if (((ICaller)writer.Caller).Refuse("tasks", path) is { } refused) BoardApi.Check(refused with { Kind = ShellErrorKind.Refused }, "tasks");

        var note = await store.GetAsync(path, ct) ?? throw await NoteApi.MissingAsync(store, path, ct);
        if (!TaskReader.Counts(path) || TaskReader.Tick(note.Content, body.Line, body.Text, body.Status[0]) is not { } content)
            throw new ApiException(StatusCodes.Status409Conflict, $"The task changed in {path.Value} since the list was read; it was left as it is.");
        if (content == note.Content) return TypedResults.Ok(new TickedView(path.Value, note.Version));

        var written = await writer.WriteAsync(path.Value, content, note.Version, ct);
        BoardApi.Check(written, "write");
        return TypedResults.Ok(new TickedView(path.Value, written.Version!.Token));
    }

    private static TaskView View(TaskItem t, TaskGroup group, bool canWrite) => new(
        t.Path.Value, t.Path.Segments[0], t.Path.Name[..^3], t.Line, t.Status.ToString(), t.Text, t.Title,
        Day(t.Due), Day(t.Scheduled), Day(t.Start), Priority(t.Priority), t.Recurrence, t.Tags, Group(group), canWrite);

    private static string Group(TaskGroup group) => group switch
    {
        TaskGroup.Overdue => "overdue",
        TaskGroup.Today => "today",
        TaskGroup.Week => "week",
        TaskGroup.Later => "later",
        _ => "noDate",
    };

    private static int GroupRank(string group) => group switch { "overdue" => 0, "today" => 1, "week" => 2, "later" => 3, _ => 4 };

    private static string Priority(TaskPriority priority) => priority.ToString().ToLowerInvariant();

    private static int PriorityRank(string priority) => (int)Enum.Parse<TaskPriority>(priority, ignoreCase: true);

    private static string? Day(DateOnly? day) => day?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
