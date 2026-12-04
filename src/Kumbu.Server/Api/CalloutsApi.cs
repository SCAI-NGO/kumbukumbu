// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Callouts;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A callout, its <c>line</c> 1-based as <c>sh callouts</c> prints it; <c>writer</c> the name of the user who last
/// wrote its note in a shared vault when that isn't the caller, else null; <c>heading</c> the heading it stands under, if
/// any: a discovery's hypothesis (UX package spec §11.12).</summary>
public sealed record CalloutView(string Path, int Line, string Type, string Fold, string Title, string? Writer, string? Heading);

/// <summary>The callouts asked for, by note (most recently written first) and line; <c>near</c> the lines that lack their
/// '>'; <c>types</c> how many callouts of each type there are, whatever was asked; <c>more</c> how many were left out.</summary>
public sealed record CalloutsView(IReadOnlyList<CalloutView> Callouts, IReadOnlyList<CalloutView> Near, IReadOnlyDictionary<string, int> Types, int More);

/// <summary>The Callouts window (callouts and tour design §2a), on the engine of <c>sh callouts</c>: one scan of every vault
/// the session shows answers both the pills and the list.</summary>
public static class CalloutsApi
{
    public const int MaxRows = 500;

    public static void MapCalloutsApi(this IEndpointRouteBuilder app) =>
        // Sessions only: it names the writers, as Recent does.
        app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter)
            .MapGet("/callouts", CalloutsAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 503);

    /// <summary>
    /// <c>type</c>: the types to list, repeated, in any case (none: every type). <c>state</c>: <c>open</c> (the default),
    /// <c>answered</c> or <c>all</c>, for questions only; a fold is just a fold for the other types. The archive is left out.
    /// </summary>
    private static async Task<Ok<CalloutsView>> CalloutsAsync(string[]? type, string? state, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        if (state is not (null or "open" or "answered" or "all")) throw ApiErrors.BadRequest("state is open, answered or all.");
        var types = new HashSet<string>((type ?? []).Select(t => t.ToLowerInvariant()), StringComparer.Ordinal);

        var counts = new SortedDictionary<string, int>(StringComparer.Ordinal);
        var found = new List<(StoredNote Note, Callout Callout, string? Heading)>();
        var near = new List<(StoredNote Note, Callout Callout, string? Heading)>();
        foreach (var vault in await store.ListVaultsAsync(ct))
        {
            foreach (var path in await store.ListNotesUnderAsync(VaultPath.Root.Child(vault), ct))
            {
                if (ArchiveFolder.Contains(path)) continue;
                // One gone in between is left out.
                if (await store.GetAsync(path, ct) is not { } note) continue;
                var lines = Lines.Split(note.Content);
                var (callouts, nearly) = CalloutReader.Read(lines);
                var headings = callouts.Count > 0 ? Outline.Parse(lines) : [];
                string? Under(Callout c) => headings.LastOrDefault(h => h.Line < c.Line)?.Text;
                foreach (var c in callouts)
                {
                    counts[c.Type] = counts.GetValueOrDefault(c.Type) + 1;
                    if (Keeps(c, types, state)) found.Add((note, c, Under(c)));
                }

                near.AddRange(nearly.Where(c => types.Count == 0 || types.Contains(c.Type)).Select(c => (note, c, (string?)null)));
            }
        }

        var shared = new Dictionary<string, bool>(StringComparer.Ordinal);
        async Task<CalloutView> ViewAsync((StoredNote Note, Callout Callout, string? Heading) row)
        {
            var (note, c, heading) = row;
            var vault = note.Path.Segments[0];
            if (!shared.TryGetValue(vault, out var isShared)) shared[vault] = isShared = (await store.VaultInfoAsync(vault, ct))?.Shared == true;
            var writer = isShared && !await labels.IsOwnAsync(vault, note.Ref, ct)
                ? (await labels.RenderAsync(vault, Writers.Identity(note.LastWriter), note.Ref, ct)).Display
                : null;
            return new CalloutView(note.Path.Value, c.Line + 1, c.Type, c.Fold, c.Title, writer, heading);
        }

        var ordered = found.OrderByDescending(r => r.Note.LastWriteAt).ThenBy(r => r.Note.Path.Value, TextOrder.Default).ThenBy(r => r.Callout.Line).ToList();
        var views = new List<CalloutView>();
        foreach (var row in ordered.Take(MaxRows)) views.Add(await ViewAsync(row));
        var nearViews = new List<CalloutView>();
        foreach (var row in near.OrderBy(r => r.Note.Path.Value, TextOrder.Default).ThenBy(r => r.Callout.Line).Take(MaxRows)) nearViews.Add(await ViewAsync(row));
        return TypedResults.Ok(new CalloutsView(views, nearViews, counts, Math.Max(0, ordered.Count - MaxRows)));
    }

    private static bool Keeps(Callout c, HashSet<string> types, string? state) =>
        (types.Count == 0 || types.Contains(c.Type)) && (c.Type != "question" || state switch
        {
            "all" => true,
            "answered" => c.Answered,
            _ => !c.Answered,
        });
}
