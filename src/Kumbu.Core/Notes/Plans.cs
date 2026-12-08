// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;

namespace Kumbu.Core.Notes;

/// <summary>
/// Previews made in this process, by token, for an hour (a <c>replace</c>, a <c>restore</c> of a folder, a revert of a changeset), each one
/// account's: a token another account presents is unknown to it, even for a plan of the same call on the same notes.
/// A plan is applied once. What became of it is remembered for the same hour, so a client that lost the
/// answer to an apply learns that it was applied, instead of "unknown". Not kept across a restart.
/// </summary>
public sealed class Plans(Plans.Store store, string account)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromHours(1);

    /// <summary>Plans of their own, for a caller that shares them with nobody (the shell's tests, the dev tools).</summary>
    public Plans() : this(new Store(), "")
    {
    }

    public void Add(string token, object plan, DateTime now) => store.Add(account, token, plan, now);

    /// <summary>Takes the plan out, so a second apply can't run it again; null if unknown or expired.</summary>
    public T? Take<T>(string token, DateTime now) where T : class => store.Take(account, token, now) as T;

    /// <summary>Puts a plan back that was taken for a call it doesn't belong to.</summary>
    public void Return(string token, object plan, DateTime created) => store.Return(account, token, plan, created);

    /// <summary>Records that a plan was applied, with what it did ("replaced 5 occurrences in 2 notes").</summary>
    public void Applied(string token, string result, DateTime now) => store.Done(account, token, ("was already applied", $" ({result}); a plan is applied once", now));

    /// <summary>Records that applying a plan failed, and why; it can't be tried again.</summary>
    public void Failed(string token, string reason, DateTime now) => store.Done(account, token, ("failed", $": {reason}; preview again", now));

    /// <summary>Why a token can't be applied: already applied or failed (and when), or unknown.</summary>
    public string Unavailable(string tool, string token, DateTime now) =>
        store.DoneOf(account, token) is { } done && now - done.At <= Lifetime
            ? $"{tool}: plan {token} {done.Verb} at {done.At.ToString("HH:mm", CultureInfo.InvariantCulture)} UTC{done.Detail}"
            : $"{tool}: unknown or expired plan {token} (a plan lasts an hour, and not across a server restart); preview again";

    /// <summary>
    /// The plans of every account in the process, bounded by their size: an account's newest plans up to
    /// <see cref="MaxAccountBytes"/>, all accounts' up to <see cref="MaxBytes"/>. A plan that doesn't fit pushes out the
    /// oldest, the account's own first, so many previews hold no more memory than the bounds, for no longer than the hour.
    /// </summary>
    public sealed class Store
    {
        public const long MaxAccountBytes = 8 * 1024 * 1024;
        public const long MaxBytes = 256 * 1024 * 1024;

        private readonly Lock _lock = new();
        private readonly Dictionary<(string Account, string Token), (object Plan, DateTime Created, long Bytes)> _open = [];
        private readonly Dictionary<(string Account, string Token), (string Verb, string Detail, DateTime At)> _done = [];

        public void Add(string account, string token, object plan, DateTime now)
        {
            var bytes = Size(plan);
            lock (_lock)
            {
                foreach (var key in _open.Where(e => now - e.Value.Created > Lifetime).Select(e => e.Key).ToList()) _open.Remove(key);
                foreach (var key in _done.Where(e => now - e.Value.At > Lifetime).Select(e => e.Key).ToList()) _done.Remove(key);
                _done.Remove((account, token));
                _open.Remove((account, token));
                PushOut(e => e.Key.Account == account, MaxAccountBytes - bytes);
                PushOut(_ => true, MaxBytes - bytes);
                _open[(account, token)] = (plan, now, bytes);
            }
        }

        public object? Take(string account, string token, DateTime now)
        {
            lock (_lock)
            {
                return _open.Remove((account, token), out var entry) && now - entry.Created <= Lifetime ? entry.Plan : null;
            }
        }

        public void Return(string account, string token, object plan, DateTime created)
        {
            lock (_lock) _open.TryAdd((account, token), (plan, created, Size(plan)));
        }

        public void Done(string account, string token, (string Verb, string Detail, DateTime At) done)
        {
            lock (_lock) _done[(account, token)] = done;
        }

        public (string Verb, string Detail, DateTime At)? DoneOf(string account, string token)
        {
            lock (_lock) return _done.TryGetValue((account, token), out var done) ? done : null;
        }

        /// <summary>What the open plans hold, in bytes as <see cref="Size"/> counts them, all accounts' or one's.</summary>
        public long Held(string? account = null)
        {
            lock (_lock) return _open.Where(e => account is null || e.Key.Account == account).Sum(e => e.Value.Bytes);
        }

        // The oldest of the plans the filter picks go until those left hold at most room bytes.
        private void PushOut(Func<KeyValuePair<(string Account, string Token), (object Plan, DateTime Created, long Bytes)>, bool> of, long room)
        {
            var picked = _open.Where(of).OrderBy(e => e.Value.Created).ToList();
            var held = picked.Sum(e => e.Value.Bytes);
            foreach (var (key, value) in picked)
            {
                if (held <= room) return;
                _open.Remove(key);
                held -= value.Bytes;
            }
        }

        // Its strings as UTF-16, and a little for each object around them.
        private static long Size(object plan) => plan switch
        {
            ReplacePlan p => 256 + 2L * (p.Path.Length + p.OldText.Length + p.NewText.Length) + p.Notes.Sum(n => 64 + 2L * (n.Path.Value.Length + n.Version.Length)),
            RestorePlan p => 256 + 2L * (p.Scope.Length + p.Name.Length) + p.Current.Sum(n => 64 + 2L * (n.Path.Value.Length + n.Version.Length)),
            Tags.TagRenamePlan p => 256 + 2L * (p.Path.Length + p.From.Length + p.To.Length) + p.Notes.Sum(n => 64 + 2L * (n.Path.Value.Length + n.Version.Length)),
            RevertPlan p => 256 + 2L * (p.Vault.Length + p.Changeset.Length) + p.Expected.Sum(e => 64 + 2L * (e.Path.Length + e.State.Length)),
            _ => 256,
        };
    }
}
