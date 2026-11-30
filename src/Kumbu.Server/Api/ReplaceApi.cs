// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.Metrics;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A find, or a find and replace, below <c>path</c> (a vault, a folder or a note); without <c>replace</c> it is a
/// find only, which needs read access alone.</summary>
public sealed record ReplaceRequest(string Path, string Find, string? Replace, bool Regex, bool IgnoreCase, bool Word);

/// <summary>The apply of a preview's <c>plan</c> to the <c>notes</c> ticked of it, with the call the preview was made for.</summary>
public sealed record ReplaceApplyRequest(string Path, string Find, string Replace, bool Regex, bool IgnoreCase, bool Word, string Plan, IReadOnlyList<string> Notes);

/// <summary>One match, its <c>line</c> 1-based and <c>start</c> and <c>end</c> the columns in <c>lineText</c>. Of a long line
/// <c>lineText</c> is a window around the match, and a long match or <c>replacement</c> shows only its ends; "…" marks a cut.</summary>
public sealed record ReplaceMatchView(int Line, string LineText, int Start, int End, string Replacement);

public sealed record ReplaceNoteView(string Path, string Version, IReadOnlyList<ReplaceMatchView> Matches);

/// <summary>The matches by note; <c>plan</c> only for a call with a replacement.</summary>
public sealed record ReplacePreviewView(IReadOnlyList<ReplaceNoteView> Notes, int Total, IReadOnlyList<string> LinkWarnings, IReadOnlyList<string> NamedAfter, string? Plan);

public sealed record ReplacedNoteView(string Path, string Version);

public sealed record ReplaceAppliedView(int Replaced, int Notes, IReadOnlyList<ReplacedNoteView> Versions);

/// <summary>The 409 of an apply: <c>changed</c> names the notes that changed since the preview.</summary>
public sealed record ReplaceConflictView(string Error, IReadOnlyList<string> Changed);

/// <summary>Find and replace across notes for the web app (find and replace design, REST), thin over <see cref="Replacer"/>,
/// which also serves the <c>replace</c> tool. Sessions only, as the web app's own feature. A preview and an apply take one of
/// the places of the calls that cost seconds of CPU (<see cref="HeavyCallGate"/>): each reads every note below the path.</summary>
public static class ReplaceApi
{
    /// <summary>The longest find or replacement: far more than anyone types, and a bound on what a preview repeats per match.</summary>
    private const int MaxText = 1000;

    /// <summary>How much of a long match, and of a long replacement, a preview shows at each end.</summary>
    private const int Shown = 100;

    public static void MapReplaceApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter);
        api.MapPost("/replace/preview", PreviewAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 503);
        api.MapPost("/replace", ApplyAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 503)
            .Produces<ReplaceConflictView>(StatusCodes.Status409Conflict);
    }

    private static async Task<Ok<ReplacePreviewView>> PreviewAsync(ReplaceRequest body, Replacer replacer, HeavyCallGate gate, RequestCaller caller, CancellationToken ct)
    {
        Check(body.Find, body.Replace);
        using var place = await gate.StartAsync(caller.User?.Id ?? "", ct);
        var (preview, error) = await replacer.PreviewAsync(body.Path, body.Find, body.Replace, new ReplaceOptions(body.Word, body.Regex, body.IgnoreCase), ct);
        if (preview is null) throw Refusal(error!);
        return TypedResults.Ok(new ReplacePreviewView(
            [.. preview.Notes.Select(n => new ReplaceNoteView(n.Path, n.Version, [.. n.Matches.Select(View)]))],
            preview.Total, preview.LinkWarnings, preview.NamedAfter, preview.Plan));
    }

    private static async Task<Results<Ok<ReplaceAppliedView>, JsonHttpResult<ReplaceConflictView>>> ApplyAsync(
        ReplaceApplyRequest body, Replacer replacer, HeavyCallGate gate, RequestCaller caller, CancellationToken ct)
    {
        Check(body.Find, body.Replace);
        if (body.Notes.Count == 0) throw ApiErrors.BadRequest("notes is empty; tick at least one note.");
        if (body.Notes.Distinct(StringComparer.Ordinal).Count() != body.Notes.Count) throw ApiErrors.BadRequest("notes names a note twice.");
        using var place = await gate.StartAsync(caller.User?.Id ?? "", ct);
        var (result, error, changed) = await replacer.ApplyAsync(
            body.Path, body.Find, body.Replace, new ReplaceOptions(body.Word, body.Regex, body.IgnoreCase), body.Plan, body.Notes, null, ct);
        if (changed.Count > 0)
        {
            KumbuMetrics.WriteConflict(KumbuMetrics.WriteVia.Api);
            return TypedResults.Json(new ReplaceConflictView(Sentence(error!), changed), statusCode: StatusCodes.Status409Conflict);
        }

        if (result is null) throw Refusal(error!);
        return TypedResults.Ok(new ReplaceAppliedView(result.Replaced, result.Notes, [.. result.Versions.Select(v => new ReplacedNoteView(v.Path, v.Token))]));
    }

    private static void Check(string find, string? replace)
    {
        if (find.Length == 0) throw ApiErrors.BadRequest("find is empty.");
        if (find.Length > MaxText) throw ApiErrors.BadRequest("find is longer than 1,000 characters.");
        if (replace?.Length > MaxText) throw ApiErrors.BadRequest("replace is longer than 1,000 characters.");
    }

    private static ReplaceMatchView View(ReplaceMatch m)
    {
        var match = Clip(m.LineText[m.Start..m.End]);
        return new ReplaceMatchView(m.Line, m.LineText[..m.Start] + match + m.LineText[m.End..], m.Start, m.Start + match.Length, Clip(m.Replacement));
    }

    /// <summary>A long text as its two ends and "…" between them, cut between characters, never inside a surrogate pair.</summary>
    private static string Clip(string text)
    {
        if (text.Length <= 2 * Shown) return text;
        var head = char.IsHighSurrogate(text[Shown - 1]) ? Shown - 1 : Shown;
        var tail = char.IsLowSurrogate(text[^Shown]) ? text.Length - Shown + 1 : text.Length - Shown;
        return text[..head] + "…" + text[tail..];
    }

    /// <summary>The engine's refusal as its status: a refused right 403 with its code, a path that isn't there 404, the rest 400.</summary>
    private static ApiException Refusal(ShellResult error) =>
        error.Code is not null ? NoteApi.Refused(error)
        : error.Output.EndsWith("No such file or directory", StringComparison.Ordinal) ? ApiErrors.NotFound(Sentence(error))
        : ApiErrors.BadRequest(Sentence(error));

    private const string Prefix = "replace: ";

    private static string Sentence(ShellResult error) => error.Output.StartsWith(Prefix, StringComparison.Ordinal) ? error.Output[Prefix.Length..] : error.Output;
}
