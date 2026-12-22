// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server;

/// <summary>
/// A trailing debounce per key, with a ceiling: a key touched again within <see cref="Quiet"/> waits again, but never
/// longer than <see cref="Ceiling"/> after its first touch, so a key written to without pause still comes due. The value
/// of the last touch is the one handed on. <c>due</c> runs on a timer thread, outside the lock; it must not throw.
/// </summary>
internal sealed class Debouncer<TKey, TValue>(TimeSpan quiet, TimeSpan ceiling, TimeProvider time, Action<TKey, TValue> due) : IDisposable
    where TKey : notnull
{
    private sealed class Entry(DateTimeOffset first, TValue value)
    {
        public DateTimeOffset First { get; } = first;

        public TValue Value { get; set; } = value;

        public ITimer? Timer { get; set; }
    }

    private readonly Dictionary<TKey, Entry> _pending = [];

    public TimeSpan Quiet => quiet;

    public TimeSpan Ceiling => ceiling;

    /// <summary>How many keys wait.</summary>
    public int Count
    {
        get
        {
            lock (_pending) return _pending.Count;
        }
    }

    /// <summary>The waiting keys that <paramref name="which"/> takes.</summary>
    public IReadOnlyList<TKey> Waiting(Func<TKey, bool> which)
    {
        lock (_pending) return [.. _pending.Keys.Where(which)];
    }

    public void Touch(TKey key, TValue value)
    {
        lock (_pending)
        {
            var now = time.GetUtcNow();
            if (_pending.TryGetValue(key, out var entry)) entry.Value = value;
            else
            {
                entry = new Entry(now, value);
                _pending[key] = entry;
                entry.Timer = time.CreateTimer(_ => Fire(key, entry), null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            }

            var wait = entry.First + ceiling - now;
            if (wait > quiet) wait = quiet;
            if (wait < TimeSpan.Zero) wait = TimeSpan.Zero;
            entry.Timer!.Change(wait, Timeout.InfiniteTimeSpan);
        }
    }

    /// <summary>Hands on every waiting key that <paramref name="which"/> takes (all without it) now.</summary>
    public void Flush(Func<TKey, bool>? which = null)
    {
        List<(TKey, TValue)> now;
        lock (_pending)
        {
            now = [.. _pending.Where(p => which?.Invoke(p.Key) ?? true).Select(p => (p.Key, p.Value.Value))];
            foreach (var (key, _) in now) Remove(key);
        }

        foreach (var (key, value) in now) due(key, value);
    }

    private void Fire(TKey key, Entry entry)
    {
        lock (_pending)
        {
            // Flushed meanwhile, or flushed and touched anew: that entry has its own timer.
            if (!_pending.TryGetValue(key, out var current) || !ReferenceEquals(current, entry)) return;
            Remove(key);
        }

        due(key, entry.Value);
    }

    private void Remove(TKey key)
    {
        if (_pending.Remove(key, out var entry)) entry.Timer?.Dispose();
    }

    public void Dispose()
    {
        lock (_pending)
        {
            foreach (var entry in _pending.Values) entry.Timer?.Dispose();
            _pending.Clear();
        }
    }
}
