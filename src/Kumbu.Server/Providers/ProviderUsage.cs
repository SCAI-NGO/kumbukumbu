// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Server.Accounts;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Providers;

/// <summary>What was used of one capability in one calendar month (UTC): <c>_id</c> is <c>&lt;user id&gt;:&lt;capability&gt;:&lt;yyyy-MM&gt;</c>,
/// or <c>*</c> for the user id where it is everyone together.</summary>
public sealed class ProviderUsageDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("scope")]
    public string Scope { get; set; } = "instance";

    [BsonElement("amount")]
    public long Amount { get; set; }
}

/// <summary>This month's use and allowance of the person and of everyone together; an allowance of null means no limit.</summary>
public sealed record UsageView(long Used, long? Allowed, long PoolUsed, long? PoolAllowed);

/// <summary>The month's budget is spent: the person's, or everyone's (<paramref name="everyone"/>), until <paramref name="renews"/>.</summary>
public sealed class ProviderBudgetSpentException(bool everyone, DateOnly renews) : Exception("The budget is used up.")
{
    public bool Everyone { get; } = everyone;

    public DateOnly Renews { get; } = renews;
}

/// <summary>
/// The monthly budgets on the server's keys (the providers admin design §6, ADR 0198): per capability, in its own unit
/// (tokens for LLM), per person and everyone together. A person's own figure in <see cref="User.Budgets"/> beats the
/// capability's default, −1 meaning no limit; no default means none either. The caller charges only server keys.
/// </summary>
public sealed class ProviderUsage(IMongoDatabase db, ProviderStore store, TimeProvider time)
{
    public const long Unlimited = -1;

    private const string Pool = "*";

    private IMongoCollection<ProviderUsageDocument> Usage { get; } = db.GetCollection<ProviderUsageDocument>("providerUsage");

    private string Month => time.GetUtcNow().ToString("yyyy-MM", CultureInfo.InvariantCulture);

    private string Id(string who, string capability) => $"{who}:{capability}:{Month}";

    private DateOnly Renews
    {
        get
        {
            var now = time.GetUtcNow();
            return new DateOnly(now.Year, now.Month, 1).AddMonths(1);
        }
    }

    /// <summary>Before a call: refused once the month's budget of the person, or of everyone, is spent. A call that has
    /// started finishes; its use is only known afterwards, so the last one of a month may go over.</summary>
    public async Task CheckAsync(User user, string capability, CancellationToken ct)
    {
        var view = await ViewAsync(user, capability, ct);
        if (view.Allowed is { } allowed && view.Used >= allowed) throw new ProviderBudgetSpentException(false, Renews);
        if (view.PoolAllowed is { } pool && view.PoolUsed >= pool) throw new ProviderBudgetSpentException(true, Renews);
    }

    /// <summary>After a call: adds <paramref name="amount"/> to the person's use and to everyone's.</summary>
    public async Task AddAsync(string userId, string capability, long amount, CancellationToken ct)
    {
        if (amount <= 0) return;
        foreach (var who in new[] { userId, Pool })
        {
            await Usage.UpdateOneAsync(
                u => u.Id == Id(who, capability), Builders<ProviderUsageDocument>.Update.SetOnInsert(u => u.Scope, "instance").Inc(u => u.Amount, amount),
                new UpdateOptions { IsUpsert = true }, ct);
        }
    }

    /// <summary>This month's use of everyone together.</summary>
    public async Task<long> PoolUsedAsync(string capability, CancellationToken ct) =>
        (await Usage.Find(u => u.Id == Id(Pool, capability)).FirstOrDefaultAsync(ct))?.Amount ?? 0;

    public async Task<UsageView> ViewAsync(User user, string capability, CancellationToken ct)
    {
        var cap = (await store.ReadAsync(ct)).Capabilities.GetValueOrDefault(capability);
        long? own = user.Budgets?.TryGetValue(capability, out var set) == true ? set : null;
        var allowed = own ?? cap?.PersonBudget;
        var ids = new[] { Id(user.Id, capability), Id(Pool, capability) };
        var used = (await Usage.Find(u => ids.Contains(u.Id)).ToListAsync(ct)).ToDictionary(u => u.Id, u => u.Amount);
        return new UsageView(
            used.GetValueOrDefault(ids[0]), allowed is < 0 ? null : allowed,
            used.GetValueOrDefault(ids[1]), cap?.PoolBudget is < 0 ? null : cap?.PoolBudget);
    }
}
