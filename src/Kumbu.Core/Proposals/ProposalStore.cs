// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Proposals;

/// <summary>
/// One note of a proposal (ADR 0171): the state the agent based its change on (<paramref name="BaseVersion"/> and
/// <paramref name="BaseContent"/>, both null for a note it creates) and the text it wants, with its message.
/// </summary>
public sealed record ProposedNote(VaultPath Path, string? BaseVersion, string? BaseContent, string Content, string? Message);

/// <summary>A drive's file as its server has it now; no note: there is none of that name.</summary>
public sealed record DriveFileSeen(VaultPath Path, StoredNote? Note);

/// <summary>
/// The store an agent's <c>write</c> or <c>edit</c> runs against when its change becomes a proposal (ADR 0171): it reads
/// through to the vault, with the notes the proposal already holds in their proposed state, and keeps every note it is
/// asked to create or replace in the proposal instead of the vault. Every other change throws: only a note's write
/// becomes a proposal, and nothing else may reach the vault past the approval.
/// <paramref name="file"/>: for a drive, its file as it was asked for this change, in place of what the store would read there; the
/// store's refusal of a drive is lifted then, as the change goes nowhere near it.
/// </summary>
public sealed class ProposalStore(INoteStore inner, IEnumerable<ProposedNote> proposed, DriveFileSeen? file = null) : INoteStore
{
    private readonly List<ProposedNote> _notes = [.. proposed];

    /// <summary>The proposal's notes in the order first written, with this run's changes.</summary>
    public IReadOnlyList<ProposedNote> Notes => _notes;

    /// <summary>Whether this run added to the proposal.</summary>
    public bool Changed { get; private set; }

    private int IndexOf(VaultPath path) => _notes.FindIndex(n => n.Path == path);

    private async Task<StoredNote?> StoredAsync(VaultPath path, CancellationToken ct) => path == file?.Path ? file.Note : await inner.GetAsync(path, ct);

    /// <summary>A proposed note as the writer sees it: the stored note it changes with the proposed text, or a new one.</summary>
    private async Task<StoredNote?> OverlaidAsync(VaultPath path, StoredNote? stored, CancellationToken ct)
    {
        var at = IndexOf(path);
        if (at < 0) return stored;
        var note = _notes[at];
        stored ??= await StoredAsync(path, ct);
        return stored is null
            ? new StoredNote(path, note.Content, 1, "", DateTime.UnixEpoch, [])
            : stored with { Content = note.Content, Revision = stored.Revision + 1 };
    }

    public async Task<StoredNote?> GetAsync(VaultPath path, CancellationToken ct) => await OverlaidAsync(path, await StoredAsync(path, ct), ct);

    public async Task<string?> ReadAsync(VaultPath path, CancellationToken ct) =>
        IndexOf(path) is var at and >= 0 ? _notes[at].Content : path == file?.Path ? file.Note?.Content : await inner.ReadAsync(path, ct);

    public Task<bool> TryCreateAsync(StoredNote note, CancellationToken ct)
    {
        if (IndexOf(note.Path) >= 0) return Task.FromResult(false);
        _notes.Add(new ProposedNote(note.Path, null, null, note.Content, note.Message));
        Changed = true;
        return Task.FromResult(true);
    }

    public async Task<bool> TryReplaceAsync(StoredNote current, StoredNote next, CancellationToken ct)
    {
        var at = IndexOf(current.Path);
        if (at >= 0)
        {
            // The same note again in this proposal: one diff, from the state first read to the latest text.
            if (_notes[at].Content != current.Content) return false;
            _notes[at] = _notes[at] with { Content = next.Content, Message = next.Message ?? _notes[at].Message };
        }
        else
        {
            var stored = await StoredAsync(current.Path, ct);
            if (stored is null || stored.Version != current.Version) return false;
            _notes.Add(new ProposedNote(current.Path, stored.Version, stored.Content, next.Content, next.Message));
        }

        Changed = true;
        return true;
    }

    private static InvalidOperationException NotProposable() => new("A proposal keeps only the writes of notes (ADR 0171)");

    public Task<IReadOnlyList<VaultPath>> TryCommitAsync(NoteBatch batch, string by, WriterRef byRef, DateTime at, CancellationToken ct) => throw NotProposable();

    public Task<bool> TryTrashAsync(StoredNote current, string deletedBy, WriterRef deletedByRef, DateTime deletedAt, CancellationToken ct) => throw NotProposable();

    public Task<StoredNote?> TryRestoreFromTrashAsync(
        VaultPath path, string? version, string writer, WriterRef reference, DateTime at, Changeset changeset, CancellationToken ct) => throw NotProposable();

    public Task<bool> TryAddCheckpointAsync(Checkpoint checkpoint, IReadOnlyList<Note> notes, CancellationToken ct) => throw NotProposable();

    public Task<bool> TryRemoveCheckpointAsync(string vault, string name, CancellationToken ct) => throw NotProposable();

    // Everything else reads through to the vault.
    public Task<StoredNote?> GetForUpkeepAsync(VaultPath path, CancellationToken ct) => inner.GetForUpkeepAsync(path, ct);

    public Task<VaultPath?> SourceItemAsync(string vault, string type, string item, CancellationToken ct) => inner.SourceItemAsync(vault, type, item, ct);

    public Task<(Changeset Changeset, DateTime LastWrite)?> LatestChangesetAsync(string vault, string changesetKey, CancellationToken ct) =>
        inner.LatestChangesetAsync(vault, changesetKey, ct);

    public Task<IReadOnlyList<TrashedNote>> ListTrashAsync(VaultPath path, CancellationToken ct) => inner.ListTrashAsync(path, ct);

    public Task<IReadOnlyList<Checkpoint>> ListCheckpointsAsync(VaultPath vaultOrRoot, CancellationToken ct) => inner.ListCheckpointsAsync(vaultOrRoot, ct);

    public Task<IReadOnlyList<Note>> ReadCheckpointAsync(Checkpoint checkpoint, CancellationToken ct) => inner.ReadCheckpointAsync(checkpoint, ct);

    public Task<string?> ReadVersionAsync(VaultPath path, string version, CancellationToken ct) => inner.ReadVersionAsync(path, version, ct);

    public Task<IReadOnlyList<VaultPath>> ListNotesUnderAsync(VaultPath dir, CancellationToken ct) => inner.ListNotesUnderAsync(dir, ct);

    public Task<IReadOnlyList<Note>> ReadNotesUnderAsync(VaultPath dir, CancellationToken ct) => inner.ReadNotesUnderAsync(dir, ct);

    public Task<IReadOnlyList<NoteStamp>> ListNoteStampsAsync(VaultPath dir, CancellationToken ct) => inner.ListNoteStampsAsync(dir, ct);

    public Task<IReadOnlyList<string>> ListVaultsAsync(CancellationToken ct) => inner.ListVaultsAsync(ct);

    public Task<IReadOnlyDictionary<string, string>> VaultIdsAsync(CancellationToken ct) => inner.VaultIdsAsync(ct);

    public Task<IReadOnlyDictionary<VaultPath, Travels>> TravelsAsync(string vault, CancellationToken ct) => inner.TravelsAsync(vault, ct);

    public Task<MoveRecord?> FindMoveAsync(VaultPath from, CancellationToken ct) => inner.FindMoveAsync(from, ct);

    public Task<IReadOnlyList<MoveRecord>> ListMovesAsync(VaultPath dir, CancellationToken ct) => inner.ListMovesAsync(dir, ct);

    public Task<bool> IsDamagedAsync(VaultPath path, CancellationToken ct) => inner.IsDamagedAsync(path, ct);

    public Task<int> CountDamagedAsync(VaultPath vaultOrRoot, CancellationToken ct) => inner.CountDamagedAsync(vaultOrRoot, ct);

    public Task<IReadOnlySet<VaultPath>> HiddenAsync(VaultPath vault, CancellationToken ct) => inner.HiddenAsync(vault, ct);

    public Task<bool> HidesAnyAsync(VaultPath path, CancellationToken ct) => inner.HidesAnyAsync(path, ct);

    public Task<Graph.LinkGraph> GraphAsync(VaultPath vault, CancellationToken ct) => inner.GraphAsync(vault, ct);

    // Not shared, to the writer: its answer would say "others can read this note", and nobody reads a proposal.
    public async Task<VaultInfo?> VaultInfoAsync(string vault, CancellationToken ct) => await inner.VaultInfoAsync(vault, ct) is { } info ? info with { Shared = false, Drive = info.Drive && file is null } : null;

    public Task<VaultRights?> VaultRightsAsync(string vault, CancellationToken ct) => inner.VaultRightsAsync(vault, ct);

    public Task<string?> SkillsVaultAsync(CancellationToken ct) => inner.SkillsVaultAsync(ct);

    public Task<int> CountLockedVaultsAsync(CancellationToken ct) => inner.CountLockedVaultsAsync(ct);
}

/// <summary>
/// The caller a proposal's write runs as (ADR 0171): the agent itself, with the one refusal that sent its write here,
/// <see cref="Refusals.NeedsApproval"/>, lifted; every other rule of its level and the vault's marks still holds, and
/// so does its own <see cref="ICaller.Refuse"/>'s rule for skills, whose refusal carries the same code and is lifted too.
/// </summary>
public sealed class ProposingCaller(ICaller agent) : ICaller
{
    public string Writer => agent.Writer;

    public WriterRef Reference => agent.Reference;

    public string WriterIn(string vault) => agent.WriterIn(vault);

    public WriterRef ReferenceIn(string vault) => agent.ReferenceIn(vault);

    public TimeSpan ChangesetIdle => agent.ChangesetIdle;

    public AccessLevel? Level(string vault) => agent.Level(vault);

    public string? ReadOnlyCode(string vault) => agent.ReadOnlyCode(vault) is var code && code == Refusals.NeedsApproval ? null : code;

    public bool CanWrite(string vault) => Level(vault) >= AccessLevel.Write && ReadOnlyCode(vault) is null;

    public string ReadOnlySentence(string vault) => agent.ReadOnlySentence(vault);

    public string StructuralLimit(string vault) => agent.StructuralLimit(vault);

    public ShellResult? Refuse(string command, VaultPath path) => ICaller.RefuseByLevel(this, command, path);
}
