// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Signing in to Nextcloud for a drive by Login Flow v2 (the WebDAV drives design §3.4, §8, ADR 0204), against
/// <see cref="FakeNextcloud"/>: the server runs the flow, the browser gets the login URL and a connection only, every
/// address of the answer stays on the instance's origin, and a grant nobody uses is revoked.</summary>
[Collection("app")]
public sealed class NextcloudLoginTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string PrivateHost = "nas.example.org";
    private const string ForeignOrigin = "This server's sign-in points somewhere else. Use a username and app password instead.";

    private readonly List<WebApplicationFactory<Program>> _hosts = [];

    /// <summary>In 2037, as MongoDB's TTL monitor deletes by the real clock (CLAUDE.md).</summary>
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));

    private readonly CapturedLog _log = new();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    /// <summary>Requests to <see cref="PrivateHost"/> go through the drives' real handler, which refuses its private
    /// address; every other to the instance.</summary>
    private sealed class Routes(FakeNextcloud server) : HttpMessageHandler
    {
        private readonly HttpMessageInvoker _fake = new(server, disposeHandler: false);

        private readonly HttpMessageInvoker _private = new(WebDavServices.Handler([], (_, _) => Task.FromResult(new[] { IPAddress.Parse("192.168.1.10") })));

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            request.RequestUri!.Host == PrivateHost ? _private.SendAsync(request, cancellationToken) : _fake.SendAsync(request, cancellationToken);
    }

    private async Task<(RestClient User, FakeNextcloud Server)> UserAsync(bool allowed = true)
    {
        var server = new FakeNextcloud();
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mounts:WebDav", allowed ? "true" : "false");
            b.ConfigureLogging(l => l.AddProvider(_log));
            b.ConfigureTestServices(s =>
            {
                s.RemoveAll<TimeProvider>();
                s.AddSingleton<TimeProvider>(_time);
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new Routes(server));
            });
        });
        _hosts.Add(host);
        return (await RestClient.NewAsync(host, "Arbeit"), server);
    }

    private static async Task<JsonNode> OkAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task AssertRefusedAsync(HttpResponseMessage response, string code, string? sentence = null)
    {
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var json = await RestClient.JsonAsync(response);
        Assert.Equal(code, json["code"]?.GetValue<string>());
        if (sentence is not null) Assert.Equal(sentence, json["error"]!.GetValue<string>());
    }

    private static Task<HttpResponseMessage> StartAsync(RestClient user, string address = "https://cloud.example.org") =>
        user.SendAsync(HttpMethod.Post, "/api/drives/nextcloud", new { address });

    private static async Task<string> FlowAsync(RestClient user, string path = "/api/drives/nextcloud")
    {
        using var started = await user.SendAsync(HttpMethod.Post, path, new { address = "https://cloud.example.org" });
        return (await OkAsync(started))["flow"]!.GetValue<string>();
    }

    private Task<HttpResponseMessage> PollAsync(RestClient user, string flow)
    {
        // The web app asks every 2 seconds; Kumbu² asks Nextcloud at most as often.
        _time.Advance(TimeSpan.FromSeconds(2));
        return user.SendAsync(HttpMethod.Post, $"/api/drives/nextcloud/{flow}/poll");
    }

    /// <summary>A finished sign-in: the poll's answer and the app password granted.</summary>
    private async Task<(JsonNode Answer, string Password)> SignInAsync(RestClient user, FakeNextcloud server)
    {
        var flow = await FlowAsync(user);
        var password = server.Grant();
        using var polled = await PollAsync(user, flow);
        return (await OkAsync(polled), password);
    }

    /// <summary>A drive named Cloud from a sign-in, picking /Notes; its app password.</summary>
    private async Task<string> SignedInDriveAsync(RestClient user, FakeNextcloud server) => (await SignedInDriveWithIdAsync(user, server)).Password;

    private async Task<(string Password, string Vault)> SignedInDriveWithIdAsync(RestClient user, FakeNextcloud server)
    {
        var (answer, password) = await SignInAsync(user, server);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection = answer["connection"]!.GetValue<string>(), name = "Cloud", picks = new[] { "/Notes" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (password, (await RestClient.JsonAsync(created))["id"]!.GetValue<string>());
    }

    private static Task<HttpResponseMessage> RemoveAsync(RestClient user) =>
        user.SendAsync(HttpMethod.Post, "/api/vaults/Cloud/delete", new { confirm = "Cloud", password = RestClient.Password });

    private static bool Revocation((string Method, string Url, string? UserAgent, string? Authorization, string? Ocs, string? Body) r) =>
        r.Method == "DELETE" && r.Url.EndsWith("/ocs/v2.php/core/apppassword", StringComparison.Ordinal);

    [Fact]
    public async Task Start_returns_only_the_login_url_to_the_browser()
    {
        var (user, server) = await UserAsync();

        using var started = await StartAsync(user);

        var text = await started.Content.ReadAsStringAsync(Ct);
        var json = (await OkAsync(started)).AsObject();
        Assert.Equal(["flow", "loginUrl"], json.Select(p => p.Key).Order());
        Assert.Matches("^[0-9a-f]{32}$", json["flow"]!.GetValue<string>());
        Assert.StartsWith("https://cloud.example.org/login/v2/flow/", json["loginUrl"]!.GetValue<string>());
        var token = Assert.Single(server.Tokens);
        Assert.DoesNotContain(token, text, StringComparison.Ordinal);
        Assert.DoesNotContain("poll", text, StringComparison.OrdinalIgnoreCase);
        var request = Assert.Single(server.Requests);
        Assert.Equal(("POST", "https://cloud.example.org/index.php/login/v2", (string?)null), (request.Method, request.Url, request.Authorization));
    }

    [Fact]
    public async Task Poll_waits_until_granted_then_returns_a_pending_connection()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);

        using (var waiting = await PollAsync(user, flow))
            Assert.Equal("waiting", (await OkAsync(waiting))["state"]!.GetValue<string>());
        // Asked again within 2 seconds: Nextcloud isn't.
        var polls = server.Requests.Count(r => r.Url.EndsWith("/login/v2/poll", StringComparison.Ordinal));
        using (var soon = await user.SendAsync(HttpMethod.Post, $"/api/drives/nextcloud/{flow}/poll"))
            Assert.Equal("waiting", (await OkAsync(soon))["state"]!.GetValue<string>());
        Assert.Equal(polls, server.Requests.Count(r => r.Url.EndsWith("/login/v2/poll", StringComparison.Ordinal)));
        var poll = server.Requests.Last(r => r.Url.EndsWith("/login/v2/poll", StringComparison.Ordinal));
        Assert.Equal("POST", poll.Method);
        Assert.Equal("token=" + Assert.Single(server.Tokens), poll.Body);

        var password = server.Grant();
        using var signedIn = await PollAsync(user, flow);

        var text = await signedIn.Content.ReadAsStringAsync(Ct);
        Assert.DoesNotContain(password, text, StringComparison.Ordinal);
        var json = await OkAsync(signedIn);
        Assert.Equal("signed-in", json["state"]!.GetValue<string>());
        Assert.Equal("https://cloud.example.org/remote.php/dav/files/chris/", json["server"]!.GetValue<string>());
        Assert.Equal("cloud.example.org", json["name"]!.GetValue<string>());
        Assert.Equal("chris", json["username"]!.GetValue<string>());
        var connection = json["connection"]!.GetValue<string>();

        // A connection as after a manual connect: browse, then add the drive.
        using var browse = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=%2F");
        Assert.Equal(["Notes", "Photos"], (await OkAsync(browse)).AsArray().Select(e => e!["name"]!.GetValue<string>()));
        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        using var settings = await user.GetAsync("/api/drives/Cloud/settings");
        Assert.True((await OkAsync(settings))["signedInWithNextcloud"]!.GetValue<bool>());
        Assert.DoesNotContain(server.Requests, Revocation);

        // The flow is done: polling it again answers what it answered.
        using var again = await PollAsync(user, flow);
        Assert.Equal("signed-in", (await OkAsync(again))["state"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_dav_address_uses_the_user_id_from_ocs()
    {
        var (user, server) = await UserAsync();
        server.LoginName = "chris@example.org";

        var (json, password) = await SignInAsync(user, server);

        Assert.Equal("https://cloud.example.org/remote.php/dav/files/chris/", json["server"]!.GetValue<string>());
        Assert.Equal("chris@example.org", json["username"]!.GetValue<string>());
        var ocs = server.Requests.Single(r => r.Url == "https://cloud.example.org/ocs/v2.php/cloud/user?format=json");
        Assert.Equal(("GET", "true"), (ocs.Method, ocs.Ocs));
        Assert.Equal("Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes($"chris@example.org:{password}")), ocs.Authorization);
        Assert.Contains(server.Requests, r => r.Method == "PROPFIND" && r.Url == "https://cloud.example.org/remote.php/dav/files/chris/");
    }

    [Fact]
    public async Task A_login_url_off_the_instance_origin_is_refused()
    {
        var (user, server) = await UserAsync();

        foreach (var login in new[] { FakeNextcloud.Foreign + "/login/v2/flow/x", "https://cloud.example.org:8443/login/v2/flow/x", "http://cloud.example.org/login/v2/flow/x", "javascript:alert(1)" })
        {
            server.LoginUrl = login;
            using var started = await StartAsync(user);
            await AssertRefusedAsync(started, "foreign-origin", ForeignOrigin);
        }
    }

    [Fact]
    public async Task A_poll_endpoint_off_the_instance_origin_is_refused_without_fetching_it()
    {
        var (user, server) = await UserAsync();
        server.PollEndpoint = FakeNextcloud.Foreign + "/login/v2/poll";

        using var started = await StartAsync(user);

        await AssertRefusedAsync(started, "foreign-origin", ForeignOrigin);
        Assert.DoesNotContain(server.Requests, r => r.Url.StartsWith(FakeNextcloud.Foreign, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_granted_server_off_the_instance_origin_is_refused_and_revoked()
    {
        var (user, server) = await UserAsync();
        server.GrantedServer = FakeNextcloud.Foreign;
        var flow = await FlowAsync(user);
        var password = server.Grant();

        using var polled = await PollAsync(user, flow);

        await AssertRefusedAsync(polled, "foreign-origin", ForeignOrigin);
        Assert.Equal([password], server.Revoked);
        Assert.Contains(server.Requests, r => Revocation(r) && r.Url.StartsWith("https://cloud.example.org/", StringComparison.Ordinal));
        Assert.DoesNotContain(server.Requests, r => r.Url.StartsWith(FakeNextcloud.Foreign, StringComparison.Ordinal));
        // The flow is over.
        using var again = await PollAsync(user, flow);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
    }

    [Fact]
    public async Task The_flow_obeys_the_drive_address_rules()
    {
        var (user, server) = await UserAsync();

        using (var http = await StartAsync(user, "http://cloud.example.org"))
        {
            Assert.Equal(HttpStatusCode.BadRequest, http.StatusCode);
            Assert.Equal("Drives connect over HTTPS only: use the address that starts with https://.", await RestClient.ErrorAsync(http));
        }
        using (var nas = await StartAsync(user, $"https://{PrivateHost}"))
            await AssertRefusedAsync(nas, "private-address", "Drives reach public addresses and the private networks your admin allows, never loopback or link-local ones.");
        server.RedirectStart = true;
        using (var moved = await StartAsync(user))
            await AssertRefusedAsync(moved, "redirect", "The server sends this address to https://cloud.example.org/nextcloud/index.php/login/v2. Use that address.");
        Assert.Empty(server.Tokens);

        var (disallowed, other) = await UserAsync(allowed: false);
        using var forbidden = await StartAsync(disallowed);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Empty(other.Requests);
    }

    [Fact]
    public async Task Cancel_after_sign_in_revokes_the_grant()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);
        var password = server.Grant();
        using var signedIn = await PollAsync(user, flow);
        var connection = (await OkAsync(signedIn))["connection"]!.GetValue<string>();

        using var cancelled = await user.SendAsync(HttpMethod.Delete, $"/api/drives/nextcloud/{flow}");

        Assert.Equal(HttpStatusCode.NoContent, cancelled.StatusCode);
        Assert.Equal([password], server.Revoked);
        using var browse = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=%2F");
        Assert.Equal(HttpStatusCode.NotFound, browse.StatusCode);
    }

    [Fact]
    public async Task Cancel_before_the_poll_saw_the_grant_revokes_it_too()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);
        var password = server.Grant();

        using var cancelled = await user.SendAsync(HttpMethod.Delete, $"/api/drives/nextcloud/{flow}");

        Assert.Equal(HttpStatusCode.NoContent, cancelled.StatusCode);
        Assert.Equal([password], server.Revoked);
        using var again = await PollAsync(user, flow);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
    }

    [Fact]
    public async Task An_expired_signed_in_connection_is_revoked()
    {
        var (user, server) = await UserAsync();
        var (_, password) = await SignInAsync(user, server);
        var waiting = await FlowAsync(user);

        _time.Advance(PendingConnections.Lifetime + TimeSpan.FromMinutes(1));
        await user.Api.Services.GetRequiredService<PendingSweep>().SweepAsync(Ct);

        await server.RevokedAsync(password).WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Equal([password], server.Revoked);
        // A flow ends after 20 minutes.
        _time.Advance(TimeSpan.FromMinutes(5));
        using var ended = await PollAsync(user, waiting);
        Assert.Equal(HttpStatusCode.NotFound, ended.StatusCode);
        Assert.Equal("This sign-in has ended. Start it again.", await RestClient.ErrorAsync(ended));
    }

    [Fact]
    public async Task A_grant_made_after_the_dialog_closed_is_revoked()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);
        using (var waiting = await PollAsync(user, flow))
            Assert.Equal("waiting", (await OkAsync(waiting))["state"]!.GetValue<string>());
        // She closes Kumbu²'s dialog, then grants in the Nextcloud tab: nobody asks any more.
        var password = server.Grant();
        var sweep = user.Api.Services.GetRequiredService<PendingSweep>();

        _time.Advance(PendingConnections.Unattended);
        await sweep.SweepAsync(Ct);
        Assert.Equal(2, server.Polls);
        Assert.Empty(server.Revoked);
        _time.Advance(PendingConnections.SignInLifetime);
        await sweep.SweepAsync(Ct);

        await server.RevokedAsync(password).WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Equal([password], server.Revoked);
        using var ended = await PollAsync(user, flow);
        Assert.Equal(HttpStatusCode.NotFound, ended.StatusCode);
    }

    [Fact]
    public async Task A_grant_made_just_before_the_end_is_revoked()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);
        var sweep = user.Api.Services.GetRequiredService<PendingSweep>();
        // The browser asks to the last, and the sweep before the end finds nothing yet.
        _time.Advance(PendingConnections.SignInLifetime - TimeSpan.FromSeconds(22));
        using (var waiting = await PollAsync(user, flow))
            Assert.Equal("waiting", (await OkAsync(waiting))["state"]!.GetValue<string>());
        await sweep.SweepAsync(Ct);

        // She grants 10 s before the end; the next round comes after it.
        _time.Advance(TimeSpan.FromSeconds(10));
        var password = server.Grant();
        _time.Advance(TimeSpan.FromSeconds(30));
        await sweep.SweepAsync(Ct);

        await server.RevokedAsync(password).WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Equal([password], server.Revoked);
    }

    [Fact]
    public async Task A_grant_the_sweep_found_waits_for_the_browsers_next_ask()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);
        var password = server.Grant();

        // A background tab asks rarely: the sweep fetches the grant, which Nextcloud hands out once, and holds it.
        _time.Advance(PendingConnections.Unattended);
        await user.Api.Services.GetRequiredService<PendingSweep>().SweepAsync(Ct);
        Assert.Equal(1, server.Polls);
        using var signedIn = await user.SendAsync(HttpMethod.Post, $"/api/drives/nextcloud/{flow}/poll");

        var json = await OkAsync(signedIn);
        Assert.Equal("signed-in", json["state"]!.GetValue<string>());
        Assert.Equal(1, server.Polls);
        Assert.Empty(server.Revoked);
        using var browse = await user.GetAsync($"/api/drives/browse?connection={json["connection"]!.GetValue<string>()}&folder=%2F");
        Assert.Equal(HttpStatusCode.OK, browse.StatusCode);
        Assert.NotNull(password);
    }

    [Fact]
    public async Task An_address_without_a_nextcloud_sign_in_is_named_so()
    {
        const string NotNextcloud = "This address doesn't offer a Nextcloud sign-in. Check the address, or use a username and app password.";
        var (user, server) = await UserAsync();

        // A sub-path the instance doesn't have: 404 at index.php/login/v2.
        using (var started = await StartAsync(user, "https://cloud.example.org/nextcloud"))
            await AssertRefusedAsync(started, "not-nextcloud", NotNextcloud);

        // A 404 at the OCS user call: the grant goes no further and is revoked.
        server.NoOcsUser = true;
        var flow = await FlowAsync(user);
        var password = server.Grant();
        using var polled = await PollAsync(user, flow);
        await AssertRefusedAsync(polled, "not-nextcloud", NotNextcloud);
        Assert.Equal([password], server.Revoked);
    }

    [Fact]
    public async Task Another_sessions_flow_is_unknown()
    {
        var (user, server) = await UserAsync();
        var flow = await FlowAsync(user);
        server.Grant();
        var otherSession = await user.SignInAgainAsync();

        using var poll = await PollAsync(otherSession, flow);
        using var cancel = await otherSession.SendAsync(HttpMethod.Delete, $"/api/drives/nextcloud/{flow}");

        Assert.Equal(HttpStatusCode.NotFound, poll.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, cancel.StatusCode);
        Assert.DoesNotContain(server.Requests, r => r.Url.EndsWith("/login/v2/poll", StringComparison.Ordinal));
        using var mine = await PollAsync(user, flow);
        Assert.Equal("signed-in", (await OkAsync(mine))["state"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_fourth_flow_is_refused()
    {
        var (user, _) = await UserAsync();
        var flows = new List<string>();
        for (var i = 0; i < 3; i++) flows.Add(await FlowAsync(user));
        // Per person, whichever session asks.
        var otherSession = await user.SignInAgainAsync();

        using var fourth = await StartAsync(otherSession);

        Assert.Equal(HttpStatusCode.TooManyRequests, fourth.StatusCode);
        Assert.Equal("Finish or cancel a sign-in first.", await RestClient.ErrorAsync(fourth));
        using var cancelled = await user.SendAsync(HttpMethod.Delete, $"/api/drives/nextcloud/{flows[0]}");
        Assert.Equal(HttpStatusCode.NoContent, cancelled.StatusCode);
        using var now = await StartAsync(otherSession);
        Assert.Equal(HttpStatusCode.OK, now.StatusCode);
    }

    [Fact]
    public async Task Removing_a_signed_in_drive_revokes_its_password()
    {
        var (user, server) = await UserAsync();
        var password = await SignedInDriveAsync(user, server);

        using var removed = await RemoveAsync(user);

        Assert.True((await OkAsync(removed))["revoked"]!.GetValue<bool>());
        Assert.Equal([password], server.Revoked);

        // An instance that can't revoke doesn't keep the drive.
        server.RevocationFails = true;
        await SignedInDriveAsync(user, server);
        using var unrevoked = await RemoveAsync(user);
        Assert.False((await OkAsync(unrevoked))["revoked"]!.GetValue<bool>());
        using var gone = await user.GetAsync("/api/drives/Cloud/settings");
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
    }

    [Fact]
    public async Task A_drive_whose_settings_cant_be_read_is_removed_all_the_same()
    {
        var (user, server) = await UserAsync();
        var (_, vault) = await SignedInDriveWithIdAsync(user, server);
        var catalog = user.Api.Services.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>();
        await catalog.Drives.DeleteManyAsync(MongoDB.Driver.Builders<Kumbu.Server.Vaults.SealedDocument>.Filter.Eq(d => d.Vault, vault), Ct);

        using var removed = await RemoveAsync(user);

        Assert.False((await OkAsync(removed))["revoked"]!.GetValue<bool>());
        Assert.Empty(server.Revoked);
        using var vaults = await user.GetAsync("/api/vaults");
        Assert.DoesNotContain((await OkAsync(vaults)).AsArray(), v => v!["name"]!.GetValue<string>() == "Cloud");
    }

    [Fact]
    public async Task Deleting_the_account_revokes_her_signed_in_drives()
    {
        var (user, server) = await UserAsync();
        var password = await SignedInDriveAsync(user, server);

        using var deleted = await user.SendAsync(HttpMethod.Post, "/api/account/delete", new { confirm = user.Username, password = RestClient.Password });

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        await server.RevokedAsync(password).WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Equal([password], server.Revoked);
    }

    [Fact]
    public async Task Removing_a_drive_with_a_typed_password_revokes_nothing()
    {
        var (user, server) = await UserAsync();
        var password = server.Issue();
        using var connected = await user.SendAsync(HttpMethod.Post, "/api/drives/connect",
            new { address = "https://cloud.example.org/remote.php/dav/files/chris/", username = "chris", password });
        var connection = (await OkAsync(connected))["connection"]!.GetValue<string>();
        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        using (var settings = await user.GetAsync("/api/drives/Cloud/settings"))
            Assert.False((await OkAsync(settings))["signedInWithNextcloud"]!.GetValue<bool>());

        using var removed = await RemoveAsync(user);

        Assert.False((await OkAsync(removed))["revoked"]!.GetValue<bool>());
        Assert.DoesNotContain(server.Requests, Revocation);
    }

    [Fact]
    public async Task Sign_in_again_revokes_the_old_password_after_the_new_one_works()
    {
        var (user, server) = await UserAsync();
        var old = await SignedInDriveAsync(user, server);
        server.Requests.Clear();

        var flow = await FlowAsync(user, "/api/drives/Cloud/nextcloud");
        var fresh = server.Grant();
        using var polled = await PollAsync(user, flow);

        var json = await OkAsync(polled);
        Assert.Equal("signed-in", json["state"]!.GetValue<string>());
        Assert.Null(json["connection"]);
        Assert.Equal([old], server.Revoked);
        var probe = server.Requests.FindIndex(r => r.Method == "PROPFIND" && r.Authorization!.EndsWith(Convert.ToBase64String(Encoding.UTF8.GetBytes($"chris:{fresh}")), StringComparison.Ordinal));
        Assert.InRange(probe, 0, server.Requests.FindIndex(Revocation));
        using var settings = await user.GetAsync("/api/drives/Cloud/settings");
        var view = await OkAsync(settings);
        Assert.Equal(fresh[^4..], view["passwordEnd"]!.GetValue<string>());
        Assert.True(view["signedInWithNextcloud"]!.GetValue<bool>());
        using var browse = await user.GetAsync("/api/drives/browse?vault=Cloud&folder=%2F");
        Assert.Equal(HttpStatusCode.OK, browse.StatusCode);
    }

    [Fact]
    public async Task Neither_token_nor_password_reaches_a_log()
    {
        var (user, server) = await UserAsync();
        server.LoginName = "chris@example.org";
        var flow = await FlowAsync(user);
        var token = Assert.Single(server.Tokens);
        using (await PollAsync(user, flow)) { }
        var password = server.Grant();
        using (await PollAsync(user, flow)) { }
        using (await user.SendAsync(HttpMethod.Delete, $"/api/drives/nextcloud/{flow}")) { }
        await server.RevokedAsync(password).WaitAsync(TimeSpan.FromSeconds(10), Ct);

        var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes($"chris@example.org:{password}"));
        Assert.NotEmpty(_log.Lines);
        foreach (var line in _log.Lines)
            foreach (var secret in new[] { token, password, basic, "chris@example.org" })
                Assert.DoesNotContain(secret, line, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Drive_requests_say_who_they_are()
    {
        var (user, server) = await UserAsync();
        var (answer, _) = await SignInAsync(user, server);
        using (await user.GetAsync($"/api/drives/browse?connection={answer["connection"]!.GetValue<string>()}&folder=%2F")) { }

        Assert.All(server.Requests, r => Assert.Equal("Kumbu² (drive)", r.UserAgent));
        Assert.Contains(server.Requests, r => r.Method == "PROPFIND");
        // The handler sends the name's ² as UTF-8, which Nextcloud shows as it is.
        using var handler = WebDavServices.Handler([], (_, _) => Task.FromResult(Array.Empty<IPAddress>()));
        Assert.Equal(Encoding.UTF8, handler.RequestHeaderEncodingSelector!("User-Agent", new HttpRequestMessage()));
    }
}
