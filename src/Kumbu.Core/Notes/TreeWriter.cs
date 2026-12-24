// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;

namespace Kumbu.Core.Notes;

/// <summary>What a <see cref="TreeWriter"/> did: its result, the notes that went to the trash, as they were, and for a
/// copy the paths it created and the articles it skipped, as the target vault holds their items already.</summary>
public sealed record TreeChange(ShellResult Result, IReadOnlyList<StoredNote> Trashed)
{
    public static TreeChange Failed(ShellResult result) => new(result, []);

    public IReadOnlyList<VaultPath> Created { get; init; } = [];

    public IReadOnlyList<VaultPath> Skipped { get; init; } = [];

    /// <summary>What a move into another vault copied as Not for AI, by its path before.</summary>
    public IReadOnlySet<VaultPath> NotForAi { get; init; } = new HashSet<VaultPath>();
}

/// <summary>
/// Removes and copies a note, an attachment, or a folder with everything below it, each in one batch: all or nothing,
/// with one changeset and one removal time for everything it trashes (WebDAV's <c>DELETE</c> and <c>COPY</c>, WebDAV
/// design §3.5; <c>sh cp</c>; <c>sh</c> has no <c>rm -r</c>). A copy within a vault rewrites no link: it is the source's
/// content at another path. A copy into another vault, and a move there, are <see cref="CopyAcrossAsync"/>'s (ADR 0103). The rules are <see cref="NoteWriter"/>'s and <see cref="NoteMover"/>'s: the caller's rights on every
/// path written, structural files below a folder included, the names a note or an attachment may have, a damaged path.
/// A published note in what the batch trashes is the store's to refuse (<see cref="Publishing.PublishedNoteException"/>).
/// </summary>
public sealed partial class TreeWriter(INoteStore store, TimeProvider time, ICaller caller)
{
    private const string Rm = "rm";
    private const string Cp = "cp";

    /// <summary>The note, attachment or folder at <paramref name="path"/> to the trash, a folder with every note, file and
    /// folder marker below it, except the notes in <paramref name="keep"/> and the markers of the folders above them,
    /// which stay as they are (WebDAV's <c>DELETE</c> of a folder with a published note in it, WebDAV design §3.6 case 6).
    /// The caller's rights are checked on the whole folder all the same.</summary>
    public async Task<TreeChange> RemoveAsync(VaultPath path, CancellationToken ct, IReadOnlySet<VaultPath>? keep = null)
    {
        if (path.Segments.Count < 2) return Fail(ShellErrorKind.Invalid, $"{Rm}: {path.Value}: a vault can't be removed");
        if (caller.RefuseFolder(Rm, path) is { } refused) return TreeChange.Failed(refused);
        if (await DriveRefusalAsync(store, Rm, path, path, ct) is { } drive) return TreeChange.Failed(drive);
        // A folder with a file hidden from the caller goes as a whole or not at all (ADR 0148).
        if (await store.HidesAnyAsync(path, ct)) return TreeChange.Failed(Refusals.Hidden(Rm));
        var batch = new NoteBatch { Changeset = await ChangesetAsync(path, ct) };
        if (!await TrashAsync(batch, path, ct))
        {
            return await store.IsDamagedAsync(path, ct)
                ? Fail(ShellErrorKind.Conflict, Damage.Message(Rm, path))
                : Fail(ShellErrorKind.NotFound, $"{Rm}: {path.Value}: No such file or directory");
        }

        if (keep is { Count: > 0 })
        {
            Keep(batch, keep);
            if (batch.Trashes.Count == 0 && batch.AttachmentTrashes.Count == 0) return new TreeChange(ShellResult.Ok($"kept {path.Value}"), []);
        }

        if ((await CommitAsync(batch, path, ct)) is { } conflict) return Fail(ShellErrorKind.Conflict, $"{Rm}: nothing was removed: {conflict.Value} changed meanwhile; try again");
        return new TreeChange(ShellResult.Ok($"removed {path.Value}; it stays in the trash for {NoteWriter.TrashRetention.Days} days"), batch.Trashes);
    }

    /// <summary>
    /// A copy of the note, attachment or folder at <paramref name="source"/> at <paramref name="target"/>, in the same
    /// vault: a folder with everything below it if <paramref name="deep"/>, else an empty folder. What is at the target
    /// goes to the trash in the same batch if <paramref name="overwrite"/>, and is a conflict otherwise. Every check runs
    /// before anything is written.
    /// </summary>
    public Task<TreeChange> CopyAsync(VaultPath source, VaultPath target, bool deep, bool overwrite, CancellationToken ct) =>
        CopyAsync(source, target, deep, overwrite, Cp, bring: false, ct);

    private async Task<TreeChange> CopyAsync(VaultPath source, VaultPath target, bool deep, bool overwrite, string command, bool bring, CancellationToken ct)
    {
        if (source.Segments.Count < 2 || target.Segments.Count < 2) return Fail(ShellErrorKind.Invalid, $"{command}: a vault can't be copied, nor copied onto");
        var across = target.Vault != source.Vault;
        if (target == source || Below(target, source) || Below(source, target))
        {
            return Fail(ShellErrorKind.Invalid, $"{command}: {source.Value} can't be copied onto itself, into itself or onto a folder it is in");
        }

        if (await DriveRefusalAsync(store, command, source, target, ct) is { } drive) return TreeChange.Failed(drive);

        // What is copied, by its path at the target: a note, an attachment, or what a folder holds.
        var notes = new List<(StoredNote From, VaultPath To)>();
        var files = new List<(StoredAttachment From, VaultPath To)>();
        var folder = false;
        if (await store.GetAsync(source, ct) is { } note)
        {
            notes.Add((note, target));
            files.AddRange((await StoreAttachments.OfSourceAsync(store, note, ct)).Select(f => (f, SourceFolders.Rebased(f.Path, note.Path, target, note.Source!.Type)!)));
        }
        else if (await StoreAttachments.GetAsync(store, source, ct) is { } file && !FolderMarker.Is(source)) files.Add((file, target));
        else
        {
            var below = await store.ListNotesUnderAsync(source, ct);
            var attachments = await StoreAttachments.UnderAsync(store, source, ct);
            if (below.Count == 0 && attachments.Count == 0) return Fail(ShellErrorKind.NotFound, $"{command}: {source.Value}: No such file or directory");
            folder = true;
            if (deep)
            {
                foreach (var path in below)
                {
                    if (await store.GetAsync(path, ct) is not { } each) return Changed(path, command);
                    notes.Add((each, Rebase(path, source, target)));
                }

                files.AddRange(attachments.Select(a => (a, Rebase(a.Path, source, target))));
            }
        }

        if (store is not IAttachmentStore && (files.Count > 0 || folder)) return Fail(ShellErrorKind.Invalid, $"{command}: this store keeps no attachments");
        foreach (var path in notes.Select(n => n.To).Concat(files.Select(f => f.To)).Append(target))
        {
            if (caller.Refuse(command, path) is { } refused) return TreeChange.Failed(refused);
        }

        foreach (var (_, to) in notes)
        {
            if (NoteNames.Problem(to) is { } problem) return Fail(ShellErrorKind.Invalid, $"{command}: {to.Value}: {problem}");
        }

        // A skill's files are read as instructions: no article goes into a skills location, alone or in a folder.
        var skillsVault = await store.SkillsVaultAsync(ct);
        if (notes.Any(n => n.From.Source is not null && SkillPaths.LocationOf(n.To, skillsVault) is not null)) return TreeChange.Failed(Refusals.ArticleIntoSkills(command));

        // One item, one note per vault (external notes design §3): an article whose item the target vault holds already,
        // its own note included within the vault, is refused on its own and skipped in a folder (§6.1).
        var skipped = new List<(VaultPath From, VaultPath Already)>();
        foreach (var (from, _) in notes.ToList())
        {
            if (from.Source is not { } its || await AlreadyAsync(from, its, target.Vault!, across, ct) is not { } already) continue;
            if (!folder) return TreeChange.Failed(Refusals.Of(command, Refusals.SourceCopied, $"{from.Path.Value}: {Refusals.SourceCopy(its.Type, already)}") with { Kind = ShellErrorKind.Refused });
            notes.RemoveAll(n => n.From.Path == from.Path);
            skipped.Add((from.Path, already));
        }

        // A source's files go with their note, to the same place beside its copy (external note images design), and only
        // into another vault: a folder's copy leaves out those of the notes it doesn't copy.
        var carried = new Dictionary<VaultPath, VaultPath>();
        if (folder) files.RemoveAll(f => f.From.SourceOf is { } of && (!across || !notes.Any(n => n.From.Path == of)));
        foreach (var (from, _) in files)
        {
            if (from.SourceOf is { } of && notes.FirstOrDefault(n => n.From.Path == of) is { From: not null } its) carried[from.Path] = its.To;
        }

        foreach (var (from, to) in files)
        {
            // Every file, as mv checks them: a folder copied into a skill's folder would make its SVGs text files.
            if (AttachmentFormat.RenameProblem(from.Path, from.Current.MediaType, from.Current.Size, to, skillsVault) is { } renameProblem) return Fail(ShellErrorKind.Invalid, $"{command}: {to.Value}: {renameProblem}");
            // A source's file keeps the place its source gave it, which the store checks.
            if (!carried.ContainsKey(from.Path) && NoteNames.NameProblem(to) is { } problem) return Fail(ShellErrorKind.Invalid, $"{command}: {FolderMarker.Shown(to)}: {problem}");
        }

        if (folder && NoteNames.NameProblem(target) is { } folderProblem) return Fail(ShellErrorKind.Invalid, $"{command}: {target.Value}: {folderProblem}");
        foreach (var path in notes.Select(n => n.To).Concat(files.Select(f => f.To)).Append(target))
        {
            if (await store.IsDamagedAsync(path, ct)) return Fail(ShellErrorKind.Conflict, Damage.Message(command, path));
        }

        // A folder on the way may not be a note or an attachment.
        foreach (var dir in FileOrFolder.FoldersAbove(target))
        {
            if (await store.GetAsync(dir, ct) is not null || await StoreAttachments.GetAsync(store, dir, ct) is not null)
            {
                return Fail(ShellErrorKind.Conflict, FileOrFolder.NotFolder(command, dir));
            }
        }

        var contents = notes.ToDictionary(n => n.To, n => n.From.Content);
        Across? plan = null;
        if (across)
        {
            // Skills cross vaults only as the person's deliberate step on the Skills screen (skills design §5).
            if (notes.Select(n => (n.From.Path, n.To)).Concat(files.Select(f => (f.From.Path, f.To))).Append((source, target))
                .Any(p => SkillPaths.LocationOf(p.Item1, skillsVault) is not null || SkillPaths.LocationOf(p.Item2, skillsVault) is not null))
            {
                return Fail(ShellErrorKind.Invalid, $"{command}: skills go to another vault on the Skills screen (Copy to… or Move to…), not with {command}");
            }

            plan = await PlanAcrossAsync(notes, files, bring, ct);
            if (plan.Changed is { } changed) return Changed(changed, command);
            contents = plan.Contents;
        }

        var now = Now;
        var vault = target.Segments[0];
        var (writer, reference) = (caller.WriterIn(vault), caller.ReferenceIn(vault));
        var batch = new NoteBatch { Changeset = await ChangesetAsync(target, ct), Overwrites = overwrite };
        if (overwrite)
        {
            if (caller.RefuseFolder(Rm, target) is { } refused) return TreeChange.Failed(refused);
            await TrashAsync(batch, target, ct);
        }
        else if (await ExistsAsync(target, ct))
        {
            return Fail(ShellErrorKind.Conflict, $"{command}: {target.Value} already exists");
        }

        batch.Creates.AddRange(notes.Select(n => new StoredNote(n.To, contents[n.To], 1, writer, now, [], Changeset: batch.Changeset, Ref: reference, Source: n.From.Source,
            Travels: command == Mv ? plan?.Travels.GetValueOrDefault(n.To) : (across ? plan?.Travels.GetValueOrDefault(n.To) : n.From.Travels)?.OfCopy(now))));
        // An article stays the source's in the other vault: the store checks the copy against the note it names.
        foreach (var (from, to) in notes.Where(n => n.From.Source is not null)) batch.SourceCopies[to] = from.Path;
        foreach (var (from, to) in plan is null ? files : [.. files, .. plan.Brought])
        {
            // The same bytes in the same vault are the same blob: a copy of an attachment shares its source's. Another
            // vault seals them under its own key, so they are read and stored there anew.
            var state = from.Current;
            if (across)
            {
                if (await StoreAttachments.ReadBytesAsync(store, from.Path, from.Current, ct) is not { } bytes) return Changed(from.Path, command);
                state = state with { BlobId = await ((IAttachmentStore)store).PutBlobAsync(vault, bytes, ct) };
            }

            batch.AttachmentCreates.Add(new StoredAttachment(to, state, 1, writer, now, [], batch.Changeset, reference, SourceOf: carried.GetValueOrDefault(from.Path)));
        }

        // A copy starts unmarked; what moves, and the files that come along with it, stays Not for AI (ADR 0148), as it is
        // marked now: the files' bytes may have taken a while.
        var marked = new HashSet<VaultPath>();
        if (command == Mv)
        {
            foreach (var (from, to) in notes)
            {
                if (from.NotForAi.Any || await store.GetAsync(from.Path, ct) is { NotForAi.Any: true }) Mark(from.Path, to);
            }

            foreach (var (from, to) in plan is null ? files : [.. files, .. plan.Brought])
            {
                if (from.NotForAi.Any || await StoreAttachments.GetAsync(store, from.Path, ct) is { NotForAi.Any: true }) Mark(from.Path, to);
            }
        }

        void Mark(VaultPath from, VaultPath to)
        {
            marked.Add(from);
            batch.NotForAi.Add(to);
        }

        if (folder && !deep)
        {
            var marker = FolderMarker.In(target);
            batch.AttachmentCreates.Add(new StoredAttachment(
                marker, FolderMarker.State(await ((IAttachmentStore)store).PutBlobAsync(vault, ReadOnlyMemory<byte>.Empty, ct)), 1, writer, now, [], batch.Changeset, reference));
        }

        if ((await CommitAsync(batch, target, ct)) is { } conflict) return Fail(ShellErrorKind.Conflict, $"{command}: nothing was copied: {conflict.Value} changed or appeared meanwhile; try again");
        var version = notes.Count + files.Count - carried.Count == 1 && !folder
            ? new NoteVersion(target.Value, notes.Count == 1 ? batch.Creates[0].Version : batch.AttachmentCreates[0].Version)
            : null;
        var message = $"copied {source.Value} to {target.Value}" + (plan is null ? "" : plan.Sentence(source.Vault!))
            + (skipped.Count == 0 ? "" : $"; skipped what {target.Vault} holds already: {string.Join(", ", skipped.Select(s => $"{s.From.Value} (already in {s.Already.Value})"))}");
        return new TreeChange(ShellResult.Ok(message) with { Version = version }, batch.Trashes)
        {
            Created = [.. batch.Creates.Select(n => n.Path), .. batch.AttachmentCreates.Select(a => a.Path)],
            Skipped = [.. skipped.Select(s => s.From)],
            NotForAi = marked,
        };
    }

    /// <summary>
    /// A drive is read-only, and its files stay on its server (the WebDAV drives design §6.2, §7): nothing is copied or
    /// moved into one, nor out of one into a vault by cp or mv (ADR 0206: cat and write instead). Refused before anything is read, so no
    /// file is fetched for a copy that can't be made.
    /// </summary>
    internal static async Task<ShellResult?> DriveRefusalAsync(INoteReader store, string command, VaultPath source, VaultPath target, CancellationToken ct)
    {
        // "/" names no vault: the command's own checks answer for it.
        if (target.Vault is { } into && await store.VaultInfoAsync(into, ct) is { Drive: true })
        {
            return Refusals.Of(command, Refusals.DriveReadOnly, Refusals.DriveIsReadOnly(into)) with { Kind = ShellErrorKind.Refused };
        }

        return source.Vault is { } from && await store.VaultInfoAsync(from, ct) is { Drive: true }
            ? Refusals.Of(command, Refusals.MountVault, $"{source.Value}: {Refusals.DriveFileStays(from)}") with { Kind = ShellErrorKind.Refused }
            : null;
    }

    /// <summary>Where the vault <paramref name="vault"/> holds the item of the article <paramref name="note"/> already, as
    /// the caller is shown it: its path, or the vault's where the note is hidden from her (ADR 0148); null if it doesn't.
    /// Within the article's own vault that is the article itself.</summary>
    private async Task<VaultPath?> AlreadyAsync(StoredNote note, NoteSource source, string vault, bool across, CancellationToken ct)
    {
        if (!across) return note.Path;
        if (source.Item is null || await store.SourceItemAsync(vault, source.Type, source.Item, ct) is not { } held) return null;
        return await store.GetAsync(held, ct) is null ? VaultPath.Root.Child(vault) : held;
    }

    /// <summary>Takes the notes in <paramref name="keep"/> out of what <paramref name="batch"/> trashes, the files their
    /// sources keep beside them and the markers of the folders above them with them.</summary>
    private static void Keep(NoteBatch batch, IReadOnlySet<VaultPath> keep)
    {
        batch.Trashes.RemoveAll(n => keep.Contains(n.Path));
        batch.AttachmentTrashes.RemoveAll(a => a.SourceOf is { } of && keep.Contains(of));
        batch.AttachmentTrashes.RemoveAll(a => FolderMarker.Is(a.Path) && keep.Any(k => Below(k, FolderMarker.FolderOf(a.Path))));
    }

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    private Task<Changeset> ChangesetAsync(VaultPath path, CancellationToken ct) =>
        Changeset.ForAsync(store, path.Segments[0], caller.ReferenceIn(path.Segments[0]), caller.WriterIn(path.Segments[0]), caller.ChangesetIdle, Now, ct);

    private Task<bool> TrashAsync(NoteBatch batch, VaultPath path, CancellationToken ct) => TrashAsync(store, batch, path, ct);

    /// <summary>Adds what is at <paramref name="path"/> to the batch's trash: the note, with the files its source keeps
    /// beside it, or the attachment (a folder may be named like a file: the path is the file only while one is stored
    /// there), or everything below the folder, markers included. A file the batch trashes already isn't added again.
    /// False if there is nothing. <see cref="NoteMover"/> trashes what a move replaces by it too.</summary>
    internal static async Task<bool> TrashAsync(INoteStore store, NoteBatch batch, VaultPath path, CancellationToken ct)
    {
        if (await store.GetAsync(path, ct) is { } note)
        {
            batch.Trashes.Add(note);
            batch.AttachmentTrashes.AddRange((await StoreAttachments.OfSourceAsync(store, note, ct)).Where(f => !batch.AttachmentTrashes.Any(a => a.Path == f.Path)));
            return true;
        }

        if (!FolderMarker.Is(path) && await StoreAttachments.GetAsync(store, path, ct) is { } file)
        {
            if (!batch.AttachmentTrashes.Any(a => a.Path == file.Path)) batch.AttachmentTrashes.Add(file);
            return true;
        }

        foreach (var below in await store.ListNotesUnderAsync(path, ct))
        {
            // Gone since it was listed: the batch has nothing to trash there.
            if (await store.GetAsync(below, ct) is { } each) batch.Trashes.Add(each);
        }

        batch.AttachmentTrashes.AddRange(await StoreAttachments.UnderAsync(store, path, ct));
        return batch.Trashes.Count > 0 || batch.AttachmentTrashes.Count > 0;
    }

    /// <summary>Writes the batch; the first path that stood in the way, or null if it was written.</summary>
    private async Task<VaultPath?> CommitAsync(NoteBatch batch, VaultPath path, CancellationToken ct)
    {
        var vault = path.Segments[0];
        var conflicts = await store.TryCommitAsync(batch, caller.WriterIn(vault), caller.ReferenceIn(vault), Now, ct);
        return conflicts.Count > 0 ? conflicts[0] : null;
    }

    private async Task<bool> ExistsAsync(VaultPath path, CancellationToken ct) =>
        await store.GetAsync(path, ct) is not null || await StoreAttachments.GetAsync(store, path, ct) is not null
        || (await store.ListNotesUnderAsync(path, ct)).Count > 0 || (await StoreAttachments.UnderAsync(store, path, ct)).Count > 0;

    private static bool Below(VaultPath path, VaultPath folder) => path.Value.StartsWith(folder.Value + "/", StringComparison.Ordinal);

    private static VaultPath Rebase(VaultPath path, VaultPath from, VaultPath to)
    {
        var result = to;
        foreach (var segment in path.Segments.Skip(from.Segments.Count)) result = result.Child(segment);
        return result;
    }

    private static TreeChange Changed(VaultPath path, string command = Cp) => Fail(ShellErrorKind.Conflict, $"{command}: nothing was copied: {path.Value} changed meanwhile; try again");

    private static TreeChange Fail(ShellErrorKind kind, string message) => TreeChange.Failed(ShellResult.Error(message) with { Kind = kind });
}
