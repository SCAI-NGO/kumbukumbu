// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>The access request endpoints: off by default, on with <c>Kumbu:AccessRequests:Enabled</c>, and one neutral answer.</summary>
[Collection("app")]
public sealed class AccessRequestApiTests(KumbuAppFactory app)
{
    private const string Password = "correct horse battery staple";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The challenges' clock, so a test needn't wait for <see cref="AccessChallenges.MinAge"/>.</summary>
    private readonly FakeTimeProvider _time = new(DateTimeOffset.UtcNow);

    private readonly string _ip = $"198.19.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}";

    private WebApplicationFactory<Program>? _on;

    private WebApplicationFactory<Program> On => _on ??= app.PublicApi.WithWebHostBuilder(b =>
    {
        b.UseSetting("Kumbu:AccessRequests:Enabled", "true");
        b.ConfigureServices(s => s.AddSingleton(sp => new AccessChallenges(sp.GetRequiredService<ServerSecret>(), _time)));
    });

    private IMongoCollection<BsonDocument> RequestDocs => app.Database.GetCollection<BsonDocument>("access_requests");

    private async Task<HttpResponseMessage> SendAsync(WebApplicationFactory<Program> api, HttpMethod method, string path, object? body = null, string? session = null, string? ip = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is not null) request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        if (session is not null) request.Headers.Add("Cookie", $"{CallerMiddleware.SessionCookie}={session}");
        request.Headers.Add("Origin", KumbuAppFactory.PublicUrl);
        request.Headers.Add("X-Forwarded-For", ip ?? _ip);
        using var client = api.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri("https://localhost") });
        return await client.SendAsync(request, Ct);
    }

    private static async Task<JsonNode> JsonAsync(HttpResponseMessage response) => JsonNode.Parse(await response.Content.ReadAsStringAsync(Ct))!;

    private async Task<(string Challenge, string Nonce)> SolvedAsync()
    {
        using var response = await SendAsync(On, HttpMethod.Post, "/api/access-requests/challenge");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await JsonAsync(response);
        var challenge = json["challenge"]!.GetValue<string>();
        var difficulty = json["difficulty"]!.GetValue<int>();
        _time.Advance(AccessChallenges.MinAge);
        for (var n = 0; ; n++)
        {
            if (AccessChallenges.LeadingZeroBits(SHA256.HashData(Encoding.ASCII.GetBytes($"{challenge}:{n}"))) >= difficulty) return (challenge, n.ToString());
        }
    }

    private async Task<HttpResponseMessage> SubmitAsync(string email, string? website = null, string? ip = null)
    {
        var (challenge, nonce) = await SolvedAsync();
        return await SendAsync(On, HttpMethod.Post, "/api/access-requests", new { name = "Lea Example", email, message = "Hello", challenge, nonce, website }, ip: ip);
    }

    private static string NewEmail() => $"lea.{Guid.NewGuid():N}@example.org";

    private async Task<string> AdminSessionAsync()
    {
        var username = "a" + Guid.NewGuid().ToString("N")[..12];
        await On.Services.GetRequiredService<UserCatalog>().CreateAsync(username, Password, Roles.Admin, Ct);
        using var response = await SendAsync(On, HttpMethod.Post, "/api/session", new { username, password = Password }, ip: $"198.19.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var cookie = response.Headers.GetValues("Set-Cookie").First(v => v.StartsWith(CallerMiddleware.SessionCookie + "=", StringComparison.Ordinal));
        return cookie[(CallerMiddleware.SessionCookie.Length + 1)..].Split(';')[0];
    }

    [Fact]
    public async Task Off_by_default_the_sign_in_page_hears_so_and_nothing_is_taken()
    {
        using var state = await SendAsync(app.PublicApi, HttpMethod.Get, "/api/access-requests");
        Assert.Equal(HttpStatusCode.OK, state.StatusCode);
        Assert.False((await JsonAsync(state))["enabled"]!.GetValue<bool>());

        using var challenge = await SendAsync(app.PublicApi, HttpMethod.Post, "/api/access-requests/challenge");
        Assert.Equal(HttpStatusCode.NotFound, challenge.StatusCode);
        using var submit = await SendAsync(app.PublicApi, HttpMethod.Post, "/api/access-requests", new { name = "Lea", email = "lea@example.org", challenge = "x.y", nonce = "1" });
        Assert.Equal(HttpStatusCode.NotFound, submit.StatusCode);
    }

    [Fact]
    public async Task A_request_and_a_repeat_get_the_same_answer_and_an_admin_answers_with_an_invitation()
    {
        using (var state = await SendAsync(On, HttpMethod.Get, "/api/access-requests"))
        {
            Assert.True((await JsonAsync(state))["enabled"]!.GetValue<bool>());
        }

        var email = NewEmail();
        using var first = await SubmitAsync(email);
        using var repeat = await SubmitAsync(email.ToUpperInvariant());
        Assert.Equal(HttpStatusCode.Accepted, first.StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, repeat.StatusCode);
        Assert.Equal(await first.Content.ReadAsStringAsync(Ct), await repeat.Content.ReadAsStringAsync(Ct));

        var session = await AdminSessionAsync();
        using var list = await SendAsync(On, HttpMethod.Get, "/api/admin/access-requests", session: session);
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        var mine = Assert.Single((await JsonAsync(list))["requests"]!.AsArray(), r => r!["email"]!.GetValue<string>() == email)!;
        Assert.Equal("Lea Example", mine["name"]!.GetValue<string>());
        Assert.Equal("Hello", mine["message"]!.GetValue<string>());

        using var invite = await SendAsync(On, HttpMethod.Post, $"/api/admin/access-requests/{mine["id"]!.GetValue<string>()}/invite", session: session);
        Assert.Equal(HttpStatusCode.OK, invite.StatusCode);
        var invited = await JsonAsync(invite);
        Assert.StartsWith(KumbuAppFactory.PublicUrl + "/join#", invited["link"]!.GetValue<string>());
        Assert.Equal(email, invited["email"]!.GetValue<string>());
        Assert.Equal("Lea Example", invited["invitation"]!["note"]!.GetValue<string>());
        Assert.Equal(0, await RequestDocs.CountDocumentsAsync(Builders<BsonDocument>.Filter.Eq("email", email), cancellationToken: Ct));
    }

    [Fact]
    public async Task The_hidden_field_filled_in_is_answered_alike_and_nothing_is_kept()
    {
        var email = NewEmail();
        using var response = await SubmitAsync(email, website: "https://spam.example");

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Equal(0, await RequestDocs.CountDocumentsAsync(Builders<BsonDocument>.Filter.Eq("email", email), cancellationToken: Ct));
    }

    [Fact]
    public async Task Without_the_work_done_or_too_soon_a_request_is_refused()
    {
        using var challengeResponse = await SendAsync(On, HttpMethod.Post, "/api/access-requests/challenge");
        var challenge = (await JsonAsync(challengeResponse))["challenge"]!.GetValue<string>();

        using var soon = await SendAsync(On, HttpMethod.Post, "/api/access-requests", new { name = "Lea", email = NewEmail(), challenge, nonce = "0" });
        Assert.Equal(HttpStatusCode.BadRequest, soon.StatusCode);

        using var forged = await SendAsync(On, HttpMethod.Post, "/api/access-requests", new { name = "Lea", email = NewEmail(), challenge = "AAAA.AAAA", nonce = "0" });
        Assert.Equal(HttpStatusCode.BadRequest, forged.StatusCode);
    }

    [Fact]
    public async Task An_address_gets_five_requests_an_hour()
    {
        for (var i = 0; i < Kumbu.Server.Api.AccountLimits.AccessRequestsPerAddress; i++)
        {
            using var taken = await SubmitAsync(NewEmail());
            Assert.Equal(HttpStatusCode.Accepted, taken.StatusCode);
        }

        using var refused = await SubmitAsync(NewEmail());
        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
    }

    [Fact]
    public async Task Only_admins_see_requests()
    {
        var username = "u" + Guid.NewGuid().ToString("N")[..12];
        await On.Services.GetRequiredService<UserCatalog>().CreateAsync(username, Password, Roles.User, Ct);
        using var signIn = await SendAsync(On, HttpMethod.Post, "/api/session", new { username, password = Password }, ip: $"198.19.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}");
        var cookie = signIn.Headers.GetValues("Set-Cookie").First(v => v.StartsWith(CallerMiddleware.SessionCookie + "=", StringComparison.Ordinal));
        var session = cookie[(CallerMiddleware.SessionCookie.Length + 1)..].Split(';')[0];

        using var list = await SendAsync(On, HttpMethod.Get, "/api/admin/access-requests", session: session);
        Assert.Equal(HttpStatusCode.Forbidden, list.StatusCode);
        using var declineAll = await SendAsync(On, HttpMethod.Post, "/api/admin/access-requests/decline-all", session: session);
        Assert.Equal(HttpStatusCode.Forbidden, declineAll.StatusCode);
        using var anonymous = await SendAsync(On, HttpMethod.Get, "/api/admin/access-requests");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
    }

    [Fact]
    public async Task A_full_list_says_so_with_the_count_turned_away_and_declining_all_makes_room()
    {
        // L10-05. The app's database is shared, so the test starts from an empty list.
        var session = await AdminSessionAsync();
        using (var clear = await SendAsync(On, HttpMethod.Post, "/api/admin/access-requests/decline-all", session: session))
        {
            Assert.Equal(HttpStatusCode.NoContent, clear.StatusCode);
        }

        var now = DateTime.UtcNow;
        await RequestDocs.InsertManyAsync(
            Enumerable.Range(0, AccessRequests.MaxOpen).Select(i => new BsonDocument
            {
                { "_id", $"full{i}" }, { "name", "x" }, { "email", $"full{i}@example.org" }, { "emailKey", $"full{i}@example.org" }, { "createdAt", now }, { "expiresAt", now.AddDays(1) },
            }),
            cancellationToken: Ct);
        using (var dropped = await SubmitAsync(NewEmail()))
        {
            Assert.Equal(HttpStatusCode.Accepted, dropped.StatusCode);
        }

        using (var list = await SendAsync(On, HttpMethod.Get, "/api/admin/access-requests", session: session))
        {
            var json = await JsonAsync(list);
            Assert.True(json["full"]!.GetValue<bool>());
            Assert.Equal(1, json["dropped"]!.GetValue<int>());
            Assert.Equal(AccessRequests.MaxOpen, json["requests"]!.AsArray().Count);
        }

        using (var declined = await SendAsync(On, HttpMethod.Post, "/api/admin/access-requests/decline-all", session: session))
        {
            Assert.Equal(HttpStatusCode.NoContent, declined.StatusCode);
        }

        var email = NewEmail();
        using (var taken = await SubmitAsync(email))
        {
            Assert.Equal(HttpStatusCode.Accepted, taken.StatusCode);
        }

        using var after = await SendAsync(On, HttpMethod.Get, "/api/admin/access-requests", session: session);
        var body = await JsonAsync(after);
        Assert.False(body["full"]!.GetValue<bool>());
        Assert.Equal(0, body["dropped"]!.GetValue<int>());
        Assert.Equal(email, Assert.Single(body["requests"]!.AsArray())!["email"]!.GetValue<string>());
    }
}
