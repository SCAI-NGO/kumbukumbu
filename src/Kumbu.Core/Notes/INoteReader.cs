// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Graph;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

public sealed record Note(VaultPath Path, string Content);

/// <summary>What <c>ls -l</c> shows of a note: its UTF-8 size and when its current version was written; null when the
/// reader can't say. <paramref name="ReadOnly"/>, <paramref name="NotForAi"/>: its marks as the caller sees them (ADR
/// 0147, 0148).</summary>
public sealed record NoteStamp(VaultPath Path, long Size, DateTime? At, ReadOnlySeen ReadOnly = default, ReadOnlySeen NotForAi = default);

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
/// (ADR 0147), by its owner or by herself; <paramref name="NotForAi"/>, whether its owner marked it Not for AI (ADR 0144);
/// <paramref name="NeedsApproval"/>, whether an agent's changes there wait for its person's approval (ADR 0171);
/// <paramref name="Adult"/>, whether its owner marked it adult (ADR 0186);
/// <paramref name="Drive"/>, whether it is a drive, whose files are read live from its server and never leave it (the
/// WebDAV drives design §6.4, §7); for a drive, <paramref name="DriveHost"/>, the server it reads from, and
/// <paramref name="DrivePicks"/>, the folders picked, as server paths (<c>/Notes</c>, <c>/</c> for all), which are its
/// paths below the drive's name (§6.2); <paramref name="DriveTakesChanges"/>, whether its owner and the server allow
/// changes there (writing to drives design §6).
/// </summary>
public sealed record VaultInfo(
    string? Owner, AccessLevel Level, bool Shared, bool ReadOnly = false, bool NotForAi = false, bool NeedsApproval = false, bool Adult = false,
    bool Drive = false, string? DriveHost = null, IReadOnlyList<string>? DrivePicks = null, bool DriveTakesChanges = false);

/// <summary>
/// What <c>ls -l</c> shows of the caller's rights to a vault (ADR 0166). <paramref name="Owner"/>, <paramref name="Group"/>:
/// the names of its owner and its group as the caller is shown them (sanitised and quoted). <paramref name="IsOwner"/>:
/// the caller is the owner or acts for her, so the owner's triplet is hers. <paramref name="OwnerWrites"/>: the owner's
/// triplet holds <c>w</c>: for the owner her own effective right, her key's included; for a member the owner's, without
/// <c>w</c> under the owner's read-only mark or while the owner is gone. <paramref name="GroupLevel"/>: the group's
/// triplet, null for <c>---</c>: for a member her effective level, down to <c>Read</c> under a mark that binds her; for
/// the owner the highest level an active member has. <paramref name="Role"/>: the caller's role (<c>Owner</c> for the
/// owner); <paramref name="Key"/>: her key's or connection's right where it cuts that role. <paramref name="Inactive"/>:
/// <see cref="Refusals.OwnerInactive"/> or <see cref="Refusals.Closing"/>. <paramref name="ReadOnly"/>,
/// <paramref name="NotForAi"/>: the vault's marks as the caller sees them. <paramref name="Person"/>: a mark of her own
/// reads "by you"; to an agent, "by the user". <paramref name="NeedsApproval"/>: an agent's changes there wait for its
/// person's approval (ADR 0171). <paramref name="Adult"/>: its owner marked it adult (ADR 0186).
/// </summary>
public sealed record VaultRights(
    string Owner, string Group, bool IsOwner, bool OwnerWrites, AccessLevel? GroupLevel, AccessLevel Role, AccessLevel? Key = null,
    string? Inactive = null, ReadOnlySeen ReadOnly = default, ReadOnlySeen NotForAi = default, bool Person = true, bool NeedsApproval = false, bool Adult = false);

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

    /// <summary>The ids of the vaults the caller can open, by the caller's names for them (links across vaults design §1): what
    /// a web address names a vault by. A vault being re-encrypted isn't among them; none if the reader doesn't know ids.</summary>
    Task<IReadOnlyDictionary<string, string>> VaultIdsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyDictionary<string, string>>(new Dictionary<string, string>());

    /// <summary>The notes of <paramref name="vault"/> that have moved, within it or from another vault, with <see cref="StoredNote.Travels"/>;
    /// one hidden from the reader included (<see cref="HiddenAsync"/>). None if the reader keeps no such record. For mending links, never
    /// for what the caller is shown.</summary>
    Task<IReadOnlyDictionary<VaultPath, Travels>> TravelsAsync(string vault, CancellationToken ct) =>
        Task.FromResult<IReadOnlyDictionary<VaultPath, Travels>>(new Dictionary<VaultPath, Travels>());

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
    /// what moves or removes a folder, or takes a place, checks it, since the lists it goes by leave such files out. The
    /// server's store throws its refusal instead where only external notes a client doesn't show are there (ADR 0190).</summary>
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

    /// <summary>The caller's rights to <paramref name="vault"/> for <c>ls -l</c>; null if the reader can't say.</summary>
    Task<VaultRights?> VaultRightsAsync(string vault, CancellationToken ct) => Task.FromResult<VaultRights?>(null);

    /// <summary>The caller's name for her vault marked as the vault Skills; null if she has none, or the store doesn't say.</summary>
    Task<string?> SkillsVaultAsync(CancellationToken ct) => Task.FromResult<string?>(null);

    /// <summary>How many vaults exist that the caller's credential doesn't open. Only meaningful while the dev
    /// token is the only credential; with per-user keys (step 8) this would tell one user about another's vaults.</summary>
    Task<int> CountLockedVaultsAsync(CancellationToken ct);
}
