// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>The caller's own marks on <c>path</c>, each left as it is when not given: <c>readOnly</c> on a vault
/// (<c>/Work</c>) or a note or attachment (<c>/Work/plan.md</c>), ADR 0147; <c>notForAi</c> on a note or attachment,
/// ADR 0148 (a vault's Not for AI is ADR 0144's, set on the vault's page).</summary>
public sealed record SetProtectionRequest(string Path, bool? ReadOnly = null, bool? NotForAi = null);

/// <summary>The marks of <c>path</c> as the caller sees them after the change: <c>readOnlyMine</c> and
/// <c>notForAiMine</c> her own, the owner's for the owner; <c>readOnlyOwner</c> and <c>notForAiOwner</c>, for a member,
/// its owner's.</summary>
public sealed record ProtectionView(string Path, bool ReadOnlyMine, bool ReadOnlyOwner, bool NotForAiMine = false, bool NotForAiOwner = false);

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
        if (body.ReadOnly is null && body.NotForAi is null) throw ApiErrors.BadRequest("Say which mark: readOnly or notForAi.");
        if (body.NotForAi is not null && path.Segments.Count == 1) throw ApiErrors.BadRequest("Not for AI is set here on a note or attachment; a vault's is on its page.");
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == path.Segments[0])
            ?? throw ApiErrors.NotFound($"There is no vault '{path.Segments[0]}'.");
        if (access.Vault.Pending) throw VaultBusyException.Being();
        var membership = EncryptedNoteStore.MarkedAs(access);
        if (path.Segments.Count == 1)
        {
            await catalog.SetReadOnlyAsync(access.Vault, membership, body.ReadOnly!.Value, ct);
            var vault = (access.Vault.Protection ?? Protection.None).SeenBy(membership);
            return TypedResults.Ok(new ProtectionView(path.Value, vault.Mine, vault.Owner));
        }

        if (body.ReadOnly is { } readOnly) Check(path, await store.SetReadOnlyAsync(path, readOnly, ct));
        if (body.NotForAi is { } notForAi) Check(path, await store.SetNotForAiAsync(path, notForAi, ct));

        var (seen, hidden) = await store.GetAsync(path, ct) is { } note ? (note.ReadOnly, note.NotForAi)
            : await StoreAttachments.GetAsync(store, path, ct) is { } file ? (file.ReadOnly, file.NotForAi)
            : throw ApiErrors.NotFound($"There is no file {path.Value}.");
        return TypedResults.Ok(new ProtectionView(path.Value, seen.Mine, seen.Owner, hidden.Mine, hidden.Owner));
    }

    private static void Check(VaultPath path, bool? changed)
    {
        switch (changed)
        {
            case null:
                throw ApiErrors.NotFound($"There is no file {path.Value}.");
            case false:
                throw new ApiException(StatusCodes.Status409Conflict, $"{path.Value} changed meanwhile; try again.");
        }
    }
}
