// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;

namespace Kumbu.Server.Drives;

/// <summary>
/// Connections to a drive's server that were probed and wait to become a drive (the WebDAV drives design §3.2, §3.3):
/// the picker browses and counts through one, and adding the drive takes it. Each is its session's alone, ends after
/// <see cref="Lifetime"/>, and holds the credentials in memory only, so a connection nobody turns into a drive leaves
/// nothing behind. A session holds at most <see cref="PerSession"/>; a new one ends its oldest.
/// </summary>
public sealed class PendingConnections(TimeProvider time)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);

    public const int PerSession = 5;

    public sealed record Pending(string Session, Uri Address, DriveCredentials Credentials, DateTime ExpiresAt);

    private readonly Lock _lock = new();
    private readonly Dictionary<string, Pending> _byId = new(StringComparer.Ordinal);

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>A new connection of <paramref name="session"/> (its subject, <see cref="Accounts.Sessions.SubjectOf"/>), by its random id.</summary>
    public string Add(string session, Uri address, DriveCredentials credentials)
    {
        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        lock (_lock)
        {
            var now = Now;
            foreach (var ended in _byId.Where(p => p.Value.ExpiresAt <= now).Select(p => p.Key).ToList()) _byId.Remove(ended);
            var mine = _byId.Where(p => p.Value.Session == session).OrderBy(p => p.Value.ExpiresAt).Select(p => p.Key).ToList();
            foreach (var oldest in mine.Take(mine.Count - PerSession + 1)) _byId.Remove(oldest);
            _byId[id] = new Pending(session, address, credentials, now + Lifetime);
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
}
