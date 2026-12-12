// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Curl;

/// <summary>
/// A named source another member wrote (audit 0.8.0, D5): it runs with the runner's sites and keys only once the person
/// confirmed that version of it in the app; the refusal links to the confirmation, filled in; a change asks again. Every
/// fetch here ends before a connection (<c>localhost</c> isn't public).
/// </summary>
[Collection("app")]
public sealed class SourceConfirmationTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Source = """
        ---
        type: source
        url: https://localhost/api/rates.json
        target: /Team/Data/rates.json
        ---
        The rates.
        """;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private WebApplicationFactory<Program> Api()
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", "true");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>Ann's vault, shared with Bob as "Team"; Ann wrote the source; Bob allowed localhost and has an agent key.</summary>
    private static async Task ChangeAsync(RestClient ann, string content)
    {
        var version = (await ann.ReadAsync("Sources/rates.md"))["version"]!.GetValue<string>();
        using var changed = await ann.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/Sources/rates.md", new { content, version });
        Assert.True(changed.IsSuccessStatusCode, await changed.Content.ReadAsStringAsync(Ct));
    }

    private async Task<(RestClient Ann, RestClient Bob, string BobsKey)> SharedAsync()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        await ann.ShareWithAsync(bob, "Team", MemberRole.Write, label: "Bob");
        await ann.CreateAsync("Sources/rates.md", Source);
        using var added = await bob.SendAsync(HttpMethod.Post, "/api/account/fetch-sites", new { hosts = new[] { "localhost" } });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        // As the endpoint that makes a key does: its public key pinned with Bob's fetch key, and its slot of it.
        var fetchKeys = api.Services.GetRequiredService<Kumbu.Server.Curl.FetchKeys>();
        var (key, _) = await api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            bob.User, bob.UserKey, DateTime.UtcNow, "agent", new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Write }, Ct, mayFetch: true,
            fetchKey: await fetchKeys.EnsureAsync(bob.User.Id, bob.UserKey, Ct));
        await fetchKeys.SettleAsync(bob.User.Id, bob.UserKey, Ct);
        // Trusted, so the agent writes into the shared vault as before (ADR 0171): this test is about something else.
        await Sharing.Share.TrustAgentsAsync(api.Services, bob.User.Id, vaultId);
        return (ann, bob, key);
    }

    private static async Task<System.Text.Json.Nodes.JsonNode> ShownAsync(RestClient user, string path)
    {
        using var response = await user.GetAsync($"/api/account/fetch-sources?path={Uri.EscapeDataString(path)}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    [Fact]
    public async Task A_source_another_member_wrote_runs_only_once_the_person_confirmed_this_version()
    {
        var (ann, bob, key) = await SharedAsync();

        var (isError, text) = await bob.ShAsync("curl rates", key);
        Assert.True(isError);
        Assert.StartsWith("curl: /Team/Sources/rates.md was last changed by another user; it fetches localhost/api/rates.json with your sites and keys into /Team/Data/rates.json.", text);
        Assert.Contains("/settings/fetching?confirm=%2FTeam%2FSources%2Frates.md", text);

        var shown = await ShownAsync(bob, "/Team/Sources/rates.md");
        Assert.True(shown["byOther"]!.GetValue<bool>());
        Assert.False(shown["confirmed"]!.GetValue<bool>());
        Assert.Equal("https://localhost/api/rates.json", shown["url"]!.GetValue<string>());
        Assert.Equal("/Team/Data/rates.json", shown["target"]!.GetValue<string>());
        Assert.Equal(["localhost"], shown["site"]!["hosts"]!.AsArray().Select(h => h!.GetValue<string>()));
        using (var confirmed = await bob.SendAsync(HttpMethod.Post, "/api/account/fetch-sources/confirm", new { path = "/Team/Sources/rates.md", version = shown["version"]!.GetValue<string>() }))
        {
            Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);
        }

        // Past the confirmation: localhost isn't public, the next refusal.
        Assert.Contains("resolves to no public address", (await bob.ShAsync("curl rates", key)).Text);

        // Changed by Ann: asked again.
        await ChangeAsync(ann, Source.Replace("rates.json\n", "users.json\n"));

        Assert.Contains("was last changed by another user", (await bob.ShAsync("curl rates", key)).Text);
    }

    [Fact]
    public async Task A_confirmation_of_a_version_since_changed_is_refused()
    {
        var (ann, bob, _) = await SharedAsync();
        var seen = (await ShownAsync(bob, "/Team/Sources/rates.md"))["version"]!.GetValue<string>();
        await ChangeAsync(ann, Source + "More.\n");

        using var refused = await bob.SendAsync(HttpMethod.Post, "/api/account/fetch-sources/confirm", new { path = "/Team/Sources/rates.md", version = seen });

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
    }

    [Fact]
    public async Task A_source_of_ones_own_needs_no_confirmation()
    {
        var (ann, _, _) = await SharedAsync();
        var shown = await ShownAsync(ann, "/Arbeit/Sources/rates.md");

        Assert.False(shown["byOther"]!.GetValue<bool>());
    }

    [Fact]
    public async Task The_host_shown_is_the_one_the_server_reads()
    {
        var (ann, bob, _) = await SharedAsync();
        Assert.Equal("localhost", (await ShownAsync(bob, "/Team/Sources/rates.md"))["host"]!.GetValue<string>());

        // Text before an @ or a backslash would make a host of its own to a reader by eye; the server fetches neither URL.
        foreach (var url in new[] { "https://data.example@localhost/api/rates.json", @"https://data.example\@localhost/api/rates.json" })
        {
            await ChangeAsync(ann, Source.Replace("https://localhost/api/rates.json", url));
            var shown = await ShownAsync(bob, "/Team/Sources/rates.md");
            Assert.Null(shown["host"]);
            // Bob's localhost site would match the parsed URL, but without a host it can't run: no site, no key named.
            Assert.Null(shown["site"]);
        }
    }
}
