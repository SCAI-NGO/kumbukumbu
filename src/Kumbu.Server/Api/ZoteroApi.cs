// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Zotero;
using Kumbu.Server.Auth;
using Kumbu.Server.Zotero;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Api;

/// <summary>A library her Zotero key reaches: <c>ref</c> is <c>users/{id}</c> or <c>groups/{id}</c>.</summary>
public sealed record ZoteroLibraryView(string Ref, string Name);

/// <summary>Settings › Data sources › Zotero. <c>offered</c>: whether the server offers Zotero (<c>KUMBU_ZOTERO</c>);
/// <c>connected</c>, whether she has a key stored (also while it is off, so that she can forget it); and, while offered,
/// for a connection the account's name, the libraries its key reaches, whether it reads notes and
/// annotations, and whether it could write (Kumbu² never does). The key itself is never shown again.</summary>
public sealed record ZoteroAccountView(
    bool Offered, bool Connected, string? Username = null, IReadOnlyList<ZoteroLibraryView>? Libraries = null, bool? Notes = null, bool? Write = null);

public sealed record SetZoteroKeyRequest(string? Key);

/// <summary><c>inputs</c>: 1 to <see cref="WikipediaApi.MaxInputs"/> DOIs, zotero.org or <c>zotero://select/</c> links,
/// <c>library/key</c>s or keys of her own library; <c>folder</c>: the folder, or the top of a vault, they are filed in.</summary>
public sealed record AddZoteroItemsRequest(IReadOnlyList<string?>? Inputs, string? Folder);

/// <summary>The note to update, or the folder (or vault) whose Zotero items she has a part of are all updated; one of them.</summary>
public sealed record UpdateZoteroItemsRequest(string? Path = null, string? Folder = null);

/// <summary>How many Zotero items of the vault hold annotations or notes tagged private, which sharing it removes (§6).</summary>
public sealed record ZoteroPrivateView(int Count);

/// <summary>
/// Her Zotero connection (Zotero items design §5.1), a setting about the person, so account-wide; sessions only, since
/// it hands her agents a key to her library. The key is checked with Zotero before it is kept, sealed as
/// <see cref="ZoteroKeys"/> describes.
/// </summary>
public static partial class ZoteroApi
{
    /// <summary>The answer wherever the server switches Zotero off (spec §5.2).</summary>
    public const string OffSentence = "Zotero is switched off on this server; its items stay readable but can't be added or updated.";

    public const string OffCode = "switched-off";

    public const string NotAKeySentence = "That isn't a Zotero key, or Zotero refused it.";

    public const string NotAKeyCode = "not-a-key";

    /// <summary>Zotero's own library is named so in Zotero.</summary>
    private const string OwnLibrary = "My Library";

    public static void MapZoteroApi(this IEndpointRouteBuilder app)
    {
        var account = app.MapGroup("/api/account").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        account.MapGet("/zotero", GetAsync).Errors(401, 403);
        // A key decides whose library her agents read: a stolen remembered session must not point it at its own.
        account.MapPut("/zotero", SetAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 429, 502);
        account.MapDelete("/zotero", RemoveAsync).Errors(401, 403);

        // The items (§4, §5, §7): the web app's way; agents have sh external.
        var items = app.MapGroup("/api/zotero").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Refusals).WithMetadata(SessionOnlyMetadata.Instance);
        items.MapGet("/search", SearchAsync).Errors(400, 401, 403, 404, 429, 502);
        items.MapGet("/collections", CollectionsAsync).Errors(400, 401, 403, 404, 429, 502);
        items.MapPost("/items", AddAsync).Errors(400, 401, 403, 429, 502);
        items.MapPost("/update", UpdateAsync).Errors(400, 401, 403, 404, 429, 502);
        items.MapDelete("/items/blocks", RemoveBlockAsync).Errors(400, 401, 403, 404, 409);
        items.MapGet("/state", StateAsync).Errors(400, 401, 404);
        // For the share dialog's line; answered whatever the switch, as the strip happens whatever it.
        items.MapGet("/private", PrivateAsync).Errors(400, 401, 404);
    }

    /// <summary>The items' refusals as statuses: no folder or a bad parameter (400), no such item, block or library (404), a
    /// work already here or changed meanwhile (409), every refused right, the switch and a missing connection (403), each
    /// with its code; her limits reached (429, <c>rate_limited</c>), Zotero asking us to wait (429 with <c>Retry-After</c>)
    /// or not answering (502).</summary>
    private static async ValueTask<object?> Refusals(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (ZoteroRefusedException e)
        {
            var status = e.Code switch
            {
                ZoteroRefusedException.NotFolder or ZoteroRefusedException.Invalid => StatusCodes.Status400BadRequest,
                ZoteroRefusedException.NotItem or ZoteroRefusedException.NotInLibrary => StatusCodes.Status404NotFound,
                ZoteroRefusedException.AlreadyHere or ZoteroRefusedException.Changed => StatusCodes.Status409Conflict,
                ZoteroRefusedException.RateLimited => StatusCodes.Status429TooManyRequests,
                _ => StatusCodes.Status403Forbidden,
            };
            throw new ApiException(status, e.Message, code: e.Code);
        }
        catch (ZoteroUnavailableException e)
        {
            throw e.RetryAfter is { } wait ? new ApiException(StatusCodes.Status429TooManyRequests, e.Message, wait) : new ApiException(StatusCodes.Status502BadGateway, e.Message);
        }
    }

    private static string Required(string? value, string name, int max)
    {
        if (string.IsNullOrEmpty(value)) throw ApiErrors.BadRequest($"Give '{name}'.");
        if (value.Length > max) throw ApiErrors.BadRequest($"'{name}' is at most {max} characters.");
        return value;
    }

    private static string? Optional(string? value, string name, int max) => value is null ? null : Required(value, name, max);

    private static string? Library(string? library) =>
        library is null || LibraryShape().IsMatch(library) ? library : throw ApiErrors.BadRequest("'library' is users/{id} or groups/{id}.");

    private static async Task<Ok<IReadOnlyList<ZoteroHitView>>> SearchAsync(
        string? q, string? library, string? collection, bool? annotated, string? folder, ZoteroItems items, CancellationToken ct)
    {
        var words = Optional(q, "q", WikipediaApi.MaxQuery);
        var at = Optional(folder, "folder", WikipediaApi.MaxPath);
        if (collection is not null && !CollectionShape().IsMatch(collection)) throw ApiErrors.BadRequest("'collection' is the key of a Zotero collection.");
        return TypedResults.Ok(await items.SearchAsync(words, Library(library), collection, annotated == true, at, ct));
    }

    private static async Task<Ok<IReadOnlyList<ZoteroCollection>>> CollectionsAsync(string? library, ZoteroItems items, CancellationToken ct) =>
        TypedResults.Ok(await items.CollectionsAsync(Library(library), ct));

    private static async Task<Ok<IReadOnlyList<ZoteroOutcome>>> AddAsync(AddZoteroItemsRequest body, ZoteroItems items, CancellationToken ct)
    {
        if (body.Inputs is not { Count: > 0 and <= WikipediaApi.MaxInputs } inputs) throw ApiErrors.BadRequest($"Give 1 to {WikipediaApi.MaxInputs} 'inputs'.");
        var typed = inputs.Select(i => Required(i, "inputs", WikipediaApi.MaxInput)).ToList();
        var folder = Required(body.Folder, "folder", WikipediaApi.MaxPath);
        return TypedResults.Ok(await items.AddAsync(typed, folder, ct));
    }

    private static async Task<Ok<IReadOnlyList<ZoteroOutcome>>> UpdateAsync(UpdateZoteroItemsRequest? body, ZoteroItems items, CancellationToken ct)
    {
        var path = Optional(body?.Path, "path", WikipediaApi.MaxPath);
        var folder = Optional(body?.Folder, "folder", WikipediaApi.MaxPath);
        if (path is null && folder is null) throw ApiErrors.BadRequest("Name a note or a folder to update.");
        return TypedResults.Ok(await items.UpdateAsync(path, folder, ct));
    }

    /// <summary>Its note and block by query, as a DELETE carries no body every client sends; the block by its library item,
    /// which stays the same whatever other block goes meanwhile.</summary>
    private static async Task<NoContent> RemoveBlockAsync(string? path, string? library, string? key, ZoteroItems items, CancellationToken ct)
    {
        var note = Required(path, "path", WikipediaApi.MaxPath);
        if (Library(Required(library, "library", 40)) is not { } from) throw ApiErrors.BadRequest("Give 'library'.");
        if (key is null || !CollectionShape().IsMatch(key)) throw ApiErrors.BadRequest("Give 'key', the block's Zotero item key.");
        await items.RemoveBlockAsync(note, from, key, ct);
        return TypedResults.NoContent();
    }

    /// <summary>Reads the stored note; asks Zotero only what her key reaches, for her rights, so it stands while Zotero is switched off or away.</summary>
    private static async Task<Ok<ZoteroState>> StateAsync(string? path, ZoteroItems items, CancellationToken ct) =>
        TypedResults.Ok(await items.StateAsync(Required(path, "path", WikipediaApi.MaxPath), ct));

    private static async Task<Ok<ZoteroPrivateView>> PrivateAsync(string? vault, RequestCaller caller, PrivateStrip strip, CancellationToken ct)
    {
        var name = Required(vault, "vault", WikipediaApi.MaxPath);
        var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(v => v.Name == name) ?? throw ApiErrors.NotFound($"There is no vault {name}.");
        return TypedResults.Ok(new ZoteroPrivateView(await strip.PrivateCountAsync(access, ct)));
    }

    internal static bool Offered(IOptions<KumbuOptions> options) => options.Value.Zotero.Enabled;

    /// <summary>Switched off, only whether a key is stored is said, so that she can still forget it (Disconnect).</summary>
    private static async Task<Ok<ZoteroAccountView>> GetAsync(RequestCaller caller, ZoteroKeys keys, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var connection = await keys.ConnectionAsync(caller.User!.Id, caller.UserKey!, ct);
        return TypedResults.Ok(Offered(options) ? View(connection) : new ZoteroAccountView(false, connection is not null));
    }

    private static async Task<Ok<ZoteroAccountView>> SetAsync(
        SetZoteroKeyRequest body, RequestCaller caller, ZoteroKeys keys, IZotero zotero, IOptions<KumbuOptions> options,
        [FromKeyedServices(Wikipedia.WikipediaArticles.SessionLimits)] Curl.FetchLimits limits, CancellationToken ct)
    {
        if (!Offered(options)) throw new ApiException(StatusCodes.Status403Forbidden, OffSentence, code: OffCode);
        // Checked before it goes anywhere: it travels in a header to Zotero.
        if (body.Key?.Trim() is not { } key || !KeyShape().IsMatch(key)) throw NotAKey();
        ZoteroKey info;
        try
        {
            info = await ZoteroItems.LimitedAsync(limits, caller.User!.Id, () => zotero.KeyAsync(key, ct), 1);
        }
        catch (ZoteroRefusedException e)
        {
            throw new ApiException(StatusCodes.Status429TooManyRequests, e.Message, code: e.Code);
        }
        catch (ZoteroKeyRejectedException)
        {
            throw NotAKey();
        }
        catch (ZoteroUnavailableException e)
        {
            throw e.RetryAfter is { } wait ? new ApiException(StatusCodes.Status429TooManyRequests, e.Message, wait) : new ApiException(StatusCodes.Status502BadGateway, e.Message);
        }

        await keys.SetAsync(caller.User!.Id, caller.UserKey!, key, info, ct);
        return TypedResults.Ok(View(new ZoteroConnection(key, info)));
    }

    /// <summary>Disconnect: forgets the key, even where the server switched Zotero off meanwhile.</summary>
    private static async Task<NoContent> RemoveAsync(RequestCaller caller, ZoteroKeys keys, CancellationToken ct)
    {
        await keys.ClearAsync(caller.User!.Id, ct);
        return TypedResults.NoContent();
    }

    private static ZoteroAccountView View(ZoteroConnection? connection)
    {
        if (connection?.Info is not { } info) return new ZoteroAccountView(true, false);
        List<ZoteroLibraryView> libraries = info.Library ? [new($"users/{info.UserId}", OwnLibrary)] : [];
        libraries.AddRange(info.Groups.Select(g => new ZoteroLibraryView(g.Ref, g.Name)));
        return new ZoteroAccountView(true, true, info.Username, libraries, info.Notes, info.Write);
    }

    private static ApiException NotAKey() => new(StatusCodes.Status400BadRequest, NotAKeySentence, code: NotAKeyCode);

    [GeneratedRegex(@"\A(users|groups)/[1-9][0-9]{0,15}\z")]
    private static partial Regex LibraryShape();

    /// <summary>A Zotero key of a collection or an item: 8 of its characters.</summary>
    [GeneratedRegex(@"\A[A-Z0-9]{8}\z")]
    private static partial Regex CollectionShape();

    /// <summary>Zotero's keys are 24 letters and digits; a little room either way, and nothing a header could carry beyond it.</summary>
    [GeneratedRegex(@"\A[A-Za-z0-9]{16,64}\z")]
    private static partial Regex KeyShape();
}
