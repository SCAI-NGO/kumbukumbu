// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json.Serialization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>What to watch: <c>note</c> or <c>folder</c>.</summary>
public sealed record WatchRequest(string Kind);

/// <summary>A note of a watched folder with changes not yet seen: its <c>path</c> inside the vault and their <c>count</c>.</summary>
public sealed record WatchedNoteView(string Path, int Count);

/// <summary>
/// A watch: the <c>vault</c> by the caller's name for it, the <c>path</c> inside it, its <c>kind</c> and the <c>count</c> of
/// changes she hasn't seen. A folder's <c>notes</c> are those with changes, most recently changed first. <c>gone</c>: the
/// note or folder was deleted; this is the one time it shows, and the watch has ended.
/// </summary>
public sealed record WatchView(
    string Vault,
    string Path,
    string Kind,
    int Count,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Gone = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<WatchedNoteView>? Notes = null);

/// <summary>Every watch of the vaults the session shows, by vault and path, and the <c>count</c> over them all.</summary>
public sealed record WatchesView(IReadOnlyList<WatchView> Watches, int Count);

/// <summary>
/// Watching a note or folder (ADR 0139): what others and agents changed there since she last looked. A change is a version
/// written by anything but her own browser sessions; her agents' writes count, as seeing those is the point. Sessions
/// only: watches are a person's, as her favourites are, and a hidden discreet vault's watches are neither answered nor
/// touched. A watch follows its note or folder when it is moved (the moves on record), and ends once its deletion has
/// been shown.
/// </summary>
public static class WatchApi
{
    public static void MapWatchApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/watches").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapGet("", ListAsync).Errors(401, 403);
        api.MapPut("/{vault}/{**path}", WatchAsync).Errors(400, 401, 403, 404, 409);
        api.MapDelete("/{vault}/{**path}", UnwatchAsync).Errors(400, 401, 403, 404, 409);
        api.MapPost("/seen/{vault}/{**path}", SeenAsync).Errors(400, 401, 403, 404, 409);
    }

    private static async Task<Ok<WatchesView>> ListAsync(RequestCaller caller, Watches watches, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        var user = caller.User!.Id;
        var key = caller.UserKey!;
        var hidden = await caller.HiddenIdsAsync(ct);
        var open = (await caller.OpenVaultsAsync(ct)).Where(a => !hidden.Contains(a.Id)).ToDictionary(a => a.Id);
        var views = new List<WatchView>();
        foreach (var vaultId in await watches.VaultsAsync(user, ct))
        {
            if (!open.TryGetValue(vaultId, out var access)) continue;
            var root = VaultPath.Root.Child(access.Name);
            var resolved = new List<(Watch Watch, string? Path)>();
            foreach (var watch in await watches.ReadAsync(user, key, vaultId, ct))
            {
                resolved.Add((watch, await WhereNowAsync(store, root, watch, ct)));
            }

            // Moves and deletions are written back: a moved watch keeps its new path, a deleted one is shown once.
            if (resolved.Any(r => r.Path != r.Watch.Path))
            {
                var moved = resolved.Where(r => r.Path is not null && r.Path != r.Watch.Path).ToDictionary(r => (r.Watch.Kind, r.Watch.Path), r => r.Path!);
                var gone = resolved.Where(r => r.Path is null).Select(r => (r.Watch.Kind, r.Watch.Path)).ToHashSet();
                await watches.UpdateAsync(user, key, vaultId, list =>
                    [.. list.Where(w => !gone.Contains((w.Kind, w.Path)))
                        .Select(w => moved.TryGetValue((w.Kind, w.Path), out var to) ? Moved(w, to) : w)],
                    ct);
            }

            foreach (var (watch, path) in resolved)
            {
                if (path is null)
                {
                    views.Add(new WatchView(access.Name, watch.Path, watch.Kind, 0, Gone: true));
                    continue;
                }

                var at = Below(root, path);
                if (watch.Kind == Watches.Note)
                {
                    var note = await store.GetAsync(at, ct);
                    views.Add(new WatchView(access.Name, path, watch.Kind, note is null ? 0 : await UnseenAsync(note, watch.Seen, access.Name, labels, ct)));
                    continue;
                }

                var notes = new List<(WatchedNoteView View, DateTime At)>();
                foreach (var stamp in await store.ListNoteStampsAsync(at, ct))
                {
                    if (stamp.Path == at || ArchiveFolder.Contains(stamp.Path)) continue;
                    var inside = string.Join('/', stamp.Path.Segments.Skip(1));
                    var seen = watch.NotesSeen?.GetValueOrDefault(inside) is { } one && one > watch.Seen ? one : watch.Seen;
                    if (stamp.At is { } written && written <= seen) continue;
                    if (await store.GetAsync(stamp.Path, ct) is not { } note) continue;
                    var count = await UnseenAsync(note, seen, access.Name, labels, ct);
                    if (count > 0) notes.Add((new WatchedNoteView(inside, count), note.LastWriteAt));
                }

                views.Add(new WatchView(access.Name, path, watch.Kind, notes.Sum(n => n.View.Count),
                    Notes: [.. notes.OrderByDescending(n => n.At).Select(n => n.View)]));
            }
        }

        return TypedResults.Ok(new WatchesView([.. views.OrderBy(v => v.Vault, StringComparer.Ordinal).ThenBy(v => v.Path, StringComparer.Ordinal)], views.Sum(v => v.Count)));
    }

    private static async Task<NoContent> WatchAsync(string vault, string path, WatchRequest body, RequestCaller caller, Watches watches, INoteStore store, TimeProvider time, CancellationToken ct)
    {
        var (access, at) = await TargetAsync(vault, path, body.Kind, caller, ct);
        var exists = body.Kind == Watches.Note ? await store.GetAsync(at, ct) is not null : await IsFolderAsync(store, at, ct);
        if (!exists) throw ApiErrors.NotFound($"There is no {body.Kind} {at.Value}.");
        var inside = Inside(at);
        var now = time.GetUtcNow().UtcDateTime;
        try
        {
            await watches.UpdateAsync(caller.User!.Id, caller.UserKey!, access.Id, list =>
                list.Any(w => w.Kind == body.Kind && w.Path == inside) ? list : [.. list, new Watch(body.Kind, inside, now)], ct);
        }
        catch (WatchesFullException e)
        {
            throw ApiErrors.BadRequest(e.Message);
        }
        catch (WatchesConflictException e)
        {
            throw new ApiException(StatusCodes.Status409Conflict, e.Message);
        }

        return TypedResults.NoContent();
    }

    private static async Task<NoContent> UnwatchAsync(string vault, string path, string? kind, RequestCaller caller, Watches watches, CancellationToken ct)
    {
        var (access, at) = await TargetAsync(vault, path, kind ?? (path.EndsWith(".md", StringComparison.Ordinal) ? Watches.Note : Watches.Folder), caller, ct);
        var inside = Inside(at);
        await Guarded(() => watches.UpdateAsync(caller.User!.Id, caller.UserKey!, access.Id, list => [.. list.Where(w => w.Path != inside)], ct));
        return TypedResults.NoContent();
    }

    /// <summary>
    /// She has seen <paramref name="path"/>: a note she opened (its watch, and its place in every watched folder above it),
    /// or a watched folder's "Mark all seen". Writes nothing where nothing watches it, so the web app may say so on every
    /// note it opens.
    /// </summary>
    private static async Task<NoContent> SeenAsync(string vault, string path, RequestCaller caller, Watches watches, TimeProvider time, CancellationToken ct)
    {
        var kind = path.EndsWith(".md", StringComparison.Ordinal) ? Watches.Note : Watches.Folder;
        var (access, at) = await TargetAsync(vault, path, kind, caller, ct);
        var inside = Inside(at);
        var user = caller.User!.Id;
        if (!(await watches.ReadAsync(user, caller.UserKey!, access.Id, ct)).Any(w => Covers(w, inside, kind))) return TypedResults.NoContent();
        var now = time.GetUtcNow().UtcDateTime;
        await Guarded(() => watches.UpdateAsync(user, caller.UserKey!, access.Id, list => [.. list.Select(w => !Covers(w, inside, kind) ? w
            : kind == Watches.Folder || w.Kind == Watches.Note ? w with { Seen = now, NotesSeen = null }
            : w with { NotesSeen = NotesSeen(w, inside, now) })], ct));
        return TypedResults.NoContent();
    }

    private static async Task Guarded(Func<Task> write)
    {
        try
        {
            await write();
        }
        catch (WatchesConflictException e)
        {
            throw new ApiException(StatusCodes.Status409Conflict, e.Message);
        }
    }

    /// <summary>Whether <paramref name="watch"/> is about <paramref name="inside"/>: the very note or folder, or a folder above the note.</summary>
    private static bool Covers(Watch watch, string inside, string kind) =>
        watch.Path == inside && watch.Kind == kind || kind == Watches.Note && watch.Kind == Watches.Folder && IsBelow(inside, watch.Path);

    /// <summary>The folder's notes seen one by one, with <paramref name="inside"/> now, the oldest dropped past the cap;
    /// those no later than the folder's own <c>Seen</c> say nothing and go too.</summary>
    private static Dictionary<string, DateTime> NotesSeen(Watch folder, string inside, DateTime now)
    {
        var seen = (folder.NotesSeen ?? []).Where(p => p.Value > folder.Seen).ToDictionary();
        seen[inside] = now;
        return seen.OrderByDescending(p => p.Value).Take(Watches.NotesSeenCap).ToDictionary();
    }

    /// <summary>The versions of <paramref name="note"/> after <paramref name="seen"/> that weren't her own browser sessions'.</summary>
    private static async Task<int> UnseenAsync(StoredNote note, DateTime seen, string vault, WriterLabels labels, CancellationToken ct)
    {
        // From the times and references alone: NoteHistory.Versions would hash every version's text, on every call,
        // for every note below every watched folder (L10-16).
        var count = 0;
        foreach (var (writtenAt, reference) in note.History.Select(h => (h.WrittenAt, h.Ref)).Prepend((note.LastWriteAt, note.Ref)))
        {
            if (writtenAt <= seen) continue;
            if (reference is { Kind: WriterRef.Session } r && await labels.IsOwnAsync(vault, r, ct)) continue;
            count++;
        }

        return count;
    }

    /// <summary>Where the watched note or folder is now, inside the vault: its path, the path the moves on record lead to,
    /// or null once it is gone.</summary>
    private static async Task<string?> WhereNowAsync(INoteStore store, VaultPath root, Watch watch, CancellationToken ct)
    {
        var at = Below(root, watch.Path);
        if (watch.Kind == Watches.Note)
        {
            for (var hop = 0; hop < 10; hop++)
            {
                if (await store.GetAsync(at, ct) is not null) return Inside(at);
                if (await store.FindMoveAsync(at, ct) is not { } move) return null;
                at = move.To;
            }

            return null;
        }

        if (await IsFolderAsync(store, at, ct)) return watch.Path;
        // A folder moves note by note: the latest move out of it says where the folder went.
        var prefix = at.Segments.Count;
        var latest = (await store.ListMovesAsync(at, ct))
            .Where(m => m.From.Segments.Count > prefix && m.From.Segments.Take(prefix).SequenceEqual(at.Segments, StringComparer.Ordinal))
            .MaxBy(m => m.MovedAt);
        if (latest is null) return null;
        var rest = latest.From.Segments.Skip(prefix).ToList();
        var to = latest.To.Segments;
        if (to.Count <= rest.Count || !to.Skip(to.Count - rest.Count).SequenceEqual(rest, StringComparer.Ordinal)) return null;
        var folder = to.Take(to.Count - rest.Count).Aggregate(VaultPath.Root, (p, s) => p.Child(s));
        return folder.Segments.Count > 1 && await IsFolderAsync(store, folder, ct) ? Inside(folder) : null;
    }

    private static Watch Moved(Watch watch, string to)
    {
        if (watch.NotesSeen is null) return watch with { Path = to };
        // A folder's notes keep their seen times under the folder's new path.
        var seen = watch.NotesSeen.ToDictionary(p => IsBelow(p.Key, watch.Path) ? to + p.Key[watch.Path.Length..] : p.Key, p => p.Value);
        return watch with { Path = to, NotesSeen = seen };
    }

    private static async Task<bool> IsFolderAsync(INoteStore store, VaultPath path, CancellationToken ct) =>
        path.Segments.Count > 1 && ((await store.ListNotesUnderAsync(path, ct)).Count > 0 || (await StoreAttachments.UnderAsync(store, path, ct)).Count > 0);

    /// <summary>The vault the session shows under <paramref name="vault"/>, and the path in it; a hidden one is no vault.</summary>
    private static async Task<(Vaults.VaultAccess Access, VaultPath At)> TargetAsync(string vault, string path, string kind, RequestCaller caller, CancellationToken ct)
    {
        if (kind is not (Watches.Note or Watches.Folder)) throw ApiErrors.BadRequest("kind is note or folder.");
        var at = ApiPaths.Parse(vault, path, note: kind == Watches.Note);
        if (at.Segments.Count < 2) throw ApiErrors.BadRequest("A watch names a note or a folder inside a vault.");
        if (ArchiveFolder.Contains(at)) throw ApiErrors.BadRequest($"{at.Value} is archived: an archived note or folder can't be watched.");
        var hidden = await caller.HiddenIdsAsync(ct);
        var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == at.Segments[0] && !hidden.Contains(a.Id))
            ?? throw ApiErrors.NotFound($"There is no vault '{at.Segments[0]}'.");
        return (access, at);
    }

    private static VaultPath Below(VaultPath root, string inside) => inside.Split('/').Aggregate(root, (p, s) => p.Child(s));

    private static string Inside(VaultPath path) => string.Join('/', path.Segments.Skip(1));

    private static bool IsBelow(string inside, string folder) => inside.StartsWith(folder + "/", StringComparison.Ordinal);
}
