// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Reflection;
using Kumbu.Core.Sh;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Server;

namespace Kumbu.Server.Tests.Proposals;

/// <summary>
/// ADR 0208: every way the server has to change content stands in the table of
/// docs/superpowers/specs/2026-12-22-changes-outside-own-vaults-design.md. A new route that isn't a read, a new shell command
/// or MCP tool fails here until it is listed: by hand on purpose, under the row it belongs to (a way of its own gets its
/// own row there, and a test of what the row says), or after "- " with why it changes no content. A new
/// subcommand of a command, or action of a tool, isn't seen here; whoever reviews it looks for its row.
/// </summary>
[Collection("app")]
public sealed class ChangePathListTests(KumbuAppFactory app)
{
    private static readonly Dictionary<string, string[]> Routes = new()
    {
        ["S1"] =
        [
            "PUT /api/notes/{vault}/{**path}",
        ],
        ["S3"] =
        [
            "PUT /api/agent-upload/{token}",
            "PUT /api/files/{vault}/{**path}",
        ],
        ["S4"] =
        [
            "POST /api/upload/{vault}/{**folder}",
        ],
        ["S5"] =
        [
            "POST /api/replace",
        ],
        ["S6"] =
        [
            "POST /api/tags/rename",
        ],
        ["S7"] =
        [
            "DELETE /api/files/{vault}/{**path}",
            "DELETE /api/notes/{vault}/{**path}",
            "POST /api/folders/trash",
        ],
        ["S8"] =
        [
            "POST /api/move",
            "POST /api/skills/move",
        ],
        ["S9"] =
        [
            "POST /api/copy",
            "POST /api/skills/add",
            "POST /api/skills/copy",
            "POST /api/skills/install",
        ],
        ["S11"] =
        [
            "POST /api/skills/updates/take",
        ],
        ["S12"] =
        [
            "POST /api/restore/{vault}/{**path}",
        ],
        ["S13"] =
        [
            "POST /api/vaults/{vault}/checkpoints",
        ],
        ["S14"] =
        [
            "POST /api/vaults/{vault}/checkpoints/{name}/restore",
        ],
        ["S15"] =
        [
            "DELETE /api/vaults/{vault}/checkpoints/{name}",
        ],
        ["S16"] =
        [
            "POST /api/vaults/{vault}/changesets/{id}/revert",
        ],
        ["S17"] =
        [
            "POST /api/vaults/{vault}/board/",
            "POST /api/vaults/{vault}/board/cards",
            "POST /api/vaults/{vault}/board/move",
            "POST /api/vaults/{vault}/board/rename-column",
            "POST /api/vaults/{vault}/board/update",
        ],
        ["S18"] =
        [
            "POST /api/vaults/{vault}/calendar/close",
            "POST /api/vaults/{vault}/calendar/entries",
            "POST /api/vaults/{vault}/calendar/later",
            "POST /api/vaults/{vault}/calendar/move",
            "POST /api/vaults/{vault}/calendar/reopen",
            "POST /api/vaults/{vault}/calendar/set",
            "POST /api/vaults/{vault}/calendar/this-week",
            "POST /api/vaults/{vault}/calendar/today",
            "POST /api/vaults/{vault}/calendar/unset",
        ],
        ["S19"] =
        [
            "POST /api/vaults/{vault}/flag",
            "POST /api/vaults/{vault}/handoff/",
            "POST /api/vaults/{vault}/handoff/remove",
            "POST /api/vaults/{vault}/similar/link",
            "POST /api/vaults/{vault}/similar/not-related",
        ],
        ["S21"] =
        [
            "DELETE /api/zotero/items/blocks",
            "POST /api/wikipedia/articles",
            "POST /api/wikipedia/update",
            "POST /api/zotero/items",
            "POST /api/zotero/update",
        ],
        ["S22"] =
        [
            "POST /api/wikipedia/main",
        ],
        ["S23"] =
        [
            "POST /api/console/",
        ],
        ["S25"] =
        [
            "PUT /dav/{**path}",
        ],
        ["S26"] =
        [
            "COPY /dav/{**path}",
            "DELETE /dav/{**path}",
            "MKCOL /dav/{**path}",
            "MOVE /dav/{**path}",
        ],
        ["S27"] =
        [
            "POST /api/proposals/{id}/approve",
        ],
        ["S28"] =
        [
            "POST /api/ai/describe",
            "POST /api/ai/run",
        ],
        ["S32"] =
        [
            "POST /api/ai/documents/{id}/accept",
        ],
        ["S29"] =
        [
            "POST /api/vaults/{vault}/tasks/tick",
        ],
        ["S30"] =
        [
            "PUT /api/vaults/{vault}/properties/{name}/type",
        ],
        ["S1 to S22, by its tools"] =
        [
            "POST /mcp/",
            "POST /mcp/c/{id}/",
        ],
        ["W2"] =
        [
            "POST /api/dav-shares",
            "POST /api/keys",
            "POST /api/oauth/requests/{id}/decision",
            "POST /api/vaults/{vault}/invitations",
        ],
        ["W4"] =
        [
            "POST /api/account/reencrypt",
            "POST /api/vaults/{vault}/rekey",
        ],
        ["W5"] =
        [
            "POST /api/join",
        ],
        ["D1"] =
        [
            "PUT /api/drives/{vault}/files/{**path}",
        ],
        ["D2"] =
        [
            "PUT /api/drives/{vault}/text/{**path}",
        ],
        ["D3"] =
        [
            "DELETE /api/drives/{vault}/files/{**path}",
        ],
        ["D4"] =
        [
            "POST /api/account/drive-versions/{id}/restore",
        ],
        ["Section 5"] =
        [
            "DELETE /api/account/drive-versions",
            "DELETE /api/account/drive-versions/{id}",
            "POST /api/account/delete",
            "POST /api/admin/deletions/repeat",
            "POST /api/admin/users/{id}/delete",
            "POST /api/proposals/{id}/reject",
            "POST /api/vaults/{vault}/delete",
            "POST /api/vaults/{vault}/trash/purge",
        ],
        ["- answers 404 or 405"] =
        [
            "* /api/{**path}",
            "* /assets/{**path}",
            "* /dav/{**path}",
            "* /mcp/{**path}",
            "* /s/t/{**path}",
        ],
        ["- settings and access"] =
        [
            "DELETE /api/account/embeddings-key",
            "DELETE /api/account/fetch-sites/{id}",
            "DELETE /api/account/mirror-slots/{id}",
            "DELETE /api/account/skills-notice",
            "DELETE /api/account/zotero",
            "DELETE /api/admin/invitations/{id}",
            "DELETE /api/admin/providers/connections/{id}",
            "DELETE /api/admin/providers/connections/{id}/key",
            "DELETE /api/admin/providers/connections/{id}/rows/{cap}/key",
            "DELETE /api/ai/documents/{id}",
            "DELETE /api/ai/keys/{provider}",
            "DELETE /api/connections/{id}",
            "DELETE /api/dav-shares/{id}",
            "DELETE /api/key",
            "DELETE /api/keys/{id}",
            "DELETE /api/member-notices/{id}",
            "DELETE /api/session",
            "DELETE /api/skills/marketplaces/{owner}/{repo}",
            "DELETE /api/vaults/{vault}/memberships/{id}",
            "DELETE /api/voice/key",
            "DELETE /api/watches/{vault}/{**path}",
            "PATCH /api/account/settings",
            "PATCH /api/admin/providers/connections/{id}",
            "PATCH /api/admin/users/{id}",
            "POST /api/access-requests/",
            "POST /api/account/discreet/hide",
            "POST /api/account/discreet/pin",
            "POST /api/account/discreet/reveal",
            "POST /api/account/fetch-sites",
            "POST /api/account/fetch-sources/confirm",
            "POST /api/account/mirror-slots/",
            "POST /api/account/mirror-slots/contact",
            "POST /api/account/mirror-slots/{id}/remove",
            "POST /api/account/two-factor",
            "POST /api/account/two-factor/delete",
            "POST /api/account/two-factor/recovery-codes",
            "POST /api/account/two-factor/setup",
            "POST /api/admin/access-requests/decline-all",
            "POST /api/admin/access-requests/{id}/decline",
            "POST /api/admin/access-requests/{id}/invite",
            "POST /api/admin/invitations",
            "POST /api/admin/providers/connections",
            "POST /api/admin/users/{id}/two-factor/delete",
            "POST /api/ai/documents",
            "POST /api/ai/documents/{id}/resume",
            "POST /api/ai/prompts/accept",
            "POST /api/connections/",
            "POST /api/memberships/{id}/leave",
            "POST /api/memberships/{id}/provider-seen",
            "POST /api/pairing/redeem",
            "POST /api/password",
            "POST /api/recover",
            "POST /api/recovery-key",
            "POST /api/session",
            "POST /api/session/confirm",
            "POST /api/sessions/end-others",
            "POST /api/sessions/{id}/end",
            "POST /api/skills/marketplaces",
            "POST /api/skills/updates/skip",
            "POST /api/vault-invitations/accept",
            "POST /api/vaults",
            "POST /api/vaults/{vault}/memberships/{id}/confirm",
            "POST /api/vaults/{vault}/memberships/{id}/decline",
            "POST /api/vaults/{vault}/memberships/{id}/revoke",
            "POST /api/vaults/{vault}/pairing",
            "POST /api/watches/seen/{vault}/{**path}",
            "POST /oauth/register",
            "POST /oauth/revoke",
            "POST /oauth/token",
            "PUT /api/account/calendar",
            "PUT /api/account/discreet/open-note",
            "PUT /api/account/discreet/vaults/{vault}",
            "PUT /api/account/drive-versions/days",
            "PUT /api/account/embeddings-key",
            "PUT /api/account/favourites",
            "PUT /api/account/fetch-sites/any-host",
            "PUT /api/account/fetch-sites/{id}",
            "PUT /api/account/mirror-slots/{id}/label",
            "PUT /api/account/preferences",
            "PUT /api/account/vault-icons/{vault}",
            "PUT /api/account/wikipedia",
            "PUT /api/account/zotero",
            "PUT /api/admin/providers/capabilities/{cap}",
            "PUT /api/admin/providers/capabilities/{cap}/voice",
            "PUT /api/admin/providers/connections/{id}/key",
            "PUT /api/admin/providers/connections/{id}/rows/{cap}/key",
            "PUT /api/admin/providers/users/{id}",
            "PUT /api/admin/voice/users/{id}",
            "PUT /api/ai/keys/{provider}",
            "PUT /api/ai/settings",
            "PUT /api/ai/vaults/{vault}",
            "PUT /api/connections/{id}/fetch",
            "PUT /api/connections/{id}/instructions",
            "PUT /api/connections/{id}/vaults",
            "PUT /api/keys/{id}/fetch",
            "PUT /api/keys/{id}/instructions",
            "PUT /api/memberships/{id}/alias",
            "PUT /api/protection",
            "PUT /api/vaults/{vault}/agent-trust",
            "PUT /api/vaults/{vault}/agent-trust/trustable",
            "PUT /api/vaults/{vault}/calendar/view",
            "PUT /api/vaults/{vault}/embeddings",
            "PUT /api/vaults/{vault}/memberships/{id}/role",
            "PUT /api/vaults/{vault}/name",
            "PUT /api/vaults/{vault}/not-for-ai",
            "PUT /api/vaults/{vault}/properties/semantic",
            "PUT /api/voice/key",
            "PUT /api/watches/{vault}/{**path}",
        ],
        ["- drives: what is shown, nothing on the drive (section 3)"] =
        [
            "DELETE /api/drives/nextcloud/{flow}",
            "POST /api/drives",
            "POST /api/drives/connect",
            "POST /api/drives/nextcloud",
            "POST /api/drives/nextcloud/{flow}/poll",
            "POST /api/drives/{vault}/nextcloud",
            "PUT /api/drives/{vault}/agents",
            "PUT /api/drives/{vault}/password",
            "PUT /api/drives/{vault}/picks",
        ],
        ["- drives: the owner's switch, whose check writes and deletes a test file of its own (writing to drives design §6)"] =
        [
            "PUT /api/drives/{vault}/writing",
        ],
        ["- publishing: a copy outside the vault"] =
        [
            "DELETE /api/publications/{vault}/{**path}",
            "DELETE /api/skills/shared/{id}",
            "DELETE /api/unpublishable/{vault}/{**path}",
            "PATCH /api/publications/{vault}/{**path}",
            "POST /api/publications/{vault}/{**path}",
            "POST /api/skills/shared",
            "POST /api/skills/shared/{id}/update",
            "PUT /api/publication-expiry/{vault}/{**path}",
            "PUT /api/publication-password/{vault}/{**path}",
            "PUT /api/publications/{vault}/{**path}",
            "PUT /api/unpublishable/{vault}/{**path}",
        ],
        ["- WebDAV: no content"] =
        [
            "LOCK /dav/{**path}",
            "OPTIONS /",
            "OPTIONS /dav/{**path}",
            "PROPFIND /",
            "PROPFIND /dav/{**path}",
            "PROPPATCH /dav/{**path}",
            "UNLOCK /dav/{**path}",
        ],
        ["- queues indexing, no content"] = ["POST /api/jobs/semantic-search/{vault}/retry"],
        ["- reads"] =
        [
            "POST /api/access-requests/challenge",
            "POST /api/account/fetch-sources/fetch",
            "POST /api/export/ticket",
            "POST /api/files/{vault}/zip",
            "POST /api/invitations/peek",
            "POST /api/k/",
            "POST /api/replace/preview",
            "POST /api/s/",
            "POST /api/s/ai-links",
            "POST /api/skills/add/preview",
            "POST /api/skills/updates/check",
            "POST /api/tags/rename/preview",
            "POST /api/vault-invitations/peek",
            "POST /api/vaults/{vault}/changesets/{id}/preview",
            "POST /api/vaults/{vault}/checkpoints/{name}/preview",
            "POST /api/vaults/{vault}/query",
            "POST /api/voice/sample",
            "POST /api/voice/speech",
            "POST /api/voice/token",
            "POST /api/ws-ticket",
        ],
    };

    private static readonly Dictionary<string, string[]> Commands = new()
    {
        ["S7"] = ["rm"],
        ["S8"] = ["mv", "archive"],
        ["S9"] = ["cp", "skills"],
        ["S10"] = ["mkdir"],
        ["S12, S14"] = ["restore"],
        ["S13"] = ["mkcp"],
        ["S15"] = ["rmcp"],
        ["S18"] = ["calendar"],
        ["S19"] = ["handoff", "agent-task"],
        ["S20"] = ["curl", "filter", "pdfimages"],
        ["S21, S22"] = ["external"],
        ["S30"] = ["query"],
        ["- publishing: a copy outside the vault"] = ["publish"],
        ["- withdraws a proposal, which is a wish"] = ["untrusted"],
        ["- reads"] =
        [
            "ai", "backlinks", "blame", "board", "callouts", "cat", "csv", "df", "diff", "du", "graph", "head", "help",
            "history", "html", "img", "jobs", "links", "ls", "lscp", "outline", "pdf", "rg", "semsearch", "similar", "sort",
            "tags", "tail", "tasks", "tour", "trash", "uname", "wc", "xml",
        ],
    };

    private static readonly Dictionary<string, string[]> Tools = new()
    {
        ["S1, S2"] = ["write", "edit"],
        ["S3"] = ["upload"],
        ["S5"] = ["replace"],
        ["S17"] = ["board"],
        ["as the command"] = ["sh"],
    };

    [Fact]
    public void Every_route_that_isnt_a_read_has_its_row() =>
        AssertListed(Routes, app.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .SelectMany(e => (e.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? ["*"]).Select(m => $"{m} {e.RoutePattern.RawText}"))
            .Where(r => !r.StartsWith("GET ", StringComparison.Ordinal) && !r.StartsWith("HEAD ", StringComparison.Ordinal)));

    /// <summary>Read from the source's types, not from a shell: some commands exist only where the operator switched them on.</summary>
    [Fact]
    public void Every_shell_command_has_its_row() => AssertListed(Commands, new[] { typeof(ICommand).Assembly, typeof(Program).Assembly }
        .SelectMany(a => a.GetTypes())
        .Where(t => t is { IsClass: true, IsAbstract: false } && t.IsAssignableTo(typeof(ICommand)))
        .Select(t => ((ICommand)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(t)).Name));

    [Fact]
    public void Every_tool_has_its_row() => AssertListed(Tools, typeof(Program).Assembly.GetTypes()
        .SelectMany(t => t.GetMethods(BindingFlags.Static | BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic))
        .Where(m => m.GetCustomAttribute<McpServerToolAttribute>() is not null)
        .Select(m => m.GetCustomAttribute<McpServerToolAttribute>()!.Name ?? m.Name));

    private static void AssertListed(Dictionary<string, string[]> listed, IEnumerable<string> there)
    {
        var ways = there.ToHashSet(StringComparer.Ordinal);
        var named = listed.Values.SelectMany(w => w).ToList();
        Assert.Equal(named.Count, named.Distinct(StringComparer.Ordinal).Count());
        var missing = ways.Except(named).Order(StringComparer.Ordinal);
        var gone = named.Except(ways).Order(StringComparer.Ordinal);
        Assert.True(!missing.Any() && !gone.Any(), $"Without a row:\n{string.Join('\n', missing)}\nNo longer there:\n{string.Join('\n', gone)}");
    }
}
