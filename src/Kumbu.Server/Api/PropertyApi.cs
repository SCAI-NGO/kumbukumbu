// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Sh.Commands;
using Kumbu.Server.Auth;
using Kumbu.Server.Search;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>How far a semantic property's values are embedded: <c>embedded</c> of the <c>total</c> notes with a text for it.</summary>
public sealed record SemanticProgressView(int Embedded, int Total);

/// <summary>A property the vault searches by meaning (ADR 0054), with how far its values are embedded.</summary>
public sealed record SemanticPropertyView(string Name, int Embedded, int Total);

/// <summary>The owner's list of the properties searched by meaning, in her order.</summary>
public sealed record SetSemanticRequest(IReadOnlyList<string> Properties);

/// <summary>A type as Obsidian names it in <c>.obsidian/types.json</c>.</summary>
public sealed record SetTypeRequest(string Type);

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
        api.MapGet("/semantic", SemanticAsync).Errors(400, 401, 404, 503);
        // Her sessions only, as /embeddings: no key or connection widens what the provider receives.
        api.MapPut("/semantic", SetSemanticAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 409, 503);
        api.MapPut("/{name}/type", SetTypeAsync).Errors(400, 401, 403, 404, 409, 503);
    }

    /// <summary>The most properties a vault searches by meaning: each is embedded for every note that has it.</summary>
    internal const int MaxSemantic = 20;

    /// <summary>The vault's semantic properties in their order, each with how many of its values are embedded.</summary>
    private static async Task<Ok<SemanticPropertyView[]>> SemanticAsync(string vault, EncryptedNoteStore sealedStore, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        return TypedResults.Ok(await SemanticViewsAsync(root, sealedStore, ct));
    }

    private static async Task<SemanticPropertyView[]> SemanticViewsAsync(VaultPath root, EncryptedNoteStore sealedStore, CancellationToken ct)
    {
        var progress = await sealedStore.SemanticProgressAsync(root, ct) ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        var listed = await sealedStore.SemanticPropertiesAsync(root, ct);
        return [.. listed.Select(n => progress.TryGetValue(n, out var p) ? new SemanticPropertyView(n, p.Embedded, p.Total) : new SemanticPropertyView(n, 0, 0))];
    }

    /// <summary>
    /// The owner sets which properties are searched by meaning (ADR 0054), in her order: each a name a text can be
    /// written under (not one of the lists Obsidian keeps), at most <see cref="MaxSemantic"/>, none twice. Her sessions
    /// only, as the vault's provider: a member answers 404. What the list adds is embedded in the background, through
    /// the vault's provider, as the notes' text is; what it drops goes with each note's next embedding.
    /// </summary>
    private static async Task<Ok<SemanticPropertyView[]>> SetSemanticAsync(
        string vault, SetSemanticRequest body, EncryptedNoteStore sealedStore, VaultCatalog catalog, SearchIndex index, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        var listed = body.Properties ?? throw ApiErrors.BadRequest("Name the properties to search by meaning.");
        if (listed.Count > MaxSemantic) throw ApiErrors.BadRequest($"A vault searches at most {MaxSemantic} properties by meaning.");
        foreach (var name in listed)
        {
            if (string.IsNullOrWhiteSpace(name) || name.Length > 256 || name.Any(char.IsControl))
                throw ApiErrors.BadRequest("A property's name is a line of at most 256 characters.");
            if (name is "tags" or "aliases" or "cssclasses") throw ApiErrors.BadRequest($"Obsidian keeps {name} as a list: it has no text to search by meaning.");
        }

        if (listed.Distinct(StringComparer.Ordinal).Count() != listed.Count) throw ApiErrors.BadRequest("Each property is on the list once.");
        var access = (await sealedStore.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == root.Segments[0])
            ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        // Owner-only, as the provider it sends the values to: a member answers 404, as on the other owner-only endpoints.
        if (!access.IsOwner) throw ApiErrors.NotFound($"You have no vault named '{access.Name}'.");
        if (!access.Vault.Semantic.SequenceEqual(listed, StringComparer.Ordinal))
        {
            await catalog.SetSemanticAsync(access.Vault, listed, ct);
            index.CatchUp(access.Vault);
        }

        return TypedResults.Ok(await SemanticViewsAsync(root, sealedStore, ct));
    }

    /// <summary>
    /// Declares a property's type in the vault's <c>.obsidian/types.json</c>, creating the file, as <c>query properties
    /// set</c> does (<see cref="QueryCommand.DeclareTypeAsync"/>): an Obsidian type name only, and only where the caller
    /// may maintain the vault (ADR 0066). No note is written.
    /// </summary>
    private static async Task<NoContent> SetTypeAsync(
        string vault, string name, SetTypeRequest body, INoteStore store, NoteWriter notes, RequestCaller caller, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        await NoteApi.RequireVaultAsync(store, root, ct);
        // A key that may only read writes no file.
        NoteApi.Refuse(caller, "upload", root.Child(".obsidian").Child("types.json"));
        var files = notes.ForAttachments() ?? throw ApiErrors.NotFound("This server keeps no files besides notes.");
        var result = await QueryCommand.DeclareTypeAsync(store, files, root.Segments[0], name, body.Type ?? "", ct);
        if (!result.IsError) return TypedResults.NoContent();
        var message = result.Output.StartsWith("query: ", StringComparison.Ordinal) ? result.Output["query: ".Length..] : result.Output;
        throw result.Kind switch
        {
            Kumbu.Core.Sh.ShellErrorKind.Refused => NoteApi.Refused(result with { Output = message }),
            Kumbu.Core.Sh.ShellErrorKind.NotFound => ApiErrors.NotFound(message),
            Kumbu.Core.Sh.ShellErrorKind.Conflict => new ApiException(StatusCodes.Status409Conflict, message),
            _ => ApiErrors.BadRequest(message),
        };
    }

    /// <summary>How many properties the overview lists: far more than a vault uses, and a bound on the answer when its
    /// notes hold names by the thousand.</summary>
    internal const int MaxListed = 1000;

    /// <summary>The properties of the vault's notes, read as <c>query properties</c> reads them: the archive and dot
    /// folders left out, as a query leaves them out; most notes first, then by name; the first <see cref="MaxListed"/>.
    /// It reads every note of the vault, so it takes one of the places of the calls that cost seconds of CPU
    /// (<see cref="HeavyCallGate"/>).</summary>
    private static async Task<Ok<PropertyView[]>> ListAsync(
        string vault, INoteStore store, EncryptedNoteStore sealedStore, HeavyCallGate gate, RequestCaller caller, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        using var place = await gate.StartAsync(caller.User?.Id ?? "", ct);
        var (_, notes) = await NoteApi.ReadScopeAsync(root.Value, store, ct);
        var declared = await QueryCommand.DeclaredTypesAsync(store, root.Segments[0], ct);
        var progress = await sealedStore.SemanticProgressAsync(root, ct) ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        var inVault = notes
            .Where(n => !ArchiveFolder.Contains(n.Path) && !n.Path.Segments.Skip(1).Any(s => s.StartsWith('.')))
            .Select(n => (string.Join('/', n.Path.Segments.Skip(1)), n.Content));

        return TypedResults.Ok(PropertyOverview.Of(inVault, declared)
            .Take(MaxListed)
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
