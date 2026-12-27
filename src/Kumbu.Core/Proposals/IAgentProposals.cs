// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Proposals;

/// <summary>One of an agent's own proposals as <c>untrusted ls</c> shows it (ADR 0171): its notes only while it is open.</summary>
public sealed record ProposalLine(
    string Id, string State, string Vault, int Notes, IReadOnlyList<string> Paths, DateTime CreatedAt, DateTime ExpiresAt);

/// <summary>The agent's own proposals (those of its key or connection), for <c>untrusted</c>: listing them and withdrawing
/// one. Nothing here approves, and nothing reaches another agent's proposals.</summary>
public interface IAgentProposals
{
    /// <summary>False for a caller that is not an agent (a person's session in the console, a device): it has no proposals.</summary>
    bool IsAgent { get; }

    Task<IReadOnlyList<ProposalLine>> ListAsync(CancellationToken ct);

    /// <summary>Withdraws one of the agent's open proposals; false if it has none of that id open.</summary>
    Task<bool> WithdrawAsync(string id, CancellationToken ct);
}
