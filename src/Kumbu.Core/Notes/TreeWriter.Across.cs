// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Notes;

/// <summary>
/// A copy into another vault, and a move there (ADR 0103). Links never cross a vault, so the copy is written to work on
/// its own there: the files its notes embed or link come along as copies, and every link to something copied is
/// rewritten where it would no longer lead to the copy. Links to notes left behind stay as written and are counted.
/// A move is that copy, then the source to its vault's trash, with its history: a history holds other people's writes,
/// and the members of the other vault are other people.
/// </summary>
public sealed partial class TreeWriter
{
    private const string Mv = "mv";

    /// <summary>The note, attachment or folder at <paramref name="source"/> copied to exactly <paramref name="target"/> in
    /// another vault, with the files its notes link to (<see cref="TreeWriter"/>'s remarks above).</summary>
    public Task<TreeChange> CopyAcrossAsync(VaultPath source, VaultPath target, CancellationToken ct) =>
        CopyAsync(source, target, deep: true, overwrite: false, Cp, bring: true, ct);

    /// <summary>
    /// The note, attachment or folder at <paramref name="source"/> moved to exactly <paramref name="target"/> in another
    /// vault: <see cref="CopyAcrossAsync"/>, then the source to the trash in one batch. Should the source not go (changed
    /// meanwhile, or published and the caller may not withdraw it), the copy goes to the trash again and nothing moved.
    /// </summary>
    public async Task<TreeChange> MoveAcrossAsync(VaultPath source, VaultPath target, CancellationToken ct)
    {
        if (source.Segments.Count < 2) return Fail(ShellErrorKind.Invalid, $"{Mv}: {source.Value}/ is a vault; a vault can't be moved");
        if (caller.RefuseFolder(Mv, source) is { } refused) return TreeChange.Failed(refused);
        var copied = await CopyAsync(source, target, deep: true, overwrite: false, Mv, bring: true, ct);
        if (copied.Result.IsError) return copied;

        var leave = new NoteBatch { Changeset = await ChangesetAsync(source, ct) };
        ShellResult? stayed = null;
        if (!await TrashAsync(leave, source, ct)) stayed = Moved(source);
        else if (leave.Trashes.Where(n => n.NotForAi.Any).Select(n => n.Path).Concat(leave.AttachmentTrashes.Where(a => a.NotForAi.Any).Select(a => a.Path))
            .FirstOrDefault(p => !copied.NotForAi.Contains(p)) is { } marked)
        {
            // Marked since the copy was made, which would go without the mark.
            stayed = Moved(marked);
        }
        else
        {
            try
            {
                if (await CommitAsync(leave, source, ct) is { } conflict) stayed = Moved(conflict);
            }
            catch (PublishedNoteException e)
            {
                stayed = ShellResult.Error($"{Mv}: nothing was moved: {e.Message}") with { Kind = ShellErrorKind.Refused, Code = e.Code };
            }
        }

        if (stayed is null)
        {
            var message = copied.Result.Output.Replace($"copied {source.Value} to", $"moved {source.Value} to", StringComparison.Ordinal);
            return new TreeChange(ShellResult.Ok($"{message}; the original, with its history, is in {source.Vault}'s trash") with { Version = copied.Result.Version }, leave.Trashes)
            {
                Created = copied.Created,
            };
        }

        // Never cancelled: a client gone away must not leave the copy behind.
        var undo = new NoteBatch { Changeset = await ChangesetAsync(target, CancellationToken.None) };
        foreach (var path in copied.Created) await TrashAsync(undo, path, CancellationToken.None);
        // What stopped it may be a mark Not for AI on the original: what lies in the trash of it is hidden either way.
        undo.NotForAi.UnionWith(copied.Created);
        await CommitAsync(undo, target, CancellationToken.None);
        return TreeChange.Failed(stayed);
    }

    private static ShellResult Moved(VaultPath changed) =>
        ShellResult.Error($"{Mv}: nothing was moved: {changed.Value} changed meanwhile; try again") with { Kind = ShellErrorKind.Conflict };

    /// <summary>What a copy into another vault writes beyond the plain copy: each note's text with its links rewritten,
    /// the files brought along, and what it says about them; <see cref="Changed"/> names a path that changed while read.</summary>
    private sealed record Across(Dictionary<VaultPath, string> Contents, List<(StoredAttachment From, VaultPath To)> Brought, int Rewritten, int LeftBehind)
    {
        public VaultPath? Changed { get; init; }

        public string Sentence(string sourceVault)
        {
            var parts = new List<string>();
            if (Brought.Count > 0) parts.Add($"brought along {Count(Brought.Count, "file")} it links to: {string.Join(", ", Brought.Select(b => b.To.Value))}");
            if (Rewritten > 0) parts.Add($"rewrote {Count(Rewritten, "link")}");
            if (LeftBehind > 0) parts.Add($"{Count(LeftBehind, "link")} {(LeftBehind == 1 ? "leads" : "lead")} to what stayed in {sourceVault}, and now nowhere");
            return string.Concat(parts.Select(p => "; " + p));
        }

        private static string Count(int n, string what) => n == 1 ? $"1 {what}" : $"{n} {what}s";
    }

    /// <summary>Whether two files hold the same bytes, by full SHA-256: the version tokens they agree on are cut to 48
    /// bits, which a writer of the target vault could make collide on purpose (L10-08).</summary>
    private async Task<bool> SameBytesAsync(StoredAttachment one, StoredAttachment other, CancellationToken ct)
    {
        if (one.Current.Size != other.Current.Size) return false;
        var blobs = (IAttachmentStore)store;
        async Task<byte[]?> HashAsync(StoredAttachment file)
        {
            await using var stream = await blobs.OpenBlobAsync(file.Path.Vault!, file.Current.BlobId, ct);
            return stream is null ? null : await SHA256.HashDataAsync(stream, ct);
        }

        return await HashAsync(one) is { } a && await HashAsync(other) is { } b && CryptographicOperations.FixedTimeEquals(a, b);
    }

    /// <summary>
    /// Plans the copy of <paramref name="notes"/> and <paramref name="files"/> (by their paths in the target vault) into
    /// another vault. With <paramref name="bring"/>, a file a note links to or embeds comes along to its own path in the
    /// target vault; where the same bytes are already there, the link leads to them; where something else is, the copy
    /// takes the first free "Copy of" name. Then every link of a copied note to something copied that would not lead to
    /// its copy is rewritten as <c>mv</c> rewrites it (<see cref="NoteMover.NewTarget"/>).
    /// </summary>
    private async Task<Across> PlanAcrossAsync(List<(StoredNote From, VaultPath To)> notes, List<(StoredAttachment From, VaultPath To)> files, bool bring, CancellationToken ct)
    {
        var contents = notes.ToDictionary(n => n.To, n => n.From.Content);
        if (notes.Count == 0) return new Across(contents, [], 0, 0);
        var (sourceVault, targetVault) = (notes[0].From.Path.Vault!, notes[0].To.Vault!);
        var here = await store.GraphAsync(VaultPath.Root.Child(sourceVault), ct);
        var there = await store.GraphAsync(VaultPath.Root.Child(targetVault), ct);
        var before = new LinkResolver(sourceVault, here.Extracts.Keys, here.Attachments, here.Extracts.ToDictionary(e => e.Key, e => e.Value.Aliases));
        var map = notes.Select(n => (n.From.Path, n.To)).Concat(files.Select(f => (f.From.Path, f.To))).ToDictionary(p => p.Item1, p => p.Item2);

        var brought = new List<(StoredAttachment From, VaultPath To)>();
        var afterFiles = new HashSet<VaultPath>([.. there.Attachments, .. files.Select(f => f.To)]);
        var taken = new HashSet<VaultPath>([.. afterFiles, .. there.Extracts.Keys, .. notes.Select(n => n.To)]);
        foreach (var (from, _) in notes)
        {
            if (!bring) break;
            foreach (var link in here.Extracts.GetValueOrDefault(from.Path)?.Links ?? [])
            {
                var was = before.Resolve(from.Path, link);
                if (was is not { Kind: LinkKind.Attachment, Target: { } file } || map.ContainsKey(file) || FolderMarker.Is(file)) continue;
                if (await StoreAttachments.GetAsync(store, file, ct) is not { } stored) continue;
                var at = file.WithVault(targetVault);
                if (await StoreAttachments.GetAsync(store, at, ct) is { } present && present.Current.Version == stored.Current.Version
                    && await SameBytesAsync(stored, present, ct))
                {
                    map[file] = at;
                    continue;
                }

                // A folder on its way that is a note or a file: the file stays behind, and the link with it.
                if (await FolderBlockedAsync(at, ct)) continue;
                at = FreeCopy(at, taken);
                if (caller.Refuse(Cp, at) is not null) continue;
                map[file] = at;
                taken.Add(at);
                afterFiles.Add(at);
                brought.Add((stored, at));
            }
        }

        var aliases = there.Extracts.ToDictionary(e => e.Key, e => e.Value.Aliases);
        foreach (var (from, to) in notes) aliases[to] = here.Extracts.GetValueOrDefault(from.Path)?.Aliases ?? [];
        var after = new LinkResolver(targetVault, [.. there.Extracts.Keys, .. notes.Select(n => n.To)], afterFiles, aliases);
        var (rewritten, leftBehind) = (0, 0);
        foreach (var (from, to) in notes)
        {
            var list = new List<(NoteLink Link, string Replacement)>();
            foreach (var link in here.Extracts.GetValueOrDefault(from.Path)?.Links ?? [])
            {
                if (link.Target.Trim().Length == 0) continue;
                var was = before.Resolve(from.Path, link);
                if (!NoteMover.Found(was)) continue;
                if (!map.TryGetValue(was.Target!, out var meant))
                {
                    leftBehind++;
                    continue;
                }

                var now = after.Resolve(to, link);
                if (NoteMover.Found(now) && now.Target == meant) continue;
                list.Add((link, link is WikiLink w ? w.WithTarget(NoteMover.NewTarget(w.Target, to, meant, namedMovedNote: true, after)) : ((MarkdownLink)link).WithPath(meant)));
            }

            if (list.Count == 0) continue;
            if (NoteMover.Apply(from.Content, list) is not { } content) return new Across(contents, [], 0, 0) { Changed = from.Path };
            contents[to] = content;
            rewritten += list.Count;
        }

        return new Across(contents, brought, rewritten, leftBehind);
    }

    private async Task<bool> FolderBlockedAsync(VaultPath path, CancellationToken ct)
    {
        foreach (var dir in FileOrFolder.FoldersAbove(path))
        {
            if (await store.GetAsync(dir, ct) is not null || await StoreAttachments.GetAsync(store, dir, ct) is not null) return true;
        }

        return false;
    }

    /// <summary><paramref name="path"/> if nothing in <paramref name="taken"/> has it, else the first free
    /// <see cref="CopyNames.Of"/>.</summary>
    private static VaultPath FreeCopy(VaultPath path, HashSet<VaultPath> taken)
    {
        for (var n = 0; ; n++)
        {
            var candidate = n == 0 ? path : CopyNames.Of(path, n, folder: false);
            if (!taken.Contains(candidate)) return candidate;
        }
    }
}
