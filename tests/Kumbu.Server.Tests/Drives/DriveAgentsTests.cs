// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.OAuth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using ModelContextProtocol.Protocol;

namespace Kumbu.Server.Tests.Drives;

/// <summary>What agents may do on a drive (ADR 0227): read it once its owner's switch is on, and never change it.</summary>
[Collection("app")]
public sealed class DriveAgentsTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Cat = "cat /Cloud/Notes/plan.md";

    private readonly List<WebApplicationFactory<Program>> _hosts = [];
    private readonly LogLines _log = new();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    /// <summary>A drive that takes the person's changes, and an agent's key with every right on it.</summary>
    private async Task<(DriveWorld W, string Key)> AgentAsync()
    {
        var w = await DriveWorld.NewAsync(app, _hosts, _log);
        var (key, _) = await w.Get<ApiKeys>().CreateAsync(w.User.User, w.User.UserKey, DateTime.UtcNow, "agent", new Dictionary<string, KeyRight> { [w.Drive.Id] = KeyRight.Maintain }, Ct);
        return (w, key);
    }

    private static async Task<JsonNode> AllowAsync(RestClient user, bool allow)
    {
        using var response = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/agents", new { allow });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    [Fact]
    public async Task An_agents_key_reads_a_drive_only_while_its_owner_allows_it()
    {
        var (w, key) = await AgentAsync();

        async Task ReadsAsync(bool reads)
        {
            var (_, listed) = await w.User.ShAsync("ls /", key);
            var (isError, text) = await w.User.ShAsync(Cat, key);
            Assert.Equal((reads, !reads), (listed.Contains("Cloud"), isError));
            Assert.Equal(reads, text.Contains("The plan."));
            using var rest = await w.User.SendAsync(HttpMethod.Get, "/api/vaults/Cloud/tree", null, key);
            Assert.Equal(reads ? HttpStatusCode.OK : HttpStatusCode.NotFound, rest.StatusCode);
        }

        await ReadsAsync(false);
        Assert.Empty(w.Server.Requests);
        Assert.True((await AllowAsync(w.User, true))["agentsRead"]!.GetValue<bool>());
        await ReadsAsync(true);
        Assert.False((await AllowAsync(w.User, false))["agentsRead"]!.GetValue<bool>());
        await ReadsAsync(false);
    }

    [Fact]
    public async Task A_connection_opens_a_drive_only_while_its_owner_allows_it()
    {
        var (w, _) = await AgentAsync();
        const string redirect = "https://app.example/callback";
        var connection = await w.Get<Connections>().CreateAsync(w.User.User, w.User.UserKey, DateTime.UtcNow, "phone", new Dictionary<string, KeyRight> { [w.Drive.Id] = KeyRight.Read }, Ct);
        var flow = await OAuthFlow.StartAsync(w.Host, w.User, connection.Id, await OAuthFlow.RegisterAsync(w.Host, redirect), redirect);
        await flow.AllowAsync();
        using var answer = await flow.TokenAsync();
        var access = (await RestClient.JsonAsync(answer))["access_token"]!.GetValue<string>();

        // Resolved anew, as every request does.
        async Task<IEnumerable<string>> OpenedAsync()
        {
            var resolved = (await w.Get<OAuthTokens>().ResolveAccessAsync(access, connection.Id, OAuthFlow.ResourceOf(connection.Id), Ct)).Connection!;
            return (await new ConnectionCredential(connection.Id, resolved.TokenId, access).OpenAsync(w.Get<VaultCatalog>(), Ct)).Select(a => a.Id);
        }

        Assert.Empty(await OpenedAsync());
        await AllowAsync(w.User, true);
        Assert.Equal([w.Drive.Id], await OpenedAsync());
        await AllowAsync(w.User, false);
        Assert.Empty(await OpenedAsync());
    }

    [Fact]
    public async Task The_switch_stays_as_it_is_when_other_settings_change_and_is_shown_with_the_vault()
    {
        var (w, _) = await AgentAsync();

        async Task<bool?> ShownAsync()
        {
            using var response = await w.User.GetAsync("/api/vaults");
            var vaults = (await RestClient.JsonAsync(response)).AsArray();
            Assert.Null(vaults.Single(v => v!["name"]!.GetValue<string>() == "Arbeit")!["agentsRead"]);
            return vaults.Single(v => v!["name"]!.GetValue<string>() == "Cloud")!["agentsRead"]?.GetValue<bool>();
        }

        Assert.False(await ShownAsync());
        await AllowAsync(w.User, true);
        var settings = await w.SettingsAsync();
        // As read before the switch went on: saving them doesn't take it back, nor does the switch for changes.
        await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Picks = ["/Notes", "/Private"], AgentsRead = false }, Ct);
        await w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct);

        Assert.True((await w.SettingsAsync()).AgentsRead);
        Assert.True(await ShownAsync());
    }

    [Fact]
    public async Task An_agent_changes_nothing_even_where_the_person_may()
    {
        var (w, key) = await AgentAsync();
        await AllowAsync(w.User, true);

        async Task RefusedAsync(string tool, Dictionary<string, object?> args)
        {
            var result = await w.User.ToolAsync(tool, args, key);
            var text = Assert.IsType<TextContentBlock>(result.Content[0]).Text;
            Assert.True(result.IsError, text);
            Assert.Contains("Cloud is a drive", text);
            Assert.Contains("Agents only read a drive", text);
        }

        await RefusedAsync("write", new() { ["path"] = "/Cloud/Notes/new.md", ["content"] = "# New\n" });
        await RefusedAsync("write", new() { ["path"] = "/Cloud/Notes/plan.md", ["content"] = "# Mine\n", ["version"] = "v1" });
        await RefusedAsync("write", new() { ["path"] = "/Cloud/Notes/data.csv", ["content"] = "a,b\n" });
        await RefusedAsync("edit", new() { ["path"] = "/Cloud/Notes/plan.md", ["version"] = "v1", ["new_text"] = "more" });
        await RefusedAsync("upload", new() { ["path"] = "/Cloud/Notes/picture.png" });
        await RefusedAsync("sh", new() { ["command"] = "rm /Cloud/Notes/plan.md" });
        await RefusedAsync("sh", new() { ["command"] = "rm /Cloud/Notes/beach.jpg" });
        Assert.Empty(w.Server.Requests);

        using var waiting = await w.User.GetAsync("/api/proposals/count");
        Assert.Equal(0, (await RestClient.JsonAsync(waiting))["count"]!.GetValue<int>());
        Assert.Contains("read-only", (await w.User.ShAsync("ls /", key)).Text);
    }

    [Fact]
    public async Task The_switch_needs_an_answer_and_the_owners_session()
    {
        var (w, key) = await AgentAsync();
        using var nothing = await w.User.SendAsync(HttpMethod.Put, "/api/drives/Cloud/agents", new { });
        using var agent = await w.User.SendAsync(HttpMethod.Put, "/api/drives/Cloud/agents", new { allow = true }, key);
        Assert.Equal((HttpStatusCode.BadRequest, HttpStatusCode.Forbidden), (nothing.StatusCode, agent.StatusCode));
        Assert.False((await w.SettingsAsync()).AgentsRead);
    }
}
