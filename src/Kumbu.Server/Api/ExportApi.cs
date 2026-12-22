// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.IO.Compression;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;

namespace Kumbu.Server.Api;

public sealed record ExportTicketRequest(string? Password = null, string? Code = null);

/// <summary><c>ticket</c> goes into the export's URL as <c>?ticket=</c>, once, before <c>expiresAt</c>.</summary>
public sealed record ExportTicketView(string Ticket, DateTime ExpiresAt);

/// <summary>
/// The export (demo-round design §2): vaults of the session as a ZIP, one top-level folder per vault named as the
/// vault, its notes verbatim and its attachments byte for byte at their paths below it, each entry dated with its last
/// write. Only the current notes and files: no history, trash, checkpoints or settings. Notes and files whose stored
/// data doesn't open are counted in a MISSING.txt at the ZIP's root (<see cref="MissingText"/>). Unpacked, each folder
/// opens in Obsidian as a vault; it is also what the import reads. A checkpoint exports the same way, its notes and files
/// as it holds them (a folder checkpoint below the vault's folder), each entry dated with the time the checkpoint was
/// made; one whose content doesn't open is refused whole, before the first byte, as its restore is.
/// A download of several attachments (<c>GET /api/files/{vault}/zip</c>) is treated as an export too, unless the user
/// turned its password off. A member exports a vault shared with her as its owner does, by all three routes and with the
/// same ticket, and each such export is an event for the owner (collab design §3.3). Sessions only (<see cref="SessionOnlyMetadata"/>): a key or a connection never exports. An
/// export is a heavyweight operation: it takes the notes out of the encryption at rest in one go, so it needs the
/// password again, as deleting a vault does, through a ticket (<see cref="ExportTickets"/>), and each one is logged with
/// ids and counts, never a name. The exports also carry <see cref="PasswordWindowMetadata"/>: the ticket's password
/// check opens a remembered session's window, so a real export always passes it, and they are listed with every other
/// guarded endpoint. The files ZIP is guarded inline instead: with the window closed it needs the ticket even when its
/// preference is off, as a form posted into a frame can't answer the 401 the marker gives.
/// </summary>
public static class ExportApi
{
    public static void MapExportApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapPost("/export/ticket", TicketAsync).Errors(400, 401, 403, 429);
        api.MapGet("/vaults/{vault}/export", (string vault, string? tz, string? ticket, [AsParameters] Export export) => ExportAsync([vault], tz, ticket, export))
            .WithMetadata(PasswordWindowMetadata.Instance)
            .Produces(StatusCodes.Status200OK, contentType: "application/zip")
            .Errors(400, 401, 403, 404, 503);
        api.MapGet("/export", ([FromQuery(Name = "vault")] string[]? vault, string? tz, string? ticket, [AsParameters] Export export) => ExportAsync(vault ?? [], tz, ticket, export))
            .WithMetadata(PasswordWindowMetadata.Instance)
            .Produces(StatusCodes.Status200OK, contentType: "application/zip")
            .Errors(400, 401, 403, 404, 503);
        api.MapGet("/vaults/{vault}/checkpoints/{name}/export", CheckpointExportAsync)
            .WithMetadata(PasswordWindowMetadata.Instance)
            .Produces(StatusCodes.Status200OK, contentType: "application/zip")
            .Errors(400, 401, 403, 404, 503);
        // A literal segment outranks FileApi's catch-all, and no file is named "zip" (a file has an extension);
        // a folder "zip" still reaches FileApi, as its paths have a segment more.
        api.MapGet("/files/{vault}/zip", FilesZipAsync)
            .Produces(StatusCodes.Status200OK, contentType: "application/zip")
            .Errors(400, 401, 403, 404, 503);
        // The same as a form post (the web app's): a hundred paths would make the GET's request line too long. The
        // Origin check (Security.UseCallerRules) is its CSRF guard, as for every state-changing session request.
        // Posted into a hidden frame of the gallery, which reads an error answer there: the frame must be allowed.
        api.MapPost("/files/{vault}/zip", FilesZipFormAsync)
            .WithMetadata(SameOriginFramesMetadata.Instance)
            .Produces(StatusCodes.Status200OK, contentType: "application/zip")
            .Errors(400, 401, 403, 404, 503);
    }

    /// <summary>The most files one download of several takes.</summary>
    public const int MaxFiles = 100;

    /// <summary>What every export needs, bound from the request.</summary>
    internal sealed record Export(
        INoteStore Store, TimeProvider Time, RequestCaller Caller, ExportTickets Tickets, ILoggerFactory Logs, HttpContext Http, MongoDB.Driver.IMongoDatabase Db,
        CancellationToken Ct)
    {
        public ILogger Log => Logs.CreateLogger(typeof(ExportApi).FullName!);

        /// <summary>The ticket, used up; or 403, before anything is read.</summary>
        public void RequireTicket(string? ticket)
        {
            if (!Tickets.Take(Caller.User!.Id, ticket))
            {
                throw new ApiException(StatusCodes.Status403Forbidden, "An export needs your password: get a ticket from POST /api/export/ticket and add it as ?ticket=.");
            }
        }

        /// <summary>
        /// A member's export of a vault shared with her is an event for its owner (collab design §3.3, §8.3): "Bob
        /// exported Gartenarbeit", one per vault, recorded once every check has passed and before the first byte, so a
        /// download cut short still counts. The owner's own exports record nothing.
        /// </summary>
        public async Task RecordMemberExportsAsync(IEnumerable<string> names)
        {
            var open = await Caller.OpenVaultsAsync(Ct);
            var at = Time.GetUtcNow().UtcDateTime;
            foreach (var name in names)
            {
                if (open.FirstOrDefault(v => v.Name == name)?.Membership is not { } membership) continue;
                await Sharing.VaultEvents.RecordAsync(Db, membership.Vault, Sharing.VaultEvents.MemberExport, membership.Id, at, Ct);
            }
        }

        /// <summary>Whether one of these vaults (by the name the caller sees) is discreet. The session reaches it only
        /// while it shows it; its ZIP is then named without it (discreet design, Decision 15).</summary>
        public async Task<bool> AnyDiscreetAsync(IEnumerable<string> names)
        {
            if (Caller.Session is not { } session) return false;
            var open = await Caller.OpenVaultsAsync(Ct);
            return names.Any(n => open.FirstOrDefault(v => v.Name == n) is { } vault && session.IsDiscreet(vault.Id));
        }

        /// <summary>The ids of these vaults (by the name the caller sees), for the log.</summary>
        public async Task<string> VaultIdsAsync(IEnumerable<string> names)
        {
            var open = await Caller.OpenVaultsAsync(Ct);
            return string.Join(", ", names.Select(n => open.FirstOrDefault(v => v.Name == n)?.Id ?? "?"));
        }
    }

    /// <summary>The password, checked as a password change checks it (and limited alike), for a ticket.</summary>
    private static async Task<Ok<ExportTicketView>> TicketAsync(
        ExportTicketRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, ExportTickets tickets,
        CancellationToken ct)
    {
        var user = caller.User!;
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var proof = new StepUp(body.Password, body.Code);
        if (!await users.CheckStepUpAsync(user.Id, caller.UserKey!, proof, ct)) throw new WrongPasswordException(proof.Wrong());
        await AccountApi.PasswordGivenAsync(http, sessions, ct);
        var (ticket, expiresAt) = tickets.Issue(user.Id);
        return TypedResults.Ok(new ExportTicketView(ticket, expiresAt));
    }

    /// <summary>As the vault export: the vault, the checkpoint and its notes are read before the first byte.</summary>
    private static async Task<IResult> CheckpointExportAsync(
        string vault, string name, string? tz, string? ticket, Checkpoints checkpoints, [AsParameters] Export export)
    {
        var (store, http, ct) = (export.Store, export.Http, export.Ct);
        export.RequireTicket(ticket);
        var root = ApiPaths.Parse(vault, null, note: false);
        var view = await HistoryApi.OpenCheckpointAsync(root, name, store, checkpoints, ct);
        var made = view.Checkpoint.CreatedAt;
        var entries = (await view.ReadNotesUnderAsync(root, ct))
            .Select(n => ExportEntry.OfNote(n.Path, n.Content, made))
            .Concat((await view.ListAttachmentsUnderAsync(root, ct)).Select(a => ExportEntry.OfFile(a.Path, view, a.Current.BlobId, made)))
            .ToList();
        entries = [.. WithoutKeptMarkers(entries).OrderBy(e => e.Path.Value, StringComparer.Ordinal)];
        var zone = Zone(tz);
        await export.RecordMemberExportsAsync([root.Segments[0]]);
        export.Log.LogInformation(
            "User {UserId} exported a checkpoint of vault {VaultId}: {Notes} notes, {Files} files",
            export.Caller.User!.Id, await export.VaultIdsAsync([root.Segments[0]]), entries.Count(e => e.IsNote), entries.Count(e => !e.IsNote));
        var now = export.Time.GetUtcNow().UtcDateTime;
        var zipName = await export.AnyDiscreetAsync([root.Segments[0]])
            ? NeutralZipName(now)
            : CheckpointZipName(root.Segments[0], name, made, zone);
        return Zip(http, zipName, [(root.Segments[0] + "/", entries)], zone, export.Log, ct);
    }

    /// <summary>Every vault is checked and its notes taken before the first byte, so a refusal (unknown vault,
    /// one being re-keyed) is still a status and an error, never a broken ZIP. <paramref name="tz"/>: the reader's
    /// IANA time zone (the web app sends the browser's), for the entry times; UTC if it is missing or unknown.</summary>
    private static async Task<IResult> ExportAsync(string[] vaults, string? tz, string? ticket, Export export)
    {
        var (store, http, ct) = (export.Store, export.Http, export.Ct);
        export.RequireTicket(ticket);
        if (vaults.Length == 0) throw ApiErrors.BadRequest("Name at least one vault to export: ?vault=<name>, once per vault.");
        // Compared as parsed (NFC), so "Bücher" in two spellings is still one vault.
        var roots = vaults.Select(v => ApiPaths.Parse(v, null, note: false)).ToList();
        if (roots.Select(r => r.Segments[0]).Distinct(StringComparer.Ordinal).Count() != roots.Count) throw ApiErrors.BadRequest("Name each vault once.");

        var content = new List<(string Folder, IReadOnlyList<ExportEntry> Entries)>();
        var damaged = new List<(string Vault, int Count)>();
        foreach (var root in roots)
        {
            await NoteApi.RequireVaultAsync(store, root, ct);
            // A drive's files are on its server already, and Kumbu² keeps no copy to export (WebDAV drives design §7).
            if (await store.VaultInfoAsync(root.Segments[0], ct) is { Drive: true }) continue;
            var entries = new List<ExportEntry>();
            foreach (var path in await store.ListNotesUnderAsync(root, ct))
            {
                // Only notes that open are listed; null only if the note went between the listing and here.
                if (await store.GetAsync(path, ct) is { } note) entries.Add(ExportEntry.OfNote(note.Path, note.Content, note.LastWriteAt));
            }

            // A damaged note (or file record) isn't listed and can't be exported, but it isn't left out without a word:
            // the ZIP says so in MISSING.txt.
            if (await store.CountDamagedAsync(root, ct) is var count and > 0) damaged.Add((root.Segments[0], count));

            // Only the records here; each file's bytes are read as its entry is written, one at a time. FileApi.Files
            // fails loudly: a store that keeps no attachments must not export a vault without its files.
            var files = FileApi.Files(store);
            entries.AddRange((await files.ListAttachmentsUnderAsync(root, ct)).Select(a => ExportEntry.OfFile(a.Path, files, a.Current.BlobId, a.LastWriteAt)));

            content.Add((root.Segments[0] + "/", [.. WithoutKeptMarkers(entries).OrderBy(e => e.Path.Value, StringComparer.Ordinal)]));
        }

        await export.RecordMemberExportsAsync(roots.Select(r => r.Segments[0]));
        export.Log.LogInformation(
            "User {UserId} exported {Count} vaults ({VaultIds}): {Notes} notes, {Files} files, {Damaged} that don't open left out",
            export.Caller.User!.Id, content.Count, await export.VaultIdsAsync(roots.Select(r => r.Segments[0])),
            content.Sum(c => c.Entries.Count(e => e.IsNote)), content.Sum(c => c.Entries.Count(e => !e.IsNote)), damaged.Sum(d => d.Count));
        var now = export.Time.GetUtcNow().UtcDateTime;
        var missing = damaged.Count > 0 ? (MissingText(damaged), now) : default((string, DateTime)?);
        var names = roots.Select(r => r.Segments[0]).ToList();
        var zipName = await export.AnyDiscreetAsync(names) ? NeutralZipName(now) : ZipName(names, now);
        return Zip(http, zipName, content, Zone(tz), export.Log, ct, missing: missing);
    }

    /// <summary>The name of the export's note on what it couldn't read, at the ZIP's root, beside the vault folders
    /// (where the import looks for none).</summary>
    internal const string MissingName = "MISSING.txt";

    /// <summary>What <see cref="MissingName"/> says: a damaged document's path is sealed with the rest of it, so the
    /// notes and files that don't open are counted per vault, as the tree counts them, not named.</summary>
    internal static string MissingText(IEnumerable<(string Vault, int Count)> damaged)
    {
        var text = new StringBuilder(
            "Kumbu² couldn't read some notes or files of this export, so this ZIP is without them: they were changed or damaged "
            + "outside Kumbu². Their names are stored with what doesn't open, so they are counted here by vault, not named; "
            + "the server log has details.\n\n");
        foreach (var (vault, count) in damaged)
        {
            text.Append(vault).Append(": ").Append(count.ToString(CultureInfo.InvariantCulture)).Append(count == 1 ? " note or file\n" : " notes or files\n");
        }

        return text.ToString();
    }

    /// <summary>
    /// Several attachments of one vault as a ZIP, at their paths in the vault (no vault folder on top), each entry dated
    /// with its last write. <c>path</c>: one per file, from the root of the vault, at most <see cref="MaxFiles"/>. Treated
    /// like an export (attachments design, "Server API"): it needs a ticket, unless the user turned "Ask for my password
    /// when downloading several files" off, and it is logged either way. Every file is checked before the first byte.
    /// </summary>
    private static Task<IResult> FilesZipAsync(
        string vault, [FromQuery(Name = "path")] string[]? path, string? tz, string? ticket, UserCatalog users, [AsParameters] Export export) =>
        ZipFilesAsync(vault, path ?? [], tz, ticket, users, export);

    /// <summary><c>POST /api/files/{vault}/zip</c>: the same, its fields in an <c>application/x-www-form-urlencoded</c>
    /// body (<c>path</c> once per file, <c>tz</c>, <c>ticket</c>). Read by hand: the form binder would bring antiforgery
    /// tokens, which the Origin check makes unneeded.</summary>
    private static async Task<IResult> FilesZipFormAsync(string vault, UserCatalog users, [AsParameters] Export export)
    {
        if (!export.Http.Request.HasFormContentType) throw ApiErrors.BadRequest("Send the files as a form: path=<path in the vault>, once per file.");
        var form = await export.Http.Request.ReadFormAsync(export.Ct);
        return await ZipFilesAsync(vault, [.. form["path"].OfType<string>()], form["tz"].FirstOrDefault(), form["ticket"].FirstOrDefault(), users, export);
    }

    private static async Task<IResult> ZipFilesAsync(string vault, string[] asked, string? tz, string? ticket, UserCatalog users, Export export)
    {
        var (store, http, ct) = (export.Store, export.Http, export.Ct);
        if (asked.Length == 0) throw ApiErrors.BadRequest("Name at least one file: ?path=<path in the vault>, once per file.");
        if (asked.Length > MaxFiles) throw ApiErrors.BadRequest($"A download takes at most {MaxFiles} files at once; this asked for {asked.Length}.");
        // Parsed (NFC, no '.' or '..') before anything is read; one file named twice is one entry.
        var paths = asked.Select(p => ApiPaths.Parse(vault, p.TrimStart('/'), PathKind.Attachment)).Distinct().ToList();

        // Not marked PasswordWindowMetadata: a form posted into a hidden frame can't answer a 401 with the password
        // dialog, so a closed window asks for the ticket instead, as the preference does.
        var withPassword = await users.AsksPasswordForDownloadsAsync(export.Caller.User!.Id, ct) || !export.Caller.PasswordWindowOpen;
        if (withPassword) export.RequireTicket(ticket);

        var root = ApiPaths.Parse(vault, null, note: false);
        await NoteApi.RequireVaultAsync(store, root, ct);
        var files = FileApi.Files(store);
        var entries = new List<ExportEntry>();
        long bytes = 0;
        foreach (var filePath in paths.OrderBy(p => p.Value, StringComparer.Ordinal))
        {
            var file = await files.GetAttachmentAsync(filePath, ct) ?? throw await NoteApi.MissingAsync(store, filePath, ct);
            entries.Add(ExportEntry.OfFile(file.Path, files, file.Current.BlobId, file.LastWriteAt));
            bytes += file.Current.Size;
        }

        await export.RecordMemberExportsAsync([root.Segments[0]]);
        // Logged once the last byte is out: a download cut off by a file that doesn't open is logged as such instead.
        var (userId, vaultId) = (export.Caller.User!.Id, await export.VaultIdsAsync([root.Segments[0]]));
        var now = export.Time.GetUtcNow().UtcDateTime;
        var name = await export.AnyDiscreetAsync([root.Segments[0]])
            ? NeutralZipName(now)
            : $"{root.Segments[0]} files {now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.zip";
        return Zip(http, name, [("", entries)], Zone(tz), export.Log, ct, completed: () => export.Log.LogInformation(
            "User {UserId} downloaded {Files} files ({Bytes} bytes) of vault {VaultId} as a ZIP, {Password}",
            userId, entries.Count, bytes, vaultId, withPassword ? "with the password" : "without the password (turned off)"));
    }

    /// <summary>
    /// A note or a file as it goes into the ZIP: what a vault's current note or attachment and a checkpoint's have in
    /// common. A note brings its text; a file only where its bytes are (<paramref name="Files"/>, <paramref name="BlobId"/>),
    /// opened when its entry is written.
    /// </summary>
    /// <summary>The entries without the markers of folders that hold something else: every folder holds one (ADR 0072),
    /// but the ZIP needs only an empty folder's, which would be missing from it otherwise.</summary>
    private static IEnumerable<ExportEntry> WithoutKeptMarkers(IReadOnlyList<ExportEntry> entries)
    {
        var holding = entries.SelectMany(e => FileOrFolder.FoldersAbove(FolderMarker.Is(e.Path) ? FolderMarker.FolderOf(e.Path) : e.Path)).ToHashSet();
        return entries.Where(e => !FolderMarker.Is(e.Path) || !holding.Contains(FolderMarker.FolderOf(e.Path)));
    }

    /// <summary>
    /// The kept versions of her drives as one ZIP (writing to drives design §7), of <paramref name="drive"/> (its id) or of all she sees: a
    /// folder per drive, each file where it was, its name followed by when it was kept. With the password, as every export.
    /// </summary>
    internal static async Task<IResult> KeptVersionsZipAsync(Drives.KeptVersions versions, string? drive, string? tz, string? ticket, Export export)
    {
        export.RequireTicket(ticket);
        var (caller, ct, zone) = (export.Caller, export.Ct, Zone(tz));
        var owner = new Drives.DriveOwner(caller.User!.Id, caller.UserKey!);
        var hidden = caller.HiddenDrives;
        var (kept, unreadable) = await versions.HoldAsync(owner, drive, hidden, ct);
        if (kept.Count + unreadable == 0) throw ApiErrors.NotFound("Nothing is kept.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var entries = kept.Select(v => new ExportEntry(KeptPath(v, zone, names), v.At, null, null, null, async token =>
            (await versions.OpenAsync(owner, v.Id, hidden, token) ?? throw new InvalidDataException("This kept version is gone.")).Content)).ToList();
        // One damaged version, or one she deletes meanwhile, must not cost her the others.
        string? Missing(IReadOnlyList<string> lost) => unreadable + lost.Count == 0 ? null : KeptMissingText(unreadable, lost);
        var now = export.Time.GetUtcNow().UtcDateTime;
        var userId = owner.UserId;
        return Zip(export.Http, $"Kumbu kept versions {now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.zip", [("", entries)], zone, export.Log, ct, lost: Missing,
            completed: () => export.Log.LogInformation("User {UserId} downloaded {Versions} kept versions of drives as a ZIP", userId, entries.Count));
    }

    /// <summary>What <see cref="MissingName"/> says of kept versions: how many don't open at all, and which couldn't be read to their end.</summary>
    internal static string KeptMissingText(int unreadable, IReadOnlyList<string> lost)
    {
        var text = new StringBuilder("Kumbu² couldn't read some of the kept versions, so this ZIP is without them, or has only a part of them: they were deleted while it was made, or changed or damaged outside Kumbu².\n\n");
        foreach (var name in lost) text.Append(name).Append('\n');
        if (unreadable > 0) text.Append(unreadable.ToString(CultureInfo.InvariantCulture)).Append(unreadable == 1 ? " version whose name doesn't open either\n" : " versions whose names don't open either\n");
        return text.ToString();
    }

    /// <summary>Below a first segment the ZIP leaves out: the drive as it was called, the file's folder, and its name with the time. A path no
    /// vault could have (a drive's names come from its server) is the version's id.</summary>
    private static VaultPath KeptPath(Drives.KeptVersionInfo v, TimeZoneInfo zone, HashSet<string> taken)
    {
        var slash = v.Path.LastIndexOf('/');
        var name = v.Path[(slash + 1)..];
        var dot = name.LastIndexOf('.');
        var (stem, extension) = dot > 0 ? (name[..dot], name[dot..]) : (name, "");
        var at = TimeZoneInfo.ConvertTime(new DateTimeOffset(v.At, TimeSpan.Zero), zone).ToString("yyyy-MM-dd HHmmss", CultureInfo.InvariantCulture);
        for (var n = 1; n < 100; n++)
        {
            if (VaultPath.TryParse($"/kept/{v.DriveName}{v.Path[..(slash + 1)]}{stem} ({at}{(n > 1 ? $" {n}" : "")}){extension}", out var path) && path.Segments.Count > 2 && taken.Add(path.Value)) return path;
        }

        return VaultPath.TryParse($"/kept/{v.Id}{(extension.All(c => char.IsAsciiLetterOrDigit(c) || c == '.') ? extension : "")}", out var plain) ? plain : throw new InvalidOperationException();
    }

    private sealed record ExportEntry(
        VaultPath Path, DateTime WrittenAt, string? Content, IAttachmentStore? Files, string? BlobId, Func<CancellationToken, Task<Stream>>? Source = null)
    {
        public bool IsNote => Content is not null;

        public static ExportEntry OfNote(VaultPath path, string content, DateTime writtenAt) => new(path, writtenAt, content, null, null);

        public static ExportEntry OfFile(VaultPath path, IAttachmentStore files, string blobId, DateTime writtenAt) => new(path, writtenAt, null, files, blobId);
    }

    /// <summary><paramref name="content"/>: the entries below each folder (the vault's name and a '/', or "" for none).</summary>
    /// <paramref name="completed"/>: run once the whole ZIP is out. <paramref name="missing"/>: the text of
    /// <see cref="MissingName"/>, written first, and its time. <paramref name="lost"/>: given, an entry that can't be read doesn't end the
    /// download; it makes the text of <see cref="MissingName"/>, written last, from the names of those (null: none is needed).
    private static IResult Zip(
        HttpContext http, string name, IReadOnlyList<(string Folder, IReadOnlyList<ExportEntry> Entries)> content, TimeZoneInfo zone, ILogger log, CancellationToken ct,
        Action? completed = null, (string Text, DateTime At)? missing = null, Func<IReadOnlyList<string>, string?>? lost = null)
    {
        var disposition = new ContentDispositionHeaderValue("attachment") { FileName = $"\"{AsciiName(name)}\"", FileNameStar = name };
        http.Response.Headers.ContentDisposition = disposition.ToString();
        return TypedResults.Stream(
            async body =>
            {
                await WriteAsync(body, content, zone, log, missing, lost, ct);
                completed?.Invoke();
            },
            "application/zip");
    }

    /// <summary>The time zone of that IANA (or Windows) id, or UTC.</summary>
    internal static TimeZoneInfo Zone(string? tz) =>
        !string.IsNullOrWhiteSpace(tz) && tz.Length <= 64 && TimeZoneInfo.TryFindSystemTimeZoneById(tz, out var zone) ? zone : TimeZoneInfo.Utc;

    /// <summary>Small notes are sent together, not one tiny write each; memory stays at one note or file plus this.</summary>
    private const int DrainAt = 64 * 1024;

    /// <summary>Straight to the response: entries are written as they come (data descriptors, no seeking), so an
    /// export never sits in memory as a whole. <see cref="ZipArchive"/> still writes some headers synchronously,
    /// which Kestrel refuses; they go into <see cref="Chunks"/> and reach the response asynchronously in pieces of
    /// about <see cref="DrainAt"/>.</summary>
    private static async Task WriteAsync(
        Stream body, IReadOnlyList<(string Folder, IReadOnlyList<ExportEntry> Entries)> content, TimeZoneInfo zone, ILogger log,
        (string Text, DateTime At)? missing, Func<IReadOnlyList<string>, string?>? lost, CancellationToken ct)
    {
        var chunks = new Chunks();
        var piece = new byte[DrainAt];
        // A ZIP entry's time has no zone: unpackers read it as their local time. So the reader's clock at the moment of
        // the write, each entry with its own offset (summer or winter time).
        DateTimeOffset Local(DateTime utc) => TimeZoneInfo.ConvertTime(new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc)), zone);
        // A null entry-name encoding: names are UTF-8 with the language flag set, so Bücher/Ü².md unpacks as such.
        var zip = await ZipArchive.CreateAsync(chunks, ZipArchiveMode.Create, leaveOpen: true, entryNameEncoding: null, ct);
        try
        {
            async Task WriteMissingAsync(string text, DateTime at)
            {
                var entry = zip.CreateEntry(MissingName, CompressionLevel.Optimal);
                entry.LastWriteTime = Local(at);
                await using var stream = await entry.OpenAsync(ct);
                await stream.WriteAsync(Encoding.UTF8.GetBytes(text), ct);
            }

            var unread = new List<string>();
            if (missing is var (text, at)) await WriteMissingAsync(text, at);

            foreach (var (folder, entries) in content)
            {
                if (folder.Length > 0) zip.CreateEntry(folder);
                foreach (var item in entries)
                {
                    // Opened before its entry exists; a file whose bytes don't open ends the download (OpenAsync).
                    var path = folder + string.Join('/', item.Path.Segments.Skip(1));
                    Stream? opened = null;
                    try
                    {
                        if (!item.IsNote) opened = await OpenAsync(item, log, ct);
                    }
                    catch (Exception e) when (lost is not null && (e is InvalidDataException or Drives.DriveKeysUnreadableException))
                    {
                        unread.Add(path);
                        continue;
                    }

                    using var bytes = opened;

                    // Vault paths: checked segments, never '.', '..' or empty, so no entry unpacks outside its folder.
                    // Formats that are compressed already (images, most PDFs) are only stored faster.
                    var entry = zip.CreateEntry(path, item.IsNote ? CompressionLevel.Optimal : CompressionLevel.Fastest);
                    entry.LastWriteTime = Local(item.WrittenAt);
                    await using (var stream = await entry.OpenAsync(ct))
                    {
                        if (bytes is null)
                        {
                            await stream.WriteAsync(Encoding.UTF8.GetBytes(item.Content!), ct);
                        }
                        else
                        {
                            // In pieces, drained as they fill: a 15 MB file never sits in the buffer as a whole.
                            try
                            {
                                int read;
                                while ((read = await bytes.ReadAsync(piece, ct)) > 0)
                                {
                                    await stream.WriteAsync(piece.AsMemory(0, read), ct);
                                    if (chunks.Buffered >= DrainAt) await chunks.DrainAsync(body, ct);
                                }
                            }
                            catch (InvalidDataException) when (lost is not null)
                            {
                                unread.Add(path);
                            }
                        }
                    }

                    if (chunks.Buffered >= DrainAt) await chunks.DrainAsync(body, ct);
                }
            }

            if (unread.Count > 0) log.LogError("{Count} kept versions in a ZIP don't open", unread.Count);
            if (lost?.Invoke(unread) is { } note) await WriteMissingAsync(note, DateTime.UtcNow);
        }
        finally
        {
            await zip.DisposeAsync();
        }

        await chunks.DrainAsync(body, ct);
    }

    /// <summary>
    /// A file's bytes. If they don't open (changed or damaged outside Kumbu², or gone), the download fails instead of
    /// arriving without the file: an error with the blob id (never a name) and an exception, which, once the response has
    /// begun, makes Kestrel reset it, so the browser shows a failed download, never a ZIP that looks complete. (A damaged
    /// note is never listed, so never exported, and counted in MISSING.txt; a file the export did list is one the user
    /// expects in it.)
    /// </summary>
    private static async Task<Stream> OpenAsync(ExportEntry file, ILogger log, CancellationToken ct)
    {
        try
        {
            if (file.Source is { } open) return await open(ct);
            if (await file.Files!.OpenBlobAsync(file.Path.Segments[0], file.BlobId!, ct) is { } bytes) return bytes;
        }
        catch (VaultUnavailableException e) when (e is not VaultBusyException)
        {
        }

        log.LogError("A ZIP download was cut off: the content of a file doesn't open (blob {BlobId})", file.BlobId);
        throw new InvalidOperationException("A file's content doesn't open; the ZIP download is cut off.");
    }

    /// <summary>A write-only, non-seekable buffer the ZIP writes into, emptied into the response by
    /// <see cref="DrainAsync"/>; it holds at most one note's entry, or one piece of a file's, beyond <see cref="DrainAt"/>.</summary>
    private sealed class Chunks : Stream
    {
        private readonly MemoryStream _buffer = new();

        public long Buffered => _buffer.Length;

        public async Task DrainAsync(Stream body, CancellationToken ct)
        {
            if (_buffer.Length == 0) return;
            await body.WriteAsync(_buffer.GetBuffer().AsMemory(0, (int)_buffer.Length), ct);
            await body.FlushAsync(ct);
            _buffer.SetLength(0);
        }

        public override bool CanRead => false;

        public override bool CanSeek => false;

        public override bool CanWrite => true;

        public override long Length => throw new NotSupportedException();

        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

        public override void Write(byte[] buffer, int offset, int count) => _buffer.Write(buffer, offset, count);

        public override void Write(ReadOnlySpan<byte> buffer) => _buffer.Write(buffer);

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        {
            _buffer.Write(buffer, offset, count);
            return Task.CompletedTask;
        }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            _buffer.Write(buffer.Span);
            return ValueTask.CompletedTask;
        }

        public override void Flush()
        {
        }

        public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();
    }

    /// <summary><c>Work 2026-10-26.zip</c> for one vault, <c>Kumbu² export 2026-10-26.zip</c> for several; the
    /// server's UTC date.</summary>
    internal static string ZipName(IReadOnlyList<string> vaults, DateTime utcNow)
    {
        var date = utcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return vaults.Count == 1 ? $"{vaults[0]} {date}.zip" : NeutralZipName(utcNow);
    }

    /// <summary><c>Kumbu² export 2026-10-26.zip</c>, the server's UTC date: the name of an export of several vaults, and
    /// of every ZIP of a discreet vault, which never names it. The download's URL still does, in the browser's list.</summary>
    internal static string NeutralZipName(DateTime utcNow) =>
        $"Kumbu² export {utcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.zip";

    /// <summary><c>Work checkpoint before-cleanup 2026-10-19.zip</c>: the day the checkpoint was made, on the reader's
    /// clock, so it matches the date the web app shows.</summary>
    internal static string CheckpointZipName(string vault, string name, DateTime createdAtUtc, TimeZoneInfo zone)
    {
        var made = TimeZoneInfo.ConvertTime(new DateTimeOffset(DateTime.SpecifyKind(createdAtUtc, DateTimeKind.Utc)), zone);
        return $"{vault} checkpoint {name} {made.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.zip";
    }

    /// <summary>The plain <c>filename</c> beside <c>filename*</c>, for clients that read only it: accents dropped
    /// (ü → u), other non-ASCII characters and quotes left out; <paramref name="fallback"/> in front of a name left with
    /// nothing before its extension.</summary>
    internal static string AsciiName(string name, string fallback = "export")
    {
        var ascii = new StringBuilder();
        foreach (var c in name.Normalize(NormalizationForm.FormD))
        {
            if (c is >= ' ' and <= '~' and not '"' and not '\\') ascii.Append(c);
        }

        var text = string.Join(' ', ascii.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries));
        return text.StartsWith('.') || text.Length == 0 ? fallback + text : text;
    }
}
