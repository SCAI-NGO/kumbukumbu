// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using Kumbu.Server.Providers;

namespace Kumbu.Server.Search;

/// <summary>Why an account's notes aren't sent to be embedded now.</summary>
public enum EmbeddingHoldReason
{
    /// <summary>It has used up its tokens of these minutes.</summary>
    Rate,

    /// <summary>This month's budget, its own or everyone's, is used up, and the admin has budgets pause indexing.</summary>
    Budget,

    /// <summary>The budget couldn't be read: nothing is spent on a guess.</summary>
    Unread,
}

/// <summary>Until when nothing is sent, at most <see cref="EmbeddingLimits.Longest"/> from the asking: then it is asked
/// again. <paramref name="Renews"/>: for a budget, the day the next one starts.</summary>
public sealed record EmbeddingHold(EmbeddingHoldReason Why, DateTimeOffset Until, DateOnly? Renews = null);

/// <summary>A note's texts weren't sent, as its vault's owner is held (<see cref="EmbeddingLimits"/>): it waits.</summary>
public sealed class EmbeddingHeldException(EmbeddingHold hold) : Exception("Indexing is held back.")
{
    public EmbeddingHold Hold { get; } = hold;
}

/// <summary>
/// The limits on what the page's server keys spend on indexing (the embedding limits design): the tokens per account and
/// minute, and the monthly budgets where the admin has them pause indexing. Asked once per note, before its first call;
/// a note under way is finished, so an account may go below zero by one and then waits until the minutes have paid it
/// off. The rate is kept in memory: a restart forgives a debt, and the stored budget is the hard bound. Searches aren't asked.
/// </summary>
public sealed class EmbeddingLimits(EmbeddingsAccess page, ProviderUsage usage, TimeProvider time)
{
    /// <summary>The longest hold: a raised limit, a new month or a lifted budget is noticed within it.</summary>
    public static readonly TimeSpan Longest = TimeSpan.FromMinutes(1);

    // Per account, the tokens it may still spend as of a moment; at most a minute's worth.
    private readonly ConcurrentDictionary<string, (double Left, DateTimeOffset At)> _rates = new(StringComparer.Ordinal);

    // Per account, the budget's last refusal and the figures it was made by: a backlog asks the database once a minute, not
    // once a note.
    private readonly ConcurrentDictionary<string, (EmbeddingHold Hold, long? Person, long? Pool)> _budgets = new(StringComparer.Ordinal);

    /// <summary>Null when the account may send now. <paramref name="account"/> is the one the rate is kept for
    /// (<see cref="SearchIndex.Account"/>), <paramref name="owner"/> the person charged, null without one.</summary>
    public async Task<EmbeddingHold?> AskAsync(string account, string? owner, CancellationToken ct)
    {
        var settings = page.Current;
        var now = time.GetUtcNow();
        // The budget first: it says more than a wait of seconds.
        if (settings.PauseOverBudget && await BudgetAsync(account, owner, settings, now, ct) is { } spent) return spent;
        if (settings.TokensPerMinute is not { } perMinute) return null;
        var left = Left(account, perMinute, now);
        if (left >= 1) return null;
        // A millisecond more, so that rounding never ends the wait a hair too early.
        var wait = TimeSpan.FromMinutes(Math.Min(Longest.TotalMinutes, (1 - left) / perMinute)) + TimeSpan.FromMilliseconds(1);
        return new(EmbeddingHoldReason.Rate, now + (wait < Longest ? wait : Longest));
    }

    /// <summary>An indexing call cost <paramref name="tokens"/>.</summary>
    public void Spent(string account, long tokens)
    {
        if (page.Current.TokensPerMinute is not { } perMinute || tokens <= 0) return;
        var now = time.GetUtcNow();
        _rates.AddOrUpdate(account, _ => (perMinute - tokens, now), (_, known) => (Refilled(known, perMinute, now) - tokens, now));
    }

    private double Left(string account, long perMinute, DateTimeOffset now) =>
        _rates.TryGetValue(account, out var known) ? Refilled(known, perMinute, now) : perMinute;

    private static double Refilled((double Left, DateTimeOffset At) known, long perMinute, DateTimeOffset now) =>
        Math.Min(perMinute, known.Left + Math.Max(0, (now - known.At).TotalMinutes) * perMinute);

    private async Task<EmbeddingHold?> BudgetAsync(string account, string? owner, EmbeddingsPage settings, DateTimeOffset now, CancellationToken ct)
    {
        if (_budgets.TryGetValue(account, out var known) && now < known.Hold.Until && (known.Person, known.Pool) == (settings.PersonBudget, settings.PoolBudget))
        {
            return known.Hold;
        }

        EmbeddingHold hold;
        try
        {
            if (await usage.SpentUntilAsync(owner, Capabilities.Embeddings, settings.PersonBudget, settings.PoolBudget, ct) is not { } renews)
            {
                _budgets.TryRemove(account, out _);
                return null;
            }

            hold = new(EmbeddingHoldReason.Budget, now + Longest, renews);
        }
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            hold = new(EmbeddingHoldReason.Unread, now + Longest);
        }

        _budgets[account] = (hold, settings.PersonBudget, settings.PoolBudget);
        return hold;
    }
}
