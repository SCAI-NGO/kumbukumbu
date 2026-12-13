// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Wikipedia;

/// <summary>Whether a person may make a mount vault of a kind: the admin's word for her if there is one, else the
/// server's setting (the mount vaults design, §9).</summary>
public sealed class MountPolicy(IMongoDatabase db, IOptions<KumbuOptions> options)
{
    public async Task<bool> AllowedAsync(string userId, string kind, CancellationToken ct)
    {
        var user = await db.GetCollection<UserDocument>("users").Find(u => u.Id == userId).Project(u => u.Mounts).FirstOrDefaultAsync(ct);
        return Effective(kind, user, options.Value);
    }

    /// <summary>Her override of the kind if she has one, else the server's setting.</summary>
    public static bool Effective(string kind, IReadOnlyDictionary<string, bool>? overrides, KumbuOptions options) =>
        overrides is not null && overrides.TryGetValue(kind, out var allowed) ? allowed : kind switch { VaultKinds.Wikipedia => options.Mounts.Wikipedia, VaultKinds.WebDav => options.Mounts.WebDav, _ => false };
}
