// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Proposals;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Vaults;
using MongoDB.Bson;

namespace Kumbu.Server.Proposals;

/// <summary><c>sh untrusted</c>'s view of the agent's own proposals: those of its key or connection, on this request (ADR 0171).</summary>
public sealed class ShellProposals(RequestCaller caller, Proposals proposals) : IAgentProposals
{
    private string? Credential => caller.IsAgent ? AgentProposals.CredentialOf(caller) : null;

    public bool IsAgent => Credential is not null;

    public async Task<IReadOnlyList<ProposalLine>> ListAsync(CancellationToken ct)
    {
        if (Credential is not { } credential) return [];
        var opened = await caller.OpenVaultsAsync(ct);
        var lines = new List<ProposalLine>();
        foreach (var doc in await proposals.OfCredentialAsync(credential, ct))
        {
            // A vault the agent no longer opens is named by nothing it could read.
            if (opened.FirstOrDefault(a => a.Id == doc.Vault) is not { } access) continue;
            var content = doc.State == ProposalStates.Open && doc.Blob is not null ? Proposals.Open(access.Vault, doc) : null;
            var paths = content is null ? [] : ProposalApi.Paths(content).Select(p => access.ToCaller(AgentProposals.ParsePath(p)).Value).ToList();
            var drive = access.Vault.Kind != VaultKinds.WebDav ? null
                : content?.Drive?.Action switch { DriveAction.Create => "new file", DriveAction.Replace => "change of a file", DriveAction.Delete => "removal of a file", _ => "" };
            lines.Add(new ProposalLine(doc.Id.ToString(), doc.State, access.Name, doc.Notes, paths, doc.CreatedAt, doc.ExpiresAt, drive));
        }

        return lines;
    }

    public async Task<bool> WithdrawAsync(string id, CancellationToken ct) =>
        Credential is { } credential && ObjectId.TryParse(id, out var oid) && await proposals.DecideAsync(oid, ProposalStates.Withdrawn, ct, credential: credential);
}
