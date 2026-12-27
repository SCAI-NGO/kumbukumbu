// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Board;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace Kumbu.Server.Api;

/// <summary>
/// The settings to change: a field left out stays as it is, null clears it. <c>treeOrders</c>: an object of vault names, each
/// with its order or null to remove it; <c>discoveriesSeen</c>: the hashes of discoveries to add; <c>providersTold</c>: the
/// outside providers she was told of, to add. Raw, so that a field left out and one set to null differ.
/// </summary>
public sealed record AccountSettingsRequest
{
    public JsonElement Language { get; init; }

    public JsonElement Voice { get; init; }

    public JsonElement SkinTone { get; init; }

    public JsonElement CsvDelimiter { get; init; }

    public JsonElement AutoRefresh { get; init; }

    public JsonElement TreeOrders { get; init; }

    public JsonElement DiscoveriesSeen { get; init; }

    public JsonElement ProvidersTold { get; init; }
}

/// <summary>Her settings, a value never chosen null; <c>treeOrders</c> by vault name, of the vaults the session lists;
/// <c>discoveriesSeen</c> the newest last; <c>providersTold</c> the outside providers her text may go to on the server's key.</summary>
public sealed record AccountSettingsView(
    string? Language, string? Voice, string? SkinTone, string? CsvDelimiter, bool? AutoRefresh,
    IReadOnlyDictionary<string, string> TreeOrders, IReadOnlyList<string> DiscoveriesSeen, IReadOnlyList<string> ProvidersTold);

/// <summary>A person's settings that follow her from device to device (account settings design §4), for the web app: as
/// the vault icons, only the vaults the session lists are answered or changed.</summary>
public static class AccountSettingsApi
{
    // 500 discoveries of 7 characters and their JSON are under 6 KiB; the rest is far smaller.
    private const long MaxBody = 32 * 1024;

    public static void MapAccountSettingsApi(this IEndpointRouteBuilder app)
    {
        // As the vault icons: a person's setting, for her session only.
        var account = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        account.MapGet("/account/settings", ReadAsync).Errors(401, 403);
        account.MapPatch("/account/settings", UpdateAsync).WithMetadata(new RequestSizeLimitAttribute(MaxBody)).Errors(400, 401, 403, 409, 413);
    }

    private static async Task<Ok<AccountSettingsView>> ReadAsync(RequestCaller caller, AccountSettings settings, CancellationToken ct)
    {
        var names = await ListedAsync(caller, ct);
        return TypedResults.Ok(View(await settings.ReadAsync(caller.User!.Id, caller.UserKey!, ct), names));
    }

    private static async Task<Ok<AccountSettingsView>> UpdateAsync(
        AccountSettingsRequest body, RequestCaller caller, AccountSettings settings, CancellationToken ct)
    {
        // Every field read before anything is written: a field that doesn't read refuses the whole request.
        var language = Text(body.Language, AccountSettings.IsLanguage, "'language' is system or one of the interface's languages, or null.");
        var voice = Text(body.Voice, AccountSettings.IsVoice, "'voice' is a voice id, 1 to 64 letters and digits, or null.");
        var skinTone = Text(body.SkinTone, AccountSettings.IsSkinTone, "'skinTone' is none, light, medium-light, medium, medium-dark or dark, or null.");
        var csvDelimiter = Text(body.CsvDelimiter, AccountSettings.IsCsvDelimiter, "'csvDelimiter' is a semicolon, a comma or a tab, or null.");
        Optional<bool?> autoRefresh = body.AutoRefresh.ValueKind switch
        {
            JsonValueKind.Undefined => default,
            JsonValueKind.Null => new Optional<bool?>(null),
            JsonValueKind.True or JsonValueKind.False => body.AutoRefresh.GetBoolean(),
            _ => throw ApiErrors.BadRequest("'autoRefresh' is true, false or null."),
        };
        var orders = Orders(body.TreeOrders);
        const string DiscoveriesError = "'discoveriesSeen' is a list of at most 500 discoveries, each 1 to 7 lower-case letters and digits.";
        var seen = List(body.DiscoveriesSeen, AccountSettings.MaxDiscoveries, AccountSettings.IsDiscovery, DiscoveriesError);
        const string ProvidersError = "'providersTold' is a list of providers outside this server, such as mistral.";
        var told = List(body.ProvidersTold, Providers.ProviderTypes.All.Count, AccountSettings.IsOutsideProvider, ProvidersError);

        var names = await ListedAsync(caller, ct);
        Dictionary<string, string?>? byId = null;
        if (orders is not null)
        {
            byId = new Dictionary<string, string?>(StringComparer.Ordinal);
            foreach (var (vault, order) in orders)
            {
                // NFC-normalised, as every vault name in a URL is: a phone may send it decomposed. A vault the session hides
                // is the same "no vault" as one she doesn't have.
                var name = ApiPaths.Parse(vault, null, note: false).Segments[0];
                byId[names.FirstOrDefault(n => n.Value == name).Key ?? throw ApiErrors.BadRequest($"There is no vault '{name}'.")] = order;
            }
        }

        // Her other vaults keep their orders: those listed, and those opened and left out. Any other is gone, or no longer hers.
        var kept = names.Keys.Concat((await caller.HiddenVaultsAsync(ct)).Select(v => v.Id)).ToHashSet(StringComparer.Ordinal);
        var change = new AccountSettingsChange(language, voice, skinTone, csvDelimiter, autoRefresh, byId, seen, told);
        try
        {
            return TypedResults.Ok(View(await settings.UpdateAsync(caller.User!.Id, caller.UserKey!, change, kept, ct), names));
        }
        catch (AccountSettingsConflictException e)
        {
            throw new ApiException(StatusCodes.Status409Conflict, e.Message);
        }
    }

    /// <summary>A text setting: left out, null, or a string <paramref name="valid"/> takes; anything else is refused with
    /// <paramref name="error"/>.</summary>
    private static Optional<string?> Text(JsonElement field, Func<string, bool> valid, string error) => field.ValueKind switch
    {
        JsonValueKind.Undefined => default,
        JsonValueKind.Null => new Optional<string?>(null),
        JsonValueKind.String when valid(field.GetString()!) => field.GetString(),
        _ => throw ApiErrors.BadRequest(error),
    };

    /// <summary>The tree orders by vault name as sent, or null when left out.</summary>
    private static List<(string Vault, string? Order)>? Orders(JsonElement field)
    {
        const string Error = "'treeOrders' is an object of vault names, each with name, name-desc, changed, changed-asc, created, created-asc or null.";
        if (field.ValueKind == JsonValueKind.Undefined) return null;
        if (field.ValueKind != JsonValueKind.Object) throw ApiErrors.BadRequest(Error);
        return
        [
            .. field.EnumerateObject().Select(p => p.Value.ValueKind switch
            {
                JsonValueKind.Null => (p.Name, (string?)null),
                JsonValueKind.String when AccountSettings.IsTreeOrder(p.Value.GetString()!) => (p.Name, p.Value.GetString()),
                _ => throw ApiErrors.BadRequest(Error),
            }),
        ];
    }

    /// <summary>What to add to a list, or null when left out: at most <paramref name="max"/> strings <paramref name="valid"/>
    /// takes; anything else is refused with <paramref name="error"/>.</summary>
    private static string[]? List(JsonElement field, int max, Func<string, bool> valid, string error)
    {
        if (field.ValueKind == JsonValueKind.Undefined) return null;
        if (field.ValueKind != JsonValueKind.Array || field.GetArrayLength() > max) throw ApiErrors.BadRequest(error);
        return [.. field.EnumerateArray().Select(d => d.ValueKind == JsonValueKind.String && valid(d.GetString()!) ? d.GetString()! : throw ApiErrors.BadRequest(error))];
    }

    /// <summary>The vaults the session lists, by id, with the names it sees them under: a hidden discreet vault isn't among them.</summary>
    private static async Task<Dictionary<string, string>> ListedAsync(RequestCaller caller, CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).ToDictionary(v => v.Id, v => v.Name, StringComparer.Ordinal);

    private static AccountSettingsView View(AccountSettingsState state, Dictionary<string, string> names) =>
        new(state.Language, state.Voice, state.SkinTone, state.CsvDelimiter, state.AutoRefresh,
            state.TreeOrders.Where(o => names.ContainsKey(o.Key)).ToDictionary(o => names[o.Key], o => o.Value, StringComparer.Ordinal),
            state.DiscoveriesSeen, state.ProvidersTold);
}
