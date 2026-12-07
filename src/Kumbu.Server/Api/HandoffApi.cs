// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Handoffs;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>Who wrote one of a hand-off's keys, as the caller is shown it (collab design §8.2): <c>display</c> and <c>kind</c> as
/// History gives them, <c>at</c> the write's time (UTC), <c>own</c> whether it was the caller's own user.</summary>
public sealed record HandoffWriterView(string Display, string? Kind, DateTime At, bool Own);

/// <summary>A note's hand-off (ADR 0100): <c>task</c>, null when it has none; <c>done</c> the day an agent marked it done and
/// <c>reply</c> what it did; <c>requestedBy</c> and <c>doneBy</c> the writers of those keys, null where not recorded;
/// <c>canWrite</c> whether the caller may hand it off, change or withdraw it.</summary>
public sealed record HandoffView(string? Task, string? Done, string? Reply, HandoffWriterView? RequestedBy, HandoffWriterView? DoneBy, bool CanWrite);

/// <summary>Hands the note to the agent with <c>task</c>, or gives it a new one; a done hand-off is handed off again.</summary>
public sealed record SetHandoffRequest(string Path, string Task);

public sealed record HandoffPathRequest(string Path);

/// <summary>The note a hand-off's write changed, with its new version and its hand-off.</summary>
public sealed record HandoffWrittenView(string Path, string Version, HandoffView Note);

/// <summary>A note's hand-off for the web app: read on demand through the session's store, written through
/// <see cref="HandoffService"/> with the caller's rights, as <c>sh handoff</c> does.</summary>
public static class HandoffApi
{
    private const string Tool = "handoff";

    public static void MapHandoffApi(this IEndpointRouteBuilder app)
    {
        var vault = app.MapGroup("/api/vaults/{vault}/handoff").AddEndpointFilter(ApiErrors.Filter);
        vault.MapGet("", HandoffAsync).Errors(400, 401, 404, 503);
        vault.MapPost("", SetAsync).Errors(400, 401, 403, 404, 409, 503, 507);
        vault.MapPost("remove", RemoveAsync).Errors(400, 401, 403, 404, 409, 503, 507);
    }

    /// <summary>The hand-off of the note at <paramref name="path"/> (<c>/Work/x.md</c>, in <paramref name="vault"/>).</summary>
    private static async Task<Ok<HandoffView>> HandoffAsync(string vault, string path, INoteStore store, IWriterLabels labels, RequestCaller caller, CancellationToken ct)
    {
        var notePath = await CalendarApi.NoteInAsync(vault, path, store, ct);
        return TypedResults.Ok((await ViewAsync(notePath, store, labels, caller, ct)).View);
    }

    private static async Task<Ok<HandoffWrittenView>> SetAsync(
        string vault, SetHandoffRequest body, INoteStore store, HandoffService handoffs, IWriterLabels labels, RequestCaller caller, CancellationToken ct)
    {
        var path = await CalendarApi.NoteInAsync(vault, body.Path, store, ct);
        return await WrittenAsync(path, await handoffs.SetAsync(path.Value, body.Task ?? "", ct), store, labels, caller, ct);
    }

    private static async Task<Ok<HandoffWrittenView>> RemoveAsync(
        string vault, HandoffPathRequest body, INoteStore store, HandoffService handoffs, IWriterLabels labels, RequestCaller caller, CancellationToken ct)
    {
        var path = await CalendarApi.NoteInAsync(vault, body.Path, store, ct);
        return await WrittenAsync(path, await handoffs.RemoveAsync(path.Value, ct), store, labels, caller, ct);
    }

    private static async Task<Ok<HandoffWrittenView>> WrittenAsync(
        VaultPath path, Kumbu.Core.Sh.ShellResult result, INoteStore store, IWriterLabels labels, RequestCaller caller, CancellationToken ct)
    {
        BoardApi.Check(result, Tool);
        // The version of the state the view was read from: a write in between must not pair an older version with a newer view.
        var (version, view) = await ViewAsync(path, store, labels, caller, ct);
        return TypedResults.Ok(new HandoffWrittenView(path.Value, version, view));
    }

    private static async Task<(string Version, HandoffView View)> ViewAsync(
        VaultPath path, INoteStore store, IWriterLabels labels, RequestCaller caller, CancellationToken ct)
    {
        var note = await store.GetAsync(path, ct) ?? throw await NoteApi.MissingAsync(store, path, ct);
        var handoff = await HandoffReader.ReadAsync(note, labels, ct);
        // Exactly the service's own check, so the dialog offers a change only where the write would pass.
        var canWrite = ((ICaller)caller).Refuse(Tool, path) is null;
        return (note.Version, new HandoffView(handoff?.Task, handoff?.Done, handoff?.Reply, Writer(handoff?.RequestedBy), Writer(handoff?.DoneBy), canWrite));
    }

    private static HandoffWriterView? Writer(HandoffWriter? writer) =>
        writer is null ? null : new HandoffWriterView(writer.Display, writer.Kind, writer.At, writer.Own);
}
