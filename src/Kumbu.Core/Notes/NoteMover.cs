// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Graph;
using Kumbu.Core.Links;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;

namespace Kumbu.Core.Notes;

/// <summary>
/// <c>mv</c>: moves one note or attachment, or a folder of them, within a vault and rewrites every link whose target
/// the move would change. Everything (moves, link rewrites, move records) is one batch: all or nothing.
/// </summary>
public sealed partial class NoteMover(INoteStore store, TimeProvider time, ICaller caller)
{
    /// <summary>The clock moves are made by, for the commands that build on them.</summary>
    internal TimeProvider Time => time;

    public Task<ShellResult> MoveAsync(VaultPath source, VaultPath target, bool rewriteLinks, CancellationToken ct) =>
        MoveAsync(source, target, rewriteLinks, card: false, replacing: null, "mv", exact: false, ct);

    /// <summary>A move on behalf of <paramref name="command"/>, a command building on mv (archive), which its refusals
    /// and its history mark name. <paramref name="exact"/>: to exactly <paramref name="target"/>, never into a folder
    /// there; a folder found there is refused as a conflict.</summary>
    public Task<ShellResult> MoveAsync(VaultPath source, VaultPath target, bool rewriteLinks, string command, bool exact, CancellationToken ct) =>
        MoveAsync(source, target, rewriteLinks, card: false, replacing: null, command, exact, ct);

    /// <summary>A card's move by the board (to its archive): a card operation, so it needs <c>write</c> only, even where
    /// the move rewrites a link in <c>Board.md</c> (decided by the controller, after concept §7). A person's own
    /// <c>mv</c> that rewrites such a link is structural.</summary>
    internal Task<ShellResult> MoveCardAsync(VaultPath source, VaultPath target, CancellationToken ct) =>
        MoveAsync(source, target, rewriteLinks: true, card: true, replacing: null, "mv", exact: false, ct);

    /// <summary>
    /// WebDAV's <c>MOVE</c> over what is at <paramref name="target"/> (<c>Overwrite: T</c>, WebDAV design §3.6 case 5;
    /// <c>mv</c> never overwrites): the note, attachment or folder at <paramref name="source"/> to exactly
    /// <paramref name="target"/>, never into a folder there, links rewritten as <see cref="MoveAsync(VaultPath, VaultPath, bool, CancellationToken)"/>
    /// rewrites them, and what was at the target to the trash in the same batch. Every check of the move, and the
    /// caller's right to remove what is there, runs before anything is written: a refused move costs the target nothing.
    /// </summary>
    public async Task<ShellResult> MoveOverAsync(VaultPath source, VaultPath target, CancellationToken ct)
    {
        if (target.Segments.Count < 2) return ShellResult.Error($"mv: {target.Value}/ is a vault; a vault can't be replaced");
        if (caller.RefuseFolder("rm", target) is { } refused) return refused;
        // Before anything is read: the source's note would be fetched from its drive's server.
        if (await TreeWriter.DriveRefusalAsync(store, "mv", source, target, ct) is { } drive) return drive;
        var replaced = new NoteBatch();
        if (!await TreeWriter.TrashAsync(store, replaced, target, ct)) return Changed("mv", target);
        return await store.GetAsync(source, ct) is not null || await StoreAttachments.GetAsync(store, source, ct) is not null
            ? await MoveAsync(source, target, rewriteLinks: true, card: false, replaced, "mv", exact: false, ct)
            : await MoveFolderAsync(source, target, rewriteLinks: true, replaced, "mv", exact: false, ct);
    }

    /// <summary>Moves a note or an attachment; <paramref name="replacing"/> holds what goes to the trash in its batch
    /// (<see cref="MoveOverAsync"/>), and then <paramref name="target"/> is the path itself, whatever is there.</summary>
    private async Task<ShellResult> MoveAsync(
        VaultPath source, VaultPath target, bool rewriteLinks, bool card, NoteBatch? replacing, string command, bool exact, CancellationToken ct)
    {
        // As a folder: a folder named without its '/' is refused below as one, but a structural refusal comes first.
        if (caller.RefuseFolder(command, source) is { } refused) return refused;
        if (await TreeWriter.DriveRefusalAsync(store, command, source, target, ct) is { } drive) return drive;
        var existing = await store.GetAsync(source, ct);
        if (existing is null && await StoreAttachments.GetAsync(store, source, ct) is null)
        {
            if (await store.IsDamagedAsync(source, ct)) return ShellResult.Error(Damage.Message(command, source));
            return await IsFolderAsync(source, ct) || source.IsRoot
                ? ShellResult.Error($"{command}: {source.Value}: Is a directory (to move the folder, write {source.Value}/)")
                : ShellResult.Error($"{command}: {source.Value}: No such file or directory{await Moves.HintAsync(store, source, ct)}");
        }

        // A directory as target keeps the name.
        if (replacing is null && (await IsFolderAsync(target, ct) || target.Segments.Count == 1))
        {
            if (exact) return Appeared(command, target);
            target = target.Child(source.Name);
        }

        if (target == source) return ShellResult.Error($"{command}: {source.Value} and {target.Value} are the same {(existing is null ? "attachment" : "note")}");
        if (caller.Refuse(command, target) is { } refusedTarget) return refusedTarget;
        if (await CheckTargetAsync(source, target, Replaced(replacing), command, ct) is { } problem) return problem;

        return await CommitAsync(new Dictionary<VaultPath, VaultPath> { [source] = target }, rewriteLinks,
            $"moved {source.Value} to {target.Value}", card, replacing, command, ct);
    }

    /// <summary>Moves every note and attachment below <paramref name="source"/>, keeping the structure below it. Like
    /// Unix mv, into <paramref name="target"/> if that folder exists, otherwise as <paramref name="target"/>.</summary>
    public Task<ShellResult> MoveFolderAsync(VaultPath source, VaultPath target, bool rewriteLinks, CancellationToken ct) =>
        MoveFolderAsync(source, target, rewriteLinks, replacing: null, "mv", exact: false, ct);

    /// <summary>A folder's move on behalf of <paramref name="command"/>, exactly to <paramref name="target"/> if
    /// <paramref name="exact"/>, as <see cref="MoveAsync(VaultPath, VaultPath, bool, string, bool, CancellationToken)"/>.</summary>
    public Task<ShellResult> MoveFolderAsync(VaultPath source, VaultPath target, bool rewriteLinks, string command, bool exact, CancellationToken ct) =>
        MoveFolderAsync(source, target, rewriteLinks, replacing: null, command, exact, ct);

    private async Task<ShellResult> MoveFolderAsync(
        VaultPath source, VaultPath target, bool rewriteLinks, NoteBatch? replacing, string command, bool exact, CancellationToken ct)
    {
        if (caller.RefuseFolder(command, source) is { } refused) return refused;
        if (source.Segments.Count < 2) return ShellResult.Error($"{command}: {source.Value}/ is a vault; a vault can't be moved");
        if (await TreeWriter.DriveRefusalAsync(store, command, source, target, ct) is { } drive) return drive;
        var notes = await store.ListNotesUnderAsync(source, ct);
        var attachments = (await StoreAttachments.UnderAsync(store, source, ct)).Select(a => a.Path).ToList();
        if (notes.Count == 0 && attachments.Count == 0)
        {
            return await ExistsAsync(source, ct)
                ? ShellResult.Error($"{command}: {source.Value}/: Not a directory (to move the {(source.IsAttachment ? "attachment" : "note")}, leave out the '/')")
                : ShellResult.Error($"{command}: {source.Value}/: No such file or directory");
        }

        if (target.Vault != source.Vault)
        {
            return ShellResult.Error($"{command}: notes can't move between vaults ({source.Vault} → {target.Vault}); a vault is its own space");
        }

        if (replacing is null && (await IsFolderAsync(target, ct) || target.Segments.Count == 1))
        {
            if (exact) return Appeared(command, target);
            target = target.Child(source.Name);
        }

        if (target == source) return ShellResult.Error($"{command}: {source.Value}/ and {target.Value}/ are the same folder");
        if (target.Value.StartsWith(source.Value + "/", StringComparison.Ordinal))
        {
            return ShellResult.Error($"{command}: {target.Value}/ is inside {source.Value}/; a folder can't move into itself");
        }

        var replaced = Replaced(replacing);
        // A folder with a file hidden from the caller moves as a whole or not at all (ADR 0148).
        if (await store.HidesAnyAsync(source, ct) || await store.HidesAnyAsync(target, ct)) return Refusals.Hidden(command);
        if (!replaced.Contains(target) && await ExistsAsync(target, ct)) return ShellResult.Error(FileOrFolder.NotFolder(command, target));

        var map = notes.Concat(attachments).ToDictionary(p => p, p => Rebase(p, source, target));
        // Each path on its own: a folder can carry a Board.md into the place of the board's.
        foreach (var path in map.Keys.Concat(map.Values))
        {
            if (caller.Refuse(command, path) is { } refusedPath) return refusedPath;
        }

        foreach (var (from, to) in map)
        {
            if (await CheckTargetAsync(from, to, [.. map.Keys, .. replaced], command, ct) is { } problem) return problem;
        }

        // Kept folders' markers move along unmentioned, and a folder holding nothing else reports no file's version.
        var count = string.Join(", ", new[] { Count(notes.Count, "note"), Count(attachments.Count(a => !FolderMarker.Is(a)), "attachment") }.Where(c => c is not null));
        var result = await CommitAsync(map, rewriteLinks, $"moved {source.Value}/ to {target.Value}/{(count.Length > 0 ? $" ({count})" : "")}", card: false, replacing, command, ct);
        return map.Count == 1 && FolderMarker.Is(map.Keys.First()) ? result with { Version = null } : result;
    }

    /// <summary>The paths <paramref name="replacing"/> trashes: in its batch they don't count as existing.</summary>
    private static HashSet<VaultPath> Replaced(NoteBatch? replacing) =>
        replacing is null ? [] : [.. replacing.Trashes.Select(t => t.Path), .. replacing.AttachmentTrashes.Select(a => a.Path)];

    private static string? Count(int n, string what) => n switch { 0 => null, 1 => $"1 {what}", _ => $"{n} {what}s" };

    private static VaultPath Rebase(VaultPath path, VaultPath from, VaultPath to)
    {
        var result = to;
        foreach (var segment in path.Segments.Skip(from.Segments.Count)) result = result.Child(segment);
        return result;
    }

    /// <summary>Whether moving the folder <paramref name="source"/> to <paramref name="target"/> would meet something there.
    /// False unless the caller may move the source, it exists and the target is in its vault, so that no answer
    /// reveals what lies outside; <see cref="MoveFolderAsync(VaultPath, VaultPath, bool, string, bool, CancellationToken)"/> then gives the right error.</summary>
    public async Task<bool> FolderTargetOccupiedAsync(VaultPath source, VaultPath target, CancellationToken ct)
    {
        if (target.Vault != source.Vault || source.Segments.Count < 2) return false;
        if (caller.RefuseFolder("mv", source) is not null || caller.Refuse("mv", target) is not null) return false;
        if (!await IsFolderAsync(source, ct)) return false;
        return await ExistsAsync(target, ct) || await IsFolderAsync(target, ct);
    }

    /// <summary>Whether a note or an attachment is at <paramref name="path"/>.</summary>
    private async Task<bool> ExistsAsync(VaultPath path, CancellationToken ct) =>
        await store.GetAsync(path, ct) is not null || await StoreAttachments.GetAsync(store, path, ct) is not null;

    /// <summary>Whether notes or attachments are below <paramref name="path"/>.</summary>
    private async Task<bool> IsFolderAsync(VaultPath path, CancellationToken ct) =>
        (await store.ListNotesUnderAsync(path, ct)).Count > 0 || (await StoreAttachments.UnderAsync(store, path, ct)).Count > 0;

    /// <summary>Checks a target before anything is written. <paramref name="leaving"/> are paths moving away in
    /// the same batch, which don't count as existing.</summary>
    private async Task<ShellResult?> CheckTargetAsync(VaultPath source, VaultPath target, HashSet<VaultPath> leaving, string command, CancellationToken ct)
    {
        if (target.Vault != source.Vault)
        {
            return ShellResult.Error($"{command}: notes can't move between vaults ({source.Vault} → {target.Vault}); a vault is its own space");
        }

        if (await store.HidesAnyAsync(target, ct)) return Refusals.Hidden(command);

        if (await StoreAttachments.GetAsync(store, source, ct) is { } file)
        {
            if (AttachmentFormat.RenameProblem(source, file.Current.MediaType, file.Current.Size, target, await store.SkillsVaultAsync(ct)) is { } renameProblem)
            {
                return ShellResult.Error($"{command}: {target.Value}: {renameProblem}");
            }

            if (FolderMarker.Is(target) && target.Segments.Count == 2)
            {
                return ShellResult.Error($"{command}: {FolderMarker.Shown(target)}: {FolderMarker.InVaultRoot}");
            }

            // A source's file goes where its note's folder is (SourceFolders), which the store checks.
            if (file.SourceOf is null && NoteNames.NameProblem(target) is { } nameProblem) return ShellResult.Error($"{command}: {target.Value}: {nameProblem}");
        }
        else if (NoteNames.Problem(target) is { } problem) return ShellResult.Error($"{command}: {target.Value}: {problem}");

        if (await store.IsDamagedAsync(target, ct)) return ShellResult.Error(Damage.Message(command, target));
        if (!leaving.Contains(target) && await ExistsAsync(target, ct))
        {
            return ShellResult.Error($"{command}: {target.Value} already exists; rm it first, or choose another name");
        }

        // A folder on the way may not be a note or an attachment.
        foreach (var dir in FileOrFolder.FoldersAbove(target))
        {
            if (!leaving.Contains(dir) && await ExistsAsync(dir, ct)) return ShellResult.Error(FileOrFolder.NotFolder(command, dir));
        }

        return null;
    }

    /// <summary>Builds one batch: every move, with the moved notes' own link rewrites, and the link rewrites in
    /// all other notes. A move changes no text, so a note or attachment without rewrites keeps its writer, but for a move that
    /// touches a skills location; rewritten
    /// notes get their own history entry, marked with the command ("(mv)"). What <paramref name="replacing"/> trashes joins the batch, and
    /// neither links from it nor to it are rewritten: a link to it now leads to what took its place.</summary>
    private async Task<ShellResult> CommitAsync(
        Dictionary<VaultPath, VaultPath> map, bool rewriteLinks, string message, bool card, NoteBatch? replacing, string command, CancellationToken ct)
    {
        var source = map.Keys.First();
        var vault = VaultPath.Root.Child(source.Segments[0]);
        var replaced = Replaced(replacing);
        // The files a source keeps beside its note go wherever the note goes, in the same batch (external note images
        // design); a folder's move holds them already.
        var carried = new Dictionary<VaultPath, VaultPath>();
        foreach (var (from, to) in map)
        {
            if (await store.GetAsync(from, ct) is not { Source: { } its } note) continue;
            foreach (var file in await StoreAttachments.OfSourceAsync(store, note, ct))
            {
                if (!map.ContainsKey(file.Path)) carried[file.Path] = SourceFolders.Rebased(file.Path, from, to, its.Type)!;
            }
        }

        foreach (var (from, to) in carried)
        {
            if (await CheckTargetAsync(from, to, [.. map.Keys, .. carried.Keys, .. replaced], command, ct) is { } problem) return problem;
        }

        var moves = map.Concat(carried).ToDictionary();
        var graph = rewriteLinks ? await store.GraphAsync(vault, ct) : null;
        var rewrites = graph is null ? []
            : Rewrites(graph.Extracts.Where(e => !replaced.Contains(e.Key)).ToDictionary(), moves, [.. graph.Attachments.Where(p => !replaced.Contains(p))]);
        var id = (await store.VaultIdsAsync(ct)).GetValueOrDefault(vault.Segments[0]);
        var now = time.GetUtcNow().UtcDateTime;
        var writer = caller.WriterIn(vault.Segments[0]);
        var reference = caller.ReferenceIn(vault.Segments[0]);
        var marked = Writers.Marked(writer, command);
        // Link rewrites join the writer's changeset like any write.
        var changeset = await Changeset.ForAsync(store, vault.Segments[0], reference, writer, caller.ChangesetIdle, now, ct);
        var batch = new NoteBatch { Changeset = changeset, IsMove = true };
        if (replacing is not null)
        {
            batch.Trashes.AddRange(replacing.Trashes);
            batch.AttachmentTrashes.AddRange(replacing.AttachmentTrashes);
        }

        var links = 0;
        var changed = new List<VaultPath>();
        var hidden = 0;
        NoteVersion? version = null;
        // A move into, within or out of a skills location counts as a write by the mover: which text a skill holds decides
        // whether it starts an agent, so it must not pass for its writer's own when another user put it there.
        var skillsVault = await store.SkillsVaultAsync(ct);
        bool Skill(VaultPath from, VaultPath to) => SkillPaths.LocationOf(from, skillsVault) is not null || SkillPaths.LocationOf(to, skillsVault) is not null;

        foreach (var (from, to) in moves)
        {
            if (await store.GetAsync(from, ct) is not { } current)
            {
                if (await StoreAttachments.GetAsync(store, from, ct) is not { } attachment) return Changed(command, from);
                var movedAttachment = (Skill(from, to)
                    ? AttachmentWriter.Next(attachment, attachment.Current, marked, reference, now, changeset) with { Path = to }
                    : attachment with { Path = to, Revision = attachment.Revision + 1 }) with { SourceOf = attachment.SourceOf is { } of ? moves.GetValueOrDefault(of, of) : null };
                batch.AttachmentMoves.Add((attachment, movedAttachment));
                if (!carried.ContainsKey(from)) version = new NoteVersion(to.Value, movedAttachment.Version);
                continue;
            }

            // A skill's files are read as instructions: no article goes into a skills location.
            if (current.Source is not null && SkillPaths.LocationOf(to, skillsVault) is not null) return Refusals.ArticleIntoSkills(command);

            // A note written once takes its creation from revision 1; the move raises the revision, so it records the creation, as a write does.
            var (createdAt, createdAtLeast) = NoteCreation.Of(current);
            var moved = current with { Path = to, Revision = current.Revision + 1, CreatedAt = createdAt, CreatedAtLeast = createdAtLeast };
            if (rewrites.TryGetValue(to, out var own))
            {
                if (Apply(current.Content, own) is not { } content) return Changed(command, from);
                // Only link targets change in a source's note (ADR 0176): the store lets the rewrite pass with the move.
                moved = current.Source is null
                    ? NoteWriter.Next(current, content, marked, reference, now, changeset) with { Path = to }
                    : Relinked(current, content, now) with { Path = to };
                if (current.Source is not null) batch.LinkRewrites.Add(to);
                links += own.Count;
                changed.Add(to);
            }
            else if (Skill(from, to)) moved = NoteWriter.Next(current, current.Content, marked, reference, now, changeset) with { Path = to };

            // A link another vault's note took along may name it by the place it leaves here (ADR 0221).
            if (id is not null) moved = moved with { Travels = Travels.After(current, id, now) };
            batch.Moves.Add((current, moved));
            version = new NoteVersion(to.Value, moved.Version);
        }

        foreach (var (path, list) in rewrites.Where(r => !moves.ContainsValue(r.Key)))
        {
            // Rewriting a link is a write too: in a structural file only for those who may maintain the vault, unless
            // the board moves one of its cards; a skill waits for a person's approval there too (ADR 0171).
            if (caller.Refuse(command, path) is { } refused && (!card || refused.Code == Refusals.NeedsApproval)) return refused;
            // A note hidden from an agent (ADR 0148) is rewritten too: its links must keep leading where they did.
            if (await store.GetForUpkeepAsync(path, ct) is not { } current) return Changed(command, path);
            if (Apply(current.Content, list) is not { } content) return Changed(command, path);
            if (current.ReadOnly.Any || current.Hidden || current.Source is not null)
            {
                // Read-only and Not for AI guard against intended changes, not the system's upkeep (ADR 0147, 0148), and
                // only link targets change in a source's note (ADR 0176): the rewrite passes, as a version of its own that
                // says what it was.
                batch.Replaces.Add((current, current.Source is null
                    ? NoteWriter.Next(current, content, marked, reference, now, null, message: LinkRewrite)
                    : Relinked(current, content, now)));
                batch.LinkRewrites.Add(path);
            }
            else
            {
                batch.Replaces.Add((current, NoteWriter.Next(current, content, marked, reference, now, changeset)));
            }

            links += list.Count;
            // Never named to an agent it is hidden from.
            if (current.Hidden) hidden++;
            else changed.Add(path);
        }

        var conflicts = await store.TryCommitAsync(batch, writer, reference, now, ct);
        if (conflicts.Count > 0)
        {
            return ShellResult.Error(
                $"{command}: nothing was moved: {string.Join(", ", conflicts.Select(c => c.Value))} changed or appeared meanwhile; try again");
        }

        var elsewhere = rewriteLinks ? await RewriteAddressesAsync(moves, vault.Segments[0], command, now) : null;
        links += elsewhere?.Links ?? 0;
        hidden += elsewhere?.Hidden ?? 0;
        changed.AddRange(elsewhere?.Changed.Except(changed) ?? []);
        // The moved note named itself by its address: its version is the one that rewrite made.
        if (version is not null && map.Count == 1 && elsewhere?.Versions.GetValueOrDefault(map.Values.First()) is { } again) version = version with { Token = again };

        if (!rewriteLinks) message += "; links left as they are (--keep-links)";
        else if (changed.Count + hidden == 0) message += "; no links needed rewriting";
        else
        {
            var named = changed.Order(Comparer<VaultPath>.Create((a, b) => TextOrder.Default.Compare(a.Value, b.Value))).Select(p => p.Value).ToList();
            if (hidden > 0) named.Add(hidden == 1 ? "a note hidden from you" : $"{hidden} notes hidden from you");
            message += $"; rewrote {links} {(links == 1 ? "link" : "links")} in {string.Join(", ", named)}";
        }

        message += elsewhere?.Note;

        return ShellResult.Ok(message) with { Version = map.Count == 1 ? version : null };
    }

    /// <summary>The message of a link rewrite in a read-only note (ADR 0147).</summary>
    public const string LinkRewrite = "link rewrite";

    /// <summary>A link rewrite in an article, a version of its source's own (external notes design §3): only the source
    /// writes an article's text, so history and blame name it, not whoever moved the note the link leads to. Its message
    /// tells it from the source's updates.</summary>
    public static StoredNote Relinked(StoredNote article, string content, DateTime now) =>
        NoteWriter.Next(article, content, NoteSources.Name(article.Source!.Type), WriterRef.ForSource(article.Source.Type), now, changeset: null, message: LinkRewrite);

    /// <summary>Whether a state written by <paramref name="reference"/> with <paramref name="message"/> is the source's own text, not a link rewrite made in its name.</summary>
    public static bool SourceWrote(WriterRef? reference, string? message) => reference?.Kind == WriterRef.SourceKind && message != LinkRewrite;

    private static ShellResult Changed(string command, VaultPath path) =>
        ShellResult.Error($"{command}: nothing was moved: {path.Value} changed meanwhile; try again");

    /// <summary>An exact move's refusal of a folder that took the target's place after the caller chose it.</summary>
    private static ShellResult Appeared(string command, VaultPath target) =>
        ShellResult.Error($"{command}: nothing was moved: {target.Value}/ appeared meanwhile; try again");

    /// <summary>
    /// For each note (by its path after the move), the links whose target the move changes, with the text to
    /// put in their place: links to a moved note or attachment, and links that would now hit one by a name collision.
    /// <paramref name="notes"/> are the vault's notes' extracts before the move; <paramref name="map"/> holds notes and
    /// attachments; <paramref name="attachments"/> are the vault's attachments before the move, null if unknown (links to
    /// them then stay as they are).
    /// </summary>
    public static Dictionary<VaultPath, List<(NoteLink Link, string Replacement)>> Rewrites(
        IReadOnlyDictionary<VaultPath, LinkExtract> notes, IReadOnlyDictionary<VaultPath, VaultPath> map, IReadOnlyCollection<VaultPath>? attachments = null)
    {
        var vault = map.Keys.First().Vault!;
        // A note's aliases move with it, so a link by alias keeps leading to it and isn't rewritten.
        var before = new LinkResolver(vault, notes.Keys, attachments, notes.ToDictionary(n => n.Key, n => n.Value.Aliases));
        var after = new LinkResolver(
            vault, notes.Keys.Select(p => map.GetValueOrDefault(p, p)), attachments?.Select(a => map.GetValueOrDefault(a, a)),
            notes.ToDictionary(n => map.GetValueOrDefault(n.Key, n.Key), n => n.Value.Aliases));
        var result = new Dictionary<VaultPath, List<(NoteLink, string)>>();
        foreach (var (oldPath, extract) in notes)
        {
            var newPath = map.GetValueOrDefault(oldPath, oldPath);
            foreach (var link in extract.Links)
            {
                if (link.Target.Trim().Length == 0) continue;
                var was = before.Resolve(oldPath, link);
                if (!Found(was)) continue;

                var meant = map.GetValueOrDefault(was.Target!, was.Target!);
                var now = after.Resolve(newPath, link);
                if (Found(now) && now.Target == meant) continue;

                if (!result.TryGetValue(newPath, out var list)) result[newPath] = list = [];
                // A wikilink keeps its form where it can; a Markdown link is written absolute, which never
                // depends on where the linking note is or on other names in the vault.
                list.Add((link, link is WikiLink w
                    ? w.WithTarget(NewTarget(w.Target, newPath, meant, map.ContainsKey(was.Target!), after))
                    : ((MarkdownLink)link).WithPath(meant)));
            }
        }

        return result;
    }

    /// <summary>
    /// The link text after the move (decided by Chris, 2026-10-23): keep the author's form, a bare name
    /// stays a bare name and a path keeps its length, if that resolves uniquely to the meant note or attachment (whose
    /// name keeps its extension). Relative
    /// links, links to other notes caught by a name collision, and forms that would not resolve fall back to
    /// the vault path, which can't be ambiguous.
    /// </summary>
    internal static string NewTarget(string oldTarget, VaultPath linking, VaultPath meant, bool namedMovedNote, LinkResolver after)
    {
        var text = oldTarget.Trim();
        var vaultPath = LinkResolver.LinkText(meant);
        if (!namedMovedNote || text.StartsWith("./", StringComparison.Ordinal) || text.StartsWith("../", StringComparison.Ordinal))
        {
            return vaultPath;
        }

        var segments = vaultPath.Split('/');
        var kept = text.StartsWith('/')
            ? "/" + vaultPath
            : string.Join('/', segments.TakeLast(Math.Min(text.Split('/').Length, segments.Length)));
        if (text.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) kept += ".md";

        var resolved = after.Resolve(linking, kept);
        return Found(resolved) && resolved.Target == meant ? kept : vaultPath;
    }

    /// <summary>The text of <paramref name="link"/>, in the note at <paramref name="linking"/>, made to lead to
    /// <paramref name="meant"/>, which moved: a wikilink in its form where it can (<see cref="NewTarget"/>), a Markdown link absolute.</summary>
    internal static string Retargeted(NoteLink link, VaultPath linking, VaultPath meant, LinkResolver after) => link is WikiLink w
        ? w.WithTarget(NewTarget(w.Target, linking, meant, namedMovedNote: true, after))
        : ((MarkdownLink)link).WithPath(meant);

    /// <summary>Whether a link leads to one note or attachment.</summary>
    internal static bool Found(LinkResolution r) => r.Kind is LinkKind.Note or LinkKind.Attachment && r.Target is not null;

    /// <summary>Replaces each link at its exact position; null if the text there is no longer that link.</summary>
    public static string? Apply(string content, List<(NoteLink Link, string Replacement)> links)
    {
        var lines = Lines.Split(content).ToArray();
        foreach (var group in links.GroupBy(l => l.Link.Line))
        {
            if (group.Key >= lines.Length) return null;
            var line = lines[group.Key];
            foreach (var (link, replacement) in group.OrderByDescending(l => l.Link.Start))
            {
                if (link.Start + link.Raw.Length > line.Length || line.Substring(link.Start, link.Raw.Length) != link.Raw) return null;
                line = string.Concat(line.AsSpan(0, link.Start), replacement, line.AsSpan(link.Start + link.Raw.Length));
            }

            lines[group.Key] = line;
        }

        var result = Lines.Join(lines);
        return content.EndsWith('\n') ? result + "\n" : result;
    }
}
