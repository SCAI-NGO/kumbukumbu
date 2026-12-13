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
/// which revokes it (<see cref="PendingSweep"/>). A sign-in the browser hasn't asked about for <see cref="Unattended"/>
/// is polled by the sweep (<see cref="TakeUnattended"/>), as a grant made after the dialog closed would otherwise be lost
/// with Nextcloud's once-only answer: the grant is held for the browser's next ask, and revoked when the sign-in ends.
/// </para>
/// </summary>
public sealed class PendingConnections(TimeProvider time)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);

    /// <summary>Nextcloud's own limit for a flow's token.</summary>
    public static readonly TimeSpan SignInLifetime = TimeSpan.FromMinutes(20);

    /// <summary>The least time between two polls of one flow at Nextcloud.</summary>
    public static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(2);

    /// <summary>How long a sign-in goes without an ask from the browser before the sweep polls it. Not a sign of a closed
    /// dialog: a browser asks a background tab's timers once a minute at most, so a grant found so is held, not revoked.</summary>
    public static readonly TimeSpan Unattended = TimeSpan.FromSeconds(30);

    public const int PerSession = 5, SignInsPerPerson = 3;

    /// <summary>An app password Kumbu² made that nothing uses any more: to revoke at <see cref="Server"/>.</summary>
    public sealed record Unused(Uri Server, DriveCredentials Credentials);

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
        internal DateTime AskedAt { get; set; } = expiresAt - SignInLifetime;

        /// <summary>A grant the sweep fetched, for the browser's next ask.</summary>
        internal NextcloudGrant? Held { get; set; }
    }

    private readonly Lock _lock = new();
    private readonly Dictionary<string, Pending> _byId = new(StringComparer.Ordinal);
    private readonly Dictionary<string, SignIn> _signIns = new(StringComparer.Ordinal);
    private readonly List<Unused> _ended = [];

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

    /// <summary>What the sign-ins that ended left: app passwords to revoke, and the flows of expired sign-ins nobody saw a
    /// grant for, to poll a last time, as she may have granted between the last poll and the end.</summary>
    public sealed record Ended(IReadOnlyList<Unused> Unused, IReadOnlyList<LoginStart> LastPolls);

    /// <summary>The app passwords of sign-ins that ended without becoming a drive (a connection expired or ended by a newer
    /// one, a held grant whose sign-in expired), for their revocation, and the expired sign-ins still waiting, for a last
    /// poll (one a poll is running for is that poll's); each is handed out once.</summary>
    public Ended TakeEnded()
    {
        lock (_lock)
        {
            var now = Now;
            DropExpired(now);
            var lastPolls = new List<LoginStart>();
            foreach (var (id, ended) in _signIns.Where(s => s.Value.ExpiresAt <= now).ToList())
            {
                _signIns.Remove(id);
                if (ended.Held is { } grant)
                {
                    _ended.Add(new Unused(grant.Server, grant.Credentials));
                    ended.Held = null;
                }
                else if (ended.Done is null && !ended.Polling)
                {
                    lastPolls.Add(ended.Start);
                }
            }
            var taken = _ended.ToList();
            _ended.Clear();
            return new Ended(taken, lastPolls);
        }
    }

    /// <summary>The waiting sign-ins the browser hasn't asked about for <see cref="Unattended"/>, and those ending within
    /// <paramref name="ending"/> (the sweep's interval) however recently it asked, each reserved for one poll as
    /// <see cref="MayPoll"/> reserves it, and followed by <see cref="Hold"/> or <see cref="Polled"/>.</summary>
    public IReadOnlyList<SignIn> TakeUnattended(TimeSpan ending)
    {
        lock (_lock)
        {
            var now = Now;
            var taken = _signIns.Values.Where(s => s.ExpiresAt > now && s.Done is null && s.Held is null && !s.Polling
                && (now - s.AskedAt >= Unattended || s.ExpiresAt - now <= ending) && !(now - s.PolledAt < PollInterval)).ToList();
            foreach (var s in taken)
            {
                s.Polling = true;
                s.PolledAt = now;
            }
            return taken;
        }
    }

    /// <summary>Keeps the grant the sweep fetched for the browser's next ask; false where the sign-in ended meanwhile, and
    /// the caller revokes it.</summary>
    public bool Hold(SignIn signIn, NextcloudGrant grant)
    {
        lock (_lock)
        {
            signIn.Polling = false;
            if (!_signIns.ContainsValue(signIn)) return false;
            signIn.Held = grant;
            return true;
        }
    }

    /// <summary>The browser asked about the sign-in.</summary>
    public void Asked(SignIn signIn)
    {
        lock (_lock) signIn.AskedAt = Now;
    }

    /// <summary>The grant the sweep held for this ask, taken; null where there is none.</summary>
    public NextcloudGrant? TakeHeld(SignIn signIn)
    {
        lock (_lock)
        {
            var held = signIn.Held;
            signIn.Held = null;
            return held;
        }
    }

    private void DropExpired(DateTime now)
    {
        foreach (var ended in _byId.Where(p => p.Value.ExpiresAt <= now).Select(p => p.Key).ToList()) End(ended);
    }

    private void End(string id)
    {
        if (_byId.Remove(id, out var pending) && pending.SignedInWithNextcloud && NextcloudLogin.InstanceOf(pending.Address) is { } instance)
        {
            _ended.Add(new Unused(instance, pending.Credentials));
        }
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
            if (signIn.Done is not null || signIn.Polling || (signIn.Held is null && now - signIn.PolledAt < PollInterval)) return false;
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

    /// <summary>Ends <paramref name="session"/>'s sign-in <paramref name="id"/> and hands it to the caller, who revokes a grant
    /// it holds; null where there is none.</summary>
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
