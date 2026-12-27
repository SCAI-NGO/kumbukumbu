// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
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

/// <summary>How many versions were <c>deleted</c>, and how many stay, as a change they were kept for or restored by may still be under way.</summary>
public sealed record DriveVersionsDeletedView(int Deleted, int Left);

/// <summary>One change of a drive: <c>action</c> is <c>create</c>, <c>replace</c>, <c>delete</c> or <c>restore</c>, <c>outcome</c> <c>done</c>, <c>not-written</c>,
/// <c>unknown</c> or <c>unreadable</c> (the entry doesn't open; only its time and drive are known); <c>agent</c> and <c>approvedBy</c>: the agent that asked for it and who
/// approved it, as entered by 1.1.0's pre-releases (null: her own, as every change is since); <c>version</c>: what was
/// kept, <c>keptUntil</c> when (null: nothing was, or it is gone by now).</summary>
public sealed record DriveWriteView(
    string Id, DateTimeOffset At, string? Vault, string DriveName, string Path, string Action, string Outcome, string? Agent, string? ApprovedBy, string? Version, long? Size,
    DateTimeOffset? KeptUntil);

/// <summary>The <c>etag</c> of the file that is there now, which the version replaces; null: none is.</summary>
public sealed record DriveRestoreRequest(string? Etag);

/// <summary>
/// The person's changes to her drives and what Kumbu² kept of them (writing to drives design §4, §7 to §9): a file changed, uploaded or
/// deleted through <see cref="DriveWriter"/> alone, her kept versions and the record. Sessions only: agents
/// change nothing on a drive (ADR 0227), and what was kept may be a file somebody had to delete. A discreet drive the session hides is hidden here as
/// well, removed or not.
/// </summary>
public static partial class DriveFilesApi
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
        api.MapPost("/account/drive-versions/{id}/restore", RestoreAsync).Errors(400, 401, 403, 404, 409, 413, 429, 502, 507);
        api.MapGet("/account/drive-versions/export", ExportVersionsAsync)
            .WithMetadata(PasswordWindowMetadata.Instance).Produces(StatusCodes.Status200OK, contentType: "application/zip").Errors(401, 403, 404);
        // What nothing brings back, as emptying the trash.
        api.MapDelete("/account/drive-versions/{id}", DeleteVersionAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(401, 403, 404, 409);
        api.MapDelete("/account/drive-versions", DeleteVersionsAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(401, 403);
        api.MapGet("/account/drive-writes", RecordAsync).Errors(401, 403);
        api.MapGet("/account/drive-writes/export", ExportRecordAsync).Produces(StatusCodes.Status200OK, contentType: "text/csv").Errors(401, 403);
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
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        var (text, version, _) = await reader.ReadForChangeAsync(v, file, ct);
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

    /// <summary>Puts a version back where it was, by the way every change goes (§7): over the file that is there, as she saw it, or as a
    /// new one.</summary>
    private static async Task<Ok<DriveChangedView>> RestoreAsync(
        string id, DriveRestoreRequest body, RequestCaller caller, KeptVersions versions, DriveWriter writer, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        var restore = Guid.NewGuid().ToString("N");
        var (info, content) = await versions.OpenAsync(Owner(caller), id, caller.HiddenDrives, ct, restore) ?? throw NoVersion();
        await using var _ = content;
        var drive = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.IsOwner && a.Id == info.Drive)
            ?? throw new ApiException(StatusCodes.Status409Conflict, "This drive was removed from Kumbu², so the version can't be put back there. Download it instead.");
        if (VaultPath.TryParse($"/{drive.Name}{info.Path}", out var path)) NoteApi.Refuse(caller, "restore", path);
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        DriveWritten written;
        try
        {
            written = await writer.RestoreAsync(new DriveJob(drive.Vault, Owner(caller)), info, content, body.Etag, token => versions.HoldAsync(id, restore, token), ct);
        }
        catch (Exception e)
        {
            // "Not written" is only so far: a server may finish late. The other refusals are final.
            await versions.RestoredAsync(id, restore, mayStillLand: e is not DriveException { Code: not (DriveException.Unknown or DriveException.NotWritten) });
            throw;
        }

        await versions.RestoredAsync(id, restore, mayStillLand: false);
        return TypedResults.Ok(new DriveChangedView(written.Version));
    }

    /// <summary>The versions of one drive (<paramref name="vault"/>, its name now), or of all, as a ZIP.</summary>
    private static async Task<IResult> ExportVersionsAsync(string? vault, string? tz, string? ticket, KeptVersions versions, [AsParameters] ExportApi.Export export)
    {
        string? drive = null;
        if (vault is not null) drive = (await NamesAsync(export.Caller, export.Ct)).FirstOrDefault(n => n.Value == vault).Key ?? throw ApiErrors.NotFound("You have no such drive.");
        return await ExportApi.KeptVersionsZipAsync(versions, drive, tz, ticket, export);
    }

    private static ApiException NoVersion() => ApiErrors.NotFound("This version is no longer kept.");

    private static async Task<NoContent> DeleteVersionAsync(string id, RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        if (await versions.DeleteOneAsync(Owner(caller), id, caller.HiddenDrives, ct)) return TypedResults.NoContent();
        throw (await versions.ListAsync(Owner(caller), null, caller.HiddenDrives, ct)).Any(v => v.Id == id)
            ? new ApiException(StatusCodes.Status409Conflict, "A change this version was kept for, or restored by, may still be under way. Try again later.")
            : NoVersion();
    }

    private static async Task<Ok<DriveVersionsDeletedView>> DeleteVersionsAsync(RequestCaller caller, KeptVersions versions, CancellationToken ct)
    {
        var deleted = await versions.DeleteAllAsync(Owner(caller), caller.HiddenDrives, ct);
        return TypedResults.Ok(new DriveVersionsDeletedView(deleted, (await versions.ListAsync(Owner(caller), null, caller.HiddenDrives, ct)).Count));
    }

    private static async Task<Ok<IReadOnlyList<DriveWriteView>>> RecordAsync(string? before, RequestCaller caller, DriveRecord record, KeptVersions versions, CancellationToken ct) =>
        TypedResults.Ok(await EntriesAsync(caller, record, before, 100, await NamesAsync(caller, ct), await KeptUntilAsync(caller, versions, ct), ct));

    private static async Task<Dictionary<string, DateTime>> KeptUntilAsync(RequestCaller caller, KeptVersions versions, CancellationToken ct) =>
        (await versions.ListAsync(Owner(caller), null, caller.HiddenDrives, ct)).ToDictionary(v => v.Id, v => v.ExpiresAt, StringComparer.Ordinal);

    private static async Task<IReadOnlyList<DriveWriteView>> EntriesAsync(
        RequestCaller caller, DriveRecord record, string? before, int limit, Dictionary<string, string> names, Dictionary<string, DateTime> kept, CancellationToken ct) =>
        [.. (await record.ListAsync(Owner(caller), null, caller.HiddenDrives, before, limit, ct)).Select(e => new DriveWriteView(
            e.Id, e.At, names.GetValueOrDefault(e.Drive), e.Details.DriveName, e.Details.Path, e.Details.Action, e.Details.Outcome, e.Details.Agent, e.Details.ApprovedBy,
            e.Details.Version, e.Details.Size, e.Details.Version is { } version && kept.TryGetValue(version, out var until) ? until : null))];

    /// <summary>The whole record as CSV, the newest first, read page by page. A cell a spreadsheet would run as a formula (an agent
    /// chooses its own name) starts with an apostrophe, also behind a semicolon or tab, where some split a line.</summary>
    private static async Task<IResult> ExportRecordAsync(HttpResponse response, RequestCaller caller, DriveRecord record, KeptVersions versions, TimeProvider time, CancellationToken ct)
    {
        var (names, kept) = (await NamesAsync(caller, ct), await KeptUntilAsync(caller, versions, ct));
        var page = await EntriesAsync(caller, record, null, DriveRecord.MaxList, names, kept, ct);
        response.Headers.ContentDisposition = FileApi.Disposition($"Kumbu drives record {time.GetUtcNow().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.csv", download: true);
        return TypedResults.Stream(
            async body =>
            {
                // With a byte order mark: without it spreadsheets take UTF-8 for something older.
                await body.WriteAsync(Encoding.UTF8.GetPreamble(), ct);
                await WriteAsync(["time", "by", "approved by", "drive", "file", "action", "outcome", "bytes", "copy kept until"]);
                while (page.Count > 0)
                {
                    foreach (var w in page)
                    {
                        await WriteAsync([
                            Time(w.At), w.Outcome == DriveOutcome.Unreadable ? null : w.Agent ?? caller.User!.Username, w.ApprovedBy, w.Vault ?? w.DriveName, w.Path, w.Action, w.Outcome, w.Size?.ToString(CultureInfo.InvariantCulture),
                            w.KeptUntil is { } until ? Time(until) : w.Version is null ? null : "no longer kept",
                        ]);
                    }

                    page = await EntriesAsync(caller, record, page[^1].Id, DriveRecord.MaxList, names, kept, ct);
                }

                async Task WriteAsync(string?[] cells) => await body.WriteAsync(Encoding.UTF8.GetBytes(string.Join(',', cells.Select(Cell)) + "\r\n"), ct);
            },
            "text/csv; charset=utf-8");

        static string Time(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
    }

    [GeneratedRegex("(?<=^|[;\t\r\n])(?=[\"\\s]*[=+\\-@\uFF1D\uFF0B\uFF0D\uFF20])|^(?=[\t\r])")]
    private static partial Regex Formula();

    internal static string Cell(string? text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        text = Formula().Replace(text, "'");
        return text.AsSpan().IndexOfAny(",;\t\"\r\n") < 0 ? text : $"\"{text.Replace("\"", "\"\"", StringComparison.Ordinal)}\"";
    }
}
