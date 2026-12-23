// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tests.Fakes;

public sealed class InMemoryNoteStore : INoteStore, IAttachmentStore
{
    public static readonly DateTime Seeded = new(2026, 10, 1, 12, 0, 0, DateTimeKind.Utc);

    private readonly Dictionary<VaultPath, StoredNote> _notes = [];
    private readonly List<TrashedNote> _trash = [];
    private readonly List<MoveRecord> _moves = [];
    private readonly HashSet<string> _vaults = new(StringComparer.Ordinal);
    private readonly Dictionary<VaultPath, StoredAttachment> _attachments = [];
    private readonly List<TrashedAttachment> _attachmentTrash = [];
    private readonly Dictionary<(string Vault, string BlobId), byte[]> _blobs = [];

    public InMemoryNoteStore(params (string Path, string Content)[] notes)
    {
        foreach (var (path, content) in notes)
        {
            if (!VaultPath.TryParse(path, out var parsed)) throw new ArgumentException($"Bad path: {path}");
            _notes[parsed] = new StoredNote(parsed, content, 1, Writers.Seed, Seeded, [], content, Ref: WriterRef.Server);
            _vaults.Add(parsed.Vault!);
        }
    }

    /// <summary>Puts a note directly, as a store holds one it read: written before 0.3.0 (<see cref="WriterRef.Legacy"/>)
    /// or sealed without a reference (<see cref="WriterRef.Unknown"/>), which no write may store.</summary>
    public void Put(StoredNote note)
    {
        _notes[note.Path] = note;
        _vaults.Add(note.Path.Vault!);
    }

    /// <summary>Puts an attachment record directly, for tests that need a chosen history.</summary>
    public void Put(StoredAttachment attachment)
    {
        _attachments[attachment.Path] = attachment;
        _vaults.Add(attachment.Path.Vault!);
    }

    /// <summary>Records a move directly, for tests that need a chosen writer and time.</summary>
    public void AddMove(MoveRecord move) => _moves.Add(move);

    public void AddVault(string name) => _vaults.Add(name);

    /// <summary>Puts an attachment at <paramref name="path"/> directly, written by the seed, with a PNG's or PDF's
    /// signature as its bytes.</summary>
    public StoredAttachment AddAttachment(string path)
    {
        if (!VaultPath.TryParse(path, out var parsed) || AttachmentFormat.ForPath(parsed) is not { } format) throw new ArgumentException($"Bad path: {path}");
        byte[] bytes = format.Kind == AttachmentKind.Pdf ? "%PDF-1.7"u8.ToArray() : [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        var id = PutBlobAsync(parsed.Vault!, bytes, CancellationToken.None).Result;
        var attachment = new StoredAttachment(
            parsed, new AttachmentState(format.MediaType, bytes.Length, null, null, VersionToken.Of(bytes), id), 1, Writers.Seed, Seeded, [], null, WriterRef.Server);
        _attachments[parsed] = attachment;
        _vaults.Add(parsed.Vault!);
        return attachment;
    }

    /// <summary>Puts a file of <paramref name="bytes"/> at <paramref name="path"/> directly, recorded with
    /// <paramref name="version"/> in place of its own token: for a test of two files whose tokens collide.</summary>
    public void AddFile(string path, byte[] bytes, string version)
    {
        if (!VaultPath.TryParse(path, out var parsed) || AttachmentFormat.ForPath(parsed) is not { } format) throw new ArgumentException($"Bad path: {path}");
        var id = PutBlobAsync(parsed.Vault!, bytes, CancellationToken.None).Result;
        _attachments[parsed] = new StoredAttachment(
            parsed, new AttachmentState(format.MediaType, bytes.Length, null, null, version, id), 1, Writers.Seed, Seeded, [], null, WriterRef.Server);
        _vaults.Add(parsed.Vault!);
    }

    /// <summary>Puts a text file (as a skill folder holds one) at <paramref name="path"/> directly.</summary>
    public void AddTextFile(string path, string text)
    {
        if (!VaultPath.TryParse(path, out var parsed)) throw new ArgumentException($"Bad path: {path}");
        var bytes = Encoding.UTF8.GetBytes(text);
        var id = PutBlobAsync(parsed.Vault!, bytes, CancellationToken.None).Result;
        _attachments[parsed] = new StoredAttachment(
            parsed, new AttachmentState(AttachmentFormat.TextMediaType, bytes.Length, null, null, VersionToken.Of(bytes), id), 1, Writers.Seed, Seeded, [], null, WriterRef.Server);
        _vaults.Add(parsed.Vault!);
    }

    /// <summary>Paths whose stored document doesn't open.</summary>
    public HashSet<VaultPath> Damaged { get; } = [];

    public int LockedVaults { get; set; }

    /// <summary>What the caller is to each vault (<see cref="INoteReader.VaultInfoAsync"/>); a vault not here says nothing.</summary>
    public Dictionary<string, VaultInfo> Infos { get; } = new(StringComparer.Ordinal);

    /// <summary>The caller's name for her vault Skills (<see cref="INoteReader.SkillsVaultAsync"/>); null for none.</summary>
    public string? SkillsVault { get; set; }

    public Task<string?> SkillsVaultAsync(CancellationToken ct) => Task.FromResult(SkillsVault);

    public Task<VaultInfo?> VaultInfoAsync(string vault, CancellationToken ct) => Task.FromResult(Infos.GetValueOrDefault(vault));

    /// <summary>The caller's rights to each vault (<see cref="INoteReader.VaultRightsAsync"/>); a vault not here says nothing.</summary>
    public Dictionary<string, VaultRights> Rights { get; } = new(StringComparer.Ordinal);

    public Task<VaultRights?> VaultRightsAsync(string vault, CancellationToken ct) => Task.FromResult(Rights.GetValueOrDefault(vault));

    public Task<bool> IsDamagedAsync(VaultPath path, CancellationToken ct) => Task.FromResult(Damaged.Contains(path));

    public Task<int> CountDamagedAsync(VaultPath vaultOrRoot, CancellationToken ct) =>
        Task.FromResult(Damaged.Count(d => vaultOrRoot.IsRoot || d.Vault == vaultOrRoot.Vault));

    public Task<int> CountLockedVaultsAsync(CancellationToken ct) => Task.FromResult(LockedVaults);

    public Task<IReadOnlyList<string>> ListVaultsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<string>>([.. _vaults]);

    /// <summary>The ids of the caller's vaults (<see cref="INoteReader.VaultIdsAsync"/>); a vault not here has none.</summary>
    public Dictionary<string, string> Ids { get; } = new(StringComparer.Ordinal);

    public Task<IReadOnlyDictionary<string, string>> VaultIdsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyDictionary<string, string>>(Ids);

    public Task<IReadOnlyDictionary<VaultPath, Travels>> TravelsAsync(string vault, CancellationToken ct) =>
        Task.FromResult<IReadOnlyDictionary<VaultPath, Travels>>(
            _notes.Values.Where(n => n.Path.Vault == vault && n.Travels is not null).ToDictionary(n => n.Path, n => n.Travels!));

    public Task<MoveRecord?> FindMoveAsync(VaultPath from, CancellationToken ct) =>
        Task.FromResult(_moves.Where(m => m.From == from).OrderByDescending(m => m.MovedAt).FirstOrDefault());

    public Task<IReadOnlyList<MoveRecord>> ListMovesAsync(VaultPath dir, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<MoveRecord>>([.. _moves.Where(m => IsBelow(m.From, dir) || IsBelow(m.To, dir))]);

    /// <summary>Makes the next compare-and-swap fail once, as if another writer got there first.</summary>
    public Func<StoredNote, StoredNote>? Interfere { get; set; }

    /// <summary>Paths where every compare-and-swap fails, as if another writer always got there first.</summary>
    public Func<VaultPath, bool>? Contended { get; set; }

    public Task<string?> ReadVersionAsync(VaultPath path, string version, CancellationToken ct) =>
        Task.FromResult(_notes.TryGetValue(path, out var n) ? Versions.Find(n, version) : null);

    /// <summary>Called with the path of every <see cref="ReadAsync"/>, before it answers.</summary>
    public Action<VaultPath>? OnRead { get; set; }

    /// <summary>While set, every read of a drive's file (a vault <see cref="Infos"/> marks a drive) fails as an unreachable
    /// server's does.</summary>
    public bool DrivesDown { get; set; }

    /// <summary>A drive's files are read live one by one, never all at once (the WebDAV drives design §6.4).</summary>
    private bool InDrive(VaultPath path) => path.Vault is { } vault && Infos.GetValueOrDefault(vault) is { Drive: true };

    /// <summary>For a drive's file: the failure its read throws, as the server's for that one file (too large, say); null reads it.</summary>
    public Func<VaultPath, LiveReadException?>? ReadFails { get; set; }

    /// <summary>A listing of every vault leaves drives out, as the server's store does: what lists them all reads each next.</summary>
    private bool Listed(VaultPath path, VaultPath dir) => IsBelow(path, dir) && !(dir.IsRoot && InDrive(path));

    public Task<string?> ReadAsync(VaultPath path, CancellationToken ct)
    {
        OnRead?.Invoke(path);
        if (DrivesDown && InDrive(path)) throw new LiveReadException($"{path.Vault} can't be reached right now.");
        if (InDrive(path) && ReadFails?.Invoke(path) is { } fails) throw fails;
        return Task.FromResult(_notes.TryGetValue(path, out var note) ? note.Content : null);
    }

    /// <summary>How often the notes below a folder were listed by <see cref="ListNotesUnderAsync"/>.</summary>
    public int Listings { get; private set; }

    public Task<IReadOnlyList<VaultPath>> ListNotesUnderAsync(VaultPath dir, CancellationToken ct)
    {
        Listings++;
        IReadOnlyList<VaultPath> result = [.. _notes.Keys.Where(p => Listed(p, dir))];
        return Task.FromResult(result);
    }

    // Reversed on purpose: callers must not rely on the store's order.
    public Task<IReadOnlyList<Note>> ReadNotesUnderAsync(VaultPath dir, CancellationToken ct)
    {
        IReadOnlyList<Note> result =
            [.. _notes.Where(n => IsBelow(n.Key, dir) && !InDrive(n.Key)).Select(n => new Note(n.Key, n.Value.Content)).Reverse()];
        return Task.FromResult(result);
    }

    public Task<IReadOnlyList<NoteStamp>> ListNoteStampsAsync(VaultPath dir, CancellationToken ct)
    {
        IReadOnlyList<NoteStamp> result =
            [.. _notes.Where(n => n.Key == dir || Listed(n.Key, dir)).Select(n => new NoteStamp(n.Key, Encoding.UTF8.GetByteCount(n.Value.Content), n.Value.LastWriteAt, n.Value.ReadOnly, n.Value.NotForAi))];
        return Task.FromResult(result);
    }

    /// <summary>How often a note was read by <see cref="GetAsync"/>.</summary>
    public int Gets { get; private set; }

    public Task<StoredNote?> GetAsync(VaultPath path, CancellationToken ct)
    {
        Gets++;
        return Task.FromResult(_notes.GetValueOrDefault(path));
    }

    public Task<(Changeset Changeset, DateTime LastWrite)?> LatestChangesetAsync(string vault, string changesetKey, CancellationToken ct) =>
        Task.FromResult(Changeset.Latest(
            _notes.Values.Where(n => n.Path.Vault == vault), _trash.Where(t => t.Note.Path.Vault == vault), _moves.Where(m => m.From.Vault == vault), changesetKey,
            _attachments.Values.Where(a => a.Path.Vault == vault), _attachmentTrash.Where(t => t.Attachment.Path.Vault == vault)));

    // As the real store, it records who wrote which line from the state it replaces, never the caller's (blame spec §5.4).
    public Task<bool> TryCreateAsync(StoredNote note, CancellationToken ct) =>
        Task.FromResult(RequireRef(note.Ref) && _vaults.Contains(note.Path.Vault!) && !Damaged.Contains(note.Path)
            && _notes.TryAdd(note.Path, note with { Authorship = Authorship.After(null, note) }));

    public Task<bool> TryReplaceAsync(StoredNote current, StoredNote next, CancellationToken ct)
    {
        WriterRef.RequireStorable(next.Ref, kept: WriterRef.Keeps(current, next));
        Race(current.Path);
        if (!_notes.TryGetValue(current.Path, out var stored) || stored.Revision != current.Revision) return Task.FromResult(false);
        _notes[current.Path] = next with { Authorship = Authorship.After(stored, next) };
        return Task.FromResult(true);
    }

    /// <summary>How many batches <see cref="TryCommitAsync"/> wrote.</summary>
    public int Commits { get; private set; }

    /// <summary>The batch <see cref="TryCommitAsync"/> wrote last.</summary>
    public NoteBatch? LastBatch { get; private set; }

    /// <summary>Called with every batch <see cref="TryCommitAsync"/> is given, before it is checked.</summary>
    public Action<NoteBatch>? OnCommit { get; set; }

    public Task<VaultPath?> SourceItemAsync(string vault, string type, string item, CancellationToken ct) =>
        Task.FromResult(_notes.Values.FirstOrDefault(n => n.Path.Vault == vault && n.Source?.Type == type && n.Source.Item == item)?.Path);

    public Task<IReadOnlyList<VaultPath>> TryCommitAsync(NoteBatch batch, string by, WriterRef byRef, DateTime at, CancellationToken ct)
    {
        OnCommit?.Invoke(batch);
        // As the real store: every entry the batch stores has a reference, or nothing is written.
        // A move or a carried state keeps the reference it was read with; anything the caller writes now needs its own.
        foreach (var (current, next) in batch.Replaces.Concat(batch.Moves)) WriterRef.RequireStorable(next.Ref, kept: WriterRef.Keeps(current, next));
        foreach (var note in batch.Creates.Concat(batch.Restores.Select(r => r.Restored))) RequireRef(note.Ref);
        foreach (var (current, next) in batch.AttachmentReplaces.Concat(batch.AttachmentMoves)) WriterRef.RequireStorable(next.Ref, kept: WriterRef.Keeps(current, next));
        foreach (var attachment in batch.AttachmentCreates.Concat(batch.AttachmentRestores.Select(r => r.Restored))) RequireRef(attachment.Ref);

        if (batch.Trashes.Count > 0 || batch.Moves.Count > 0 || batch.AttachmentTrashes.Count > 0 || batch.AttachmentMoves.Count > 0) RequireRef(byRef);
        var existing = batch.Replaces.Select(r => r.Current).Concat(batch.Moves.Select(m => m.Current)).Concat(batch.Trashes).ToList();
        foreach (var current in existing) Race(current.Path);

        // Check everything first, then write everything: all or nothing.
        var conflicts = new List<VaultPath>();
        foreach (var current in existing)
        {
            if (!_notes.TryGetValue(current.Path, out var stored) || stored.Revision != current.Revision) conflicts.Add(current.Path);
        }

        var leaving = batch.Moves.Select(m => m.Current.Path).Concat(batch.Trashes.Select(t => t.Path)).ToHashSet();
        var restoredGone = batch.Restores.Where(r => !_trash.Any(t => t.IsSameEntry(r.Trashed))).Select(r => r.Restored).ToHashSet();
        foreach (var target in batch.Moves.Select(m => m.Target).Concat(batch.Creates).Concat(batch.Restores.Select(r => r.Restored)))
        {
            if ((_notes.ContainsKey(target.Path) && !leaving.Contains(target.Path)) || Damaged.Contains(target.Path) || restoredGone.Contains(target))
            {
                conflicts.Add(target.Path);
            }
        }

        foreach (var current in batch.AttachmentReplaces.Select(r => r.Current).Concat(batch.AttachmentMoves.Select(m => m.Current)).Concat(batch.AttachmentTrashes))
        {
            if (!_attachments.TryGetValue(current.Path, out var stored) || stored.Revision != current.Revision) conflicts.Add(current.Path);
        }

        var attachmentsLeaving = batch.AttachmentTrashes.Concat(batch.AttachmentMoves.Select(m => m.Current)).Select(t => t.Path).ToHashSet();
        var gone = batch.AttachmentRestores.Where(r => !_attachmentTrash.Any(t => t.IsSameEntry(r.Trashed))).Select(r => r.Restored).ToHashSet();
        foreach (var target in batch.AttachmentCreates.Concat(batch.AttachmentRestores.Select(r => r.Restored)).Concat(batch.AttachmentMoves.Select(m => m.Target)))
        {
            if ((_attachments.ContainsKey(target.Path) && !attachmentsLeaving.Contains(target.Path)) || Damaged.Contains(target.Path) || gone.Contains(target))
            {
                conflicts.Add(target.Path);
            }
        }

        if (conflicts.Count > 0) return Task.FromResult<IReadOnlyList<VaultPath>>(conflicts);

        Commits++;
        LastBatch = batch;
        var replaced = existing.ToDictionary(c => c.Path, c => _notes[c.Path]);
        foreach (var (current, next) in batch.Replaces) _notes[current.Path] = next with { Authorship = Authorship.After(replaced[current.Path], next) };
        foreach (var current in batch.Trashes)
        {
            _notes.Remove(current.Path);
            _trash.Add(new TrashedNote(current with { Authorship = replaced[current.Path].Authorship }, by, at, batch.Changeset, byRef));
        }

        foreach (var (current, _) in batch.Moves) _notes.Remove(current.Path);
        foreach (var created in batch.Creates) _notes[created.Path] = created with { Authorship = Authorship.After(null, created) };
        foreach (var (trashed, restored) in batch.Restores)
        {
            var entry = _trash.Find(t => t.IsSameEntry(trashed))!;
            _trash.Remove(entry);
            _notes[restored.Path] = restored with { Authorship = Authorship.After(entry.Note, restored), Travels = Back(entry, at) };
        }
        foreach (var (current, target) in batch.Moves)
        {
            _notes[target.Path] = target with
            {
                Authorship = Authorship.After(replaced[current.Path], target),
                Travels = Ids.TryGetValue(current.Path.Vault!, out var id) ? Travels.After(replaced[current.Path], id, at, target.Travels?.Links) : null,
            };
            _moves.Add(new MoveRecord(current.Path, target.Path, by, at, batch.Changeset, byRef));
        }

        foreach (var (current, next) in batch.AttachmentReplaces) _attachments[current.Path] = next;
        foreach (var current in batch.AttachmentTrashes)
        {
            _attachments.Remove(current.Path);
            _attachmentTrash.Add(new TrashedAttachment(current, by, at, batch.Changeset, byRef));
        }

        foreach (var (current, _) in batch.AttachmentMoves) _attachments.Remove(current.Path);
        foreach (var created in batch.AttachmentCreates) _attachments[created.Path] = created;
        foreach (var (current, target) in batch.AttachmentMoves)
        {
            _attachments[target.Path] = target;
            _moves.Add(new MoveRecord(current.Path, target.Path, by, at, batch.Changeset, byRef));
        }

        foreach (var (trashed, restored) in batch.AttachmentRestores)
        {
            _attachmentTrash.RemoveAt(_attachmentTrash.FindIndex(t => t.IsSameEntry(trashed)));
            _attachments[restored.Path] = restored;
        }

        return Task.FromResult<IReadOnlyList<VaultPath>>([]);
    }

    /// <summary>As the real store records it, for a vault that has an id here.</summary>
    private Travels? Back(TrashedNote trashed, DateTime at) => Ids.TryGetValue(trashed.Note.Path.Vault!, out var id) ? Travels.Back(trashed, id, at) : null;

    private readonly List<(Checkpoint Checkpoint, IReadOnlyList<Note> Notes)> _checkpoints = [];

    public Task<IReadOnlyList<Checkpoint>> ListCheckpointsAsync(VaultPath vaultOrRoot, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<Checkpoint>>([.. _checkpoints.Select(c => c.Checkpoint).Where(c => vaultOrRoot.IsRoot || c.Vault == vaultOrRoot.Vault)]);

    public Task<bool> TryAddCheckpointAsync(Checkpoint checkpoint, IReadOnlyList<Note> notes, CancellationToken ct)
    {
        RequireRef(checkpoint.Ref);
        if (_checkpoints.Any(c => c.Checkpoint.Vault == checkpoint.Vault && c.Checkpoint.Name == checkpoint.Name)) return Task.FromResult(false);
        _checkpoints.Add((checkpoint, notes));
        return Task.FromResult(true);
    }

    public Task<bool> TryRemoveCheckpointAsync(string vault, string name, CancellationToken ct) =>
        Task.FromResult(_checkpoints.RemoveAll(c => c.Checkpoint.Vault == vault && c.Checkpoint.Name == name) > 0);

    public Task<IReadOnlyList<Note>> ReadCheckpointAsync(Checkpoint checkpoint, CancellationToken ct) =>
        Task.FromResult(_checkpoints.Single(c => c.Checkpoint == checkpoint).Notes);

    public Task<bool> TryTrashAsync(StoredNote current, string deletedBy, WriterRef deletedByRef, DateTime deletedAt, CancellationToken ct)
    {
        RequireRef(deletedByRef);
        Race(current.Path);
        if (!_notes.TryGetValue(current.Path, out var stored) || stored.Revision != current.Revision) return Task.FromResult(false);
        _notes.Remove(current.Path);
        _trash.Add(new TrashedNote(stored, deletedBy, deletedAt, Ref: deletedByRef));
        return Task.FromResult(true);
    }

    public Task<IReadOnlyList<TrashedNote>> ListTrashAsync(VaultPath path, CancellationToken ct)
    {
        IReadOnlyList<TrashedNote> result =
            [.. _trash.Where(t => t.Note.Path == path || IsBelow(t.Note.Path, path)).OrderByDescending(t => t.DeletedAt)];
        return Task.FromResult(result);
    }

    public Task<StoredNote?> TryRestoreFromTrashAsync(VaultPath path, string? version, string writer, WriterRef reference, DateTime at, Changeset changeset, CancellationToken ct)
    {
        RequireRef(reference);
        var latest = _trash
            .Where(t => t.Note.Path == path && (version is null || t.Note.Version == version))
            .OrderByDescending(t => t.DeletedAt)
            .FirstOrDefault();
        if (latest is null || _notes.ContainsKey(path)) return Task.FromResult<StoredNote?>(null);

        var restored = NoteWriter.Restored(latest.Note, writer, reference, at, changeset);
        restored = restored with { Authorship = Authorship.After(latest.Note, restored), Travels = Back(latest, at) };
        _trash.Remove(latest);
        _notes[path] = restored;
        return Task.FromResult<StoredNote?>(restored);
    }

    public Task<StoredAttachment?> GetAttachmentAsync(VaultPath path, CancellationToken ct) =>
        Task.FromResult(_attachments.GetValueOrDefault(path));

    public Task<IReadOnlyList<StoredAttachment>> ListAttachmentsUnderAsync(VaultPath folder, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<StoredAttachment>>([.. _attachments.Values.Where(a => Listed(a.Path, folder))]);

    /// <summary>How often a blob was opened: what a test asserts to see that bytes were not read.</summary>
    public int BlobOpens { get; private set; }

    /// <summary>Called when a blob opened by <see cref="OpenBlobAsync"/> has been read to its end.</summary>
    public Action? BlobReadToEnd { get; set; }

    public Task<Stream?> OpenBlobAsync(string vault, string blobId, CancellationToken ct)
    {
        BlobOpens++;
        return Task.FromResult<Stream?>(_blobs.TryGetValue((vault, blobId), out var bytes) ? new BlobStream(bytes, BlobReadToEnd) : null);
    }

    private sealed class BlobStream(byte[] bytes, Action? readToEnd) : MemoryStream(bytes, writable: false)
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default)
        {
            var read = await base.ReadAsync(buffer, ct);
            if (read == 0) readToEnd?.Invoke();
            return read;
        }
    }

    /// <summary>The exception storing these bytes throws (a full vault's <see cref="QuotaExceededException"/>, say), or null to store them.</summary>
    public Func<ReadOnlyMemory<byte>, Exception?>? BlobFails { get; set; }

    /// <summary>Blobs keyed by a plain SHA-256: fine for a fake, never for the real store.</summary>
    public Task<string> PutBlobAsync(string vault, ReadOnlyMemory<byte> bytes, CancellationToken ct)
    {
        if (BlobFails?.Invoke(bytes) is { } e) throw e;
        var id = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(bytes.Span));
        _blobs.TryAdd((vault, id), bytes.ToArray());
        return Task.FromResult(id);
    }

    /// <summary>In memory, whatever the size: fine for a fake.</summary>
    public async Task<string> PutBlobAsync(string vault, Stream content, long? declaredLength, CancellationToken ct)
    {
        using var copy = new MemoryStream();
        await content.CopyToAsync(copy, ct);
        return await PutBlobAsync(vault, copy.ToArray(), ct);
    }

    public async Task<string> PutBlobAsync(string vault, ReadOnlyMemory<byte> head, Stream rest, long? declaredLength, CancellationToken ct)
    {
        using var copy = new MemoryStream();
        copy.Write(head.Span);
        await rest.CopyToAsync(copy, ct);
        return await PutBlobAsync(vault, copy.ToArray(), ct);
    }

    public Task<IReadOnlyList<TrashedAttachment>> ListAttachmentTrashAsync(VaultPath? path, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<TrashedAttachment>>(
        [
            .. _attachmentTrash
                .Where(t => path is not { } p || t.Attachment.Path == p || IsBelow(t.Attachment.Path, p))
                .OrderByDescending(t => t.DeletedAt),
        ]);

    private void Race(VaultPath path)
    {
        if (Contended?.Invoke(path) == true && _notes.TryGetValue(path, out var contended))
        {
            _notes[path] = contended with { Revision = contended.Revision + 1 };
            return;
        }

        if (Interfere is not { } interfere || !_notes.TryGetValue(path, out var stored)) return;
        Interfere = null;
        _notes[path] = interfere(stored) with { Revision = stored.Revision + 1 };
    }

    /// <summary>Fails closed as the real store does (<see cref="WriterRef.RequireStorable"/>), so a Core write path that
    /// forgets the writer reference fails here too.</summary>
    private static bool RequireRef(WriterRef? reference)
    {
        WriterRef.RequireStorable(reference);
        return true;
    }

    private static bool IsBelow(VaultPath path, VaultPath dir) =>
        path.Value.StartsWith(dir.IsRoot ? "/" : dir.Value + "/", StringComparison.Ordinal);
}
