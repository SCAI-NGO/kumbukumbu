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

/// <summary>This month's use and allowance of the person and of everyone together, in stored units (seconds for dictation, see
/// <see cref="ProviderUsage.PerUnit"/>); an allowance of null means no limit.</summary>
public sealed record UsageView(long Used, long? Allowed, long PoolUsed, long? PoolAllowed);

/// <summary>A threshold reached this month: the person's (<paramref name="UserId"/>), or everyone's (null); in stored units.
/// Shown to the admin only; <see cref="ProviderUsage.SpentUntilAsync"/> is what pauses indexing.</summary>
public sealed record BudgetWarning(string? UserId, long Used, long Threshold);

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

    /// <summary>How many stored units make one budgeted unit: dictation is stored in seconds and budgeted in minutes.</summary>
    public static long PerUnit(string capability) => capability == Capabilities.Dictate ? 60 : 1;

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

    /// <summary>After a call: adds <paramref name="amount"/> to the person's use and to everyone's; to everyone's only
    /// without a person (a shared vault's search whose vaults have no single owner).</summary>
    public async Task AddAsync(string? userId, string capability, long amount, CancellationToken ct)
    {
        if (amount <= 0) return;
        foreach (var who in userId is null ? [Pool] : new[] { userId, Pool })
        {
            await Usage.UpdateOneAsync(
                u => u.Id == Id(who, capability), Builders<ProviderUsageDocument>.Update.SetOnInsert(u => u.Scope, "instance").Inc(u => u.Amount, amount),
                new UpdateOptions { IsUpsert = true }, ct);
        }
    }

    /// <summary>
    /// Before a call that is charged up front (a dictation's session): grants <c>min(most, the person's left, the pool's
    /// left)</c>, <paramref name="most"/> where nothing limits it, and charges it. Refused below <paramref name="least"/>.
    /// The person is charged by compare-and-set on their document, so two grants at once never overdraw their budget;
    /// the pool is added to afterwards and may go over by one grant.
    /// </summary>
    public async Task<long> GrantAsync(User user, string capability, long most, long least, CancellationToken ct)
    {
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var view = await ViewAsync(user, capability, ct);
            var personLeft = view.Allowed is { } allowed ? allowed - view.Used : long.MaxValue;
            var poolLeft = view.PoolAllowed is { } pool ? pool - view.PoolUsed : long.MaxValue;
            var grant = Math.Min(most, Math.Min(personLeft, poolLeft));
            if (grant < least) throw new ProviderBudgetSpentException(personLeft >= least, Renews);
            var id = Id(user.Id, capability);
            var update = Builders<ProviderUsageDocument>.Update.SetOnInsert(u => u.Scope, "instance").Inc(u => u.Amount, grant);
            try
            {
                var before = view.Used;
                var result = before > 0
                    ? await Usage.UpdateOneAsync(u => u.Id == id && u.Amount == before, update, cancellationToken: ct)
                    : await Usage.UpdateOneAsync(u => u.Id == id && u.Amount == 0, update, new UpdateOptions { IsUpsert = true }, ct);
                if (result.MatchedCount == 0 && result.UpsertedId is null) continue;
            }
            catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                // Inserted by another request at the same moment: read again.
                continue;
            }

            await Usage.UpdateOneAsync(
                u => u.Id == Id(Pool, capability), Builders<ProviderUsageDocument>.Update.SetOnInsert(u => u.Scope, "instance").Inc(u => u.Amount, grant),
                new UpdateOptions { IsUpsert = true }, ct);
            return grant;
        }

        // Three attempts lost to other grants: what is left is being taken as fast as it is read.
        throw new ProviderBudgetSpentException(false, Renews);
    }

    /// <summary>
    /// The day the next budget starts, where this month's of the person or of everyone together is spent; else null. Her own
    /// figure beats <paramref name="personBudget"/>, −1 is none; without a person, only everyone's counts. For work in the
    /// background, which has no signed-in <see cref="User"/> to hand.
    /// </summary>
    public async Task<DateOnly?> SpentUntilAsync(string? userId, string capability, long? personBudget, long? poolBudget, CancellationToken ct)
    {
        if (userId is not null)
        {
            var budgets = await db.GetCollection<UserDocument>("users").Find(u => u.Id == userId).Project(u => u.Budgets).FirstOrDefaultAsync(ct);
            if (budgets?.TryGetValue(capability, out var own) == true) personBudget = own;
        }

        var unit = PerUnit(capability);
        if (userId is not null && personBudget is >= 0 && await UsedAsync(userId, capability, ct) >= personBudget * unit) return Renews;
        return poolBudget is >= 0 && await PoolUsedAsync(capability, ct) >= poolBudget * unit ? Renews : null;
    }

    /// <summary>This month's use of everyone together.</summary>
    public Task<long> PoolUsedAsync(string capability, CancellationToken ct) => UsedAsync(Pool, capability, ct);

    private async Task<long> UsedAsync(string who, string capability, CancellationToken ct)
    {
        var id = Id(who, capability);
        return (await Usage.Find(u => u.Id == id).FirstOrDefaultAsync(ct))?.Amount ?? 0;
    }

    /// <summary>
    /// The thresholds reached this month, for the admin (semantic search, design §6): everyone's
    /// use against <see cref="CapabilityDocument.PoolBudget"/> first, then each person's, by id, against her own figure
    /// (−1: none) or else <see cref="CapabilityDocument.PersonBudget"/>. Only use that reached its threshold, and none
    /// where nothing was used.
    /// </summary>
    public async Task<IReadOnlyList<BudgetWarning>> WarningsAsync(string capability, ProvidersView page, CancellationToken ct)
    {
        var cap = page.Capabilities.GetValueOrDefault(capability);
        var unit = PerUnit(capability);
        var suffix = $":{capability}:{Month}";
        var used = (await Usage.Find(Builders<ProviderUsageDocument>.Filter.Regex(u => u.Id, new MongoDB.Bson.BsonRegularExpression($"{System.Text.RegularExpressions.Regex.Escape(suffix)}$")))
            .ToListAsync(ct)).Where(u => u.Amount > 0).ToDictionary(u => u.Id[..^suffix.Length], u => u.Amount);
        var warnings = new List<BudgetWarning>();
        if (cap?.PoolBudget is { } pool and >= 0 && used.TryGetValue(Pool, out var all) && all >= pool * unit)
            warnings.Add(new BudgetWarning(null, all, pool * unit));

        var people = used.Keys.Where(k => k != Pool).ToList();
        var own = (await db.GetCollection<UserDocument>("users").Find(u => people.Contains(u.Id)).Project(u => new { u.Id, u.Budgets }).ToListAsync(ct))
            .ToDictionary(u => u.Id, u => u.Budgets?.TryGetValue(capability, out var set) == true ? set : (long?)null);
        foreach (var id in people.Order(StringComparer.Ordinal))
        {
            var threshold = own.GetValueOrDefault(id) ?? cap?.PersonBudget;
            if (threshold is >= 0 && used[id] >= threshold * unit) warnings.Add(new BudgetWarning(id, used[id], threshold.Value * unit));
        }

        return warnings;
    }

    public async Task<UsageView> ViewAsync(User user, string capability, CancellationToken ct) =>
        await ViewAsync(user, capability, await store.ReadAsync(ct), ct);

    /// <summary>As <see cref="ViewAsync(User, string, CancellationToken)"/>, with the budgets of <paramref name="page"/>, read once by the caller.</summary>
    public async Task<UsageView> ViewAsync(User user, string capability, ProvidersView page, CancellationToken ct)
    {
        var cap = page.Capabilities.GetValueOrDefault(capability);
        long? own = user.Budgets?.TryGetValue(capability, out var set) == true ? set : null;
        var allowed = own ?? cap?.PersonBudget;
        var ids = new[] { Id(user.Id, capability), Id(Pool, capability) };
        var used = (await Usage.Find(u => ids.Contains(u.Id)).ToListAsync(ct)).ToDictionary(u => u.Id, u => u.Amount);
        var unit = PerUnit(capability);
        return new UsageView(
            used.GetValueOrDefault(ids[0]), allowed is < 0 ? null : allowed * unit,
            used.GetValueOrDefault(ids[1]), cap?.PoolBudget is < 0 ? null : cap?.PoolBudget * unit);
    }
}
