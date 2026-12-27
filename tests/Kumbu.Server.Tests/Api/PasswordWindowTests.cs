// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Drives;
using Kumbu.Server.Tests.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>The guard of "keep me signed in": with its normal window closed, a remembered session makes no new
/// credential, widens no rights and exports nothing until the password is given again.</summary>
[Collection("app")]
public sealed class PasswordWindowTests(KumbuAppFactory app)
{
    private const string Callback = "https://claude.test/cb";
    private const string SessionOnlySentence = "This needs a signed-in session: API keys, connected apps and the dev token can't do it.";

    private static readonly byte[] Pdf = "%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"u8.ToArray();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The time of the timed host, starting at the real time in whole seconds (MongoDB keeps milliseconds).</summary>
    private readonly FakeTimeProvider _time = new(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));

    private WebApplicationFactory<Program> Timed(bool drives = false) => app.PublicApi.WithWebHostBuilder(b =>
    {
        if (drives) b.UseSetting("Kumbu:Mounts:WebDav", "true");
        b.ConfigureServices(s =>
        {
            s.RemoveAll<TimeProvider>();
            s.AddSingleton<TimeProvider>(_time);
        });
    });

    /// <summary>31 minutes without a request: a remembered session's window closes, the session stays.</summary>
    private void CloseWindow() => _time.Advance(TimeSpan.FromMinutes(31));

    private static async Task ConfirmAsync(RestClient user)
    {
        using var confirmed = await user.SendAsync(HttpMethod.Post, "/api/session/confirm", new { password = RestClient.Password });
        Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);
    }

    /// <summary>Whether the window is open, as the session reads it; <paramref name="person"/>: as the person's request,
    /// which counts as the session's use.</summary>
    private static async Task<bool> WindowOpenAsync(RestClient user, bool person = false)
    {
        using var session = await user.SendAsync(HttpMethod.Get, "/api/session", headers: person ? new Dictionary<string, string> { [SessionUse.UseHeader] = "1" } : null);
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        return (await RestClient.JsonAsync(session))["passwordWindowOpen"]!.GetValue<bool>();
    }

    private static async Task AssertPasswordRequiredAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal("password-required", body["type"]?.GetValue<string>());
        Assert.Equal("This needs your password again: confirm it with POST /api/session/confirm.", body["error"]!.GetValue<string>());
    }

    private static object ReadArbeit => new { name = "agent", vaults = new Dictionary<string, string> { ["Arbeit"] = "read" } };

    private static Task<HttpResponseMessage> CreateKeyAsync(RestClient user) => user.SendAsync(HttpMethod.Post, "/api/keys", ReadArbeit);

    private static async Task<JsonArray> ListAsync(RestClient user, string path)
    {
        using var response = await user.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await RestClient.JsonAsync(response)).AsArray();
    }

    private static async Task<string> TicketAsync(RestClient user)
    {
        using var response = await user.SendAsync(HttpMethod.Post, "/api/export/ticket", new { password = RestClient.Password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await RestClient.JsonAsync(response))["ticket"]!.GetValue<string>();
    }

    private static string WithTicket(string url, string ticket) => url + (url.Contains('?', StringComparison.Ordinal) ? "&" : "?") + "ticket=" + Uri.EscapeDataString(ticket);

    /// <summary>Another user, made by the admin's hand in the catalogue: its id and username.</summary>
    private static async Task<(string Id, string Username)> OtherUserAsync(WebApplicationFactory<Program> api)
    {
        var username = "u" + Guid.NewGuid().ToString("N")[..12];
        var (user, _) = await api.Services.GetRequiredService<UserCatalog>().CreateAsync(username, RestClient.Password, Roles.User, Ct);
        return (user.Id, username);
    }

    private static async Task<string> ConnectionAsync(RestClient user)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/connections", ReadArbeit);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
    }

    private static IEnumerable<RouteEndpoint> Endpoints(WebApplicationFactory<Program> api) =>
        api.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>();

    private static string Name(RouteEndpoint e) => $"{e.Metadata.GetMetadata<IHttpMethodMetadata>()!.HttpMethods[0]} {e.RoutePattern.RawText}";

    private static readonly string[] Guarded =
    [
        "GET /api/export",
        "GET /api/vaults/{vault}/checkpoints/{name}/export",
        "GET /api/vaults/{vault}/export",
        "POST /api/connections/",
        "POST /api/dav-shares",
        "POST /api/keys",
        "POST /api/vaults/{vault}/pairing",
        "POST /api/vaults/{vault}/invitations",
        "POST /api/vaults/{vault}/memberships/{id}/confirm",
        "PUT /api/connections/{id}/vaults",
        "PUT /api/publications/{vault}/{**path}",
        "POST /api/skills/shared",
        "POST /api/skills/shared/{id}/update",
        "PUT /api/account/embeddings-key",
        "PUT /api/voice/key",
        "PUT /api/ai/keys/{provider}",
        "PUT /api/admin/voice/users/{id}",
        "PUT /api/admin/providers/connections/{id}/key",
        "PUT /api/admin/providers/connections/{id}/rows/{cap}/key",
        "PUT /api/admin/providers/users/{id}",
        "PUT /api/admin/providers/capabilities/{cap}",
        "PUT /api/admin/providers/capabilities/{cap}/voice",
        "POST /api/admin/providers/connections",
        "PATCH /api/admin/providers/connections/{id}",
        "POST /api/account/fetch-sites",
        "PUT /api/account/fetch-sites/{id}",
        "PUT /api/account/fetch-sites/any-host",
        "POST /api/account/fetch-sources/confirm",
        "POST /api/account/two-factor/setup",
        "PUT /api/account/zotero",
        "GET /api/account/drive-versions/export",
        "DELETE /api/account/drive-versions",
        "DELETE /api/account/drive-versions/{id}",
    ];

    private const string Wikipedia = "public encyclopaedia text read or added in her own vault, and her language choice: nothing account-sensitive";
    private const string Zotero = "her own Zotero items read with her own key, added to or updated in vaults she writes to, or counted there: it grants nothing (Zotero items design §5)";
    private const string Drive = "her own server's files through her own credentials, brought into a vault of hers: no credential of Kumbu²'s, no right widened, "
        + "none of her notes sent out; unlike the guarded fetch sites, agents reach only the files of its listing, at an address fixed when she adds it";
    private const string DriveFile = "a file of her own server, as a note of her own: a change and a deletion leave a copy, whose deletion needs the window";
    private const string Reading = "reading: the session reads anyway";
    private const string CleaningUp = "revoking and signing out are never guarded";
    private const string OwnPassword = "asks for the password itself, which opens the window";
    private const string EndsTheSession = "asks for the password itself; ends the session";
    private const string GrantingInline = "guarded inline: only granting needs the window";

    /// <summary>Every session-only endpoint without the marker, and why. A new one fails the test until someone decides.</summary>
    private static readonly Dictionary<string, string> DeliberatelyOpen = new(StringComparer.Ordinal)
    {
        ["GET /api/session"] = Reading,
        ["GET /api/keys"] = Reading,
        ["GET /api/dav-shares"] = Reading,
        ["GET /api/admin/users"] = Reading,
        ["GET /api/admin/deletions"] = Reading,
        ["GET /api/admin/server"] = Reading,
        ["GET /api/admin/invitations"] = Reading,
        ["GET /api/account/storage"] = Reading,
        ["GET /api/account/preferences"] = Reading,
        ["GET /api/connections/"] = Reading,
        ["GET /api/oauth/requests/{id}"] = Reading,
        ["GET /api/vaults/{vault}/access"] = Reading,
        ["GET /api/search/earlier"] = Reading,
        ["GET /api/changes"] = Reading,
        ["GET /api/vaults/{vault}/activity"] = Reading,
        ["GET /api/recent"] = Reading,
        ["GET /api/write-activity"] = Reading,
        ["GET /api/callouts"] = Reading,
        ["POST /api/vault-invitations/peek"] = Reading,
        ["POST /api/console/"] = Reading,
        ["GET /api/vaults/{vault}/memberships/{id}"] = Reading,
        ["GET /api/vault-events"] = Reading,
        ["GET /api/member-notices"] = Reading,
        ["DELETE /api/member-notices/{id}"] = CleaningUp,
        ["POST /api/vaults/{vault}/memberships/{id}/decline"] = "declining and withdrawing reduce access: never guarded",
        ["DELETE /api/vaults/{vault}/memberships/{id}"] = "declining and withdrawing reduce access: never guarded",
        ["POST /api/vaults/{vault}/memberships/{id}/revoke"] = "revoking and leaving reduce access: never guarded",
        ["POST /api/memberships/{id}/leave"] = "revoking and leaving reduce access: never guarded",
        ["PUT /api/memberships/{id}/alias"] = "the member's own name for the vault, in her own namespace: it widens no access",
        ["PUT /api/vaults/{vault}/not-for-ai"] = "a warning sign on the vault (ADR 0144): it widens no access and locks nobody out",
        ["POST /api/memberships/{id}/provider-seen"] = "the member's own consent for her own searches: it widens no access to the vault",
        ["POST /api/vault-invitations/accept"] = "the owner's secret is the grant: it gives the caller's credentials nothing",
        ["POST /api/folders/trash"] = "moves an archived folder to the vault's trash, as deleting a note does: vault content under the write right, not the account",
        ["POST /api/replace/preview"] = "finds or previews a replace: it reads and writes nothing beyond what the caller's vault rights allow (find and replace spec)",
        ["POST /api/replace"] = "edits notes as saving them does, in one changeset that can be restored: vault content under the write right, not the account",
        ["POST /api/tags/rename/preview"] = "previews a tag rename: it reads and writes nothing beyond what the caller's vault rights allow (teamwork spec §3)",
        ["POST /api/tags/rename"] = "edits notes as saving them does, in one changeset that can be reverted: vault content under the write right, not the account",
        ["POST /api/vaults/{vault}/changesets/{id}/preview"] = "previews a revert: it reads the vault's history and writes nothing (teamwork spec §2)",
        ["POST /api/vaults/{vault}/changesets/{id}/revert"] = "restores vault content as a restore of a version does: under the write right, recorded as a restore, not the account",
        ["GET /api/vaults/{vault}/mentions"] = Reading,
        ["DELETE /api/session"] = CleaningUp,
        ["DELETE /api/keys/{id}"] = CleaningUp,
        ["DELETE /api/dav-shares/{id}"] = CleaningUp,
        ["DELETE /api/admin/invitations/{id}"] = CleaningUp,
        ["DELETE /api/connections/{id}"] = CleaningUp,
        ["POST /api/sessions/end-others"] = CleaningUp,
        ["POST /api/sessions/{id}/end"] = CleaningUp,
        ["GET /api/sessions"] = "reading: the sessions' device labels and times, never a secret",
        ["GET /api/account/credentials"] = "reading: when the password was set and the recovery key made, never either",
        ["POST /api/password"] = EndsTheSession,
        ["POST /api/recovery-key"] = OwnPassword,
        ["POST /api/account/delete"] = EndsTheSession,
        ["POST /api/account/reencrypt"] = OwnPassword,
        ["POST /api/admin/users/{id}/delete"] = OwnPassword,
        ["POST /api/admin/deletions/repeat"] = OwnPassword,
        ["POST /api/vaults/{vault}/delete"] = OwnPassword,
        ["POST /api/vaults/{vault}/rekey"] = OwnPassword,
        ["POST /api/export/ticket"] = OwnPassword,
        ["POST /api/session/confirm"] = OwnPassword,
        ["GET /api/account/two-factor"] = Reading,
        ["POST /api/account/two-factor"] = OwnPassword,
        ["POST /api/account/two-factor/recovery-codes"] = OwnPassword,
        ["POST /api/account/two-factor/delete"] = OwnPassword,
        ["POST /api/admin/users/{id}/two-factor/delete"] = OwnPassword,
        ["PUT /api/account/preferences"] = "turning the download password off needs the password; on is safe",
        ["GET /api/account/calendar"] = Reading,
        ["PUT /api/account/calendar"] = "the calendar's time zone and week: preferences, they widen no access",
        ["GET /api/account/favourites"] = Reading,
        ["GET /api/account/fetch-sites"] = Reading,
        ["GET /api/account/fetch-sources"] = Reading,
        ["GET /api/account/fetch-sources/list"] = Reading,
        ["GET /api/account/filters"] = Reading,
        ["POST /api/account/fetch-sources/fetch"] = "a table's Update from source: only from sites she allowed and sources she confirmed, both behind the window; it widens no access",
        ["GET /api/account/fetches"] = Reading,
        // Wikipedia (mount vaults design §7): public encyclopaedia text read or added in her own vault; nothing account-sensitive.
        ["GET /api/wikipedia/search"] = Wikipedia,
        ["GET /api/wikipedia/meanings"] = Wikipedia,
        ["GET /api/wikipedia/state"] = Wikipedia,
        ["GET /api/wikipedia/text"] = Wikipedia,
        ["POST /api/wikipedia/articles"] = Wikipedia,
        ["POST /api/wikipedia/update"] = Wikipedia,
        ["POST /api/wikipedia/main"] = Wikipedia,
        ["GET /api/account/wikipedia"] = Wikipedia,
        ["PUT /api/account/wikipedia"] = Wikipedia,
        ["GET /api/account/zotero"] = Reading,
        ["DELETE /api/account/zotero"] = "forgetting her Zotero key reduces what goes out",
        ["GET /api/zotero/search"] = Zotero,
        ["GET /api/zotero/collections"] = Zotero,
        ["POST /api/zotero/items"] = Zotero,
        ["POST /api/zotero/update"] = Zotero,
        ["DELETE /api/zotero/items/blocks"] = Zotero,
        ["GET /api/zotero/state"] = Zotero,
        ["GET /api/zotero/private"] = Zotero,
        // Drives (WebDAV drives design §3): what a drive reaches, the person signed in to on her server herself.
        ["GET /api/account/drives"] = Reading,
        ["POST /api/drives/connect"] = Drive,
        ["GET /api/drives/browse"] = Reading,
        ["GET /api/drives/count"] = Reading,
        ["POST /api/drives"] = Drive,
        ["GET /api/drives/{vault}/settings"] = Reading,
        ["PUT /api/drives/{vault}/picks"] = Drive,
        ["PUT /api/drives/{vault}/password"] = "a password her server took already (a probe): it widens no access in Kumbu²",
        ["PUT /api/drives/{vault}/agents"] = GrantingInline,
        ["PUT /api/drives/{vault}/writing"] = "her own server's files, changed only by this session: an agent asks, and no credential gets a right it lacked (ADR 0209)",
        ["GET /api/drives/{vault}/text/{**path}"] = Reading,
        ["PUT /api/drives/{vault}/text/{**path}"] = DriveFile,
        ["GET /api/drives/{vault}/state/{**path}"] = Reading,
        ["PUT /api/drives/{vault}/files/{**path}"] = DriveFile,
        ["DELETE /api/drives/{vault}/files/{**path}"] = DriveFile,
        ["GET /api/account/drive-versions"] = Reading,
        ["GET /api/account/drive-versions/{id}/content"] = Reading,
        ["PUT /api/account/drive-versions/days"] = "how long later copies are kept, 30 days at least: it takes none away and widens no access",
        ["POST /api/account/drive-versions/{id}/restore"] = DriveFile,
        ["GET /api/account/drive-writes"] = Reading,
        ["GET /api/account/drive-writes/export"] = Reading,
        // Nextcloud's sign-in (§3.4): she signs in on her instance's own page; the app password stays on the server.
        ["PUT /api/drives/{vault}/writing"] = "her own server's files, changed only by this session: an agent asks, and no credential gets a right it lacked (ADR 0209)",
        ["POST /api/drives/nextcloud"] = Drive,
        ["POST /api/drives/nextcloud/{flow}/poll"] = Drive,
        ["DELETE /api/drives/nextcloud/{flow}"] = CleaningUp,
        ["POST /api/drives/{vault}/nextcloud"] = Drive,
        ["DELETE /api/account/fetch-sites/{id}"] = "removing a site only narrows where agents may fetch",
        ["PUT /api/account/favourites"] = "what the palette shows first: a preference, it widens no access",
        ["GET /api/watches/"] = Reading,
        ["PUT /api/watches/{vault}/{**path}"] = "watching a note or folder: a preference, it widens no access",
        ["DELETE /api/watches/{vault}/{**path}"] = "ending a watch only narrows what What's on counts",
        ["POST /api/watches/seen/{vault}/{**path}"] = "marking changes seen: a preference, it widens no access",
        ["GET /api/account/vault-icons"] = Reading,
        ["PUT /api/account/vault-icons/{vault}"] = "her own emoji beside a vault's name: a preference, it widens no access",
        ["GET /api/account/settings"] = Reading,
        ["PATCH /api/account/settings"] = "her language, voice, orders and the like: preferences, they widen no access",
        ["POST /api/vaults"] = "a new empty vault reaches nothing new",
        ["PUT /api/vaults/{vault}/embeddings"] = "deliberate exception, security-architecture.md",
        ["PUT /api/vaults/{vault}/properties/semantic"] = "as its sibling /embeddings: which properties go to the provider the owner already chose, in her session (ADR 0054)",
        ["POST /api/vaults/{vault}/trash/purge"] = "guarded inline: the password in the body, else the window (WebDAV design §3.11)",
        ["PUT /api/vaults/{vault}/name"] = "the owner's name for her vault: undone by renaming again, it removes no access (rename spec §1.4)",
        ["GET /api/files/{vault}/zip"] = "guarded inline: the ticket when the window is closed",
        ["POST /api/files/{vault}/zip"] = "guarded inline: the ticket when the window is closed",
        ["POST /api/oauth/requests/{id}/decision"] = GrantingInline,
        ["PATCH /api/admin/users/{id}"] = "guarded inline: every change to another account needs the window",
        ["POST /api/admin/invitations"] = GrantingInline,
        ["GET /api/admin/access-requests/"] = Reading,
        ["POST /api/admin/access-requests/{id}/invite"] = "guarded inline: an invitation is a new way in, as POST /api/admin/invitations",
        ["POST /api/admin/access-requests/{id}/decline"] = "declining deletes a stranger's request: it grants nothing",
        ["POST /api/admin/access-requests/decline-all"] = "declining deletes strangers' requests: it grants nothing",
        ["PUT /api/vaults/{vault}/memberships/{id}/role"] = GrantingInline,
        ["GET /api/publications"] = Reading,
        ["GET /api/vaults/{vault}/publications"] = Reading,
        ["GET /api/publications/{vault}/{**path}"] = Reading,
        ["GET /api/publication-previews/{vault}/{**path}"] = Reading,
        ["POST /api/publications/{vault}/{**path}"] = "guarded inline: the password in the body, else the window (publish decision 9)",
        ["DELETE /api/publications/{vault}/{**path}"] = "withdrawing reduces what is out: never guarded",
        ["PATCH /api/publications/{vault}/{**path}"] = "guarded inline: turning following on needs the window, turning it off reduces what goes out (ADR 0101)",
        ["PUT /api/publication-expiry/{vault}/{**path}"] = "guarded inline: a later expiry or none needs the window, an earlier one narrows the way in (ADR 0128)",
        ["PUT /api/publication-password/{vault}/{**path}"] = "guarded inline: a new password or none needs the window, a first one narrows the way in (ADR 0128)",
        ["PUT /api/unpublishable/{vault}/{**path}"] = "a mark reduces what can go out: never guarded",
        ["DELETE /api/unpublishable/{vault}/{**path}"] = "the owner's own mark, lifted in her session: it publishes nothing",
        ["PUT /api/keys/{id}/instructions"] = "how skills reach a key's instructions: a preference about a text, no right (skills spec §3.4)",
        ["PUT /api/connections/{id}/instructions"] = "how skills reach a connection's instructions: a preference about a text, no right (skills spec §3.4)",
        ["PUT /api/keys/{id}/fetch"] = GrantingInline,
        ["PUT /api/connections/{id}/fetch"] = GrantingInline,
        ["GET /api/skills/"] = Reading,
        ["GET /api/skills/find"] = Reading,
        ["POST /api/skills/copy"] = "an ordinary content write between vaults the caller already writes to, as a note move: it grants and exports nothing (skills spec §5)",
        ["POST /api/skills/move"] = "an ordinary content write between vaults the caller already writes to, as a note move: it grants and exports nothing (skills spec §5)",
        ["POST /api/skills/add"] = "a content write into a vault the caller already writes to, from a link anyone holding it may open: it grants and exports nothing (skills spec §3.12)",
        ["POST /api/skills/add/preview"] = "shows what a link anyone holding it may open on the skill page: it reads no vault and grants nothing",
        ["GET /api/skills/zip"] = "guarded inline: the ticket when the window is closed, as the files ZIP (a system skill needs none)",
        ["GET /api/skills/shared"] = Reading,
        ["DELETE /api/skills/shared/{id}"] = "withdrawing a skill's link reduces what is out: never guarded, as a note's",
        ["DELETE /api/account/skills-notice"] = "dismissing the notice of a renamed vault grants nothing",
        ["GET /api/account/embeddings-key"] = "reading: only the key's last four characters, never the key (BYOK spec)",
        ["DELETE /api/account/embeddings-key"] = "removing the key brings its vaults back to this server: it reduces what goes out",
        ["POST /api/account/discreet/pin"] = OwnPassword,
        ["POST /api/account/discreet/reveal"] = "the PIN is its check, limited and counted; it shows only vaults the session already opens",
        ["POST /api/account/discreet/hide"] = "hiding vaults grants nothing",
        ["PUT /api/account/discreet/vaults/{vault}"] = "only while the PIN shows the vaults; marking hides, and grants nothing",
        ["PUT /api/protection"] = "a read-only mark on what the session may already change; it grants nothing, and clearing it gives back only the writes the session had",
        ["PUT /api/account/discreet/open-note"] = "names the note open in a vault the session already shows; it lets that one note be saved a little later, and grants nothing",
        ["GET /api/skills/marketplaces"] = Reading,
        ["POST /api/skills/marketplaces"] = "a repository's name on her own list: it asks GitHub nothing and grants nothing (skills spec §3.9)",
        ["DELETE /api/skills/marketplaces/{owner}/{repo}"] = "a repository's name off her own list reduces what she browses: it grants nothing",
        ["GET /api/skills/marketplaces/{owner}/{repo}"] = "reading a public repository's listing: nothing of hers goes out, nothing is granted (skills spec §3.9)",
        ["GET /api/skills/marketplaces/{owner}/{repo}/skill"] = "reading a public repository's skill: nothing of hers goes out, nothing is granted (skills spec §3.9)",
        ["POST /api/skills/updates/check"] = "asking her copies' sources whether they changed: it changes no content and grants nothing (skills spec §3.10)",
        ["GET /api/skills/updates/review"] = "diffing her copy against its sealed source's new version: nothing of hers goes out, nothing is granted (skills spec §3.10)",
        ["POST /api/skills/updates/take"] = "a content write from her copy's own sealed source into a vault she already writes to: it grants and exports nothing (skills spec §3.10)",
        ["POST /api/skills/updates/skip"] = "remembering a version she doesn't want: it changes no content and grants nothing (skills spec §3.10)",
        ["POST /api/skills/install"] = "a content write from a public repository into a vault the caller already writes to: it grants and exports nothing (skills spec §3.9)",
        ["GET /api/account/mirror-slots/"] = "reading: the device list's labels and times, never a key or token",
        ["POST /api/account/mirror-slots/"] = "a key for the browser's own copy, no credential: its token opens nothing without a session, and the copy syncs through the routes the session already uses (offline mode design §4.6)",
        ["POST /api/account/mirror-slots/contact"] = "answers the key of a slot the browser made, to a session of its user: it grants nothing (offline mode design §4.6)",
        ["PUT /api/account/mirror-slots/{id}/label"] = "renaming an offline copy in the device list: its key, token and vaults stay as they are",
        ["DELETE /api/account/mirror-slots/{id}"] = "removing this browser's own offline copy reduces what is out; another device's needs the password (the next route)",
        ["POST /api/account/mirror-slots/{id}/remove"] = OwnPassword,
        ["GET /api/voice/"] = "reading: the voice offer and only the own key's last four characters, never the key (voice spec)",
        ["POST /api/voice/token"] = "a dictation session of the caller's own, under her quota: it reads no vault and grants nothing (voice spec, decision 1)",
        ["POST /api/voice/speech"] = "text the person's own browser sends to be read aloud, under her quota: it reads no vault and grants nothing (voice spec, decision 8)",
        ["POST /api/voice/sample"] = "a fixed sample sentence: nothing of hers goes out, nothing is granted (voice spec, decision 6)",
        ["GET /api/voice/voices"] = Reading,
        ["DELETE /api/voice/key"] = "removing the own key reduces what goes out",
        ["GET /api/admin/voice/"] = Reading,
        ["GET /api/admin/providers/"] = "reading: the connections and only their keys' last four characters, never a key (providers admin design §3)",
        ["GET /api/admin/providers/users/{id}"] = "reading: a person's picks and budgets, never a key",
        ["DELETE /api/admin/providers/connections/{id}"] = "removing a connection reduces what goes out",
        ["DELETE /api/admin/providers/connections/{id}/key"] = "removing a key reduces what goes out",
        ["DELETE /api/admin/providers/connections/{id}/rows/{cap}/key"] = "removing a key reduces what goes out",
        ["GET /api/ai/"] = "reading: the AI offer and only the own keys' last four characters, never a key (AI actions spec §10.2)",
        ["DELETE /api/ai/keys/{provider}"] = "removing the own key reduces what goes out",
        ["PUT /api/ai/settings"] = "levels, glossary and remembered choices of the caller's own: it grants nothing",
        ["GET /api/ai/vaults/{vault}"] = Reading,
        ["PUT /api/ai/vaults/{vault}"] = "the caller's own level overrides, and the owner's adult mark and limit on providers and makers, which only choose among the providers each member set up: neither, set or lifted, gives anyone access (ADRs 0186, 0214)",
        ["GET /api/ai/prompts"] = Reading,
        ["GET /api/ai/prompts/acceptance"] = Reading,
        ["POST /api/ai/prompts/accept"] = "the caller's own note that she read a prompt others can change: it changes no content and grants nothing (ADR 0213)",
        ["GET /api/ai/glossary"] = Reading,
        ["GET /api/ai/links"] = Reading,
        ["POST /api/ai/run"] = "a note the session already reads, sent to an upstream on the caller's own key, the answer a proposal she accepts as her own edit: it grants nothing (AI actions spec §10.1)",
        ["POST /api/ai/documents"] = "a PDF the session already reads, sent to an upstream on the caller's own key or allowance, the answer a draft of hers: it grants nothing (understanding documents spec §3)",
        ["GET /api/ai/documents/{id}"] = Reading,
        ["POST /api/ai/documents/{id}/resume"] = "goes on with the caller's own reading, under the same checks as its start",
        ["POST /api/ai/documents/{id}/accept"] = "saves the caller's own draft as new notes where she may write, as an edit of hers: it replaces nothing and grants nothing",
        ["DELETE /api/ai/documents/{id}"] = "ends the caller's own reading and drops its draft",
        ["POST /api/ai/describe"] = "an image the session already sees, sent to an upstream on the caller's own key, the answer hers to insert as her own edit: it grants nothing (understanding documents spec §2)",
        ["GET /api/jobs/"] = Reading,
        ["GET /api/jobs/{kind}/{vault}/files"] = Reading,
        ["POST /api/jobs/semantic-search/{vault}/retry"] = "indexes again what failed, with the provider the owner already chose, where the caller may write: it changes no content and grants nothing (background jobs design §4)",
        ["GET /api/proposals"] = Reading,
        ["GET /api/proposals/count"] = Reading,
        ["GET /api/proposals/{id}"] = Reading,
        ["POST /api/proposals/{id}/approve"] = "a content write the person could make herself, into a vault she writes to, exactly as she saw it: it grants nothing (ADR 0171)",
        ["POST /api/proposals/{id}/reject"] = "drops an agent's proposal: it writes nothing and grants nothing (ADR 0171)",
        ["GET /api/vaults/{vault}/agent-trust"] = Reading,
        ["PUT /api/vaults/{vault}/agent-trust"] = "lets her own agents write without asking where she writes herself, for the people there now: no credential gets a right it lacked (ADR 0171)",
        ["PUT /api/vaults/{vault}/agent-trust/trustable"] = "the owner's choice whether members' agents must always ask: it grants no access (ADR 0171)",
    };

    [Fact]
    public void Exactly_these_endpoints_need_the_password_window()
    {
        var guarded = Endpoints(app.PublicApi).Where(e => e.Metadata.GetMetadata<PasswordWindowMetadata>() is not null).Select(Name).Order(StringComparer.Ordinal);

        Assert.Equal(Guarded.Order(StringComparer.Ordinal), guarded);
    }

    [Fact]
    public void Every_guarded_endpoint_is_session_only()
    {
        Assert.All(
            Endpoints(app.PublicApi).Where(e => e.Metadata.GetMetadata<PasswordWindowMetadata>() is not null),
            e => Assert.NotNull(e.Metadata.GetMetadata<SessionOnlyMetadata>()));
    }

    [Fact]
    public void Every_session_only_endpoint_is_guarded_or_deliberately_open()
    {
        var sessionOnly = Endpoints(app.PublicApi).Where(e => e.Metadata.GetMetadata<SessionOnlyMetadata>() is not null).ToList();

        Assert.Empty(sessionOnly.Where(e => e.Metadata.GetMetadata<PasswordWindowMetadata>() is null && !DeliberatelyOpen.ContainsKey(Name(e))).Select(Name));
        // And the list names no endpoint that is gone or guarded after all.
        Assert.Empty(DeliberatelyOpen.Keys.Except(sessionOnly.Where(e => e.Metadata.GetMetadata<PasswordWindowMetadata>() is null).Select(Name)));
    }

    public static TheoryData<string, bool> GuardedRequests()
    {
        var data = new TheoryData<string, bool>();
        foreach (var request in new[] { "keys", "connections", "connection-vaults", "decision", "pairing", "invitation", "vault-invitation", "activation", "vault-export", "export", "checkpoint-export" })
        {
            data.Add(request, false);
            data.Add(request, true);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(GuardedRequests))]
    public async Task A_guarded_request_needs_the_window(string request, bool open)
    {
        await using var api = Timed();
        var admin = request is "invitation" or "activation";
        var user = await RestClient.NewAsync(api, remember: true, role: admin ? Roles.Admin : Roles.User);

        // Made while the window is open, right after sign-in.
        string? connection = request is "connection-vaults" or "decision" ? await ConnectionAsync(user) : null;
        (string Id, string Username)? deactivated = null;
        if (request == "activation")
        {
            deactivated = await OtherUserAsync(api);
            using var off = await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{deactivated.Value.Id}", new { active = false });
            Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        }

        if (request == "checkpoint-export")
        {
            await user.CreateAsync("plan.md", "# Plan\n");
            using var made = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/checkpoints", new { name = "cp" });
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        CloseWindow();
        if (open) await ConfirmAsync(user);
        // An authorisation request lives 10 minutes: started after the window closed.
        var flow = request == "decision" ? await OAuthFlow.StartAsync(api, user, connection!, await OAuthFlow.RegisterAsync(api, Callback), Callback) : null;

        var url = request switch
        {
            "vault-export" => "/api/vaults/Arbeit/export",
            "export" => "/api/export?vault=Arbeit",
            "checkpoint-export" => "/api/vaults/Arbeit/checkpoints/cp/export",
            _ => null,
        };
        using var response = request switch
        {
            "keys" => await CreateKeyAsync(user),
            "connections" => await user.SendAsync(HttpMethod.Post, "/api/connections", ReadArbeit),
            "connection-vaults" => await user.SendAsync(HttpMethod.Put, $"/api/connections/{connection}/vaults", new { vaults = new Dictionary<string, string> { ["Arbeit"] = "write" } }),
            "decision" => await flow!.DecideAsync(allow: true),
            "pairing" => await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/pairing", new { }),
            "invitation" => await user.SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = Roles.User }),
            // Its password in the body doesn't stand in for the window (collab design §4.1).
            "vault-invitation" => await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/invitations", new { password = RestClient.Password, label = "Bob", role = "write" }),
            "activation" => await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{deactivated!.Value.Id}", new { active = true }),
            _ => await user.GetAsync(url!),
        };

        if (!open)
        {
            await AssertPasswordRequiredAsync(response);
            switch (request)
            {
                case "keys":
                    Assert.Empty(await ListAsync(user, "/api/keys"));
                    break;
                case "connections":
                    Assert.Empty(await ListAsync(user, "/api/connections"));
                    break;
                case "connection-vaults":
                    Assert.Equal("read", (await ListAsync(user, "/api/connections")).Single()!["vaults"]!["Arbeit"]!.GetValue<string>());
                    break;
                case "decision":
                    using (var still = await flow!.GetConsentAsync()) Assert.Equal(HttpStatusCode.OK, still.StatusCode);
                    break;
                case "invitation":
                    // Other tests' admins share the list.
                    Assert.DoesNotContain(await ListAsync(user, "/api/admin/invitations"), i => i!["createdBy"]!.GetValue<string>() == user.User.Id);
                    break;
                case "vault-invitation":
                    Assert.Equal(0, await app.Database.GetCollection<Kumbu.Server.Sharing.MembershipDocument>("memberships").CountDocumentsAsync(m => m.Owner == user.User.Id, cancellationToken: Ct));
                    break;
                case "activation":
                    var listed = (await ListAsync(user, "/api/admin/users")).Single(u => u!["id"]!.GetValue<string>() == deactivated!.Value.Id)!;
                    Assert.False(listed["active"]!.GetValue<bool>());
                    break;
            }

            return;
        }

        switch (request)
        {
            case "keys" or "connections" or "pairing" or "invitation" or "vault-invitation":
                Assert.Equal(HttpStatusCode.Created, response.StatusCode);
                break;
            case "connection-vaults":
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                break;
            case "decision":
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                var redirect = (await RestClient.JsonAsync(response))["redirect"]!.GetValue<string>();
                Assert.True(OAuthFlow.QueryOf(redirect).ContainsKey("code"));
                break;
            case "activation":
                Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
                break;
            default:
                // An export still needs its ticket, whose password opens the window anyway.
                Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
                using (var exported = await user.GetAsync(WithTicket(url!, await TicketAsync(user)))) Assert.Equal(HttpStatusCode.OK, exported.StatusCode);
                break;
        }
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task A_drive_is_opened_to_agents_only_inside_the_window_and_closed_any_time(bool allow, bool open)
    {
        await using var api = Timed(drives: true);
        var user = await RestClient.NewAsync(api, remember: true);
        api.Services.GetRequiredService<DriveIndexer>().RunsOnItsOwn = false;
        var drives = api.Services.GetRequiredService<DriveStore>();
        var drive = await api.Services.GetRequiredService<VaultCatalog>().CreateForUserAsync("Cloud", user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        await drives.SaveSettingsAsync(drive, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, ["/Notes"], null, DriveStatus.Ok), Ct);
        await drives.ChangeAgentsReadAsync(drive, !allow, Ct);
        CloseWindow();
        if (open) await ConfirmAsync(user);

        using var response = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/agents", new { allow });

        // An agent's key may name the drive already, so switching on opens it to keys made before.
        var refused = allow && !open;
        if (refused) await AssertPasswordRequiredAsync(response);
        else Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(allow && !refused, (await drives.SettingsAsync(drive, Ct)).AgentsRead);
    }

    [Theory]
    [InlineData("write", false)]
    [InlineData("write", true)]
    [InlineData("read", false)]
    public async Task A_members_role_is_raised_only_inside_the_window_and_lowered_any_time(string role, bool open)
    {
        await using var api = Timed();
        var alice = await RestClient.NewAsync(api, vault: "Gartenarbeit", remember: true);
        var bob = await RestClient.NewAsync(api, vault: "Work");
        // Raised from read to write, lowered from write to read; maintain takes the password each time (MembershipApiTests).
        var from = role == "read" ? Kumbu.Server.Sharing.MemberRole.Write : Kumbu.Server.Sharing.MemberRole.Read;
        var membership = await Kumbu.Server.Tests.Sharing.Share.ShareWithAsync(alice, bob, "Garten", from);
        CloseWindow();
        if (open) await ConfirmAsync(alice);

        using var response = await alice.SendAsync(HttpMethod.Put, $"/api/vaults/Gartenarbeit/memberships/{membership}/role", new { role });

        var stored = (await Kumbu.Server.Tests.Sharing.Share.MembershipAsync(app.Database, membership)).Role;
        if (role == "write" && !open)
        {
            await AssertPasswordRequiredAsync(response);
            Assert.Equal("read", stored);
        }
        else
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(role, stored);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Deactivating_another_account_needs_the_window(bool open)
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true, role: Roles.Admin);
        var (otherId, _) = await OtherUserAsync(api);
        CloseWindow();
        if (open) await ConfirmAsync(user);

        using var response = await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{otherId}", new { active = false });

        var listed = (await ListAsync(user, "/api/admin/users")).Single(u => u!["id"]!.GetValue<string>() == otherId)!;
        if (open)
        {
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
            Assert.False(listed["active"]!.GetValue<bool>());
        }
        else
        {
            await AssertPasswordRequiredAsync(response);
            Assert.True(listed["active"]!.GetValue<bool>());
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Demoting_another_admin_needs_the_window(bool open)
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true, role: Roles.Admin);
        var (otherId, _) = await api.Services.GetRequiredService<UserCatalog>().CreateAsync("u" + Guid.NewGuid().ToString("N")[..12], RestClient.Password, Roles.Admin, Ct);
        CloseWindow();
        if (open) await ConfirmAsync(user);

        using var response = await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{otherId.Id}", new { role = Roles.User });

        var role = (await ListAsync(user, "/api/admin/users")).Single(u => u!["id"]!.GetValue<string>() == otherId.Id)!["role"]!.GetValue<string>();
        if (open)
        {
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
            Assert.Equal(Roles.User, role);
        }
        else
        {
            await AssertPasswordRequiredAsync(response);
            Assert.Equal(Roles.Admin, role);
        }
    }

    [Fact]
    public async Task What_grants_nothing_or_brings_the_password_passes_with_the_window_closed()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true, role: Roles.Admin);
        var connection = await ConnectionAsync(user);
        var (promotedId, _) = await OtherUserAsync(api);
        CloseWindow();

        var flow = await OAuthFlow.StartAsync(api, user, connection, await OAuthFlow.RegisterAsync(api, Callback), Callback);
        using (var denied = await flow.DecideAsync(allow: false)) Assert.Equal(HttpStatusCode.OK, denied.StatusCode);
        using (var gone = await flow.GetConsentAsync()) Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        Assert.False(await WindowOpenAsync(user));

        using (var promoted = await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{promotedId}", new { role = Roles.Admin, password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.NoContent, promoted.StatusCode);
        }

        Assert.True(await WindowOpenAsync(user));
        CloseWindow();
        using (var invited = await user.SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = Roles.Admin, password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.Created, invited.StatusCode);
        }

        Assert.True(await WindowOpenAsync(user));
    }

    [Fact]
    public async Task The_window_closed_by_12_hours_since_the_password_guards_too()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);

        // Used every 20 minutes: never idle, but 12 hours after the password the window closes.
        for (var minutes = 20; minutes <= 12 * 60; minutes += 20)
        {
            _time.Advance(TimeSpan.FromMinutes(20));
            Assert.Equal(minutes < 12 * 60, await WindowOpenAsync(user, person: true));
        }

        using (var refused = await CreateKeyAsync(user)) await AssertPasswordRequiredAsync(refused);
        await ConfirmAsync(user);
        using var created = await CreateKeyAsync(user);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    [Fact]
    public async Task A_normal_session_is_never_asked()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api);
        _time.Advance(TimeSpan.FromMinutes(29));

        using var created = await CreateKeyAsync(user);

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.Null((await RestClient.JsonAsync(created))["type"]);
        Assert.True(await WindowOpenAsync(user));
    }

    [Fact]
    public async Task Api_keys_and_connections_still_get_403_on_guarded_endpoints()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        var key = await user.KeyAsync("agent", Kumbu.Server.Accounts.KeyRight.Write);

        using var refused = await user.SendAsync(HttpMethod.Post, "/api/keys", ReadArbeit, bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        var body = await RestClient.JsonAsync(refused);
        Assert.Equal(SessionOnlySentence, body["error"]!.GetValue<string>());
        Assert.Null(body["type"]);
    }

    [Fact]
    public async Task A_forged_origin_is_refused_before_the_window_is_asked()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        CloseWindow();

        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/keys")
        {
            Content = new StringContent(JsonSerializer.Serialize(ReadArbeit), Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("Cookie", $"{CallerMiddleware.SessionCookie}={user.Session}");
        request.Headers.Add("Origin", "https://evil.test");
        using var client = api.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri("https://localhost") });
        using var forged = await client.SendAsync(request, Ct);

        Assert.Equal(HttpStatusCode.Forbidden, forged.StatusCode);
        Assert.Null((await RestClient.JsonAsync(forged))["type"]);
    }

    private static async Task TurnDownloadPasswordOffAsync(RestClient user)
    {
        using var off = await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = false, password = RestClient.Password });
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
    }

    private static Task<HttpResponseMessage> PostZipAsync(RestClient user, string? ticket = null)
    {
        var fields = new List<KeyValuePair<string, string>> { new("path", "a.pdf") };
        if (ticket is not null) fields.Add(new("ticket", ticket));
        return user.SendContentAsync(HttpMethod.Post, "/api/files/Arbeit/zip", new FormUrlEncodedContent(fields));
    }

    [Fact]
    public async Task The_files_zip_needs_the_ticket_while_the_window_is_closed()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        await user.CreateFileAsync("a.pdf", Pdf);
        await TurnDownloadPasswordOffAsync(user);
        const string zip = "/api/files/Arbeit/zip?path=a.pdf";

        CloseWindow();
        using (var refused = await user.GetAsync(zip))
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Contains("POST /api/export/ticket", await RestClient.ErrorAsync(refused), StringComparison.Ordinal);
        }

        using (var withTicket = await user.GetAsync(WithTicket(zip, await TicketAsync(user)))) Assert.Equal(HttpStatusCode.OK, withTicket.StatusCode);
        // The ticket's password opened the window.
        using (var after = await user.GetAsync(zip)) Assert.Equal(HttpStatusCode.OK, after.StatusCode);

        CloseWindow();
        using (var refused = await PostZipAsync(user))
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Contains("POST /api/export/ticket", await RestClient.ErrorAsync(refused), StringComparison.Ordinal);
        }

        using (var withTicket = await PostZipAsync(user, await TicketAsync(user))) Assert.Equal(HttpStatusCode.OK, withTicket.StatusCode);
        using (var after = await PostZipAsync(user)) Assert.Equal(HttpStatusCode.OK, after.StatusCode);
    }

    [Fact]
    public async Task The_files_zip_without_the_preference_and_with_the_window_open_needs_no_ticket()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        await user.CreateFileAsync("a.pdf", Pdf);
        await TurnDownloadPasswordOffAsync(user);
        _time.Advance(TimeSpan.FromMinutes(29));

        using var zip = await user.GetAsync("/api/files/Arbeit/zip?path=a.pdf");
        using var posted = await PostZipAsync(user);

        Assert.Equal(HttpStatusCode.OK, zip.StatusCode);
        Assert.Equal(HttpStatusCode.OK, posted.StatusCode);
    }

    [Theory]
    [InlineData("ticket")]
    [InlineData("recovery-key")]
    [InlineData("reencrypt")]
    [InlineData("preferences")]
    [InlineData("rekey")]
    [InlineData("delete-vault")]
    [InlineData("delete-user")]
    [InlineData("repeat-deletions")]
    [InlineData("publish")]
    public async Task Every_password_check_opens_the_window(string action)
    {
        await using var api = Timed();
        var admin = action is "delete-user" or "repeat-deletions";
        var user = await RestClient.NewAsync(api, remember: true, role: admin ? Roles.Admin : Roles.User);
        if (action == "delete-vault")
        {
            using var second = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Alt" });
            Assert.Equal(HttpStatusCode.Created, second.StatusCode);
        }

        if (action == "publish") await user.CreateAsync("plan.md", "# Plan\n");
        var other = action == "delete-user" ? await OtherUserAsync(api) : default;
        CloseWindow();
        var password = RestClient.Password;

        using var response = action switch
        {
            "ticket" => await user.SendAsync(HttpMethod.Post, "/api/export/ticket", new { password }),
            "recovery-key" => await user.SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = password }),
            "reencrypt" => await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password }),
            "preferences" => await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = false, password }),
            "rekey" => await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/rekey", new { password }),
            "delete-vault" => await user.SendAsync(HttpMethod.Post, "/api/vaults/Alt/delete", new { password, confirm = "Alt" }),
            "delete-user" => await user.SendAsync(HttpMethod.Post, $"/api/admin/users/{other.Id}/delete", new { password, confirm = other.Username }),
            "repeat-deletions" => await user.SendAsync(HttpMethod.Post, "/api/admin/deletions/repeat", new { password }),
            "publish" => await user.SendAsync(HttpMethod.Post, "/api/publications/Arbeit/plan.md", new { password }),
            _ => throw new ArgumentOutOfRangeException(nameof(action)),
        };

        Assert.True(response.IsSuccessStatusCode, $"{action}: {(int)response.StatusCode}");
        Assert.True(await WindowOpenAsync(user));
        // Re-encrypting goes on in the background, and a vault being re-keyed makes no key (503) meanwhile.
        if (action == "reencrypt") return;
        using var created = await CreateKeyAsync(user);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    [Fact]
    public async Task A_wrong_password_on_a_ticket_leaves_the_window_closed()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        CloseWindow();

        using (var wrong = await user.SendAsync(HttpMethod.Post, "/api/export/ticket", new { password = "not the password at all" }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        }

        using var refused = await CreateKeyAsync(user);
        await AssertPasswordRequiredAsync(refused);
    }

    [Theory]
    [InlineData("delete-vault")]
    [InlineData("rekey")]
    public async Task A_wrong_password_on_a_vault_action_leaves_the_window_closed(string action)
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        CloseWindow();
        var password = "not the password at all";

        using (var wrong = action == "rekey"
            ? await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/rekey", new { password })
            : await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/delete", new { password, confirm = "Arbeit" }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        }

        using var refused = await CreateKeyAsync(user);
        await AssertPasswordRequiredAsync(refused);
    }

    private const string Wrong = "not the password at all";

    private static async Task ConfirmWrongAsync(RestClient user, int times)
    {
        for (var i = 0; i < times; i++)
        {
            using var wrong = await user.SendAsync(HttpMethod.Post, "/api/session/confirm", new { password = Wrong });
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
            Assert.Equal("The password is wrong.", await RestClient.ErrorAsync(wrong));
        }
    }

    private static async Task<HttpStatusCode> SessionStatusAsync(RestClient user)
    {
        using var session = await user.GetAsync("/api/session");
        return session.StatusCode;
    }

    private static Task<BsonDocument> RawSlotAsync(WebApplicationFactory<Program> api, RestClient user) =>
        api.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>("user_slots")
            .Find(new BsonDocument { ["user"] = user.User.Id, ["kind"] = UserSlotDocument.Session }).SingleAsync(Ct);

    [Fact]
    public async Task Four_wrong_passwords_keep_a_remembered_session_and_the_fifth_ends_it()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);

        await ConfirmWrongAsync(user, 4);
        Assert.Equal(HttpStatusCode.OK, await SessionStatusAsync(user));
        Assert.Equal(4, (await RawSlotAsync(api, user))["wrongPasswords"].AsInt32);

        await ConfirmWrongAsync(user, 1);
        Assert.Equal(HttpStatusCode.Unauthorized, await SessionStatusAsync(user));
    }

    [Fact]
    public async Task A_right_password_resets_the_count_of_wrong_ones()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        await ConfirmWrongAsync(user, 4);

        await ConfirmAsync(user);

        Assert.False((await RawSlotAsync(api, user)).Contains("wrongPasswords"));
        Assert.Equal(HttpStatusCode.OK, await SessionStatusAsync(user));
    }

    [Fact]
    public async Task Wrong_passwords_never_end_a_normal_session()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api);

        await ConfirmWrongAsync(user, 5);

        Assert.Equal(HttpStatusCode.OK, await SessionStatusAsync(user));
        Assert.False((await RawSlotAsync(api, user)).Contains("wrongPasswords"));
    }

    /// <summary>Every password check behind a session counts, whatever it guards: a new one belongs here.</summary>
    [Theory]
    [InlineData("ticket")]
    [InlineData("recovery-key")]
    [InlineData("reencrypt")]
    [InlineData("preferences")]
    [InlineData("rekey")]
    [InlineData("delete-vault")]
    [InlineData("delete-user")]
    [InlineData("repeat-deletions")]
    [InlineData("invite-admin")]
    [InlineData("make-admin")]
    [InlineData("password")]
    [InlineData("delete-account")]
    [InlineData("raise-to-maintain")]
    [InlineData("publish")]
    public async Task A_wrong_password_on_any_check_counts_towards_the_five(string action)
    {
        await using var api = Timed();
        var admin = action is "delete-user" or "repeat-deletions" or "invite-admin" or "make-admin";
        var user = await RestClient.NewAsync(api, remember: true, role: admin ? Roles.Admin : Roles.User);
        var other = action is "delete-user" or "make-admin" ? await OtherUserAsync(api) : default;
        var membership = action is "raise-to-maintain"
            ? await Kumbu.Server.Tests.Sharing.Share.ShareWithAsync(user, await RestClient.NewAsync(api, vault: "Work"), "Garten", Kumbu.Server.Sharing.MemberRole.Read)
            : null;
        await ConfirmWrongAsync(user, 4);
        const string password = Wrong;

        using (var response = action switch
        {
            "ticket" => await user.SendAsync(HttpMethod.Post, "/api/export/ticket", new { password }),
            "recovery-key" => await user.SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = password }),
            "reencrypt" => await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password }),
            "preferences" => await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = false, password }),
            "rekey" => await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/rekey", new { password }),
            "delete-vault" => await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/delete", new { password, confirm = "Arbeit" }),
            "delete-user" => await user.SendAsync(HttpMethod.Post, $"/api/admin/users/{other.Id}/delete", new { password, confirm = other.Username }),
            "repeat-deletions" => await user.SendAsync(HttpMethod.Post, "/api/admin/deletions/repeat", new { password }),
            "invite-admin" => await user.SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = Roles.Admin, password }),
            "make-admin" => await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{other.Id}", new { role = Roles.Admin, password }),
            "password" => await user.SendAsync(HttpMethod.Post, "/api/password", new { oldPassword = password, newPassword = "another long passphrase here" }),
            "delete-account" => await user.SendAsync(HttpMethod.Post, "/api/account/delete", new { password, confirm = user.Username }),
            "raise-to-maintain" => await user.SendAsync(HttpMethod.Put, $"/api/vaults/Arbeit/memberships/{membership}/role", new { role = "maintain", password }),
            "publish" => await user.SendAsync(HttpMethod.Post, "/api/publications/Arbeit/plan.md", new { password }),
            _ => throw new ArgumentOutOfRangeException(nameof(action)),
        })
        {
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        Assert.Equal(HttpStatusCode.Unauthorized, await SessionStatusAsync(user));
    }

    [Fact]
    public async Task Polling_the_board_moves_no_clock_of_a_remembered_session()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        using (var created = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/board")) Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var slots = api.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserSlotDocument>("user_slots");
        Task<UserSlotDocument> SlotAsync() => slots.Find(s => s.User == user.User.Id && s.Kind == UserSlotDocument.Session).SingleAsync(Ct);
        var before = (await SlotAsync()).LastUsedAt;

        // An open board tab asks every 5 seconds; every 5 minutes is enough to show that none of it counts as use.
        for (var minutes = 5; minutes <= 35; minutes += 5)
        {
            _time.Advance(TimeSpan.FromMinutes(5));
            using var board = await user.GetAsync("/api/vaults/Arbeit/board");
            Assert.Equal(HttpStatusCode.OK, board.StatusCode);
        }

        Assert.Equal(before, (await SlotAsync()).LastUsedAt);
        Assert.False(await WindowOpenAsync(user));
    }

    [Fact]
    public async Task Switching_embeddings_is_not_guarded()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        CloseWindow();

        using var switched = await user.SendAsync(HttpMethod.Put, "/api/vaults/Arbeit/embeddings", new { provider = "internal" });

        Assert.Equal(HttpStatusCode.OK, switched.StatusCode);
    }
}
