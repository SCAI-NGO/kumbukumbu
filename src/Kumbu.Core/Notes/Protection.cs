// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Notes;

/// <summary>
/// The protection marks of a vault, note or attachment, as they are sealed. Read-only (ADR 0147):
/// <paramref name="ReadOnly"/>, the owner's mark, which holds for everyone; <paramref name="ReadOnlyBy"/>, the membership
/// ids of the members who marked it for themselves and their agents. Not for AI on a file (ADR 0148):
/// <paramref name="NotForAi"/>, the owner's mark, which hides it from every agent; <paramref name="NotForAiBy"/>, the
/// members who hid it from their own. The marks add up.
/// </summary>
public sealed record Protection(bool ReadOnly = false, IReadOnlyList<string>? ReadOnlyBy = null, bool NotForAi = false, IReadOnlyList<string>? NotForAiBy = null)
{
    public static readonly Protection None = new();

    public bool IsEmpty => !ReadOnly && (ReadOnlyBy is null || ReadOnlyBy.Count == 0) && !NotForAi && (NotForAiBy is null || NotForAiBy.Count == 0);

    /// <summary>The Not for AI marks as the owner (<paramref name="membership"/> null) or a member sees them.</summary>
    public ReadOnlySeen NotForAiSeenBy(string? membership) => membership is null
        ? new(Mine: NotForAi, Owner: false)
        : new(Mine: NotForAiBy?.Contains(membership, StringComparer.Ordinal) == true, Owner: NotForAi);

    /// <summary>Whether the file is hidden from the agents of the owner (<paramref name="membership"/> null) or of that
    /// member: the owner's mark hides it from every agent, a member's from her own.</summary>
    public bool HiddenFrom(string? membership) => NotForAi || (membership is not null && NotForAiBy?.Contains(membership, StringComparer.Ordinal) == true);

    /// <summary>The marks with the caller's own Not for AI mark set or cleared; none stored as null.</summary>
    public Protection? WithNotForAi(string? membership, bool notForAi)
    {
        var next = membership is null
            ? this with { NotForAi = notForAi }
            : this with { NotForAiBy = Toggled(NotForAiBy, membership, notForAi) };
        return next.IsEmpty ? null : next;
    }

    /// <summary>The marks Not for AI alone; null without one.</summary>
    public Protection? NotForAiOnly => NotForAi || NotForAiBy is { Count: > 0 } ? new(NotForAi: NotForAi, NotForAiBy: NotForAiBy) : null;

    /// <summary>The marks of both, as they add up.</summary>
    public static Protection? Both(Protection? a, Protection? b) => a is null ? b : b is null ? a : new(
        a.ReadOnly || b.ReadOnly, Union(a.ReadOnlyBy, b.ReadOnlyBy), a.NotForAi || b.NotForAi, Union(a.NotForAiBy, b.NotForAiBy));

    private static IReadOnlyList<string>? Union(IReadOnlyList<string>? a, IReadOnlyList<string>? b) =>
        a is null ? b : b is null ? a : [.. a.Concat(b).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)];

    private static IReadOnlyList<string> Toggled(IReadOnlyList<string>? marks, string membership, bool on) => on
        ? [.. (marks ?? []).Append(membership).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)]
        : [.. (marks ?? []).Where(m => !string.Equals(m, membership, StringComparison.Ordinal))];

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
            : this with { ReadOnlyBy = Toggled(ReadOnlyBy, membership, readOnly) };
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
