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
}
