// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>Two-factor sign-in through the API: the two rounds of sign-in and recovery, the code in place of the password
/// (ADR 0136), the admin's switch and removal (two-factor design, ADR 0135).</summary>
[Collection("app")]
public sealed class TwoFactorApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The real time in whole seconds: a code must be a code of the server's clock.</summary>
    private readonly FakeTimeProvider _time = new(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));

    private WebApplicationFactory<Program> Timed(bool required = false) => app.PublicApi.WithWebHostBuilder(b =>
    {
        if (required) b.UseSetting("Kumbu:TwoFactor:Required", "true");
        b.ConfigureServices(s =>
        {
            s.RemoveAll<TimeProvider>();
            s.AddSingleton<TimeProvider>(_time);
        });
    });

    private string CodeNow(string secret) => Totp.Code(Totp.FromBase32(secret)!, Totp.Step(_time.GetUtcNow()));

    /// <summary>To the next step, so the next code is one not used yet.</summary>
    private void NextStep() => _time.Advance(TimeSpan.FromSeconds(Totp.PeriodSeconds));

    private async Task<(string Secret, string[] RecoveryCodes)> TurnOnAsync(RestClient user)
    {
        using var setup = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor/setup");
        Assert.Equal(HttpStatusCode.OK, setup.StatusCode);
        var body = await RestClient.JsonAsync(setup);
        var secret = body["secret"]!.GetValue<string>();
        Assert.StartsWith($"otpauth://totp/Kumbu%C2%B2:{user.Username}?secret={secret}&", body["uri"]!.GetValue<string>(), StringComparison.Ordinal);

        using var on = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor", new { secret, code = CodeNow(secret), password = RestClient.Password });
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        NextStep();
        return (secret, [.. (await RestClient.JsonAsync(on))["recoveryCodes"]!.AsArray().Select(c => c!.GetValue<string>())]);
    }

    private static Task<HttpResponseMessage> SignInAsync(WebApplicationFactory<Program> api, string username, string password, string? code = null) =>
        RestClient.SendAsync(api, HttpMethod.Post, "/api/session", new { username, password, code }, session: null, bearer: null);

    private static async Task AssertTypeAsync(HttpResponseMessage response, HttpStatusCode status, string? type)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal(type, (await RestClient.JsonAsync(response))["type"]?.GetValue<string>());
    }

    [Fact]
    public async Task Sign_in_asks_for_the_code_once_the_password_is_right_and_starts_nothing_before()
    {
        // Five sign-ins at most: the username's limit a minute, which counts the one that made the session too.
        var api = Timed();
        var user = await RestClient.NewAsync(api);
        var (secret, _) = await TurnOnAsync(user);
        var users = api.Services.GetRequiredService<UserCatalog>();
        var before = await users.Users.Find(u => u.Id == user.User.Id).Project(u => u.LastSignInAt).FirstAsync(Ct);

        using (var noCode = await SignInAsync(api, user.Username, RestClient.Password))
        {
            await AssertTypeAsync(noCode, HttpStatusCode.Unauthorized, "two-factor-required");
            Assert.False(noCode.Headers.Contains("Set-Cookie"));
        }

        using (var wrongCode = await SignInAsync(api, user.Username, RestClient.Password, "000000"))
        {
            await AssertTypeAsync(wrongCode, HttpStatusCode.Unauthorized, "two-factor-wrong");
            Assert.False(wrongCode.Headers.Contains("Set-Cookie"));
        }

        Assert.Equal(before, await users.Users.Find(u => u.Id == user.User.Id).Project(u => u.LastSignInAt).FirstAsync(Ct));

        using (var signedIn = await SignInAsync(api, user.Username, RestClient.Password, CodeNow(secret)))
        {
            Assert.Equal(HttpStatusCode.OK, signedIn.StatusCode);
            Assert.True((await RestClient.JsonAsync(signedIn))["twoFactor"]!.GetValue<bool>());
        }

        // The same code again is refused; a recovery code works, once.
        using (var replayed = await SignInAsync(api, user.Username, RestClient.Password, CodeNow(secret)))
        {
            await AssertTypeAsync(replayed, HttpStatusCode.Unauthorized, "two-factor-wrong");
        }

    }

    [Fact]
    public async Task A_recovery_code_signs_in_once()
    {
        var api = Timed();
        var user = await RestClient.NewAsync(api);
        var (_, recovery) = await TurnOnAsync(user);

        using (var withRecovery = await SignInAsync(api, user.Username, RestClient.Password, recovery[0]))
        {
            Assert.Equal(HttpStatusCode.OK, withRecovery.StatusCode);
        }

        using (var again = await SignInAsync(api, user.Username, RestClient.Password, recovery[0]))
        {
            await AssertTypeAsync(again, HttpStatusCode.Unauthorized, "two-factor-wrong");
        }

        using var status = await user.GetAsync("/api/account/two-factor");
        Assert.Equal(9, (await RestClient.JsonAsync(status))["recoveryCodesLeft"]!.GetValue<int>());
    }

    [Fact]
    public async Task Recovery_asks_for_the_code_too_and_the_second_factor_survives_the_rotation()
    {
        var api = Timed();
        var users = api.Services.GetRequiredService<UserCatalog>();
        var username = "u" + Guid.NewGuid().ToString("N")[..12];
        var (_, recoveryKey) = await users.CreateAsync(username, RestClient.Password, Roles.User, Ct);
        var (secret, _) = await TurnOnAsync(await RestClient.NewSessionAsync(api, username));
        const string newPassword = "a new and different passphrase";

        using (var noCode = await RestClient.SendAsync(api, HttpMethod.Post, "/api/recover", new { username, recoveryKey, newPassword }, null, null))
        {
            await AssertTypeAsync(noCode, HttpStatusCode.Unauthorized, "two-factor-required");
        }

        // Nothing was written: the old password still signs in.
        using (var stillOld = await SignInAsync(api, username, RestClient.Password, CodeNow(secret)))
        {
            Assert.Equal(HttpStatusCode.OK, stillOld.StatusCode);
        }

        NextStep();
        using (var recovered = await RestClient.SendAsync(api, HttpMethod.Post, "/api/recover", new { username, recoveryKey, newPassword, code = CodeNow(secret) }, null, null))
        {
            Assert.Equal(HttpStatusCode.OK, recovered.StatusCode);
        }

        // The user key rotated; the secret was sealed again under the new one, so codes still work.
        NextStep();
        using var after = await SignInAsync(api, username, newPassword, CodeNow(secret));
        Assert.Equal(HttpStatusCode.OK, after.StatusCode);
    }

    [Fact]
    public async Task A_code_opens_the_password_window_and_confirms_a_deletion_in_place_of_the_password()
    {
        var api = Timed();
        var user = await RestClient.NewAsync(api, remember: true);
        var (secret, recovery) = await TurnOnAsync(user);
        _time.Advance(TimeSpan.FromMinutes(31));

        using (var closed = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "read" } }))
        {
            await AssertTypeAsync(closed, HttpStatusCode.Unauthorized, "password-required");
        }

        using (var wrong = await user.SendAsync(HttpMethod.Post, "/api/session/confirm", new { code = "000000" }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
            Assert.Equal("The code is wrong.", await RestClient.ErrorAsync(wrong));
        }

        // A recovery code is for signing in, not for this.
        using (var notRecovery = await user.SendAsync(HttpMethod.Post, "/api/session/confirm", new { code = recovery[0] }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, notRecovery.StatusCode);
        }

        using (var confirmed = await user.SendAsync(HttpMethod.Post, "/api/session/confirm", new { code = CodeNow(secret) }))
        {
            Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);
        }

        using (var open = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "read" } }))
        {
            Assert.Equal(HttpStatusCode.Created, open.StatusCode);
        }

        NextStep();
        using var deleted = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Uri.EscapeDataString(user.Vault)}/delete", new { code = CodeNow(secret), confirm = user.Vault });
        Assert.True(deleted.StatusCode == HttpStatusCode.NoContent, await deleted.Content.ReadAsStringAsync(Ct));
    }

    [Fact]
    public async Task Without_a_second_factor_a_code_confirms_nothing()
    {
        var api = Timed();
        var user = await RestClient.NewAsync(api);

        using var confirmed = await user.SendAsync(HttpMethod.Post, "/api/session/confirm", new { code = "123456" });
        Assert.Equal(HttpStatusCode.BadRequest, confirmed.StatusCode);
    }

    [Fact]
    public async Task A_session_alone_neither_turns_it_on_nor_makes_new_recovery_codes()
    {
        var api = Timed();
        var user = await RestClient.NewAsync(api);
        using var setup = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor/setup");
        var secret = (await RestClient.JsonAsync(setup))["secret"]!.GetValue<string>();

        // A stolen session's own factor would pass every step-up after: the password goes with the code.
        using (var noPassword = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor", new { secret, code = CodeNow(secret), password = "" }))
            Assert.Equal(HttpStatusCode.BadRequest, noPassword.StatusCode);
        using (var wrongPassword = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor", new { secret, code = CodeNow(secret), password = "not the password" }))
            Assert.Equal(HttpStatusCode.BadRequest, wrongPassword.StatusCode);
        using (var status = await user.GetAsync("/api/account/two-factor"))
            Assert.False((await RestClient.JsonAsync(status))["enabled"]!.GetValue<bool>());

        var (on, _) = await TurnOnAsync(user);
        using (var bare = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor/recovery-codes", new { }))
            Assert.Equal(HttpStatusCode.BadRequest, bare.StatusCode);
        using (var fresh = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor/recovery-codes", new { code = CodeNow(on) }))
            Assert.Equal(10, (await RestClient.JsonAsync(fresh))["recoveryCodes"]!.AsArray().Count);
    }

    [Fact]
    public async Task Turning_it_off_takes_a_code_or_the_password()
    {
        var api = Timed();
        var user = await RestClient.NewAsync(api);
        var (secret, _) = await TurnOnAsync(user);

        using (var wrong = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor/delete", new { password = "not it" }))
        {
            Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        }

        using (var off = await user.SendAsync(HttpMethod.Post, "/api/account/two-factor/delete", new { code = CodeNow(secret) }))
        {
            Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        }

        using var signedIn = await SignInAsync(api, user.Username, RestClient.Password);
        Assert.Equal(HttpStatusCode.OK, signedIn.StatusCode);
    }

    [Fact]
    public async Task Required_by_the_server_a_session_without_one_can_only_set_it_up()
    {
        var api = Timed(required: true);
        var user = await RestClient.NewSessionAsync(api);

        using (var session = await user.GetAsync("/api/session"))
        {
            Assert.Equal(HttpStatusCode.OK, session.StatusCode);
            Assert.True((await RestClient.JsonAsync(session))["twoFactorSetupRequired"]!.GetValue<bool>());
        }

        using (var vaults = await user.GetAsync("/api/vaults"))
        {
            await AssertTypeAsync(vaults, HttpStatusCode.Forbidden, "two-factor-setup-required");
        }

        await TurnOnAsync(user);

        using (var vaults = await user.GetAsync("/api/vaults"))
        {
            Assert.Equal(HttpStatusCode.OK, vaults.StatusCode);
        }

        using var after = await user.GetAsync("/api/session");
        Assert.False((await RestClient.JsonAsync(after))["twoFactorSetupRequired"]!.GetValue<bool>());
    }

    [Fact]
    public async Task An_admin_sees_who_has_it_and_removes_it_and_the_member_is_told_once()
    {
        var api = Timed();
        var admin = await RestClient.NewAsync(api, role: Roles.Admin);
        var member = await RestClient.NewAsync(api);
        await TurnOnAsync(member);

        using (var list = await admin.GetAsync("/api/admin/users"))
        {
            var row = (await RestClient.JsonAsync(list)).AsArray().Single(u => u!["id"]!.GetValue<string>() == member.User.Id)!;
            Assert.True(row["twoFactor"]!.GetValue<bool>());
        }

        using (var notAdmin = await member.SendAsync(HttpMethod.Post, $"/api/admin/users/{admin.User.Id}/two-factor/delete", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, notAdmin.StatusCode);
        }

        using (var removed = await admin.SendAsync(HttpMethod.Post, $"/api/admin/users/{member.User.Id}/two-factor/delete", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        }

        using (var told = await SignInAsync(api, member.Username, RestClient.Password))
        {
            Assert.Equal(HttpStatusCode.OK, told.StatusCode);
            var body = await RestClient.JsonAsync(told);
            Assert.NotNull(body["twoFactorRemovedAt"]);
            Assert.False(body["twoFactor"]!.GetValue<bool>());
        }

        using var again = await SignInAsync(api, member.Username, RestClient.Password);
        Assert.Null((await RestClient.JsonAsync(again))["twoFactorRemovedAt"]);
    }

    [Fact]
    public async Task Another_admin_cannot_remove_the_primary_admins_and_she_still_removes_a_members()
    {
        // L10-03: nobody acts on the primary admin but the primary admin herself, as for her state, role and storage.
        // The app's database has no other primary admin: there can only be one.
        var api = Timed();
        var primary = await RestClient.NewAsync(api, role: Roles.PrimaryAdmin);
        var admin = await RestClient.NewAsync(api, role: Roles.Admin);
        var member = await RestClient.NewAsync(api);
        await TurnOnAsync(primary);
        await TurnOnAsync(member);

        using (var refused = await admin.SendAsync(HttpMethod.Post, $"/api/admin/users/{primary.User.Id}/two-factor/delete", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Equal("The primary admin's two-factor sign-in can't be removed.", (await RestClient.JsonAsync(refused))["error"]!.GetValue<string>());
        }

        using (var still = await SignInAsync(api, primary.Username, RestClient.Password))
        {
            Assert.Equal("two-factor-required", (await RestClient.JsonAsync(still))["type"]?.GetValue<string>());
        }

        using var removed = await primary.SendAsync(HttpMethod.Post, $"/api/admin/users/{member.User.Id}/two-factor/delete", new { password = RestClient.Password });
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
    }
}
