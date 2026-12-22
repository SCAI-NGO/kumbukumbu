// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Api;

/// <summary>A text file as it is on its server now, to change: its <c>text</c> with LF line ends, and the <c>version</c> a change is
/// based on, given back as it came.</summary>
public sealed record DriveTextView(string Text, DriveTextVersion Version);

/// <summary>The whole new <c>text</c>, and the <c>version</c> it was made from.</summary>
public sealed record DriveTextRequest(string? Text, DriveTextVersion? Version);

/// <summary>A file as it is on its server now, before it is deleted: its <c>etag</c>, which the deletion names, and until when a copy
/// would be kept (<c>keptUntil</c>).</summary>
public sealed record DriveFileView(string Name, long Size, DateTimeOffset? Modified, string? Etag, DateTimeOffset KeptUntil);

/// <summary>A change made: <c>kept</c>, the id of the version of what was there before (none for a new file), and for a changed text the
/// <c>version</c> the next change is based on (null: open the file again).</summary>
public sealed record DriveChangedView(string? Kept, DriveTextVersion? Version = null);

/// <summary>A kept version. <c>vault</c>: the drive's name now, null once it is removed; <c>driveName</c>: as it was then;
/// <c>path</c>: the file's on its server; <c>deletable</c>: false while the change it was kept for may still be under way.</summary>
public sealed record DriveVersionView(
    string Id, string? Vault, string DriveName, string Path, DateTimeOffset At, DateTimeOffset ExpiresAt, long Size, DateTimeOffset? Modified, bool Deletable);

/// <summary>What is kept of her drives, the newest first, and for how many <c>days</c> a new one will be.</summary>
public sealed record DriveVersionsView(int Days, IReadOnlyList<DriveVersionView> Versions);

public sealed record DriveDaysRequest(int? Days);

/// <summary>How many versions were <c>deleted</c>, and how many stay, as the change they were kept for may still be under way.</summary>
public sealed record DriveVersionsDeletedView(int Deleted, int Left);

/// <summary>One change of a drive: <c>action</c> is <c>create</c>, <c>replace</c> or <c>delete</c>, <c>outcome</c> <c>done</c>, <c>not-written</c> or
/// <c>unknown</c>; <c>agent</c>: the agent that asked for it and <c>approvedBy</c> who approved it (null: her own); <c>version</c>: what was
/// kept, which may be gone by now.</summary>
public sealed record DriveWriteView(
    string Id, DateTimeOffset At, string? Vault, string DriveName, string Path, string Action, string Outcome, string? Agent, string? ApprovedBy, string? Version, long? Size);

/// <summary>
/// The person's changes to her drives and what Kumbu² kept of them (writing to drives design §4, §7 to §9): a file changed, uploaded or
/// deleted through <see cref="DriveWriter"/> alone, her kept versions and the record. Sessions only: an agent's change is a
/// proposal, and what was kept may be a file somebody had to delete. A discreet drive the session hides is hidden here as
/// well, removed or not.
/// </summary>
public static class DriveFilesApi
{
    public static void MapDriveFilesApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(DrivesApi.DriveRefusals).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapGet("/drives/{vault}/text/{**path}", ReadTextAsync).Errors(400, 401, 403, 404, 429, 502);
        api.MapPut("/drives/{vault}/text/{**path}", WriteTextAsync).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(MaxTextBody))
            .Errors(400, 401, 403, 404, 409, 413, 429, 502, 507);
        api.MapGet("/drives/{vault}/state/{**path}", StateAsync).Errors(400, 401, 403, 404, 429, 502);
        api.MapPut("/drives/{vault}/files/{**path}", UploadAsync).TakesFileBody().Errors(400, 401, 403, 404, 409, 413, 429, 502);
        api.MapDelete("/drives/{vault}/files/{**path}", DeleteAsync).Errors(400, 401, 403, 404, 409, 429, 502, 507);
        api.MapGet("/account/drive-versions", VersionsAsync).Errors(401, 403);
        api.MapPut("/account/drive-versions/days", SetDaysAsync).Errors(400, 401, 403);
        api.MapGet("/account/drive-versions/{id}/content", DownloadAsync).ProducesFile().Errors(401, 403, 404);
        // What nothing brings back, as emptying the trash.
        api.MapDelete("/account/drive-versions/{id}", DeleteVersionAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(401, 403, 404, 409);
        api.MapDelete("/account/drive-versions", DeleteVersionsAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(401, 403);
        api.MapGet("/account/drive-writes", RecordAsync).Errors(401, 403);
    }

    /// <summary>JSON may write a text's characters as escapes, six bytes each.</summary>
    private const long MaxTextBody = 6L * NoteWriter.MaxBytes + 4096;

    private static DriveOwner Owner(RequestCaller caller) => new(caller.User!.Id, caller.UserKey!);

    /// <summary>The file's path in her drive; for a change (<paramref name="command"/>) once nothing makes the drive read-only for her.</summary>
    private static async Task<(UnlockedVault Drive, VaultPath Path)> FileAsync(string vault, string? path, RequestCaller caller, CancellationToken ct, string? command = null)
    {
        var drive = await DrivesApi.DriveAsync(vault, caller, ct);
        var file = ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment);
        if (command is not null) NoteApi.Refuse(caller, command, file);
        return (drive, file);
    }

    private static async Task<Ok<DriveTextView>> ReadTextAsync(
        string vault, string? path, RequestCaller caller, DriveReader reader, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        var (v, file) = await FileAsync(vault, path, caller, ct);
        if (!DriveText.IsEditable(file.Name)) throw new DriveException(DriveException.NotWritable, "Kumbu² changes only Markdown and Python files on a drive.");
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        await using var read = await reader.OpenAsync(v, file, ct);
        // One byte more than it takes, so DriveText sees a file that is too large.
        var bytes = new byte[NoteWriter.MaxBytes + 1];
        var length = await read.Content.ReadAtLeastAsync(bytes, bytes.Length, throwOnEndOfStream: false, ct);
        var (text, version) = DriveText.Read(bytes.AsSpan(0, length), read.StrongETag ?? throw WebDavClient.NotWritable());
        return TypedResults.Ok(new DriveTextView(text, version));
    }

    private static async Task<Ok<DriveChangedView>> WriteTextAsync(
        string vault, string? path, DriveTextRequest body, RequestCaller caller, DriveWriter writer, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        if (body.Text is not { } text) throw ApiErrors.BadRequest("Give 'text'.");
        if (body.Version is not { ETag: not null, Sha256.Length: SHA256.HashSizeInBytes } based) throw ApiErrors.BadRequest("Give the 'version' the text was made from.");
        var (v, file) = await FileAsync(vault, path, caller, ct, "write");
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        var written = await writer.ReplaceAsync(new DriveJob(v, Owner(caller)), file, based, text, ct);
        return TypedResults.Ok(new DriveChangedView(written.Version, WebDavClient.Strong(written.File?.ETag) is { } etag
            ? based with { ETag = etag, Sha256 = SHA256.HashData(DriveText.Bytes(text, based)) } : null));
    }

    private static async Task<Ok<DriveFileView>> StateAsync(
        string vault, string? path, RequestCaller caller, DriveStore drives, WebDavClient client, KeptVersions versions, AccountLimits limits, DriveCalls calls,
        TimeProvider time, CancellationToken ct)
    {
        var (v, file) = await FileAsync(vault, path, caller, ct);
        var gone = new DriveException(DriveException.Gone, "This file is no longer on the server.");
        if (v.Drive!.Listing.Files.GetValueOrDefault(file) is not { } listed) throw gone;
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        var settings = await drives.SettingsAsync(v, ct);
        var state = await client.StateAsync(settings.Address, new DriveCredentials(settings.Username, settings.Password), listed.Path, ct);
        if (state is not { IsFolder: false }) throw gone;
        return TypedResults.Ok(new DriveFileView(
            file.Name, state.Size ?? listed.Size, state.Modified, state.StrongETag, time.GetUtcNow().AddDays(await versions.DaysAsync(caller.User!.Id, ct))));
    }

    /// <summary>The body as a new file, streamed through: nothing of it is stored here, and it never lands on an existing name.</summary>
    private static async Task<Created<DriveChangedView>> UploadAsync(
        string vault, string? path, HttpRequest request, RequestCaller caller, DriveWriter writer, AccountLimits limits, DriveCalls calls, VaultCatalog catalog,
        TimeProvider time, CancellationToken ct)
    {
        var (v, file) = await FileAsync(vault, path, caller, ct, "upload");
        // Known before the first byte: a server that gets a body of no length can't tell a cut one from a whole one.
        if (request.ContentLength is not { } length) throw ApiErrors.BadRequest("An upload says its length (Content-Length).");
        if (length > catalog.MaxFileBytes) throw new ApiException(StatusCodes.Status413PayloadTooLarge, new FileTooLargeException(catalog.MaxFileBytes).Message);
        FileApi.LiftBodyLimit(request.HttpContext, catalog.MaxFileBytes);
        FileApi.RequireLargeBodyRate(request.HttpContext);
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        await writer.CreateAsync(new DriveJob(v, Owner(caller)), file, new QuietBody(request.Body, catalog.LargeBodySilence, time), length, ct);
        return TypedResults.Created(ApiPaths.Url("files", file), new DriveChangedView(null));
    }

    private static async Task<Ok<DriveChangedView>> DeleteAsync(
        string vault, string? path, string? etag, RequestCaller caller, DriveWriter writer, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(etag)) throw ApiErrors.BadRequest("Give the 'etag' of the file as you saw it.");
        var (v, file) = await FileAsync(vault, path, caller, ct, "rm");
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        var written = await writer.DeleteAsync(new DriveJob(v, Owner(caller)), file, etag, ct);
        return TypedResults.Ok(new DriveChangedView(written.Version));
    }

    /// <summary>Her drives' names now, by their ids.</summary>
    private static async Task<Dictionary<string, string>> NamesAsync(RequestCaller caller, CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).Where(a => a.IsOwner && a.Vault.Kind == VaultKinds.WebDav).ToDictionary(a => a.Id, a => a.Name, StringComparer.Ordinal);

    private static async Task<Ok<DriveVersionsView>> VersionsAsync(RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        var names = await NamesAsync(caller, ct);
        var all = await versions.ListAsync(Owner(caller), null, caller.HiddenDrives, ct);
        return TypedResults.Ok(new DriveVersionsView(
            await versions.DaysAsync(caller.User!.Id, ct),
            [.. all.Select(i => new DriveVersionView(i.Id, names.GetValueOrDefault(i.Drive), i.DriveName, i.Path, i.At, i.ExpiresAt, i.Size, i.Modified, i.Deletable))]));
    }

    private static async Task<NoContent> SetDaysAsync(DriveDaysRequest body, RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        if (body.Days is not (>= KeptVersions.MinDays and <= KeptVersions.MaxDays)) throw ApiErrors.BadRequest($"'days' is from {KeptVersions.MinDays} to {KeptVersions.MaxDays}.");
        await versions.SetDaysAsync(caller.User!.Id, body.Days.Value, ct);
        return TypedResults.NoContent();
    }

    /// <summary>Always a download, whatever the file is: it comes from elsewhere, and no page of ours shows it.</summary>
    private static async Task<FileStreamHttpResult> DownloadAsync(string id, HttpResponse response, RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        var (info, content) = await versions.OpenAsync(Owner(caller), id, caller.HiddenDrives, ct) ?? throw NoVersion();
        response.Headers.ContentDisposition = FileApi.Disposition(info.Path[(info.Path.LastIndexOf('/') + 1)..], download: true);
        response.ContentLength = info.Size;
        return TypedResults.Stream(content, "application/octet-stream");
    }

    private static ApiException NoVersion() => ApiErrors.NotFound("This version is no longer kept.");

    private static async Task<NoContent> DeleteVersionAsync(string id, RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        if (await versions.DeleteOneAsync(Owner(caller), id, caller.HiddenDrives, ct)) return TypedResults.NoContent();
        throw (await versions.ListAsync(Owner(caller), null, caller.HiddenDrives, ct)).Any(v => v.Id == id)
            ? new ApiException(StatusCodes.Status409Conflict, "The change this version was kept for may still be under way. Try again in a few minutes.")
            : NoVersion();
    }

    private static async Task<Ok<DriveVersionsDeletedView>> DeleteVersionsAsync(RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        var deleted = await versions.DeleteAllAsync(Owner(caller), caller.HiddenDrives, ct);
        return TypedResults.Ok(new DriveVersionsDeletedView(deleted, (await versions.ListAsync(Owner(caller), null, caller.HiddenDrives, ct)).Count));
    }

    private static async Task<Ok<IReadOnlyList<DriveWriteView>>> RecordAsync(string? before, RequestCaller caller, DriveRecord record, CancellationToken ct)
    {
        var names = await NamesAsync(caller, ct);
        var entries = await record.ListAsync(Owner(caller), null, caller.HiddenDrives, before, 100, ct);
        return TypedResults.Ok<IReadOnlyList<DriveWriteView>>([.. entries.Select(e => new DriveWriteView(
            e.Id, e.At, names.GetValueOrDefault(e.Drive), e.Details.DriveName, e.Details.Path, e.Details.Action, e.Details.Outcome, e.Details.Agent, e.Details.ApprovedBy,
            e.Details.Version, e.Details.Size))]);
    }
}
