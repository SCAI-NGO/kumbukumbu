// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.Mcp;
using Kumbu.Server.Proposals;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>An agent's upload as stored: the file, what to write into a note to show it (an image) or link to it
/// (<c>markdown</c>), and its link into the web app (<c>link</c>; null for the dev token, which has no vault ids).</summary>
public sealed record AgentUploadView(FileStateView File, string Markdown, string? Link);

/// <summary>An agent's upload to a drive, which waits for its person's approval: what to tell them, with the link.</summary>
public sealed record AgentUploadProposedView(string Proposed);

/// <summary>
/// Binary upload for agents (binary upload design): <c>PUT /api/agent-upload/{token}</c> stores the body at the one
/// path of the ticket the <c>upload</c> tool handed out. <see cref="CallerMiddleware"/> has taken the ticket and
/// resolved its credential as a bearer request's before this runs; the token alone authorises, no cookie or header.
/// </summary>
public static class AgentUploadApi
{
    /// <summary>Ends every refusal of a ticket or its credential: the ticket is used, whatever went wrong.</summary>
    public const string AskAgain = "Ask for a new upload URL with the upload tool.";

    /// <summary>Every 404 of this route: it names no vault, as the URL's holder may have no account.</summary>
    private const string NoVault = "The vault this upload URL was made for can't be reached.";

    public static void MapAgentUploadApi(this IEndpointRouteBuilder app)
    {
        // AskAgainFilter outside ApiErrors.Filter, so that it sees the refusals as answered.
        app.MapPut("/api/agent-upload/{token}", UploadAsync)
            .AddEndpointFilter(AskAgainFilter)
            .AddEndpointFilter(ApiErrors.Filter)
            .TakesFileBody()
            .Errors(400, 401, 403, 404, 409, 413, 429, 503, 507);
    }

    private static async Task<Results<Created<AgentUploadView>, Ok<AgentUploadView>, Accepted<AgentUploadProposedView>, Conflict<ApiError>>> UploadAsync(
        HttpContext context, RequestCaller caller, INoteStore store, DriveProposals drives, NoteWriter notes, WriterLabels labels, DeepLinks links, CancellationToken ct)
    {
        var ticket = context.Features.Get<UploadTicket>() ?? throw new InvalidOperationException("An agent upload reached its endpoint without CallerMiddleware's ticket");
        // As the tool parsed it when it issued the ticket.
        if (!VaultPath.TryParse(ticket.Path, out var asked) || asked.Segments.Count < 2) throw new InvalidOperationException("A ticket holds no file path");
        var filePath = ApiPaths.Parse(asked.Segments[0], string.Join('/', asked.Segments.Skip(1)), PathKind.Attachment);
        // The name may lead to another vault since (a rename); the file goes only where the URL was made for.
        if (ticket.VaultId is not null && (store is not EncryptedNoteStore encrypted || await VaultIdAsync(encrypted, filePath, ct) != ticket.VaultId))
            throw ApiErrors.NotFound(NoVault);
        if (await store.VaultInfoAsync(filePath.Segments[0], ct) is { Drive: true }) return await ProposeAsync(filePath, context.Request, drives, ct);

        var stored = await FileApi.StoreAsync(filePath, ticket.Version, context.Request, caller, store, notes, labels, ct);
        var skillsVault = await store.SkillsVaultAsync(ct);
        return stored.Result switch
        {
            Created<FileStateView> created => TypedResults.Created(created.Location, View(created.Value!, filePath, skillsVault, links)),
            Ok<FileStateView> ok => TypedResults.Ok(View(ok.Value!, filePath, skillsVault, links)),
            // Whoever holds the URL learns that the path is taken, nothing of the file there (not even its version).
            Conflict<FileConflictView> => TypedResults.Conflict(new ApiError($"{asked.Name} exists already or has changed since this upload URL was made; read it again, then ask for a new upload URL with the upload tool.")),
            _ => throw new InvalidOperationException("StoreAsync answered something else"),
        };
    }

    /// <summary>A drive takes no file from an agent (writing to drives design §5): it waits, sealed, for the person.</summary>
    private static async Task<Results<Created<AgentUploadView>, Ok<AgentUploadView>, Accepted<AgentUploadProposedView>, Conflict<ApiError>>> ProposeAsync(
        VaultPath path, HttpRequest request, DriveProposals drives, CancellationToken ct)
    {
        var bytes = new byte[Math.Min(request.ContentLength ?? DriveProposals.MaxUploadBytes, DriveProposals.MaxUploadBytes) + 1];
        var length = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, throwOnEndOfStream: false, ct);
        if (length > DriveProposals.MaxUploadBytes || request.ContentLength > DriveProposals.MaxUploadBytes)
        {
            throw new ApiException(StatusCodes.Status413PayloadTooLarge,
                $"An agent's upload to a drive holds at most {FileTooLargeException.Shown(DriveProposals.MaxUploadBytes)}. Ask your user to upload this file themselves, in Kumbu².");
        }

        var result = await drives.UploadAsync(path, bytes[..length], ct) ?? throw ApiErrors.NotFound(NoVault);
        if (!result.IsError) return TypedResults.Accepted((string?)null, new AgentUploadProposedView(result.Output));
        throw new ApiException(result.Kind switch
        {
            ShellErrorKind.Conflict => StatusCodes.Status409Conflict,
            ShellErrorKind.Unavailable => StatusCodes.Status503ServiceUnavailable,
            _ => StatusCodes.Status403Forbidden,
        }, result.Output, code: result.Code);
    }

    /// <summary>The id of the vault the path's first segment names for this caller, or null.</summary>
    internal static async Task<string?> VaultIdAsync(EncryptedNoteStore store, VaultPath path, CancellationToken ct) =>
        (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == path.Segments[0])?.Id;

    /// <summary>The link as the manual teaches it (the path inside the vault, encoded where Markdown would misread it),
    /// an image's embedded with <c>!</c> (an SVG in a skill's folder is a text file, by <paramref name="skillsVault"/>).</summary>
    private static AgentUploadView View(FileStateView file, VaultPath path, string? skillsVault, DeepLinks links)
    {
        var text = path.Name.Replace(@"\", @"\\", StringComparison.Ordinal).Replace("[", @"\[", StringComparison.Ordinal).Replace("]", @"\]", StringComparison.Ordinal);
        var image = AttachmentFormat.ForPath(path, skillsVault) is { Kind: AttachmentKind.Image };
        return new AgentUploadView(file, $"{(image ? "!" : "")}[{text}]({MarkdownLink.Encode(path)})", links.For(path.Value));
    }

    /// <summary>A refusal of who may write there (401, 403, 404 for a vault the credential no longer opens, or 503 while a vault is re-encrypted) says to ask
    /// again, a 404 without the vault's name; format, size and quota answers keep the files API's own.</summary>
    private static async ValueTask<object?> AskAgainFilter(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var result = await next(context);
        return result is JsonHttpResult<ApiError> { StatusCode: StatusCodes.Status401Unauthorized or StatusCodes.Status403Forbidden or StatusCodes.Status404NotFound or StatusCodes.Status503ServiceUnavailable, Value: { } error } refused
            ? TypedResults.Json(error with { Error = $"{(refused.StatusCode == StatusCodes.Status404NotFound ? NoVault : error.Error)} {AskAgain}" }, statusCode: refused.StatusCode)
            : result;
    }
}
