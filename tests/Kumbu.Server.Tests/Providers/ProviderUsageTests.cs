// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Providers;

/// <summary>The LLM budgets (the providers admin design §6): tokens a calendar month in UTC, per person and for everyone,
/// the person's own figure beating the default, nothing without a limit.</summary>
[Collection("mongo")]
public sealed class ProviderUsageTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DateTimeOffset Start = new(2037, 3, 10, 12, 0, 0, TimeSpan.Zero);

    private static User Person(string id, Dictionary<string, long>? budgets = null) =>
        new(id, id, id, Roles.User, true, DateTime.UtcNow, null, null, Budgets: budgets);

    private static (ProviderUsage Usage, ProviderStore Store, FakeTimeProvider Time) Setup(MongoFixture fixture, out IMongoDatabase db, long? person = null, long? pool = null)
    {
        db = fixture.NewDatabase();
        var store = new ProviderStore(db, new SealingKey(Options.Create(new KumbuOptions())));
        var time = new FakeTimeProvider(Start);
        store.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (person, pool), Ct).GetAwaiter().GetResult();
        return (new ProviderUsage(db, store, time), store, time);
    }

    [Fact]
    public async Task Usage_adds_to_the_person_and_the_pool()
    {
        var (usage, _, _) = Setup(fixture, out var db, person: 1000, pool: 5000);

        await usage.AddAsync("a", Capabilities.Llm, 100, Ct);
        await usage.AddAsync("a", Capabilities.Llm, 50, Ct);
        await usage.AddAsync("b", Capabilities.Llm, 7, Ct);

        Assert.Equal(new UsageView(150, 1000, 157, 5000), await usage.ViewAsync(Person("a"), Capabilities.Llm, Ct));
        Assert.Equal(new UsageView(7, 1000, 157, 5000), await usage.ViewAsync(Person("b"), Capabilities.Llm, Ct));
        Assert.All(await db.GetCollection<ProviderUsageDocument>("providerUsage").Find(FilterDefinition<ProviderUsageDocument>.Empty).ToListAsync(Ct), d => Assert.Equal("instance", d.Scope));
    }

    [Fact]
    public async Task A_new_month_starts_at_zero()
    {
        var (usage, _, time) = Setup(fixture, out _, person: 100);
        await usage.AddAsync("a", Capabilities.Llm, 100, Ct);
        await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.CheckAsync(Person("a"), Capabilities.Llm, Ct));

        time.SetUtcNow(new DateTimeOffset(2037, 4, 1, 0, 0, 0, TimeSpan.Zero));

        await usage.CheckAsync(Person("a"), Capabilities.Llm, Ct);
        Assert.Equal(0, (await usage.ViewAsync(Person("a"), Capabilities.Llm, Ct)).Used);
    }

    [Fact]
    public async Task The_persons_override_beats_the_default()
    {
        var (usage, _, _) = Setup(fixture, out _, person: 100);
        await usage.AddAsync("a", Capabilities.Llm, 100, Ct);

        await usage.CheckAsync(Person("a", new() { [Capabilities.Llm] = 500 }), Capabilities.Llm, Ct);
        await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.CheckAsync(Person("a", new() { [Capabilities.Llm] = 50 }), Capabilities.Llm, Ct));
        Assert.Equal(500, (await usage.ViewAsync(Person("a", new() { [Capabilities.Llm] = 500 }), Capabilities.Llm, Ct)).Allowed);
        Assert.Equal(100, (await usage.ViewAsync(Person("a", new() { ["voice"] = 500 }), Capabilities.Llm, Ct)).Allowed);
    }

    [Fact]
    public async Task Minus_one_means_no_limit()
    {
        var (usage, _, _) = Setup(fixture, out _, person: 100);
        await usage.AddAsync("a", Capabilities.Llm, 1_000_000, Ct);
        var unlimited = Person("a", new() { [Capabilities.Llm] = -1 });

        await usage.CheckAsync(unlimited, Capabilities.Llm, Ct);

        Assert.Null((await usage.ViewAsync(unlimited, Capabilities.Llm, Ct)).Allowed);
    }

    [Fact]
    public async Task Check_refuses_at_the_persons_budget()
    {
        var (usage, _, _) = Setup(fixture, out _, person: 100, pool: 100_000);
        await usage.AddAsync("a", Capabilities.Llm, 99, Ct);
        await usage.CheckAsync(Person("a"), Capabilities.Llm, Ct);
        await usage.AddAsync("a", Capabilities.Llm, 1, Ct);

        var spent = await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.CheckAsync(Person("a"), Capabilities.Llm, Ct));

        Assert.False(spent.Everyone);
        Assert.Equal(new DateOnly(2037, 4, 1), spent.Renews);
        await usage.CheckAsync(Person("b"), Capabilities.Llm, Ct);
    }

    [Fact]
    public async Task Check_refuses_at_the_pool_with_everyone()
    {
        var (usage, _, _) = Setup(fixture, out _, person: 1000, pool: 100);
        await usage.AddAsync("a", Capabilities.Llm, 60, Ct);
        await usage.AddAsync("b", Capabilities.Llm, 40, Ct);

        var spent = await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.CheckAsync(Person("a"), Capabilities.Llm, Ct));

        Assert.True(spent.Everyone);
        Assert.Equal(new DateOnly(2037, 4, 1), spent.Renews);
    }

    [Fact]
    public async Task Renewal_after_December_is_the_first_of_January()
    {
        var (usage, _, time) = Setup(fixture, out _, person: 1);
        time.SetUtcNow(new DateTimeOffset(2037, 12, 31, 23, 0, 0, TimeSpan.Zero));
        await usage.AddAsync("a", Capabilities.Llm, 1, Ct);

        var spent = await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.CheckAsync(Person("a"), Capabilities.Llm, Ct));

        Assert.Equal(new DateOnly(2038, 1, 1), spent.Renews);
    }

    private static async Task VoiceBudgetsAsync(ProviderStore store, string capability, long? person, long? pool) =>
        await store.SetCapabilityAsync(capability, c => (c.PersonBudget, c.PoolBudget) = (person, pool), Ct);

    [Fact]
    public async Task Dictation_minutes_compare_in_seconds()
    {
        var (usage, store, _) = Setup(fixture, out _);
        await VoiceBudgetsAsync(store, Capabilities.Dictate, 3, null);
        Assert.Equal(60, ProviderUsage.PerUnit(Capabilities.Dictate));
        Assert.Equal(1, ProviderUsage.PerUnit(Capabilities.Read));
        await usage.AddAsync("a", Capabilities.Dictate, 179, Ct);

        await usage.CheckAsync(Person("a"), Capabilities.Dictate, Ct);
        Assert.Equal(180, (await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct)).Allowed);

        await usage.AddAsync("a", Capabilities.Dictate, 1, Ct);
        await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.CheckAsync(Person("a"), Capabilities.Dictate, Ct));
    }

    [Fact]
    public async Task A_grant_takes_what_is_left_and_charges_person_and_pool()
    {
        var (usage, store, _) = Setup(fixture, out _);
        await VoiceBudgetsAsync(store, Capabilities.Dictate, 3, 10);
        await usage.AddAsync("a", Capabilities.Dictate, 100, Ct);

        Assert.Equal(80, await usage.GrantAsync(Person("a"), Capabilities.Dictate, 120, 10, Ct));
        Assert.Equal(120, await usage.GrantAsync(Person("b"), Capabilities.Dictate, 120, 10, Ct));

        var view = await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct);
        Assert.Equal(new UsageView(180, 180, 300, 600), view);
    }

    [Fact]
    public async Task A_grant_with_no_limit_is_the_most_and_still_counted()
    {
        var (usage, _, _) = Setup(fixture, out _);

        Assert.Equal(120, await usage.GrantAsync(Person("a"), Capabilities.Dictate, 120, 10, Ct));

        Assert.Equal(120, (await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct)).Used);
        Assert.Equal(120, (await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct)).PoolUsed);
    }

    [Fact]
    public async Task A_grant_below_the_least_is_refused()
    {
        var (usage, store, _) = Setup(fixture, out _);
        await VoiceBudgetsAsync(store, Capabilities.Dictate, 3, null);
        await usage.AddAsync("a", Capabilities.Dictate, 175, Ct);

        var spent = await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.GrantAsync(Person("a"), Capabilities.Dictate, 120, 10, Ct));

        Assert.False(spent.Everyone);
        Assert.Equal(new DateOnly(2037, 4, 1), spent.Renews);
        Assert.Equal(175, (await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct)).Used);
    }

    [Fact]
    public async Task Two_grants_at_once_never_overdraw_the_persons_budget()
    {
        var (usage, store, _) = Setup(fixture, out _);
        await VoiceBudgetsAsync(store, Capabilities.Dictate, 3, null);

        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(async _ =>
        {
            try { return await usage.GrantAsync(Person("a"), Capabilities.Dictate, 120, 10, Ct); }
            catch (ProviderBudgetSpentException) { return 0L; }
        }));

        Assert.Equal(180, results.Sum());
        Assert.Equal(results.Sum(), (await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct)).Used);
    }

    [Fact]
    public async Task A_pool_left_short_refuses_with_everyone()
    {
        var (usage, store, _) = Setup(fixture, out _);
        await VoiceBudgetsAsync(store, Capabilities.Dictate, 60, 3);
        await usage.AddAsync("b", Capabilities.Dictate, 175, Ct);

        var spent = await Assert.ThrowsAsync<ProviderBudgetSpentException>(() => usage.GrantAsync(Person("a"), Capabilities.Dictate, 120, 10, Ct));

        Assert.True(spent.Everyone);
        Assert.Equal(0, (await usage.ViewAsync(Person("a"), Capabilities.Dictate, Ct)).Used);
    }

    private static async Task OwnBudgetAsync(IMongoDatabase db, string id, long budget) =>
        await db.GetCollection<UserDocument>("users").InsertOneAsync(
            new UserDocument { Id = id, Username = id, Budgets = new() { [Capabilities.Embeddings] = budget } }, cancellationToken: Ct);

    [Fact]
    public async Task An_add_without_a_person_counts_for_everyone_only()
    {
        var (usage, _, _) = Setup(fixture, out var db);

        await usage.AddAsync(null, Capabilities.Embeddings, 40, Ct);

        Assert.Equal(new UsageView(0, null, 40, null), await usage.ViewAsync(Person("a"), Capabilities.Embeddings, Ct));
        var stored = await db.GetCollection<ProviderUsageDocument>("providerUsage").Find(FilterDefinition<ProviderUsageDocument>.Empty).ToListAsync(Ct);
        Assert.Equal(["*:embeddings:2037-03"], stored.Select(d => d.Id));
    }

    [Fact]
    public async Task Warnings_name_each_person_past_her_threshold_and_everyone()
    {
        var (usage, store, _) = Setup(fixture, out var db);
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => (c.PersonBudget, c.PoolBudget) = (100, 300), Ct);
        await OwnBudgetAsync(db, "c", 500);
        await OwnBudgetAsync(db, "d", 50);
        await usage.AddAsync("a", Capabilities.Embeddings, 100, Ct);
        await usage.AddAsync("b", Capabilities.Embeddings, 99, Ct);
        await usage.AddAsync("c", Capabilities.Embeddings, 120, Ct);
        await usage.AddAsync("d", Capabilities.Embeddings, 60, Ct);
        // Another capability's use, and last month's, are not this one's.
        await usage.AddAsync("b", Capabilities.Llm, 1000, Ct);
        // Last month's in its own clock: a FakeTimeProvider never goes back.
        var february = new ProviderUsage(db, store, new FakeTimeProvider(new DateTimeOffset(2037, 2, 10, 12, 0, 0, TimeSpan.Zero)));
        await february.AddAsync("b", Capabilities.Embeddings, 1000, Ct);

        var warnings = await usage.WarningsAsync(Capabilities.Embeddings, await store.ReadAsync(Ct), Ct);

        Assert.Equal([new BudgetWarning(null, 379, 300), new BudgetWarning("a", 100, 100), new BudgetWarning("d", 60, 50)], warnings);
    }

    [Fact]
    public async Task A_persons_own_minus_one_means_no_warning()
    {
        var (usage, store, _) = Setup(fixture, out var db);
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.PersonBudget = 10, Ct);
        await OwnBudgetAsync(db, "a", ProviderUsage.Unlimited);
        await usage.AddAsync("a", Capabilities.Embeddings, 1_000_000, Ct);

        Assert.Empty(await usage.WarningsAsync(Capabilities.Embeddings, await store.ReadAsync(Ct), Ct));
    }
}
