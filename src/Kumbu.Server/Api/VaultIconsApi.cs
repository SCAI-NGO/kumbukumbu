// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace Kumbu.Server.Api;

/// <summary>A vault's icon, one emoji, or null for none.</summary>
public sealed record VaultIconRequest(string? Icon);

/// <summary>Her icons by vault name, of the vaults the session lists.</summary>
public sealed record VaultIconsView(IReadOnlyDictionary<string, string> Icons);

/// <summary>A person's icons for her vaults (vault icons design §3), for the web app: only the vaults the session lists are
/// answered or changed, so a hidden discreet vault's icon leaves no trace and comes back once it is shown.</summary>
public static class VaultIconsApi
{
    // One emoji and its JSON: far below a kilobyte.
    private const long MaxBody = 1024;

    public static void MapVaultIconsApi(this IEndpointRouteBuilder app)
    {
        // As the favourites: a person's setting, for her session only.
        var account = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        account.MapGet("/account/vault-icons", ReadAsync).Errors(401, 403);
        account.MapPut("/account/vault-icons/{vault}", SetAsync).WithMetadata(new RequestSizeLimitAttribute(MaxBody)).Errors(400, 401, 403, 409, 413);
    }

    private static async Task<Ok<VaultIconsView>> ReadAsync(RequestCaller caller, VaultIcons icons, CancellationToken ct)
    {
        var names = await ListedAsync(caller, ct);
        return TypedResults.Ok(View(await icons.ReadAsync(caller.User!.Id, caller.UserKey!, ct), names));
    }

    private static async Task<Ok<VaultIconsView>> SetAsync(string vault, VaultIconRequest body, RequestCaller caller, VaultIcons icons, CancellationToken ct)
    {
        if (body.Icon is { } icon && !VaultIcons.IsEmoji(icon)) throw ApiErrors.BadRequest("A vault's icon is one emoji.");
        var names = await ListedAsync(caller, ct);
        // NFC-normalised, as every vault name in a URL is: a phone may send it decomposed. A vault the session hides is
        // the same "no vault" as one she doesn't have.
        var name = ApiPaths.Parse(vault, null, note: false).Segments[0];
        var vaultId = names.FirstOrDefault(n => n.Value == name).Key ?? throw ApiErrors.BadRequest($"There is no vault '{name}'.");
        // Her other vaults keep their icons: those listed, and those opened and left out. Any other is gone, or no longer hers.
        var kept = names.Keys.Concat((await caller.HiddenVaultsAsync(ct)).Select(v => v.Id)).ToHashSet(StringComparer.Ordinal);
        try
        {
            return TypedResults.Ok(View(await icons.SetAsync(caller.User!.Id, caller.UserKey!, vaultId, body.Icon, kept, ct), names));
        }
        catch (VaultIconsConflictException e)
        {
            throw new ApiException(StatusCodes.Status409Conflict, e.Message);
        }
    }

    /// <summary>The vaults the session lists, by id, with the names it sees them under: a hidden discreet vault isn't among them.</summary>
    private static async Task<Dictionary<string, string>> ListedAsync(RequestCaller caller, CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).ToDictionary(v => v.Id, v => v.Name, StringComparer.Ordinal);

    private static VaultIconsView View(IReadOnlyDictionary<string, string> icons, Dictionary<string, string> names) =>
        new(icons.Where(i => names.ContainsKey(i.Key)).ToDictionary(i => names[i.Key], i => i.Value, StringComparer.Ordinal));
}
