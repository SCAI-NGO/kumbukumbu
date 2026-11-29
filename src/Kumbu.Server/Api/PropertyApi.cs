// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Sh.Commands;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>How far a semantic property's values are embedded: <c>embedded</c> of the <c>total</c> notes with a text for it.</summary>
public sealed record SemanticProgressView(int Embedded, int Total);

/// <summary>A note whose value a type would leave as it is, as written.</summary>
public sealed record MisfitView(string Path, string Value);

/// <summary>The values of a property that don't fit a type: how many notes, and the first 20 in path order.</summary>
public sealed record MisfitsView(int Count, IReadOnlyList<MisfitView> Notes);

/// <summary>
/// A property of a vault's notes (queries UI spec 5.8). <c>declared</c>: its type in the vault's
/// <c>.obsidian/types.json</c>, as Obsidian names it, or null. <c>semantic</c>: for a property embedded for meaning,
/// how far it is; null for any other. <c>notes</c>: how many notes have it. <c>kinds</c>: how its values are written
/// (text, number, checkbox, date, list, object), empty ones not counted. <c>misfits</c>: by every type Obsidian has,
/// the values a query would leave as they are if the property were declared it (the engine's own conversion).
/// <c>guess</c>: for an undeclared property, the narrowest type all its values fit, else null.
/// </summary>
public sealed record PropertyView(
    string Name, string? Declared, SemanticProgressView? Semantic, int Notes, IReadOnlyDictionary<string, int> Kinds,
    IReadOnlyDictionary<string, MisfitsView> Misfits, string? Guess);

/// <summary>The properties of a vault's notes and their types, for the web app's type menu and its overview.</summary>
public static class PropertyApi
{
    public static void MapPropertyApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/vaults/{vault}/properties").AddEndpointFilter(ApiErrors.Filter);
        api.MapGet("", ListAsync).Errors(400, 401, 404, 503);
    }

    /// <summary>Every property of the vault's notes, read as <c>query properties</c> reads them: the archive and dot
    /// folders left out, as a query leaves them out; most notes first, then by name.</summary>
    private static async Task<Ok<PropertyView[]>> ListAsync(string vault, INoteStore store, EncryptedNoteStore sealedStore, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        var (_, notes) = await NoteApi.ReadScopeAsync(root.Value, store, ct);
        var declared = await QueryCommand.DeclaredTypesAsync(store, root.Segments[0], ct);
        var progress = await sealedStore.SemanticProgressAsync(root, ct) ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        var inVault = notes
            .Where(n => !ArchiveFolder.Contains(n.Path) && !n.Path.Segments.Skip(1).Any(s => s.StartsWith('.')))
            .Select(n => (string.Join('/', n.Path.Segments.Skip(1)), n.Content));

        return TypedResults.Ok(PropertyOverview.Of(inVault, declared)
            .Select(p => new PropertyView(
                p.Name,
                p.Declared is { } type ? Query.Name(type) : null,
                progress.TryGetValue(p.Name, out var semantic) ? new SemanticProgressView(semantic.Embedded, semantic.Total) : null,
                p.Notes,
                p.Kinds,
                p.Misfits.ToDictionary(m => Query.Name(m.Key), m => new MisfitsView(m.Value.Count, [.. m.Value.Notes.Select(n => new MisfitView(n.Path, n.Value))])),
                p.Guess is { } guess ? Query.Name(guess) : null))
            .ToArray());
    }
}
