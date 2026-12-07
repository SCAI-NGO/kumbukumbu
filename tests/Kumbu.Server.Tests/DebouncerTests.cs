// SPDX-License-Identifier: AGPL-3.0-or-later
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Server.Tests;

public sealed class DebouncerTests
{
    private static readonly TimeSpan Quiet = TimeSpan.FromSeconds(20), Ceiling = TimeSpan.FromMinutes(2);
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 12, 7, 18, 0, 0, TimeSpan.Zero));
    private readonly List<(string Key, int Value)> _due = [];

    private Debouncer<string, int> Make() => new(Quiet, Ceiling, _time, (k, v) =>
    {
        lock (_due) _due.Add((k, v));
    });

    [Fact]
    public void A_burst_comes_due_once_after_the_quiet_period_with_its_last_value()
    {
        using var debouncer = Make();
        debouncer.Touch("a", 1);
        _time.Advance(TimeSpan.FromSeconds(10));
        debouncer.Touch("a", 2);
        _time.Advance(TimeSpan.FromSeconds(19));
        Assert.Empty(_due);

        _time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal([("a", 2)], _due);
        Assert.Equal(0, debouncer.Count);
    }

    [Fact]
    public void Writing_without_pause_still_comes_due_at_the_ceiling()
    {
        using var debouncer = Make();
        for (var i = 0; i < 12; i++)
        {
            debouncer.Touch("a", i);
            _time.Advance(TimeSpan.FromSeconds(10));
        }

        Assert.Equal([("a", 11)], _due);
    }

    [Fact]
    public void Keys_wait_apart()
    {
        using var debouncer = Make();
        debouncer.Touch("a", 1);
        _time.Advance(TimeSpan.FromSeconds(15));
        debouncer.Touch("b", 1);
        _time.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal([("a", 1)], _due);

        _time.Advance(TimeSpan.FromSeconds(15));
        Assert.Equal([("a", 1), ("b", 1)], _due);
    }

    [Fact]
    public void Flush_hands_on_at_once_and_the_timer_stays_quiet()
    {
        using var debouncer = Make();
        debouncer.Touch("a", 1);
        debouncer.Touch("b", 1);
        debouncer.Flush(k => k == "a");
        Assert.Equal([("a", 1)], _due);
        Assert.Equal(1, debouncer.Count);

        _time.Advance(Quiet);
        Assert.Equal([("a", 1), ("b", 1)], _due);
    }
}
