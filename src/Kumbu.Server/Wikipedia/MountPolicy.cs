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
        if (user is not null && user.TryGetValue(kind, out var allowed)) return allowed;
        return kind == VaultKinds.Wikipedia && options.Value.Mounts.Wikipedia;
    }
}
