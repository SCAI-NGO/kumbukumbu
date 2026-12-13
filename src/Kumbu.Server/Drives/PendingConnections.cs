// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;

namespace Kumbu.Server.Drives;

/// <summary>
/// Connections to a drive's server that were probed and wait to become a drive (the WebDAV drives design §3.2, §3.3):
/// the picker browses and counts through one, and adding the drive takes it. Each is its session's alone, ends after
/// <see cref="Lifetime"/>, and holds the credentials in memory only, so a connection nobody turns into a drive leaves
/// nothing behind. A session holds at most <see cref="PerSession"/>; a new one ends its oldest.
/// <para>
/// It also holds the sign-ins with Nextcloud in progress (§3.4, ADR 0204): the poll token stays here, bound to the session,
/// for <see cref="SignInLifetime"/>, at most <see cref="SignInsPerPerson"/> waiting per person. A connection a sign-in made
/// holds an app password Kumbu² asked for: one that ends without becoming a drive is kept for <see cref="TakeEnded"/>,
/// which revokes it (<see cref="PendingSweep"/>).
/// </para>
/// </summary>
public sealed class PendingConnections(TimeProvider time)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);

    /// <summary>Nextcloud's own limit for a flow's token.</summary>
    public static readonly TimeSpan SignInLifetime = TimeSpan.FromMinutes(20);

    /// <summary>The least time between two polls of one flow at Nextcloud.</summary>
    public static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(2);

    public const int PerSession = 5, SignInsPerPerson = 3;

    public sealed record Pending(string Session, Uri Address, DriveCredentials Credentials, DateTime ExpiresAt, bool SignedInWithNextcloud = false);

    /// <summary>What a finished sign-in answers: its <see cref="Connection"/> (none where it signed a drive in again), the
    /// drive's address, its name and the username.</summary>
    public sealed record SignedIn(string? Connection, Uri Server, string Name, string Username);

    /// <summary>A sign-in in progress; <see cref="Vault"/>: the id of the drive it signs in again, if it does.</summary>
    public sealed class SignIn(string session, string person, LoginStart start, string? vault, DateTime expiresAt)
    {
        public string Session { get; } = session;
        public string Person { get; } = person;
        public LoginStart Start { get; } = start;
        public string? Vault { get; } = vault;
        public DateTime ExpiresAt { get; } = expiresAt;

        /// <summary>Set once the sign-in is done; read and written under the owner's lock.</summary>
        public SignedIn? Done { get; internal set; }

        internal DateTime? PolledAt { get; set; }
        internal bool Polling { get; set; }
    }

    private readonly Lock _lock = new();
    private readonly Dictionary<string, Pending> _byId = new(StringComparer.Ordinal);
    private readonly Dictionary<string, SignIn> _signIns = new(StringComparer.Ordinal);
    private readonly List<Pending> _ended = [];

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    private static string NewId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));

    /// <summary>A new connection of <paramref name="session"/> (its subject, <see cref="Accounts.Sessions.SubjectOf"/>), by its random id.</summary>
    public string Add(string session, Uri address, DriveCredentials credentials, bool signedInWithNextcloud = false)
    {
        var id = NewId();
        lock (_lock)
        {
            var now = Now;
            DropExpired(now);
            var mine = _byId.Where(p => p.Value.Session == session).OrderBy(p => p.Value.ExpiresAt).Select(p => p.Key).ToList();
            foreach (var oldest in mine.Take(mine.Count - PerSession + 1)) End(oldest);
            _byId[id] = new Pending(session, address, credentials, now + Lifetime, signedInWithNextcloud);
        }

        return id;
    }

    /// <summary>The connection <paramref name="id"/> if it is <paramref name="session"/>'s and hasn't ended; else null.</summary>
    public Pending? Get(string session, string? id)
    {
        if (id is null) return null;
        lock (_lock)
        {
            return _byId.TryGetValue(id, out var pending) && pending.Session == session && pending.ExpiresAt > Now ? pending : null;
        }
    }

    /// <summary>The connection became a drive.</summary>
    public void Remove(string id)
    {
        lock (_lock) _byId.Remove(id);
    }

    /// <summary>Ends <paramref name="session"/>'s connection <paramref name="id"/> and hands it to the caller, who revokes
    /// what it holds; null where there is none.</summary>
    public Pending? Take(string session, string id)
    {
        lock (_lock)
        {
            if (!_byId.TryGetValue(id, out var pending) || pending.Session != session) return null;
            _byId.Remove(id);
            return pending;
        }
    }

    /// <summary>The connections from a sign-in that ended without becoming a drive (expired, or ended by a newer one), for
    /// their revocation; each is handed out once.</summary>
    public IReadOnlyList<Pending> TakeEnded()
    {
        lock (_lock)
        {
            var now = Now;
            DropExpired(now);
            foreach (var ended in _signIns.Where(s => s.Value.ExpiresAt <= now).Select(s => s.Key).ToList()) _signIns.Remove(ended);
            var taken = _ended.ToList();
            _ended.Clear();
            return taken;
        }
    }

    private void DropExpired(DateTime now)
    {
        foreach (var ended in _byId.Where(p => p.Value.ExpiresAt <= now).Select(p => p.Key).ToList()) End(ended);
    }

    private void End(string id)
    {
        if (_byId.Remove(id, out var pending) && pending.SignedInWithNextcloud) _ended.Add(pending);
    }

    /// <summary>Whether <paramref name="person"/> (a user id) may start another sign-in.</summary>
    public bool MaySignIn(string person)
    {
        lock (_lock) return Waiting(person) < SignInsPerPerson;
    }

    private int Waiting(string person)
    {
        var now = Now;
        return _signIns.Values.Count(s => s.Person == person && s.Done is null && s.ExpiresAt > now);
    }

    /// <summary>A new sign-in of <paramref name="session"/> by its random id; null where <paramref name="person"/> has
    /// <see cref="SignInsPerPerson"/> waiting.</summary>
    public string? StartSignIn(string session, string person, LoginStart start, string? vault)
    {
        var id = NewId();
        lock (_lock)
        {
            if (Waiting(person) >= SignInsPerPerson) return null;
            _signIns[id] = new SignIn(session, person, start, vault, Now + SignInLifetime);
        }

        return id;
    }

    /// <summary>The sign-in <paramref name="id"/> if it is <paramref name="session"/>'s and hasn't ended; else null.</summary>
    public SignIn? SignInOf(string session, string? id)
    {
        if (id is null) return null;
        lock (_lock)
        {
            return _signIns.TryGetValue(id, out var signIn) && signIn.Session == session && signIn.ExpiresAt > Now ? signIn : null;
        }
    }

    /// <summary>Whether this ask may poll Nextcloud: the sign-in isn't done, no other ask polls it, and the last poll is
    /// <see cref="PollInterval"/> ago. A true is followed by <see cref="Polled"/>.</summary>
    public bool MayPoll(SignIn signIn)
    {
        lock (_lock)
        {
            var now = Now;
            if (signIn.Done is not null || signIn.Polling || now - signIn.PolledAt < PollInterval) return false;
            signIn.Polling = true;
            signIn.PolledAt = now;
            return true;
        }
    }

    /// <summary>The poll is over; <paramref name="done"/>: what it signed in, if it did.</summary>
    public void Polled(SignIn signIn, SignedIn? done = null)
    {
        lock (_lock)
        {
            signIn.Polling = false;
            signIn.Done ??= done;
        }
    }

    /// <summary>Ends <paramref name="session"/>'s sign-in <paramref name="id"/> and hands it to the caller; null where there is none.</summary>
    public SignIn? EndSignIn(string session, string id)
    {
        lock (_lock)
        {
            if (!_signIns.TryGetValue(id, out var signIn) || signIn.Session != session) return null;
            _signIns.Remove(id);
            return signIn;
        }
    }
}
