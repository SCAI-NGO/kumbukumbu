// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Notes;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging.Abstractions;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Notes;

/// <summary><c>history &lt;folder&gt; --since last</c> on the server (ADR 0129): a cursor per API key and path, stored
/// without a word of the notes; a session keeps none.</summary>
[Collection("app")]
public sealed class HistorySinceLastTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private async Task<string> ShAsync(string command, string bearer)
    {
        var transport = new HttpClientTransport(
            new HttpClientTransportOptions
            {
                Endpoint = new Uri(Api.Server.BaseAddress, "mcp"),
                AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = $"Bearer {bearer}" },
            },
            Api.CreateClient(),
            NullLoggerFactory.Instance,
            ownsHttpClient: false);
        await using var client = await McpClient.CreateAsync(transport, cancellationToken: Ct);
        var result = await client.CallToolAsync("sh", new Dictionary<string, object?> { ["command"] = command }, cancellationToken: Ct);
        return Assert.IsType<TextContentBlock>(result.Content[0]).Text;
    }

    [Fact]
    public async Task A_key_sees_what_the_person_wrote_since_its_last_call_and_not_its_own_writes()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Desk");
        await alice.CreateAsync("Plans/a.md", "# A\n");
        var key = await alice.KeyAsync("Claude", KeyRight.Write);

        var first = await ShAsync("history /Desk/Plans --since last", key);
        Assert.Contains("/Desk/Plans/a.md", first, StringComparison.Ordinal);
        Assert.Contains("first call", first, StringComparison.Ordinal);

        await alice.CreateAsync("Plans/b.md", "# B\n");
        var second = await ShAsync("history /Desk/Plans --since last", key);
        Assert.Contains("/Desk/Plans/b.md", second, StringComparison.Ordinal);
        Assert.DoesNotContain("/Desk/Plans/a.md", second, StringComparison.Ordinal);

        var third = await ShAsync("history /Desk/Plans --since last", key);
        Assert.StartsWith("(no writes by others below /Desk/Plans since ", third, StringComparison.Ordinal);

        var stored = await app.Database.GetCollection<BsonDocument>(HistoryCursors.CollectionName)
            .Find(Builders<BsonDocument>.Filter.Eq("user", alice.User.Id)).ToListAsync(Ct);
        var cursor = Assert.Single(stored);
        Assert.DoesNotContain("Plans", cursor.ToJson(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_web_console_keeps_no_cursor()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Desk");
        await alice.CreateAsync("a.md", "# A\n");

        using var response = await alice.SendAsync(HttpMethod.Post, "/api/console", new { call = "sh", command = "history /Desk --since last" });
        var text = await response.Content.ReadAsStringAsync(Ct);

        Assert.Contains("per API key or connected app", text, StringComparison.Ordinal);
    }
}
