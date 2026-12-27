// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Search;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Api;

/// <summary>A drive's server as typed: its WebDAV <c>address</c> (https), the <c>username</c> and an app <c>password</c>.</summary>
public sealed record ConnectDriveRequest(string? Address, string? Username, string? Password)
{
    public override string ToString() => $"ConnectDriveRequest {{ Address = {Address}, Username = {Username} }}";
}

/// <summary>A probed server: the <c>connection</c> the picker browses through and the drive is added with (its session's,
/// for 15 minutes), the <c>server</c>'s address as Kumbu² uses it, and the <c>name</c> a drive defaults to, its host.</summary>
public sealed record DriveConnectionView(string Connection, string Server, string Name);

/// <summary>A folder or file on a drive's server: <c>path</c> relative to the drive's address; a file's <c>size</c>; a
/// folder's <c>folderSize</c> where the server tells it without a walk (null: the picker shows "–"); <c>hasChildren</c>:
/// a folder that may hold something (false only where the server says it holds 0 bytes); <c>picked</c>: in or below a
/// folder the drive picked (never for a connection, where nothing is picked yet).</summary>
public sealed record DriveEntryView(string Name, string Path, bool Folder, long? Size, long? FolderSize, bool HasChildren, bool Picked);

/// <summary>A folder's files and the ones Kumbu² would index (§4.2), counted to at most <see cref="DrivesApi.MaxCount"/>
/// files and <see cref="DrivesApi.MaxWalk"/> folders; <c>capped</c>: the count stopped at either, so <c>files</c> is a floor ("10,000+", or
/// fewer files and "n+" where the folders ran out first). <c>bytes</c>: the sizes of the files counted, summed, for a
/// server that tells no folder size (§3.3: "–" until the walk has summed it); a floor too where <c>capped</c>.</summary>
public sealed record DriveCountView(int Files, int Indexable, bool Capped, long Bytes);

/// <summary>A drive from a <c>connection</c>: its <c>name</c> (the vault's; left out, the server's host) and the folders it
/// <c>picks</c>, 1 to <see cref="DrivesApi.MaxPicks"/>.</summary>
public sealed record CreateDriveRequest(string? Connection, string? Name, IReadOnlyList<string?>? Picks);

public sealed record DrivePicksRequest(IReadOnlyList<string?>? Picks);

public sealed record DrivePasswordRequest(string? Password)
{
    public override string ToString() => "DrivePasswordRequest { }";
}

/// <summary>A drive's settings as its owner sees them: the password only by its last four characters (<c>passwordEnd</c>,
/// none for a password shorter than <see cref="DrivesApi.MinPasswordWithEnd"/>), the files <c>indexed</c>, what the drive
/// takes of her storage (<c>indexBytes</c>), and its <c>status</c>: <c>ok</c>, <c>unauthorised</c> (the server refused the password) or
/// <c>out-of-space</c> (indexing stopped at her limit); <c>signedInWithNextcloud</c>: its password came from a sign-in (§3.4);
/// <c>missing</c>: picks the last check didn't find on the server ("The folder /X isn't on the server any more."), still
/// picked so she can untick them; <c>indexing</c>: the index run under way, files <c>done</c> of <c>total</c> (none: no run);
/// <c>writing</c>: whether Kumbu² may change files on it; <c>agentsRead</c>: whether her agents may read it (ADR 0227).</summary>
public sealed record DriveView(
    string Address, string Username, string? PasswordEnd, IReadOnlyList<string> Picks, int Indexed, long IndexBytes, string Status, bool SignedInWithNextcloud,
    IReadOnlyList<string> Missing, DriveProgress? Indexing, DriveWritingView Writing, bool AgentsRead);

/// <summary>Whether Kumbu² may change files on a drive (writing to drives design §6): <c>available</c>, the admin's switch;
/// <c>allowed</c>, the owner's; the last check of the server's conditions, <c>checkedAt</c> and why it <c>failed</c> (a sentence); and
/// <c>left</c>, test files a check may have left on the server.</summary>
public sealed record DriveWritingView(bool Available, bool Allowed, DateTimeOffset? CheckedAt, string? Failed, IReadOnlyList<string> Left);

public sealed record DriveWritingRequest(bool? Allow);

public sealed record DriveAgentsRequest(bool? Allow);

/// <summary>The Nextcloud instance to sign in to, as typed (https, a sub-path allowed).</summary>
public sealed record NextcloudSignInRequest(string? Address);

/// <summary>A sign-in started: the <c>flow</c> to poll and cancel, and the <c>loginUrl</c> the browser opens. Nothing else
/// of the flow leaves the server.</summary>
public sealed record NextcloudSignInView(string Flow, string LoginUrl);

/// <summary>A sign-in's state: <c>waiting</c>, or <c>signed-in</c> with the <c>connection</c> the picker goes on with (none
/// where it signed a drive in again), the drive's <c>server</c> address, the <c>name</c> (the host, or the drive's) and the
/// <c>username</c> it signs in with.</summary>
public sealed record NextcloudPollView(string State, string? Connection = null, string? Server = null, string? Name = null, string? Username = null);

/// <summary>Whether her admin <c>allowed</c> her drives (§3.1): the web app offers "Add a drive" only then.</summary>
public sealed record DrivesAccountView(bool Allowed);

/// <summary>A removed drive: whether its app password from a sign-in was <c>revoked</c> on the server (false for a password
/// she typed, which stays hers, and where the server couldn't be reached).</summary>
public sealed record DriveRemovalView(bool Revoked);

/// <summary>What the index of a drive file takes, about: the prototype's figure, for the picker's estimate against the
/// owner's storage limit (§4.4).</summary>
public static class DriveEstimate
{
    public const long BytesPerFile = 30_000;
}

/// <summary>
/// The web app's way to add, change and look at drives (the WebDAV drives design §3, §4.4): connect to a server (a probe),
/// browse and count its folders for the picker, add the drive, change its folders or its password, read its settings.
/// Removing one is the vault's deletion (§8). Sessions only, as <see cref="WikipediaApi"/>: a drive is a view through her
/// credentials, which no key or connection handles. Where the admin doesn't allow her drives, connecting, picking and
/// adding are refused (403); a drive she has stays readable and its password can be replaced. Nextcloud's sign-in
/// (§3.4) runs here too: the server holds the flow (<see cref="PendingConnections"/>), the browser the login URL only.
/// </summary>
public static class DrivesApi
{
    public const int MaxCount = 10_000, MaxWalk = 1_000, MaxPicks = 100, MaxPath = 1024, MaxAddress = 2048, MaxUsername = 256, MaxPassword = 1024;

    /// <summary>The shortest password whose last four characters the settings show: an app password is longer (Nextcloud's
    /// have 29 or 72), while a shorter one may be the account's own password, typed in its place, of which none is shown.</summary>
    public const int MinPasswordWithEnd = 24;

    public static void MapDrivesApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(DriveRefusals).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapGet("/account/drives", AccountAsync).Errors(401, 403);
        api.MapPost("/drives/connect", ConnectAsync).Errors(400, 401, 403, 429, 502);
        api.MapGet("/drives/browse", BrowseAsync).Errors(400, 401, 403, 404, 429, 502);
        api.MapGet("/drives/count", CountAsync).Errors(400, 401, 403, 404, 429, 502);
        api.MapPost("/drives", CreateAsync).Errors(400, 401, 403, 404, 409, 413, 429, 502);
        // A drive's own routes have a segment after its name, so no name (browse, count, connect, nextcloud) meets a
        // literal route of the same method and length.
        api.MapGet("/drives/{vault}/settings", SettingsAsync).Errors(401, 403, 404);
        api.MapPut("/drives/{vault}/picks", SetPicksAsync).Errors(400, 401, 403, 404, 409, 413, 429, 502);
        api.MapPut("/drives/{vault}/password", SetPasswordAsync).Errors(400, 401, 403, 404, 409, 429, 502);
        api.MapPut("/drives/{vault}/writing", SetWritingAsync).Errors(400, 401, 403, 404, 429, 502);
        api.MapPut("/drives/{vault}/agents", SetAgentsAsync).Errors(400, 401, 403, 404);
        api.MapPost("/drives/nextcloud", StartSignInAsync).Errors(400, 401, 403, 429, 502);
        api.MapPost("/drives/nextcloud/{flow}/poll", PollSignInAsync).Errors(400, 401, 403, 404, 502);
        api.MapDelete("/drives/nextcloud/{flow}", CancelSignInAsync).Errors(401, 403, 404);
        api.MapPost("/drives/{vault}/nextcloud", SignInAgainAsync).Errors(400, 401, 403, 404, 429, 502);
    }

    /// <summary>What a person can change about a refusal (the password, the address, the admin's networks, the server's
    /// certificate) is hers to fix: 400 with its code. A server that can't be reached stays 502 (<see cref="ApiErrors.Filter"/>).
    /// Never 401, which the web app takes for her session's end.</summary>
    internal static async ValueTask<object?> DriveRefusals(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (DriveException e) when (e.Code is DriveException.Unauthorised or DriveException.NotWebDav or DriveException.Redirect
            or DriveException.PrivateAddress or DriveException.Certificate or DriveException.ForeignOrigin or DriveException.NotNextcloud)
        {
            throw new ApiException(StatusCodes.Status400BadRequest, e.Message, code: e.Code);
        }
    }

    /// <summary>A request that reaches a drive's server: at most <see cref="AccountLimits.DriveRequestsPerUser"/> a minute
    /// and <see cref="DriveCalls.PerPerson"/> at once per person, folder counts <see cref="DriveCalls.CountsPerPerson"/> at
    /// once besides (429 past either). The turn is disposed of when the request is done.</summary>
    internal static async Task<IDisposable> ReachAsync(RequestCaller caller, AccountLimits limits, DriveCalls calls, CancellationToken ct, bool count = false)
    {
        var person = caller.User!.Id;
        if (limits.DriveRequest(person) is { } retryAfter)
        {
            throw ApiErrors.TooMany(retryAfter, $"You've asked drive servers {AccountLimits.DriveRequestsPerUser} times in the last minute; try again in a minute.");
        }

        return await calls.EnterAsync(person, count, ct)
            ?? throw ApiErrors.TooMany(BusyRetryAfter, count
                ? $"{DriveCalls.CountsPerPerson} of your folder counts are still running; try again when one has finished."
                : $"{DriveCalls.PerPerson} of your requests to drive servers are still running; try again when one has finished.");
    }

    private static readonly TimeSpan BusyRetryAfter = TimeSpan.FromSeconds(10);

    private static async Task RequireAllowedAsync(RequestCaller caller, MountPolicy mounts, CancellationToken ct)
    {
        if (!await mounts.AllowedAsync(caller.User!.Id, VaultKinds.WebDav, ct)) throw new ApiException(StatusCodes.Status403Forbidden, "Your admin doesn't allow drives.");
    }

    private static string Required(string? value, string name, int max)
    {
        if (string.IsNullOrEmpty(value)) throw ApiErrors.BadRequest($"Give '{name}'.");
        if (value.Length > max) throw ApiErrors.BadRequest($"'{name}' is at most {max} characters.");
        return value;
    }

    /// <summary>A folder on the server as the client takes it: from <c>/</c>, no name <c>.</c>, <c>..</c> or with a
    /// backslash or control character, without empty names or a trailing slash.</summary>
    private static string Folder(string? given, string name)
    {
        var refused = ApiErrors.BadRequest($"'{name}' is a folder on the server, starting with /.");
        if (string.IsNullOrEmpty(given) || given.Length > MaxPath || !given.StartsWith('/')) throw refused;
        var names = given.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (names.Any(n => n is "." or ".." || n.Contains('\\') || n.Any(char.IsControl))) throw refused;
        return "/" + string.Join('/', names);
    }

    /// <summary>1 to <see cref="MaxPicks"/> folders, in order, each once; one inside another picked folder is taken with it.</summary>
    private static List<string> Picks(IReadOnlyList<string?>? given)
    {
        if (given is not { Count: > 0 }) throw ApiErrors.BadRequest("Pick at least one folder.");
        if (given.Count > MaxPicks) throw ApiErrors.BadRequest($"Pick at most {MaxPicks} folders.");
        var picks = given.Select(g => Folder(g, "picks")).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        return [.. picks.Where(p => !picks.Any(o => o != p && Under(p, o)))];
    }

    /// <summary>Whether <paramref name="path"/> is <paramref name="folder"/> or below it.</summary>
    private static bool Under(string path, string folder) =>
        folder == "/" || path == folder || path.StartsWith(folder + "/", StringComparison.Ordinal);

    private static string Session(HttpContext http) =>
        http.Request.Cookies.TryGetValue(CallerMiddleware.SessionCookie, out var secret) && Sessions.SubjectOf(secret) is { } subject
            ? subject
            : throw new ApiException(StatusCodes.Status401Unauthorized, "Sign in again.");

    private static PendingConnections.Pending Connection(string? id, HttpContext http, PendingConnections pending) =>
        pending.Get(Session(http), id) ?? throw ApiErrors.NotFound("This connection has ended. Connect to the server again.");

    /// <summary>Her own drive by her name for it; 404 for any other vault.</summary>
    internal static async Task<UnlockedVault> DriveAsync(string? name, RequestCaller caller, CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == name && a.IsOwner && a.Vault.Kind == VaultKinds.WebDav)?.Vault
            ?? throw ApiErrors.NotFound($"You have no drive named '{name}'.");

    /// <summary>The server to browse or count: a pending connection's, or her drive's, with the folders it picked.</summary>
    private static async Task<(Uri Address, DriveCredentials Credentials, IReadOnlyList<string> Picks)> TargetAsync(
        string? connection, string? vault, HttpContext http, RequestCaller caller, PendingConnections pending, DriveStore drives, CancellationToken ct)
    {
        if ((connection is null) == (vault is null)) throw ApiErrors.BadRequest("Give 'connection' or 'vault'.");
        if (connection is not null)
        {
            var c = Connection(connection, http, pending);
            return (c.Address, c.Credentials, []);
        }

        var s = await drives.SettingsAsync(await DriveAsync(vault, caller, ct), ct);
        return (s.Address, new DriveCredentials(s.Username, s.Password), s.Picks);
    }

    private static async Task<Ok<DrivesAccountView>> AccountAsync(RequestCaller caller, MountPolicy mounts, CancellationToken ct) =>
        TypedResults.Ok(new DrivesAccountView(await mounts.AllowedAsync(caller.User!.Id, VaultKinds.WebDav, ct)));

    private static async Task<Ok<DriveConnectionView>> ConnectAsync(
        ConnectDriveRequest body, HttpContext http, RequestCaller caller, MountPolicy mounts, PendingConnections pending, WebDavClient client, AccountLimits limits,
        DriveCalls calls, CancellationToken ct)
    {
        await RequireAllowedAsync(caller, mounts, ct);
        if (!DriveAddress.TryParse(Required(body.Address, "address", MaxAddress), out var address, out var error)) throw ApiErrors.BadRequest(error!);
        var username = Required(body.Username, "username", MaxUsername);
        if (username.Contains(':')) throw ApiErrors.BadRequest("A username can't contain a colon (:).");
        var credentials = new DriveCredentials(username, Required(body.Password, "password", MaxPassword));
        using var turn = await ReachAsync(caller, limits, calls, ct);
        await client.ProbeAsync(address, credentials, ct);
        return TypedResults.Ok(new DriveConnectionView(pending.Add(Session(http), address, credentials), address.AbsoluteUri, address.Host));
    }

    private static async Task<Ok<IReadOnlyList<DriveEntryView>>> BrowseAsync(
        string? connection, string? vault, string? folder, HttpContext http, RequestCaller caller, MountPolicy mounts, PendingConnections pending, DriveStore drives,
        WebDavClient client, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        var path = Folder(folder ?? "/", "folder");
        await RequireAllowedAsync(caller, mounts, ct);
        var (address, credentials, picks) = await TargetAsync(connection, vault, http, caller, pending, drives, ct);
        using var turn = await ReachAsync(caller, limits, calls, ct);
        var entries = await client.ListAsync(address, credentials, path, ct);
        return TypedResults.Ok<IReadOnlyList<DriveEntryView>>([.. entries
            .OrderBy(e => !e.IsFolder).ThenBy(e => NameOf(e.Path), StringComparer.OrdinalIgnoreCase)
            .Select(e => new DriveEntryView(NameOf(e.Path), e.Path, e.IsFolder, e.Size, e.FolderSize, e.IsFolder && e.FolderSize != 0, picks.Any(p => Under(e.Path, p))))]);
    }

    private static string NameOf(string path) => path[(path.LastIndexOf('/') + 1)..];

    private static async Task<Ok<DriveCountView>> CountAsync(
        string? connection, string? vault, string? folder, HttpContext http, RequestCaller caller, MountPolicy mounts, PendingConnections pending, DriveStore drives,
        WebDavClient client, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        var path = Folder(folder, "folder");
        await RequireAllowedAsync(caller, mounts, ct);
        var (address, credentials, _) = await TargetAsync(connection, vault, http, caller, pending, drives, ct);
        using var turn = await ReachAsync(caller, limits, calls, ct, count: true);
        return TypedResults.Ok(await WalkAsync(client, address, credentials, path, ct));
    }

    /// <summary>What a walk has counted, and its budget: at most <see cref="MaxCount"/> files and <see cref="MaxWalk"/>
    /// folders in all, however many folders it walks.</summary>
    private sealed class Walk
    {
        public int Files, Indexable, Folders;

        public long Bytes;
    }

    /// <summary>The folder's files into <paramref name="walk"/>, by Depth-1 requests (never <c>Depth: infinity</c>, §5);
    /// true where it stopped early: the budget is spent, or <paramref name="enough"/> says so.</summary>
    private static async Task<bool> WalkAsync(
        WebDavClient client, Uri address, DriveCredentials credentials, string folder, Walk walk, Func<bool> enough, CancellationToken ct)
    {
        var folders = new Queue<string>([folder]);
        while (folders.TryDequeue(out var next))
        {
            if (walk.Folders == MaxWalk || enough()) return true;
            walk.Folders++;
            foreach (var entry in await client.ListAsync(address, credentials, next, ct))
            {
                if (entry.IsFolder)
                {
                    folders.Enqueue(entry.Path);
                    continue;
                }

                if (walk.Files == MaxCount) return true;
                walk.Files++;
                walk.Bytes += entry.Size ?? 0;
                if (DriveFile.IsIndexable(entry.Path)) walk.Indexable++;
            }
        }

        return false;
    }

    /// <summary>A folder's count for the picker; <c>capped</c> where the walk stopped at <see cref="MaxCount"/> files or
    /// <see cref="MaxWalk"/> folders (then with fewer files: the picker shows "n+").</summary>
    private static async Task<DriveCountView> WalkAsync(WebDavClient client, Uri address, DriveCredentials credentials, string folder, CancellationToken ct)
    {
        var walk = new Walk();
        var capped = await WalkAsync(client, address, credentials, folder, walk, () => false, ct);
        return new DriveCountView(walk.Files, walk.Indexable, capped, walk.Bytes);
    }

    /// <summary>Each pick a folder on the server, by one Depth-1 request per distinct parent: a pick that isn't is refused
    /// with a sentence (400), not the 404 of a file gone.</summary>
    private static async Task RequireFoldersAsync(WebDavClient client, Uri address, DriveCredentials credentials, IReadOnlyList<string> picks, CancellationToken ct)
    {
        foreach (var group in picks.Where(p => p != "/").GroupBy(p => p[..Math.Max(1, p.LastIndexOf('/'))], StringComparer.Ordinal))
        {
            IReadOnlyList<DavEntry> entries;
            try
            {
                entries = await client.ListAsync(address, credentials, group.Key, ct);
            }
            catch (DriveException e) when (e.Code == DriveException.Gone)
            {
                entries = [];
            }

            if (group.FirstOrDefault(p => !entries.Any(e => e.IsFolder && e.Path == p)) is { } missing)
            {
                throw new ApiException(StatusCodes.Status400BadRequest, $"The folder {missing} isn't on the server any more.", code: DriveException.Gone);
            }
        }
    }

    /// <summary>
    /// The index the folders would take by the estimate, refused (413) where it doesn't fit her limit beside what she has.
    /// Without a limit nothing is walked. With one, her figure is counted now (a drive is added rarely and must not pass
    /// the limit by a stale count), and one walk over all the folders shares one budget and stops as soon as the estimate
    /// passes the limit. A walk that spent its budget counts what it saw: the indexer stops at the limit anyway (§4.4).
    /// </summary>
    private static async Task RequireSpaceAsync(
        WebDavClient client, Uri address, DriveCredentials credentials, IReadOnlyList<string> folders, StorageQuota quota, string userId, CancellationToken ct)
    {
        if (folders.Count == 0 || await quota.LimitAsync(userId, ct) is not { } limit) return;
        var room = limit - (await quota.FigureAsync(userId, ct)).Used;
        var walk = new Walk();
        bool Over() => walk.Indexable * DriveEstimate.BytesPerFile > room;
        foreach (var folder in folders)
        {
            if (await WalkAsync(client, address, credentials, folder, walk, Over, ct)) break;
        }

        if (Over()) throw new ApiException(StatusCodes.Status413PayloadTooLarge, QuotaExceededException.Sentence, code: Refusals.Quota);
    }

    private static async Task<Created<VaultView>> CreateAsync(
        CreateDriveRequest body, HttpContext http, RequestCaller caller, MountPolicy mounts, PendingConnections pending, VaultCatalog catalog, DriveStore drives,
        WebDavClient client, StorageQuota quota, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        await RequireAllowedAsync(caller, mounts, ct);
        var picks = Picks(body.Picks);
        var connection = Connection(body.Connection, http, pending);
        var name = VaultNames.Check(body.Name ?? connection.Address.Host);

        // One drive per address (§3.2). Read, then create: two adds at once could both pass, and the cost is a second drive.
        foreach (var access in (await caller.OpenVaultsAsync(ct)).Where(a => a.IsOwner && a.Vault.Kind == VaultKinds.WebDav))
        {
            if ((await drives.SettingsAsync(access.Vault, ct)).Address == connection.Address)
            {
                throw new ApiException(StatusCodes.Status409Conflict, $"You have a drive on this address already: {access.Name}.");
            }
        }

        using (await ReachAsync(caller, limits, calls, ct))
        {
            await RequireFoldersAsync(client, connection.Address, connection.Credentials, picks, ct);
            await RequireSpaceAsync(client, connection.Address, connection.Credentials, picks, quota, caller.User!.Id, ct);
        }

        UnlockedVault created;
        try
        {
            created = await catalog.CreateForUserAsync(name, caller.User!.Id, caller.UserKey!, ct, caller.CredentialReadAt, kind: VaultKinds.WebDav);
        }
        catch (VaultNameTakenException)
        {
            if (await HiddenNames.ClashesWithHiddenAsync(caller, name, ct)) throw HiddenNames.Refusal();
            throw;
        }

        try
        {
            await drives.SaveSettingsAsync(created, new DriveSettings(
                connection.Address, connection.Credentials.Username, connection.Credentials.Password, picks, null, DriveStatus.Ok, connection.SignedInWithNextcloud), ct);
        }
        catch
        {
            // A drive without its settings couldn't connect: it goes again.
            await catalog.DeleteVaultsAsync([created.Id], (_, _) => Task.CompletedTask, CancellationToken.None);
            throw;
        }

        pending.Remove(body.Connection!);
        return TypedResults.Created($"/api/vaults/{Uri.EscapeDataString(name)}/tree",
            new VaultView(created.Id, name, 0, created.EmbeddingProvider, Pending: false, CanWrite: false, Members: 0, Kind: VaultKinds.WebDav, AgentsRead: false));
    }

    private static async Task<Ok<DriveView>> SettingsAsync(string vault, RequestCaller caller, DriveStore drives, Admin admin, DriveIndexer indexer, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var v = await DriveAsync(vault, caller, ct);
        return TypedResults.Ok(await ViewAsync(v, await drives.SettingsAsync(v, ct), admin, indexer, options, ct));
    }

    /// <summary>
    /// The drive's folders anew (§3.3): folders added must fit her storage by the estimate and are indexed from the next
    /// check, which lists the drive from scratch; what the folders taken away had in the index (listing, link targets,
    /// embeddings) goes at once.
    /// </summary>
    private static async Task<Ok<DriveView>> SetPicksAsync(
        string vault, DrivePicksRequest body, RequestCaller caller, MountPolicy mounts, DriveStore drives, WebDavClient client, StorageQuota quota, SearchIndex index,
        Admin admin, DriveIndexer indexer, IOptions<KumbuOptions> options, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        var picks = Picks(body.Picks);
        await RequireAllowedAsync(caller, mounts, ct);
        var v = await DriveAsync(vault, caller, ct);
        var settings = await drives.SettingsAsync(v, ct);
        var added = picks.Where(p => !settings.Picks.Any(o => Under(p, o))).ToList();
        var credentials = new DriveCredentials(settings.Username, settings.Password);
        if (added.Count > 0)
        {
            using var turn = await ReachAsync(caller, limits, calls, ct);
            await RequireFoldersAsync(client, settings.Address, credentials, added, ct);
            await RequireSpaceAsync(client, settings.Address, credentials, added, quota, caller.User!.Id, ct);
        }

        var changed = await drives.ChangeSettingsAsync(v, now => now.Picks.SequenceEqual(settings.Picks, StringComparer.Ordinal)
            ? now with { Picks = picks, SyncToken = added.Count > 0 ? null : now.SyncToken }
            : throw new ApiException(StatusCodes.Status409Conflict, "This drive's folders were changed meanwhile. Look at them again."), ct);
        await DropUnpickedAsync(v, picks, drives, index, ct);
        return TypedResults.Ok(await ViewAsync(v, changed, admin, indexer, options, ct));
    }

    private static async Task DropUnpickedAsync(UnlockedVault v, IReadOnlyList<string> picks, DriveStore drives, SearchIndex index, CancellationToken ct)
    {
        // A vault path below the drive's name is the server's path below its address.
        static string OnServer(VaultPath p) => p.Value.Length == p.Vault!.Length + 1 ? "/" : p.Value[(p.Vault.Length + 1)..];
        bool Kept(VaultPath p) => picks.Any(pick => Under(OnServer(p), pick));

        await drives.SaveListingAsync(v, listing =>
        {
            var files = listing.Files.Where(f => picks.Any(pick => Under(f.Value.Path, pick))).ToImmutableDictionary();
            // The folders that lead to a pick stay with those below one.
            var folders = listing.Folders.Where(f => picks.Any(pick => Under(OnServer(f), pick) || Under(pick, OnServer(f)))).ToImmutableHashSet();
            return files.Count != listing.Files.Count || folders.Count != listing.Folders.Count ? new DriveListing(files, folders) : listing;
        }, ct);
        foreach (var p in v.Drive!.Links.Keys.Where(p => !Kept(p)).ToList()) await drives.SaveLinksAsync(v, p, null, ct);
        await index.ForgetAsync(v, [.. v.Embeddings.Keys.Where(p => !Kept(p))], ct);
    }

    /// <summary>A new password, used only once the server took it (a probe); a drive the server refused before is fine again.
    /// One she types is hers: an app password a sign-in made before is revoked, best effort.</summary>
    private static async Task<Ok<DriveView>> SetPasswordAsync(
        string vault, DrivePasswordRequest body, RequestCaller caller, DriveStore drives, WebDavClient client, NextcloudLogin login, Admin admin, DriveIndexer indexer,
        IOptions<KumbuOptions> options, AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        var password = Required(body.Password, "password", MaxPassword);
        var v = await DriveAsync(vault, caller, ct);
        var settings = await drives.SettingsAsync(v, ct);
        using (await ReachAsync(caller, limits, calls, ct))
        {
            await client.ProbeAsync(settings.Address, new DriveCredentials(settings.Username, password), ct);
        }

        var replaced = settings;
        var changed = await drives.ChangeSettingsAsync(v, now =>
        {
            if (now.Username != settings.Username) throw new ApiException(StatusCodes.Status409Conflict, "Someone signed in to this drive meanwhile. Look at its settings again.");
            replaced = now;
            return now with { Password = password, Status = now.Status == DriveStatus.Unauthorised ? DriveStatus.Ok : now.Status, SignedInWithNextcloud = false };
        }, ct);
        await RevokeReplacedAsync(replaced, password, login);
        return TypedResults.Ok(await ViewAsync(v, changed, admin, indexer, options, ct));
    }

    /// <summary>Lets Kumbu² change files on the drive, after a check of the server that makes a test file for a moment, or stops
    /// it at once. A failed check is no error: the view says what failed, and the drive stays read-only.</summary>
    private static async Task<Ok<DriveView>> SetWritingAsync(
        string vault, DriveWritingRequest body, RequestCaller caller, DriveStore drives, DriveWriter writer, Admin admin, DriveIndexer indexer, IOptions<KumbuOptions> options,
        AccountLimits limits, DriveCalls calls, CancellationToken ct)
    {
        if (body.Allow is not { } allow) throw ApiErrors.BadRequest("Give 'allow'.");
        var v = await DriveAsync(vault, caller, ct);
        var owner = new DriveOwner(caller.User!.Id, caller.UserKey!);
        if (allow)
        {
            using var turn = await ReachAsync(caller, limits, calls, ct);
            await writer.AllowAsync(v, owner, true, ct);
        }
        else
        {
            await writer.AllowAsync(v, owner, false, ct);
        }

        return TypedResults.Ok(await ViewAsync(v, await drives.SettingsAsync(v, ct), admin, indexer, options, ct));
    }

    /// <summary>Switching on opens the drive to every key and connection that names it already, so it takes the password
    /// window, as widening their rights does; switching off takes nothing.</summary>
    private static async Task<Ok<DriveView>> SetAgentsAsync(
        string vault, DriveAgentsRequest body, RequestCaller caller, DriveStore drives, Admin admin, DriveIndexer indexer, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (body.Allow is not { } allow) throw ApiErrors.BadRequest("Give 'allow'.");
        var v = await DriveAsync(vault, caller, ct);
        if (allow) Security.RequirePasswordWindow(caller);
        await drives.ChangeAgentsReadAsync(v, allow, ct);
        return TypedResults.Ok(await ViewAsync(v, await drives.SettingsAsync(v, ct), admin, indexer, options, ct));
    }

    /// <summary>The app password of <paramref name="old"/> revoked once a new one replaced it, if a sign-in made it.</summary>
    private static async Task RevokeReplacedAsync(DriveSettings old, string replacement, NextcloudLogin login)
    {
        if (old.SignedInWithNextcloud && old.Password != replacement && NextcloudLogin.InstanceOf(old.Address) is { } instance)
        {
            await login.RevokeAsync(instance, new DriveCredentials(old.Username, old.Password), CancellationToken.None);
        }
    }

    /// <summary>Removing a drive (the vault's deletion, §8): the app password a sign-in made is revoked, best effort, once
    /// the drive is gone; the removal doesn't fail for it. A password she typed stays as it is.</summary>
    internal static async Task<bool> RevokeRemovedAsync(DriveSettings? removed, NextcloudLogin login) =>
        removed is { SignedInWithNextcloud: true } && NextcloudLogin.InstanceOf(removed.Address) is { } instance
        && await login.RevokeAsync(instance, new DriveCredentials(removed.Username, removed.Password), CancellationToken.None);

    /// <summary>The settings of her own drives signed in with Nextcloud, read before her account goes, as the deletion takes them.</summary>
    internal static async Task<List<DriveSettings>> SignedInDrivesAsync(RequestCaller caller, DriveStore drives, ILogger log, CancellationToken ct)
    {
        var signedIn = new List<DriveSettings>();
        foreach (var access in (await caller.OpenVaultsAsync(ct)).Where(a => a.IsOwner && a.Vault.Kind == VaultKinds.WebDav))
        {
            if (await RemovedSettingsAsync(access.Vault, drives, log, ct) is { SignedInWithNextcloud: true } s) signedIn.Add(s);
        }
        return signedIn;
    }

    /// <summary>Deleting her account revokes what sign-ins made for her drives, as removing a drive does (§8), in the
    /// background: the deletion is done, and neither waits on her servers nor fails for them.</summary>
    internal static void RevokeInBackground(IReadOnlyList<DriveSettings> removed, NextcloudLogin login)
    {
        if (removed.Count == 0) return;
        _ = Task.Run(async () =>
        {
            foreach (var s in removed) await RevokeRemovedAsync(s, login);
        });
    }

    /// <summary>The settings of a drive about to be removed, to revoke what a sign-in made once it is gone; null where they
    /// can't be read (missing, damaged), which leaves nothing to revoke and never stops the removal.</summary>
    internal static async Task<DriveSettings?> RemovedSettingsAsync(UnlockedVault drive, DriveStore drives, ILogger log, CancellationToken ct)
    {
        try
        {
            return await drives.SettingsAsync(drive, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning("The settings of drive {VaultId} couldn't be read before its removal ({Error})", drive.Id, e.GetType().Name);
            return null;
        }
    }

    /// <summary>The instance to sign in to, as a drive's address is checked (§3.2).</summary>
    private static Uri Instance(string? given) =>
        DriveAddress.TryParse(Required(given, "address", MaxAddress), out var instance, out var error) ? instance : throw ApiErrors.BadRequest(error!);

    private static ApiException SignInEnded() => ApiErrors.NotFound("This sign-in has ended. Start it again.");

    private const string FinishFirst = "Finish or cancel a sign-in first.";

    /// <summary>Starts Login Flow v2 at the instance (§3.4), at most <see cref="PendingConnections.SignInsPerPerson"/> waiting
    /// per person; <paramref name="vault"/>: the id of the drive it signs in again.</summary>
    private static async Task<Ok<NextcloudSignInView>> StartFlowAsync(
        Uri instance, string? vault, HttpContext http, RequestCaller caller, PendingConnections pending, NextcloudLogin login, AccountLimits limits, DriveCalls calls,
        CancellationToken ct)
    {
        var session = Session(http);
        var person = caller.User!.Id;
        if (!pending.MaySignIn(person)) throw new ApiException(StatusCodes.Status429TooManyRequests, FinishFirst);
        LoginStart start;
        using (await ReachAsync(caller, limits, calls, ct))
        {
            start = await login.StartAsync(instance, ct);
        }

        var flow = pending.StartSignIn(session, person, start, vault) ?? throw new ApiException(StatusCodes.Status429TooManyRequests, FinishFirst);
        return TypedResults.Ok(new NextcloudSignInView(flow, start.LoginUrl.AbsoluteUri));
    }

    private static async Task<Ok<NextcloudSignInView>> StartSignInAsync(
        NextcloudSignInRequest body, HttpContext http, RequestCaller caller, MountPolicy mounts, PendingConnections pending, NextcloudLogin login, AccountLimits limits,
        DriveCalls calls, CancellationToken ct)
    {
        await RequireAllowedAsync(caller, mounts, ct);
        return await StartFlowAsync(Instance(body.Address), null, http, caller, pending, login, limits, calls, ct);
    }

    /// <summary>"Sign in again" for her drive on a Nextcloud server: the same flow, which on success replaces the drive's
    /// password. Allowed where her admin has taken drives away, as replacing the password is.</summary>
    private static async Task<Ok<NextcloudSignInView>> SignInAgainAsync(
        string vault, HttpContext http, RequestCaller caller, PendingConnections pending, NextcloudLogin login, DriveStore drives, AccountLimits limits,
        DriveCalls calls, CancellationToken ct)
    {
        var v = await DriveAsync(vault, caller, ct);
        var settings = await drives.SettingsAsync(v, ct);
        var instance = NextcloudLogin.InstanceOf(settings.Address) ?? throw ApiErrors.BadRequest("This drive isn't on a Nextcloud server: replace its password instead.");
        return await StartFlowAsync(instance, v.Id, http, caller, pending, login, limits, calls, ct);
    }

    /// <summary>
    /// One ask of the web app: at most one poll at Nextcloud, and none within <see cref="PendingConnections.PollInterval"/>
    /// of the last. On the grant: her user id, the probe of her WebDAV folder, then a pending connection (or, signing a
    /// drive in again, its new password, and the old one revoked). A grant that goes no further is revoked. From the poll
    /// on, the request doesn't stop for the browser: Nextcloud hands a grant out once, and one dropped half-way would be a
    /// credential nobody can revoke.
    /// </summary>
    private static async Task<Ok<NextcloudPollView>> PollSignInAsync(
        string flow, HttpContext http, RequestCaller caller, PendingConnections pending, NextcloudLogin login, WebDavClient client, DriveStore drives,
        CancellationToken ct)
    {
        var session = Session(http);
        var signIn = pending.SignInOf(session, flow) ?? throw SignInEnded();
        pending.Asked(signIn);
        if (signIn.Done is { } done) return TypedResults.Ok(View(done));
        if (!pending.MayPoll(signIn)) return TypedResults.Ok(new NextcloudPollView("waiting"));

        PendingConnections.SignedIn? signedIn = null;
        try
        {
            NextcloudGrant? grant;
            try
            {
                grant = pending.TakeHeld(signIn) ?? await login.PollAsync(signIn.Start, CancellationToken.None);
            }
            catch (DriveException e) when (e.Code is DriveException.ForeignOrigin or DriveException.NotNextcloud)
            {
                pending.EndSignIn(session, flow);
                throw;
            }

            if (grant is null) return TypedResults.Ok(new NextcloudPollView("waiting"));
            try
            {
                signedIn = await SignedInAsync(signIn, grant, session, caller, pending, login, client, drives);
            }
            catch
            {
                pending.EndSignIn(session, flow);
                await login.RevokeAsync(grant.Server, grant.Credentials, CancellationToken.None);
                throw;
            }

            return TypedResults.Ok(View(signedIn));
        }
        finally
        {
            pending.Polled(signIn, signedIn);
        }
    }

    private static NextcloudPollView View(PendingConnections.SignedIn s) =>
        new("signed-in", s.Connection, s.Server.AbsoluteUri, s.Name, s.Username);

    private static async Task<PendingConnections.SignedIn> SignedInAsync(
        PendingConnections.SignIn signIn, NextcloudGrant grant, string session, RequestCaller caller, PendingConnections pending, NextcloudLogin login,
        WebDavClient client, DriveStore drives)
    {
        var ct = CancellationToken.None;
        var address = NextcloudLogin.DavAddress(grant.Server, await login.UserIdAsync(grant, ct));
        var credentials = grant.Credentials;
        await client.ProbeAsync(address, credentials, ct);
        if (signIn.Vault is null)
        {
            return new(pending.Add(session, address, credentials, signedInWithNextcloud: true), address, address.Host, grant.LoginName);
        }

        var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Vault.Id == signIn.Vault && a.IsOwner && a.Vault.Kind == VaultKinds.WebDav)
            ?? throw ApiErrors.NotFound("This drive is gone.");
        var settings = await drives.SettingsAsync(access.Vault, ct);
        if (settings.Address != address) throw ApiErrors.BadRequest($"You signed in as another account than this drive's. Sign in as {settings.Username}.");
        await drives.ChangeSettingsAsync(access.Vault, now =>
        {
            settings = now;
            return now with
            {
                Username = grant.LoginName,
                Password = grant.AppPassword,
                Status = now.Status == DriveStatus.Unauthorised ? DriveStatus.Ok : now.Status,
                SignedInWithNextcloud = true,
            };
        }, ct);
        await RevokeReplacedAsync(settings, grant.AppPassword, login);
        return new(null, address, access.Name, grant.LoginName);
    }

    /// <summary>Ends the sign-in. A connection it made is revoked, and so is a grant the sweep held for it; one still waiting
    /// is polled once more, so a grant made meanwhile is revoked too. A connection that became a drive is the drive's.</summary>
    private static async Task<NoContent> CancelSignInAsync(string flow, HttpContext http, PendingConnections pending, NextcloudLogin login)
    {
        var session = Session(http);
        var signIn = pending.EndSignIn(session, flow) ?? throw SignInEnded();
        if (signIn.Done is { Connection: { } connection })
        {
            if (pending.Take(session, connection) is { SignedInWithNextcloud: true } taken && NextcloudLogin.InstanceOf(taken.Address) is { } instance)
            {
                await login.RevokeAsync(instance, taken.Credentials, CancellationToken.None);
            }
        }
        else if (pending.TakeHeld(signIn) is { } held)
        {
            await login.RevokeAsync(held.Server, held.Credentials, CancellationToken.None);
        }
        else if (signIn.Done is null)
        {
            try
            {
                if (await login.PollAsync(signIn.Start, CancellationToken.None) is { } grant) await login.RevokeAsync(grant.Server, grant.Credentials, CancellationToken.None);
            }
            catch (DriveException)
            {
                // Refused or out of reach: nothing to revoke that Kumbu² holds.
            }
        }

        return TypedResults.NoContent();
    }

    private static async Task<DriveView> ViewAsync(UnlockedVault v, DriveSettings s, Admin admin, DriveIndexer indexer, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var bytes = await admin.BytesByVaultAsync([v.Id], ct);
        return new DriveView(s.Address.AbsoluteUri, s.Username, s.Password.Length >= MinPasswordWithEnd ? s.Password[^4..] : null, s.Picks, v.Embeddings.Count, bytes.GetValueOrDefault(v.Id),
            s.Status switch
            {
                DriveStatus.Unauthorised => "unauthorised",
                DriveStatus.OutOfSpace => "out-of-space",
                DriveStatus.Paused => "paused",
                _ => "ok",
            }, s.SignedInWithNextcloud, [.. (s.Missing ?? []).Where(s.Picks.Contains)], indexer.Progress(v.Id),
            new DriveWritingView(options.Value.Drives.Writing, s.Writing.Allowed, s.Writing.Check?.At, s.Writing.Check?.Failed is { } failed ? DriveWriter.FailedSentence(failed) : null, s.Writing.Left), s.AgentsRead);
    }
}
