// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Sync;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A note's path from the root of the vault tree and its version, as <c>GET /api/notes</c> gives it; an
/// attachment's as <c>GET /api/files</c> does. <c>kind</c> (<c>note</c>, <c>image</c>, <c>pdf</c>, <c>file</c>, <c>text</c>
/// with <c>text=1</c>, or <c>folder</c> for a <c>.vaultkeep</c> that keeps its folder, version <c>e3b0c44298fc</c>) only
/// with <c>attachments=1</c>. <c>size</c>: an attachment's bytes, so a client that reads files whole can leave one
/// over its limit in Kumbu² without downloading it (files can be up to <c>Kumbu:Vaults:MaxFileBytes</c>).
/// <c>createdAt</c> and <c>writtenAt</c> (UTC), also only with <c>attachments=1</c>: when the file came into being and
/// was last written, as a query's <c>file.ctime</c> and <c>file.mtime</c> read them, so the offline copy's queries see
/// the server's times rather than when the file reached the device.</summary>
public sealed record VersionEntry(
    string Path, string Version, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Kind = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? Size = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? CreatedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? WrittenAt = null);

/// <summary>
/// A vault's versions (sync spec §5). <c>full</c>: every note of the vault is in <c>notes</c>; false only for an
/// answer to <c>since</c>, which holds the paths touched since <c>since</c> minus five minutes, with their current
/// version in <c>notes</c> or, when there is no note at the path now, in <c>deleted</c>. <c>cursor</c>: the server's
/// time before the answer was read, to send back as <c>since</c>. <c>state</c>: a hash over the whole vault's paths,
/// versions and damaged count, also the <c>ETag</c>. <c>damaged</c>: stored notes that don't open (their paths are
/// sealed with them, so they can't be listed; a touched path whose note doesn't open is in neither list). Both lists in path order.
/// <c>attachments</c>: true when asked with <c>attachments=1</c>; then <c>notes</c> lists attachments (folder markers among them) too, each entry
/// with its <c>kind</c>, an attachment with its <c>size</c> in bytes, and <c>state</c> and <c>deleted</c> cover them. Without it, the answer is what clients that
/// know no attachments have always had: no attachment path anywhere in it, and no <c>attachments</c> or <c>kind</c>.
/// </summary>
public sealed record VersionsView(
    bool Full, string Cursor, string State, int Damaged, IReadOnlyList<VersionEntry> Notes, IReadOnlyList<string> Deleted,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Attachments = null);

/// <summary>A ticket for one connection to <c>GET /api/ws</c>, until <c>expiresAt</c> (30 seconds).</summary>
public sealed record WsTicketView(string Ticket, DateTime ExpiresAt);

/// <summary>What the Obsidian plugin syncs against: the version list, and (with the hints) asking only for what changed.</summary>
public static class SyncApi
{
    /// <summary>A <c>since</c> answer reaches back this much further, for slack.</summary>
    public static readonly TimeSpan Overlap = TimeSpan.FromMinutes(5);

    /// <summary>An older cursor gets the full list: the trash keeps a deletion for 30 days.</summary>
    public static readonly TimeSpan MaxCursorAge = TimeSpan.FromDays(25);

    /// <summary>The id of the vault a sync client means by the name in its request; optional, the Obsidian plugin's key sends none.</summary>
    public const string VaultIdHeader = "Kumbu-Vault-Id";

    public static void MapSyncApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter);
        api.MapGet("/vaults/{vault}/versions", VersionsAsync).AddEndpointFilter(VaultIdFilter).Produces(StatusCodes.Status304NotModified).Errors(400, 401, 404, 409, 503);
        // Not a use of the session: a tab that reconnects its socket mustn't keep a session alive (collab design §13 L7).
        api.MapPost("/ws-ticket", TicketAsync).WithMetadata(BackgroundMetadata.Instance).Errors(401, 403, 503);
        api.MapDelete("/key", RevokeSelfAsync).Errors(401, 403);
        // The ticket is the credential: no cookie or header is involved, so neither the caller nor the Origin check applies.
        app.MapGet("/api/ws", SocketAsync).AllowAnonymous().Produces(StatusCodes.Status101SwitchingProtocols).Errors(400, 401);
    }

    /// <summary>
    /// API keys and web sessions (collab design §9.1); the dev token and connections don't sync. The ticket holds the
    /// caller's vaults as it opens them now, each under its name for it and at its level; a session also holds, for its
    /// vaults shared with it, the owner's label for her, for the owner's presence lines.
    /// </summary>
    private static async Task<Ok<WsTicketView>> TicketAsync(HttpContext http, RequestCaller caller, SyncTickets tickets, Memberships memberships, CancellationToken ct)
    {
        var subject = caller switch
        {
            { Kind: CallerKind.ApiKey, Credential: ApiKeyCredential key } => new Subject(SubjectKind.Key, key.KeyId, caller.User!.Id),
            { Kind: CallerKind.Session } when http.Request.Cookies.TryGetValue(CallerMiddleware.SessionCookie, out var secret) && Sessions.SubjectOf(secret) is { } id =>
                new Subject(SubjectKind.Session, id, caller.User!.Id),
            _ => throw new ApiException(StatusCodes.Status403Forbidden, "Only an API key or a web session gets a WebSocket ticket."),
        };

        var vaults = new List<TicketVault>();
        foreach (var access in await caller.OpenVaultsAsync(ct))
        {
            var label = subject.Kind == SubjectKind.Session && access.Membership is { } m ? (await memberships.NamesAsync(access.Vault, m.Id, ct)).FirstOrDefault()?.Label ?? "" : "";
            // A key is Obsidian's or an agent's, and a mount vault stays in her Kumbu²; only a session syncs it (the browser's offline copy).
            if (subject.Kind == SubjectKind.Key && VaultKinds.IsMount(access.Vault.Kind)) continue;
            vaults.Add(new TicketVault(access.Id, access.Name, access.Membership?.Id, access.Level) { Label = label });
        }

        // A ticket of a session that shows its discreet vaults holds them; its socket closes when they are hidden again.
        var revealed = subject.Kind == SubjectKind.Session && caller.Session is { Revealed: true };
        var (ticket, expiresAt) = tickets.Issue(new TicketGrant(subject, vaults)
        {
            Display = caller.User!.Display,
            Revealed = revealed,
            RevealUntil = revealed ? caller.Discreet?.ShownUntil : null,
        });
        return TypedResults.Ok(new WsTicketView(ticket, expiresAt));
    }

    /// <summary>
    /// The API key revokes itself: the plugin's Disconnect, so that a device given away or lost holds no key that still
    /// works. Any API key may, since it can only lose access by it; its sockets close at the hub's next check.
    /// </summary>
    private static async Task<NoContent> RevokeSelfAsync(RequestCaller caller, ApiKeys keys, CancellationToken ct)
    {
        if (caller.Kind != CallerKind.ApiKey || caller.Credential is not ApiKeyCredential key)
        {
            throw new ApiException(StatusCodes.Status403Forbidden, "Only an API key revokes itself here; a session revokes keys with DELETE /api/keys/{id}.");
        }

        // A key revoked meanwhile (by the user in the web app) is not found again: it is revoked either way.
        await keys.RevokeAsync(caller.User!, key.KeyId, ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// A request whose <see cref="VaultIdHeader"/> isn't the id of the vault it names (a vault's name, or a member's
    /// alias, can go to another vault while a device is away) is refused with 409 <c>vault-changed</c> before anything
    /// is read or written. A name that is no vault's is left to the endpoint's own 404.
    /// </summary>
    internal static async ValueTask<object?> VaultIdFilter(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (http.Features.Get<RequestCaller>() is { } caller)
        {
            var name = http.Request.RouteValues["vault"] is string vault
                ? ApiPaths.Parse(vault, null, note: false).Segments[0]
                : context.Arguments.OfType<MoveRequest>().FirstOrDefault() is { } move && VaultPath.TryParse(move.From, out var from) && !from.IsRoot ? from.Segments[0] : null;
            var open = name is null ? [] : await caller.OpenVaultsAsync(http.RequestAborted);
            var named = open.FirstOrDefault(v => v.Name == name);
            // Every key is refused a mount vault, so that one left free couldn't sync it either; a session is served (the
            // browser's offline copy). A move's target too: a key moves nothing into one.
            var to = context.Arguments.OfType<MoveRequest>().FirstOrDefault() is { } moved && VaultPath.TryParse(moved.To, out var target) && !target.IsRoot
                ? open.FirstOrDefault(v => v.Name == target.Segments[0])
                : null;
            if (caller.Kind == CallerKind.ApiKey && new[] { named, to }.FirstOrDefault(v => v is not null && VaultKinds.IsMount(v.Vault.Kind)) is { } mount)
            {
                throw new ApiException(StatusCodes.Status403Forbidden, Refusals.MountStays(mount.Vault.Kind), code: Refusals.MountVault);
            }

            if (http.Request.Headers[VaultIdHeader] is [{ } id] && named is not null && named.Id != id)
            {
                throw new ApiException(StatusCodes.Status409Conflict, $"'{name}' is the name of another vault now; read the vault list again.", code: "vault-changed");
            }
        }

        return await next(context);
    }

    /// <summary>The upgrade; 401 for an unknown, used or expired ticket. Hints go out until the socket closes.</summary>
    private static async Task<IResult> SocketAsync(HttpContext http, string? ticket, SyncTickets tickets, SyncHub hub)
    {
        if (!http.WebSockets.IsWebSocketRequest) return ApiErrors.Result(StatusCodes.Status400BadRequest, "This is a WebSocket; connect with an upgrade and a ticket from POST /api/ws-ticket.");
        // The subject is asked again: a key revoked or a session ended in the seconds since the ticket was made gets no socket.
        if (ticket is null || tickets.Take(ticket) is not { } grant || !await hub.IsAliveAsync(grant.Subject, http.RequestAborted))
        {
            return ApiErrors.Result(StatusCodes.Status401Unauthorized, "This ticket is not valid (any more); ask for a new one.");
        }

        using var socket = await http.WebSockets.AcceptWebSocketAsync();
        await hub.RunAsync(socket, grant, http.RequestAborted);
        return Results.Empty;
    }

    /// <summary><c>since</c>: a <c>cursor</c> of an earlier answer. Without it, <c>If-None-Match</c> with the last
    /// <c>state</c> answers 304 while nothing changed. <c>attachments=1</c>: attachments too (the Obsidian plugin
    /// 0.1.1 asks without it and would take every entry for a note). <c>text=1</c>: the text files of skill folders too,
    /// current and deleted; a client that doesn't know them would keep them as notes or attachments of a kind it lacks.</summary>
    private static async Task<Results<Ok<VersionsView>, StatusCodeHttpResult>> VersionsAsync(
        string vault, string? since, string? attachments, string? text, HttpContext http, EncryptedNoteStore store, VaultCatalog catalog, CancellationToken ct)
    {
        var withFiles = attachments is "1" or "true";
        var withText = withFiles && text is "1" or "true";
        var root = ApiPaths.Parse(vault, null, note: false);
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == root.Segments[0])
            ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        var unlocked = access.Vault;
        if (unlocked.Pending) throw VaultBusyException.Being();
        // The skills vault is never a member's alias: its own name and the caller's are one.
        var skillsVault = access.IsSkillsVault ? unlocked.Name : null;
        var now = catalog.Now;
        unlocked.Touch(now);

        // Taken before the snapshot: whatever commits after it is recorded at or after the cursor.
        var cursor = now.ToString("O", CultureInfo.InvariantCulture);
        var changedAt = unlocked.ChangedAt;
        // A file hidden from an agent (ADR 0148) is absent here too, in the full list and in what changed since.
        var notes = unlocked.Notes.Where(n => !store.HiddenIn(access, n.Key)).ToDictionary();
        var files = withFiles ? unlocked.Attachments.Where(a => (withText || !IsText(a.Key, skillsVault)) && !store.HiddenIn(access, a.Key)).ToDictionary() : [];
        // Damaged attachment records count only for a client that knows attachments: the plain answer stays today's.
        var damaged = withFiles ? unlocked.DamagedPathIds.Count : unlocked.DamagedNotes;
        // The working set holds the vault's own paths; the answer is in the caller's view (a member's alias).
        var state = State(notes.Values.Select(n => (access.ToCaller(n.Note.Path), n.Note.Version)).Concat(files.Values.Select(a => (access.ToCaller(a.Attachment.Path), a.Attachment.Version))), damaged);
        http.Response.Headers.ETag = $"\"{state}\"";
        var marker = withFiles ? true : (bool?)null;

        var from = Since(since, now, unlocked.Horizon);
        if (from is null)
        {
            if (since is null && EntityTags.NoneMatchNames(http.Request, new($"\"{state}\""))) return TypedResults.StatusCode(StatusCodes.Status304NotModified);
            var all = notes.Values.Select(n => Entry(access.ToCaller(n.Note.Path), n.Note, withFiles, skillsVault))
                .Concat(files.Values.Select(a => Entry(access.ToCaller(a.Attachment.Path), a.Attachment, withFiles, skillsVault)))
                .OrderBy(e => e.Path, TextOrder.Default)
                .ToList();
            return TypedResults.Ok(new VersionsView(true, cursor, state, damaged, all, [], marker));
        }

        // Attachments' writes, moves and removals are logged with the notes'; a client that knows no attachments
        // must never see their paths, least of all in deleted, which would trash its copy of a file it keeps.
        var touched = changedAt.Where(c => c.Value >= from && (withFiles || c.Key.IsNote) && (withText || !IsText(c.Key, skillsVault)) && !store.HiddenIn(access, c.Key)).Select(c => c.Key).OrderBy(p => p.Value, TextOrder.Default).ToList();
        var listed = new List<VersionEntry>();
        var deleted = new List<string>();
        foreach (var path in touched)
        {
            if (notes.TryGetValue(path, out var entry)) listed.Add(Entry(access.ToCaller(path), entry.Note, withFiles, skillsVault));
            else if (files.TryGetValue(path, out var file)) listed.Add(Entry(access.ToCaller(path), file.Attachment, withFiles, skillsVault));
            // A note that doesn't open isn't gone: the client mustn't trash its copy. It is counted in damaged.
            else if (!unlocked.IsDamaged(path)) deleted.Add(access.ToCaller(path).Value);
        }

        return TypedResults.Ok(new VersionsView(false, cursor, state, damaged, listed, deleted, marker));
    }

    /// <summary>Whether the path, current or gone, is one a skill folder keeps as text; <paramref name="skillsVault"/> as for <see cref="AttachmentFormat.ForPath"/>.</summary>
    private static bool IsText(VaultPath path, string? skillsVault) => AttachmentFormat.ForPath(path, skillsVault)?.Kind == AttachmentKind.Text;

    // The kind and the times only for a client that knows attachments: the plain answer stays what it has always been.
    private static VersionEntry Entry(VaultPath path, StoredNote note, bool withFiles, string? skillsVault) =>
        withFiles
            ? new(path.Value, note.Version, AttachmentFormat.KindOf(path.Value, skillsVault), null, Utc(NoteCreation.Of(note).At), Utc(note.LastWriteAt))
            : new(path.Value, note.Version);

    private static VersionEntry Entry(VaultPath path, StoredAttachment file, bool withFiles, string? skillsVault) =>
        withFiles
            ? new(path.Value, file.Version, AttachmentFormat.KindOf(path.Value, skillsVault), file.Current.Size, Utc(NoteCreation.Of(file)), Utc(file.LastWriteAt))
            : new(path.Value, file.Version, null, file.Current.Size);

    private static DateTime Utc(DateTime at) => DateTime.SpecifyKind(at, DateTimeKind.Utc);

    /// <summary>
    /// Where a <c>since</c> answer starts, or null for the full list: no cursor, one that doesn't parse, one in the
    /// future or older than <see cref="MaxCursorAge"/>, or one from before <paramref name="horizon"/>, which this
    /// process can't answer for.
    /// </summary>
    private static DateTime? Since(string? since, DateTime now, DateTime horizon)
    {
        if (string.IsNullOrEmpty(since) || !DateTime.TryParse(since, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var cursor)) return null;
        if (cursor.Kind != DateTimeKind.Utc) return null;
        if (cursor > now || now - cursor > MaxCursorAge || cursor < horizon) return null;
        return cursor - Overlap;
    }

    /// <summary>The first 16 hex characters of SHA-256 over "path\tversion\n" per note (and attachment, when listed) in
    /// ordinal order, then "damaged\tn\n".</summary>
    private static string State(IEnumerable<(VaultPath Path, string Version)> entries, int damaged)
    {
        var text = new StringBuilder();
        foreach (var (path, version) in entries.OrderBy(e => e.Path.Value, StringComparer.Ordinal)) text.Append(path.Value).Append('\t').Append(version).Append('\n');
        text.Append("damaged\t").Append(damaged.ToString(CultureInfo.InvariantCulture)).Append('\n');
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text.ToString())))[..16];
    }
}
