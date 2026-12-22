// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Api;

/// <summary>
/// Every <c>/api</c> route an API key, a connection or the dev token can reach, that is every one not marked session-only
/// (anonymous ones included), reviewed (L10-14): a new one fails this test until it is added here, and to the "Stolen API
/// key" row of the security architecture's §4 where it lets a key do something new. Each such route must apply the
/// store's checks (Not for AI, read-only marks, levels) as MCP does.
/// </summary>
[Collection("app")]
public sealed class ApiKeyReachTests(KumbuAppFactory app)
{
    private static readonly string[] Reviewed =
    [
        "* /api/{**path}",
        "DELETE /api/files/{vault}/{**path}",
        "DELETE /api/key",
        "DELETE /api/notes/{vault}/{**path}",
        "DELETE /api/vaults/{vault}/checkpoints/{name}",
        "GET /api/access-requests/",
        "GET /api/backlinks/{vault}/{**path}",
        "GET /api/blame/{vault}/{**path}",
        "GET /api/calendar/whats-on",
        "GET /api/citations/{vault}",
        "GET /api/embeddings",
        "GET /api/files/{vault}/{**path}",
        "GET /api/graph/",
        "GET /api/graph/local",
        "GET /api/graph/node",
        "GET /api/graph/paths",
        "GET /api/graph/similarity",
        "GET /api/history/{vault}/{**path}",
        "GET /api/k/",
        "GET /api/k/zip",
        "GET /api/legal",
        "GET /api/links/{vault}/{**path}",
        "GET /api/mentions/{vault}/{**path}",
        "GET /api/moved/{vault}/{**path}",
        "GET /api/notes/{vault}/{**path}",
        "GET /api/openapi.json",
        "GET /api/s/",
        "GET /api/s/files/{index}",
        "GET /api/search",
        "GET /api/similar/{vault}/{**path}",
        "GET /api/tags/",
        "GET /api/tags/notes",
        "GET /api/tasks",
        "GET /api/vaults",
        "GET /api/vaults/{vault}/archive",
        "GET /api/vaults/{vault}/board/",
        "GET /api/vaults/{vault}/calendar/",
        "GET /api/vaults/{vault}/calendar/entry",
        "GET /api/vaults/{vault}/calendar/view",
        "GET /api/vaults/{vault}/checkpoints",
        "GET /api/vaults/{vault}/checkpoints/{name}/files/{**path}",
        "GET /api/vaults/{vault}/checkpoints/{name}/notes/{**path}",
        "GET /api/vaults/{vault}/checkpoints/{name}/tree",
        "GET /api/vaults/{vault}/fetches",
        "GET /api/vaults/{vault}/flag",
        "GET /api/vaults/{vault}/handoff/",
        "GET /api/vaults/{vault}/properties/",
        "GET /api/vaults/{vault}/properties/semantic",
        "GET /api/vaults/{vault}/queries",
        "GET /api/vaults/{vault}/trash",
        "GET /api/vaults/{vault}/tree",
        "GET /api/vaults/{vault}/versions",
        "GET /api/version",
        "GET /api/version/{vault}/{**path}",
        "GET /api/ws",
        "POST /api/access-requests/",
        "POST /api/access-requests/challenge",
        "POST /api/copy",
        "POST /api/invitations/peek",
        "POST /api/join",
        "POST /api/k/",
        "POST /api/move",
        "POST /api/pairing/redeem",
        "POST /api/recover",
        "POST /api/restore/{vault}/{**path}",
        "POST /api/s/",
        "POST /api/s/ai-links",
        "POST /api/session",
        "POST /api/upload/{vault}/{**folder}",
        "POST /api/vaults/{vault}/board/",
        "POST /api/vaults/{vault}/board/cards",
        "POST /api/vaults/{vault}/board/move",
        "POST /api/vaults/{vault}/board/rename-column",
        "POST /api/vaults/{vault}/board/update",
        "POST /api/vaults/{vault}/calendar/close",
        "POST /api/vaults/{vault}/calendar/entries",
        "POST /api/vaults/{vault}/calendar/later",
        "POST /api/vaults/{vault}/calendar/move",
        "POST /api/vaults/{vault}/calendar/reopen",
        "POST /api/vaults/{vault}/calendar/set",
        "POST /api/vaults/{vault}/calendar/this-week",
        "POST /api/vaults/{vault}/calendar/today",
        "POST /api/vaults/{vault}/calendar/unset",
        "POST /api/vaults/{vault}/checkpoints",
        "POST /api/vaults/{vault}/checkpoints/{name}/preview",
        "POST /api/vaults/{vault}/checkpoints/{name}/restore",
        "POST /api/vaults/{vault}/flag",
        "POST /api/vaults/{vault}/handoff/",
        "POST /api/vaults/{vault}/handoff/remove",
        "POST /api/vaults/{vault}/query",
        "POST /api/vaults/{vault}/similar/link",
        "POST /api/vaults/{vault}/similar/not-related",
        "POST /api/vaults/{vault}/tasks/tick",
        "POST /api/ws-ticket",
        "PUT /api/agent-upload/{token}",
        "PUT /api/files/{vault}/{**path}",
        "PUT /api/notes/{vault}/{**path}",
        "PUT /api/vaults/{vault}/calendar/view",
        "PUT /api/vaults/{vault}/properties/{name}/type",
    ];

    [Fact]
    public void Every_route_a_key_reaches_has_been_reviewed()
    {
        var reached = app.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.StartsWith("/api", StringComparison.Ordinal) == true && e.Metadata.GetMetadata<SessionOnlyMetadata>() is null)
            .SelectMany(e => (e.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? ["*"]).Select(m => $"{m} {e.RoutePattern.RawText}"))
            .Distinct()
            .Order(StringComparer.Ordinal)
            .ToList();

        var unreviewed = reached.Except(Reviewed).ToList();
        var gone = Reviewed.Except(reached).ToList();
        Assert.True(unreviewed.Count == 0 && gone.Count == 0,
            $"Not reviewed:\n{string.Join('\n', unreviewed.Select(r => $"        \"{r}\","))}\nNo longer there:\n{string.Join('\n', gone)}");
    }
}
