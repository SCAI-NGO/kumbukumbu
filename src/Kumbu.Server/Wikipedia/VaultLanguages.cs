// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Sharing;
using MongoDB.Driver;

namespace Kumbu.Server.Wikipedia;

/// <summary>
/// The languages an article is stored in (external notes design §4): those of the vault's people, the owner and every
/// accepted member of any role, readers included since they read; an invitation not yet accepted doesn't count. Each
/// person's own ordered list (<see cref="WikipediaLanguagesSetting"/>), English for one who hasn't chosen.
/// </summary>
public sealed class VaultLanguages(IMongoDatabase db, WikipediaLanguagesSetting setting)
{
    /// <summary>The most languages an article keeps: each costs requests to Wikipedia and room in the note.</summary>
    public const int MaxStored = 10;

    private IMongoCollection<MembershipDocument> Memberships { get; } = db.GetCollection<MembershipDocument>(Sharing.Memberships.CollectionName);

    /// <summary>
    /// The union of the people's languages in the order they are stored by: <paramref name="main"/> first, then each
    /// person's first language in turn (the owner first, then the members by the date they joined), then each one's
    /// second, and so on, each language once. Not capped here: the cap counts only the languages an item has
    /// (<see cref="Capped"/>), so a language Wikipedia lacks for it leaves room for the next.
    /// </summary>
    public async Task<IReadOnlyList<string>> ForAsync(string vaultId, string ownerId, string? main, CancellationToken ct)
    {
        var members = await Memberships
            .Find(m => m.Vault == vaultId && m.Status == MembershipStatus.Active && m.Member != null && m.Member != ownerId)
            .SortBy(m => m.AcceptedAt).ThenBy(m => m.CreatedAt).ThenBy(m => m.Id)
            .Project(m => m.Member!).ToListAsync(ct);

        var lists = new List<IReadOnlyList<string>>();
        foreach (var person in members.Prepend(ownerId).Distinct(StringComparer.Ordinal))
        {
            lists.Add(await setting.ReadAsync(person, ct) is { Count: > 0 } chosen ? chosen : ["en"]);
        }

        var order = new List<string>();
        if (main is not null) order.Add(main);
        for (var i = 0; i < lists.Max(l => l.Count); i++)
        {
            foreach (var list in lists.Where(l => i < l.Count)) order.Add(list[i]);
        }

        return [.. order.Distinct(StringComparer.Ordinal)];
    }

    /// <summary>The first <see cref="MaxStored"/> of <paramref name="order"/> that <paramref name="has"/> holds.</summary>
    public static List<string> Capped(IEnumerable<string> order, Func<string, bool> has) => [.. order.Where(has).Take(MaxStored)];
}
