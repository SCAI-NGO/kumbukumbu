// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;

namespace Kumbu.Core.Notes;

/// <summary>Changes to several notes and attachments that are written together or not at all (one transaction).</summary>
public sealed class NoteBatch
{
    /// <summary>A note at <c>Current.Revision</c> becomes <c>Next</c> (same path).</summary>
    public List<(StoredNote Current, StoredNote Next)> Replaces { get; } = [];

    /// <summary>A note at <c>Current.Revision</c> moves to <c>Target.Path</c>, as <c>Target</c> (which may
    /// also carry new content, e.g. rewritten links).</summary>
    public List<(StoredNote Current, StoredNote Target)> Moves { get; } = [];

    /// <summary>A note at <c>Current.Revision</c> goes to the trash.</summary>
    public List<StoredNote> Trashes { get; } = [];

    /// <summary>A new note, where none exists.</summary>
    public List<StoredNote> Creates { get; } = [];

    /// <summary>A trashed note, still in the trash, comes back as <c>Restored</c> with its history (at its path, where
    /// none exists).</summary>
    public List<(TrashedNote Trashed, StoredNote Restored)> Restores { get; } = [];

    /// <summary>An attachment at <c>Current.Revision</c> becomes <c>Next</c> (same path).</summary>
    public List<(StoredAttachment Current, StoredAttachment Next)> AttachmentReplaces { get; } = [];

    /// <summary>An attachment at <c>Current.Revision</c> moves to <c>Target.Path</c>, as <c>Target</c>; recorded in the
    /// moves as a note's move is.</summary>
    public List<(StoredAttachment Current, StoredAttachment Target)> AttachmentMoves { get; } = [];

    /// <summary>An attachment at <c>Current.Revision</c> goes to the trash.</summary>
    public List<StoredAttachment> AttachmentTrashes { get; } = [];

    /// <summary>A new attachment, where none exists.</summary>
    public List<StoredAttachment> AttachmentCreates { get; } = [];

    /// <summary>A trashed attachment, still in the trash, comes back as <c>Restored</c> (at its path, where none
    /// exists).</summary>
    public List<(TrashedAttachment Trashed, StoredAttachment Restored)> AttachmentRestores { get; } = [];

    /// <summary>The writer's changeset, recorded with every move and trashed note or attachment of the batch. A restored
    /// note or attachment carries its own.</summary>
    public Changeset? Changeset { get; init; }

    /// <summary>The batch of a move (<c>mv</c>, WebDAV's <c>MOVE</c>, <see cref="NoteMover"/>): its replaces are the links it
    /// rewrites, and what it trashes is what the move replaces; or the links mended after a move into another vault (<see cref="TreeWriter.MoveAcrossAsync"/>). It adds no data of its own, so the storage quota lets it
    /// pass even when full (WebDAV design §3.10), decided by this kind and not by bytes. Only <see cref="NoteMover"/> and
    /// that mending set it, and a store copies it when it translates a batch's paths; nothing else may, or a content write slips past the quota.</summary>
    public bool IsMove { get; init; }

    /// <summary>The replaces of a move that rewrite links in read-only notes (ADR 0147) or a source's notes (ADR 0176), by
    /// path, and the moves of a source's notes that rewrite their own links, by target: the system's upkeep, which the
    /// store lets pass where it refuses every other write to them. Only <see cref="NoteMover"/> and <see cref="TreeWriter"/> add to it, and a store
    /// copies it when it translates a batch's paths.</summary>
    public HashSet<Paths.VaultPath> LinkRewrites { get; } = [];

    /// <summary>The creates that copy a source's note (ADR 0176) into another vault, by path, each with the path of the
    /// note it copies: the store keeps the copy's source only where that note, as stored now and readable by the caller,
    /// has the same text and source. Any other create by anyone but the source starts without one. Only
    /// <see cref="TreeWriter"/> adds to it, and a store copies it when it translates a batch's paths.</summary>
    public Dictionary<Paths.VaultPath, Paths.VaultPath> SourceCopies { get; } = [];

    /// <summary>The creates that take the place of a note or attachment moved here from another vault that is Not for AI for the
    /// caller (ADR 0148), by path: the store marks them so for her, as a mark travels with a move; any other create starts
    /// unmarked. And what the batch trashes of such a move that was taken back. Only <see cref="TreeWriter"/>, and the two writers where their caller says so (a skill's move), add to it, and a store copies it when it translates a batch's paths.</summary>
    public HashSet<Paths.VaultPath> NotForAi { get; } = [];

    /// <summary>The creates that put a file back where the client had it, as a device does whose own change met a removal
    /// or a move elsewhere: the store marks them Not for AI as the file was (ADR 0225).</summary>
    public HashSet<Paths.VaultPath> Again { get; } = [];

    /// <summary>The checkpoint, by its name, that the content at <see cref="FromCheckpoint"/> comes from: the store adds the
    /// marks Not for AI it holds of each (ADR 0153), and refuses the batch if it is gone.</summary>
    public string? Checkpoint { get; init; }

    /// <summary>The paths created, replaced or moved to that get their content from <see cref="Checkpoint"/>.</summary>
    public HashSet<Paths.VaultPath> FromCheckpoint { get; } = [];

    /// <summary>Whether what is created or moved to where the batch trashes a file takes that file's place, as a <c>PUT</c>
    /// would, and so has its marks, too (WebDAV's <c>Overwrite: T</c>).</summary>
    public bool Overwrites { get; init; }

    /// <summary>Whether the batch writes content, and so passes the storage quota: a note or attachment created,
    /// replaced or restored. A move's link rewrites aren't (<see cref="IsMove"/>); trashes and moves never are.</summary>
    public bool AddsData =>
        Creates.Count > 0 || Restores.Count > 0 || AttachmentCreates.Count > 0 || AttachmentRestores.Count > 0 || (!IsMove && (Replaces.Count > 0 || AttachmentReplaces.Count > 0));

    public bool HasAttachments =>
        AttachmentReplaces.Count > 0 || AttachmentMoves.Count > 0 || AttachmentTrashes.Count > 0 || AttachmentCreates.Count > 0 || AttachmentRestores.Count > 0;

    public bool IsEmpty => Replaces.Count == 0 && Moves.Count == 0 && Trashes.Count == 0 && Creates.Count == 0 && Restores.Count == 0 && !HasAttachments;

    /// <summary>Every path the batch writes.</summary>
    public IEnumerable<Paths.VaultPath> Paths =>
        Replaces.Select(r => r.Current.Path)
            .Concat(Moves.SelectMany(m => new[] { m.Current.Path, m.Target.Path }))
            .Concat(Trashes.Select(t => t.Path))
            .Concat(Creates.Select(c => c.Path))
            .Concat(Restores.Select(r => r.Restored.Path))
            .Concat(AttachmentReplaces.Select(r => r.Current.Path))
            .Concat(AttachmentMoves.SelectMany(m => new[] { m.Current.Path, m.Target.Path }))
            .Concat(AttachmentTrashes.Select(t => t.Path))
            .Concat(AttachmentCreates.Select(c => c.Path))
            .Concat(AttachmentRestores.Select(r => r.Restored.Path))
            .Distinct();
}
