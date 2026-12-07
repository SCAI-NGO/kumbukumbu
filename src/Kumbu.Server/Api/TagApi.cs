// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tags;
using Kumbu.Server.Auth;
using Kumbu.Server.Metrics;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A tag in the spelling used most often, without '#', and how many notes carry it.</summary>
public sealed record TagCountView(string Tag, int Count);

/// <summary>A line where a tag stands, 1-based; <c>tag</c> as written there (a nested one for a parent asked for).</summary>
public sealed record TagLineView(string Path, int Line, string Text, string Tag);

/// <summary>A rename of the tag <c>from</c> (and every tag nested below it) to <c>to</c> below <c>path</c> (a vault, a
/// folder or a note).</summary>
public sealed record TagRenameRequest(string Path, string From, string To);

/// <summary>The apply of a rename preview's <c>plan</c>, with the call the preview was made for.</summary>
public sealed record TagRenameApplyRequest(string Path, string From, string To, string Plan);

/// <summary>A line the rename changes, 1-based; <c>after</c> null where the line goes (a frontmatter list item a merge
/// makes twice). Of a long line a window around the change, "…" where it is cut.</summary>
public sealed record TagRenameLineView(int Line, string Before, string? After);

public sealed record TagRenameNoteView(string Path, string Version, IReadOnlyList<TagRenameLineView> Lines);

/// <summary>A note carrying the tag that the rename leaves as it is: <c>reason</c> <c>structural</c> (the board's
/// Board.md, which needs maintain) or <c>frontmatter</c> (its tags written in a way the rename can't safely rewrite).</summary>
public sealed record TagLeftOutView(string Path, string Reason);

/// <summary>The changed lines by note, <c>total</c> the tags renamed; <c>plan</c> null when nothing changes.</summary>
public sealed record TagRenamePreviewView(IReadOnlyList<TagRenameNoteView> Notes, int Total, IReadOnlyList<TagLeftOutView> LeftOut, string? Plan);

public sealed record TagRenamedNoteView(string Path, string Version);

public sealed record TagRenamedView(int Renamed, IReadOnlyList<TagRenamedNoteView> Versions);

/// <summary>The 409 of an apply: <c>changed</c> names the notes that changed since the preview.</summary>
public sealed record TagRenameConflictView(string Error, IReadOnlyList<string> Changed);

/// <summary>Tags for the web app, read as <c>tags</c> in <c>sh</c> reads them: from the notes, nothing stored. Rename tag…
/// (teamwork design §3) is the web app's own feature, sessions only, and like find and replace takes one of the places
/// of the calls that cost seconds of CPU (<see cref="HeavyCallGate"/>).</summary>
public static class TagApi
{
    public static void MapTagApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/tags").AddEndpointFilter(ApiErrors.Filter);
        api.MapGet("", ListAsync).Errors(400, 401, 404, 503);
        api.MapGet("notes", NotesAsync).Errors(400, 401, 404, 503);
        api.MapPost("rename/preview", RenamePreviewAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 503);
        api.MapPost("rename", RenameAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 503)
            .Produces<TagRenameConflictView>(StatusCodes.Status409Conflict);
    }

    private static async Task<Ok<TagRenamePreviewView>> RenamePreviewAsync(
        TagRenameRequest body, TagRenamer renamer, HeavyCallGate gate, RequestCaller caller, CancellationToken ct)
    {
        using var place = await gate.StartAsync(caller.User?.Id ?? "", ct);
        var (preview, error) = await renamer.PreviewAsync(body.Path, body.From, body.To, ct);
        if (preview is null) throw Refusal(error!);
        return TypedResults.Ok(new TagRenamePreviewView(
            [.. preview.Notes.Select(n => new TagRenameNoteView(n.Path, n.Version, [.. n.Lines.Select(l => new TagRenameLineView(l.Line, l.Before, l.After))]))],
            preview.Total, [.. preview.LeftOut.Select(l => new TagLeftOutView(l.Path, l.Reason))], preview.Plan));
    }

    private static async Task<Results<Ok<TagRenamedView>, JsonHttpResult<TagRenameConflictView>>> RenameAsync(
        TagRenameApplyRequest body, TagRenamer renamer, HeavyCallGate gate, RequestCaller caller, CancellationToken ct)
    {
        using var place = await gate.StartAsync(caller.User?.Id ?? "", ct);
        var (result, error, changed) = await renamer.ApplyAsync(body.Path, body.From, body.To, body.Plan, ct);
        if (changed.Count > 0)
        {
            KumbuMetrics.WriteConflict(KumbuMetrics.WriteVia.Api);
            return TypedResults.Json(new TagRenameConflictView(Sentence(error!), changed), statusCode: StatusCodes.Status409Conflict);
        }

        if (result is null) throw Refusal(error!);
        return TypedResults.Ok(new TagRenamedView(result.Renamed, [.. result.Versions.Select(v => new TagRenamedNoteView(v.Path, v.Token))]));
    }

    /// <summary>The engine's refusal as its status: a refused right 403 with its code, a path that isn't there 404, the rest 400.</summary>
    private static ApiException Refusal(ShellResult error) =>
        error.Code is not null ? NoteApi.Refused(error)
        : error.Output.EndsWith("No such file or directory", StringComparison.Ordinal) ? ApiErrors.NotFound(Sentence(error))
        : ApiErrors.BadRequest(Sentence(error));

    private const string Prefix = "tags rename: ";

    private static string Sentence(ShellResult error) => error.Output.StartsWith(Prefix, StringComparison.Ordinal) ? error.Output[Prefix.Length..] : error.Output;

    /// <summary>The tags of the notes below <c>path</c> (a vault, folder or note; default every vault the caller
    /// reads), most notes first.</summary>
    private static async Task<Ok<TagCountView[]>> ListAsync(string? path, INoteStore store, CancellationToken ct)
    {
        var (_, notes) = await NoteApi.ReadScopeAsync(path, store, ct);
        return TypedResults.Ok(TagFilter.Count(notes).Select(t => new TagCountView(t.Tag, t.Count)).ToArray());
    }

    /// <summary>The lines below <c>path</c> where <c>tag</c> (with or without '#') or a tag nested below it stands, by
    /// path. 404 when no note there carries it.</summary>
    private static async Task<Ok<TagLineView[]>> NotesAsync(string? tag, string? path, INoteStore store, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(tag)) throw ApiErrors.BadRequest("Give a tag (tag).");
        var (scope, notes) = await NoteApi.ReadScopeAsync(path, store, ct);
        var carrying = Narrow(notes, [tag], scope);
        var asked = TagFilter.Parse(tag)!;
        var lines = new List<TagLineView>();
        foreach (var note in carrying.OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            var text = Lines.Split(note.Content);
            lines.AddRange(TagFilter.Uses(note, asked).DistinctBy(u => u.Line).Select(u => new TagLineView(note.Path.Value, u.Line + 1, text[u.Line], u.Tag)));
        }

        return TypedResults.Ok(lines.ToArray());
    }

    /// <summary>The notes that carry every tag asked for; 400 for one that can't be a tag, 404 for one no note carries.</summary>
    internal static IReadOnlyList<Note> Narrow(IReadOnlyList<Note> notes, IReadOnlyList<string> tags, VaultPath scope)
    {
        IReadOnlyList<Note> result = notes;
        foreach (var text in tags)
        {
            if (TagFilter.Parse(text) is not { } tag)
            {
                throw ApiErrors.BadRequest($"'{text}' can't be a tag: a tag is letters, digits, _, - and / without spaces, and not only digits.");
            }

            if (!notes.Any(n => TagFilter.Carries(n, tag)))
            {
                throw ApiErrors.NotFound(scope.IsRoot ? $"No note carries #{tag}." : $"No note below {scope.Value} carries #{tag}.");
            }

            result = [.. result.Where(n => TagFilter.Carries(n, tag))];
        }

        return result;
    }
}
