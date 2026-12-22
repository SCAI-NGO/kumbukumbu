// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json.Serialization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Skills;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Metrics;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Kumbu.Server.Sync;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Api;

public sealed record UserView(string Id, string Username, string Display, string Role)
{
    public static UserView From(User user) => new(user.Id, user.Username, user.Display, user.Role);
}

/// <summary>The signed-in user. <c>previousSignInAt</c> is the previous visit, where the agent banner starts counting
/// changes: a sign-in or, for a remembered session, the first request after 30 minutes without one.
/// <c>passwordWindowOpen</c>: whether the actions that need the password lately given go ahead without asking for it
/// (a remembered session's normal window; always true for a normal session, and in the sign-in's answer).
/// <c>publishEnabled</c>: whether this server publishes notes (<c>Kumbu:Publish:Enabled</c>); off, the web app hides it.
/// <c>pythonEnabled</c>: whether this server lets the web app run Python blocks (<c>Kumbu:Python:Enabled</c>).
/// <c>storageLimited</c>: whether a storage limit applies to the user, read from her limit without counting her storage;
/// the shell's notice asks for the storage only then. <c>maxFileBytes</c>: the bound per file (<c>Kumbu:Vaults:MaxFileBytes</c>),
/// so the web app refuses a larger upload before sending it. <c>discreet</c>: whether the session shows the discreet vaults now,
/// and until when (null: until it ends or hides them); never revealed in the sign-in's answer. <c>skillsNotice</c>: the
/// vault or alias renamed to make room for the vault Skills, until she dismisses it (<c>DELETE
/// /api/account/skills-notice</c>); null when there is none. <c>curlEnabled</c>: whether this server fetches from the web
/// (<c>Kumbu:Curl:Enabled</c>); off, the web app hides "May fetch from the web". <c>filtersEnabled</c>: whether it runs
/// import filters (<c>Kumbu:Filters:Enabled</c>); off, the source dialog offers none. <c>twoFactor</c>: whether the user has a
/// second factor on (ADR 0135). <c>twoFactorSetupRequired</c>: this server requires one (<c>KUMBU_REQUIRE_TWO_FACTOR</c>) and
/// the user has none, so every other request is refused until it is set up. <c>twoFactorRemovedAt</c>: in the sign-in's
/// answer only, once, when an admin removed the user's second factor since their last sign-in.</summary>
public sealed record SessionView(
    UserView User, DateTime? PreviousSignInAt, bool PasswordWindowOpen, bool PublishEnabled, bool PythonEnabled, bool StorageLimited, long MaxFileBytes,
    DiscreetView Discreet, SkillsNoticeView? SkillsNotice = null, bool CurlEnabled = false, bool FiltersEnabled = false, bool TwoFactor = false,
    bool TwoFactorSetupRequired = false, DateTime? TwoFactorRemovedAt = null);

/// <summary><c>renamed</c>: the name the vault (or, with <c>alias</c>, the vault shared with her) has now.</summary>
public sealed record SkillsNoticeView(string Renamed, bool Alias)
{
    public static SkillsNoticeView? From(Skills.SkillsRename? rename) => rename is null ? null : new(rename.NewName, rename.Alias);
}

/// <summary><c>remember</c>: "Keep me signed in on this device", a session of 30 days (7 idle) with the normal limits
/// for the actions that need the password; false when left out. <c>code</c>: with a second factor on, a current code from
/// the authenticator app or a recovery code, sent with the password again after a 401 of type <c>two-factor-required</c>.</summary>
public sealed record SignInRequest(string Username, string Password, bool Remember = false, string? Code = null);

/// <summary>The current password, to open a remembered session's normal window again; or, with a second factor on, a
/// current <c>code</c> in its place (ADR 0136).</summary>
public sealed record ConfirmPasswordRequest(string? Password = null, string? Code = null);

/// <summary>What the join page may know of an invitation: nothing of who made it or for whom. <c>reason</c>
/// (<c>used</c>, <c>expired</c> or <c>revoked</c>) only when it isn't valid; optional, hence the default.</summary>
public sealed record InvitationPeekView(
    string Role, DateTime ExpiresAt, bool Valid, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Reason = null);

public sealed record PeekInvitationRequest(string Code);

public sealed record JoinRequest(string Code, string Username, string Password);

/// <summary>The new account; <c>recoveryKey</c> is shown here once and never again.</summary>
public sealed record JoinedView(UserView User, string RecoveryKey);

/// <summary><c>code</c>: with a second factor on, as at sign-in.</summary>
public sealed record RecoverRequest(string Username, string RecoveryKey, string NewPassword, string? Code = null);

/// <summary><c>revokeApiKeys</c> also revokes every API key of the user and disconnects every app (the connections'
/// tokens are revoked, the apps reconnect); true when left out, so an older client gets the safe behaviour: a key or an
/// app authorised from a stolen session doesn't outlive the password change.</summary>
public sealed record ChangePasswordRequest(string OldPassword, string NewPassword, bool RevokeApiKeys = true);

/// <summary>Always true: a changed password ends every session, this one too, so the web app signs in again.</summary>
public sealed record PasswordChangedView(bool SignedOut);

/// <summary>The current password, so a stolen session alone can't make a new recovery key.</summary>
public sealed record RegenerateRecoveryKeyRequest(string CurrentPassword);

public sealed record RecoveryKeyView(string RecoveryKey);

/// <summary>Settings › Account: when the password was set (a re-encryption keeps it) and the recovery key made; null
/// for a slot that isn't there.</summary>
public sealed record CredentialsView(DateTime? PasswordChangedAt, DateTime? RecoveryKeyMadeAt);

/// <summary>A signed-in session of the user: <c>device</c> is its browser and system ("Firefox on Linux"), null for one
/// started without a User-Agent or before 0.9.0; <c>lastActiveAt</c> its last use, to the minute; <c>current</c> the
/// caller's own. <c>id</c> signs it out (<c>POST /api/sessions/{id}/end</c>) and opens nothing else.</summary>
public sealed record SessionEntryView(string Id, string? Device, DateTime LastActiveAt, bool Current);

/// <summary>"Re-encrypt my vaults": the current password, so a stolen session alone can't rotate the keys and take the
/// new recovery key.</summary>
public sealed record ReencryptRequest(string Password);

/// <summary>An API key as its owner sees it: vault names with <c>read</c> or <c>write</c>; never the key.
/// <c>expiresAt</c> is null for a key that doesn't expire; once past, the key is refused like a revoked one.
/// <c>kind</c>: <c>agent</c>, or <c>device</c> for a key paired from Obsidian. <c>publish</c>: the names of the vaults
/// it may publish on ("May publish"), all among <c>vaults</c>.</summary>
public sealed record ApiKeyView(
    string Id, string Name, string Prefix, IReadOnlyDictionary<string, string> Vaults, DateTime CreatedAt, DateTime? LastUsedAt, DateTime? RevokedAt,
    DateTime? ExpiresAt, string Kind, string[] Publish, string Instructions = "list", bool MayFetch = false);

/// <summary><c>mode</c>: <c>list</c> (the skills listed in the instructions, with a hint) or <c>hint</c> (the hint only).</summary>
public sealed record InstructionsRequest(string Mode);

/// <summary><c>vaults</c>: vault name → <c>read</c> or <c>write</c>. <c>expiresInDays</c>: 30, 90 or 365; left
/// out or null, the key doesn't expire. <c>publish</c>: the names of the vaults it may publish on, among <c>vaults</c>
/// and her own; left out or null, none. <c>mayFetch</c>: "May fetch from the web"; left out, off.</summary>
public sealed record CreateApiKeyRequest(
    string Name, IReadOnlyDictionary<string, string> Vaults, int? ExpiresInDays = null, IReadOnlyList<string>? Publish = null, bool? MayFetch = null);

/// <summary><c>mayFetch</c>: "May fetch from the web" for an API key or a connection (named sources and curl design §3.4).</summary>
public sealed record MayFetchRequest(bool MayFetch);

/// <summary><c>key</c> is shown here once and never again.</summary>
public sealed record CreatedApiKeyView(string Key, ApiKeyView ApiKey);

/// <summary>A WebDAV share as its owner sees it: its username, label, vault names with their rights; never its password.
/// <c>expiresAt</c> is null for a share that doesn't expire. <c>lostVaults</c>: the ids of vaults it was given but no
/// longer opens (a re-keying took them).</summary>
public sealed record DavShareView(
    string Id, string Username, string Label, IReadOnlyDictionary<string, string> Vaults, DateTime CreatedAt, DateTime? LastUsedAt, DateTime? RevokedAt,
    DateTime? ExpiresAt, string[] LostVaults);

/// <summary>The WebDAV tab: <c>enabled</c> is whether this server answers on <c>/dav/</c> (<c>Kumbu:Dav:Enabled</c>); the
/// shares are listed either way.</summary>
public sealed record DavSharesView(bool Enabled, DavShareView[] Shares);

/// <summary><c>vaults</c>: vault name → <c>read</c>, <c>write</c> or <c>maintain</c>. <c>expiresInDays</c>: 30, 90 or
/// 365; left out or null, the share doesn't expire. A share never publishes.</summary>
public sealed record CreateDavShareRequest(string Label, IReadOnlyDictionary<string, string> Vaults, int? ExpiresInDays = null);

/// <summary><c>password</c> is shown here once and never again; the username is the share's.</summary>
public sealed record CreatedDavShareView(string Password, DavShareView Share);

/// <summary>A user in the admin's list: metadata only. <c>lastActiveAt</c> is the latest sign-in or, for a remembered
/// session, the latest visit (its first request after 30 minutes without one); not the last request. <c>sharedVaults</c>:
/// how many of their vaults have an active member (a count, never a name). <c>quota</c>: <c>default</c>, <c>unlimited</c> or
/// <c>custom</c>, the override the admin set (WebDAV design §3.10); <c>limitBytes</c>: the limit that applies, the default's
/// or the override's, null for none. <c>webdav</c>: whether she may add WebDAV drives; <c>webdavOverride</c>: the admin's
/// word for her (the WebDAV drives design, §9), null while the server's setting applies.</summary>
public sealed record AdminUserView(
    string Id, string Username, string Display, string Role, bool Active, DateTime CreatedAt, DateTime? LastActiveAt, int Vaults, long BytesStored, int SharedVaults,
    string Quota, long? LimitBytes, bool TwoFactor = false, [property: System.Text.Json.Serialization.JsonPropertyName("webdav")] bool WebDav = false,
    [property: System.Text.Json.Serialization.JsonPropertyName("webdavOverride")] bool? WebDavOverride = null);

/// <summary>Any of them; the role is <c>user</c> or <c>admin</c>. Making someone an admin needs <c>password</c>, the
/// acting admin's own, or <c>code</c>, a current one of the admin's second factor. <c>quota</c>: <c>"default"</c>, <c>"unlimited"</c> or a number of bytes, 0 or more (0: no write
/// that adds data). <c>mounts</c>: the kinds of mount vault she may make, now <c>webdav</c> alone: <c>true</c>, <c>false</c>, or null
/// for the server's setting.</summary>
public sealed record UpdateUserRequest(
    bool? Active = null, string? Role = null, string? Password = null, System.Text.Json.JsonElement? Quota = null, string? Code = null, Dictionary<string, bool?>? Mounts = null);

/// <summary>What the session's own vaults take in the database, in bytes, and the limit that applies to them (null: none).
/// <c>archive</c>: what the archives of her own vaults hold, in bytes as <c>du</c> counts them (a part of what <c>used</c>
/// counts, which holds their history, embeddings and the rest besides). <c>vaults</c>: <c>used</c> by vault id, for each of
/// her own vaults the session shows, never one shared with her (it counts against its owner) nor one hidden (the Vaults
/// list's Size, UX package spec §11.4).</summary>
public sealed record AccountStorageView(long Used, long? Limit, long Archive = 0, IReadOnlyDictionary<string, long>? Vaults = null);

/// <summary>Deleting one's own account: the current password (or <c>code</c>, ADR 0136), and <c>confirm</c>, the username typed out.
/// <c>sharedVaults</c>: what becomes of her vaults shared with others (collab design §7.3): <c>give-members-7-days</c>
/// (the default) keeps each read-only and exportable for its members for 7 days, then deletes it; <c>delete-now</c>
/// deletes them at once, and each member is told.</summary>
public sealed record DeleteAccountRequest(string Confirm, string? Password = null, string? SharedVaults = null, string? Code = null);

/// <summary>Deleting a user (active or not): the admin's own current password (or <c>code</c>), and <c>confirm</c>, the user's username
/// typed out. <c>sharedVaults</c>: as for one's own account, once for all of the user's shared vaults (default
/// <c>give-members-7-days</c>).</summary>
public sealed record DeleteUserRequest(string Confirm, string? Password = null, string? SharedVaults = null, string? Code = null);

/// <summary>A deleted user that a backup restore brought back.</summary>
public sealed record RestoredUserView(string Id, string Username, string Display);

/// <summary><c>configured</c>: the server keeps a list of deleted users (<c>Kumbu:Deletions:Path</c>); without it, a
/// restored user can't be detected. <c>restored</c>: the users on it that exist again.</summary>
public sealed record DeletionsView(bool Configured, IReadOnlyList<RestoredUserView> Restored);

/// <summary>Admin › Server (UX package spec §11.10): its health and what <c>.env</c> configures for the admin's other
/// tabs. <c>deletionsListed</c>: <c>Kumbu:Deletions:Path</c> is set, so a restore that brings a deleted user back is
/// noticed. <c>defaultQuota</c>: <c>Kumbu:Quota:Default</c> in bytes, null for no limit. <c>privacyContact</c>:
/// <c>Kumbu:Privacy:Contact</c>, which signs the reply to a privacy request, or null. <c>keySlotsP256</c> and
/// <c>keySlotsHybrid</c>: the member slots and apps' fetch slots wrapped with P-256 alone, and with P-256 and ML-KEM-768
/// (ADR 0149); the first falls to zero as their holders come by. <c>embeddingsWarnings</c>: the thresholds of search by
/// meaning reached this month, everyone's first (the providers admin design §6); null while <c>.env</c> sets search by
/// meaning up, or no threshold is set, neither the capability's nor any person's own; <c>embeddingsPaused</c>: indexing is
/// paused for those it lists, rather than them only being listed. Nothing secret: no key, token or
/// password is among them.</summary>
public sealed record AdminServerView(
    bool DeletionsListed, long? DefaultQuota, string? PrivacyContact, long KeySlotsP256, long KeySlotsHybrid,
    IReadOnlyList<BudgetWarningView>? EmbeddingsWarnings = null, bool EmbeddingsPaused = false);

/// <summary>A threshold reached: <c>username</c> and <c>display</c> null for everyone together; tokens this month.</summary>
public sealed record BudgetWarningView(string? Username, string? Display, long Used, long Threshold);

/// <summary>Deleting again every user a restore brought back: the admin's own current password, or <c>code</c>.</summary>
public sealed record RepeatDeletionsRequest(string? Password = null, string? Code = null);

/// <summary>
/// What an admin keeps as a record of a deletion for a privacy request: ids, the usernames, the time and counts, never
/// content or a vault or note name. <c>externalProviders</c>: the labels of every external embedding provider this
/// instance has configured (a vault's choice is sealed with it, so which ones it used can't be read); empty if none.
/// <c>privacyContact</c>: <c>Kumbu:Privacy:Contact</c>, or null. <c>listed</c>: the id was added to the list of deleted
/// users kept outside the database. <c>attachments</c>: files (PDFs, images) in the deleted vaults, as <c>notes</c>
/// counts notes. <c>invitations</c>: invitations the user joined with whose note and link to the
/// user were erased (the invitation itself stays as a used one). <c>apiKeys</c> and <c>connections</c> count every
/// record removed, revoked ones included. <c>memberships</c>: the user's memberships of vaults shared with them that
/// ended; <c>sharedVaultsClosed</c>: their own vaults that were shared with others and went for those members too
/// (collab design §7.2), counted, never named. <c>sharedNotes</c>: with memberships ended, what became of the user's
/// writes there, for the person: "Notes you wrote in vaults shared with you stay in those vaults; your name was removed
/// from their history."; else null. <c>sharedVaultsScheduled</c>: for each of their shared vaults given a closing period
/// instead, the time it will be deleted ("scheduled for deletion on …"); those aren't among <c>vaults</c>.
/// </summary>
public sealed record DeletionReceiptView(
    string UserId, string Username, string DeletedBy, DateTime DeletedAt, int Vaults, long Notes, long Attachments, int ApiKeys, int Connections, int Invitations,
    IReadOnlyList<string> ExternalProviders, string? PrivacyContact, bool Listed, int Memberships = 0, int SharedVaultsClosed = 0, string? SharedNotes = null,
    IReadOnlyList<DateTime>? SharedVaultsScheduled = null);

/// <summary><c>createdBy</c> and <c>usedBy</c> are user ids (<c>bootstrap-admin</c> for the primary admin's link);
/// <c>state</c> is <c>open</c>, <c>used</c>, <c>expired</c> or <c>revoked</c>.</summary>
public sealed record AdminInvitationView(
    string Id, string Role, string? Note, string CreatedBy, DateTime CreatedAt, DateTime ExpiresAt, DateTime? UsedAt, string? UsedBy, DateTime? RevokedAt, string State);

/// <summary>For <c>user</c> or <c>admin</c>, valid for <c>expiresInDays</c> (1 to 30, default 7). An invitation for
/// <c>admin</c> needs <c>password</c>, the acting admin's own, or <c>code</c>.</summary>
public sealed record CreateInvitationRequest(string Role, string? Note = null, int? ExpiresInDays = null, string? Password = null, string? Code = null);

/// <summary><c>code</c> and <c>link</c> are shown here once and never again.</summary>
public sealed record CreatedInvitationView(string Code, string Link, AdminInvitationView Invitation);

/// <summary>
/// The account endpoints under <c>/api</c> (accounts design §4). Four are anonymous (sign-in, the join page's
/// look at an invitation, join, recovery); every other one is for a signed-in session only
/// (<see cref="SessionOnlyMetadata"/>). The admin endpoints leave the role check to <see cref="Admin"/> and
/// <see cref="Invitations"/>, which make it on every call.
/// </summary>
public static class AccountApi
{
    private const string SignInFailed = "The username or password is wrong.";

    public static void MapAccountApi(this IEndpointRouteBuilder app)
    {
        var open = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).AllowAnonymous();
        open.MapPost("/session", SignInAsync).Errors(400, 401, 403, 429);
        // POST with the code in the body, never in the path: request lines end up in logs.
        open.MapPost("/invitations/peek", PeekInvitationAsync).Errors(400, 403, 404, 429);
        open.MapPost("/join", JoinAsync).Errors(400, 403, 409, 429);
        open.MapPost("/recover", RecoverAsync).Errors(400, 401, 403, 409, 429);

        var account = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        // These three also while a second factor must still be set up (ADR 0135).
        account.MapGet("/session", Session).WithMetadata(TwoFactorSetupMetadata.Instance).Errors(401, 403);
        account.MapDelete("/session", SignOutAsync).WithMetadata(TwoFactorSetupMetadata.Instance).Errors(401, 403);
        account.MapPost("/session/confirm", ConfirmPasswordAsync).WithMetadata(TwoFactorSetupMetadata.Instance).Errors(400, 401, 403, 429);
        account.MapPost("/password", ChangePasswordAsync).Errors(400, 401, 403, 409, 429);
        account.MapPost("/recovery-key", RegenerateRecoveryKeyAsync).Errors(400, 401, 403, 409, 429);
        account.MapPost("/sessions/end-others", EndOtherSessionsAsync).Errors(401, 403);
        account.MapGet("/sessions", ListSessionsAsync).Errors(401, 403);
        account.MapPost("/sessions/{id}/end", EndSessionAsync).Errors(401, 403, 404);
        account.MapGet("/account/credentials", CredentialsAsync).Errors(401, 403);
        account.MapPost("/account/delete", DeleteAccountAsync).Errors(400, 401, 403, 409, 429);
        account.MapPost("/account/reencrypt", ReencryptAsync).Errors(400, 401, 403, 409, 429);

        account.MapGet("/keys", ListKeysAsync).Errors(401, 403, 503);
        account.MapPost("/keys", CreateKeyAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 409, 503);
        account.MapDelete("/keys/{id}", RevokeKeyAsync).Errors(401, 403, 404);
        // No password window: a preference about the text of the instructions, no right.
        account.MapPut("/keys/{id}/instructions", SetKeyInstructionsAsync).Errors(400, 401, 403, 404);
        // The password window only for switching on (checked inline): switching off takes a right away.
        account.MapPut("/keys/{id}/fetch", SetKeyMayFetchAsync).Errors(400, 401, 403, 404);

        // Made and revoked while WebDAV is switched off too: the shares wait for it to be on again.
        account.MapGet("/dav-shares", ListDavSharesAsync).Errors(401, 403, 503);
        account.MapPost("/dav-shares", CreateDavShareAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 409, 503);
        account.MapDelete("/dav-shares/{id}", RevokeDavShareAsync).Errors(401, 403, 404);

        account.MapGet("/admin/users", ListUsersAsync).Errors(401, 403);
        account.MapPatch("/admin/users/{id}", UpdateUserAsync).Errors(400, 401, 403, 404, 429);
        account.MapPost("/admin/users/{id}/delete", DeleteUserAsync).Errors(400, 401, 403, 404, 429);
        account.MapGet("/admin/deletions", ListDeletionsAsync).Errors(401, 403);
        account.MapPost("/admin/deletions/repeat", RepeatDeletionsAsync).Errors(400, 401, 403, 429);
        account.MapGet("/admin/server", ServerAsync).Errors(401, 403);
        account.MapGet("/admin/invitations", ListInvitationsAsync).Errors(401, 403);
        account.MapPost("/admin/invitations", CreateInvitationAsync).Errors(400, 401, 403, 429);
        account.MapDelete("/admin/invitations/{id}", RevokeInvitationAsync).Errors(401, 403, 404);
        account.MapGet("/account/storage", StorageAsync).Errors(401, 403);
        account.MapGet("/account/preferences", PreferencesAsync).Errors(401, 403);
        account.MapPut("/account/preferences", SetPreferencesAsync).Errors(400, 401, 403, 429);
        account.MapDelete("/account/skills-notice", DismissSkillsNoticeAsync).Errors(401, 403);
    }

    private static async Task<Ok<SessionView>> SignInAsync(
        SignInRequest body, HttpContext http, UserCatalog users, Sessions sessions, Rekeying rekeying, AccountLimits limits, Pairings pairings,
        StorageQuota quota, Skills.SkillsVaults skills, DiscreetVaults discreet, VaultCatalog catalog, Curl.FetchKeys fetchKeys, Zotero.ZoteroKeys zoteroKeys, Sharing.Memberships memberships,
        IOptions<KumbuOptions> options, ILoggerFactory logs, CancellationToken ct)
    {
        if (limits.SignIn(http, body.Username) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
        // Unknown user, wrong password and inactive user all answer the same; Argon2 runs for each of them. A right
        // password of an account with a second factor asks for the code (ADR 0135), and starts nothing until it is right.
        (User User, byte[] UserKey, DateTime CredentialReadAt)? result;
        try
        {
            result = await users.TrySignInAsync(body.Username, body.Password, ct, body.Code);
        }
        catch (TwoFactorWrongException)
        {
            KumbuMetrics.SignedIn(KumbuMetrics.Outcome.Failure);
            Log(logs).LogInformation("A sign-in gave a wrong second-factor code");
            throw;
        }

        if (result is not { } signedIn)
        {
            KumbuMetrics.SignedIn(KumbuMetrics.Outcome.Failure);
            throw new ApiException(StatusCodes.Status401Unauthorized, SignInFailed);
        }

        var (user, userKey, readAt) = signedIn;

        // Signing in again in the same browser replaces its session rather than leaving the old one behind.
        // Its codes go with it, whoever's session it was.
        if (http.Request.Cookies.TryGetValue(CallerMiddleware.SessionCookie, out var old) && await sessions.EndAsync(old, ct) is { } replaced)
        {
            // For someone else, whose session it was, it is a sign-out.
            pairings.DropAll(replaced, signedOut: replaced != user.Id);
        }

        SetSessionCookie(http, await sessions.StartAsync(user, userKey, readAt, ct, body.Remember, DeviceOf(http)), body.Remember);
        KumbuMetrics.SignedIn(KumbuMetrics.Outcome.Success);
        if (body.Remember) Log(logs).LogInformation("User {UserId} signed in and is kept signed in on this device", user.Id);
        // Vaults a recovery or "Re-encrypt my vaults" left pending (a restart lost the runner): after the session
        // started, and never waited for, so that sign-in is never held up by a re-keying.
        rekeying.ResumePending(user, userKey);
        // Never fails the sign-in, and not cancellable by the client, as at the join.
        await skills.EnsureAsync(user, userKey, readAt, CancellationToken.None);
        // Her fetch keys likewise (fetch keys at rest design §2 #5): the preview's sites move, her apps get their slots.
        await fetchKeys.SettleAsync(user.Id, userKey, CancellationToken.None);
        // And her Zotero key's (Zotero items design §5.1): a connection whose key pair changed at a refresh gets its slot again.
        await zoteroKeys.SettleAsync(user.Id, userKey, CancellationToken.None);
        // And her member slots, P-256 alone from before her ML-KEM key, move to the hybrid algorithm (ADR 0149).
        await memberships.UpgradeSlotsAsync(user.Id, userKey, CancellationToken.None);
        SkillsNoticeView? notice = null;
        if (await skills.NoticeAsync(user, userKey, ct) is { } rename)
        {
            // A new session hides the discreet vaults, so the Skills notice is filtered as the session's later requests will filter it.
            var session = RequestCaller.ForSession(
                user, userKey, readAt, windowOpen: true, catalog, new SessionDiscreet(false, null, await discreet.SealedListAsync(user.Id, ct), null), Log(logs));
            notice = await ShownAsync(session, rename, ct);
        }

        var removedAt = await users.TwoFactor.TakeRemovalNoticeAsync(user.Id, CancellationToken.None);
        return TypedResults.Ok(new SessionView(
            UserView.From(user), user.PreviousSignInAt, PasswordWindowOpen: true, options.Value.Publish.Enabled, options.Value.Python.Enabled, await quota.LimitedAsync(user.Id, ct),
            options.Value.Vaults.MaxFileBytes, DiscreetView.Hidden, notice, options.Value.Curl.Enabled, options.Value.Filters.Enabled, user.TwoFactor,
            options.Value.TwoFactor.Required && !user.TwoFactor, removedAt));
    }

    private static async Task<Ok<InvitationPeekView>> PeekInvitationAsync(
        PeekInvitationRequest body, HttpContext http, Invitations invitations, AccountLimits limits, CancellationToken ct)
    {
        if (limits.AccountInvitationPeek(http) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
        var info = await invitations.PeekAsync(body.Code, ct) ?? throw ApiErrors.NotFound("This is not a valid invitation.");
        return TypedResults.Ok(new InvitationPeekView(info.Role, info.ExpiresAt, info.Valid, info.Valid ? null : StateText(info.State)));
    }

    private static async Task<Ok<JoinedView>> JoinAsync(
        JoinRequest body, HttpContext http, Invitations invitations, UserCatalog users, Sessions sessions, Welcome.WelcomeVault welcome, Skills.SkillsVaults skills,
        AccountLimits limits, CancellationToken ct)
    {
        if (limits.Join(http) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
        var (user, recoveryKey) = await invitations.RedeemAsync(body.Code, body.Username, body.Password, ct);

        // The account exists now, whatever happens next: the recovery key must reach the user even if signing in
        // fails (deactivated in the meantime), so that case answers without a cookie rather than with an error.
        // Signing in costs a second Argon2 run, for a user key the service doesn't hand out at creation.
        if (await users.TrySignInAsync(body.Username, body.Password, CancellationToken.None) is var (signedIn, userKey, readAt)
            && await TryStartSessionAsync(sessions, signedIn, userKey, readAt, DeviceOf(http)) is { } secret)
        {
            SetSessionCookie(http, secret, remember: false);
            // Never fails the join, and not cancellable, like the rest of the join after the claim.
            await welcome.CreateAsync(signedIn, userKey, readAt, CancellationToken.None);
            await skills.EnsureAsync(signedIn, userKey, readAt, CancellationToken.None);
        }

        return TypedResults.Ok(new JoinedView(UserView.From(user), recoveryKey));
    }

    /// <summary>A session for a user who just signed in, or null if they were deactivated or deleted in between:
    /// joining then still answers, without a cookie, so the recovery key reaches the user.</summary>
    internal static async Task<string?> TryStartSessionAsync(Sessions sessions, User user, byte[] userKey, DateTime readAt, string? device = null)
    {
        try
        {
            return await sessions.StartAsync(user, userKey, readAt, CancellationToken.None, device: device);
        }
        catch (CredentialsChangedException)
        {
            return null;
        }
    }

    /// <summary>The used recovery key stops working: the answer carries its replacement, shown here once. The user key
    /// is rotated in the recovery; the vaults are re-keyed in the background, after the answer, which never waits for them.</summary>
    private static async Task<Ok<RecoveryKeyView>> RecoverAsync(
        RecoverRequest body, HttpContext http, UserCatalog users, Rekeying rekeying, AccountLimits limits, Pairings pairings, SyncHub hub, CancellationToken ct)
    {
        if (limits.Recovery(http, body.Username) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
        var (recoveryKey, user, userKey) = await users.RecoverWithKeyAsync(body.Username, body.RecoveryKey, body.NewPassword, ct, body.Code)
            ?? throw new ApiException(StatusCodes.Status401Unauthorized, "The username or recovery key is wrong.");
        pairings.DropAll(user.Id);
        // Before the sessions' sockets close: a tab still open learns that its copy's slot went.
        await hub.MirrorChangedAsync(user.Id, CancellationToken.None);
        await hub.SubjectsEndedAsync(user.Id, CancellationToken.None);
        rekeying.ResumePending(user, userKey);
        return TypedResults.Ok(new RecoveryKeyView(recoveryKey));
    }

    /// <summary>The session's user; a kept session, which may not sign in for weeks, gets the vault Skills here.</summary>
    private static async Task<Ok<SessionView>> Session(
        RequestCaller caller, StorageQuota quota, Skills.SkillsVaults skills, Curl.FetchKeys fetchKeys, Zotero.ZoteroKeys zoteroKeys, Sharing.Memberships memberships,
        IOptions<KumbuOptions> options, CancellationToken ct)
    {
        await skills.EnsureAsync(caller.User!, caller.UserKey!, caller.CredentialReadAt!.Value, CancellationToken.None);
        await fetchKeys.SettleAsync(caller.User!.Id, caller.UserKey!, CancellationToken.None);
        await zoteroKeys.SettleAsync(caller.User!.Id, caller.UserKey!, CancellationToken.None);
        await memberships.UpgradeSlotsAsync(caller.User!.Id, caller.UserKey!, CancellationToken.None);
        return TypedResults.Ok(new SessionView(
            UserView.From(caller.User!), caller.User!.PreviousSignInAt, caller.PasswordWindowOpen, options.Value.Publish.Enabled, options.Value.Python.Enabled,
            await quota.LimitedAsync(caller.User.Id, ct), options.Value.Vaults.MaxFileBytes, DiscreetView.Of(caller.Discreet),
            await SkillsNoticeAsync(caller, skills, ct), options.Value.Curl.Enabled, options.Value.Filters.Enabled, caller.User!.TwoFactor,
            options.Value.TwoFactor.Required && !caller.User!.TwoFactor));
    }

    /// <summary>The notice of the vault Skills as the session may show it (<see cref="ShownAsync"/>).</summary>
    private static async Task<SkillsNoticeView?> SkillsNoticeAsync(RequestCaller caller, Skills.SkillsVaults skills, CancellationToken ct) =>
        await skills.NoticeAsync(caller.User!, caller.UserKey!, ct) is { } notice ? await ShownAsync(caller, notice, ct) : null;

    /// <summary><paramref name="notice"/>, left out while the session hides the vault it renamed (Decision 13), also
    /// once that vault is gone or renamed again. One kept before it named the vault's id goes by the name it gives,
    /// compared as vault names are.</summary>
    private static async Task<SkillsNoticeView?> ShownAsync(RequestCaller caller, Skills.SkillsRename notice, CancellationToken ct)
    {
        if (notice.VaultId is { } id) return (await caller.HiddenIdsAsync(ct)).Contains(id) ? null : SkillsNoticeView.From(notice);
        var name = VaultCatalog.NormaliseVaultName(notice.NewName);
        return (await caller.HiddenVaultsAsync(ct)).Any(a => VaultCatalog.NormaliseVaultName(a.Name) == name) ? null : SkillsNoticeView.From(notice);
    }

    /// <summary>The notice of the vault or alias renamed for the vault Skills was read: it goes. One the session hides
    /// stays, answered as if dismissed.</summary>
    private static async Task<NoContent> DismissSkillsNoticeAsync(RequestCaller caller, Skills.SkillsVaults skills, CancellationToken ct)
    {
        if (await skills.NoticeAsync(caller.User!, caller.UserKey!, ct) is not { } notice || await ShownAsync(caller, notice, ct) is not null)
        {
            await skills.DismissNoticeAsync(caller.User!.Id, ct);
        }

        return TypedResults.NoContent();
    }

    /// <summary>
    /// The password again, inside a session: a remembered session's normal window opens (keep-me-signed-in design). No
    /// new session and no new cookie. Checked and limited as every password check behind a session, against the user
    /// key in force; a wrong one is a 400, not a 401, which would sign the web app out.
    /// </summary>
    private static async Task<NoContent> ConfirmPasswordAsync(
        ConfirmPasswordRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, ILoggerFactory logs,
        CancellationToken ct)
    {
        var user = caller.User!;
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var proof = new StepUp(body.Password, body.Code);
        if (!await users.CheckStepUpAsync(user.Id, caller.UserKey!, proof, ct)) throw new WrongPasswordException(proof.Wrong());
        await PasswordGivenAsync(http, sessions, ct);
        Log(logs).LogInformation("User {UserId} confirmed their {Proof}", user.Id, proof.UsesCode ? "second factor" : "password");
        return TypedResults.NoContent();
    }

    /// <summary>After a successful check of the session user's password: their session's normal window opens again, as
    /// the password was just given. For session-only endpoints.</summary>
    internal static async Task PasswordGivenAsync(HttpContext http, Sessions sessions, CancellationToken ct)
    {
        if (http.Request.Cookies.TryGetValue(CallerMiddleware.SessionCookie, out var secret)) await sessions.OpenWindowAsync(secret, ct);
    }

    private static ILogger Log(ILoggerFactory logs) => logs.CreateLogger(typeof(AccountApi).FullName!);

    private static async Task<NoContent> SignOutAsync(HttpContext http, RequestCaller caller, Sessions sessions, Pairings pairings, SyncHub hub, CancellationToken ct)
    {
        await sessions.EndAsync(http.Request.Cookies[CallerMiddleware.SessionCookie]!, ct);
        pairings.DropAll(caller.User!.Id);
        // Past the end: this tab's socket closes with it, rather than at the next check (collab design §9.1).
        await hub.SubjectsEndedAsync(caller.User!.Id, CancellationToken.None);
        ClearSessionCookie(http);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<PasswordChangedView>> ChangePasswordAsync(
        ChangePasswordRequest body, HttpContext http, RequestCaller caller, UserCatalog users, AccountLimits limits, Pairings pairings, SyncHub hub, CancellationToken ct)
    {
        var user = caller.User!;
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        if (!await users.ChangePasswordAsync(user, caller.UserKey!, body.OldPassword, body.NewPassword, body.RevokeApiKeys, ct))
        {
            throw new WrongPasswordException("The current password is wrong.");
        }

        pairings.DropAll(user.Id);
        await hub.SubjectsEndedAsync(user.Id, CancellationToken.None);
        ClearSessionCookie(http);
        return TypedResults.Ok(new PasswordChangedView(SignedOut: true));
    }

    private static async Task<Ok<RecoveryKeyView>> RegenerateRecoveryKeyAsync(
        RegenerateRecoveryKeyRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, CancellationToken ct)
    {
        var user = caller.User!;
        // The same limit as the password change: both are a password check behind a session.
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var recoveryKey = await users.RegenerateRecoveryKeyAsync(user.Id, caller.UserKey!, body.CurrentPassword, ct)
            ?? throw new WrongPasswordException("The current password is wrong.");
        await PasswordGivenAsync(http, sessions, ct);
        return TypedResults.Ok(new RecoveryKeyView(recoveryKey));
    }

    /// <summary>
    /// "Re-encrypt my vaults": a new user key, every API key and app revoked, the vaults re-keyed in the background, and
    /// a new recovery key, shown here once. This session stays signed in; every other one ends.
    /// </summary>
    private static async Task<Ok<RecoveryKeyView>> ReencryptAsync(
        ReencryptRequest body, HttpContext http, RequestCaller caller, Rekeying rekeying, Sessions sessions, AccountLimits limits, Pairings pairings,
        SyncHub hub, CancellationToken ct)
    {
        var user = caller.User!;
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var recoveryKey = await rekeying.ReencryptAccountAsync(user, caller.UserKey!, body.Password, http.Request.Cookies[CallerMiddleware.SessionCookie]!, ct)
            ?? throw new WrongPasswordException("The password is wrong.");
        await PasswordGivenAsync(http, sessions, ct);
        pairings.DropAll(user.Id);
        await hub.SubjectsEndedAsync(user.Id, CancellationToken.None);
        // Every slot went, this session's too: its tabs make contact now, while online.
        await hub.MirrorChangedAsync(user.Id, CancellationToken.None);
        return TypedResults.Ok(new RecoveryKeyView(recoveryKey));
    }

    /// <summary>Everything of the account goes, this session too: the cookie is cleared with it. The app passwords sign-ins
    /// made for her drives are revoked on their servers afterwards, best effort (WebDAV drives design §8).</summary>
    private static async Task<NoContent> DeleteAccountAsync(
        DeleteAccountRequest body, HttpContext http, RequestCaller caller, Deletion deletion, AccountLimits limits, Pairings pairings, DriveStore drives,
        NextcloudLogin login, ILogger<DriveStore> log, CancellationToken ct)
    {
        var user = caller.User!;
        if (limits.PasswordCheck(user.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var shared = SharedVaultChoice(body.SharedVaults);
        var proof = new StepUp(body.Password, body.Code);
        // Read before the deletion takes them; only her own key opens them, so an admin's deletion of her can't.
        var signedIn = await DrivesApi.SignedInDrivesAsync(caller, drives, log, ct);
        if (!await deletion.DeleteOwnAccountAsync(user, caller.UserKey!, proof, body.Confirm, ct, shared)) throw new WrongPasswordException(proof.Wrong());
        DrivesApi.RevokeInBackground(signedIn, login);
        pairings.DropAll(user.Id);
        ClearSessionCookie(http);
        return TypedResults.NoContent();
    }

    /// <summary>Every browser's offline copy stays: another device's goes only with "Remove offline copy" and the password
    /// (ADR 0042).</summary>
    private static async Task<NoContent> EndOtherSessionsAsync(
        HttpContext http, RequestCaller caller, Sessions sessions, Pairings pairings, SyncHub hub, CancellationToken ct)
    {
        await sessions.EndAllAsync(caller.User!.Id, http.Request.Cookies[CallerMiddleware.SessionCookie], ct);
        // A code made by one of the sessions ended (perhaps the one that prompted this) goes with them.
        pairings.DropAll(caller.User!.Id);
        await hub.SubjectsEndedAsync(caller.User!.Id, CancellationToken.None);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<SessionEntryView[]>> ListSessionsAsync(HttpContext http, RequestCaller caller, Sessions sessions, CancellationToken ct)
    {
        var list = await sessions.ListAsync(caller.User!.Id, http.Request.Cookies[CallerMiddleware.SessionCookie], ct);
        return TypedResults.Ok(list.Select(s => new SessionEntryView(s.Id, s.Device, s.LastActiveAt, s.Current)).ToArray());
    }

    /// <summary>Signs out one other session of hers, as "Sign out other sessions" does all of them: its offline copy stays
    /// (ADR 0042). This session signs out with <c>DELETE /api/session</c>; its own id is a 404 here.</summary>
    private static async Task<NoContent> EndSessionAsync(
        string id, HttpContext http, RequestCaller caller, Sessions sessions, Pairings pairings, SyncHub hub, CancellationToken ct)
    {
        if (!await sessions.EndOneAsync(caller.User!.Id, id, http.Request.Cookies[CallerMiddleware.SessionCookie], ct)) throw ApiErrors.NotFound("There is no such session.");
        // Which session made a pairing code isn't kept: they go, as with the other sessions.
        pairings.DropAll(caller.User!.Id);
        await hub.SubjectsEndedAsync(caller.User!.Id, CancellationToken.None);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<CredentialsView>> CredentialsAsync(RequestCaller caller, UserCatalog users, CancellationToken ct)
    {
        var (password, recovery) = await users.CredentialDatesAsync(caller.User!.Id, ct);
        return TypedResults.Ok(new CredentialsView(password, recovery));
    }

    /// <summary>The name of the browser signing in, for its session in the list; the header itself isn't kept.</summary>
    private static string? DeviceOf(HttpContext http) => Sessions.DeviceOf(http.Request.Headers.UserAgent.ToString());

    private static async Task<Ok<ApiKeyView[]>> ListKeysAsync(RequestCaller caller, ApiKeys keys, CancellationToken ct)
    {
        var names = await VaultNamesAsync(caller, ct);
        var onlyHidden = await OnlyHiddenAsync(caller, ct);
        var list = await keys.ListAsync(caller.User!, caller.UserKey!, ct);
        return TypedResults.Ok(list.Where(k => !onlyHidden(k.Vaults.Keys)).Select(k => KeyView(k, names)).ToArray());
    }

    private static async Task<Created<CreatedApiKeyView>> CreateKeyAsync(
        CreateApiKeyRequest body, HttpContext http, RequestCaller caller, ApiKeys keys, Curl.FetchKeys fetchKeys, Zotero.ZoteroKeys zoteroKeys,
        Zotero.PrivateStrip strip, CancellationToken ct)
    {
        var open = await caller.OpenVaultsAsync(ct);
        var names = open.ToDictionary(v => v.Id, v => v.Name, StringComparer.Ordinal);
        var vaults = RightsByVaultId(body.Vaults, names);
        // A member's key is another person's in the owner's vault: its Zotero items' private parts go (Zotero items design §6).
        await strip.StripVaultsAsync(vaults.Keys, membersOnly: true, ct);
        // Her fetch key, made if she has none, pins the public key the new key derives (ADR 0155).
        var fetchKey = await fetchKeys.EnsureAsync(caller.User!.Id, caller.UserKey!, ct);
        var (key, info) = await keys.CreateAsync(
            caller.User!, caller.UserKey!, caller.CredentialReadAt!.Value, body.Name, vaults, ct, body.ExpiresInDays, publish: PublishByVaultId(body.Publish, names, SkillsVaultIds(open)),
            mayFetch: body.MayFetch == true && FetchSitesApi.CurlOn(http), fetchKey: fetchKey);
        // Its slot of her fetch key, wrapped to the public key it was made with (fetch keys at rest design §2 #4).
        if (info.MayFetch) await fetchKeys.SettleAsync(caller.User!.Id, caller.UserKey!, ct);
        // Its slot of her Zotero key, whatever its "May fetch" (Zotero items design §5.1).
        await zoteroKeys.SettleAsync(caller.User!.Id, caller.UserKey!, ct);
        await strip.StripAfterGrantAsync(vaults.Keys, membersOnly: true, () => keys.RevokeAsync(caller.User!, info.Id, CancellationToken.None), ct);
        return TypedResults.Created($"/api/keys/{info.Id}", new CreatedApiKeyView(key, KeyView(info, names)));
    }

    internal static InstructionsMode ParseInstructions(string? mode) => mode switch
    {
        "list" => InstructionsMode.ListAndHint,
        "hint" => InstructionsMode.HintOnly,
        _ => throw ApiErrors.BadRequest("'mode' is \"list\" or \"hint\"."),
    };

    internal static string InstructionsText(InstructionsMode mode) => mode == InstructionsMode.HintOnly ? "hint" : "list";

    /// <summary>A key on hidden vaults only answers as one she doesn't have (<see cref="OnlyHidden"/>).</summary>
    private static async Task<NoContent> SetKeyInstructionsAsync(string id, InstructionsRequest body, RequestCaller caller, ApiKeys keys, CancellationToken ct)
    {
        var mode = ParseInstructions(body.Mode);
        var onlyHidden = await OnlyHiddenAsync(caller, ct);
        var hidden = (await keys.ListAsync(caller.User!, caller.UserKey!, ct)).Any(k => k.Id == id && onlyHidden(k.Vaults.Keys));
        return !hidden && await keys.SetInstructionsAsync(caller.User!, caller.UserKey!, id, mode, ct)
            ? TypedResults.NoContent()
            : throw ApiErrors.NotFound("You have no such API key that isn't revoked.");
    }

    /// <summary>"May fetch from the web" for one of her keys; a key on hidden vaults only answers as one she doesn't have.</summary>
    private static async Task<NoContent> SetKeyMayFetchAsync(
        string id, MayFetchRequest body, HttpContext http, RequestCaller caller, ApiKeys keys, Curl.FetchKeys fetchKeys, CancellationToken ct)
    {
        // With curl off the switch isn't shown, so an "on" is no one's choice (audit 0.8.0, L8-17).
        if (body.MayFetch && !FetchSitesApi.CurlOn(http)) throw ApiErrors.NotFound(FetchSitesApi.CurlOffSentence);
        if (body.MayFetch) Security.RequirePasswordWindow(caller);
        var onlyHidden = await OnlyHiddenAsync(caller, ct);
        var hidden = (await keys.ListAsync(caller.User!, caller.UserKey!, ct)).Any(k => k.Id == id && onlyHidden(k.Vaults.Keys));
        if (hidden || !await keys.SetMayFetchAsync(caller.User!, caller.UserKey!, id, body.MayFetch, ct)) throw ApiErrors.NotFound("You have no such API key that isn't revoked.");
        // Switched on, the key gets its slot of her fetch key here, in the session that holds it (fetch keys at rest design
        // §2 #4): if a pin vouches for its key. A key without one never gets a slot, so its switch doesn't stay on (ADR 0170).
        if (body.MayFetch)
        {
            if (await fetchKeys.IsUnpinnedAsync(caller.User!.Id, caller.UserKey!, Curl.FetchKeys.KeyKind, id, ct))
            {
                await keys.SetMayFetchAsync(caller.User!, caller.UserKey!, id, false, ct);
                throw new ApiException(StatusCodes.Status409Conflict, Curl.FetchKeys.KeyNotPinned);
            }

            await fetchKeys.SettleAsync(caller.User!.Id, caller.UserKey!, ct);
        }

        return TypedResults.NoContent();
    }

    private static async Task<NoContent> RevokeKeyAsync(string id, RequestCaller caller, ApiKeys keys, CancellationToken ct) =>
        await keys.RevokeAsync(caller.User!, id, ct) ? TypedResults.NoContent() : throw ApiErrors.NotFound("You have no such API key that isn't revoked.");

    private static async Task<Ok<DavSharesView>> ListDavSharesAsync(RequestCaller caller, DavShares shares, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var names = await VaultNamesAsync(caller, ct);
        var hidden = await caller.HiddenIdsAsync(ct);
        var onlyHidden = await OnlyHiddenAsync(caller, ct);
        var list = await shares.ListAsync(caller.User!, caller.UserKey!, ct);
        return TypedResults.Ok(new DavSharesView(options.Value.Dav.Enabled, [.. list.Where(s => !onlyHidden(s.Vaults.Keys)).Select(s => DavShareView(s, names, hidden))]));
    }

    private static async Task<Created<CreatedDavShareView>> CreateDavShareAsync(
        CreateDavShareRequest body, RequestCaller caller, DavShares shares, Zotero.PrivateStrip strip, CancellationToken ct)
    {
        var names = await VaultNamesAsync(caller, ct);
        var vaults = RightsByVaultId(body.Vaults, names);
        // Whoever holds the password reads the vaults: their Zotero items' private parts go first (Zotero items design §6).
        await strip.StripVaultsAsync(vaults.Keys, membersOnly: false, ct);
        var (_, password, info) = await shares.CreateAsync(caller.User!, caller.UserKey!, caller.CredentialReadAt!.Value, body.Label, vaults, ct, body.ExpiresInDays);
        await strip.StripAfterGrantAsync(vaults.Keys, membersOnly: false, () => shares.RevokeAsync(caller.User!, info.Id, CancellationToken.None), ct);
        return TypedResults.Created($"/api/dav-shares/{info.Id}", new CreatedDavShareView(password, DavShareView(info, names)));
    }

    private static async Task<NoContent> RevokeDavShareAsync(string id, RequestCaller caller, DavShares shares, CancellationToken ct) =>
        await shares.RevokeAsync(caller.User!, id, ct) ? TypedResults.NoContent() : throw ApiErrors.NotFound("You have no such WebDAV share that isn't revoked.");

    private static async Task<Ok<AdminUserView[]>> ListUsersAsync(RequestCaller caller, Admin admin, StorageQuota quota, IOptions<KumbuOptions> options, CancellationToken ct) =>
        TypedResults.Ok((await admin.ListUsersAsync(caller.User!, ct))
            .Select(u =>
            {
                bool? webdav = u.Mounts is not null && u.Mounts.TryGetValue(VaultKinds.WebDav, out var drives) ? drives : null;
                return new AdminUserView(
                    u.Id, u.Username, u.Display, u.Role, u.Active, u.CreatedAt, u.LastActiveAt, u.Vaults, u.BytesStored, u.SharedVaults,
                    StorageQuota.Kind(u.Quota), quota.Effective(u.Quota), u.TwoFactor, Wikipedia.MountPolicy.Effective(VaultKinds.WebDav, u.Mounts, options.Value), webdav);
            })
            .ToArray());

    /// <summary>The session's own storage (Settings shows it; the shell's notice asks once a minute, and only when the
    /// session says a limit applies, <see cref="SessionView"/>): the
    /// limit as it is now, one document read, and the usage as <c>df</c> has it, counted at most once per
    /// <see cref="StorageQuota.ShownFor"/>, since a count reads every document of her vaults. Settings shows the usage
    /// without a limit too, so it is counted then as well. The archives of her own vaults are counted as rarely, never
    /// one shared with her: it counts against its owner.</summary>
    private static async Task<Ok<AccountStorageView>> StorageAsync(RequestCaller caller, StorageQuota quota, EncryptedNoteStore store, CancellationToken ct)
    {
        var limit = await quota.LimitAsync(caller.User!.Id, ct);
        var figure = await quota.RecentFigureAsync(caller.User.Id, ct);
        var archive = await quota.RecentArchiveAsync(caller.User.Id, async ct =>
        {
            long bytes = 0;
            foreach (var vault in (await store.UnlockedVaultsAsync(ct)).Where(v => v.IsOwner && !v.Vault.Pending))
            {
                var root = ArchiveFolder.Of(vault.Name);
                bytes += NoteApi.Archived(await store.ReadNotesUnderAsync(root, ct), await StoreAttachments.UnderAsync(store, root, ct)).Sum(f => f.Bytes);
            }

            return bytes;
        }, ct);
        var shown = (await store.UnlockedVaultsAsync(ct)).Where(v => v.IsOwner).ToDictionary(v => v.Id, v => figure.ByVault.GetValueOrDefault(v.Id));
        return TypedResults.Ok(new AccountStorageView(figure.Used, limit, archive, shown));
    }

    /// <summary>An override as the request gives it: <c>"default"</c> (null), <c>"unlimited"</c>, or whole bytes.</summary>
    private static long? QuotaOf(System.Text.Json.JsonElement value) => value switch
    {
        { ValueKind: System.Text.Json.JsonValueKind.String } when value.GetString() == "default" => null,
        { ValueKind: System.Text.Json.JsonValueKind.String } when value.GetString() == "unlimited" => StorageQuota.Unlimited,
        { ValueKind: System.Text.Json.JsonValueKind.Number } when value.TryGetInt64(out var bytes) && bytes >= 0 => bytes,
        _ => throw ApiErrors.BadRequest("'quota' is \"default\", \"unlimited\" or a number of bytes, 0 or more."),
    };

    private static async Task<NoContent> UpdateUserAsync(
        string id, UpdateUserRequest body, HttpContext http, RequestCaller caller, Admin admin, StorageQuota quota, Pairings pairings, UserCatalog users,
        Sessions sessions, AccountLimits limits, CancellationToken ct)
    {
        if (body is { Active: null, Role: null, Quota: null, Mounts: null }) throw ApiErrors.BadRequest("Give 'active', 'role', 'quota', 'mounts' or more of them.");
        // Before anything is written, as the quota: drives are the one kind there is to switch.
        if (body.Mounts is { } mounts && (mounts.Count == 0 || mounts.Keys.Any(k => k != VaultKinds.WebDav))) throw ApiErrors.BadRequest("'mounts' switches 'webdav' alone.");
        // Before anything is written: a quota that doesn't read refuses the whole request.
        var newQuota = body.Quota is { } given ? QuotaOf(given) : null;
        // Every change to another account needs the window: deactivating or demoting destroys that account's
        // credentials, which a remembered session with its window closed must not do. Making an admin brings the
        // password itself, which opens it.
        if (body.Role == Roles.Admin) await RequirePasswordAsync(http, caller, new(body.Password, body.Code), "Making someone an admin needs your password.", users, sessions, limits, ct);
        else Security.RequirePasswordWindow(caller);
        // A refused request changes nothing. The role goes first, and SetRoleAsync refuses before it writes (an
        // unusable role, the primary admin, no such user, an actor who isn't an admin). The one refusal left to
        // SetActiveAsync after that is deactivating oneself, so it is checked here, before the role is set; and the
        // quota's checks run here too, so the quota, written last, is refused by nothing (not even by an admin who
        // makes herself a user in the same request).
        if (body.Active is false && id == caller.User!.Id) throw new NotPermittedException("You can't deactivate yourself.");
        var quotaChange = body.Quota is null ? null : await admin.PrepareQuotaAsync(caller.User!, id, ct) ?? throw NoSuchUser();
        var mountChange = body.Mounts is null ? null : await admin.PrepareQuotaAsync(caller.User!, id, ct, "mounts") ?? throw NoSuchUser();
        if (body.Role is { } role && !await admin.SetRoleAsync(caller.User!, id, role, ct)) throw NoSuchUser();
        if (body.Active is { } active && !await admin.SetActiveAsync(caller.User!, id, active, ct)) throw NoSuchUser();
        if (body.Active is false) pairings.DropAll(id);
        if (body.Quota is not null)
        {
            if (!await admin.SetQuotaAsync(quotaChange!, newQuota, ct)) throw NoSuchUser();
            // At once in this process: the next write of hers is checked against the new limit.
            await quota.RecountAsync(id);
        }

        if (body.Mounts is { } switches)
        {
            foreach (var (kind, allowed) in switches)
            {
                if (!await admin.SetMountAsync(mountChange!, kind, allowed, ct)) throw NoSuchUser();
            }
        }

        return TypedResults.NoContent();

        static ApiException NoSuchUser() => ApiErrors.NotFound("There is no such user.");
    }

    /// <summary>An admin deletes another user, active or not, in one step, and gets the receipt for their records.</summary>
    private static async Task<Ok<DeletionReceiptView>> DeleteUserAsync(
        string id, DeleteUserRequest body, HttpContext http, RequestCaller caller, Deletion deletion, Sessions sessions, AccountLimits limits, SearchIndex index,
        IOptions<KumbuOptions> options, Pairings pairings, CancellationToken ct)
    {
        if (limits.PasswordCheck(caller.User!.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var page = await ReceiptPageAsync(index, ct);
        // A wrong password throws; null is a right one and no such user.
        var shared = SharedVaultChoice(body.SharedVaults);
        var deleted = await deletion.DeleteUserAsync(caller.User!, caller.UserKey!, new(body.Password, body.Code), id, body.Confirm, ct, shared);
        await PasswordGivenAsync(http, sessions, ct);
        if (deleted is null) throw ApiErrors.NotFound("There is no such user.");
        pairings.DropAll(deleted.Id);
        return TypedResults.Ok(ReceiptView(deleted, index, options.Value, page));
    }

    private static async Task<Ok<DeletionsView>> ListDeletionsAsync(RequestCaller caller, RestoredDeletions restored, CancellationToken ct) =>
        TypedResults.Ok(new DeletionsView(
            restored.Configured, (await restored.ListAsync(caller.User!, ct)).Select(u => new RestoredUserView(u.Id, u.Username, u.Display)).ToArray()));

    private static async Task<Ok<AdminServerView>> ServerAsync(
        RequestCaller caller, Admin admin, RestoredDeletions restored, StorageQuota quota, Sharing.Memberships memberships, IOptions<KumbuOptions> options,
        EmbeddingsAccess embeddings, ProviderStore providers, ProviderUsage usage, IMongoDatabase db, CancellationToken ct)
    {
        await admin.RequireAdminAsync(caller.User!, ct);
        var contact = options.Value.Privacy.Contact;
        var slots = (await memberships.CountsAsync(ct)).Slots;
        return TypedResults.Ok(new AdminServerView(
            restored.Configured, quota.Default, string.IsNullOrWhiteSpace(contact) ? null : contact.Trim(),
            slots.Where(s => s.Key.Alg == Kumbu.Core.Crypto.MemberSlotCrypto.P256).Sum(s => s.Value),
            slots.Where(s => s.Key.Alg == Kumbu.Core.Crypto.MemberSlotCrypto.Hybrid).Sum(s => s.Value),
            embeddings.Locked ? null : await EmbeddingsWarningsAsync(providers, usage, db, ct),
            !embeddings.Locked && (await embeddings.PageAsync(ct)).PauseOverBudget));
    }

    /// <summary>Null where no threshold is set; a person's own −1 is none. A person since deleted is left out: her use still
    /// counts in everyone's.</summary>
    private static async Task<IReadOnlyList<BudgetWarningView>?> EmbeddingsWarningsAsync(
        ProviderStore providers, ProviderUsage usage, IMongoDatabase db, CancellationToken ct)
    {
        var page = await providers.ReadAsync(ct);
        var cap = page.Capabilities.GetValueOrDefault(Capabilities.Embeddings);
        var users = db.GetCollection<UserDocument>("users");
        var own = Builders<UserDocument>.Filter.Gte("budgets." + Capabilities.Embeddings, 0L);
        if (cap?.PersonBudget is null && cap?.PoolBudget is null && await users.CountDocumentsAsync(own, new CountOptions { Limit = 1 }, ct) == 0) return null;

        var warnings = await usage.WarningsAsync(Capabilities.Embeddings, page, ct);
        var ids = warnings.Select(w => w.UserId).OfType<string>().ToList();
        var people = (await users.Find(u => ids.Contains(u.Id)).ToListAsync(ct)).ToDictionary(u => u.Id);
        return [.. warnings
            .Where(w => w.UserId is null || people.ContainsKey(w.UserId))
            .Select(w => w.UserId is { } id
                ? new BudgetWarningView(people[id].Username, people[id].Display, w.Used, w.Threshold)
                : new BudgetWarningView(null, null, w.Used, w.Threshold))];
    }

    /// <summary>After a restore: every user it brought back is deleted again, one receipt each.</summary>
    private static async Task<Ok<DeletionReceiptView[]>> RepeatDeletionsAsync(
        RepeatDeletionsRequest body, HttpContext http, RequestCaller caller, Deletion deletion, Sessions sessions, AccountLimits limits, SearchIndex index,
        IOptions<KumbuOptions> options, Pairings pairings, CancellationToken ct)
    {
        if (limits.PasswordCheck(caller.User!.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        var page = await ReceiptPageAsync(index, ct);
        var deleted = await deletion.RepeatAsync(caller.User!, caller.UserKey!, new(body.Password, body.Code), ct);
        await PasswordGivenAsync(http, sessions, ct);
        foreach (var user in deleted) pairings.DropAll(user.Id);
        return TypedResults.Ok(deleted.Select(d => ReceiptView(d, index, options.Value, page)).ToArray());
    }

    /// <summary>The page's search-by-meaning settings for a receipt, read before the deletion so that a failed read
    /// deletes nothing; null while <c>.env</c> locks them.</summary>
    private static async Task<Search.EmbeddingsPage?> ReceiptPageAsync(SearchIndex index, CancellationToken ct) =>
        index.Providers.Page is { } access ? await access.PageAsync(ct) : null;

    /// <param name="page">The page's settings while they decide semantic search; null while <c>.env</c> does.</param>
    internal static DeletionReceiptView ReceiptView(DeletedUser deleted, SearchIndex index, KumbuOptions options, Search.EmbeddingsPage? page) => new(
        deleted.Id, deleted.Username, deleted.DeletedBy, deleted.DeletedAt, deleted.Summary.Vaults, deleted.Summary.Notes, deleted.Summary.Attachments, deleted.Summary.ApiKeys,
        deleted.Summary.Connections, deleted.Summary.Invitations,
        // Where a vault's text may have gone: the admin's providers (the page's connections that serve), and TensorX with
        // people's own keys where offered, or where this user had saved one, also once own keys are switched off.
        page is null
            ? [.. index.Providers.All.Where(p => p.External).Select(p => p.Label), .. index.Providers.Byok is null && !deleted.HadOwnEmbeddingsKey ? Array.Empty<string>() : [Search.Byok.Preset.Label!]]
            : [.. page.Serving.Select(s => s.Connection.Label).Concat(!page.OwnKeys && !deleted.HadOwnEmbeddingsKey ? [] : [Search.Byok.Preset.Label!]).Distinct(StringComparer.Ordinal)],
        string.IsNullOrWhiteSpace(options.Privacy.Contact) ? null : options.Privacy.Contact.Trim(), deleted.Listed,
        deleted.Summary.Memberships, deleted.Summary.SharedVaults, deleted.Summary.Memberships > 0 ? SharedNotesSentence : null,
        [.. (deleted.Summary.Closing?.Values ?? []).Order()]);

    private static SharedVaultChoice SharedVaultChoice(string? text) => SharedVaultChoices.Parse(text)
        ?? throw ApiErrors.BadRequest($"'sharedVaults' is '{SharedVaultChoices.GiveMembersTime}' or '{SharedVaultChoices.DeleteNow}'.");

    /// <summary>The concept's sentence (§9) on a member's writes after her account's deletion.</summary>
    internal const string SharedNotesSentence = "Notes you wrote in vaults shared with you stay in those vaults; your name was removed from their history.";

    private static async Task<Ok<AdminInvitationView[]>> ListInvitationsAsync(RequestCaller caller, Invitations invitations, CancellationToken ct) =>
        TypedResults.Ok((await invitations.ListAsync(caller.User!, ct)).Select(InvitationView).ToArray());

    private static async Task<Created<CreatedInvitationView>> CreateInvitationAsync(
        CreateInvitationRequest body, HttpContext http, RequestCaller caller, Invitations invitations, UserCatalog users, Sessions sessions, AccountLimits limits,
        IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var expiry = body.ExpiresInDays is { } days
            ? days > 0 && days <= Invitations.MaxExpiry.TotalDays ? TimeSpan.FromDays(days) : throw ApiErrors.BadRequest($"An invitation is valid for 1 to {Invitations.MaxExpiry.TotalDays} days.")
            : (TimeSpan?)null;
        // An admin invitation brings the password, which opens the window; any other needs the window open.
        if (body.Role == Roles.Admin) await RequirePasswordAsync(http, caller, new(body.Password, body.Code), "Inviting an admin needs your password.", users, sessions, limits, ct);
        else Security.RequirePasswordWindow(caller);
        var (code, info) = await invitations.CreateAsync(caller.User!, body.Role, body.Note, expiry, ct);
        var link = Invitations.Link(options.Value.PublicUrl, code);
        return TypedResults.Created($"/api/admin/invitations/{info.Id}", new CreatedInvitationView(code, link, InvitationView(info)));
    }

    /// <summary>
    /// Making an admin, by invitation or by role, needs the acting admin's password, checked and limited as a password
    /// change checks it: a stolen admin session alone must not make an admin account that outlives it. Both ways,
    /// since an invitation for a user and a promotion would otherwise make one too. A user invitation needs none: the
    /// account it makes opens nothing but its own vaults. The right password, or with a second factor on a current code
    /// (ADR 0136), opens the session's normal window.
    /// </summary>
    internal static async Task RequirePasswordAsync(
        HttpContext http, RequestCaller caller, StepUp proof, string missing, UserCatalog users, Sessions sessions, AccountLimits limits, CancellationToken ct)
    {
        if (proof.IsEmpty) throw ApiErrors.BadRequest(missing);
        if (limits.PasswordCheck(caller.User!.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        if (!await users.CheckStepUpAsync(caller.User!.Id, caller.UserKey!, proof, ct)) throw new WrongPasswordException(proof.Wrong("Your password is wrong."));
        await PasswordGivenAsync(http, sessions, ct);
    }

    private static async Task<NoContent> RevokeInvitationAsync(string id, RequestCaller caller, Invitations invitations, CancellationToken ct) =>
        await invitations.RevokeAsync(caller.User!, id, ct) ? TypedResults.NoContent() : throw ApiErrors.NotFound("There is no such open invitation.");

    /// <summary>A request's rights (vault name → <c>read</c>/<c>write</c>/<c>maintain</c>) by vault id; 400 for a vault the caller
    /// has no such name for or another right.</summary>
    internal static Dictionary<string, KeyRight> RightsByVaultId(IReadOnlyDictionary<string, string> requested, Dictionary<string, string> names)
    {
        var idsByName = names.ToDictionary(n => n.Value, n => n.Key, StringComparer.Ordinal);
        var vaults = new Dictionary<string, KeyRight>();
        foreach (var (name, rightText) in requested)
        {
            var id = idsByName.GetValueOrDefault(name) ?? throw ApiErrors.BadRequest($"You have no vault named '{name}'.");
            vaults[id] = KeyRights.Parse(rightText) ?? throw ApiErrors.BadRequest($"A right is 'read', 'write' or 'maintain', not '{rightText}'.");
        }

        return vaults;
    }

    /// <summary>A request's "May publish" (vault names) by vault id; 400 for a vault the caller has no such name for.
    /// Whether it may be given there is for the service to say (an <see cref="ArgumentException"/>, a 400 too); not for the vault Skills.</summary>
    internal static HashSet<string> PublishByVaultId(IReadOnlyList<string>? requested, Dictionary<string, string> names, IReadOnlySet<string>? skillsVaults = null)
    {
        var idsByName = names.ToDictionary(n => n.Value, n => n.Key, StringComparer.Ordinal);
        var publish = new HashSet<string>(StringComparer.Ordinal);
        foreach (var name in requested ?? [])
        {
            var id = (name is null ? null : idsByName.GetValueOrDefault(name)) ?? throw ApiErrors.BadRequest($"You have no vault named '{name}'.");
            if (skillsVaults?.Contains(id) == true) throw ApiErrors.BadRequest("May publish isn't given for the vault Skills: a skill is shared from the Skills screen.");
            publish.Add(id);
        }

        return publish;
    }

    /// <summary>"May publish" by vault name, in order; as for the rights, a vault that no longer opens for the user isn't listed.</summary>
    internal static string[] PublishNames(IReadOnlySet<string> publish, Dictionary<string, string> names) =>
        [.. publish.Where(names.ContainsKey).Select(id => names[id]).Order(StringComparer.Ordinal)];

    /// <summary>The ids of the caller's own vault marked as the skills vault, which is never given "May publish".</summary>
    internal static IReadOnlySet<string> SkillsVaultIds(IEnumerable<Vaults.VaultAccess> open) => open.Where(v => v.IsSkillsVault).Select(v => v.Id).ToHashSet(StringComparer.Ordinal);

    /// <summary>The caller's vaults, id → name. Opening them is what a session does on every vault request anyway.</summary>
    internal static async Task<Dictionary<string, string>> VaultNamesAsync(RequestCaller caller, CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).ToDictionary(v => v.Id, v => v.Name, StringComparer.Ordinal);

    /// <summary>
    /// Whether a key, share or connection covers hidden vaults and none the session sees (discreet design, Decision 9),
    /// whatever else it lists (a vault deleted since): such an item isn't listed at all, as a device key's name holds its
    /// vault's, and its id answers as one she doesn't have, except to revoke it, which stays whole. One that covers
    /// visible vaults too is listed with those only.
    /// </summary>
    internal static bool OnlyHidden(IEnumerable<string> vaultIds, IReadOnlySet<string> hidden, IReadOnlySet<string> visible) =>
        vaultIds.Any(hidden.Contains) && !vaultIds.Any(visible.Contains);

    /// <summary><see cref="OnlyHidden"/> for this caller's session.</summary>
    internal static async Task<Func<IEnumerable<string>, bool>> OnlyHiddenAsync(RequestCaller caller, CancellationToken ct)
    {
        var visible = (await caller.OpenVaultsAsync(ct)).Select(v => v.Id).ToHashSet(StringComparer.Ordinal);
        var hidden = await caller.HiddenIdsAsync(ct);
        return ids => OnlyHidden(ids, hidden, visible);
    }

    /// <summary>A vault the key was given but that no longer opens for the user isn't listed: it has no name to show.</summary>
    private static ApiKeyView KeyView(ApiKeyInfo info, Dictionary<string, string> names) => new(
        info.Id,
        info.Name,
        info.Prefix,
        info.Vaults.Where(v => names.ContainsKey(v.Key)).ToDictionary(v => names[v.Key], v => KeyRights.ToText(v.Value)),
        info.CreatedAt,
        info.LastUsedAt,
        info.RevokedAt,
        info.ExpiresAt,
        info.Kind == ApiKeyKind.Device ? "device" : "agent",
        PublishNames(info.Publish, names),
        InstructionsText(info.Instructions),
        info.MayFetch);

    /// <summary>As <see cref="KeyView"/>: a vault that no longer opens for the user isn't listed by name, nor a lost
    /// vault the session hides by id.</summary>
    private static DavShareView DavShareView(DavShareInfo info, Dictionary<string, string> names, IReadOnlySet<string>? hidden = null) => new(
        info.Id,
        info.Username,
        info.Label,
        info.Vaults.Where(v => names.ContainsKey(v.Key)).ToDictionary(v => names[v.Key], v => KeyRights.ToText(v.Value)),
        info.CreatedAt,
        info.LastUsedAt,
        info.RevokedAt,
        info.ExpiresAt,
        [.. info.LostVaults.Where(v => hidden?.Contains(v) != true)]);

    internal static AdminInvitationView InvitationView(InvitationInfo i) =>
        new(i.Id, i.Role, i.Note, i.CreatedBy, i.CreatedAt, i.ExpiresAt, i.UsedAt, i.UsedBy, i.RevokedAt, StateText(i.State));

    private static string StateText(InvitationState state) => state.ToString().ToLowerInvariant();

    private static CookieOptions SessionCookieOptions() => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.Strict,
        Path = "/",
        IsEssential = true,
    };

    private static void SetSessionCookie(HttpContext http, string secret, bool remember)
    {
        var options = SessionCookieOptions();
        // The browser drops it when the session would end anyway; the server checks both limits regardless.
        options.MaxAge = remember ? Sessions.RememberedAbsoluteTimeout : Sessions.AbsoluteTimeout;
        http.Response.Cookies.Append(CallerMiddleware.SessionCookie, secret, options);
    }

    internal static void ClearSessionCookie(HttpContext http) => http.Response.Cookies.Delete(CallerMiddleware.SessionCookie, SessionCookieOptions());

    private static async Task<Ok<PreferencesView>> PreferencesAsync(RequestCaller caller, UserCatalog users, CancellationToken ct) =>
        TypedResults.Ok(new PreferencesView(await users.AsksPasswordForDownloadsAsync(caller.User!.Id, ct)));

    private static async Task<Ok<PreferencesView>> SetPreferencesAsync(
        PreferencesRequest body, HttpContext http, RequestCaller caller, UserCatalog users, Sessions sessions, AccountLimits limits, ILoggerFactory logs,
        CancellationToken ct)
    {
        var user = caller.User!;
        if (!body.AskPasswordForDownloads && await users.AsksPasswordForDownloadsAsync(user.Id, ct))
        {
            // The same limit as the export's ticket: both are a password check behind a session.
            await RequirePasswordAsync(
                http, caller, new(body.Password, body.Code), "Turning off the password for downloads of several files needs your password.", users, sessions, limits, ct);
            Log(logs).LogInformation("User {UserId} turned off the password for downloads of several files", user.Id);
        }

        await users.SetAsksPasswordForDownloadsAsync(user.Id, body.AskPasswordForDownloads, ct);
        return TypedResults.Ok(new PreferencesView(body.AskPasswordForDownloads));
    }

    /// <summary>The counterpart of <see cref="PasswordGivenAsync"/>: a wrong one counts against the session, which
    /// ends if it is remembered and this is the fifth in a row or the tenth in all; the user's open pairing codes go
    /// with it. Called by <see cref="ApiErrors.Filter"/> for every <see cref="WrongPasswordException"/>, so a check
    /// only has to throw that.</summary>
    internal static async Task PasswordWrongAsync(HttpContext http, CancellationToken ct)
    {
        if (!http.Request.Cookies.TryGetValue(CallerMiddleware.SessionCookie, out var secret)) return;
        if (await http.RequestServices.GetRequiredService<Sessions>().PasswordWrongAsync(secret, ct) is { } userId)
        {
            http.RequestServices.GetRequiredService<Pairings>().DropAll(userId);
            Log(http.RequestServices.GetRequiredService<ILoggerFactory>()).LogInformation("Ended a remembered session of user {UserId} after too many wrong passwords", userId);
        }
    }
}

/// <summary>The user's own settings. <c>askPasswordForDownloads</c>: "Ask for my password when downloading several
/// files" (default true), see <c>GET /api/files/{vault}/zip</c>.</summary>
public sealed record PreferencesView(bool AskPasswordForDownloads);

/// <summary>A change of the preferences. Turning <c>askPasswordForDownloads</c> off needs <c>password</c>: it is a
/// protection a stolen session alone must not be able to drop.</summary>
public sealed record PreferencesRequest(bool AskPasswordForDownloads, string? Password = null, string? Code = null);
