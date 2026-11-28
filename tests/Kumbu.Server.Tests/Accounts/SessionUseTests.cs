// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>What counts as a session's use, which keeps it and its password window going: a person's requests (a
/// write, or a read the web app marks as the person's or the browser as a navigation they started), never what the
/// app sends by itself.</summary>
[Collection("app")]
public sealed class SessionUseTests(KumbuAppFactory app)
{
    private static readonly Dictionary<string, string> Marked = new() { ["Kumbu-Use"] = "1" };
    private static readonly Dictionary<string, string> Background = new() { ["Kumbu-Background"] = "1" };
    private static readonly Dictionary<string, string> Navigation = new() { ["Sec-Fetch-User"] = "?1" };

    /// <summary>The time of the timed host, starting at the real time in whole seconds (MongoDB keeps milliseconds).</summary>
    private readonly FakeTimeProvider _time = new(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));

    private WebApplicationFactory<Program> Timed() => app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
    {
        s.RemoveAll<TimeProvider>();
        s.AddSingleton<TimeProvider>(_time);
    }));

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    private static async Task ReadAsync(RestClient user, IReadOnlyDictionary<string, string>? headers = null)
    {
        using var read = await user.SendAsync(HttpMethod.Get, "/api/vaults", headers: headers);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
    }

    /// <summary>Unmarked reads every 5 minutes from <paramref name="from"/> to <paramref name="to"/> minutes after the start.</summary>
    private async Task ReadEveryFiveMinutesAsync(RestClient user, int from, int to, IReadOnlyDictionary<string, string>? headers = null)
    {
        for (var minutes = from; minutes <= to; minutes += 5)
        {
            _time.Advance(TimeSpan.FromMinutes(5));
            await ReadAsync(user, headers);
        }
    }

    /// <summary>A guarded action (a new API key) at the moment the clock shows: whether it went through.</summary>
    private static async Task<HttpStatusCode> GuardedAsync(RestClient user)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "read" } });
        if (created.StatusCode == HttpStatusCode.Unauthorized)
            Assert.Equal("password-required", (await RestClient.JsonAsync(created))["type"]?.GetValue<string>());
        return created.StatusCode;
    }

    /// <summary>A remembered session read by the app every 5 minutes for 25 minutes, then <paramref name="at25"/>, then
    /// unmarked reads until minute 30; at 31 a guarded action.</summary>
    private async Task<HttpStatusCode> GuardedAfterAsync(Func<RestClient, Task> at25)
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        await ReadAsync(user, Marked);
        await ReadEveryFiveMinutesAsync(user, 5, 20);
        _time.Advance(TimeSpan.FromMinutes(5));
        await at25(user);
        await ReadEveryFiveMinutesAsync(user, 30, 30);
        _time.Advance(TimeSpan.FromMinutes(1));
        return await GuardedAsync(user);
    }

    [Fact]
    public async Task A_guarded_action_asks_for_the_password_30_minutes_after_the_persons_last_request() =>
        Assert.Equal(HttpStatusCode.Unauthorized, await GuardedAfterAsync(user => ReadAsync(user)));

    [Fact]
    public async Task A_marked_read_keeps_the_session_in_use() =>
        Assert.Equal(HttpStatusCode.Created, await GuardedAfterAsync(user => ReadAsync(user, Marked)));

    [Fact]
    public async Task A_navigation_the_browser_marks_as_the_persons_is_use() =>
        Assert.Equal(HttpStatusCode.Created, await GuardedAfterAsync(user => ReadAsync(user, Navigation)));

    [Fact]
    public async Task A_write_is_use() =>
        Assert.Equal(HttpStatusCode.Created, await GuardedAfterAsync(async user =>
        {
            using var written = await user.SendAsync(HttpMethod.Put, user.Url("a.md"), new { content = "a" });
            Assert.True(written.IsSuccessStatusCode);
        }));

    [Fact]
    public async Task A_write_from_another_origin_is_not_use() =>
        Assert.Equal(HttpStatusCode.Unauthorized, await GuardedAfterAsync(async user =>
        {
            using var request = new HttpRequestMessage(HttpMethod.Put, user.Url("a.md"))
            {
                Content = new StringContent("{\"content\":\"a\"}", Encoding.UTF8, "application/json"),
            };
            request.Headers.Add("Cookie", $"{CallerMiddleware.SessionCookie}={user.Session}");
            request.Headers.Add("Origin", "https://other.example");
            using var client = user.Api.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri("https://localhost") });
            using var written = await client.SendAsync(request, Ct);
            Assert.Equal(HttpStatusCode.Forbidden, written.StatusCode);
        }));

    [Fact]
    public async Task A_background_write_is_not_use() =>
        Assert.Equal(HttpStatusCode.Unauthorized, await GuardedAfterAsync(async user =>
        {
            using var written = await user.SendAsync(HttpMethod.Put, user.Url("a.md"), new { content = "a" }, headers: Background);
            Assert.True(written.IsSuccessStatusCode);
        }));

    [Fact]
    public async Task A_marked_read_the_app_sends_by_itself_is_not_use() =>
        Assert.Equal(HttpStatusCode.Unauthorized, await GuardedAfterAsync(user => ReadAsync(user, new Dictionary<string, string> { ["Kumbu-Use"] = "1", ["Kumbu-Background"] = "1" })));

    [Fact]
    public async Task A_request_to_an_endpoint_the_app_calls_in_the_background_is_not_use() =>
        Assert.Equal(HttpStatusCode.Unauthorized, await GuardedAfterAsync(async user =>
        {
            using var ticket = await user.SendAsync(HttpMethod.Post, "/api/ws-ticket", headers: Marked);
            Assert.Equal(HttpStatusCode.OK, ticket.StatusCode);
        }));

    [Fact]
    public async Task Reads_the_app_makes_by_itself_are_not_use()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api);
        await ReadEveryFiveMinutesAsync(user, 5, 30);
        _time.Advance(TimeSpan.FromMinutes(1));

        using var session = await user.GetAsync("/api/session");
        Assert.Equal(HttpStatusCode.Unauthorized, session.StatusCode);
    }

    [Fact]
    public async Task Only_a_persons_requests_keep_the_session_in_use()
    {
        await using var api = Timed();
        var user = await RestClient.NewAsync(api);
        await ReadEveryFiveMinutesAsync(user, 5, 60, Marked);
        _time.Advance(TimeSpan.FromMinutes(1));

        using var session = await user.GetAsync("/api/session");
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
    }

    [Fact]
    public async Task A_visit_begins_with_a_persons_request()
    {
        await using var api = Timed();
        var signedInAt = Now;
        var user = await RestClient.NewAsync(api, remember: true);
        var users = app.Database.GetCollection<UserDocument>("users");
        Task<DateTime?> LastSignInAsync() => users.Find(u => u.Id == user.User.Id).Project(u => u.LastSignInAt).SingleAsync(Ct);
        _time.Advance(TimeSpan.FromMinutes(45));

        using (var unmarked = await user.GetAsync("/api/session")) Assert.Equal(HttpStatusCode.OK, unmarked.StatusCode);
        Assert.Equal(signedInAt, await LastSignInAsync());
        using (var marked = await user.SendAsync(HttpMethod.Get, "/api/session", headers: Marked))
            Assert.Equal(signedInAt, (await RestClient.JsonAsync(marked))["previousSignInAt"]!.GetValue<DateTime>());
        Assert.Equal(Now, await LastSignInAsync());
    }
}
