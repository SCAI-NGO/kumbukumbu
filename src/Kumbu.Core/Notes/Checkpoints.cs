// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Diffs;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;

namespace Kumbu.Core.Notes;

/// <summary>A previewed restore of a folder: the call that made it and every note and attachment in scope, at its version
/// then.</summary>
public sealed record RestorePlan(string Scope, string Name, IReadOnlyList<(VaultPath Path, string Version)> Current, DateTime Created);

public enum RestoreChangeKind
{
    /// <summary>The note gets its content then.</summary>
    Changed,

    /// <summary>The note was removed since and comes back.</summary>
    Back,

    /// <summary>The note was made since and goes to the trash.</summary>
    Trash,

    /// <summary>The note was moved since (from <see cref="RestoreChange.From"/>) and moves back.</summary>
    Moved,
}

/// <summary>
/// One note or attachment a restore to a checkpoint changes, at its path in the checkpoint. <paramref name="Lines"/>:
/// the lines added and removed by the restore, for a note whose content changes (null for an attachment, and for a note
/// that only comes back, goes to the trash, or moves back unchanged).
/// </summary>
public sealed record RestoreChange(RestoreChangeKind Kind, VaultPath Path, VaultPath? From, (int Added, int Removed)? Lines);

/// <summary>
/// What a restore to a checkpoint would do, before it does it: the notes it changes (in text order), the links
/// outside that follow notes moved back, and the links outside that would lead nowhere. <paramref name="Plan"/>
/// applies it, null when there is nothing to restore. <paramref name="Skipped"/>: the articles it leaves as they are, as
/// their source changed their text since (external notes design §8), where they are now and their source's type, in text order.
/// </summary>
public sealed record RestorePreview(
    Checkpoint Checkpoint,
    string Where,
    IReadOnlyList<RestoreChange> Changes,
    int RewrittenLinks,
    IReadOnlyList<VaultPath> RewrittenIn,
    IReadOnlyList<string> Broken,
    string? Plan,
    IReadOnlyList<(VaultPath Path, string Source)> Skipped);

/// <summary>
/// Named checkpoints (concept §4): <c>mkcp</c>, <c>lscp</c>, <c>rmcp</c>, and what <c>diff</c> and
/// <c>restore</c> do with one. Reading from a checkpoint (<c>--checkpoint</c>) goes through a
/// <see cref="CheckpointView"/>.
/// </summary>
/// <param name="labels">How a checkpoint's maker is shown to the caller (collab design §8.2); the labels as they are by default.</param>
public sealed class Checkpoints(INoteStore store, NoteWriter writer, Plans plans, int limit = Checkpoints.DefaultLimit, IWriterLabels? labels = null)
{
    private readonly IWriterLabels _labels = labels ?? PlainWriterLabels.Instance;

    public const int DefaultLimit = 10;

    public int Limit => limit;

    public Task<IReadOnlyList<string>> VaultsAsync(CancellationToken ct) => store.ListVaultsAsync(ct);

    /// <summary>Whether a note exists at the path now (to tell "created since" from "no such note").</summary>
    public async Task<bool> ExistsNowAsync(VaultPath path, CancellationToken ct) => await store.ReadAsync(path, ct) is not null;

    /// <summary>The vaults that have a checkpoint of that name.</summary>
    public async Task<IReadOnlyList<string>> VaultsWithAsync(string name, CancellationToken ct) =>
        [.. (await store.ListCheckpointsAsync(VaultPath.Root, ct)).Where(c => c.Name == name).Select(c => c.Vault).Distinct()];

    public async Task<ShellResult> MakeAsync(VaultPath path, string name, CancellationToken ct)
    {
        if (writer.Caller.Refuse("mkcp", path) is { } refused) return refused;
        if (path.IsRoot) return ShellResult.Error("mkcp: a checkpoint covers a vault, a folder or a note, e.g. mkcp /Demo before-cleanup");
        if (!Checkpoint.IsValidName(name)) return ShellResult.Error($"mkcp: '{name}' is not a checkpoint name: {Checkpoint.NameRule}");

        var vault = path.Segments[0];
        if (!(await store.ListVaultsAsync(ct)).Contains(vault)) return ShellResult.Error($"mkcp: {path.Value}: No such file or directory");

        var existing = await store.ListCheckpointsAsync(VaultPath.Root.Child(vault), ct);
        if (existing.FirstOrDefault(c => c.Name == name) is { } taken)
        {
            return ShellResult.Error(
                $"mkcp: checkpoint '{name}' exists in {vault} (of {taken.Scope}, {History.Time(taken.CreatedAt)}); choose another name, or 'rmcp /{vault} {name}' first");
        }

        if (existing.Count >= limit)
        {
            return ShellResult.Error(
                $"mkcp: {vault} has {existing.Count} checkpoints, the limit; 'lscp /{vault}' lists them, 'rmcp /{vault} <name>' removes one");
        }

        IReadOnlyList<Note> notes = [];
        IReadOnlyList<StoredAttachment> attachments = [];
        var folder = false;
        if (await store.ReadAsync(path, ct) is { } content) notes = [new Note(path, content)];
        else if (await StoreAttachments.GetAsync(store, path, ct) is { } attachment) attachments = [attachment];
        else
        {
            if (await store.IsDamagedAsync(path, ct)) return ShellResult.Error(Damage.Message("mkcp", path));
            notes = await store.ReadNotesUnderAsync(path, ct);
            attachments = await StoreAttachments.UnderAsync(store, path, ct);
            folder = true;
            if (notes.Count == 0 && attachments.Count == 0 && path.Segments.Count > 1)
            {
                return ShellResult.Error($"mkcp: {path.Value}: No such file or directory{await Moves.HintAsync(store, path, ct)}");
            }
        }

        // An attachment is held by reference to its blob, which the vault keeps while the checkpoint exists.
        var checkpoint = new Checkpoint(
            name, path, folder, writer.Caller.WriterIn(path.Segments[0]), writer.Now,
            [.. notes.OrderBy(n => n.Path.Value, TextOrder.Default).Select(n => new CheckpointNote(n.Path, VersionToken.Of(n.Content)))])
        {
            Attachments = [.. attachments.OrderBy(a => a.Path.Value, TextOrder.Default).Select(a => new CheckpointAttachment(a.Path, a.Current))],
            Ref = writer.Caller.ReferenceIn(path.Segments[0]),
        };
        if (!await store.TryAddCheckpointAsync(checkpoint, notes, ct))
        {
            return ShellResult.Error($"mkcp: checkpoint '{name}' was made by someone else just now; choose another name");
        }

        var damaged = folder ? await store.CountDamagedAsync(VaultPath.Root.Child(vault), ct) : 0;
        var note = damaged > 0 ? $"; {Count(damaged, "damaged note")} in {vault} can't be part of it" : "";
        return ShellResult.Ok(
            $"checkpoint '{name}' of {checkpoint.Scope} ({Contents(checkpoint)}){note}; read from it with --checkpoint {name}, "
            + $"e.g. {(folder ? "ls" : "cat")} --checkpoint {name} {SectionLookup.Quote(path)}");
    }

    /// <summary>Who made <paramref name="checkpoint"/>, as the caller is shown it.</summary>
    private async Task<string> MakerAsync(Checkpoint checkpoint, CancellationToken ct) => (await _labels.RenderAsync(checkpoint.Path.Segments[0], checkpoint.CreatedBy, checkpoint.Ref, ct)).Display;

    public async Task<ShellResult> ListAsync(VaultPath path, CancellationToken ct)
    {
        var all = await store.ListCheckpointsAsync(path.IsRoot ? VaultPath.Root : VaultPath.Root.Child(path.Segments[0]), ct);
        var shown = path.Segments.Count <= 1 ? all : [.. all.Where(c => c.Covers(path) || Checkpoint.IsBelow(c.Path, path))];
        var lines = new List<string>();
        if (shown.Count == 0) lines.Add(path.IsRoot ? "(no checkpoints)" : $"(no checkpoints for {path.Value})");
        else
        {
            var nameWidth = shown.Max(c => c.Name.Length);
            var scopeWidth = shown.Max(c => c.Scope.Length);
            var by = new List<string>();
            foreach (var c in shown) by.Add(await MakerAsync(c, ct));
            var byWidth = by.Max(b => b.Length);
            lines.AddRange(shown.Select((c, i) =>
                $"{c.Name.PadRight(nameWidth)}  {c.Scope.PadRight(scopeWidth)}  {History.Time(c.CreatedAt)}  {by[i].PadRight(byWidth)}  {Contents(c)}"));
        }

        if (!path.IsRoot) lines.Add($"{all.Count} of {limit} checkpoints in {path.Segments[0]}");
        return ShellResult.Ok(Lines.Join(lines));
    }

    public async Task<ShellResult> RemoveAsync(VaultPath path, string name, CancellationToken ct)
    {
        if (writer.Caller.Refuse("rmcp", path) is { } refused) return refused;
        if (path.IsRoot) return ShellResult.Error("rmcp: give a path in the checkpoint's vault: rmcp /Demo <name>");
        var vault = path.Segments[0];
        if (await FindAsync(vault, name, ct) is not { } checkpoint) return ShellResult.Error(Missing("rmcp", vault, name));
        if (path.Segments.Count > 1 && !checkpoint.Covers(path))
        {
            return ShellResult.Error($"rmcp: checkpoint '{name}' covers {checkpoint.Scope}, not {path.Value}; give its path or the vault (rmcp /{vault} {name})");
        }

        return await store.TryRemoveCheckpointAsync(vault, name, ct)
            ? ShellResult.Ok($"removed checkpoint '{name}' (of {checkpoint.Scope}); the notes themselves are unchanged")
            : ShellResult.Error(Missing("rmcp", vault, name));
    }

    public async Task<Checkpoint?> FindAsync(string vault, string name, CancellationToken ct) =>
        (await store.ListCheckpointsAsync(VaultPath.Root.Child(vault), ct)).FirstOrDefault(c => c.Name == name);

    /// <summary>The checkpoint as a read-only tree, or the error a command should give.</summary>
    public async Task<(CheckpointView? View, ShellResult? Error)> OpenAsync(string command, string vault, string name, CancellationToken ct)
    {
        if (await FindAsync(vault, name, ct) is not { } checkpoint) return (null, ShellResult.Error(Missing(command, vault, name)));
        return (new CheckpointView(checkpoint, await store.ReadCheckpointAsync(checkpoint, ct), store as IAttachmentStore, await store.VaultRightsAsync(vault, ct)), null);
    }

    public static string Missing(string command, string vault, string name) =>
        $"{command}: no checkpoint '{name}' in {vault} ('lscp /{vault}' lists them)";

    /// <summary>
    /// What a command with <paramref name="path"/> works on: the path itself if the checkpoint covers it, or
    /// the checkpoint's own path if it lies below <paramref name="path"/>. Null if they don't meet.
    /// </summary>
    public static VaultPath? Scope(Checkpoint checkpoint, VaultPath path) =>
        checkpoint.Covers(path) ? path : checkpoint.Relates(path) ? checkpoint.Path : null;

    /// <summary><c>diff &lt;folder&gt; --checkpoint name</c>: which notes and attachments changed, appeared, went or moved
    /// since.</summary>
    public async Task<ShellResult> ChangesAsync(CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        var checkpoint = view.Checkpoint;
        var work = await PlanAsync(view, scope, ct);
        var rows = new List<(string Path, string Row)>();
        foreach (var (path, (now, then)) in work.Changed) rows.Add((path.Value, $"changed  {path.Value}  {Delta(then, now.Content)}"));
        foreach (var (path, then) in work.Back) rows.Add((path.Value, $"removed  {path.Value}  (-{TextDiff.Count(then, "").Removed})"));
        foreach (var note in work.Trash) rows.Add((note.Path.Value, $"new      {note.Path.Value}  +{TextDiff.Count("", note.Content).Added}"));
        foreach (var (to, (now, then)) in work.Moved)
        {
            rows.Add((to.Value, $"moved    {to.Value} → {now.Path.Value}{(then == now.Content ? "" : "  " + Delta(then, now.Content))}"));
        }

        var files = work.Attachments;
        foreach (var path in files.Changed.Keys) rows.Add((path.Value, $"changed  {FolderMarker.Shown(path)}"));
        foreach (var path in files.Back.Keys) rows.Add((path.Value, $"removed  {FolderMarker.Shown(path)}"));
        foreach (var attachment in files.Trash) rows.Add((attachment.Path.Value, $"new      {FolderMarker.Shown(attachment.Path)}"));
        foreach (var (to, (now, then)) in files.Moved)
        {
            rows.Add((to.Value, $"moved    {FolderMarker.Shown(to)} → {FolderMarker.Shown(now.Path)}{(then.Version == now.Version ? "" : "  changed")}"));
        }

        var where = Where(checkpoint, scope);
        if (rows.Count == 0) return ShellResult.Ok($"(no changes in {where} since checkpoint '{checkpoint.Name}')");
        return ShellResult.Ok(Lines.Join([
            $"changes in {where} since checkpoint '{checkpoint.Name}' ({History.Time(checkpoint.CreatedAt)}, {await MakerAsync(checkpoint, ct)}):",
            .. rows.OrderBy(r => r.Path, TextOrder.Default).Select(r => r.Row),
            $"diff <note> --checkpoint {checkpoint.Name} shows one note; restore --checkpoint {checkpoint.Name} <path> goes back",
        ]));
    }

    /// <summary>
    /// <c>restore --checkpoint name &lt;path&gt;</c>. A note or an attachment goes back at once (an undoable write); a
    /// folder gets a preview and a plan token first, and its apply makes the folder match the checkpoint exactly:
    /// changed notes and attachments get their content then, removed ones come back, newer ones go to the trash.
    /// </summary>
    public async Task<ShellResult> RestoreAsync(VaultPath path, string name, string? token, CancellationToken ct)
    {
        // Restoring Board.md itself answers as any restore that would change the board does.
        if (writer.Caller.Refuse("restore", path) is { } refused) return refused.Code == Refusals.Structural ? StructuralRefusal(path.Segments[0]) : refused;
        if (path.IsRoot) return ShellResult.Error("restore: give a path in the checkpoint's vault, e.g. restore --checkpoint before-cleanup /Demo");
        var by = writer.Caller.WriterIn(path.Segments[0]);
        var (view, error) = await OpenAsync("restore", path.Segments[0], name, ct);
        if (view is null) return error!;
        var checkpoint = view.Checkpoint;
        if (Scope(checkpoint, path) is not { } scope)
        {
            return ShellResult.Error($"restore: {path.Value} is not in checkpoint '{name}' (it covers {checkpoint.Scope})");
        }

        // Before telling a note from a folder: the path may name the vault while the checkpoint holds only Board.md.
        if (await RefuseStructuralAsync(view, scope, ct) is { } structural) return structural;
        var isAttachment = await view.GetAttachmentAsync(scope, ct) is not null || await StoreAttachments.GetAsync(store, scope, ct) is not null;
        var isNote = (!checkpoint.Folder && scope == checkpoint.Path) || await view.ReadAsync(scope, ct) is not null || await store.ReadAsync(scope, ct) is not null;
        if (isNote || isAttachment)
        {
            if (token is not null) return ShellResult.Error("restore: --plan is for folders; a note is restored at once");
            return isAttachment ? await RestoreAttachmentAsync(view, scope, by, ct) : await RestoreNoteAsync(view, scope, by, ct);
        }

        return token is null ? await PreviewAsync(view, scope, ct) : await ApplyAsync(view, scope, token, by, ct);
    }

    /// <summary>
    /// A folder restore is refused whole below maintain when it would change a structural file (collab design §3.3):
    /// a board whose columns came back without its cards, or the other way round, would be worse than no restore.
    /// </summary>
    private async Task<ShellResult?> RefuseStructuralAsync(CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        var vault = scope.Segments[0];
        if (writer.Caller.Level(vault) >= AccessLevel.Maintain || !await StructuralChangeAsync(view, scope, ct)) return null;
        return StructuralRefusal(vault);
    }

    private ShellResult StructuralRefusal(string vault) => Refusals.Of("restore", Refusals.Structural,
        $"This checkpoint changes the board's structure; only those who may maintain *{vault}* can restore it. {writer.Caller.StructuralLimit(vault)}".TrimEnd());

    /// <summary>
    /// The same refusal for what the plan does outside its scope: a note moved back out of the board's place, a link
    /// rewritten in a <c>Board.md</c> elsewhere. Every path the plan writes, moves or rewrites is asked, and refused whole
    /// where the caller is refused any of them (an agent's skill, ADR 0171).
    /// </summary>
    private ShellResult? RefusePlan(RestoreWork work, VaultPath scope)
    {
        var vault = scope.Segments[0];
        var files = work.Attachments;
        IEnumerable<VaultPath> touched =
        [
            .. work.Changed.Keys, .. work.Back.Keys, .. work.Trash.Select(n => n.Path),
            .. work.Moved.Keys, .. work.Moved.Values.Select(m => m.Now.Path), .. work.Rewrites.Keys,
            .. files.Changed.Keys, .. files.Back.Keys, .. files.Trash.Select(a => a.Path),
            .. files.Moved.Keys, .. files.Moved.Values.Select(m => m.Now.Path),
        ];
        if (touched.Select(p => writer.Caller.Refuse("restore", p)).FirstOrDefault(r => r is not null) is { } refused)
        {
            return refused.Code == Refusals.Structural ? StructuralRefusal(vault) : refused;
        }
        if (writer.Caller.Level(vault) >= AccessLevel.Maintain) return null;
        return touched.Any(StructuralFiles.IsStructural) ? StructuralRefusal(vault) : null;
    }

    /// <summary>Whether a structural file in <paramref name="scope"/> differs between the checkpoint and now, a file
    /// on one side only included.</summary>
    private async Task<bool> StructuralChangeAsync(CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        foreach (var path in StructuralFiles.Of(scope.Segments[0]).Where(p => p == scope || Checkpoint.IsBelow(p, scope)))
        {
            if (await view.ReadAsync(path, ct) != await store.ReadAsync(path, ct)) return true;
        }

        return false;
    }

    private async Task<ShellResult> RestoreNoteAsync(CheckpointView view, VaultPath path, string by, CancellationToken ct)
    {
        var name = view.Checkpoint.Name;
        var then = await view.ReadAsync(path, ct);
        var existing = await store.GetAsync(path, ct);
        if (then is null)
        {
            return existing is null
                ? ShellResult.Error($"restore: {path.Value}: No such file or directory, now or in checkpoint '{name}'")
                : NotIn(view, path);
        }

        var label = Writers.Marked(by, "restore");
        // An article that has left the vault, its path empty or a note of hers now: the checkpoint keeps its text, not its
        // source (external notes design §8).
        if (existing?.Source is null && view.Checkpoint.Sources.TryGetValue(path, out var source))
        {
            var from = NoteSources.Name(source);
            return ShellResult.Error(
                $"restore: {path.Value} was a {from} article in checkpoint '{name}', and only {from} writes its text: restore it from the trash or add it again");
        }

        if (existing is null)
        {
            if (await store.IsDamagedAsync(path, ct)) return ShellResult.Error(Damage.Message("restore", path));
            // Before the store, which would refuse it as a clash: the sentence says what is in the way.
            if (await writer.RoomAsync("restore", path, ct) is { } taken) return taken;
            var created = new StoredNote(path, then, 1, label, writer.Now, [], Ref: writer.Caller.ReferenceIn(path.Segments[0]));
            return (await store.TryCommitAsync(new NoteBatch { Creates = { created }, Checkpoint = name, FromCheckpoint = { path } }, label, writer.Caller.ReferenceIn(path.Segments[0]), writer.Now, ct)).Count == 0
                ? Written($"restored {path.Value} from checkpoint '{name}' (it had been removed)", created.Path, created.Version)
                : ShellResult.Error($"restore: {path.Value} was created by someone else just now; try again");
        }

        if (existing.Content == then) return Written($"{path.Value} is already as in checkpoint '{name}'", existing.Path, existing.Version);

        // In no changeset, like a restore of a version: a checkpoint of its own, so it can be undone on its own.
        var next = NoteWriter.Next(existing, then, label, writer.Caller.ReferenceIn(path.Segments[0]), writer.Now, changeset: null, keepCurrent: true);
        return (await store.TryCommitAsync(new NoteBatch { Replaces = { (existing, next) }, Checkpoint = name, FromCheckpoint = { path } }, label, writer.Caller.ReferenceIn(path.Segments[0]), writer.Now, ct)).Count == 0
            ? Written($"restored {path.Value} to checkpoint '{name}'", next.Path, next.Version)
            : ShellResult.Error($"restore: {path.Value} changed while restoring it; try again");
    }

    /// <summary>The answer for a file there now that the checkpoint doesn't hold: made since, or withheld from the caller
    /// (ADR 0153), whom it answers as for a hidden file, without "created since" and the advice to rm it.</summary>
    private static ShellResult NotIn(CheckpointView view, VaultPath path) => view.Checkpoint.Withheld.Contains(path)
        ? ShellResult.Error($"restore: {path.Value}: No such file or directory in checkpoint '{view.Checkpoint.Name}'")
        : ShellResult.Error($"restore: {path.Value} was not in checkpoint '{view.Checkpoint.Name}' (created since); rm it to match the checkpoint");

    /// <summary>An attachment back to its state in the checkpoint, by the rules of <see cref="RestoreNoteAsync"/>.</summary>
    private async Task<ShellResult> RestoreAttachmentAsync(CheckpointView view, VaultPath path, string by, CancellationToken ct)
    {
        var name = view.Checkpoint.Name;
        var then = (await view.GetAttachmentAsync(path, ct))?.Current;
        var existing = await StoreAttachments.GetAsync(store, path, ct);
        if (then is null) return NotIn(view, path);

        var label = Writers.Marked(by, "restore");
        if (existing is null)
        {
            if (await store.IsDamagedAsync(path, ct)) return ShellResult.Error(Damage.Message("restore", path));
            if (await writer.RoomAsync("restore", path, ct) is { } taken) return taken;
            var created = new StoredAttachment(path, then, 1, label, writer.Now, [], null, writer.Caller.ReferenceIn(path.Segments[0]));
            return (await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { created }, Checkpoint = name, FromCheckpoint = { path } }, label, writer.Caller.ReferenceIn(path.Segments[0]), writer.Now, ct)).Count == 0
                ? Written($"restored {path.Value} from checkpoint '{name}' (it had been removed)", path, created.Version)
                : ShellResult.Error($"restore: {path.Value} was created by someone else just now; try again");
        }

        if (existing.Version == then.Version) return Written($"{path.Value} is already as in checkpoint '{name}'", path, existing.Version);

        var next = AttachmentWriter.Next(existing, then, label, writer.Caller.ReferenceIn(path.Segments[0]), writer.Now, changeset: null, keepCurrent: true);
        return (await store.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (existing, next) }, Checkpoint = name, FromCheckpoint = { path } }, label, writer.Caller.ReferenceIn(path.Segments[0]), writer.Now, ct)).Count == 0
            ? Written($"restored {path.Value} to checkpoint '{name}'", path, next.Version)
            : ShellResult.Error($"restore: {path.Value} changed while restoring it; try again");
    }

    /// <summary>
    /// What a folder restore does. <see cref="Moved"/>: notes moved since the checkpoint (by the move records),
    /// by their checkpoint path; they move back, keeping their history, and the links the move rewrote follow
    /// them back (<see cref="Rewrites"/>, in notes outside the scope and in articles that keep their text; other notes
    /// inside get their content then). <see cref="Attachments"/>: the same for the attachments. <see cref="Broken"/>: links
    /// outside the scope or in such articles that would lead nowhere afterwards. <see cref="Skipped"/>: articles whose
    /// text only their source writes (ADR 0176), by path and source: those it changed since the checkpoint stay as and
    /// where they are, those that have left the vault since stay out, as a checkpoint keeps their text but not their
    /// source; the rest is restored (external notes design §8). An article changed only by link rewrites keeps its text
    /// too, its links following the notes moved back. A source's files never count on their own: they stay, move, go and
    /// come back with their note.
    /// </summary>
    private sealed record RestoreWork(
        Dictionary<VaultPath, (StoredNote Now, string Then)> Changed,
        Dictionary<VaultPath, string> Back,
        Dictionary<VaultPath, (StoredNote Now, string Then)> Moved,
        List<StoredNote> Trash,
        AttachmentWork Attachments,
        Dictionary<VaultPath, List<(Links.NoteLink Link, string Replacement)>> Rewrites,
        List<string> Broken,
        List<(VaultPath Path, string Source)> Skipped)
    {
        public bool IsEmpty => Changed.Count == 0 && Back.Count == 0 && Moved.Count == 0 && Trash.Count == 0 && Attachments.IsEmpty;

        public int ChangedCount => Changed.Count + Attachments.Changed.Count;

        public int BackCount => Back.Count + Attachments.Back.Count;

        public int MovedCount => Moved.Count + Attachments.Moved.Count;

        public int TrashCount => Trash.Count + Attachments.Trash.Count;

        /// <summary>Every note and attachment the apply depends on, at the version the preview saw.</summary>
        public IEnumerable<(VaultPath Path, string Version)> Current(InScope inScope) =>
            inScope.Now.Values.Concat(Moved.Values.Select(m => m.Now)).DistinctBy(n => n.Path).Select(n => (n.Path, n.Version))
                .Concat(inScope.AttachmentsNow.Values.Concat(Attachments.Moved.Values.Select(m => m.Now)).DistinctBy(a => a.Path).Select(a => (a.Path, a.Version)))
                .OrderBy(c => c.Path.Value, StringComparer.Ordinal);
    }

    /// <summary>What a folder restore does with attachments, as <see cref="RestoreWork"/> with notes.</summary>
    private sealed record AttachmentWork(
        Dictionary<VaultPath, (StoredAttachment Now, AttachmentState Then)> Changed,
        Dictionary<VaultPath, AttachmentState> Back,
        Dictionary<VaultPath, (StoredAttachment Now, AttachmentState Then)> Moved,
        List<StoredAttachment> Trash)
    {
        public bool IsEmpty => Changed.Count == 0 && Back.Count == 0 && Moved.Count == 0 && Trash.Count == 0;
    }

    private const int MaxMoveHops = 10;

    private async Task<RestoreWork> PlanAsync(CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        var checkpoint = view.Checkpoint;
        var both = await BothAsync(view, scope, ct);
        var (then, now) = (both.Then, both.Now);
        var changed = new Dictionary<VaultPath, (StoredNote, string)>();
        var back = new Dictionary<VaultPath, string>();
        var moved = new Dictionary<VaultPath, (StoredNote Now, string Then)>();
        var skipped = new List<StoredNote>();
        var gone = new List<(VaultPath Path, string Source)>();
        // Only the source writes an article's text (ADR 0176): one it changed since stays as and where it is; one whose
        // text changed only by link rewrites keeps it too, and only its links follow the notes moved back.
        var relinking = new List<StoredNote>();
        var relinked = new HashSet<VaultPath>();
        foreach (var (path, content) in then)
        {
            if (now.TryGetValue(path, out var existing))
            {
                if (existing.Content == content) continue;
                // A note of hers where an article stood: the article has left, and its text isn't hers to write.
                if (existing.Source is null && checkpoint.Sources.TryGetValue(path, out var left)) gone.Add((path, left));
                else if (existing.Source is null) changed[path] = (existing, content);
                else if (SourceChanged(existing, checkpoint.CreatedAt)) skipped.Add(existing);
                else relinking.Add(existing);
            }
            else if (await MovedToAsync(path, checkpoint, then.ContainsKey, p => store.GetAsync(p, ct), ct) is { } note && moved.Values.All(m => m.Now.Path != note.Path))
            {
                if (note.Source is null || note.Content == content) moved[path] = (note, content);
                else if (SourceChanged(note, checkpoint.CreatedAt)) skipped.Add(note);
                else
                {
                    moved[path] = (note, note.Content);
                    relinked.Add(path);
                }
            }
            else if (checkpoint.Sources.TryGetValue(path, out var source)) gone.Add((path, source));
            else back[path] = content;
        }

        var files = new AttachmentWork([], [], [], []);
        foreach (var (path, state) in both.AttachmentsThen)
        {
            if (SourceFolders.IsWithin(path)) continue;
            if (both.AttachmentsNow.TryGetValue(path, out var existing))
            {
                if (existing.Version != state.Version) files.Changed[path] = (existing, state);
            }
            else if (await MovedToAsync(path, checkpoint, both.AttachmentsThen.ContainsKey, p => StoreAttachments.GetAsync(store, p, ct), ct) is { } attachment
                && files.Moved.Values.All(m => m.Now.Path != attachment.Path))
            {
                files.Moved[path] = (attachment, state);
            }
            else files.Back[path] = state;
        }

        // An article moved back takes the files its source keeps beside it along.
        foreach (var (to, (note, _)) in moved.Where(m => m.Value.Now.Source is not null))
        {
            foreach (var file in await StoreAttachments.OfSourceAsync(store, note, ct))
            {
                files.Moved[SourceFolders.Rebased(file.Path, note.Path, to, note.Source!.Type)!] = (file, file.Current);
            }
        }

        var leaving = moved.Values.Select(m => m.Now.Path).Concat(files.Moved.Values.Select(m => m.Now.Path)).ToHashSet();
        var withheld = checkpoint.Withheld;
        var staying = skipped.Concat(relinking).Select(n => n.Path).ToHashSet();
        var trash = now.Values.Where(n => !then.ContainsKey(n.Path) && !leaving.Contains(n.Path) && !withheld.Contains(n.Path) && !staying.Contains(n.Path)).ToList();
        // A folder an article stays in keeps its marker.
        bool Holds(VaultPath marker) => FolderMarker.Is(marker) && staying.Any(p => Checkpoint.IsBelow(p, FolderMarker.FolderOf(marker)));
        files.Trash.AddRange(both.AttachmentsNow.Values.Where(a =>
            !SourceFolders.IsWithin(a.Path) && !both.AttachmentsThen.ContainsKey(a.Path) && !leaving.Contains(a.Path) && !withheld.Contains(a.Path) && !Holds(a.Path)));
        foreach (var article in trash.Where(n => n.Source is not null)) files.Trash.AddRange(await StoreAttachments.OfSourceAsync(store, article, ct));

        var rewrites = new Dictionary<VaultPath, List<(Links.NoteLink, string)>>();
        var broken = new List<string>();
        var vault = VaultPath.Root.Child(scope.Segments[0]);
        var notes = await store.ReadNotesUnderAsync(vault, ct);
        var attachments = await StoreAttachments.PathsUnderAsync(store, vault, ct);
        bool Outside(VaultPath p) => !(p == scope || Checkpoint.IsBelow(p, scope)) && !leaving.Contains(p);
        if (moved.Count > 0 || files.Moved.Count > 0)
        {
            var map = moved.ToDictionary(m => m.Value.Now.Path, m => m.Key);
            foreach (var (to, (attachment, _)) in files.Moved) map[attachment.Path] = to;
            foreach (var (path, list) in NoteMover.Rewrites((await store.GraphAsync(vault, ct)).Extracts, map, attachments))
            {
                // An article that stays takes the rewrites as a note outside does; one moved back takes its own with it.
                if (Outside(path) || staying.Contains(path)) rewrites[path] = list;
                else if (relinked.Contains(path) && NoteMover.Apply(moved[path].Now.Content, list) is { } content) moved[path] = (moved[path].Now, content);
            }
        }

        // Links outside the scope that lead to a note or attachment now and nowhere after the restore.
        var trashed = trash.Select(t => t.Path).Concat(files.Trash.Select(t => t.Path)).ToHashSet();
        var afterPaths = notes.Select(n => n.Path).Where(p => !trashed.Contains(p) && !leaving.Contains(p)).Concat(back.Keys).Concat(moved.Keys).Distinct().ToList();
        var afterAttachments = attachments?.Where(p => !trashed.Contains(p) && !leaving.Contains(p)).Concat(files.Back.Keys).Concat(files.Moved.Keys).Distinct().ToList();
        // The aliases after the restore are those of the content each note will have then.
        var afterContent = notes.ToDictionary(n => n.Path, n => n.Content);
        foreach (var (path, (_, content)) in changed) afterContent[path] = content;
        foreach (var (path, content) in back) afterContent[path] = content;
        foreach (var (path, (_, content)) in moved) afterContent[path] = content;
        var before = new Links.LinkResolver(vault.Segments[0], notes.Select(n => n.Path), attachments, Links.NoteAliases.Of(notes, ct));
        var after = new Links.LinkResolver(
            vault.Segments[0], afterPaths, afterAttachments, Links.NoteAliases.Of(afterContent.Select(c => new Note(c.Key, c.Value)), ct));
        foreach (var note in notes.Where(n => Outside(n.Path) || staying.Contains(n.Path)).OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            var content = rewrites.TryGetValue(note.Path, out var list) ? NoteMover.Apply(note.Content, list) ?? note.Content : note.Content;
            foreach (var link in Links.NoteLink.Parse(content))
            {
                if (link.Target.Trim().Length == 0) continue;
                var was = before.Resolve(note.Path, link);
                if (!Leads(was) || Leads(after.Resolve(note.Path, link))) continue;
                var why = trashed.Contains(was.Target!) ? "going to the trash" : "gone after the restore";
                broken.Add($"  {note.Path.Value}:{link.Line + 1}: {link.Raw} (now {was.Target!.Value}, {why})");
            }
        }

        return new RestoreWork(
            changed, back, moved, trash, files, rewrites, broken, [.. skipped.Select(n => (n.Path, n.Source!.Type)).Concat(gone).OrderBy(n => n.Path.Value, TextOrder.Default)]);
    }

    /// <summary>Whether the source wrote <paramref name="article"/>'s text since <paramref name="since"/>: a version of its
    /// own, not a link rewrite made in its name.</summary>
    private static bool SourceChanged(StoredNote article, DateTime since) =>
        (article.LastWriteAt >= since && NoteMover.SourceWrote(article.Ref, article.Message))
        || article.History.Any(h => h.WrittenAt >= since && NoteMover.SourceWrote(h.Ref, h.Message));

    /// <summary>Whether a link leads to one note or attachment.</summary>
    private static bool Leads(Links.LinkResolution r) => r.Kind is Links.LinkKind.Note or Links.LinkKind.Attachment && r.Target is not null;

    /// <summary>The note or attachment a checkpoint path was moved to since the checkpoint, following later moves; null if
    /// it wasn't moved, or the one there now is another one (in the checkpoint at its own path, <paramref name="heldThen"/>).</summary>
    private async Task<T?> MovedToAsync<T>(
        VaultPath path, Checkpoint checkpoint, Func<VaultPath, bool> heldThen, Func<VaultPath, Task<T?>> get, CancellationToken ct)
        where T : class
    {
        var at = path;
        var since = checkpoint.CreatedAt;
        for (var hop = 0; hop < MaxMoveHops; hop++)
        {
            if (await store.FindMoveAsync(at, ct) is not { } move || move.MovedAt < since) return null;
            at = move.To;
            since = move.MovedAt;
            if (await get(at) is { } found) return heldThen(at) && checkpoint.Covers(at) ? null : found;
        }

        return null;
    }

    /// <summary>
    /// The restore of a whole checkpoint, as the web app offers it: a preview with a plan first, for a note too
    /// (where <c>restore --checkpoint</c> restores at once), applied by <see cref="ApplyWholeAsync"/>.
    /// </summary>
    public async Task<(RestorePreview? Preview, ShellResult? Error)> PreviewWholeAsync(string vault, string name, CancellationToken ct)
    {
        var vaultPath = VaultPath.Root.Child(vault);
        if (writer.Caller.Refuse("restore", vaultPath) is { } refused) return (null, refused);
        var (view, error) = await OpenAsync("restore", vault, name, ct);
        if (view is null) return (null, error);
        if (await RefuseStructuralAsync(view, view.Checkpoint.Path, ct) is { } structural) return (null, structural);
        var (preview, current, refusedPlan) = await PreviewOfAsync(view, view.Checkpoint.Path, ct);
        if (preview is null) return (null, refusedPlan);
        if (preview.Plan is { } token) plans.Add(token, new RestorePlan(view.Checkpoint.Path.Value, name, current, writer.Now), writer.Now);
        return (preview, null);
    }

    /// <summary>Applies the plan of <see cref="PreviewWholeAsync"/>: all of it, or nothing if a note changed since.</summary>
    public async Task<ShellResult> ApplyWholeAsync(string vault, string name, string token, CancellationToken ct)
    {
        var vaultPath = VaultPath.Root.Child(vault);
        if (writer.Caller.Refuse("restore", vaultPath) is { } refused) return refused;
        var (view, error) = await OpenAsync("restore", vault, name, ct);
        if (view is null) return error!;
        if (await RefuseStructuralAsync(view, view.Checkpoint.Path, ct) is { } structural) return structural;
        return await ApplyAsync(view, view.Checkpoint.Path, token, writer.Caller.WriterIn(view.Checkpoint.Path.Segments[0]), ct);
    }

    /// <summary>The preview of a restore of <paramref name="scope"/>, and the versions its plan depends on.</summary>
    private async Task<(RestorePreview? Preview, IReadOnlyList<(VaultPath Path, string Version)> Current, ShellResult? Refused)> PreviewOfAsync(
        CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        var checkpoint = view.Checkpoint;
        var work = await PlanAsync(view, scope, ct);
        if (RefusePlan(work, scope) is { } refused) return (null, [], refused);
        var changes = new List<RestoreChange>();
        foreach (var (path, (now, then)) in work.Changed) changes.Add(new(RestoreChangeKind.Changed, path, null, TextDiff.Count(now.Content, then)));
        foreach (var path in work.Back.Keys) changes.Add(new(RestoreChangeKind.Back, path, null, null));
        foreach (var note in work.Trash) changes.Add(new(RestoreChangeKind.Trash, note.Path, null, null));
        foreach (var (to, (now, then)) in work.Moved)
        {
            changes.Add(new(RestoreChangeKind.Moved, to, now.Path, now.Content == then ? null : TextDiff.Count(now.Content, then)));
        }

        var files = work.Attachments;
        changes.AddRange(files.Changed.Keys.Select(path => new RestoreChange(RestoreChangeKind.Changed, path, null, null)));
        changes.AddRange(files.Back.Keys.Select(path => new RestoreChange(RestoreChangeKind.Back, path, null, null)));
        changes.AddRange(files.Trash.Select(a => new RestoreChange(RestoreChangeKind.Trash, a.Path, null, null)));
        changes.AddRange(files.Moved.Select(m => new RestoreChange(RestoreChangeKind.Moved, m.Key, m.Value.Now.Path, null)));

        var current = work.Current(await BothAsync(view, scope, ct)).ToList();
        var token = work.IsEmpty
            ? null
            : VersionToken.Of(string.Join('\n', [scope.Value, checkpoint.Name, checkpoint.CreatedAt.Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture), .. current.Select(c => $"{c.Path.Value} {c.Version}")]));
        var preview = new RestorePreview(
            checkpoint,
            Where(checkpoint, scope),
            [.. changes.OrderBy(c => c.Path.Value, TextOrder.Default)],
            work.Rewrites.Values.Sum(l => l.Count),
            [.. work.Rewrites.Keys.OrderBy(p => p.Value, StringComparer.Ordinal)],
            [.. work.Broken.Select(b => b[2..])],
            token,
            work.Skipped);
        return (preview, current, null);
    }

    private async Task<ShellResult> PreviewAsync(CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        var checkpoint = view.Checkpoint;
        var (preview, current, refused) = await PreviewOfAsync(view, scope, ct);
        if (preview is null) return refused!;
        var where = preview.Where;
        if (preview.Plan is not { } token)
        {
            return ShellResult.Ok(Left(preview.Skipped) is { } left
                ? $"{where}: nothing to restore to checkpoint '{checkpoint.Name}'; {left}"
                : $"{where} already matches checkpoint '{checkpoint.Name}'; nothing to restore");
        }

        var lines = new List<string>
        {
            $"restore {where} to checkpoint '{checkpoint.Name}' ({History.Time(checkpoint.CreatedAt)}, {await MakerAsync(checkpoint, ct)}):",
        };
        lines.AddRange(preview.Changes.Select(c => c.Kind switch
        {
            RestoreChangeKind.Changed => $"  changed     {FolderMarker.Shown(c.Path)}{(c.Lines is { } delta ? "  " + Delta(delta) : "")}",
            RestoreChangeKind.Back => $"  back        {FolderMarker.Shown(c.Path)}",
            RestoreChangeKind.Trash => $"  to trash    {FolderMarker.Shown(c.Path)}  (created since)",
            _ => $"  moved back  {c.From!.Value} → {c.Path.Value}{(c.Lines is { } delta ? "  " + Delta(delta) : "")}",
        }));
        if (preview.RewrittenLinks > 0)
        {
            lines.Add($"Links follow the notes moved back: {Count(preview.RewrittenLinks, "link")} rewritten in {string.Join(", ", preview.RewrittenIn.Select(p => p.Value))}.");
        }

        if (Left(preview.Skipped) is { } skipped) lines.Add(char.ToUpperInvariant(skipped[0]) + skipped[1..] + ".");
        if (preview.Broken.Count > 0)
        {
            lines.Add($"After the restore, {Count(preview.Broken.Count, "link")} outside {where} would lead nowhere:");
            lines.AddRange(preview.Broken.Select(b => "  " + b));
        }

        lines.AddRange([
            "",
            $"plan: {token}",
            $"To apply: restore --checkpoint {checkpoint.Name} --plan {token} {SectionLookup.Quote(scope)}",
            "It changes exactly these notes, or nothing if one of them changed since. Notes going to the trash stay there for 30 days.",
        ]);
        var text = Lines.Join(lines);
        if (text.Length > OutputLimit.MaxChars)
        {
            return ShellResult.Error($"restore: {Count(preview.Changes.Count, "note")} differ from checkpoint '{checkpoint.Name}', too many for one preview; restore a smaller folder");
        }

        plans.Add(token, new RestorePlan(scope.Value, checkpoint.Name, current, writer.Now), writer.Now);
        return ShellResult.Ok(text);
    }

    private async Task<ShellResult> ApplyAsync(CheckpointView view, VaultPath scope, string token, string by, CancellationToken ct)
    {
        var checkpoint = view.Checkpoint;
        var at = writer.Now;
        if (plans.Take<RestorePlan>(token, at) is not { } plan) return ShellResult.Error(plans.Unavailable("restore", token, at));
        if (plan.Scope != scope.Value || plan.Name != checkpoint.Name)
        {
            plans.Return(token, plan, plan.Created);
            return ShellResult.Error("restore: this plan was made for another path or checkpoint; make the same call as the preview, with --plan");
        }

        var work = await PlanAsync(view, scope, ct);
        if (RefusePlan(work, scope) is { } refused) return refused;
        var current = work.Current(await BothAsync(view, scope, ct)).ToDictionary(c => c.Path, c => c.Version);
        var planned = plan.Current.ToDictionary(c => c.Path, c => c.Version);
        var changed = current.Where(c => planned.GetValueOrDefault(c.Key) != c.Value).Select(c => c.Key)
            .Concat(planned.Keys.Where(p => !current.ContainsKey(p)))
            .Select(p => p.Value).Distinct().Order(StringComparer.Ordinal).ToList();
        if (changed.Count > 0) return Failed(token, string.Join(", ", changed), at);

        var label = Writers.Marked(by, "restore");
        var batch = new NoteBatch { Checkpoint = checkpoint.Name };
        foreach (var (now1, then) in work.Changed.Values) batch.Replaces.Add((now1, NoteWriter.Next(now1, then, label, writer.Caller.ReferenceIn(scope.Segments[0]), at, changeset: null, keepCurrent: true)));
        foreach (var (path, then) in work.Back) batch.Creates.Add(new StoredNote(path, then, 1, label, at, [], Ref: writer.Caller.ReferenceIn(scope.Segments[0])));
        foreach (var (to, (moving, then)) in work.Moved)
        {
            var target = moving.Content == then
                ? moving with { Path = to, Revision = moving.Revision + 1 }
                : moving.Source is not null
                    ? NoteMover.Relinked(moving, then, at) with { Path = to }
                    : NoteWriter.Next(moving, then, label, writer.Caller.ReferenceIn(scope.Segments[0]), at, changeset: null, keepCurrent: true) with { Path = to };
            // An article moved back takes only the move's link rewrites (ADR 0176): the store lets them pass.
            if (moving.Source is not null && moving.Content != then) batch.LinkRewrites.Add(to);
            batch.Moves.Add((moving, target));
        }

        foreach (var (path, list) in work.Rewrites)
        {
            if (await store.GetAsync(path, ct) is not { } linking || NoteMover.Apply(linking.Content, list) is not { } content) return Failed(token, path.Value, at);
            if (linking.Source is null)
            {
                batch.Replaces.Add((linking, NoteWriter.Next(linking, content, label, writer.Caller.ReferenceIn(scope.Segments[0]), at, changeset: null, keepCurrent: true) with { Travels = linking.Travels?.Rewritten(list, content) }));
                continue;
            }

            // Only link targets change in an article (ADR 0176): the store lets the rewrite pass, as a move's, as the source's own.
            batch.Replaces.Add((linking, NoteMover.Relinked(linking, content, at)));
            batch.LinkRewrites.Add(path);
        }

        batch.Trashes.AddRange(work.Trash);

        // Attachments by the same rules; a state that comes back names the blob the checkpoint kept.
        var files = work.Attachments;
        foreach (var (now1, then) in files.Changed.Values) batch.AttachmentReplaces.Add((now1, AttachmentWriter.Next(now1, then, label, writer.Caller.ReferenceIn(scope.Segments[0]), at, changeset: null, keepCurrent: true)));
        foreach (var (path, then) in files.Back) batch.AttachmentCreates.Add(new StoredAttachment(path, then, 1, label, at, [], null, writer.Caller.ReferenceIn(scope.Segments[0])));
        foreach (var (to, (moving, then)) in files.Moved)
        {
            var target = moving.Version == then.Version
                ? moving with { Path = to, Revision = moving.Revision + 1 }
                : AttachmentWriter.Next(moving, then, label, writer.Caller.ReferenceIn(scope.Segments[0]), at, changeset: null, keepCurrent: true) with { Path = to };
            batch.AttachmentMoves.Add((moving, target));
        }

        batch.AttachmentTrashes.AddRange(files.Trash);
        batch.FromCheckpoint.UnionWith([
            .. work.Changed.Keys, .. work.Back.Keys, .. work.Moved.Where(m => m.Value.Now.Content != m.Value.Then).Select(m => m.Key),
            .. files.Changed.Keys, .. files.Back.Keys, .. files.Moved.Where(m => m.Value.Now.Version != m.Value.Then.Version).Select(m => m.Key),
        ]);
        IReadOnlyList<VaultPath> conflicts;
        try
        {
            conflicts = await store.TryCommitAsync(batch, label, writer.Caller.ReferenceIn(scope.Segments[0]), at, ct);
        }
        catch (Publishing.PublishedNoteException e)
        {
            // The plan is used up: a retry says why, rather than that it is unknown.
            plans.Failed(token, e.Message, at);
            throw;
        }

        if (conflicts.Count > 0) return Failed(token, string.Join(", ", conflicts.Select(c => c.Value)), at);

        var message = $"restored {Where(checkpoint, scope)} to checkpoint '{checkpoint.Name}': {work.ChangedCount} changed, "
            + $"{work.BackCount} back, {work.MovedCount} moved back, {work.TrashCount} to the trash";
        if (work.Rewrites.Count > 0)
        {
            message += $"; rewrote {Count(work.Rewrites.Values.Sum(l => l.Count), "link")} in {string.Join(", ", work.Rewrites.Keys.Select(p => p.Value).Order(StringComparer.Ordinal))}";
        }

        if (Left(work.Skipped) is { } left) message += "; " + left;

        plans.Applied(token, message, at);
        return ShellResult.Ok(message);
    }

    /// <summary>What a restore says of the articles it leaves as they are, e.g. "left 1 article as it is, as only Wikipedia
    /// writes its text: /Work/Schiller.md"; null for none.</summary>
    private static string? Left(IReadOnlyList<(VaultPath Path, string Source)> skipped) => skipped.Count switch
    {
        0 => null,
        1 => $"left 1 article as it is, as only {NoteSources.Name(skipped[0].Source)} writes its text: {skipped[0].Path.Value}",
        _ => $"left {skipped.Count} articles as they are, as only {string.Join(" and ", skipped.Select(s => NoteSources.Name(s.Source)).Distinct())} writes their text: "
            + string.Join(", ", skipped.Select(s => s.Path.Value)),
    };

    private ShellResult Failed(string token, string paths, DateTime at)
    {
        var reason = $"{paths} changed or appeared since the preview";
        plans.Failed(token, reason, at);
        return ShellResult.Error($"restore: nothing was restored: {reason}; preview again");
    }

    private static string Delta(string from, string to) => Delta(TextDiff.Count(from, to));

    private static string Delta((int Added, int Removed) lines) => $"+{lines.Added} -{lines.Removed}";

    /// <summary>The notes and attachments in scope as the checkpoint holds them and as they are now.</summary>
    private sealed record InScope(
        Dictionary<VaultPath, string> Then,
        Dictionary<VaultPath, StoredNote> Now,
        Dictionary<VaultPath, AttachmentState> AttachmentsThen,
        Dictionary<VaultPath, StoredAttachment> AttachmentsNow);

    private async Task<InScope> BothAsync(CheckpointView view, VaultPath scope, CancellationToken ct)
    {
        var then = new Dictionary<VaultPath, string>();
        if (await view.ReadAsync(scope, ct) is { } single) then[scope] = single;
        foreach (var note in await view.ReadNotesUnderAsync(scope, ct)) then[note.Path] = note.Content;

        var now = new Dictionary<VaultPath, StoredNote>();
        IEnumerable<VaultPath> paths = await store.ReadAsync(scope, ct) is not null ? [scope] : await store.ListNotesUnderAsync(scope, ct);
        foreach (var path in paths)
        {
            if (await store.GetAsync(path, ct) is { } note) now[path] = note;
        }

        var attachmentsThen = view.Checkpoint.Attachments
            .Where(a => a.Path == scope || Checkpoint.IsBelow(a.Path, scope))
            .ToDictionary(a => a.Path, a => a.State);
        IEnumerable<StoredAttachment> attachments = await StoreAttachments.GetAsync(store, scope, ct) is { } file
            ? [file]
            : await StoreAttachments.UnderAsync(store, scope, ct);
        return new InScope(then, now, attachmentsThen, attachments.ToDictionary(a => a.Path));
    }

    private static string Where(Checkpoint checkpoint, VaultPath scope) =>
        scope == checkpoint.Path ? checkpoint.Scope : scope.Value + "/";

    private static ShellResult Written(string message, VaultPath path, string version) =>
        ShellResult.Ok(message) with { Version = new NoteVersion(path.Value, version) };

    /// <summary>What a checkpoint holds, e.g. "3 notes", "3 notes, 1 attachment" or "1 attachment"; kept folders are no content.</summary>
    private static string Contents(Checkpoint checkpoint) => (checkpoint.Notes.Count, checkpoint.Attachments.Count(a => !FolderMarker.Is(a.Path))) switch
    {
        (var notes, 0) => Count(notes, "note"),
        (0, var attachments) => Count(attachments, "attachment"),
        var (notes, attachments) => $"{Count(notes, "note")}, {Count(attachments, "attachment")}",
    };

    private static string Count(int n, string noun) => n == 1 ? $"1 {noun}" : $"{n} {noun}s";
}
