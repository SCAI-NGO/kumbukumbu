// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Accounts;
using MongoDB.Driver;

namespace Kumbu.Server.Wikipedia;

/// <summary>Her Wikipedia languages, in her order (mount vaults design §4.2): account-wide, on her user document in the
/// clear, as her time zone is.</summary>
public sealed class WikipediaLanguagesSetting(IMongoDatabase db)
{
    /// <summary>The most languages she keeps: each is a request per article on every update.</summary>
    public const int MaxLanguages = 20;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>Her languages as stored; null while she hasn't chosen, or for a user who is gone.</summary>
    public async Task<IReadOnlyList<string>?> ReadAsync(string userId, CancellationToken ct) =>
        await Users.Find(u => u.Id == userId).Project(u => u.WikipediaLanguages).FirstOrDefaultAsync(ct);

    /// <summary>Keeps 1 to <see cref="MaxLanguages"/> known codes, each once, in the order given.</summary>
    public async Task SetAsync(string userId, IReadOnlyList<string> codes, CancellationToken ct)
    {
        if (codes.Count is 0 or > MaxLanguages || codes.Distinct(StringComparer.Ordinal).Count() != codes.Count || !codes.All(WikipediaLanguages.IsKnown))
        {
            throw new ArgumentException($"Give 1 to {MaxLanguages} Wikipedia languages, each once.", nameof(codes));
        }

        var written = await Users.UpdateOneAsync(u => u.Id == userId, Builders<UserDocument>.Update.Set(u => u.WikipediaLanguages, codes.ToArray()), cancellationToken: ct);
        if (written.MatchedCount == 0) throw new CredentialsChangedException();
    }
}
