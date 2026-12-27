// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Server.Sharing;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Vaults;

/// <summary>
/// A person's trust in a vault's audience for her agents (ADR 0171, collection <c>agent_trust</c>): the vault's
/// memberships and invitations that were neither revoked nor left when she gave it, each as <c>{id}:{status}</c>. It
/// holds while every current one is among them, so an invitation accepted since is a change too.
/// </summary>
[BsonIgnoreExtraElements]
public sealed class AgentTrustDocument
{
    /// <summary><c>{vault}:{user}</c>: one trust per person and vault.</summary>
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("audience")]
    public List<string> Audience { get; set; } = [];

    [BsonElement("at")]
    public DateTime At { get; set; }
}

/// <summary>A vault whose owner forbids trusted shares (collection <c>agent_trust_forbidden</c>, ADR 0171): its id alone.</summary>
[BsonIgnoreExtraElements]
public sealed class AgentTrustForbiddenDocument
{
    [BsonId]
    public string Vault { get; set; } = "";
}

/// <summary>A person's trust in a vault as her Agents tab shows it: whether its owner allows trust, whether she gives it
/// and it holds, whether she gave it and someone joined since (<paramref name="FellBack"/>), and how many others read the
/// vault now (active memberships, without her own; open invitations are not told).</summary>
public sealed record AgentTrustState(bool Shared, bool Trustable, bool Trusted, bool FellBack, int Others);

public sealed partial class VaultCatalog
{
    internal const string AgentTrustCollection = "agent_trust";
    internal const string AgentTrustForbiddenCollection = "agent_trust_forbidden";

    private IMongoCollection<AgentTrustDocument> AgentTrust => db.GetCollection<AgentTrustDocument>(AgentTrustCollection);

    private IMongoCollection<AgentTrustForbiddenDocument> AgentTrustForbidden => db.GetCollection<AgentTrustForbiddenDocument>(AgentTrustForbiddenCollection);

    /// <summary>For a vault's deletion, in its transaction: every trust in it and its owner's "no" go with it.</summary>
    internal static async Task DeleteAgentTrustOfVaultsInAsync(IMongoDatabase db, IClientSessionHandle s, IReadOnlyCollection<string> vaultIds, CancellationToken ct)
    {
        await db.GetCollection<AgentTrustDocument>(AgentTrustCollection).DeleteManyAsync(s, Builders<AgentTrustDocument>.Filter.In(d => d.Vault, vaultIds), cancellationToken: ct);
        await db.GetCollection<AgentTrustForbiddenDocument>(AgentTrustForbiddenCollection)
            .DeleteManyAsync(s, Builders<AgentTrustForbiddenDocument>.Filter.In(d => d.Vault, vaultIds), cancellationToken: ct);
    }

    /// <summary>For an account's deletion, in its transaction: her trust in every vault goes, so nothing names her.</summary>
    internal static Task DeleteAgentTrustOfUserInAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct) =>
        db.GetCollection<AgentTrustDocument>(AgentTrustCollection).DeleteManyAsync(s, Builders<AgentTrustDocument>.Filter.Eq(d => d.User, userId), cancellationToken: ct);

    /// <summary>The person a credential's access to a vault acts for: its owner, or the member of its membership.</summary>
    internal static string? PersonOf(VaultAccess access) => access.Membership is { } membership ? membership.Member : access.Vault.Owner;

    /// <summary>The current audience of each vault: its memberships and invitations that are neither revoked nor left, as
    /// <c>{id}:{status}</c>.</summary>
    private async Task<Dictionary<string, HashSet<string>>> AudiencesAsync(IReadOnlyCollection<string> vaultIds, CancellationToken ct)
    {
        var f = Builders<MembershipDocument>.Filter;
        var docs = await db.GetCollection<MembershipDocument>(Memberships.CollectionName)
            .Find(f.In(m => m.Vault, vaultIds) & f.Nin(m => m.Status, [MembershipStatus.Revoked, MembershipStatus.Left]))
            .Project(m => new { m.Vault, m.Id, m.Status })
            .ToListAsync(ct);
        return docs.GroupBy(d => d.Vault, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Select(d => $"{d.Id}:{d.Status}").ToHashSet(StringComparer.Ordinal), StringComparer.Ordinal);
    }

    /// <summary>Whether an agent's credential with a right on the vault opens it: a drive only while its owner lets her agents
    /// read it (ADR 0227).</summary>
    internal static bool OpenToAgents(VaultAccess access) => access.Vault.Kind != VaultKinds.WebDav || access.Vault.Drive is { AgentsRead: true };

    /// <summary>
    /// An agent's vaults as it may write them (ADR 0171): the vault Skills, and every shared vault whose person has no
    /// trust there that holds, open with <see cref="Refusals.NeedsApproval"/> as their read-only code, so every write path
    /// refuses before it touches the store. A code already there (a deactivated owner, a read-only mark) stays.
    /// </summary>
    internal async Task<IReadOnlyList<VaultAccess>> GuardForAgentAsync(IReadOnlyList<VaultAccess> opened, CancellationToken ct)
    {
        if (opened.Count == 0) return opened;
        var ids = opened.Select(a => a.Id).Distinct(StringComparer.Ordinal).ToList();
        var audiences = await AudiencesAsync(ids, ct);
        var forbidden = (await AgentTrustForbidden.Find(Builders<AgentTrustForbiddenDocument>.Filter.In(d => d.Vault, ids)).ToListAsync(ct))
            .Select(d => d.Vault).ToHashSet(StringComparer.Ordinal);
        var trusts = (await AgentTrust.Find(Builders<AgentTrustDocument>.Filter.In(d => d.Vault, ids)).ToListAsync(ct))
            .ToDictionary(d => d.Id, StringComparer.Ordinal);
        // Only where it could write at all: a key that only reads is refused as one, never offered a proposal.
        return [.. opened.Select(a => a with { ByAgent = true, ReadOnlyCode = a.Writable && Guarded(a) ? Refusals.NeedsApproval : a.ReadOnlyCode })];

        bool Guarded(VaultAccess access)
        {
            if (access.Vault.Kind == VaultKinds.Skills) return true;
            if (!audiences.TryGetValue(access.Id, out var audience)) return false;
            return forbidden.Contains(access.Id)
                || PersonOf(access) is not { } person
                || !trusts.TryGetValue($"{access.Id}:{person}", out var trust)
                || !audience.IsSubsetOf(trust.Audience);
        }
    }

    /// <summary>
    /// <paramref name="access"/>, for an agent guarded anew: it is as the request found it, and the vault may have been
    /// shared, or her person's trust taken back, while a long request ran (ADR 0208). For every write, under the vault's gate.
    /// </summary>
    internal async Task<VaultAccess> GuardedNowAsync(VaultAccess access, CancellationToken ct) =>
        access is { ByAgent: true, ReadOnlyCode: null } ? (await GuardForAgentAsync([access], ct))[0] : access;

    /// <summary>The trust of <paramref name="userId"/> in the vault <paramref name="vaultId"/>, as her Agents tab shows it.</summary>
    internal async Task<AgentTrustState> AgentTrustStateAsync(string vaultId, string userId, CancellationToken ct)
    {
        var audience = (await AudiencesAsync([vaultId], ct)).GetValueOrDefault(vaultId) ?? [];
        var trustable = !await AgentTrustForbidden.Find(d => d.Vault == vaultId).AnyAsync(ct);
        var trust = await AgentTrust.Find(d => d.Id == $"{vaultId}:{userId}").FirstOrDefaultAsync(ct);
        var holds = trust is not null && audience.IsSubsetOf(trust.Audience);
        var others = await db.GetCollection<MembershipDocument>(Memberships.CollectionName)
            .CountDocumentsAsync(m => m.Vault == vaultId && m.Member != userId && m.Status == MembershipStatus.Active, cancellationToken: ct);
        return new AgentTrustState(audience.Count > 0, trustable, trustable && holds, trust is not null && !holds, (int)others);
    }

    /// <summary>Gives (recording the vault's current audience) or takes back <paramref name="userId"/>'s trust in the vault.</summary>
    internal async Task SetAgentTrustAsync(string vaultId, string userId, bool trusted, CancellationToken ct)
    {
        var id = $"{vaultId}:{userId}";
        if (!trusted)
        {
            await AgentTrust.DeleteOneAsync(d => d.Id == id, ct);
            return;
        }

        var audience = (await AudiencesAsync([vaultId], ct)).GetValueOrDefault(vaultId) ?? [];
        await AgentTrust.ReplaceOneAsync(
            d => d.Id == id,
            new AgentTrustDocument { Id = id, Vault = vaultId, User = userId, Audience = [.. audience.Order(StringComparer.Ordinal)], At = Now },
            new MongoDB.Driver.ReplaceOptions { IsUpsert = true },
            ct);
    }

    /// <summary>The owner allows trusted shares in her vault, or forbids them: forbidden, no trust given there holds.</summary>
    internal async Task SetAgentTrustableAsync(string vaultId, bool trustable, CancellationToken ct)
    {
        if (trustable)
        {
            await AgentTrustForbidden.DeleteOneAsync(d => d.Vault == vaultId, ct);
            return;
        }

        await AgentTrustForbidden.ReplaceOneAsync(d => d.Vault == vaultId, new AgentTrustForbiddenDocument { Vault = vaultId }, new MongoDB.Driver.ReplaceOptions { IsUpsert = true }, ct);
    }
}
