// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>A person's settings that follow her from device to device (account settings design §4): one sealed record,
/// changed field by field.</summary>
[Collection("app")]
public sealed class AccountSettingsTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private AccountSettings Settings => app.PublicApi.Services.GetRequiredService<AccountSettings>();

    private static readonly HashSet<string> None = [];

    [Fact]
    public async Task Start_as_defaults()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);

        var state = await Settings.ReadAsync(alice.User.Id, alice.UserKey, Ct);

        Assert.Equivalent(AccountSettingsState.Default, state);
        Assert.Null(state.Language);
        Assert.Empty(state.TreeOrders);
        Assert.Empty(state.DiscoveriesSeen);
    }

    [Fact]
    public async Task Round_trip_and_change_only_what_is_named()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        var vaults = new HashSet<string> { "v1" };

        await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(
            Language: "de", Voice: "Rachel21", SkinTone: "medium", CsvDelimiter: "\t", AutoRefresh: true,
            TreeOrders: new Dictionary<string, string?> { ["v1"] = "changed" }, DiscoveriesSeen: ["abc", "1z"]), vaults, Ct);
        var written = await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(SkinTone: "dark"), vaults, Ct);
        var read = await Settings.ReadAsync(alice.User.Id, alice.UserKey, Ct);

        Assert.Equal(("de", "Rachel21", "dark", "\t", (bool?)true), (read.Language, read.Voice, read.SkinTone, read.CsvDelimiter, read.AutoRefresh));
        Assert.Equal(["v1 changed"], read.TreeOrders.Select(t => $"{t.Key} {t.Value}"));
        Assert.Equal(["abc", "1z"], read.DiscoveriesSeen);
        Assert.Equal(read.Language, written.Language);
        Assert.Equal(read.DiscoveriesSeen, written.DiscoveriesSeen);
    }

    [Fact]
    public async Task A_record_from_before_a_setting_was_added_still_opens()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        var key = Kumbu.Core.Crypto.VaultCrypto.Derive(alice.UserKey, "kumbu/v1/account-settings", Encoding.UTF8.GetBytes(alice.User.Id));
        var earlier = Kumbu.Core.Crypto.VaultCrypto.Seal(
            key, """{"language":"de","treeOrders":{},"discoveriesSeen":["abc"]}"""u8.ToArray(), $"account-settings:{alice.User.Id}");
        await app.PublicApi.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == alice.User.Id, Builders<UserDocument>.Update.Set(u => u.AccountSettingsSealed, earlier), cancellationToken: Ct);

        var state = await Settings.ReadAsync(alice.User.Id, alice.UserKey, Ct);

        Assert.Equal(("de", "abc"), (state.Language, Assert.Single(state.DiscoveriesSeen)));
        Assert.Empty(state.ProvidersTold);
    }

    [Fact]
    public async Task Null_clears()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(Language: "fr", AutoRefresh: false, CsvDelimiter: ";"), None, Ct);

        var state = await Settings.UpdateAsync(alice.User.Id, alice.UserKey,
            new AccountSettingsChange(Language: new Kumbu.Core.Board.Optional<string?>(null), AutoRefresh: new Kumbu.Core.Board.Optional<bool?>(null)), None, Ct);

        Assert.Equal((null, null, ";"), (state.Language, state.AutoRefresh, state.CsvDelimiter));
    }

    [Fact]
    public async Task Tree_orders_change_by_vault_and_drop_vaults_not_kept()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(
            TreeOrders: new Dictionary<string, string?> { ["v1"] = "name-desc", ["v2"] = "created", ["gone"] = "changed-asc" }),
            new HashSet<string> { "v1", "v2", "gone" }, Ct);

        // A write keeps the orders of the vaults it is told to keep, and only those; null removes one.
        var state = await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(
            TreeOrders: new Dictionary<string, string?> { ["v1"] = null, ["v3"] = "name" }),
            new HashSet<string> { "v1", "v2", "v3" }, Ct);

        Assert.Equal(["v2 created", "v3 name"], state.TreeOrders.Select(t => $"{t.Key} {t.Value}").Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task Discoveries_are_added_once_each_and_the_last_500_kept()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(DiscoveriesSeen: ["a", "b"]), None, Ct);

        var again = await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(DiscoveriesSeen: ["b", "c", "c"]), None, Ct);
        Assert.Equal(["a", "b", "c"], again.DiscoveriesSeen);

        var many = Enumerable.Range(0, 499).Select(i => $"n{i}").ToArray();
        var capped = await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(DiscoveriesSeen: many), None, Ct);
        Assert.Equal(AccountSettings.MaxDiscoveries, capped.DiscoveriesSeen.Count);
        Assert.Equal(["c", "n0"], capped.DiscoveriesSeen.Take(2));
        Assert.Equal("n498", capped.DiscoveriesSeen[^1]);
    }

    [Fact]
    public async Task Are_sealed()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(
            Voice: "Zebra99Voice", TreeOrders: new Dictionary<string, string?> { ["vaultid42"] = "created-asc" }),
            new HashSet<string> { "vaultid42" }, Ct);

        var raw = await app.PublicApi.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>("users")
            .Find(Builders<BsonDocument>.Filter.Eq("_id", alice.User.Id)).SingleAsync(Ct);
        var bytes = Encoding.UTF8.GetString(raw.ToBson());
        Assert.DoesNotContain("Zebra99Voice", bytes, StringComparison.Ordinal);
        Assert.DoesNotContain("vaultid42", bytes, StringComparison.Ordinal);
        Assert.True(raw.Contains("accountSettings"));
    }

    [Fact]
    public async Task A_record_that_does_not_open_reads_as_defaults()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        await Settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(Language: "ja"), None, Ct);

        // Under another user key, as after a rotation.
        var other = alice.UserKey.ToArray();
        other[0] ^= 1;

        Assert.Equivalent(AccountSettingsState.Default, await Settings.ReadAsync(alice.User.Id, other, Ct));
    }

    [Fact]
    public async Task A_write_under_a_key_no_longer_in_force_is_refused()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        var other = alice.UserKey.ToArray();
        other[0] ^= 1;

        await Assert.ThrowsAsync<CredentialsChangedException>(() =>
            Settings.UpdateAsync(alice.User.Id, other, new AccountSettingsChange(Language: "ja"), None, Ct));
    }

    [Fact]
    public async Task A_write_over_a_concurrent_one_keeps_both()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        var settings = Settings;
        var other = true;
        settings.BeforeWrite = async () =>
        {
            if (!other) return;
            other = false;
            await settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(SkinTone: "light"), None, Ct);
        };
        try
        {
            await settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(Language: "it"), None, Ct);
        }
        finally
        {
            settings.BeforeWrite = null;
        }

        var state = await settings.ReadAsync(alice.User.Id, alice.UserKey, Ct);
        Assert.Equal(("it", "light"), (state.Language, state.SkinTone));
    }

    [Fact]
    public async Task Gives_up_after_three_concurrent_writes()
    {
        var alice = await RestClient.NewAsync(app.PublicApi);
        var settings = Settings;
        var writes = 0;
        // Another device writes before each of its attempts.
        Func<Task>? hook = null;
        hook = async () =>
        {
            settings.BeforeWrite = null;
            await settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(DiscoveriesSeen: [$"w{++writes}"]), None, Ct);
            settings.BeforeWrite = hook;
        };
        settings.BeforeWrite = hook;
        try
        {
            await Assert.ThrowsAsync<AccountSettingsConflictException>(() =>
                settings.UpdateAsync(alice.User.Id, alice.UserKey, new AccountSettingsChange(Language: "ko"), None, Ct));
        }
        finally
        {
            settings.BeforeWrite = null;
        }

        var state = await settings.ReadAsync(alice.User.Id, alice.UserKey, Ct);
        Assert.Null(state.Language);
        Assert.Equal(["w1", "w2", "w3"], state.DiscoveriesSeen);
    }

    [Theory]
    [InlineData("system", true)]
    [InlineData("pt-BR", true)]
    [InlineData("zh-TW", true)]
    [InlineData("sw", true)]
    [InlineData("pt", false)]
    [InlineData("EN", false)]
    [InlineData("", false)]
    public void Knows_the_languages(string language, bool known) => Assert.Equal(known, AccountSettings.IsLanguage(language));

    [Theory]
    [InlineData("a", true)]
    [InlineData("21m00Tcm4TlvDq8ikWAM", true)]
    [InlineData("", false)]
    [InlineData("a-b", false)]
    [InlineData("ä", false)]
    public void Knows_a_voice(string voice, bool known) => Assert.Equal(known, AccountSettings.IsVoice(voice));

    [Fact]
    public void A_voice_is_at_most_64_characters()
    {
        Assert.True(AccountSettings.IsVoice(new string('x', 64)));
        Assert.False(AccountSettings.IsVoice(new string('x', 65)));
    }

    [Theory]
    [InlineData("1z", true)]
    [InlineData("zzzzzzz", true)]
    [InlineData("zzzzzzzz", false)]
    [InlineData("A1", false)]
    [InlineData("", false)]
    public void Knows_a_discovery(string hash, bool known) => Assert.Equal(known, AccountSettings.IsDiscovery(hash));
}
