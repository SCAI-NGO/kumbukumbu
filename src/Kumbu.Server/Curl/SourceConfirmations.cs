// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Server.Accounts;
using MongoDB.Driver;

namespace Kumbu.Server.Curl;

/// <summary>
/// The versions of named sources another user wrote that a person confirmed (audit 0.8.0, D5): such a source runs with her
/// sites and keys only once she has seen, in the app, what it fetches where, and said yes. A version is the source's
/// <see cref="Kumbu.Core.Curl.ListedSource.Digest"/> (its path and text); kept on her user document as a keyed hash
/// under her key from the curl key, so the database names no note, and at most <see cref="MaxKept"/>, the oldest dropped.
/// </summary>
public sealed class SourceConfirmations(IMongoDatabase db, CurlKey key)
{
    public const int MaxKept = 200;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    public async Task<bool> IsConfirmedAsync(string userId, string digest, CancellationToken ct) =>
        await Users.Find(u => u.Id == userId && u.FetchConfirmed!.Contains(Keyed(userId, digest))).AnyAsync(ct);

    public async Task ConfirmAsync(string userId, string digest, CancellationToken ct)
    {
        var keyed = Keyed(userId, digest);
        var u = Builders<UserDocument>.Update;
        // Pulled first, so one confirmed again moves to the end and isn't the next to go.
        await Users.UpdateOneAsync(x => x.Id == userId, u.Pull(x => x.FetchConfirmed, keyed), cancellationToken: ct);
        await Users.UpdateOneAsync(x => x.Id == userId, u.PushEach(x => x.FetchConfirmed, [keyed], slice: -MaxKept), cancellationToken: ct);
    }

    private string Keyed(string userId, string digest) =>
        Convert.ToHexStringLower(HMACSHA256.HashData(key.ForConfirmations(userId), Encoding.UTF8.GetBytes(digest)));
}
