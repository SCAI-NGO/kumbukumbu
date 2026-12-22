// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Proposals;

/// <summary>One of an agent's own proposals as <c>untrusted ls</c> shows it (ADR 0171): its notes only while it is open;
/// <paramref name="Drive"/>: for one on a drive, what it would do to its one file, also only while it is open (else empty).</summary>
public sealed record ProposalLine(
    string Id, string State, string Vault, int Notes, IReadOnlyList<string> Paths, DateTime CreatedAt, DateTime ExpiresAt, string? Drive = null);

/// <summary>An agent's <c>rm</c> of a drive's file (writing to drives design §5): a proposal, never the removal itself.</summary>
public interface IDriveRemovals
{
    /// <summary>Proposes to delete the file at <paramref name="path"/>; null if that is on no drive, or the caller is no agent.</summary>
    Task<ShellResult?> ProposeAsync(VaultPath path, CancellationToken ct);
}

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
