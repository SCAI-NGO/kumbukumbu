// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;

namespace Kumbu.Core.Attachments;

/// <summary>The outcome of an attachment write: the shell result, and the attachment as written or, on a
/// conflict (<see cref="ShellErrorKind.Conflict"/>), as it is now. A record carries no bytes.</summary>
public sealed record WriteResult(ShellResult Result, StoredAttachment? Attachment = null);

/// <summary>A file larger than 15 MB in the store, before its record names it (<see cref="AttachmentWriter.PutLargeAsync"/>):
/// its blob id, its size, and the version token of its bytes.</summary>
public sealed record LargeBlob(string BlobId, long Size, string Version, string? Sha1 = null, string? Md5 = null);

/// <summary>
/// Every change to an attachment goes through here, with the rules of <see cref="NoteWriter"/>: validation, version
/// tokens, history with the writer's changeset, and the trash. Changesets are shared with notes.
/// </summary>
public sealed class AttachmentWriter(INoteStore notes, IAttachmentStore store, TimeProvider time, ICaller caller)
{
    internal const string Upload = "upload";

    public ICaller Caller => caller;

    public DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>The attachment after a write of <paramref name="state"/> in <paramref name="changeset"/>, with the
    /// history rule of <see cref="NoteWriter.Next"/>.</summary>
    public static StoredAttachment Next(
        StoredAttachment current, AttachmentState state, string writer, WriterRef reference, DateTime now, Changeset? changeset = null, bool keepCurrent = false) =>
        current with
        {
            Current = state,
            Revision = current.Revision + 1,
            LastWriter = writer,
            LastWriteAt = now,
            History = NoteWriter.HistoryAfterWrite(
                current.History, new AttachmentVersion(current.Current, current.LastWriter, current.LastWriteAt, current.Changeset, current.Ref),
                current.Changeset, changeset, keepCurrent),
            Changeset = changeset,
            Ref = reference,
            Restored = false,
        };

    /// <summary>An attachment back from the trash, as <see cref="NoteWriter.Restored"/> brings back a note.</summary>
    public static StoredAttachment Restored(StoredAttachment trashed, string writer, WriterRef reference, DateTime now, Changeset? changeset) =>
        Next(trashed, trashed.Current, writer, reference, now, changeset, keepCurrent: true) with { Restored = true };

    /// <summary>
    /// Creates an attachment (no version) or overwrites it (the version the writer last read). The bytes are stored
    /// before the record: if the record then can't be written, the blob is left unreferenced, and the blob sweep
    /// releases it. <paramref name="dimensions"/> are an image's displayed width and height, read by the caller; an
    /// SVG's are read here, from its root (<see cref="SvgImage.Size"/>), as <c>write</c> stores one too.
    /// With <paramref name="notForAi"/>, one created is Not for AI from the start (<see cref="NoteBatch.NotForAi"/>);
    /// with <paramref name="again"/>, it is one put back (<see cref="NoteBatch.Again"/>).
    /// </summary>
    public async Task<WriteResult> WriteAsync(
        string pathText, ReadOnlyMemory<byte> bytes, (int W, int H)? dimensions, string? version, CancellationToken ct, bool notForAi = false, bool again = false)
    {
        var (path, format, skillsVault, refusal) = await PlaceAsync(pathText, ct);
        if (refusal is not null) return refusal;
        if (format is null) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {AttachmentFormat.Problem(path, bytes.Span, skillsVault)}");

        if (bytes.Length > AttachmentFormat.MaxBytes)
        {
            return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {path.Name} is larger than 15 MB, the limit for a file");
        }

        if (AttachmentFormat.Problem(path, bytes.Span, skillsVault) is { } problem) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {problem}");
        if (IsDeclaredTypes(path) && Queries.PropertyTypes.Problem(bytes.Span) is { } types)
            return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)} {types} (query properties set declares a type)");
        if (HomeNote.Is(path) && HomeNote.Problem(bytes.Span) is { } home) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)} {home}");

        var image = format == AttachmentFormat.Svg ? SvgImage.Size(bytes.Span) : format.Kind == AttachmentKind.Image ? dimensions : null;
        return await CommitAsync(path, VersionToken.Of(bytes.Span), version, () => StateAsync(path, format, bytes, image, ct), ct, notForAi, again);
    }

    /// <summary>
    /// A file larger than 15 MB (files spec, decisions 9–12), streamed into the store before its record is written: the
    /// first bytes, <paramref name="head"/>, then the rest of <paramref name="rest"/>, up to the server's bound
    /// (<see cref="FileTooLargeException"/>). Its version token is the one <see cref="VersionToken"/> gives its bytes,
    /// counted as they pass. Then <see cref="WriteLargeAsync"/> writes its record; a blob no record names is the sweep's.
    /// </summary>
    public async Task<LargeBlob> PutLargeAsync(string vault, ReadOnlyMemory<byte> head, Stream rest, long? declaredLength, CancellationToken ct)
    {
        // The head goes to the store as it is: copied, a body read to 15 MB to tell it from a small one would be held twice.
        await using var read = new CountedStream(head, rest);
        var id = await store.PutBlobAsync(vault, head, read, declaredLength, ct);
        return new LargeBlob(id, read.Position, read.Version, read.Sums.Sha1, read.Sums.Md5);
    }

    /// <summary>
    /// The record of a file larger than 15 MB put with <see cref="PutLargeAsync"/>, with <see cref="WriteAsync"/>'s rules
    /// and answers. What is known of its content is its <paramref name="head"/>: a known format's magic bytes are checked
    /// there (<see cref="AttachmentFormat.LargeProblem"/>), and a file of no known format is kept as bytes, unread for
    /// text (decision 3). <paramref name="dimensions"/> as for <see cref="WriteAsync"/>, read from the head.
    /// </summary>
    public async Task<WriteResult> WriteLargeAsync(
        string pathText, LargeBlob blob, ReadOnlyMemory<byte> head, (int W, int H)? dimensions, string? version, CancellationToken ct, bool again = false)
    {
        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(blob.Size, AttachmentFormat.MaxBytes);
        var (path, format, skillsVault, refusal) = await PlaceAsync(pathText, ct);
        if (refusal is not null) return refusal;
        if (IsDeclaredTypes(path)) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)} {Queries.PropertyTypes.TooLarge}");
        if (HomeNote.Is(path)) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)} {HomeNote.TooLarge}");
        if (format is null) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {AttachmentFormat.Problem(path, head.Span, skillsVault)}");
        if (AttachmentFormat.LargeProblem(path, head.Span, skillsVault) is { } problem) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {problem}");

        var image = format.Kind == AttachmentKind.Image ? dimensions : null;
        var state = new AttachmentState(
            format == AttachmentFormat.File ? AttachmentFormat.OctetStream : format.MediaType, blob.Size, image?.W, image?.H, blob.Version, blob.BlobId, blob.Sha1, blob.Md5);
        return await CommitAsync(path, blob.Version, version, () => Task.FromResult(state), ct, again: again);
    }

    /// <summary>
    /// What <see cref="WriteLargeAsync"/> would refuse by the path and the <paramref name="head"/> alone, asked before the
    /// rest of the body is stored: the name, the caller's right, the format, and for a new file the vault and the room
    /// (a folder there, a file above). Null if the bytes may follow; a conflict with the version is the record's to find.
    /// </summary>
    public async Task<WriteResult?> CheckLargeAsync(string pathText, ReadOnlyMemory<byte> head, string? version, CancellationToken ct)
    {
        var (path, format, skillsVault, refusal) = await PlaceAsync(pathText, ct);
        if (refusal is not null) return refusal;
        if (IsDeclaredTypes(path)) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)} {Queries.PropertyTypes.TooLarge}");
        if (HomeNote.Is(path)) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)} {HomeNote.TooLarge}");
        if (format is null) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {AttachmentFormat.Problem(path, head.Span, skillsVault)}");
        if (AttachmentFormat.LargeProblem(path, head.Span, skillsVault) is { } problem) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {problem}");
        return version is null && await store.GetAttachmentAsync(path, ct) is null ? await CheckNewAsync(path, ct) : null;
    }

    /// <summary>Where a write goes and what it may be: the path, its format (null for a note's name) and the caller's name
    /// for the skills vault; or the refusal of a path that isn't one, the caller's right, a marker in a vault's root.</summary>
    private async Task<(VaultPath Path, AttachmentFormat? Format, string? SkillsVault, WriteResult? Refusal)> PlaceAsync(string pathText, CancellationToken ct)
    {
        if (!TryParse(Upload, pathText, out var path, out var error)) return (path, null, null, new WriteResult(error with { Kind = ShellErrorKind.Invalid }));

        if (caller.Refuse(Upload, path) is { } refused) return (path, null, null, new WriteResult(refused with { Kind = ShellErrorKind.Refused }));
        if (await TreeWriter.DriveRefusalAsync(notes, ToolOf(path), path, path, ct) is { } drive) return (path, null, null, new WriteResult(drive));
        if (FolderMarker.Is(path) && path.Segments.Count == 2)
        {
            return (path, null, null, Fail(ShellErrorKind.Invalid, $"mkdir: {Shown(path)}: {FolderMarker.InVaultRoot}"));
        }

        // A skill's folder by the vault's mark, not its name: the store refuses what it doesn't keep by the same rule.
        var skillsVault = await notes.SkillsVaultAsync(ct);
        return (path, AttachmentFormat.ForPath(path, skillsVault), skillsVault, null);
    }

    /// <summary>The record of a checked write, created or overwritten: <paramref name="token"/> is the version its bytes
    /// have, <paramref name="state"/> makes its state once it is known to be written (putting the bytes, for a small one).</summary>
    private async Task<WriteResult> CommitAsync(VaultPath path, string token, string? version, Func<Task<AttachmentState>> state, CancellationToken ct, bool notForAi = false, bool again = false)
    {
        var existing = await store.GetAttachmentAsync(path, ct);
        if (version is null)
        {
            if (existing is not null)
            {
                return Fail(ShellErrorKind.Conflict, $"{ToolOf(path)}: {Shown(path)} already exists (version {existing.Version}); to overwrite it, pass that version", existing);
            }

            if (await CheckNewAsync(path, ct) is { } newError) return newError;
            if (await notes.IsDamagedAsync(path, ct)) return Fail(ShellErrorKind.Conflict, Damage.Message(ToolOf(path), Shown(path)));

            var created = new StoredAttachment(
                path, await state(), 1, caller.WriterIn(path.Segments[0]), Now, [], await ChangesetAsync(path, ct), caller.ReferenceIn(path.Segments[0]));
            var batch = new NoteBatch { AttachmentCreates = { created }, Changeset = created.Changeset };
            if (notForAi) batch.NotForAi.Add(path);
            if (again) batch.Again.Add(path);
            if ((await notes.TryCommitAsync(batch, caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, ct)).Count > 0)
            {
                return await store.GetAttachmentAsync(path, ct) is { } now
                    ? Fail(ShellErrorKind.Conflict, $"{ToolOf(path)}: {Shown(path)} was created by someone else just now; fetch it and try again", now)
                    : Fail(ShellErrorKind.Conflict, $"{ToolOf(path)}: {Shown(path)} could not be created just now; try again");
            }

            return Written($"created {Shown(path)}", created);
        }

        if (existing is null) return await MissingAsync(path, ct);
        if (existing.Version != version) return Conflict(path, version, existing);
        if (existing.Version == token) return Written($"{Shown(path)} is unchanged", existing);

        var next = Next(existing, await state(), caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, await ChangesetAsync(path, ct));
        var replace = new NoteBatch { AttachmentReplaces = { (existing, next) }, Changeset = next.Changeset };
        if ((await notes.TryCommitAsync(replace, caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, ct)).Count > 0)
        {
            return await store.GetAttachmentAsync(path, ct) is { } now ? Conflict(path, version, now) : await MissingAsync(path, ct);
        }

        return Written($"wrote {Shown(path)}", next);
    }

    /// <summary>The bytes of <see cref="PutLargeAsync"/>, read once: the head, hashed and counted from the start, then the
    /// rest, hashed and counted as the store reads them.</summary>
    private sealed class CountedStream : Stream
    {
        private readonly System.Security.Cryptography.IncrementalHash _hash =
            System.Security.Cryptography.IncrementalHash.CreateHash(System.Security.Cryptography.HashAlgorithmName.SHA256);

        private readonly Stream _rest;

        private long _position;

        public CountedStream(ReadOnlyMemory<byte> head, Stream rest)
        {
            _hash.AppendData(head.Span);
            Sums.Append(head.Span);
            _position = head.Length;
            _rest = rest;
        }

        /// <summary>The bytes' SHA-1 and MD5 (ADR 0098), read once they all are.</summary>
        public FileChecksums.Incremental Sums { get; } = new();

        /// <summary>The token of the bytes read, once they all are.</summary>
        public string Version => Convert.ToHexStringLower(_hash.GetCurrentHash())[..VersionToken.Length];

        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position { get => _position; set => throw new NotSupportedException(); }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            var n = await _rest.ReadAsync(buffer, cancellationToken);
            _hash.AppendData(buffer.Span[..n]);
            Sums.Append(buffer.Span[..n]);
            _position += n;
            return n;
        }

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override int Read(byte[] buffer, int offset, int count) => ReadAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _hash.Dispose();
                Sums.Dispose();
            }

            base.Dispose(disposing);
        }
    }

    /// <summary>Moves an attachment to the trash, as <see cref="NoteWriter.RemoveAsync"/> does a note: with
    /// <paramref name="version"/>, only while the attachment is at that version.</summary>
    public async Task<ShellResult> RemoveAsync(string pathText, CancellationToken ct, string? version = null)
    {
        const string tool = "rm";
        if (!TryParse(tool, pathText, out var path, out var error)) return error;
        if (caller.Refuse(tool, path) is { } refused) return refused;
        var existing = await store.GetAttachmentAsync(path, ct);
        if (existing is null)
        {
            if (await notes.IsDamagedAsync(path, ct)) return ShellResult.Error(Damage.Message(tool, Shown(path)));
            return ShellResult.Error($"{tool}: {Shown(path)}: No such file or directory{await Moves.HintAsync(notes, path, ct)}");
        }

        if (version is not null && existing.Version != version)
        {
            return ShellResult.Error($"{tool}: {Shown(path)} has changed since version {version} (it is now {existing.Version})");
        }

        // Asked before removing, as for a note: afterwards the attachment no longer resolves.
        var linking = await LinkingAsync(path, ct);

        // A batch, so the trash record joins the writer's changeset.
        var batch = new NoteBatch { AttachmentTrashes = { existing }, Changeset = await ChangesetAsync(path, ct) };
        if ((await notes.TryCommitAsync(batch, caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, ct)).Count > 0)
        {
            return ShellResult.Error($"{tool}: {Shown(path)} changed while removing it; try again");
        }

        var message = $"removed {(FolderMarker.Is(path) ? "folder " : "")}{Shown(path)}; it stays in the trash for {NoteWriter.TrashRetention.Days} days ('restore {Quote(path)}' brings it back)";
        if (linking.Count > 0)
        {
            var links = linking.Sum(x => x.Count);
            message += $"; {links} {(links == 1 ? "link" : "links")} in {string.Join(", ", linking.Select(x => x.Path.Value))} now {(links == 1 ? "leads" : "lead")} nowhere";
        }

        return ShellResult.Ok(message);
    }

    /// <summary>Makes a folder that stays when empty, by writing its marker; the folders above it are implied.</summary>
    public async Task<ShellResult> MakeFolderAsync(VaultPath folder, CancellationToken ct)
    {
        const string tool = "mkdir";
        var shown = FolderMarker.Shown(FolderMarker.In(folder));
        if (caller.Refuse(tool, folder) is { } refused) return refused;

        if (!(await notes.ListVaultsAsync(ct)).Contains(folder.Segments[0]))
        {
            return ShellResult.Error($"{tool}: there is no vault '{folder.Segments[0]}' (ls lists the vaults; mkdir does not create vaults)");
        }

        if (folder.Segments.Count == 1) return ShellResult.Ok($"{folder.Value}/ is a vault and exists already; nothing was written");

        if (await notes.ReadAsync(folder, ct) is not null) return ShellResult.Error($"{tool}: {folder.Value}: File exists (it is a note)");
        if (await store.GetAttachmentAsync(folder, ct) is not null) return ShellResult.Error($"{tool}: {folder.Value}: File exists (it is a file)");
        if (await IsFolderAsync(folder, ct)) return ShellResult.Ok($"{shown} exists already; nothing was written");

        var written = await WriteAsync(FolderMarker.In(folder).Value, ReadOnlyMemory<byte>.Empty, null, null, ct);
        return written.Result.IsError
            ? written.Result
            : ShellResult.Ok($"made folder {shown}; an empty folder stays until you remove it (rm {Quote(folder)})") with { Version = written.Result.Version };
    }

    /// <summary>Whether anything lies at or below <paramref name="folder"/>: a note, a file or a kept folder's marker.</summary>
    public async Task<bool> IsFolderAsync(VaultPath folder, CancellationToken ct) =>
        (await notes.ListNotesUnderAsync(folder, ct)).Count > 0 || (await store.ListAttachmentsUnderAsync(folder, ct)).Count > 0;

    /// <summary>Whether an attachment is stored at <paramref name="path"/>, or, with <paramref name="orTrashed"/>, lies in the trash there.</summary>
    public async Task<bool> HoldsAsync(VaultPath path, bool orTrashed, CancellationToken ct) =>
        await store.GetAttachmentAsync(path, ct) is not null
        || (orTrashed && (await store.ListAttachmentTrashAsync(path, ct)).Any(t => t.Attachment.Path == path));

    /// <summary>Whether the marker of <paramref name="folder"/> is in the trash and nothing else stands at the path.</summary>
    public async Task<bool> FolderInTrashAsync(VaultPath folder, CancellationToken ct)
    {
        var marker = FolderMarker.In(folder);
        return await notes.ReadAsync(folder, ct) is null && await store.GetAttachmentAsync(folder, ct) is null
            && (await store.ListAttachmentTrashAsync(marker, ct)).Any(t => t.Attachment.Path == marker);
    }

    /// <summary>Removes a folder that holds nothing but its marker; the marker goes to the trash.</summary>
    public async Task<ShellResult> RemoveFolderAsync(VaultPath folder, CancellationToken ct)
    {
        const string tool = "rm";
        if (caller.RefuseFolder(tool, folder) is { } refused) return refused;
        // A drive's folder holds its server's files: the drive's refusal says so, not a count of them.
        if (await TreeWriter.DriveRefusalAsync(notes, tool, folder, folder, ct) is { } drive) return drive;
        // Empty only as the caller sees it: a file hidden from it (ADR 0148) keeps the folder.
        if (await notes.HidesAnyAsync(folder, ct)) return Refusals.Hidden(tool);

        var marker = FolderMarker.In(folder);
        var entries = (await notes.ListNotesUnderAsync(folder, ct)).Count + (await store.ListAttachmentsUnderAsync(folder, ct)).Count(a => a.Path != marker);
        if (entries > 0)
        {
            return ShellResult.Error(
                $"{tool}: {folder.Value}: Is a directory holding {entries} {(entries == 1 ? "entry" : "entries")} (rm removes notes, files and empty folders; there is no -r)");
        }

        return await RemoveAsync(marker.Value, ct);
    }

    /// <summary>The notes whose links and embeds lead to the attachment, with how many each has, by path.</summary>
    private async Task<List<(VaultPath Path, int Count)>> LinkingAsync(VaultPath path, CancellationToken ct)
    {
        var vault = VaultPath.Root.Child(path.Segments[0]);
        var all = await notes.ReadNotesUnderAsync(vault, ct);
        var resolver = new LinkResolver(path.Segments[0], all.Select(n => n.Path), await StoreAttachments.PathsUnderAsync(notes, vault, ct));
        return all
            .Select(n => (n.Path, Count: NoteLink.Parse(n.Content).Count(l => l.Target.Trim().Length > 0 && resolver.Resolve(n.Path, l.Target).Target == path)))
            .Where(x => x.Count > 0)
            .OrderBy(x => x.Path.Value, TextOrder.Default)
            .ToList();
    }

    /// <summary>
    /// Brings an attachment back, as <see cref="NoteWriter.RestoreAsync"/> does a note: from the trash if none exists at
    /// the path (the most recently removed one, or the one with <paramref name="version"/>); otherwise the version from
    /// its history, the state it replaces staying in the history.
    /// </summary>
    public async Task<ShellResult> RestoreAsync(string pathText, string? version, CancellationToken ct)
    {
        const string tool = "restore";
        if (!TryParse(tool, pathText, out var path, out var error)) return error;
        if (caller.Refuse(tool, path) is { } refused) return refused;
        var existing = await store.GetAttachmentAsync(path, ct);
        if (existing is null)
        {
            if (await notes.IsDamagedAsync(path, ct)) return ShellResult.Error(Damage.Message(tool, Shown(path)));
            var trashed = (await store.ListAttachmentTrashAsync(path, ct))
                .FirstOrDefault(t => t.Attachment.Path == path && (version is null || t.Attachment.Version == version));
            if (trashed is null)
            {
                return version is null
                    ? ShellResult.Error($"{tool}: {Shown(path)} is not in the trash ('trash' lists what is)")
                    : ShellResult.Error($"{tool}: {Shown(path)} has no version {version} in the trash ('trash {Quote(path)}' lists them)");
            }

            if (await RoomAsync(tool, path, ct) is { } taken) return ShellResult.Error(taken) with { Kind = ShellErrorKind.Conflict };
            var restored = Restored(trashed.Attachment, caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, await ChangesetAsync(path, ct));
            var batch = new NoteBatch { AttachmentRestores = { (trashed, restored) } };
            return (await notes.TryCommitAsync(batch, caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, ct)).Count > 0
                ? ShellResult.Error($"{tool}: {Shown(path)} changed while restoring it; try again")
                : Written($"restored {Shown(path)} from the trash", restored).Result;
        }

        if (version is null)
        {
            return ShellResult.Error(
                $"{tool}: {Shown(path)} exists; to go back to an earlier version, give one from 'history {Quote(path)}'");
        }

        if (existing.Version == version) return Written($"{Shown(path)} is already at version {version}", existing).Result;

        var entry = existing.History.FirstOrDefault(h => h.State.Version == version);
        if (entry is null)
        {
            var inTrash = (await store.ListAttachmentTrashAsync(path, ct)).Any(t => t.Attachment.Path == path && t.Attachment.Version == version);
            return ShellResult.Error(inTrash
                ? $"{tool}: version {version} of {Shown(path)} is in the trash, but an attachment exists at that path; rm it first"
                : $"{tool}: {Shown(path)} has no version {version} ('history {Quote(path)}' lists them)");
        }

        // In no changeset, so the next write doesn't coalesce into it: a restore is a checkpoint.
        var next = Next(existing, entry.State, Writers.Marked(caller.WriterIn(path.Segments[0]), "restore"), caller.ReferenceIn(path.Segments[0]), Now, changeset: null, keepCurrent: true);
        return (await notes.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (existing, next) } }, caller.WriterIn(path.Segments[0]), caller.ReferenceIn(path.Segments[0]), Now, ct)).Count > 0
            ? ShellResult.Error($"{tool}: {Shown(path)} changed while restoring it; try again")
            : Written($"restored {Shown(path)} to version {version}", next).Result;
    }

    private Task<Changeset> ChangesetAsync(VaultPath path, CancellationToken ct) =>
        Changeset.ForAsync(notes, path.Segments[0], caller.ReferenceIn(path.Segments[0]), caller.WriterIn(path.Segments[0]), caller.ChangesetIdle, Now, ct);

    private async Task<AttachmentState> StateAsync(
        VaultPath path, AttachmentFormat format, ReadOnlyMemory<byte> bytes, (int W, int H)? image, CancellationToken ct)
    {
        var (sha1, md5) = FileChecksums.Of(bytes.Span);
        return new(format == AttachmentFormat.File ? AttachmentFormat.MediaTypeOf(bytes.Span) : format.MediaType,
            bytes.Length, image?.W, image?.H, VersionToken.Of(bytes.Span), await store.PutBlobAsync(path.Segments[0], bytes, ct), sha1, md5);
    }

    private static bool IsDeclaredTypes(VaultPath path) =>
        path.Segments is [_, ".obsidian", "types.json"];

    /// <summary>The checks of a new note's path (<see cref="NoteWriter"/>), for notes and attachments alike.</summary>
    private async Task<WriteResult?> CheckNewAsync(VaultPath path, CancellationToken ct)
    {
        if (path.Segments.Count < 2) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)}: attachments live inside a vault, e.g. /Work/shot.png");
        // The hidden files Kumbu² creates are the vault's settings as Obsidian writes them, which those who may maintain
        // the vault set (StructuralFiles): .obsidian/types.json, the property types its queries read (query properties
        // set), and the Homepage plugin's data.json, its home note (ADR 0120).
        if (!IsDeclaredTypes(path) && !HomeNote.Is(path) && NoteNames.NameProblem(path) is { } problem) return Fail(ShellErrorKind.Invalid, $"{ToolOf(path)}: {Shown(path)}: {problem}");

        if (!(await notes.ListVaultsAsync(ct)).Contains(path.Segments[0]))
        {
            return Fail(ShellErrorKind.NotFound, $"{ToolOf(path)}: there is no vault '{path.Segments[0]}' (ls lists the vaults; writing does not create new ones)");
        }

        return await RoomAsync(ToolOf(path), path, ct) is { } taken ? Fail(ShellErrorKind.Conflict, taken) : null;
    }

    /// <summary>Why nothing can be stored at <paramref name="path"/>: a folder is there, or a note or file is above it
    /// (<see cref="FileOrFolder"/>); null if it can.</summary>
    private async Task<string?> RoomAsync(string tool, VaultPath path, CancellationToken ct)
    {
        if ((await notes.ListNotesUnderAsync(path, ct)).Count > 0 || (await store.ListAttachmentsUnderAsync(path, ct)).Count > 0)
        {
            return FileOrFolder.IsFolder(tool, path);
        }

        foreach (var dir in FileOrFolder.FoldersAbove(path))
        {
            if (await notes.ReadAsync(dir, ct) is not null || await store.GetAttachmentAsync(dir, ct) is not null) return FileOrFolder.NotFolder(tool, dir);
        }

        return null;
    }

    private async Task<WriteResult> MissingAsync(VaultPath path, CancellationToken ct) =>
        await notes.IsDamagedAsync(path, ct) ? Fail(ShellErrorKind.Conflict, Damage.Message(ToolOf(path), Shown(path)))
        : Fail(ShellErrorKind.NotFound, await Moves.HintAsync(notes, path, ct) is { Length: > 0 } moved
            ? $"{ToolOf(path)}: {Shown(path)}: No such file or directory{moved}"
            : $"{ToolOf(path)}: {Shown(path)}: No such file or directory (if it was removed, 'trash' lists it)");

    private static WriteResult Conflict(VaultPath path, string version, StoredAttachment current) =>
        Fail(ShellErrorKind.Conflict,
            $"{ToolOf(path)}: {Shown(path)} has changed since version {version} (it is now {current.Version}); fetch it again and redo the change", current);

    private static WriteResult Fail(ShellErrorKind kind, string message, StoredAttachment? current = null) =>
        new(ShellResult.Error(message) with { Kind = kind }, current);

    private static WriteResult Written(string message, StoredAttachment attachment) =>
        new(ShellResult.Ok(message) with { Version = new NoteVersion(attachment.Path.Value, attachment.Version) }, attachment);

    private static bool TryParse(string tool, string text, out VaultPath path, out ShellResult error)
    {
        if (VaultPath.TryParse(text, out var parsed) && !parsed.IsRoot)
        {
            path = parsed;
            error = ShellResult.Ok("");
            return true;
        }

        path = VaultPath.Root;
        error = ShellResult.Error($"{tool}: {text}: paths must be absolute, e.g. /Work/shot.png (there is no working directory)");
        return false;
    }

    private static string Quote(VaultPath path) => Shown(path).Contains(' ') ? $"\"{Shown(path)}\"" : Shown(path);

    /// <summary>A marker is made by <c>mkdir</c> and named as its folder; everything else is an upload.</summary>
    private static string ToolOf(VaultPath path) => FolderMarker.Is(path) ? "mkdir" : Upload;

    private static string Shown(VaultPath path) => FolderMarker.Shown(path);
}
