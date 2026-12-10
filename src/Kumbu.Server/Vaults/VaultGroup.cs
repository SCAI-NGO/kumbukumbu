// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;

namespace Kumbu.Server.Vaults;

/// <summary>What a vault's group is (ADR 0166): in 1.1.0 only a user's private group; 2.0.0 adds an organisation's.</summary>
public enum VaultGroupKind
{
    User,
}

/// <summary>
/// A vault's group, as <c>ls -l</c> shows it (ADR 0166): never stored, derived here alone, a reference (kind and id) that
/// becomes a name only when printed, and never compared by name. The group's members are read here too, so 2.0.0's
/// groups of users change this record, not <c>ls</c>.
/// </summary>
internal sealed record VaultGroup(VaultGroupKind Kind, string? Id)
{
    /// <summary>The group of <paramref name="vault"/>: its owner's private group, as Linux gives every user one; null id for
    /// a vault without an owner, the dev token's.</summary>
    internal static VaultGroup Of(UnlockedVault vault) => new(VaultGroupKind.User, vault.Owner);

    /// <summary>The group's name as the caller is shown it: the user's display name, sanitised and quoted, as a vault's
    /// owner is named (<see cref="Api.WriterLabels.Owner"/>).</summary>
    internal async Task<string> NameAsync(VaultCatalog catalog, CancellationToken ct) =>
        Api.WriterLabels.Owner(Id is null ? null : await catalog.DisplayNameAsync(Id, ct));

    /// <summary>The most the group's members may do in <paramref name="vaultId"/>: for a user's group, the highest role of
    /// the vault's active memberships; null while nobody has one (an invitation not yet taken gives nothing).</summary>
    internal Task<AccessLevel?> HighestLevelAsync(VaultCatalog catalog, string vaultId, CancellationToken ct) =>
        catalog.HighestMemberLevelAsync(vaultId, ct);
}
