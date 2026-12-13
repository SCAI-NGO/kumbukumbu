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

/// <summary>Settings › External › Zotero. <c>offered</c>: whether the server offers Zotero (<c>KUMBU_ZOTERO</c>); then
/// <c>connected</c>, and for a connection the account's name, the libraries its key reaches, whether it reads notes and
/// annotations, and whether it could write (Kumbu² never does). The key itself is never shown again.</summary>
public sealed record ZoteroAccountView(
    bool Offered, bool Connected, string? Username = null, IReadOnlyList<ZoteroLibraryView>? Libraries = null, bool? Notes = null, bool? Write = null);

public sealed record SetZoteroKeyRequest(string? Key);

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
    }

    internal static bool Offered(IOptions<KumbuOptions> options) => options.Value.Zotero.Enabled;

    private static async Task<Ok<ZoteroAccountView>> GetAsync(RequestCaller caller, ZoteroKeys keys, IOptions<KumbuOptions> options, CancellationToken ct) =>
        TypedResults.Ok(Offered(options) ? View(await keys.ConnectionAsync(caller.User!.Id, caller.UserKey!, ct)) : new ZoteroAccountView(false, false));

    private static async Task<Ok<ZoteroAccountView>> SetAsync(
        SetZoteroKeyRequest body, RequestCaller caller, ZoteroKeys keys, IZotero zotero, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!Offered(options)) throw new ApiException(StatusCodes.Status403Forbidden, OffSentence, code: OffCode);
        // Checked before it goes anywhere: it travels in a header to Zotero.
        if (body.Key?.Trim() is not { } key || !KeyShape().IsMatch(key)) throw NotAKey();
        ZoteroKey info;
        try
        {
            info = await zotero.KeyAsync(key, ct);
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

    /// <summary>Zotero's keys are 24 letters and digits; a little room either way, and nothing a header could carry beyond it.</summary>
    [GeneratedRegex(@"\A[A-Za-z0-9]{16,64}\z")]
    private static partial Regex KeyShape();
}
