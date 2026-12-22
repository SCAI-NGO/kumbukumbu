// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Notes;

public enum RevertChangeKind
{
    /// <summary>The file gets its state from before the changeset.</summary>
    Back,

    /// <summary>The file the changeset added (or brought back from the trash) goes to the trash.</summary>
    Trash,

    /// <summary>The file the changeset deleted comes back from the trash, with its history.</summary>
    Restore,

    /// <summary>The file the changeset renamed moves back (from <see cref="RevertChange.From"/>), with its state from before.</summary>
    Move,
}

/// <summary>Why a file of the changeset is left as it is.</summary>
public enum RevertSkipReason
{
    /// <summary>It changed since, by anyone (the changeset's own writer included).</summary>
    Changed,

    /// <summary>It moved on since.</summary>
    Moved,

    /// <summary>It was deleted since.</summary>
    Deleted,

    /// <summary>Something is at the path it would come back to, or the vault holds the item of the article it would bring
    /// back again (external notes design §6.1).</summary>
    Taken,

    /// <summary>Its state before the changeset is no longer kept (the history's limit, or the trash's).</summary>
    Lost,
}

/// <summary>What a revert does to one file: at <paramref name="Path"/> afterwards; a move comes from <paramref name="From"/>.
/// <paramref name="FileKind"/> as in <see cref="ActivityFile.FileKind"/>.</summary>
public sealed record RevertChange(RevertChangeKind Kind, VaultPath Path, VaultPath? From, string FileKind);

/// <summary>A file of the changeset the revert leaves as it is, where it is now; <paramref name="By"/>: who changed, moved,
/// deleted or took its place, as the caller is shown them (null when no one is to name), and <paramref name="ByKind"/> its
/// kind for the caller (<see cref="IWriterLabels"/>).</summary>
public sealed record RevertSkip(VaultPath Path, RevertSkipReason Reason, string? By, string FileKind, string? ByKind = null);

/// <summary>What reverting a changeset would do; <paramref name="Plan"/> applies it, null when there is nothing to revert.</summary>
public sealed record RevertPreview(IReadOnlyList<RevertChange> Changes, IReadOnlyList<RevertSkip> Skipped, string? Plan);

/// <summary>A previewed revert: the vault, the changeset and what the preview found, per file (path, then the change or
/// the reason with the state it depends on), so that the apply can tell whether anything changed since.</summary>
public sealed record RevertPlan(string Vault, string Changeset, IReadOnlyList<(string Path, string State)> Expected, DateTime Created);

/// <summary>The outcome of an apply: its message and how many files went back, or the error; <paramref name="Changed"/>
/// names the files that changed since the preview (the error then asks to preview again).</summary>
public sealed record RevertResult(ShellResult Result, int Reverted, IReadOnlyList<string> Changed);

/// <summary>
/// Reverts a changeset (teamwork design §2, ADR 0126): every file of it goes back to its state before, in one batch, as long
/// as it is still as the changeset left it; a file changed, moved or deleted since, or whose earlier state is no longer
/// kept, is named and left as it is. A preview and a plan first, as a folder restore to a checkpoint. The revert is written
/// as a restore, in no changeset, so it is a row of its own in the vault's activity and every note keeps the state it
/// replaced. Write access to the vault, and maintain where it would write a structural file.
/// </summary>
/// <param name="labels">How the writers named in a preview are shown to the caller (collab design §8.2).</param>
public sealed class ChangesetReverter(INoteStore store, NoteWriter writer, Plans plans, IWriterLabels? labels = null)
{
    private const string Tool = "revert";

    /// <summary>The length of <see cref="Changeset.Short"/>, the least of an id a changeset is found by.</summary>
    private const int ShortId = 8;

    private readonly IWriterLabels _labels = labels ?? PlainWriterLabels.Instance;

    public async Task<(RevertPreview? Preview, ShellResult? Error)> PreviewAsync(string vault, string id, CancellationToken ct)
    {
        var root = VaultPath.Root.Child(vault);
        if (writer.Caller.Refuse(Tool, root) is { } refused) return (null, refused);
        if (await WorkAsync(root, id, ct) is not { } work) return (null, Missing(vault, id));
        if (RefuseStructural(work, vault) is { } structural) return (null, structural);

        var skipped = new List<RevertSkip>();
        foreach (var skip in work.Skips)
        {
            var (by, kind) = skip.Label is null ? (null, null) : await _labels.RenderAsync(vault, skip.Label, skip.Ref, ct);
            skipped.Add(new RevertSkip(skip.Path, skip.Reason, by, skip.FileKind, kind));
        }

        string? token = null;
        if (work.Steps.Count > 0)
        {
            var expected = work.Expected.ToList();
            token = VersionToken.Of(string.Join('\n', [vault, id, .. expected.Select(e => $"{e.Path} {e.State}")]));
            plans.Add(token, new RevertPlan(vault, id, expected, writer.Now), writer.Now);
        }

        return (new RevertPreview(
            [.. work.Steps.Select(s => new RevertChange(s.Kind, s.Path, s.From, s.FileKind)).OrderBy(c => c.Path.Value, TextOrder.Default)],
            [.. skipped.OrderBy(s => s.Path.Value, TextOrder.Default)],
            token), null);
    }

    /// <summary>Applies the plan of <see cref="PreviewAsync"/>: all of it, or nothing if anything it depends on changed since.</summary>
    public async Task<RevertResult> ApplyAsync(string vault, string id, string token, CancellationToken ct)
    {
        var root = VaultPath.Root.Child(vault);
        if (writer.Caller.Refuse(Tool, root) is { } refused) return new(refused, 0, []);
        var at = writer.Now;
        if (plans.Take<RevertPlan>(token, at) is not { } plan) return new(ShellResult.Error(plans.Unavailable(Tool, token, at)) with { Kind = ShellErrorKind.Conflict }, 0, []);
        if (plan.Vault != vault || plan.Changeset != id)
        {
            plans.Return(token, plan, plan.Created);
            return new(ShellResult.Error($"{Tool}: this plan was made for another changeset; preview it again") with { Kind = ShellErrorKind.Invalid }, 0, []);
        }

        if (await WorkAsync(root, id, ct) is not { } work)
        {
            plans.Failed(token, "the changeset is no longer in the vault's activity", at);
            return new(Missing(vault, id), 0, []);
        }

        if (RefuseStructural(work, vault) is { } structural) return new(structural, 0, []);

        var now = work.Expected.ToHashSet();
        var then = plan.Expected.ToHashSet();
        var changed = now.Except(then).Concat(then.Except(now)).Select(e => e.Path).Distinct().Order(StringComparer.Ordinal).ToList();
        if (changed.Count > 0) return Failed(token, changed, at);

        var label = Writers.Marked(writer.Caller.WriterIn(vault), "restore");
        var reference = writer.Caller.ReferenceIn(vault);
        // In no changeset, as every restore: the revert is a row of its own, and each note keeps the state it replaced.
        var batch = new NoteBatch();
        foreach (var step in work.Steps) step.Write(batch, label, reference, at);
        if (await ReplayLinkRewritesAsync(root, batch, at, ct) is { } gone) return Failed(token, [gone.Value], at);
        IReadOnlyList<VaultPath> conflicts;
        try
        {
            conflicts = await store.TryCommitAsync(batch, label, reference, at, ct);
        }
        catch (Publishing.PublishedNoteException e)
        {
            plans.Failed(token, e.Message, at);
            throw;
        }

        if (conflicts.Count > 0) return Failed(token, [.. conflicts.Select(c => c.Value)], at);

        var message = $"reverted changeset {id[..Math.Min(8, id.Length)]}: {Count(work.Steps.Count, "file")} back"
            + (work.Skips.Count > 0 ? $", {Count(work.Skips.Count, "file")} left as {(work.Skips.Count == 1 ? "it is" : "they are")}" : "");
        plans.Applied(token, message, at);
        return new(ShellResult.Ok(message), work.Steps.Count, []);
    }

    /// <summary>
    /// The revert's moves replayed through <see cref="NoteMover"/>'s link rewrites in the articles of the vault (external
    /// notes design §8): only the source changes an article's text, so an article the revert moves back takes its text now
    /// with the links the reverse move rewrites rather than its state before, and an article that links to a note moved
    /// back has that link rewritten, both as the source's own (<see cref="NoteBatch.LinkRewrites"/>, as a move's). Every
    /// other note keeps its state from before the changeset. The path of an article that changed meanwhile, else null.
    /// </summary>
    private async Task<VaultPath?> ReplayLinkRewritesAsync(VaultPath root, NoteBatch batch, DateTime at, CancellationToken ct)
    {
        var map = batch.Moves.Select(m => (From: m.Current.Path, To: m.Target.Path))
            .Concat(batch.AttachmentMoves.Select(m => (From: m.Current.Path, To: m.Target.Path)))
            .ToDictionary(m => m.From, m => m.To);
        if (map.Count == 0) return null;
        // What the revert trashes is gone: links to it aren't followed, as a move over it leaves them (NoteMover.MoveOverAsync).
        var trashed = batch.Trashes.Select(t => t.Path).Concat(batch.AttachmentTrashes.Select(t => t.Path)).ToHashSet();
        var graph = await store.GraphAsync(root, ct);
        var rewrites = NoteMover.Rewrites(
            graph.Extracts.Where(e => !trashed.Contains(e.Key)).ToDictionary(), map, [.. graph.Attachments.Where(p => !trashed.Contains(p))]);

        for (var i = 0; i < batch.Moves.Count; i++)
        {
            var (current, target) = batch.Moves[i];
            if (current.Source is null) continue;
            var content = rewrites.TryGetValue(target.Path, out var own) ? NoteMover.Apply(current.Content, own) : current.Content;
            if (content is null) return current.Path;
            batch.Moves[i] = (current, content == current.Content
                ? current with { Path = target.Path, Revision = current.Revision + 1 }
                : NoteMover.Relinked(current, content, at) with { Path = target.Path });
            if (content != current.Content) batch.LinkRewrites.Add(target.Path);
        }

        var written = batch.Replaces.Select(r => r.Current.Path).Concat(batch.Trashes.Select(t => t.Path)).ToHashSet();
        foreach (var (path, list) in rewrites.Where(r => !map.ContainsValue(r.Key) && !written.Contains(r.Key)))
        {
            if (await store.GetForUpkeepAsync(path, ct) is not { Source: not null } article) continue;
            if (NoteMover.Apply(article.Content, list) is not { } content) return path;
            batch.Replaces.Add((article, NoteMover.Relinked(article, content, at)));
            batch.LinkRewrites.Add(path);
        }

        return null;
    }

    private RevertResult Failed(string token, IReadOnlyList<string> changed, DateTime at)
    {
        var reason = $"changed since the preview: {string.Join(", ", changed)}";
        plans.Failed(token, reason, at);
        return new(ShellResult.Error($"{Tool}: nothing was reverted, as {reason}; preview again") with { Kind = ShellErrorKind.Conflict }, 0, changed);
    }

    private static ShellResult Missing(string vault, string id) =>
        ShellResult.Error($"{Tool}: there is no changeset {id} in the activity of {vault}") with { Kind = ShellErrorKind.NotFound };

    private static string Count(int n, string noun) => n == 1 ? $"1 {noun}" : $"{n} {noun}s";

    /// <summary>The revert is refused whole below maintain when it would write a structural file, as a checkpoint's restore is;
    /// and whole where the caller is refused any path it writes (an agent's skill, ADR 0171).</summary>
    private ShellResult? RefuseStructural(Work work, string vault)
    {
        var paths = work.Steps.SelectMany(s => s.From is { } from ? [s.Path, from] : new[] { s.Path }).ToList();
        if (paths.Select(p => writer.Caller.Refuse(Tool, p)).FirstOrDefault(r => r is not null) is { } refused) return refused;
        if (writer.Caller.Level(vault) >= AccessLevel.Maintain) return null;
        var structural = paths.FirstOrDefault(StructuralFiles.IsStructural);
        return structural is null ? null : Refusals.StructuralChange(Tool, vault, writer.Caller.StructuralLimit(vault), structural);
    }

    /// <summary>A step of the revert: what it does to one file, the state it depends on, and how it goes into the batch.</summary>
    private sealed record Step(RevertChangeKind Kind, VaultPath Path, VaultPath? From, string FileKind, string State, Action<NoteBatch, string, WriterRef, DateTime> Write)
    {
        /// <summary>The source of the article a restore brings back.</summary>
        public NoteSource? Source { get; init; }

        /// <summary>The paths the step empties.</summary>
        public VaultPath? Leaves => Kind switch { RevertChangeKind.Trash => Path, RevertChangeKind.Move => From, _ => null };

        /// <summary>The path the step fills where nothing is now.</summary>
        public VaultPath? Places => Kind is RevertChangeKind.Restore or RevertChangeKind.Move ? Path : null;

        /// <summary>The files of the article it moves, trashes or restores, which go with it (<see cref="SourceFolders"/>):
        /// where each is now, and where it is afterwards (null for one it trashes, or restores from the trash).</summary>
        public IReadOnlyList<(VaultPath? From, VaultPath? To)> Files { get; init; } = [];
    }

    private sealed record Skip(VaultPath Path, RevertSkipReason Reason, string? Label, WriterRef? Ref, string FileKind, string State);

    private sealed record Work(List<Step> Steps, List<Skip> Skips)
    {
        public IEnumerable<(string Path, string State)> Expected =>
            Steps.Select(s => ((s.From ?? s.Path).Value, $"{s.Kind} {s.Path.Value} {s.State}"))
                .Concat(Skips.Select(s => (s.Path.Value, $"{s.Reason} {s.State}")))
                .OrderBy(e => e.Item1, StringComparer.Ordinal).ThenBy(e => e.Item2, StringComparer.Ordinal);
    }

    /// <summary>The vault as it is now: its notes, attachments, trash and moves, everything the activity folds.</summary>
    private sealed record Snapshot(
        Dictionary<VaultPath, StoredNote> Notes, IReadOnlyList<TrashedNote> Trash, IReadOnlyList<MoveRecord> Moves,
        Dictionary<VaultPath, StoredAttachment> Attachments, IReadOnlyList<TrashedAttachment> AttachmentTrash)
    {
        public bool Holds(VaultPath path) => Notes.ContainsKey(path) || Attachments.ContainsKey(path);

        /// <summary>The files the source of the article <paramref name="note"/> keeps beside it, as <see cref="StoreAttachments.OfSourceAsync"/>.</summary>
        public IReadOnlyList<StoredAttachment> FilesOf(StoredNote note) => note.Source is { } source
            ? [.. Attachments.Values.Where(a => a.SourceOf == note.Path && SourceFolders.Rebased(a.Path, note.Path, note.Path, source.Type) is not null)]
            : [];

        /// <summary>Who wrote what is at <paramref name="path"/> now.</summary>
        public (string? Label, WriterRef? Ref) WriterAt(VaultPath path) =>
            Notes.TryGetValue(path, out var note) ? (note.LastWriter, note.Ref)
            : Attachments.TryGetValue(path, out var file) ? (file.LastWriter, file.Ref)
            : (null, null);
    }

    private async Task<Snapshot> SnapshotAsync(VaultPath root, CancellationToken ct)
    {
        var notes = new Dictionary<VaultPath, StoredNote>();
        // A drive is written on its server only: no changeset of its to revert, and each file read would ask the server.
        var drive = await store.VaultInfoAsync(root.Segments[0], ct) is { Drive: true };
        foreach (var path in drive ? [] : await store.ListNotesUnderAsync(root, ct))
        {
            if (await store.GetAsync(path, ct) is { } note) notes[path] = note;
        }

        return new Snapshot(
            notes, await store.ListTrashAsync(root, ct), await store.ListMovesAsync(root, ct),
            (await StoreAttachments.UnderAsync(store, root, ct)).ToDictionary(a => a.Path),
            store is IAttachmentStore files ? await files.ListAttachmentTrashAsync(root, ct) : []);
    }

    /// <summary>What reverting the changeset <paramref name="id"/> does now; null if the vault's activity has no such changeset.</summary>
    private async Task<Work?> WorkAsync(VaultPath root, string id, CancellationToken ct)
    {
        var vault = await SnapshotAsync(root, ct);
        // By its id, or by the short id a note's history shows (Changeset.Short) while one changeset of the vault has it.
        var rows = Activity.Rows(
                [.. vault.Notes.Values], vault.Trash, vault.Moves, null, int.MaxValue, attachments: [.. vault.Attachments.Values], attachmentTrash: vault.AttachmentTrash)
            .Where(r => r.Id is { } full && (full == id || (id.Length >= ShortId && full.StartsWith(id, StringComparison.Ordinal))))
            .ToList();
        if ((rows.FirstOrDefault(r => r.Id == id) ?? (rows.Count == 1 ? rows[0] : null)) is not { } row) return null;

        var steps = new List<Step>();
        var skips = new List<Skip>();
        var folders = new List<ActivityFile>();
        foreach (var file in row.Files)
        {
            // A source's files go with their article, by its step (as a checkpoint's restore takes them), never on their own.
            if (SourceFolders.IsWithin(Parse(file.Path))) continue;
            if (file.FileKind == "folder" && file.Kind == ActivityFileKind.Added) folders.Add(file);
            else if (Decide(vault, row, file) is { } decided)
            {
                if (decided.Step is not null) steps.Add(decided.Step);
                if (decided.Skip is not null) skips.Add(decided.Skip);
            }
        }

        // One item, one note per vault (external notes design §6.1): an article the vault holds again since stays in the trash.
        foreach (var step in steps.Where(s => s.Source?.Item is not null).ToList())
        {
            if (await store.SourceItemAsync(root.Vault!, step.Source!.Type, step.Source.Item!, ct) is not { } held) continue;
            steps.Remove(step);
            var (label, reference) = vault.WriterAt(held);
            skips.Add(new Skip(step.Path, RevertSkipReason.Taken, label, reference, step.FileKind, $"{held.Value} {Version(vault, held)}"));
        }

        // Moves and restores need their place free once the revert's own trashes and moves have left; one refused keeps its
        // file where it is, which may take another's place in turn, so until nothing changes.
        for (var refused = true; refused;)
        {
            refused = false;
            var leaving = steps.Select(s => s.Leaves).OfType<VaultPath>().ToHashSet();
            var claimed = new HashSet<VaultPath>();
            foreach (var step in steps.Where(s => s.Places is not null).ToList())
            {
                var path = step.Places!;
                var clash = !claimed.Add(path) ? path
                    : vault.Holds(path) && !leaving.Contains(path) ? path
                    : FileOrFolder.Clash([path], leaving, p => vault.Holds(p) && !leaving.Contains(p), vault.Notes.Keys.Concat(vault.Attachments.Keys));
                if (clash is null) continue;
                steps.Remove(step);
                var (label, reference) = vault.WriterAt(clash);
                skips.Add(new Skip(step.From ?? step.Path, RevertSkipReason.Taken, label, reference, step.FileKind, $"{clash.Value} {Version(vault, clash)}"));
                refused = true;
                break;
            }
        }

        // A folder the changeset made goes when nothing else is in it after the revert; inner folders first.
        foreach (var folder in folders.OrderByDescending(f => f.Path.Count(c => c == '/')))
        {
            var marker = Parse(folder.Path);
            var inside = FolderMarker.FolderOf(marker).Value + "/";
            var leaving = steps.Select(s => s.Leaves).Concat(steps.SelectMany(s => s.Files.Select(f => f.From))).OfType<VaultPath>().ToHashSet();
            var after = vault.Notes.Keys.Concat(vault.Attachments.Keys).Where(p => !leaving.Contains(p))
                .Concat(steps.Select(s => s.Places).Concat(steps.SelectMany(s => s.Files.Select(f => f.To))).OfType<VaultPath>())
                .Any(p => p != marker && p.Value.StartsWith(inside, StringComparison.Ordinal));
            if (!vault.Attachments.TryGetValue(marker, out var held))
            {
                if (DeletedSince(vault, marker, id, folder.FileKind) is { } deleted) skips.Add(deleted);
            }
            else if (after) skips.Add(new Skip(marker, RevertSkipReason.Changed, null, null, folder.FileKind, "not empty"));
            else steps.Add(new Step(RevertChangeKind.Trash, marker, null, folder.FileKind, held.Version, (b, _, _, _) => b.AttachmentTrashes.Add(held)));
        }

        return new Work(steps, skips);
    }

    private static VaultPath Parse(string path) => VaultPath.TryParse(path, out var parsed) ? parsed : throw new InvalidOperationException($"Not a path: {path}");

    private static string Version(Snapshot vault, VaultPath path) =>
        vault.Notes.TryGetValue(path, out var note) ? note.Version : vault.Attachments.TryGetValue(path, out var file) ? file.Version : "-";

    /// <summary>What the revert does with one file of the changeset (but a folder it made), or why it leaves it.</summary>
    private static (Step? Step, Skip? Skip)? Decide(Snapshot vault, ActivityRow row, ActivityFile file)
    {
        var id = row.Id!;
        var path = Parse(file.Path);
        var kind = file.FileKind;

        if (file.Kind == ActivityFileKind.Deleted) return Restore(vault, id, path, file);
        if (file.Version is null) return (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, "no version"));

        var now = Live.At(vault, path);
        if (now is null) return (null, DeletedSince(vault, path, id, kind) ?? new Skip(path, RevertSkipReason.Deleted, null, null, kind, "gone"));
        // An article is moved back with its text as it is now (ReplayLinkRewritesAsync), so what its source wrote since, an
        // update or a link, doesn't hold its rename; its history tells it from a different article put at its path since.
        var renamedArticle = file.Kind == ActivityFileKind.Renamed && now.Note?.Source is not null;
        if (now.Version != file.Version && !(renamedArticle && now.Has(file.Version))) return (null, new Skip(path, RevertSkipReason.Changed, now.Label, now.Ref, kind, now.Version));
        if (MovedSince(vault, row, path) is { } move) return (null, new Skip(path, RevertSkipReason.Moved, move.MovedBy, move.Ref, kind, now.Version));

        switch (file.Kind)
        {
            case ActivityFileKind.Added:
            case ActivityFileKind.Restored:
                return (new Step(RevertChangeKind.Trash, path, null, kind, now.Version, now.Trash) { Files = [.. now.Files.Select(f => ((VaultPath?)f.Path, (VaultPath?)null))] }, null);

            case ActivityFileKind.Changed:
                if (file.Before == file.Version) return null;
                if (file.BeforeLost || file.Before is null || !now.Has(file.Before)) return (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, now.Version));
                return (new Step(RevertChangeKind.Back, path, null, kind, now.Version, now.Back(file.Before)), null);

            case ActivityFileKind.Renamed:
                var from = Parse(file.From!);
                if (!renamedArticle && (file.Before is null || (file.Before != file.Version && (file.BeforeLost || !now.Has(file.Before)))))
                {
                    return (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, now.Version));
                }

                return (new Step(RevertChangeKind.Move, from, path, kind, now.Version, now.Move(from, renamedArticle ? now.Version : file.Before!))
                {
                    Files = [.. now.Files.Select(f => ((VaultPath?)f.Path, (VaultPath?)now.Rebased(f, from)))],
                }, null);

            default:
                return null;
        }
    }

    /// <summary>A file the changeset deleted comes back from its trash entry, with its state from before the changeset.</summary>
    private static (Step? Step, Skip? Skip) Restore(Snapshot vault, string id, VaultPath path, ActivityFile file)
    {
        var kind = file.FileKind;
        var note = vault.Trash.Where(t => t.Note.Path == path && t.Changeset?.Id == id).MaxBy(t => t.DeletedAt);
        var attachment = vault.AttachmentTrash.Where(t => t.Attachment.Path == path && t.Changeset?.Id == id).MaxBy(t => t.DeletedAt);
        if (note is null && attachment is null)
        {
            var (label, reference) = vault.WriterAt(path);
            return vault.Holds(path)
                ? (null, new Skip(path, RevertSkipReason.Taken, label, reference, kind, Version(vault, path)))
                : (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, "no trash entry"));
        }

        if (file.BeforeLost || file.Before is null) return (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, "lost"));
        if (note is not null)
        {
            var before = note.Note.Version == file.Before ? note.Note.Content : note.Note.History.FirstOrDefault(h => VersionToken.Of(h.Content) == file.Before)?.Content;
            if (before is null) return (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, "lost"));
            // An article's files come back with it: those its removal trashed.
            List<TrashedAttachment> files = note.Note.Source is null ? [] : [.. vault.AttachmentTrash
                .Where(t => t.Attachment.SourceOf == path && t.Changeset?.Id == id && t.DeletedAt == note.DeletedAt)];
            return (new Step(RevertChangeKind.Restore, path, null, kind, Entry(note.Note.Version, note.DeletedAt), (b, label, reference, at) =>
            {
                var restored = before == note.Note.Content
                    ? NoteWriter.Restored(note.Note, label, reference, at, null)
                    : NoteWriter.Next(note.Note, before, label, reference, at, changeset: null, keepCurrent: true) with { Restored = true };
                b.Restores.Add((note, restored));
                foreach (var trashed in files) b.AttachmentRestores.Add((trashed, AttachmentWriter.Restored(trashed.Attachment, label, reference, at, null)));
            })
            {
                Source = note.Note.Source,
                Files = [.. files.Select(t => ((VaultPath?)null, (VaultPath?)t.Attachment.Path))],
            }, null);
        }

        var file1 = attachment!;
        var state = file1.Attachment.Version == file.Before ? file1.Attachment.Current : file1.Attachment.History.FirstOrDefault(h => h.State.Version == file.Before)?.State;
        if (state is null) return (null, new Skip(path, RevertSkipReason.Lost, null, null, kind, "lost"));
        return (new Step(RevertChangeKind.Restore, path, null, kind, Entry(file1.Attachment.Version, file1.DeletedAt), (b, label, reference, at) =>
        {
            var restored = state.Version == file1.Attachment.Version
                ? AttachmentWriter.Restored(file1.Attachment, label, reference, at, null)
                : AttachmentWriter.Next(file1.Attachment, state, label, reference, at, changeset: null, keepCurrent: true) with { Restored = true };
            b.AttachmentRestores.Add((file1, restored));
        }), null);
    }

    private static string Entry(string version, DateTime deletedAt) => $"{version} {deletedAt.Ticks.ToString(CultureInfo.InvariantCulture)}";

    /// <summary>The removal since the changeset of what was at <paramref name="path"/>, as a skip; null if none is recorded.</summary>
    private static Skip? DeletedSince(Snapshot vault, VaultPath path, string id, string kind)
    {
        var note = vault.Trash.Where(t => t.Note.Path == path && t.Changeset?.Id != id).MaxBy(t => t.DeletedAt);
        var file = vault.AttachmentTrash.Where(t => t.Attachment.Path == path && t.Changeset?.Id != id).MaxBy(t => t.DeletedAt);
        if (note is null && file is null) return null;
        return note is not null && (file is null || note.DeletedAt >= file.DeletedAt)
            ? new Skip(path, RevertSkipReason.Deleted, note.DeletedBy, note.Ref, kind, Entry(note.Note.Version, note.DeletedAt))
            : new Skip(path, RevertSkipReason.Deleted, file!.DeletedBy, file.Ref, kind, Entry(file.Attachment.Version, file.DeletedAt));
    }

    /// <summary>The latest move into <paramref name="path"/> by another write than the changeset's, made after it began.
    /// A move by someone else between the changeset's first write and its write of this file counts too: in doubt, the file stays.</summary>
    private static MoveRecord? MovedSince(Snapshot vault, ActivityRow row, VaultPath path) =>
        vault.Moves.Where(m => m.To == path && m.Changeset?.Id != row.Id && m.MovedAt >= row.From).MaxBy(m => m.MovedAt);

    /// <summary>A note or attachment as it is now, with what the revert can do with it.</summary>
    private sealed record Live(string Version, string Label, WriterRef? Ref, StoredNote? Note, StoredAttachment? Attachment)
    {
        public static Live? At(Snapshot vault, VaultPath path) =>
            vault.Notes.TryGetValue(path, out var note) ? new Live(note.Version, note.LastWriter, note.Ref, note, null) { Files = vault.FilesOf(note) }
            : vault.Attachments.TryGetValue(path, out var file) ? new Live(file.Version, file.LastWriter, file.Ref, null, file)
            : null;

        /// <summary>The files of the article it is, as they are now: they go wherever it goes.</summary>
        public IReadOnlyList<StoredAttachment> Files { get; private init; } = [];

        /// <summary>Where <paramref name="file"/>, one of its <see cref="Files"/>, lies once it is at <paramref name="to"/>.</summary>
        public VaultPath Rebased(StoredAttachment file, VaultPath to) => SourceFolders.Rebased(file.Path, Note!.Path, to, Note.Source!.Type)!;

        /// <summary>Whether its history keeps the state <paramref name="version"/>.</summary>
        public bool Has(string version) =>
            Note is not null ? Note.History.Any(h => VersionToken.Of(h.Content) == version) : Attachment!.History.Any(h => h.State.Version == version);

        public Action<NoteBatch, string, WriterRef, DateTime> Trash => (b, _, _, _) =>
        {
            if (Note is not null)
            {
                b.Trashes.Add(Note);
                b.AttachmentTrashes.AddRange(Files);
            }
            else b.AttachmentTrashes.Add(Attachment!);
        };

        public Action<NoteBatch, string, WriterRef, DateTime> Back(string version) => (b, label, reference, at) =>
        {
            if (Note is not null) b.Replaces.Add((Note, NoteWriter.Next(Note, ContentOf(version), label, reference, at, changeset: null, keepCurrent: true)));
            else b.AttachmentReplaces.Add((Attachment!, AttachmentWriter.Next(Attachment!, StateOf(version), label, reference, at, changeset: null, keepCurrent: true)));
        };

        /// <summary>Moves it to <paramref name="to"/>, with the state <paramref name="version"/>: a plain move when that is its state now.</summary>
        public Action<NoteBatch, string, WriterRef, DateTime> Move(VaultPath to, string version) => (b, label, reference, at) =>
        {
            if (Note is not null)
            {
                var target = Note.Version == version
                    ? Note with { Path = to, Revision = Note.Revision + 1 }
                    : NoteWriter.Next(Note, ContentOf(version), label, reference, at, changeset: null, keepCurrent: true) with { Path = to };
                b.Moves.Add((Note, target));
                foreach (var file in Files) b.AttachmentMoves.Add((file, file with { Path = Rebased(file, to), Revision = file.Revision + 1 }));
            }
            else
            {
                var target = Attachment!.Version == version
                    ? Attachment with { Path = to, Revision = Attachment.Revision + 1 }
                    : AttachmentWriter.Next(Attachment, StateOf(version), label, reference, at, changeset: null, keepCurrent: true) with { Path = to };
                b.AttachmentMoves.Add((Attachment, target));
            }
        };

        private string ContentOf(string version) => Note!.History.First(h => VersionToken.Of(h.Content) == version).Content;

        private AttachmentState StateOf(string version) => Attachment!.History.First(h => h.State.Version == version).State;
    }
}
