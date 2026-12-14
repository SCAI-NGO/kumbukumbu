// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Kumbu.Server.Voice;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Voice;

/// <summary>The allowances of <c>.env</c>'s family carried to the page whenever voice leaves the lock (the providers admin
/// design §6, ADR 0197): copied where the page has none, the legacy fields left as they were.</summary>
[Collection("mongo")]
public sealed class VoiceCarryOverTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VoiceCarryOver Make(IMongoDatabase db, bool locked)
    {
        var options = new KumbuOptions();
        options.Voice.Enabled = locked;
        return new VoiceCarryOver(db, Options.Create(options), NullLogger<VoiceCarryOver>.Instance);
    }

    private static IMongoCollection<UserDocument> Users(IMongoDatabase db) => db.GetCollection<UserDocument>("users");

    private static Task<UserDocument> ReadAsync(IMongoDatabase db, string id) => Users(db).Find(u => u.Id == id).FirstAsync(Ct);

    private static Task SeedAsync(IMongoDatabase db) => Users(db).InsertManyAsync(
    [
        new UserDocument { Id = "a", VoiceCharacters = 5000, VoiceMinutes = 30 },
        new UserDocument { Id = "b", VoiceCharacters = -1, VoiceMinutes = -1 },
        new UserDocument { Id = "c" },
    ], cancellationToken: Ct);

    [Fact]
    public async Task Unlocking_copies_allowances_into_budgets_once()
    {
        var db = fixture.NewDatabase();
        await SeedAsync(db);

        await Make(db, locked: false).RunAsync(Ct);

        var a = await ReadAsync(db, "a");
        Assert.Equal(5000, a.Budgets![Capabilities.Read]);
        Assert.Equal(30, a.Budgets[Capabilities.Dictate]);
        var b = await ReadAsync(db, "b");
        Assert.Equal(-1, b.Budgets![Capabilities.Read]);
        Assert.Equal(-1, b.Budgets[Capabilities.Dictate]);
        Assert.Null((await ReadAsync(db, "c")).Budgets);

        // Once: a later edit on the page survives the next start.
        await Users(db).UpdateOneAsync(u => u.Id == "a", Builders<UserDocument>.Update.Set("budgets.read", 7L), cancellationToken: Ct);
        await Make(db, locked: false).RunAsync(Ct);
        Assert.Equal(7, (await ReadAsync(db, "a")).Budgets![Capabilities.Read]);
    }

    [Fact]
    public async Task A_budget_already_set_is_not_overwritten()
    {
        var db = fixture.NewDatabase();
        await Users(db).InsertOneAsync(new UserDocument { Id = "a", VoiceCharacters = 5000, VoiceMinutes = 30, Budgets = new() { [Capabilities.Read] = 10, ["llm"] = 99 } }, cancellationToken: Ct);

        await Make(db, locked: false).RunAsync(Ct);

        var a = await ReadAsync(db, "a");
        Assert.Equal(10, a.Budgets![Capabilities.Read]);
        Assert.Equal(30, a.Budgets[Capabilities.Dictate]);
        Assert.Equal(99, a.Budgets["llm"]);
    }

    [Fact]
    public async Task Locking_again_then_unlocking_copies_anew()
    {
        var db = fixture.NewDatabase();
        await SeedAsync(db);
        await Make(db, locked: false).RunAsync(Ct);
        await Users(db).UpdateOneAsync(u => u.Id == "a", Builders<UserDocument>.Update.Unset("budgets.read").Set(u => u.VoiceCharacters, 9000L), cancellationToken: Ct);

        await Make(db, locked: true).RunAsync(Ct);
        Assert.False((await ReadAsync(db, "a")).Budgets!.ContainsKey(Capabilities.Read));
        await Make(db, locked: false).RunAsync(Ct);

        Assert.Equal(9000, (await ReadAsync(db, "a")).Budgets![Capabilities.Read]);
    }

    [Fact]
    public async Task The_legacy_allowances_stay_where_they_were()
    {
        var db = fixture.NewDatabase();
        await SeedAsync(db);

        await Make(db, locked: false).RunAsync(Ct);

        var a = await ReadAsync(db, "a");
        Assert.Equal(5000, a.VoiceCharacters);
        Assert.Equal(30, a.VoiceMinutes);
    }
}
