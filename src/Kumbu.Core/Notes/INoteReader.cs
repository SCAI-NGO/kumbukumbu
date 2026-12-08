// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Graph;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

public sealed record Note(VaultPath Path, string Content);

/// <summary>What <c>ls -l</c> shows of a note: its UTF-8 size and when its current version was written; null when the
/// reader can't say. <paramref name="ReadOnly"/>: it is read-only for the caller (ADR 0147).</summary>
public sealed record NoteStamp(VaultPath Path, long Size, DateTime? At, bool ReadOnly = false);

/// <summary>Where a note went with <c>mv</c>; kept for a while, so an old path can say so.</summary>
/// <param name="Changeset">The writer's changeset the move belongs to; null for a restore, or a move recorded before
/// moves carried one.</param>
/// <param name="Ref">The reference sealed beside <paramref name="MovedBy"/>.</param>
public sealed record MoveRecord(VaultPath From, VaultPath To, string MovedBy, DateTime MovedAt, Changeset? Changeset = null, WriterRef? Ref = null);

/// <summary>
/// What the caller is to a vault (collab design §8.6, §10.3): <paramref name="Owner"/>, for a vault shared with the
/// caller, its owner's display name as the caller is shown it (sanitised and quoted), null for her own;
/// <paramref name="Level"/>, her effective level there; <paramref name="Shared"/>, whether others reach it too (her own
/// vault shared with anyone, or one shared with her); <paramref name="ReadOnly"/>, whether it is marked read-only for her
/// (ADR 0147), by its owner or by herself; <paramref name="NotForAi"/>, whether its owner marked it Not for AI (ADR 0144).
/// </summary>
public sealed record VaultInfo(string? Owner, AccessLevel Level, bool Shared, bool ReadOnly = false, bool NotForAi = false);

/// <summary>Read-only access to the notes of the vault tree.</summary>
public interface INoteReader
{
    /// <summary>Returns the note content, or null if no such note exists.</summary>
    Task<string?> ReadAsync(VaultPath path, CancellationToken ct);

    /// <summary>The content of one version of a note (the current one or one in its history), or null.</summary>
    Task<string?> ReadVersionAsync(VaultPath path, string version, CancellationToken ct);

    /// <summary>Returns all notes strictly below <paramref name="dir"/>; the root yields every note.</summary>
    Task<IReadOnlyList<VaultPath>> ListNotesUnderAsync(VaultPath dir, CancellationToken ct);

    /// <summary>Like <see cref="ListNotesUnderAsync"/>, with each note's content, in no particular order.</summary>
    Task<IReadOnlyList<Note>> ReadNotesUnderAsync(VaultPath dir, CancellationToken ct);

    /// <summary>The size and time of the current version of the note at <paramref name="dir"/> and of every note below
    /// it, without handing out their content where the reader can avoid it. The default reads the notes and has no time.</summary>
    async Task<IReadOnlyList<NoteStamp>> ListNoteStampsAsync(VaultPath dir, CancellationToken ct)
    {
        var stamps = new List<NoteStamp>();
        if (!dir.IsRoot && await ReadAsync(dir, ct) is { } own) stamps.Add(new NoteStamp(dir, Encoding.UTF8.GetByteCount(own), null));
        stamps.AddRange((await ReadNotesUnderAsync(dir, ct)).Select(n => new NoteStamp(n.Path, Encoding.UTF8.GetByteCount(n.Content), null)));
        return stamps;
    }

    /// <summary>The names of the vaults the caller can see, empty ones included.</summary>
    Task<IReadOnlyList<string>> ListVaultsAsync(CancellationToken ct);

    /// <summary>The most recent move away from <paramref name="from"/>, or null.</summary>
    Task<MoveRecord?> FindMoveAsync(VaultPath from, CancellationToken ct);

    /// <summary>The moves still on record from or to a path below <paramref name="dir"/> (the root: all).</summary>
    Task<IReadOnlyList<MoveRecord>> ListMovesAsync(VaultPath dir, CancellationToken ct);

    /// <summary>Whether a stored note at this path exists but doesn't open (changed or damaged outside Kumbu²).</summary>
    Task<bool> IsDamagedAsync(VaultPath path, CancellationToken ct);

    /// <summary>How many stored notes don't open, in all vaults (root) or in one vault (its root).
    /// Damaged notes can't be placed in a directory, since their paths are what doesn't open.</summary>
    Task<int> CountDamagedAsync(VaultPath vaultOrRoot, CancellationToken ct);

    /// <summary>The notes and attachments of <paramref name="vault"/> (a vault's root) hidden from the reader by a Not for
    /// AI mark (ADR 0148): the link graph still holds them, so what shows links leaves them out or says <c>[hidden]</c>.</summary>
    Task<IReadOnlySet<VaultPath>> HiddenAsync(VaultPath vault, CancellationToken ct) => Task.FromResult<IReadOnlySet<VaultPath>>(new HashSet<VaultPath>());

    /// <summary>Whether a file hidden from the reader (<see cref="HiddenAsync"/>) is at <paramref name="path"/> or below it:
    /// what moves or removes a folder, or takes a place, checks it, since the lists it goes by leave such files out.</summary>
    async Task<bool> HidesAnyAsync(VaultPath path, CancellationToken ct)
    {
        if (path.Segments.Count < 2) return false;
        var hidden = await HiddenAsync(VaultPath.Root.Child(path.Segments[0]), ct);
        return hidden.Any(h => h == path || h.Value.StartsWith(path.Value + "/", StringComparison.Ordinal));
    }

    /// <summary>The resolved links of <paramref name="vault"/> (a vault's root), over its notes and attachments as the
    /// reader has them: the one truth of where links lead (graph backend spec §9).</summary>
    async Task<LinkGraph> GraphAsync(VaultPath vault, CancellationToken ct)
    {
        var notes = await ReadNotesUnderAsync(vault, ct);
        return LinkGraph.Build(
            vault.Segments[0], notes.ToDictionary(n => n.Path, n => LinkExtract.Of(n.Path, n.Content)),
            await StoreAttachments.PathsUnderAsync(this, vault, ct) ?? []);
    }

    /// <summary>What the caller is to <paramref name="vault"/> (named as the store names it to her); null if the store
    /// doesn't say (an own vault nobody else reaches), or there is no such vault.</summary>
    Task<VaultInfo?> VaultInfoAsync(string vault, CancellationToken ct) => Task.FromResult<VaultInfo?>(null);

    /// <summary>The caller's name for her vault marked as the vault Skills; null if she has none, or the store doesn't say.</summary>
    Task<string?> SkillsVaultAsync(CancellationToken ct) => Task.FromResult<string?>(null);

    /// <summary>How many vaults exist that the caller's credential doesn't open. Only meaningful while the dev
    /// token is the only credential; with per-user keys (step 8) this would tell one user about another's vaults.</summary>
    Task<int> CountLockedVaultsAsync(CancellationToken ct);
}
