// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Attachments;

/// <summary>What one version of an attachment is: its format, size, displayed pixel size (images only), version
/// token and the blob holding its bytes.</summary>
/// <param name="Version"><see cref="VersionToken.Of(ReadOnlySpan{byte})"/> of the bytes.</param>
/// <param name="BlobId">The store's id for the bytes (<see cref="IAttachmentStore.PutBlobAsync"/>); identical bytes in a
/// vault share one.</param>
/// <param name="Sha1">SHA-1 of the bytes, lower-case hex, for WebDAV clients (ADR 0098); null for a version written
/// before they were kept. Nothing in Kumbu² decides anything by it.</param>
/// <param name="Md5">MD5 of the bytes, as <paramref name="Sha1"/>.</param>
public sealed record AttachmentState(string MediaType, long Size, int? Width, int? Height, string Version, string BlobId, string? Sha1 = null, string? Md5 = null);

/// <summary>An earlier state of an attachment, who wrote it when, and in which changeset.</summary>
/// <param name="Gap">As <see cref="HistoryEntry.Gap"/>.</param>
public sealed record AttachmentVersion(AttachmentState State, string WrittenBy, DateTime WrittenAt, Changeset? Changeset, WriterRef? Ref = null, bool Gap = false)
    : IEarlierState<AttachmentVersion>
{
    public string? WriterKey => Ref?.ChangesetKey(WrittenBy);

    public bool SameState(AttachmentVersion other) => State.Version == other.State.Version;

    public AttachmentVersion AfterGap() => this with { Gap = true };
}

/// <summary>An attachment's record as stored: small, kept with the notes; the bytes live in blobs.</summary>
/// <param name="Revision">Increases with every write; the store replaces a record only at the revision the writer saw
/// (compare-and-swap), as for <see cref="StoredNote"/>.</param>
/// <param name="History">Earlier states, newest first.</param>
/// <param name="Changeset">The changeset of the current state; null for a state that joins none (a restore).</param>
/// <param name="Ref">The reference sealed beside <paramref name="LastWriter"/>, as for <see cref="StoredNote"/>.</param>
/// <param name="Restored">The current state came back from the trash, as for <see cref="StoredNote"/>.</param>
/// <param name="SourceOf">The note whose source wrote the file (external note images design): it lies in that note's
/// <see cref="SourceFolders.For"/>, only the source changes it, and it goes wherever the note goes. Null for a file of
/// her own.</param>
public sealed record StoredAttachment(
    VaultPath Path,
    AttachmentState Current,
    long Revision,
    string LastWriter,
    DateTime LastWriteAt,
    IReadOnlyList<AttachmentVersion> History,
    Changeset? Changeset,
    WriterRef? Ref = null,
    bool Restored = false,
    Protection? Protection = null,
    VaultPath? SourceOf = null)
{
    public string Version => Current.Version;

    /// <summary>The marks as they read for the caller who was handed this state (ADR 0147); set by the store, never stored.</summary>
    public ReadOnlySeen ReadOnly { get; init; }

    /// <summary>Not stored: the file's Not for AI marks as the caller sees them (ADR 0148), set by the store.</summary>
    public ReadOnlySeen NotForAi { get; init; }
}
