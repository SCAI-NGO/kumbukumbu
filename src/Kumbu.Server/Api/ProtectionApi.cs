// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>The caller's own read-only mark on <c>path</c>: a vault (<c>/Work</c>) or a note or attachment
/// (<c>/Work/plan.md</c>).</summary>
public sealed record SetProtectionRequest(string Path, bool ReadOnly);

/// <summary>The marks of <c>path</c> as the caller sees them after the change (ADR 0147): <c>readOnlyMine</c> her own,
/// the owner's mark for the owner; <c>readOnlyOwner</c>, for a member, its owner's.</summary>
public sealed record ProtectionView(string Path, bool ReadOnlyMine, bool ReadOnlyOwner);

/// <summary>
/// Read-only marks (ADR 0147), set and cleared by a person in the web app alone: the route takes sessions only, so no key,
/// connection or share, and so no agent, ever reaches a mark. The owner sets the mark that holds for everyone, a member
/// her own.
/// </summary>
public static class ProtectionApi
{
    public static void MapProtectionApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter);
        api.MapPut("/protection", SetAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 409, 503);
    }

    private static async Task<Ok<ProtectionView>> SetAsync(SetProtectionRequest body, EncryptedNoteStore store, VaultCatalog catalog, CancellationToken ct)
    {
        if (!VaultPath.TryParse(body.Path ?? "", out var path) || path.IsRoot) throw ApiErrors.BadRequest("A mark is set on a vault (/Work) or a file (/Work/plan.md).");
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == path.Segments[0])
            ?? throw ApiErrors.NotFound($"There is no vault '{path.Segments[0]}'.");
        if (access.Vault.Pending) throw VaultBusyException.Being();
        var membership = EncryptedNoteStore.MarkedAs(access);
        if (path.Segments.Count == 1)
        {
            await catalog.SetReadOnlyAsync(access.Vault, membership, body.ReadOnly, ct);
            var vault = (access.Vault.Protection ?? Protection.None).SeenBy(membership);
            return TypedResults.Ok(new ProtectionView(path.Value, vault.Mine, vault.Owner));
        }

        switch (await store.SetReadOnlyAsync(path, body.ReadOnly, ct))
        {
            case null:
                throw ApiErrors.NotFound($"There is no file {path.Value}.");
            case false:
                throw new ApiException(StatusCodes.Status409Conflict, $"{path.Value} changed meanwhile; try again.");
        }

        var seen = await store.GetAsync(path, ct) is { } note ? note.ReadOnly
            : await StoreAttachments.GetAsync(store, path, ct) is { } file ? file.ReadOnly
            : throw ApiErrors.NotFound($"There is no file {path.Value}.");
        return TypedResults.Ok(new ProtectionView(path.Value, seen.Mine, seen.Owner));
    }
}
