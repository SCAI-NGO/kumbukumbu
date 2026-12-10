// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Server.Accounts;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>The second factor's codes, secret, recovery codes, replay rule and throttle (two-factor design, ADR 0135).</summary>
[Collection("mongo")]
public sealed class TwoFactorTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();

    /// <summary>In 2037, as the tests that write to MongoDB start (CLAUDE.md), on a step's first second.</summary>
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));

    private static readonly byte[] UserKey = Enumerable.Range(1, 32).Select(i => (byte)i).ToArray();

    private async Task<TwoFactor> WithUserAsync(string id = "u1")
    {
        await _db.GetCollection<UserDocument>("users").InsertOneAsync(
            new UserDocument { Id = id, Username = id, Display = id, Role = Roles.User, Active = true, KeyId = UserCatalog.KeyId(UserKey, id) }, cancellationToken: Ct);
        return new TwoFactor(_db, _time);
    }

    private string CodeNow(string secret, int steps = 0) => Totp.Code(Totp.FromBase32(secret)!, Totp.Step(_time.GetUtcNow()) + steps);

    private void NextStep() => _time.Advance(TimeSpan.FromSeconds(Totp.PeriodSeconds));

    [Fact]
    public void Codes_are_RFC_6238s_with_SHA_1()
    {
        // RFC 6238 appendix B, SHA-1, the last 6 of the 8 digits.
        var secret = Encoding.ASCII.GetBytes("12345678901234567890");
        Assert.Equal("287082", Totp.Code(secret, Totp.Step(DateTimeOffset.FromUnixTimeSeconds(59))));
        Assert.Equal("081804", Totp.Code(secret, Totp.Step(DateTimeOffset.FromUnixTimeSeconds(1111111109))));
        Assert.Equal("279037", Totp.Code(secret, Totp.Step(DateTimeOffset.FromUnixTimeSeconds(2000000000))));
    }

    [Fact]
    public void A_code_one_step_either_side_matches_and_two_steps_off_does_not()
    {
        var secret = Encoding.ASCII.GetBytes("12345678901234567890");
        var now = DateTimeOffset.FromUnixTimeSeconds(1111111109);
        var step = Totp.Step(now);

        Assert.Equal(step - 1, Totp.Match(secret, Totp.Code(secret, step - 1), now));
        Assert.Equal(step + 1, Totp.Match(secret, Totp.Code(secret, step + 1), now));
        Assert.Null(Totp.Match(secret, Totp.Code(secret, step + 2), now));
        Assert.Null(Totp.Match(secret, "12345", now));
        Assert.Null(Totp.Match(secret, "abcdef", now));
    }

    [Fact]
    public void Base32_goes_both_ways_and_refuses_what_isnt()
    {
        var bytes = Enumerable.Range(0, 20).Select(i => (byte)(i * 13)).ToArray();
        var text = Totp.ToBase32(bytes);

        Assert.Equal(32, text.Length);
        Assert.Equal(bytes, Totp.FromBase32(text));
        Assert.Equal(bytes, Totp.FromBase32(text.ToLowerInvariant()));
        Assert.Null(Totp.FromBase32("ABC1"));
        Assert.Equal("JBSWY3DP", Totp.ToBase32("Hello"u8));
    }

    [Fact]
    public void The_uri_names_the_issuer_and_the_account()
    {
        var uri = Totp.Uri("Kumbu²", "chris", "JBSWY3DP");
        Assert.Equal("otpauth://totp/Kumbu%C2%B2:chris?secret=JBSWY3DP&issuer=Kumbu%C2%B2&algorithm=SHA1&digits=6&period=30", uri);
    }

    [Fact]
    public async Task Turning_it_on_needs_a_right_code_and_keeps_the_secret_sealed()
    {
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();

        await Assert.ThrowsAsync<TwoFactorWrongException>(() => twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret, 3), Ct));
        Assert.False((await twoFactor.StatusAsync("u1", Ct))!.Value.Enabled);

        var codes = await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        Assert.Equal(10, codes.Count);
        Assert.All(codes, c => Assert.Matches("^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$", c));
        Assert.Equal(10, codes.Distinct().Count());
        Assert.Equal((true, 10), ((await twoFactor.StatusAsync("u1", Ct))!.Value.Enabled, (await twoFactor.StatusAsync("u1", Ct))!.Value.RecoveryCodesLeft));
        var stored = await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").Project(u => u.TwoFactor).FirstAsync(Ct);
        var raw = Totp.FromBase32(secret)!;
        Assert.False(stored!.Secret.AsSpan().IndexOf(raw) >= 0);
        Assert.Equal(raw, TwoFactor.Open("u1", UserKey, stored.Secret));
        Assert.Null(TwoFactor.Open("u1", new byte[32], stored.Secret));
        Assert.All(stored.RecoveryCodes, h => Assert.Equal(32, h.Length));
    }

    [Fact]
    public async Task A_secret_not_20_bytes_another_user_key_or_a_second_setup_is_refused()
    {
        var twoFactor = await WithUserAsync();
        var shortSecret = Totp.ToBase32(new byte[10]);
        await Assert.ThrowsAsync<ArgumentException>(() => twoFactor.EnableAsync("u1", UserKey, shortSecret, CodeNow(shortSecret), Ct));

        var secret = TwoFactor.NewSecret();
        await Assert.ThrowsAsync<CredentialsChangedException>(() => twoFactor.EnableAsync("u1", new byte[32], secret, CodeNow(secret), Ct));

        await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);
        NextStep();
        var other = TwoFactor.NewSecret();
        await Assert.ThrowsAsync<TwoFactorExistsException>(() => twoFactor.EnableAsync("u1", UserKey, other, CodeNow(other), Ct));
    }

    [Fact]
    public async Task A_code_works_once_and_an_earlier_one_not_after_a_later()
    {
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();
        await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        // The code that turned it on is used.
        Assert.False(await twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));
        NextStep();
        var code = CodeNow(secret);
        Assert.True(await twoFactor.CheckAsync("u1", UserKey, code[..3] + " " + code[3..], recoveryCode: false, Ct));
        Assert.False(await twoFactor.CheckAsync("u1", UserKey, code, recoveryCode: false, Ct));
        // A code of the step before, still within the drift, is refused after a later one was used.
        NextStep();
        Assert.False(await twoFactor.CheckAsync("u1", UserKey, CodeNow(secret, -1), recoveryCode: false, Ct));
        Assert.True(await twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));
    }

    [Fact]
    public async Task A_recovery_code_works_once_and_only_where_it_is_allowed()
    {
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();
        var codes = await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        Assert.False(await twoFactor.CheckAsync("u1", UserKey, codes[0], recoveryCode: false, Ct));
        Assert.True(await twoFactor.CheckAsync("u1", UserKey, codes[0].ToLowerInvariant(), recoveryCode: true, Ct));
        Assert.False(await twoFactor.CheckAsync("u1", UserKey, codes[0], recoveryCode: true, Ct));
        Assert.Equal(9, (await twoFactor.StatusAsync("u1", Ct))!.Value.RecoveryCodesLeft);

        var fresh = await twoFactor.NewRecoveryCodesAsync("u1", Ct);
        Assert.NotNull(fresh);
        Assert.Equal(10, (await twoFactor.StatusAsync("u1", Ct))!.Value.RecoveryCodesLeft);
        Assert.False(await twoFactor.CheckAsync("u1", UserKey, codes[1], recoveryCode: true, Ct));
        Assert.True(await twoFactor.CheckAsync("u1", UserKey, fresh[1], recoveryCode: true, Ct));
    }

    [Fact]
    public async Task Five_wrong_codes_in_15_minutes_hold_off_every_code_until_the_oldest_is_15_minutes_old()
    {
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();
        await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        for (var i = 0; i < TwoFactor.MaxFailures; i++)
        {
            Assert.False(await twoFactor.CheckAsync("u1", UserKey, "000000", recoveryCode: true, Ct));
            _time.Advance(TimeSpan.FromMinutes(1));
        }

        NextStep();
        var held = await Assert.ThrowsAsync<TwoFactorThrottledException>(() => twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));
        Assert.True(held.RetryAfter > TimeSpan.Zero && held.RetryAfter <= TwoFactor.FailureWindow);

        _time.Advance(held.RetryAfter);
        Assert.True(await twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));
        // A right code clears the count.
        var failures = await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").Project(u => u.TwoFactor!.Failures).FirstAsync(Ct);
        Assert.Null(failures);
    }

    [Fact]
    public async Task A_parallel_burst_of_wrong_codes_checks_at_most_five()
    {
        // S10-01: the throttle is taken before a code is checked, so requests in flight together can't pass it.
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();
        await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        var attempts = await Task.WhenAll(Enumerable.Range(0, 20).Select(async _ =>
        {
            try
            {
                return await twoFactor.CheckAsync("u1", UserKey, "000000", recoveryCode: true, Ct) ? "accepted" : "checked";
            }
            catch (TwoFactorThrottledException)
            {
                return "held";
            }
        }));

        Assert.Equal(TwoFactor.MaxFailures, attempts.Count(a => a == "checked"));
        Assert.Equal(20 - TwoFactor.MaxFailures, attempts.Count(a => a == "held"));
        await Assert.ThrowsAsync<TwoFactorThrottledException>(() => twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));
    }

    [Fact]
    public async Task A_failure_older_than_the_window_leaves_room_for_a_new_check()
    {
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();
        await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        for (var i = 0; i < TwoFactor.MaxFailures; i++) Assert.False(await twoFactor.CheckAsync("u1", UserKey, "000000", recoveryCode: false, Ct));
        _time.Advance(TwoFactor.FailureWindow);
        NextStep();

        Assert.True(await twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));
    }

    [Fact]
    public async Task Turned_off_by_an_admin_it_leaves_a_notice_read_once()
    {
        var twoFactor = await WithUserAsync();
        var secret = TwoFactor.NewSecret();
        await twoFactor.EnableAsync("u1", UserKey, secret, CodeNow(secret), Ct);

        Assert.True(await twoFactor.DisableAsync("u1", byAdmin: true, Ct));
        Assert.False(await twoFactor.DisableAsync("u1", byAdmin: true, Ct));
        Assert.False(await twoFactor.CheckAsync("u1", UserKey, CodeNow(secret), recoveryCode: false, Ct));

        Assert.Equal(_time.GetUtcNow().UtcDateTime, await twoFactor.TakeRemovalNoticeAsync("u1", Ct));
        Assert.Null(await twoFactor.TakeRemovalNoticeAsync("u1", Ct));
    }
}
