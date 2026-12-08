// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Notes;

/// <summary>
/// The read-only marks of a vault, note or attachment (ADR 0147), as they are sealed: <paramref name="ReadOnly"/>, the
/// owner's mark, which holds for everyone; <paramref name="ReadOnlyBy"/>, the membership ids of the members who marked it
/// for themselves and their agents. The marks add up.
/// </summary>
public sealed record Protection(bool ReadOnly = false, IReadOnlyList<string>? ReadOnlyBy = null)
{
    public static readonly Protection None = new();

    public bool IsEmpty => !ReadOnly && (ReadOnlyBy is null || ReadOnlyBy.Count == 0);

    /// <summary>How the marks read for a caller who is the owner (<paramref name="membership"/> null) or the member of
    /// that membership.</summary>
    public ReadOnlySeen SeenBy(string? membership) => membership is null
        ? new(Mine: ReadOnly, Owner: false)
        : new(Mine: ReadOnlyBy?.Contains(membership, StringComparer.Ordinal) == true, Owner: ReadOnly);

    /// <summary>The marks with the caller's own mark set or cleared: the owner's for the owner, hers for a member; none
    /// stored as null.</summary>
    public Protection? With(string? membership, bool readOnly)
    {
        var next = membership is null
            ? this with { ReadOnly = readOnly }
            : this with
            {
                ReadOnlyBy = readOnly
                    ? [.. (ReadOnlyBy ?? []).Append(membership).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)]
                    : [.. (ReadOnlyBy ?? []).Where(m => !string.Equals(m, membership, StringComparison.Ordinal))],
            };
        return next.IsEmpty ? null : next;
    }
}

/// <summary>
/// The read-only marks of a file as one caller sees them (ADR 0147): <paramref name="Mine"/>, her own (the owner's mark,
/// for the owner); <paramref name="Owner"/>, the owner's mark, for a member, which she can't clear;
/// <paramref name="Vault"/>, the vault is read-only for her, which covers the file whatever its own marks.
/// </summary>
public readonly record struct ReadOnlySeen(bool Mine, bool Owner, bool Vault = false)
{
    /// <summary>The file is read-only for her, by its own marks or its vault's.</summary>
    public bool Any => Mine || Owner || Vault;
}
