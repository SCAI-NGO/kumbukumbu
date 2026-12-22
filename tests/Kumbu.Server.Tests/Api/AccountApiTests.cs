// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Tests.Vaults;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>The account REST API: sign-in, join, recovery, password, API keys and the admin's tools.</summary>
[Collection("app")]
public sealed class AccountApiTests(KumbuAppFactory app)
{
    private const string Password = "correct horse battery staple";
    private const string NewPassword = "another horse, another staple";
    private const string Origin = KumbuAppFactory.PublicUrl;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    /// <summary>An address of this test's own, so rate limits of other tests don't reach it.</summary>
    private readonly string _ip = $"198.18.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}";

    private HttpClient Client(WebApplicationFactory<Program>? factory = null) =>
        (factory ?? Api).CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri("https://localhost") });

    private async Task<HttpResponseMessage> SendAsync(
        HttpMethod method, string path, object? body = null, string? session = null, string? origin = Origin, string? ip = null, string? bearer = null,
        HttpClient? http = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (body is not null) request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        if (session is not null) request.Headers.Add("Cookie", $"{CallerMiddleware.SessionCookie}={session}");
        if (origin is not null) request.Headers.Add("Origin", origin);
        if (bearer is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        request.Headers.Add("X-Forwarded-For", ip ?? _ip);
        if (http is not null) return await http.SendAsync(request, Ct);
        using var client = Client();
        return await client.SendAsync(request, Ct);
    }

    private static async Task<JsonNode> JsonAsync(HttpResponseMessage response) =>
        JsonNode.Parse(await response.Content.ReadAsStringAsync(Ct))!;

    private static string? SetCookie(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Set-Cookie", out var values)
            ? values.FirstOrDefault(v => v.StartsWith(CallerMiddleware.SessionCookie + "=", StringComparison.Ordinal))
            : null;

    /// <summary>The session secret a response set in the cookie.</summary>
    private static string SessionOf(HttpResponseMessage response)
    {
        var cookie = SetCookie(response) ?? throw new InvalidOperationException("No session cookie was set.");
        var value = cookie[(CallerMiddleware.SessionCookie.Length + 1)..].Split(';')[0];
        Assert.NotEmpty(value);
        return value;
    }

    private static string NewUsername() => "u" + Guid.NewGuid().ToString("N")[..12];

    private async Task<string> NewUserAsync(string role = Roles.User)
    {
        var username = NewUsername();
        await Api.Services.GetRequiredService<UserCatalog>().CreateAsync(username, Password, role, Ct);
        return username;
    }

    private async Task<string> SignInAsync(string username, string password = Password)
    {
        using var response = await SendAsync(HttpMethod.Post, "/api/session", new { username, password }, ip: NewIp());
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return SessionOf(response);
    }

    private Task<HttpResponseMessage> PeekAsync(string code, HttpClient? http = null) =>
        SendAsync(HttpMethod.Post, "/api/invitations/peek", new { code }, http: http);

    private async Task<string> InvitationCodeAsync(string role = "user")
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var created = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role, password = Password }, session: admin);
        return (await JsonAsync(created))["code"]!.GetValue<string>();
    }

    /// <summary>A user who joined by invitation, with a vault <c>Arbeit</c> and two API keys for it: the username,
    /// the recovery key from joining, the join's session and the keys.</summary>
    private async Task<(string Username, string RecoveryKey, string Session, string[] Keys)> JoinedWithKeysAsync()
    {
        var code = await InvitationCodeAsync();
        var username = NewUsername();
        using var join = await SendAsync(HttpMethod.Post, "/api/join", new { code, username, password = Password });
        var recoveryKey = (await JsonAsync(join))["recoveryKey"]!.GetValue<string>();
        var session = SessionOf(join);
        using var vault = await SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Arbeit" }, session: session);
        Assert.Equal(HttpStatusCode.Created, vault.StatusCode);
        var keys = new List<string>();
        foreach (var (name, right) in new[] { ("laptop", "write"), ("phone", "read") })
        {
            using var created = await SendAsync(HttpMethod.Post, "/api/keys", new { name, vaults = new Dictionary<string, string> { ["Arbeit"] = right } }, session: session);
            keys.Add((await JsonAsync(created))["key"]!.GetValue<string>());
        }

        foreach (var key in keys) Assert.Equal((HttpStatusCode.OK, HttpStatusCode.OK), await KeyStatusAsync(key));
        return (username, recoveryKey, session, [.. keys]);
    }

    /// <summary>Waits until the user has no vault pending re-keying and none of <paramref name="vaultIds"/> is in its
    /// two-key period.</summary>
    private async Task RekeyedAsync(string username, IReadOnlyCollection<string> vaultIds)
    {
        var until = DateTime.UtcNow.AddSeconds(30);
        while ((await app.Database.GetCollection<UserDocument>("users").Find(u => u.Username == username).SingleAsync(Ct)).RekeyPending is { Count: > 0 }
            || await app.Database.GetCollection<VaultDocument>("vaults").Find(v => vaultIds.Contains(v.Id) && v.RekeyStartedAt != null).AnyAsync(Ct))
        {
            Assert.True(DateTime.UtcNow < until, "The vaults were not re-keyed in time.");
            await Task.Delay(50, Ct);
        }
    }

    /// <summary>What an API key gets on the REST API and on <c>/mcp</c>.</summary>
    private async Task<(HttpStatusCode Api, HttpStatusCode Mcp)> KeyStatusAsync(string key)
    {
        using var api = await SendAsync(HttpMethod.Get, "/api/vaults", origin: null, bearer: key);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/mcp")
        {
            Content = new StringContent(
                """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"raw","version":"0"}}}""",
                Encoding.UTF8,
                "application/json"),
        };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Accept.ParseAdd("text/event-stream");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        request.Headers.Add("X-Forwarded-For", _ip);
        using var http = Client();
        using var mcp = await http.SendAsync(request, Ct);
        return (api.StatusCode, mcp.StatusCode);
    }

    private static string NewIp() => $"198.19.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}";

    [Fact]
    public async Task The_join_flow_creates_the_account_signs_it_in_and_shows_the_recovery_key_once()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var created = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "user", note = "for Lea" }, session: admin);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var invitation = await JsonAsync(created);
        var code = invitation["code"]!.GetValue<string>();
        Assert.Equal($"{Origin}/join#{code}", invitation["link"]!.GetValue<string>());

        // The join page sees role, expiry and validity, nothing about who made it or for whom.
        using var peek = await PeekAsync(code);
        Assert.Equal(HttpStatusCode.OK, peek.StatusCode);
        var peeked = (await JsonAsync(peek)).AsObject();
        Assert.Equal(["expiresAt", "role", "valid"], peeked.Select(p => p.Key).Order());
        Assert.Equal("user", peeked["role"]!.GetValue<string>());
        Assert.True(peeked["valid"]!.GetValue<bool>());

        var username = NewUsername();
        using var join = await SendAsync(HttpMethod.Post, "/api/join", new { code, username, password = Password });

        Assert.Equal(HttpStatusCode.OK, join.StatusCode);
        var joined = await JsonAsync(join);
        Assert.Equal(username, joined["user"]!["username"]!.GetValue<string>());
        Assert.Equal("user", joined["user"]!["role"]!.GetValue<string>());
        var recoveryKey = joined["recoveryKey"]!.GetValue<string>();
        Assert.True(RecoveryKey.TryParse(recoveryKey, out _));

        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: SessionOf(join));
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        var meJson = await JsonAsync(me);
        Assert.Equal(username, meJson["user"]!["username"]!.GetValue<string>());
        Assert.DoesNotContain(recoveryKey, meJson.ToJsonString(), StringComparison.Ordinal);

        using var used = await PeekAsync(code);
        var usedJson = await JsonAsync(used);
        Assert.False(usedJson["valid"]!.GetValue<bool>());
        Assert.Equal("used", usedJson["reason"]!.GetValue<string>());

        using var again = await SendAsync(HttpMethod.Post, "/api/join", new { code, username = NewUsername(), password = Password });
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
        Assert.Equal("This invitation has been used already.", (await JsonAsync(again))["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task No_invitation_code_reaches_the_log()
    {
        var log = new CapturedLog();
        await using var logged = Api.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(log)));
        using var http = Client(logged);
        var code = await InvitationCodeAsync();

        using var peek = await PeekAsync(code, http);
        using var join = await SendAsync(HttpMethod.Post, "/api/join", new { code, username = NewUsername(), password = Password }, http: http);
        // A code in a path (an old-style link pasted somewhere) must not be logged either.
        using var inPath = await SendAsync(HttpMethod.Get, $"/api/invitations/{code}", http: http);

        Assert.Equal(HttpStatusCode.OK, join.StatusCode);
        Assert.Contains(log.Lines, l => l.Contains("was used by", StringComparison.Ordinal));
        Assert.DoesNotContain(log.Lines, l => l.Contains(code, StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_invitation_code_is_never_part_of_an_api_path()
    {
        var code = await InvitationCodeAsync();

        using var old = await SendAsync(HttpMethod.Get, $"/api/invitations/{code}");

        Assert.NotEqual(HttpStatusCode.OK, old.StatusCode);
    }

    [Fact]
    public async Task An_unknown_invitation_code_is_404()
    {
        using var response = await PeekAsync(new string('A', 43));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.NotNull((await JsonAsync(response))["error"]);
    }

    /// <summary>Per network (IPv4 /24), as wrong pairing codes are: another address of it doesn't start afresh.</summary>
    [Fact]
    public async Task Peek_at_an_account_invitation_is_rate_limited()
    {
        var code = new string('A', 43);
        for (var i = 1; i <= Kumbu.Server.Api.AccountLimits.AccountInvitationPeeksPerNetwork; i++)
        {
            using var peek = await SendAsync(HttpMethod.Post, "/api/invitations/peek", new { code }, ip: $"192.0.2.{i}");
            Assert.Equal(HttpStatusCode.NotFound, peek.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, "/api/invitations/peek", new { code }, ip: "192.0.2.200");
        using var elsewhere = await PeekAsync(code);

        Assert.Equal((HttpStatusCode)429, limited.StatusCode);
        Assert.True(limited.Headers.RetryAfter is not null);
        Assert.Equal(HttpStatusCode.NotFound, elsewhere.StatusCode);
    }

    [Theory]
    [InlineData("deactivated")]
    [InlineData("deleted")]
    public async Task A_join_whose_session_cannot_start_any_more_still_answers_without_a_cookie(string what)
    {
        // Between the join's sign-in and its session: the user is deactivated, or gone.
        var username = await NewUserAsync();
        var (user, userKey, readAt) = (await Api.Services.GetRequiredService<UserCatalog>().TrySignInAsync(username, Password, Ct))!.Value;
        var users = app.Database.GetCollection<UserDocument>("users");
        if (what == "deactivated") await users.UpdateOneAsync(u => u.Id == user.Id, Builders<UserDocument>.Update.Set(u => u.Active, false), cancellationToken: Ct);
        else await users.DeleteOneAsync(u => u.Id == user.Id, Ct);

        var sessions = Api.Services.GetRequiredService<Sessions>();
        Assert.Null(await Kumbu.Server.Api.AccountApi.TryStartSessionAsync(sessions, user, userKey, readAt));

        Assert.Equal(0, await app.Database.GetCollection<UserSlotDocument>("user_slots")
            .CountDocumentsAsync(sl => sl.User == user.Id && sl.Kind == UserSlotDocument.Session, cancellationToken: Ct));
    }

    [Fact]
    public async Task A_session_starts_for_a_user_who_is_still_there()
    {
        var username = await NewUserAsync();
        var (user, userKey, readAt) = (await Api.Services.GetRequiredService<UserCatalog>().TrySignInAsync(username, Password, Ct))!.Value;

        var secret = await Kumbu.Server.Api.AccountApi.TryStartSessionAsync(Api.Services.GetRequiredService<Sessions>(), user, userKey, readAt);

        Assert.NotNull(await Api.Services.GetRequiredService<Sessions>().ResolveAsync(secret!, Ct));
    }

    [Fact]
    public async Task A_taken_username_at_join_is_409_and_the_invitation_stays_usable()
    {
        var taken = await NewUserAsync();
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var created = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "user" }, session: admin);
        var code = (await JsonAsync(created))["code"]!.GetValue<string>();

        using var join = await SendAsync(HttpMethod.Post, "/api/join", new { code, username = taken, password = Password });

        Assert.Equal(HttpStatusCode.Conflict, join.StatusCode);
        Assert.Null(SetCookie(join));
        using var peek = await PeekAsync(code);
        Assert.True((await JsonAsync(peek))["valid"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Signing_in_sets_a_strict_session_cookie_and_signing_out_ends_the_session()
    {
        var username = await NewUserAsync();

        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = Password });

        Assert.Equal(HttpStatusCode.OK, signIn.StatusCode);
        Assert.Equal(username, (await JsonAsync(signIn))["user"]!["username"]!.GetValue<string>());
        var cookie = SetCookie(signIn)!.ToLowerInvariant();
        Assert.Contains("httponly", cookie, StringComparison.Ordinal);
        Assert.Contains("secure", cookie, StringComparison.Ordinal);
        Assert.Contains("samesite=strict", cookie, StringComparison.Ordinal);
        Assert.Contains("path=/", cookie, StringComparison.Ordinal);
        var session = SessionOf(signIn);

        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: session);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);

        using var signOut = await SendAsync(HttpMethod.Delete, "/api/session", session: session);
        Assert.Equal(HttpStatusCode.NoContent, signOut.StatusCode);
        Assert.Contains("expires=", SetCookie(signOut)!, StringComparison.OrdinalIgnoreCase);

        using var after = await SendAsync(HttpMethod.Get, "/api/session", session: session);
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    [Fact]
    public async Task The_session_shows_the_previous_sign_in()
    {
        var username = await NewUserAsync();
        await SignInAsync(username);
        var second = await SignInAsync(username);

        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: second);

        Assert.NotNull((await JsonAsync(me))["previousSignInAt"]?.GetValue<DateTime>());
    }

    [Fact]
    public async Task A_wrong_password_and_an_unknown_user_get_the_same_answer()
    {
        var username = await NewUserAsync();

        using var wrong = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = "not the password at all" });
        using var unknown = await SendAsync(HttpMethod.Post, "/api/session", new { username = NewUsername(), password = Password });

        Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
        Assert.Equal(await wrong.Content.ReadAsStringAsync(Ct), await unknown.Content.ReadAsStringAsync(Ct));
        Assert.Null(SetCookie(wrong));
        Assert.Null(SetCookie(unknown));
    }

    [Fact]
    public async Task Sign_in_takes_five_tries_per_minute_per_username_from_any_address()
    {
        var username = await NewUserAsync();
        for (var i = 0; i < 5; i++)
        {
            using var wrong = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = "wrong password " + i }, ip: NewIp());
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        }

        // Even the right password, from yet another address: the username has used up its tries.
        using var limited = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = Password }, ip: NewIp());

        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.True(limited.Headers.RetryAfter?.Delta > TimeSpan.Zero);
        Assert.NotNull((await JsonAsync(limited))["error"]);
        Assert.Null(SetCookie(limited));
    }

    [Fact]
    public async Task Sign_in_takes_twenty_tries_per_minute_per_address()
    {
        for (var i = 0; i < 20; i++)
        {
            using var wrong = await SendAsync(HttpMethod.Post, "/api/session", new { username = NewUsername(), password = Password });
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, "/api/session", new { username = NewUsername(), password = Password });
        using var elsewhere = await SendAsync(HttpMethod.Post, "/api/session", new { username = NewUsername(), password = Password }, ip: NewIp());

        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, elsewhere.StatusCode);
    }

    [Theory]
    [InlineData("/api/join")]
    [InlineData("/api/recover")]
    public async Task Join_and_recovery_take_five_tries_per_minute_per_address(string path)
    {
        object body = path == "/api/join"
            ? new { code = new string('A', 43), username = NewUsername(), password = Password }
            : new { username = NewUsername(), recoveryKey = "not-a-recovery-key", newPassword = NewPassword };
        for (var i = 0; i < 5; i++)
        {
            using var refused = await SendAsync(HttpMethod.Post, path, body);
            Assert.NotEqual(HttpStatusCode.TooManyRequests, refused.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, path, body);

        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.True(limited.Headers.RetryAfter?.Delta > TimeSpan.Zero);
    }

    [Fact]
    public async Task A_state_changing_request_with_a_foreign_origin_is_403()
    {
        var session = await SignInAsync(await NewUserAsync());

        using var foreign = await SendAsync(HttpMethod.Post, "/api/sessions/end-others", session: session, origin: "https://evil.example");
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = NewUsername(), password = Password }, origin: "https://evil.example");

        Assert.Equal(HttpStatusCode.Forbidden, foreign.StatusCode);
        Assert.NotNull((await JsonAsync(foreign))["error"]);
        Assert.Equal(HttpStatusCode.Forbidden, signIn.StatusCode);
    }

    [Fact]
    public async Task A_state_changing_request_with_a_session_and_no_origin_is_403()
    {
        var session = await SignInAsync(await NewUserAsync());

        using var missing = await SendAsync(HttpMethod.Delete, "/api/session", session: session, origin: null);
        using var stillThere = await SendAsync(HttpMethod.Get, "/api/session", session: session, origin: null);

        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        Assert.Equal(HttpStatusCode.OK, stillThere.StatusCode);
    }

    [Fact]
    public async Task Without_a_public_url_the_origin_must_be_the_requests_own()
    {
        // The plain app: no PublicUrl, and its own Argon2 parameters, so the user is created through it.
        using var http = Client(app);
        var username = NewUsername();
        await app.Services.GetRequiredService<UserCatalog>().CreateAsync(username, Password, Roles.User, Ct);

        using var foreign = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = Password }, origin: Origin, http: http);
        using var own = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = Password }, origin: "https://localhost", http: http);

        Assert.Equal(HttpStatusCode.Forbidden, foreign.StatusCode);
        Assert.Equal(HttpStatusCode.OK, own.StatusCode);
    }

    [Fact]
    public async Task A_bearer_caller_needs_no_origin_but_is_refused_account_endpoints_even_as_an_admins_key()
    {
        var username = await NewUserAsync(Roles.Admin);
        var (user, userKey, readAt) = (await Api.Services.GetRequiredService<UserCatalog>().TrySignInAsync(username, Password, Ct))!.Value;
        var vault = await Api.Services.GetRequiredService<VaultCatalog>().CreateForUserAsync("Notizen", user.Id, userKey, Ct);
        var (key, _) = await Api.Services.GetRequiredService<ApiKeys>().CreateAsync(user, userKey, readAt, "laptop", new Dictionary<string, KeyRight> { [vault.Id] = KeyRight.Write }, Ct);

        foreach (var (method, path) in new[]
                 {
                     (HttpMethod.Get, "/api/admin/users"), (HttpMethod.Get, "/api/keys"), (HttpMethod.Post, "/api/keys"),
                     (HttpMethod.Post, "/api/recovery-key"), (HttpMethod.Get, "/api/session"), (HttpMethod.Post, "/api/account/delete"),
                     (HttpMethod.Post, "/api/vaults/Notizen/delete"), (HttpMethod.Post, "/api/admin/users/someone/delete"),
                     (HttpMethod.Get, "/api/account/preferences"), (HttpMethod.Put, "/api/account/preferences"),
                 })
        {
            using var response = await SendAsync(method, path, method != HttpMethod.Get ? new { } : null, origin: null, bearer: key);
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            Assert.Contains("signed-in session", (await JsonAsync(response))["error"]!.GetValue<string>(), StringComparison.Ordinal);
        }

        using var dev = await SendAsync(HttpMethod.Get, "/api/keys", origin: null, bearer: KumbuAppFactory.Token);
        Assert.Equal(HttpStatusCode.Forbidden, dev.StatusCode);
    }

    [Fact]
    public async Task A_non_admin_gets_403_on_every_admin_endpoint()
    {
        var session = await SignInAsync(await NewUserAsync());

        foreach (var (method, path, body) in new (HttpMethod, string, object?)[]
                 {
                     (HttpMethod.Get, "/api/admin/users", null),
                     (HttpMethod.Patch, "/api/admin/users/someone", new { active = false }),
                     (HttpMethod.Post, "/api/admin/users/someone/delete", new { password = Password, confirm = "someone" }),
                     (HttpMethod.Get, "/api/admin/invitations", null),
                     (HttpMethod.Post, "/api/admin/invitations", new { role = "user" }),
                     (HttpMethod.Delete, "/api/admin/invitations/something", null),
                 })
        {
            using var response = await SendAsync(method, path, body, session: session);
            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{method} {path}: {response.StatusCode}");
            Assert.NotNull((await JsonAsync(response))["error"]);
        }
    }

    [Fact]
    public async Task Deleting_vaults_one_after_another_runs_into_the_password_check_limit_and_says_why()
    {
        var session = await SignInAsync(await NewUserAsync());
        var limit = Kumbu.Server.Api.AccountLimits.SignInsPerUsername;
        for (var i = 0; i <= limit; i++)
        {
            using var made = await SendAsync(HttpMethod.Post, "/api/vaults", new { name = $"Alt{i}" }, session: session);
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        for (var i = 0; i < limit; i++)
        {
            using var deleted = await SendAsync(HttpMethod.Post, $"/api/vaults/Alt{i}/delete", new { password = Password, confirm = $"Alt{i}" }, session: session);
            Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, $"/api/vaults/Alt{limit}/delete", new { password = Password, confirm = $"Alt{limit}" }, session: session);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal($"Your password has been checked {limit} times in the last minute; try again in a minute.",
            (await JsonAsync(limited))["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_vault_is_deleted_by_its_owner_with_its_name_typed()
    {
        var username = await NewUserAsync();
        var session = await SignInAsync(username);
        using (var made = await SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Alt Ablage" }, session: session)) Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        using (var made = await SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Arbeit" }, session: session)) Assert.Equal(HttpStatusCode.Created, made.StatusCode);

        using var mistyped = await SendAsync(HttpMethod.Post, "/api/vaults/Alt%20Ablage/delete", new { password = Password, confirm = "alt ablage" }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, mistyped.StatusCode);
        using var unknown = await SendAsync(HttpMethod.Post, "/api/vaults/Fremd/delete", new { password = Password, confirm = "Fremd" }, session: session);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        using var wrongPassword = await SendAsync(HttpMethod.Post, "/api/vaults/Alt%20Ablage/delete", new { password = NewPassword, confirm = "Alt Ablage" }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, wrongPassword.StatusCode);
        Assert.Equal("The password is wrong.", (await JsonAsync(wrongPassword))["error"]!.GetValue<string>());
        using var noOrigin = await SendAsync(HttpMethod.Post, "/api/vaults/Alt%20Ablage/delete", new { password = Password, confirm = "Alt Ablage" }, session: session, origin: null);
        Assert.Equal(HttpStatusCode.Forbidden, noOrigin.StatusCode);
        using (var before = await SendAsync(HttpMethod.Get, "/api/vaults", session: session))
        {
            Assert.Equal(3, (await JsonAsync(before)).AsArray().Count);
        }

        using var deleted = await SendAsync(HttpMethod.Post, "/api/vaults/Alt%20Ablage/delete", new { password = Password, confirm = "Alt Ablage" }, session: session);
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);

        using var list = await SendAsync(HttpMethod.Get, "/api/vaults", session: session);
        Assert.Equal(["Arbeit", "Skills"], (await JsonAsync(list)).AsArray().Select(v => v!["name"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Deleting_a_vault_takes_five_password_checks_a_minute_then_429()
    {
        var username = await NewUserAsync();
        var session = await SignInAsync(username);
        using (var made = await SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Arbeit" }, session: session)) Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        for (var i = 0; i < 5; i++)
        {
            using var refused = await SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/delete", new { password = NewPassword, confirm = "Arbeit" }, session: session);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/delete", new { password = Password, confirm = "Arbeit" }, session: session);

        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        using var list = await SendAsync(HttpMethod.Get, "/api/vaults", session: session);
        Assert.Equal(["Arbeit", "Skills"], (await JsonAsync(list)).AsArray().Select(v => v!["name"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Deleting_a_user_takes_five_checks_of_the_admins_password_a_minute_then_429()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        for (var i = 0; i < 5; i++)
        {
            using var refused = await SendAsync(HttpMethod.Post, "/api/admin/users/someone/delete", new { password = NewPassword, confirm = "someone" }, session: admin);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, "/api/admin/users/someone/delete", new { password = Password, confirm = "someone" }, session: admin);

        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
    }

    [Fact]
    public async Task Deleting_ones_account_needs_the_password_and_the_username_and_ends_the_session()
    {
        var username = await NewUserAsync();
        var session = await SignInAsync(username);
        var other = await SignInAsync(username);

        using var wrongPassword = await SendAsync(HttpMethod.Post, "/api/account/delete", new { password = NewPassword, confirm = username }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, wrongPassword.StatusCode);
        using var wrongName = await SendAsync(HttpMethod.Post, "/api/account/delete", new { password = Password, confirm = "someone" }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, wrongName.StatusCode);

        using var deleted = await SendAsync(HttpMethod.Post, "/api/account/delete", new { password = Password, confirm = username }, session: session);

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Contains("expires=Thu, 01 Jan 1970", SetCookie(deleted), StringComparison.OrdinalIgnoreCase);
        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: other);
        Assert.Equal(HttpStatusCode.Unauthorized, me.StatusCode);
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username, password = Password }, ip: NewIp());
        Assert.Equal(HttpStatusCode.Unauthorized, signIn.StatusCode);
    }

    [Fact]
    public async Task An_admin_deletes_an_active_user_and_gets_a_receipt()
    {
        var adminName = await NewUserAsync(Roles.Admin);
        var admin = await SignInAsync(adminName);
        var target = await RestClient.NewAsync(Api, "Arbeit");
        await target.CreateAsync("plan.md", "# Plan\n");
        var id = target.User.Id;

        using var mistyped = await SendAsync(HttpMethod.Post, $"/api/admin/users/{id}/delete", new { password = Password, confirm = "someone" }, session: admin);
        Assert.Equal(HttpStatusCode.BadRequest, mistyped.StatusCode);
        using var wrongPassword = await SendAsync(HttpMethod.Post, $"/api/admin/users/{id}/delete", new { password = NewPassword, confirm = target.Username }, session: admin);
        Assert.Equal(HttpStatusCode.BadRequest, wrongPassword.StatusCode);
        Assert.Equal("Your password is wrong.", (await JsonAsync(wrongPassword))["error"]!.GetValue<string>());

        using var deleted = await SendAsync(HttpMethod.Post, $"/api/admin/users/{id}/delete", new { password = Password, confirm = target.Username }, session: admin);

        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
        var json = await JsonAsync(deleted);
        Assert.Equal(id, json["userId"]!.GetValue<string>());
        Assert.Equal(target.Username, json["username"]!.GetValue<string>());
        Assert.Equal(adminName, json["deletedBy"]!.GetValue<string>());
        Assert.Equal(2, json["vaults"]!.GetValue<int>());
        Assert.Equal(1, json["notes"]!.GetValue<long>());
        Assert.Equal(0, json["attachments"]!.GetValue<long>());
        Assert.Equal(0, json["apiKeys"]!.GetValue<int>());
        Assert.Equal(0, json["connections"]!.GetValue<int>());
        Assert.Equal(0, json["invitations"]!.GetValue<int>());
        Assert.Empty(json["externalProviders"]!.AsArray());
        Assert.Null(json["privacyContact"]);
        Assert.False(json["listed"]!.GetValue<bool>());
        Assert.NotEqual(default, json["deletedAt"]!.GetValue<DateTime>());
        // The target's own session is gone with them.
        using var theirs = await target.GetAsync("/api/session");
        Assert.Equal(HttpStatusCode.Unauthorized, theirs.StatusCode);
        using var again = await SendAsync(HttpMethod.Post, $"/api/admin/users/{id}/delete", new { password = Password, confirm = target.Username }, session: admin);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        using var list = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);
        Assert.DoesNotContain(target.Username, await list.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_admin_deleting_themselves_here_is_sent_to_settings()
    {
        var adminName = await NewUserAsync(Roles.Admin);
        var admin = await SignInAsync(adminName);
        var id = (await Api.Services.GetRequiredService<UserCatalog>().TrySignInAsync(adminName, Password, Ct))!.Value.User.Id;

        using var self = await SendAsync(HttpMethod.Post, $"/api/admin/users/{id}/delete", new { password = Password, confirm = adminName }, session: admin);

        Assert.Equal(HttpStatusCode.Forbidden, self.StatusCode);
        Assert.Equal("Delete your own account in Settings.", (await JsonAsync(self))["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_receipt_names_no_vault_or_note()
    {
        var log = new CapturedLog();
        await using var logged = Api.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(log)));
        using var http = Client(logged);
        var target = await RestClient.NewAsync(logged, "Geheimprojekt");
        await target.CreateAsync("Plan X.md", "# Plan X\n\nGeheim.\n");
        var adminName = NewUsername();
        await logged.Services.GetRequiredService<UserCatalog>().CreateAsync(adminName, Password, Roles.Admin, Ct);
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = adminName, password = Password }, ip: NewIp(), http: http);
        var admin = SessionOf(signIn);

        using var deleted = await SendAsync(
            HttpMethod.Post, $"/api/admin/users/{target.User.Id}/delete", new { password = Password, confirm = target.Username }, session: admin, http: http);

        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
        var body = await deleted.Content.ReadAsStringAsync(Ct);
        Assert.Contains(log.Lines, l => l.Contains($"deleted user {target.User.Id}", StringComparison.Ordinal));
        Assert.DoesNotContain(log.Lines, l => l.Contains("deleted user", StringComparison.Ordinal) && l.Contains(target.Username, StringComparison.Ordinal));
        foreach (var secret in new[] { "Geheimprojekt", "Plan X", "Geheim" })
        {
            Assert.DoesNotContain(secret, body, StringComparison.Ordinal);
            Assert.DoesNotContain(log.Lines, l => l.Contains(secret, StringComparison.Ordinal));
        }
    }

    [Fact]
    public async Task The_receipt_says_listed_when_the_deletion_list_is_configured()
    {
        var dir = Path.Combine(Path.GetTempPath(), "kumbu-deletions-" + Guid.NewGuid().ToString("N"));
        try
        {
            await using var configured = Api.WithWebHostBuilder(b => b.UseSetting("Kumbu:Deletions:Path", dir));
            using var http = Client(configured);
            var target = await RestClient.NewAsync(configured);
            var adminName = NewUsername();
            await configured.Services.GetRequiredService<UserCatalog>().CreateAsync(adminName, Password, Roles.Admin, Ct);
            using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = adminName, password = Password }, ip: NewIp(), http: http);

            using var deleted = await SendAsync(
                HttpMethod.Post, $"/api/admin/users/{target.User.Id}/delete", new { password = Password, confirm = target.Username }, session: SessionOf(signIn), http: http);

            Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
            Assert.True((await JsonAsync(deleted))["listed"]!.GetValue<bool>());
            Assert.Contains(target.User.Id, await File.ReadAllTextAsync(Path.Combine(dir, "deleted-users"), Ct), StringComparison.Ordinal);
        }
        finally
        {
            if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        }
    }

    /// <summary>A server with a deletion list in a temporary directory, and a signed-in admin of it.</summary>
    private async Task<(WebApplicationFactory<Program> Api, HttpClient Http, string AdminSession, string Dir)> WithDeletionListAsync()
    {
        var dir = Path.Combine(Path.GetTempPath(), "kumbu-deletions-" + Guid.NewGuid().ToString("N"));
        var api = Api.WithWebHostBuilder(b => b.UseSetting("Kumbu:Deletions:Path", dir));
        var http = Client(api);
        var adminName = NewUsername();
        await api.Services.GetRequiredService<UserCatalog>().CreateAsync(adminName, Password, Roles.Admin, Ct);
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = adminName, password = Password }, ip: NewIp(), http: http);
        return (api, http, SessionOf(signIn), dir);
    }

    [Fact]
    public async Task A_restored_user_is_reported_and_deleted_again()
    {
        var (api, http, admin, dir) = await WithDeletionListAsync();
        try
        {
            var target = await RestClient.NewAsync(api);
            var users = api.Services.GetRequiredService<IMongoDatabase>().GetCollection<MongoDB.Bson.BsonDocument>("users");
            var saved = await users.Find(MongoDB.Bson.BsonDocument.Parse($"{{ _id: '{target.User.Id}' }}")).FirstAsync(Ct);
            using var deleted = await SendAsync(
                HttpMethod.Post, $"/api/admin/users/{target.User.Id}/delete", new { password = Password, confirm = target.Username }, session: admin, http: http);
            Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
            using var none = await SendAsync(HttpMethod.Get, "/api/admin/deletions", session: admin, http: http);
            Assert.Equal(HttpStatusCode.OK, none.StatusCode);
            var noneJson = await JsonAsync(none);
            Assert.True(noneJson["configured"]!.GetValue<bool>());
            Assert.DoesNotContain(noneJson["restored"]!.AsArray(), u => u!["id"]!.GetValue<string>() == target.User.Id);

            // As a restore would: the user's document is back.
            await users.InsertOneAsync(saved, cancellationToken: Ct);
            using var listed = await SendAsync(HttpMethod.Get, "/api/admin/deletions", session: admin, http: http);
            var restored = (await JsonAsync(listed))["restored"]!.AsArray().Single(u => u!["id"]!.GetValue<string>() == target.User.Id)!;
            Assert.Equal(target.Username, restored["username"]!.GetValue<string>());
            Assert.Equal(["display", "id", "username"], restored.AsObject().Select(p => p.Key).Order());

            using var again = await SendAsync(HttpMethod.Post, "/api/admin/deletions/repeat", new { password = Password }, session: admin, http: http);

            Assert.Equal(HttpStatusCode.OK, again.StatusCode);
            var receipt = Assert.Single((await JsonAsync(again)).AsArray(), r => r!["userId"]!.GetValue<string>() == target.User.Id)!;
            Assert.Equal(target.Username, receipt["username"]!.GetValue<string>());
            Assert.True(receipt["listed"]!.GetValue<bool>());
            using var after = await SendAsync(HttpMethod.Get, "/api/admin/deletions", session: admin, http: http);
            Assert.DoesNotContain((await JsonAsync(after))["restored"]!.AsArray(), u => u!["id"]!.GetValue<string>() == target.User.Id);
        }
        finally
        {
            http.Dispose();
            await api.DisposeAsync();
            if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public async Task Repeat_needs_the_admins_password()
    {
        var (api, http, admin, dir) = await WithDeletionListAsync();
        try
        {
            using var wrong = await SendAsync(HttpMethod.Post, "/api/admin/deletions/repeat", new { password = NewPassword }, session: admin, http: http);

            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
            Assert.Equal("Your password is wrong.", (await JsonAsync(wrong))["error"]!.GetValue<string>());
        }
        finally
        {
            http.Dispose();
            await api.DisposeAsync();
            if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public async Task Only_an_admin_sees_the_restored_deletions()
    {
        var user = await SignInAsync(await NewUserAsync());

        using var list = await SendAsync(HttpMethod.Get, "/api/admin/deletions", session: user);

        Assert.Equal(HttpStatusCode.Forbidden, list.StatusCode);
    }

    [Fact]
    public async Task The_server_tab_shows_its_health_and_configuration()
    {
        var dir = Path.Combine(Path.GetTempPath(), "kumbu-deletions-" + Guid.NewGuid().ToString("N"));
        await using var configured = Api.WithWebHostBuilder(b => b
            .UseSetting("Kumbu:Deletions:Path", dir).UseSetting("Kumbu:Quota:Default", "2GB").UseSetting("Kumbu:Privacy:Contact", " privacy@example.org "));
        using var http = Client(configured);
        var adminName = NewUsername();
        await configured.Services.GetRequiredService<UserCatalog>().CreateAsync(adminName, Password, Roles.Admin, Ct);
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = adminName, password = Password }, ip: NewIp(), http: http);

        using var server = await SendAsync(HttpMethod.Get, "/api/admin/server", session: SessionOf(signIn), http: http);

        Assert.Equal(HttpStatusCode.OK, server.StatusCode);
        var json = await JsonAsync(server);
        Assert.Equal(["defaultQuota", "deletionsListed", "embeddingsPaused", "embeddingsWarnings", "keySlotsHybrid", "keySlotsP256", "privacyContact"], json.AsObject().Select(p => p.Key).Order());
        // Counted over the whole instance, which other tests share: only that they are numbers (ADR 0149).
        Assert.True(json["keySlotsP256"]!.GetValue<long>() >= 0 && json["keySlotsHybrid"]!.GetValue<long>() >= 0);
        Assert.True(json["deletionsListed"]!.GetValue<bool>());
        Assert.Equal(2L * 1024 * 1024 * 1024, json["defaultQuota"]!.GetValue<long>());
        Assert.Equal("privacy@example.org", json["privacyContact"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_server_tab_says_what_is_not_set()
    {
        var adminName = NewUsername();
        await Api.Services.GetRequiredService<UserCatalog>().CreateAsync(adminName, Password, Roles.Admin, Ct);
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = adminName, password = Password }, ip: NewIp());

        using var server = await SendAsync(HttpMethod.Get, "/api/admin/server", session: SessionOf(signIn));

        var json = await JsonAsync(server);
        Assert.False(json["deletionsListed"]!.GetValue<bool>());
        Assert.Null(json["defaultQuota"]);
        Assert.Null(json["privacyContact"]);
    }

    [Fact]
    public async Task Only_an_admin_sees_the_server_tab()
    {
        var user = await SignInAsync(await NewUserAsync());

        using var server = await SendAsync(HttpMethod.Get, "/api/admin/server", session: user);

        Assert.Equal(HttpStatusCode.Forbidden, server.StatusCode);
    }

    [Fact]
    public async Task The_receipt_carries_the_privacy_contact_when_configured()
    {
        await using var configured = Api.WithWebHostBuilder(b => b.UseSetting("Kumbu:Privacy:Contact", "privacy@example.org"));
        using var http = Client(configured);
        var target = await RestClient.NewAsync(configured);
        var adminName = NewUsername();
        await configured.Services.GetRequiredService<UserCatalog>().CreateAsync(adminName, Password, Roles.Admin, Ct);
        using var signIn = await SendAsync(HttpMethod.Post, "/api/session", new { username = adminName, password = Password }, ip: NewIp(), http: http);

        using var deleted = await SendAsync(
            HttpMethod.Post, $"/api/admin/users/{target.User.Id}/delete", new { password = Password, confirm = target.Username }, session: SessionOf(signIn), http: http);

        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
        Assert.Equal("privacy@example.org", (await JsonAsync(deleted))["privacyContact"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_admin_lists_users_with_their_last_sign_in_and_can_deactivate_and_change_roles()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        var username = await NewUserAsync();
        var userSession = await SignInAsync(username);

        using var list = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);

        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        var row = (await JsonAsync(list)).AsArray().Single(u => u!["username"]!.GetValue<string>() == username)!.AsObject();
        Assert.Equal(
            ["active", "bytesStored", "createdAt", "display", "id", "lastActiveAt", "limitBytes", "quota", "role", "sharedVaults", "twoFactor", "username", "vaults", "webdav", "webdavOverride"],
            row.Select(p => p.Key).Order());
        Assert.NotNull(row["lastActiveAt"]?.GetValue<DateTime>());
        var id = row["id"]!.GetValue<string>();

        using var role = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{id}", new { role = "admin", password = Password }, session: admin);
        Assert.Equal(HttpStatusCode.NoContent, role.StatusCode);
        using var deactivate = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{id}", new { active = false }, session: admin);
        Assert.Equal(HttpStatusCode.NoContent, deactivate.StatusCode);

        using var gone = await SendAsync(HttpMethod.Get, "/api/session", session: userSession);
        Assert.Equal(HttpStatusCode.Unauthorized, gone.StatusCode);
        using var after = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);
        var changed = (await JsonAsync(after)).AsArray().Single(u => u!["id"]!.GetValue<string>() == id)!;
        Assert.False(changed["active"]!.GetValue<bool>());
        Assert.Equal("admin", changed["role"]!.GetValue<string>());

        using var missing = await SendAsync(HttpMethod.Patch, "/api/admin/users/nobody", new { active = true }, session: admin);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        using var primary = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{id}", new { role = "primary_admin" }, session: admin);
        Assert.Equal(HttpStatusCode.Forbidden, primary.StatusCode);
    }

    [Fact]
    public async Task A_refused_admin_change_changes_nothing()
    {
        var adminName = await NewUserAsync(Roles.Admin);
        var admin = await SignInAsync(adminName);
        using var list = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);
        var self = (await JsonAsync(list)).AsArray().Single(u => u!["username"]!.GetValue<string>() == adminName)!["id"]!.GetValue<string>();

        using var refused = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{self}", new { role = "user", active = false }, session: admin);

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        using var after = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);
        var row = (await JsonAsync(after)).AsArray().Single(u => u!["id"]!.GetValue<string>() == self)!;
        Assert.Equal("admin", row["role"]!.GetValue<string>());
        Assert.True(row["active"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Inviting_an_admin_needs_the_password_and_inviting_a_user_doesnt()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));

        using var without = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "admin" }, session: admin);
        using var wrong = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "admin", password = NewPassword }, session: admin);
        using var user = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "user" }, session: admin);
        using var right = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "admin", password = Password }, session: admin);

        Assert.Equal(HttpStatusCode.BadRequest, without.StatusCode);
        Assert.Equal("Inviting an admin needs your password.", (await JsonAsync(without))["error"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal("Your password is wrong.", (await JsonAsync(wrong))["error"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Created, user.StatusCode);
        Assert.Equal("user", (await JsonAsync(user))["invitation"]!["role"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Created, right.StatusCode);
        Assert.Equal("admin", (await JsonAsync(right))["invitation"]!["role"]!.GetValue<string>());
    }

    [Fact]
    public async Task Password_checks_for_making_an_admin_are_limited_like_a_password_change()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        for (var i = 0; i < Kumbu.Server.Api.AccountLimits.SignInsPerUsername; i++)
        {
            using var wrong = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "admin", password = NewPassword }, session: admin);
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        }

        using var limited = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "admin", password = Password }, session: admin);
        using var promotion = await SendAsync(HttpMethod.Patch, "/api/admin/users/someone", new { role = "admin", password = Password }, session: admin);

        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.NotNull(limited.Headers.RetryAfter);
        Assert.Equal(HttpStatusCode.TooManyRequests, promotion.StatusCode);
    }

    [Fact]
    public async Task Making_someone_an_admin_needs_the_password_and_without_it_changes_nothing()
    {
        // Else an invitation for a user and a promotion would make the admin that a stolen session can't invite.
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        var username = await NewUserAsync();
        using var list = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);
        var id = (await JsonAsync(list)).AsArray().Single(u => u!["username"]!.GetValue<string>() == username)!["id"]!.GetValue<string>();

        using var without = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{id}", new { role = "admin", active = false }, session: admin);
        using var wrong = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{id}", new { role = "admin", password = NewPassword }, session: admin);

        Assert.Equal(HttpStatusCode.BadRequest, without.StatusCode);
        Assert.Equal("Making someone an admin needs your password.", (await JsonAsync(without))["error"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        using var after = await SendAsync(HttpMethod.Get, "/api/admin/users", session: admin);
        var row = (await JsonAsync(after)).AsArray().Single(u => u!["id"]!.GetValue<string>() == id)!;
        Assert.Equal("user", row["role"]!.GetValue<string>());
        Assert.True(row["active"]!.GetValue<bool>());
        // Making someone a user, or deactivating them, needs none.
        using var deactivate = await SendAsync(HttpMethod.Patch, $"/api/admin/users/{id}", new { role = "user", active = false }, session: admin);
        Assert.Equal(HttpStatusCode.NoContent, deactivate.StatusCode);
    }

    [Fact]
    public async Task The_admin_lists_and_revokes_invitations()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var created = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "admin", note = "for Lea", expiresInDays = 2, password = Password }, session: admin);
        var json = await JsonAsync(created);
        var code = json["code"]!.GetValue<string>();
        var id = json["invitation"]!["id"]!.GetValue<string>();

        using var list = await SendAsync(HttpMethod.Get, "/api/admin/invitations", session: admin);
        var listed = (await JsonAsync(list)).AsArray().Single(i => i!["id"]!.GetValue<string>() == id)!;
        Assert.Equal("for Lea", listed["note"]!.GetValue<string>());
        Assert.Equal("open", listed["state"]!.GetValue<string>());
        Assert.DoesNotContain(code, (await list.Content.ReadAsStringAsync(Ct)), StringComparison.Ordinal);

        using var revoke = await SendAsync(HttpMethod.Delete, $"/api/admin/invitations/{id}", session: admin);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        using var again = await SendAsync(HttpMethod.Delete, $"/api/admin/invitations/{id}", session: admin);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        using var peek = await PeekAsync(code);
        Assert.Equal("revoked", (await JsonAsync(peek))["reason"]!.GetValue<string>());

        using var tooLong = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "user", expiresInDays = 31 }, session: admin);
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
    }

    [Fact]
    public async Task Changing_the_password_signs_out_everywhere_and_the_new_password_signs_in()
    {
        var username = await NewUserAsync();
        var session = await SignInAsync(username);
        var other = await SignInAsync(username);

        using var wrongOld = await SendAsync(HttpMethod.Post, "/api/password", new { oldPassword = "not the password at all", newPassword = NewPassword }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, wrongOld.StatusCode);
        using var weak = await SendAsync(HttpMethod.Post, "/api/password", new { oldPassword = Password, newPassword = "short" }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, weak.StatusCode);
        Assert.DoesNotContain("Parameter", (await JsonAsync(weak))["error"]!.GetValue<string>(), StringComparison.Ordinal);

        using var changed = await SendAsync(HttpMethod.Post, "/api/password", new { oldPassword = Password, newPassword = NewPassword }, session: session);

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.True((await JsonAsync(changed))["signedOut"]!.GetValue<bool>());
        Assert.Contains("expires=", SetCookie(changed)!, StringComparison.OrdinalIgnoreCase);
        foreach (var old in new[] { session, other })
        {
            using var me = await SendAsync(HttpMethod.Get, "/api/session", session: old);
            Assert.Equal(HttpStatusCode.Unauthorized, me.StatusCode);
        }

        await SignInAsync(username, NewPassword);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [InlineData(null)]
    public async Task Changing_the_password_revokes_every_api_key_unless_asked_to_keep_them(bool? revokeApiKeys)
    {
        var (username, _, session, keys) = await JoinedWithKeysAsync();
        object body = revokeApiKeys is { } revoke
            ? new { oldPassword = Password, newPassword = NewPassword, revokeApiKeys = revoke }
            : new { oldPassword = Password, newPassword = NewPassword };

        using var changed = await SendAsync(HttpMethod.Post, "/api/password", body, session: session);

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        // Left out, the flag is true: an older client gets the safe behaviour.
        var revoked = revokeApiKeys ?? true;
        var expected = revoked ? HttpStatusCode.Unauthorized : HttpStatusCode.OK;
        foreach (var key in keys) Assert.Equal((expected, expected), await KeyStatusAsync(key));
        using var list = await SendAsync(HttpMethod.Get, "/api/keys", session: await SignInAsync(username, NewPassword));
        Assert.All((await JsonAsync(list)).AsArray(), k => Assert.Equal(revoked, k!["revokedAt"] is not null));
    }

    [Fact]
    public async Task Recovery_revokes_every_api_key_and_replaces_the_used_recovery_key()
    {
        var (username, firstKey, session, keys) = await JoinedWithKeysAsync();
        var other = await SignInAsync(username);

        using var recovered = await SendAsync(HttpMethod.Post, "/api/recover", new { username, recoveryKey = firstKey, newPassword = NewPassword }, ip: NewIp());

        Assert.Equal(HttpStatusCode.OK, recovered.StatusCode);
        var json = (await JsonAsync(recovered)).AsObject();
        Assert.Equal(["recoveryKey"], json.Select(p => p.Key));
        var secondKey = json["recoveryKey"]!.GetValue<string>();
        Assert.True(RecoveryKey.TryParse(secondKey, out _));
        Assert.NotEqual(firstKey, secondKey);
        var rotated = (await app.Database.GetCollection<UserDocument>("users").Find(u => u.Username == username).SingleAsync(Ct)).RekeyPending ?? [];
        Assert.NotEmpty(rotated);
        foreach (var key in keys) Assert.Equal((HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized), await KeyStatusAsync(key));
        foreach (var old in new[] { session, other })
        {
            using var me = await SendAsync(HttpMethod.Get, "/api/session", session: old);
            Assert.Equal(HttpStatusCode.Unauthorized, me.StatusCode);
        }

        // The used key can't take the account back; the new one can.
        using var again = await SendAsync(HttpMethod.Post, "/api/recover", new { username, recoveryKey = firstKey, newPassword = Password }, ip: NewIp());
        Assert.Equal(HttpStatusCode.Unauthorized, again.StatusCode);
        Assert.DoesNotContain("recoveryKey", await again.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        using var list = await SendAsync(HttpMethod.Get, "/api/keys", session: await SignInAsync(username, NewPassword));
        Assert.All((await JsonAsync(list)).AsArray(), k => Assert.NotNull(k!["revokedAt"]));
        // The first recovery's vaults are re-keyed in the background; a rotation meanwhile would conflict with it (409).
        await RekeyedAsync(username, rotated);
        using var withNew = await SendAsync(HttpMethod.Post, "/api/recover", new { username, recoveryKey = secondKey, newPassword = Password }, ip: NewIp());
        Assert.Equal(HttpStatusCode.OK, withNew.StatusCode);
        await SignInAsync(username, Password);
    }

    [Fact]
    public async Task The_recovery_key_sets_a_new_password_and_a_regenerated_one_replaces_it()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var created = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "user" }, session: admin);
        var code = (await JsonAsync(created))["code"]!.GetValue<string>();
        var username = NewUsername();
        using var join = await SendAsync(HttpMethod.Post, "/api/join", new { code, username, password = Password });
        var firstKey = (await JsonAsync(join))["recoveryKey"]!.GetValue<string>();

        using var regenerated = await SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = Password }, session: SessionOf(join));
        Assert.Equal(HttpStatusCode.OK, regenerated.StatusCode);
        var secondKey = (await JsonAsync(regenerated))["recoveryKey"]!.GetValue<string>();
        Assert.NotEqual(firstKey, secondKey);

        using var old = await SendAsync(HttpMethod.Post, "/api/recover", new { username, recoveryKey = firstKey, newPassword = NewPassword }, ip: NewIp());
        Assert.Equal(HttpStatusCode.Unauthorized, old.StatusCode);
        using var recovered = await SendAsync(HttpMethod.Post, "/api/recover", new { username, recoveryKey = secondKey, newPassword = NewPassword }, ip: NewIp());
        Assert.Equal(HttpStatusCode.OK, recovered.StatusCode);

        using var oldSession = await SendAsync(HttpMethod.Get, "/api/session", session: SessionOf(join));
        Assert.Equal(HttpStatusCode.Unauthorized, oldSession.StatusCode);
        await SignInAsync(username, NewPassword);
    }

    [Fact]
    public async Task A_new_recovery_key_needs_the_current_password_so_a_stolen_session_cannot_take_the_account()
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var created = await SendAsync(HttpMethod.Post, "/api/admin/invitations", new { role = "user" }, session: admin);
        var code = (await JsonAsync(created))["code"]!.GetValue<string>();
        var username = NewUsername();
        using var join = await SendAsync(HttpMethod.Post, "/api/join", new { code, username, password = Password });
        var firstKey = (await JsonAsync(join))["recoveryKey"]!.GetValue<string>();
        var session = SessionOf(join);

        using var without = await SendAsync(HttpMethod.Post, "/api/recovery-key", new { }, session: session);
        using var wrong = await SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = "not the password at all" }, session: session);

        Assert.Equal(HttpStatusCode.BadRequest, without.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.DoesNotContain("recoveryKey", await wrong.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        // Nothing changed: the first key still works, and the session too.
        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: session);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        using var recovered = await SendAsync(HttpMethod.Post, "/api/recover", new { username, recoveryKey = firstKey, newPassword = NewPassword }, ip: NewIp());
        Assert.Equal(HttpStatusCode.OK, recovered.StatusCode);
    }

    [Fact]
    public async Task Checking_the_current_password_for_a_new_recovery_key_is_rate_limited_with_the_password_change()
    {
        var username = await NewUserAsync();
        var session = await SignInAsync(username);

        for (var i = 0; i < Kumbu.Server.Api.AccountLimits.SignInsPerUsername - 1; i++)
        {
            using var wrong = await SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = "not the password at all" }, session: session);
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        }

        using var wrongOld = await SendAsync(HttpMethod.Post, "/api/password", new { oldPassword = "not the password at all", newPassword = NewPassword }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, wrongOld.StatusCode);
        using var limited = await SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = Password }, session: session);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
    }

    [Fact]
    public async Task Ending_the_other_sessions_keeps_this_one()
    {
        var username = await NewUserAsync();
        var mine = await SignInAsync(username);
        var other = await SignInAsync(username);

        using var end = await SendAsync(HttpMethod.Post, "/api/sessions/end-others", session: mine);

        Assert.Equal(HttpStatusCode.NoContent, end.StatusCode);
        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: mine);
        using var them = await SendAsync(HttpMethod.Get, "/api/session", session: other);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, them.StatusCode);
    }

    private async Task<string> SignInFromAsync(string username, string userAgent)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/session")
        {
            Content = new StringContent(JsonSerializer.Serialize(new { username, password = Password }), Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("Origin", Origin);
        request.Headers.Add("X-Forwarded-For", NewIp());
        request.Headers.TryAddWithoutValidation("User-Agent", userAgent);
        using var client = Client();
        using var response = await client.SendAsync(request, Ct);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return SessionOf(response);
    }

    private const string FirefoxOnLinux = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
    private const string SafariOnIos = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

    [Fact]
    public async Task The_sessions_are_listed_by_device_with_this_one_marked()
    {
        var username = await NewUserAsync();
        var mine = await SignInFromAsync(username, FirefoxOnLinux);
        var phone = await SignInFromAsync(username, SafariOnIos);
        var someoneElse = await SignInAsync(await NewUserAsync());

        using var list = await SendAsync(HttpMethod.Get, "/api/sessions", session: mine);

        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        var body = await list.Content.ReadAsStringAsync(Ct);
        var sessions = JsonNode.Parse(body)!.AsArray();
        Assert.Equal(2, sessions.Count);
        var current = Assert.Single(sessions, s => s!["current"]!.GetValue<bool>())!;
        Assert.Equal("Firefox on Linux", current["device"]!.GetValue<string>());
        var other = Assert.Single(sessions, s => !s!["current"]!.GetValue<bool>())!;
        Assert.Equal("Safari on iOS", other["device"]!.GetValue<string>());
        Assert.NotNull(other["lastActiveAt"]);
        // Only labels and times: never a secret, a lookup or the browser's whole User-Agent.
        foreach (var secret in new[] { mine, phone, someoneElse, "Gecko/20100101" }) Assert.DoesNotContain(secret, body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task One_other_session_can_be_signed_out_and_no_one_elses()
    {
        var username = await NewUserAsync();
        var mine = await SignInFromAsync(username, FirefoxOnLinux);
        var phone = await SignInFromAsync(username, SafariOnIos);
        var stranger = await SignInAsync(await NewUserAsync());
        using var listed = await SendAsync(HttpMethod.Get, "/api/sessions", session: mine);
        var sessions = (await JsonAsync(listed)).AsArray();
        var phoneId = sessions.Single(s => !s!["current"]!.GetValue<bool>())!["id"]!.GetValue<string>();
        var mineId = sessions.Single(s => s!["current"]!.GetValue<bool>())!["id"]!.GetValue<string>();

        using var byStranger = await SendAsync(HttpMethod.Post, $"/api/sessions/{phoneId}/end", session: stranger);
        using var self = await SendAsync(HttpMethod.Post, $"/api/sessions/{mineId}/end", session: mine);
        using var malformed = await SendAsync(HttpMethod.Post, "/api/sessions/not-an-id/end", session: mine);
        Assert.Equal(HttpStatusCode.NotFound, byStranger.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, self.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, malformed.StatusCode);
        using (var stillThere = await SendAsync(HttpMethod.Get, "/api/session", session: phone)) Assert.Equal(HttpStatusCode.OK, stillThere.StatusCode);

        using var ended = await SendAsync(HttpMethod.Post, $"/api/sessions/{phoneId}/end", session: mine);

        Assert.Equal(HttpStatusCode.NoContent, ended.StatusCode);
        using var me = await SendAsync(HttpMethod.Get, "/api/session", session: mine);
        using var gone = await SendAsync(HttpMethod.Get, "/api/session", session: phone);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, gone.StatusCode);
        using var again = await SendAsync(HttpMethod.Post, $"/api/sessions/{phoneId}/end", session: mine);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
    }

    [Fact]
    public async Task The_credentials_say_when_the_password_was_set_and_the_recovery_key_made()
    {
        var username = await NewUserAsync();
        var session = await SignInAsync(username);
        using var before = await SendAsync(HttpMethod.Get, "/api/account/credentials", session: session);
        Assert.Equal(HttpStatusCode.OK, before.StatusCode);
        var first = await JsonAsync(before);
        var passwordSet = first["passwordChangedAt"]!.GetValue<DateTime>();
        var recoveryMade = first["recoveryKeyMadeAt"]!.GetValue<DateTime>();

        using (var regenerated = await SendAsync(HttpMethod.Post, "/api/recovery-key", new { currentPassword = Password }, session: session))
        {
            Assert.Equal(HttpStatusCode.OK, regenerated.StatusCode);
        }

        using var afterRecovery = await SendAsync(HttpMethod.Get, "/api/account/credentials", session: session);
        var second = await JsonAsync(afterRecovery);
        Assert.Equal(passwordSet, second["passwordChangedAt"]!.GetValue<DateTime>());
        Assert.True(second["recoveryKeyMadeAt"]!.GetValue<DateTime>() > recoveryMade);

        // A re-encryption makes a new recovery key, but the password stays the one set before.
        using (var reencrypted = await SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = Password }, session: session))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        using var afterReencrypt = await SendAsync(HttpMethod.Get, "/api/account/credentials", session: session);
        var third = await JsonAsync(afterReencrypt);
        Assert.Equal(passwordSet, third["passwordChangedAt"]!.GetValue<DateTime>());
        Assert.True(third["recoveryKeyMadeAt"]!.GetValue<DateTime>() > second["recoveryKeyMadeAt"]!.GetValue<DateTime>());
    }

    [Fact]
    public async Task Api_keys_are_created_for_vaults_by_name_shown_once_listed_and_revoked()
    {
        var username = await NewUserAsync();
        var (user, userKey, _) = (await Api.Services.GetRequiredService<UserCatalog>().TrySignInAsync(username, Password, Ct))!.Value;
        await Api.Services.GetRequiredService<VaultCatalog>().CreateForUserAsync("Arbeit", user.Id, userKey, Ct);
        var session = await SignInAsync(username);

        using var created = await SendAsync(HttpMethod.Post, "/api/keys", new { name = "laptop", vaults = new Dictionary<string, string> { ["Arbeit"] = "read" } }, session: session);

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await JsonAsync(created);
        var key = json["key"]!.GetValue<string>();
        Assert.StartsWith(ApiKeys.KeyPrefix, key, StringComparison.Ordinal);
        Assert.Equal("read", json["apiKey"]!["vaults"]!["Arbeit"]!.GetValue<string>());
        var id = json["apiKey"]!["id"]!.GetValue<string>();

        using var list = await SendAsync(HttpMethod.Get, "/api/keys", session: session);
        var listed = Assert.Single((await JsonAsync(list)).AsArray())!;
        Assert.Equal("laptop", listed["name"]!.GetValue<string>());
        Assert.Equal(key.Substring(ApiKeys.KeyPrefix.Length, listed["prefix"]!.GetValue<string>().Length), listed["prefix"]!.GetValue<string>());
        Assert.DoesNotContain(key, await list.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        using var taken = await SendAsync(HttpMethod.Post, "/api/keys", new { name = "laptop", vaults = new Dictionary<string, string> { ["Arbeit"] = "write" } }, session: session);
        Assert.Equal(HttpStatusCode.Conflict, taken.StatusCode);
        using var notMine = await SendAsync(HttpMethod.Post, "/api/keys", new { name = "phone", vaults = new Dictionary<string, string> { ["Fremd"] = "read" } }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, notMine.StatusCode);
        using var badRight = await SendAsync(HttpMethod.Post, "/api/keys", new { name = "phone", vaults = new Dictionary<string, string> { ["Arbeit"] = "admin" } }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, badRight.StatusCode);
        Assert.Null(listed["expiresAt"]?.GetValue<DateTime?>());

        using var revoke = await SendAsync(HttpMethod.Delete, $"/api/keys/{id}", session: session);
        Assert.Equal(HttpStatusCode.NoContent, revoke.StatusCode);
        using var again = await SendAsync(HttpMethod.Delete, $"/api/keys/{id}", session: session);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        using var after = await SendAsync(HttpMethod.Get, "/api/keys", session: session);
        Assert.NotNull(Assert.Single((await JsonAsync(after)).AsArray())!["revokedAt"]?.GetValue<DateTime>());
        using var refused = await SendAsync(HttpMethod.Get, "/api/keys", origin: null, bearer: key);
        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);

        using var badExpiry = await SendAsync(
            HttpMethod.Post, "/api/keys", new { name = "phone", vaults = new Dictionary<string, string> { ["Arbeit"] = "read" }, expiresInDays = 45 }, session: session);
        Assert.Equal(HttpStatusCode.BadRequest, badExpiry.StatusCode);
        using var expiring = await SendAsync(
            HttpMethod.Post, "/api/keys", new { name = "phone", vaults = new Dictionary<string, string> { ["Arbeit"] = "read" }, expiresInDays = 90 }, session: session);
        Assert.Equal(HttpStatusCode.Created, expiring.StatusCode);
        var expiresAt = (await JsonAsync(expiring))["apiKey"]!["expiresAt"]!.GetValue<DateTime>().ToUniversalTime();
        Assert.InRange(expiresAt, DateTime.UtcNow.AddDays(90).AddMinutes(-1), DateTime.UtcNow.AddDays(90));
    }

    [Fact]
    public async Task Creating_a_key_with_may_publish_on_a_shared_vault_is_400()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Gartenarbeit");
        var bob = await RestClient.NewAsync(Api, vault: "Work");
        await alice.ShareWithAsync(bob, "Garten", MemberRole.Write);

        using var shared = await bob.SendAsync(
            HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { ["Garten"] = "write" }, publish = new[] { "Garten" } });

        Assert.Equal(HttpStatusCode.BadRequest, shared.StatusCode);
        Assert.Equal(VaultCatalog.MayPublishOnlyOwned, await RestClient.ErrorAsync(shared));
        using var list = await bob.GetAsync("/api/keys");
        Assert.Empty((await JsonAsync(list)).AsArray());
    }

    [Fact]
    public async Task Creating_a_key_with_may_publish_on_a_vault_without_a_right_is_400()
    {
        var user = await RestClient.NewAsync(Api, vault: "Work");
        using var second = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Gartenarbeit" });
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);

        using var withoutRight = await user.SendAsync(
            HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { ["Work"] = "write" }, publish = new[] { "Gartenarbeit" } });
        using var notHers = await user.SendAsync(
            HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { ["Work"] = "write" }, publish = new[] { "Fremd" } });

        Assert.Equal(HttpStatusCode.BadRequest, withoutRight.StatusCode);
        Assert.Equal(VaultCatalog.MayPublishOnlyOwned, await RestClient.ErrorAsync(withoutRight));
        Assert.Equal(HttpStatusCode.BadRequest, notHers.StatusCode);
        Assert.Equal("You have no vault named 'Fremd'.", await RestClient.ErrorAsync(notHers));
        using var nullName = await user.SendAsync(
            HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { ["Work"] = "write" }, publish = new string?[] { null } });
        Assert.Equal(HttpStatusCode.BadRequest, nullName.StatusCode);
        using var list = await user.GetAsync("/api/keys");
        Assert.Empty((await JsonAsync(list)).AsArray());
    }

    [Fact]
    public async Task The_key_view_lists_may_publish()
    {
        var user = await RestClient.NewAsync(Api, vault: "Work");
        using var second = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Gartenarbeit" });
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);

        using var created = await user.SendAsync(
            HttpMethod.Post, "/api/keys",
            new { name = "publisher", vaults = new Dictionary<string, string> { ["Work"] = "read", ["Gartenarbeit"] = "write" }, publish = new[] { "Work" } });
        using var plain = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "plain", vaults = new Dictionary<string, string> { ["Work"] = "write" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.Equal(["Work"], Names((await JsonAsync(created))["apiKey"]!["publish"]!));
        Assert.Equal(HttpStatusCode.Created, plain.StatusCode);
        Assert.Empty(Names((await JsonAsync(plain))["apiKey"]!["publish"]!));
        using var list = await user.GetAsync("/api/keys");
        var listed = (await JsonAsync(list)).AsArray();
        Assert.Equal(["Work"], Names(listed.Single(k => k!["name"]!.GetValue<string>() == "publisher")!["publish"]!));
        Assert.Empty(Names(listed.Single(k => k!["name"]!.GetValue<string>() == "plain")!["publish"]!));

        static string[] Names(JsonNode publish) => [.. publish.AsArray().Select(n => n!.GetValue<string>())];
    }

    [Fact]
    public async Task A_body_that_is_not_the_expected_json_is_a_400_with_an_error()
    {
        using var http = Client();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/session") { Content = new StringContent("{not json", Encoding.UTF8, "application/json") };
        request.Headers.Add("Origin", Origin);
        request.Headers.Add("X-Forwarded-For", _ip);
        using var malformed = await http.SendAsync(request, Ct);
        using var incomplete = await SendAsync(HttpMethod.Post, "/api/session", new { username = "someone" });

        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.NotNull((await JsonAsync(malformed))["error"]);
        Assert.Equal(HttpStatusCode.BadRequest, incomplete.StatusCode);
        Assert.NotNull((await JsonAsync(incomplete))["error"]);
    }

    [Theory]
    [InlineData("/api/session")]
    [InlineData("/mcp")]
    [InlineData("/healthz")]
    [InlineData("/somewhere-static")]
    public async Task Every_response_carries_the_security_headers(string path)
    {
        using var response = await SendAsync(HttpMethod.Get, path, origin: null);

        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("same-origin", response.Headers.GetValues("Referrer-Policy").Single());
        Assert.Equal(
            "default-src 'self'; img-src 'self' data: blob:; worker-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
            response.Headers.GetValues("Content-Security-Policy").Single());
        Assert.Equal(Hsts, response.Headers.GetValues("Strict-Transport-Security").Single());
    }

    [Fact]
    public async Task Api_responses_are_never_cached_and_others_are_left_alone()
    {
        using var api = await SendAsync(HttpMethod.Get, "/api/session", origin: null);
        using var health = await SendAsync(HttpMethod.Get, "/healthz", origin: null);

        Assert.True(api.Headers.CacheControl?.NoStore);
        Assert.Null(health.Headers.CacheControl);
    }

    private const string Hsts = "max-age=31536000; includeSubDomains";

    /// <summary>A GET of <c>/healthz</c> over plain http, optionally claiming https in <c>X-Forwarded-Proto</c>. To a
    /// host that isn't loopback, as behind a proxy, since loopback never gets HSTS from the request alone.</summary>
    private static async Task<HttpResponseMessage> PlainHttpAsync(WebApplicationFactory<Program> factory, string? forwardedProto = null)
    {
        using var http = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri("http://kumbu.test") });
        using var request = new HttpRequestMessage(HttpMethod.Get, "/healthz");
        if (forwardedProto is not null) request.Headers.Add("X-Forwarded-Proto", forwardedProto);
        return await http.SendAsync(request, Ct);
    }

    /// <summary>Behind Traefik with a public URL that is (still) http: only the request tells whether it came over https.</summary>
    private WebApplicationFactory<Program> HttpPublicUrlBehindProxy() => app.WithWebHostBuilder(b =>
        b.UseSetting("Kumbu:Proxy:Trusted", "true").UseSetting("Kumbu:PublicUrl", "http://kumbu.test"));

    [Fact]
    public async Task An_https_public_url_sends_hsts_even_on_a_request_that_reached_the_app_over_http()
    {
        using var response = await PlainHttpAsync(Api);

        Assert.Equal(Hsts, response.Headers.GetValues("Strict-Transport-Security").Single());
    }

    [Fact]
    public async Task A_request_over_https_behind_a_trusted_proxy_gets_hsts()
    {
        await using var proxied = HttpPublicUrlBehindProxy();

        using var response = await PlainHttpAsync(proxied, forwardedProto: "https");

        Assert.Equal(Hsts, response.Headers.GetValues("Strict-Transport-Security").Single());
    }

    [Fact]
    public async Task A_request_over_plain_http_behind_a_trusted_proxy_gets_no_hsts()
    {
        await using var proxied = HttpPublicUrlBehindProxy();

        using var forwardedHttp = await PlainHttpAsync(proxied, forwardedProto: "http");
        using var unforwarded = await PlainHttpAsync(proxied);

        Assert.False(forwardedHttp.Headers.Contains("Strict-Transport-Security"));
        Assert.False(unforwarded.Headers.Contains("Strict-Transport-Security"));
    }

    [Fact]
    public async Task Over_plain_http_without_an_https_public_url_there_is_no_hsts()
    {
        using var response = await PlainHttpAsync(app);

        Assert.False(response.Headers.Contains("Strict-Transport-Security"));
        Assert.True(response.Headers.Contains("X-Content-Type-Options"));
    }

    [Fact]
    public async Task Without_a_trusted_proxy_x_forwarded_proto_is_ignored()
    {
        using var response = await PlainHttpAsync(app, forwardedProto: "https");

        Assert.False(response.Headers.Contains("Strict-Transport-Security"));
    }

    [Fact]
    public async Task A_request_that_reached_the_app_over_https_gets_hsts()
    {
        using var http = app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri("https://kumbu.test") });

        using var response = await http.GetAsync("/healthz", Ct);

        Assert.Equal(Hsts, response.Headers.GetValues("Strict-Transport-Security").Single());
    }

    [Theory]
    [InlineData("https://localhost")]
    [InlineData("https://LocalHost:8443")]
    [InlineData("https://127.0.0.1")]
    [InlineData("https://[::1]:8443")]
    public async Task Https_to_a_loopback_address_gets_no_hsts_unless_the_public_url_is_https(string address)
    {
        // As ASP.NET's own UseHsts: pinned, the browser would force https on every local port for a year.
        using var http = app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(address) });
        using var publicHttp = Api.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(address) });

        using var response = await http.GetAsync("/healthz", Ct);
        using var publicResponse = await publicHttp.GetAsync("/healthz", Ct);

        Assert.False(response.Headers.Contains("Strict-Transport-Security"));
        Assert.Equal(Hsts, publicResponse.Headers.GetValues("Strict-Transport-Security").Single());
    }

    [Fact]
    public async Task The_openapi_document_is_anonymous_and_lists_every_account_endpoint()
    {
        using var response = await SendAsync(HttpMethod.Get, "/api/openapi.json", origin: null);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var paths = (await JsonAsync(response))["paths"]!.AsObject();
        foreach (var (method, path) in new[]
                 {
                     ("post", "/api/session"), ("get", "/api/session"), ("delete", "/api/session"),
                     ("post", "/api/invitations/peek"), ("post", "/api/join"), ("post", "/api/recover"),
                     ("post", "/api/password"), ("post", "/api/recovery-key"), ("post", "/api/sessions/end-others"),
                     ("get", "/api/sessions"), ("post", "/api/sessions/{id}/end"), ("get", "/api/account/credentials"),
                     ("get", "/api/keys"), ("post", "/api/keys"), ("delete", "/api/keys/{id}"),
                     ("get", "/api/admin/users"), ("patch", "/api/admin/users/{id}"), ("get", "/api/admin/server"),
                     ("get", "/api/admin/invitations"), ("post", "/api/admin/invitations"), ("delete", "/api/admin/invitations/{id}"),
                 })
        {
            Assert.True(paths[path]?[method] is not null, $"{method} {path} is missing");
        }

        // Typed responses, so the web app can generate a client.
        Assert.NotNull(paths["/api/session"]!["post"]!["responses"]!["200"]!["content"]?["application/json"]?["schema"]);
        Assert.NotNull(paths["/api/session"]!["post"]!["responses"]!["401"]);
        Assert.NotNull(paths["/api/recovery-key"]!["post"]!["requestBody"]);
        Assert.NotNull(paths["/api/recovery-key"]!["post"]!["responses"]!["429"]);
        Assert.Contains("currentPassword", (await JsonAsync(response))["components"]!["schemas"]!["RegenerateRecoveryKeyRequest"]!["required"]!.AsArray().Select(r => r!.GetValue<string>()));
        Assert.DoesNotContain("reason", (await JsonAsync(response))["components"]!["schemas"]!["InvitationPeekView"]!["required"]!.AsArray().Select(r => r!.GetValue<string>()));
        // The vault invitations' records have names of their own: one name for two records gave the share page the
        // join page's shapes.
        Assert.Contains("ownerUsername", (await JsonAsync(response))["components"]!["schemas"]!["VaultInvitationPeekView"]!["required"]!.AsArray().Select(r => r!.GetValue<string>()));
        Assert.Contains("secret", (await JsonAsync(response))["components"]!["schemas"]!["VaultInvitationPeekRequest"]!["required"]!.AsArray().Select(r => r!.GetValue<string>()));
    }

    [Fact]
    public async Task Preferences_default_to_asking()
    {
        var user = await RestClient.NewAsync(Api);

        using var read = await user.GetAsync("/api/account/preferences");

        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        Assert.True((await JsonAsync(read))["askPasswordForDownloads"]!.GetValue<bool>());
        // Absent in the database, not stored as true: every user before the setting existed reads the same.
        var stored = await Api.Services.GetRequiredService<UserCatalog>().Users.Find(u => u.Id == user.User.Id).Project(Builders<UserDocument>.Projection.As<MongoDB.Bson.BsonDocument>()).SingleAsync(Ct);
        Assert.False(stored.Contains("askPasswordForDownloads"));
    }

    [Fact]
    public async Task Turning_the_password_for_downloads_off_needs_the_password_and_on_does_not()
    {
        var user = await RestClient.NewAsync(Api);

        using var without = await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = false });
        using var wrong = await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = false, password = "not the password at all" });
        using var stillOn = await user.GetAsync("/api/account/preferences");
        using var off = await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = false, password = RestClient.Password });
        using var readOff = await user.GetAsync("/api/account/preferences");
        using var on = await user.SendAsync(HttpMethod.Put, "/api/account/preferences", new { askPasswordForDownloads = true });
        using var readOn = await user.GetAsync("/api/account/preferences");

        Assert.Equal(HttpStatusCode.BadRequest, without.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal("Your password is wrong.", (await JsonAsync(wrong))["error"]!.GetValue<string>());
        Assert.True((await JsonAsync(stillOn))["askPasswordForDownloads"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        Assert.False((await JsonAsync(off))["askPasswordForDownloads"]!.GetValue<bool>());
        Assert.False((await JsonAsync(readOff))["askPasswordForDownloads"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        Assert.True((await JsonAsync(readOn))["askPasswordForDownloads"]!.GetValue<bool>());
    }

    /// <summary>An admin deletes <paramref name="target"/>; the receipt.</summary>
    /// <summary>The admin deletes <paramref name="target"/>, her shared vaults for everyone at once (no closing period).</summary>
    private async Task<JsonNode> AdminDeletesAsync(RestClient target)
    {
        var admin = await SignInAsync(await NewUserAsync(Roles.Admin));
        using var deleted = await SendAsync(HttpMethod.Post, $"/api/admin/users/{target.User.Id}/delete", new { password = Password, confirm = target.Username, sharedVaults = "delete-now" }, session: admin);
        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
        return JsonNode.Parse(await deleted.Content.ReadAsStringAsync(Ct))!;
    }

    [Fact]
    public async Task The_receipt_counts_ended_memberships_and_names_no_vault()
    {
        var alice = await RestClient.NewAsync(Api, "Geheimgarten");
        var carol = await RestClient.NewAsync(Api, "Kraeuterbeet");
        var bob = await RestClient.NewAsync(Api, "Werkstatt");
        await Sharing.Share.ShareWithAsync(alice, bob, "Rosenbeet");
        // A membership Bob left already ended: not counted again.
        var left = await Sharing.Share.ShareWithAsync(carol, bob, "Minze");
        using (var leaving = await bob.SendAsync(HttpMethod.Post, $"/api/memberships/{left}/leave")) Assert.Equal(HttpStatusCode.NoContent, leaving.StatusCode);
        // His own vault, shared with Carol, closes for her with him.
        await Sharing.Share.ShareWithAsync(bob, carol, "Schuppen");

        var receipt = await AdminDeletesAsync(bob);

        Assert.Equal((2, 1, 1), (receipt["vaults"]!.GetValue<int>(), receipt["memberships"]!.GetValue<int>(), receipt["sharedVaultsClosed"]!.GetValue<int>()));
        Assert.Equal("Notes you wrote in vaults shared with you stay in those vaults; your name was removed from their history.", receipt["sharedNotes"]!.GetValue<string>());
        var body = receipt.ToJsonString();
        foreach (var name in new[] { "Geheimgarten", "Kraeuterbeet", "Werkstatt", "Rosenbeet", "Minze", "Schuppen" }) Assert.DoesNotContain(name, body, StringComparison.Ordinal);
        // Someone with no membership gets no such sentence.
        Assert.Null((await AdminDeletesAsync(await RestClient.NewAsync(Api, "Allein")))["sharedNotes"]);
    }

    [Fact]
    public async Task After_deletion_nothing_in_the_vault_names_Bob()
    {
        var alice = await RestClient.NewAsync(Api, "Gartenarbeit");
        await alice.CreateAsync("plan.md", "Beete planen\n");
        var bob = await RestClient.NewAsync(Api, "Werkstatt");
        await Api.Services.GetRequiredService<MongoDB.Driver.IMongoDatabase>().GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == bob.User.Id, Builders<UserDocument>.Update.Set(u => u.Display, "Bobs-Anzeigename"), cancellationToken: Ct);
        var carol = await RestClient.NewAsync(Api, "Kraeuterbeet");
        await Sharing.Share.ShareWithAsync(alice, bob, "garten", label: "Bobs-Etikett");
        await Sharing.Share.ShareWithAsync(alice, carol, "beete", label: "Carol");
        var vaultId = await Sharing.Share.VaultIdAsync(alice);
        var (key, _) = await Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            bob.User, bob.UserKey, DateTime.UtcNow, "Bobs-Agent", new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Write }, Ct);
        // Trusted, so the agent writes into the shared vault as before (ADR 0171): this test is about something else.
        await Sharing.Share.TrustAgentsAsync(Api.Services, bob.User.Id, vaultId);
        // His writes: by his session and his agent, a note trashed and one moved.
        using (var r = await bob.SendAsync(HttpMethod.Put, "/api/notes/garten/kohl.md", new { content = "Kohl\n" })) Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        using (var r = await bob.SendAsync(HttpMethod.Put, "/api/notes/garten/klee.md", new { content = "Klee\n" }, bearer: key)) Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        Assert.False((await bob.ShAsync("mv /garten/klee.md /garten/klee-2.md", key)).IsError);
        using (var r = await bob.SendAsync(HttpMethod.Delete, "/api/notes/garten/kohl.md")) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var vaultKey = await Sharing.Share.VaultKeyAsync(alice);
        var keyId = (await Api.Services.GetRequiredService<MongoDB.Driver.IMongoDatabase>().GetCollection<ApiKeyDocument>("api_keys").Find(k => k.User == bob.User.Id).SingleAsync(Ct)).Id;

        await AdminDeletesAsync(bob);

        var db = Api.Services.GetRequiredService<MongoDB.Driver.IMongoDatabase>();
        var texts = new List<string>();
        // Every document of the vault as stored, in every collection.
        foreach (var name in await (await db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct))
        {
            var docs = await db.GetCollection<MongoDB.Bson.BsonDocument>(name).Find(new MongoDB.Bson.BsonDocument("vault", vaultId)).ToListAsync(Ct);
            texts.AddRange(docs.Select(d => d.ToJson()));
        }

        // Their payloads, opened with the vault key.
        foreach (var collection in SealedPayloads.WithWriter) texts.AddRange((await SealedPayloads.OpenAllAsync(db, vaultId, vaultKey, collection, Ct)).Select(p => p.ToJsonString()));
        // What the memberships left seal under it.
        foreach (var m in await db.GetCollection<Kumbu.Server.Sharing.MembershipDocument>(Kumbu.Server.Sharing.Memberships.CollectionName).Find(m => m.Vault == vaultId).ToListAsync(Ct))
        {
            texts.Add(Encoding.UTF8.GetString(VaultCatalog.OpenForVault(vaultKey, vaultId, Kumbu.Server.Sharing.Memberships.LabelPurpose, m.Label, $"membership-label:{vaultId}:{m.Id}")));
            texts.Add(Encoding.UTF8.GetString(VaultCatalog.OpenForVault(vaultKey, vaultId, Kumbu.Server.Sharing.Memberships.WritersPurpose, m.Writers, $"membership-writers:{vaultId}:{m.Id}")));
            texts.Add(Encoding.UTF8.GetString(VaultCatalog.OpenForVault(vaultKey, vaultId, Kumbu.Server.Sharing.Memberships.WriterIdsPurpose, m.WriterIds, $"membership-writer-ids:{vaultId}:{m.Id}")));
        }

        Assert.Contains(texts, t => t.Contains("Carol", StringComparison.Ordinal));
        Assert.Contains(texts, t => t.Contains("klee-2.md", StringComparison.Ordinal));
        foreach (var marker in new[] { bob.User.Id, bob.Username, "Bobs-Anzeigename", "Bobs-Etikett", "Bobs-Agent", keyId })
        {
            Assert.DoesNotContain(texts, t => t.Contains(marker, StringComparison.Ordinal));
        }
    }
}
