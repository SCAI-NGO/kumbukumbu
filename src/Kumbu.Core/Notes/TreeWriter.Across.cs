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
        else if (leave.Trashes.Where(n => n.NotForAi.Any).Select(n => n.Path).Concat(leave.AttachmentTrashes.Where(a => a.NotForAi.Any && !(a.SourceOf is { } of && copied.Skipped.Contains(of))).Select(a => a.Path))
            .FirstOrDefault(p => !copied.NotForAi.Contains(p) && !copied.Skipped.Contains(p)) is { } marked)
        {
            // Marked since the copy was made, which would go without the mark.
            stayed = Moved(marked);
        }
        else
        {
            // What the copy skipped stays where it is (external notes design §6.1).
            Keep(leave, copied.Skipped.ToHashSet());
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
            message += $"; the original, with its history, is in {source.Vault}'s trash" + await MendLinksToAsync(target.Vault!, copied.Created);
            return new TreeChange(ShellResult.Ok(message) with { Version = copied.Result.Version }, leave.Trashes)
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
    /// the files brought along, and what it says about them; <see cref="Changed"/> names a path that changed while read, and
    /// <see cref="Travels"/> is what each note takes along if the original goes (ADR 0221), a copy only its <see cref="Travels.OfCopy"/>.</summary>
    private sealed record Across(Dictionary<VaultPath, string> Contents, List<(StoredAttachment From, VaultPath To)> Brought, int Rewritten, int LeftBehind)
    {
        public VaultPath? Changed { get; init; }

        public IReadOnlyDictionary<VaultPath, Travels> Travels { get; init; } = new Dictionary<VaultPath, Travels>();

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

        var ids = await store.VaultIdsAsync(ct);
        var (home, targetId) = (ids.GetValueOrDefault(sourceVault), ids.GetValueOrDefault(targetVault));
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
                // A link that came from another vault takes no file of this one along (ADR 0224).
                if (home is not null && Travels.WrittenIn(home, from.Travels, link) != home) continue;
                // A source's file goes only with its note.
                if (await StoreAttachments.GetAsync(store, file, ct) is not { SourceOf: null } stored) continue;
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
        // What is hidden from the caller is no target of a mended link, which would name it to them.
        var hidden = await store.HiddenAsync(VaultPath.Root.Child(targetVault), ct);
        var travels = new Dictionary<VaultPath, Travels>();
        var leaving = Now;
        // Those that go now are there as well by then: a link of one may mean another by a place it had there before.
        var arrived = new Arrivals(
            targetId ?? "",
            (await store.TravelsAsync(targetVault, ct)).Concat(home is null ? [] : notes.Select(n => KeyValuePair.Create(n.To, Travels.After(n.From, home, leaving)))), aliases);
        var (rewritten, leftBehind) = (0, 0);
        foreach (var (from, to) in notes)
        {
            var left = new Dictionary<string, Travels.Left>(StringComparer.Ordinal);
            if (home is not null) travels[to] = Travels.After(from, home, leaving, left);
            void Leave(NoteLink link, Travels.Left? what)
            {
                if (what is null) return;
                if (left.Count < Travels.MaxLinks) left.TryAdd(Travels.Key(link), what);
                else if (!left.ContainsKey(Travels.Key(link))) travels[to] = travels[to] with { Partial = true };
            }

            // An article's text is its source's, to be copied as it is; the source's relink points its links in the other vault.
            if (from.Source is not null) continue;
            var list = new List<(NoteLink Link, string Replacement)>();
            foreach (var link in here.Extracts.GetValueOrDefault(from.Path)?.Links ?? [])
            {
                if (link.Target.Trim().Length == 0) continue;
                var was = before.Resolve(from.Path, link);
                var took = from.Travels?.Links.GetValueOrDefault(Travels.Key(link));
                var writtenIn = home is null ? null : Travels.WrittenIn(home, from.Travels, link);
                VaultPath? meant;
                if (home is not null && writtenIn != home && (writtenIn is null || writtenIn == targetId))
                {
                    // Back in the vault it was written in, or perhaps: only what it meant there counts, and what it led to since isn't told (ADR 0224).
                    meant = took is null ? null : arrived.Meant(took, link) ?? await StillThereAsync(took);
                    if (meant is null || hidden.Contains(meant))
                    {
                        if (NoteMover.Found(was) && !map.ContainsKey(was.Target!)) leftBehind++;
                        Leave(link, took);
                        continue;
                    }
                }
                else if (!NoteMover.Found(was))
                {
                    // It may name a note that went to the target vault before this one, or one there that this one left (ADR 0221).
                    if (home is null) continue;
                    // An ambiguous one only if it is known which note it meant.
                    var nowhere = was.Kind == LinkKind.NotFound;
                    meant = took is not null && (nowhere || took.To is not null) ? arrived.Meant(took, link) ?? await StillThereAsync(took) : null;
                    if (nowhere && took?.To is null) meant ??= NamedHere(from, link);
                    if (meant is null || hidden.Contains(meant))
                    {
                        Leave(link, took ?? new Travels.Left(null, from.Path.WithVault(home), leaving));
                        continue;
                    }
                }
                else if (!map.TryGetValue(was.Target!, out meant))
                {
                    leftBehind++;
                    if (home is null) continue;
                    var led = was.Kind == LinkKind.Note ? was.Target!.WithVault(home) : null;
                    // One from a third vault keeps what it meant there, and where it led nowhere means what it led to here.
                    Leave(link, writtenIn == home ? (led is null ? took : null) ?? new Travels.Left(led, from.Path.WithVault(home), leaving)
                        : took is { To: null } && led is not null ? took with { To = led, At = leaving }
                        : took);
                    continue;
                }

                if (writtenIn != home) Leave(link, took);
                var now = after.Resolve(to, link);
                if (NoteMover.Found(now) && now.Target == meant) continue;
                list.Add((link, NoteMover.Retargeted(link, to, meant, after)));
            }

            if (list.Count == 0) continue;
            if (NoteMover.Apply(from.Content, list) is not { } content) return new Across(contents, [], 0, 0) { Changed = from.Path };
            contents[to] = content;
            if (travels.TryGetValue(to, out var along)) travels[to] = along.Rewritten(list, content);
            rewritten += list.Count;
        }

        return new Across(contents, brought, rewritten, leftBehind) { Travels = travels };

        // The note a link took along meant, never moved from the target vault.
        async Task<VaultPath?> StillThereAsync(Travels.Left took) =>
            took.To is { } was && was.Vault == targetId && await store.GetAsync(was.WithVault(targetVault), ct) is { } note && Travels.Since(note) <= took.At ? note.Path : null;

        // What the link named in this vault, read from where the note is, or was before it moved within the vault.
        VaultPath? NamedHere(StoredNote note, NoteLink link) => (note.Travels?.Places ?? []).Select(p => p.Path).Where(p => p.Vault == home)
            .Append(note.Path.WithVault(home!)).Reverse().Select(p => arrived.Named(p, link)).FirstOrDefault(p => p is not null);
    }

    /// <summary>
    /// After a move into <paramref name="vault"/>, the links there that named one of the <paramref name="moved"/> notes where it
    /// lay before and led nowhere since are made to lead to it again (ADR 0221): links of notes that came from the same vault
    /// earlier, by what they took along, or, as a note comes home, of those that stayed. The move is written and stands, so this never fails it.
    /// Returns what it did, as the end of the move's message.
    /// </summary>
    private async Task<string> MendLinksToAsync(string vault, IReadOnlyList<VaultPath> moved)
    {
        try
        {
            // Again if a note changed between its read and the write.
            for (var attempt = 0; attempt < 3; attempt++)
            {
                if (await TryMendLinksToAsync(vault, moved) is { } said) return said;
            }
        }
        catch (Exception)
        {
            // Whatever stopped it, the move before it stands and must not be reported as failed.
        }

        return $"; links in {vault} that led to {(moved.Count == 1 ? "it" : "what moved")} may still lead nowhere";
    }

    /// <summary>One attempt at <see cref="MendLinksToAsync"/>; null if a note changed meanwhile, and nothing was written.</summary>
    private async Task<string?> TryMendLinksToAsync(string vault, IReadOnlyList<VaultPath> moved)
    {
        // The move is done, whether or not its caller still waits.
        var ct = CancellationToken.None;
        if (!(await store.VaultIdsAsync(ct)).TryGetValue(vault, out var id)) return "";
        var travels = await store.TravelsAsync(vault, ct);
        var graph = await store.GraphAsync(VaultPath.Root.Child(vault), ct);
        var aliases = graph.Extracts.ToDictionary(e => e.Key, e => e.Value.Aliases);
        var came = moved.ToHashSet();
        var arrived = new Arrivals(id, travels, aliases);
        var candidates = new List<(VaultPath Path, NoteLink Link, VaultPath Meant, bool Known)>();
        foreach (var (path, extract) in graph.Extracts)
        {
            if (came.Contains(path)) continue;
            var links = travels.GetValueOrDefault(path)?.Links;
            foreach (var link in extract.Links)
            {
                // Only what a note took along is read as from another vault: any link written since could be a guess at
                // that vault's folders, and mending it would confirm it.
                var took = links?.GetValueOrDefault(Travels.Key(link));
                var meant = took is null ? null : arrived.Meant(took, link);
                if (took?.To is null && Travels.WrittenIn(id, travels.GetValueOrDefault(path), link) == id) meant ??= arrived.Named(path.WithVault(id), link);
                if (meant is not null && came.Contains(meant)) candidates.Add((path, link, meant, took?.To is not null));
            }
        }

        if (candidates.Count == 0) return "";
        var before = new LinkResolver(vault, graph.Extracts.Keys.Where(p => !came.Contains(p)), graph.Attachments.Where(p => !came.Contains(p)), aliases);
        var after = new LinkResolver(vault, graph.Extracts.Keys, graph.Attachments, aliases);
        var (writer, reference, now) = (caller.WriterIn(vault), caller.ReferenceIn(vault), Now);
        var changeset = await ChangesetAsync(VaultPath.Root.Child(vault), ct);
        var batch = new NoteBatch { Changeset = changeset, IsMove = true };
        var (count, hidden, named) = (0, 0, new List<string>());
        foreach (var note in candidates.GroupBy(c => c.Path))
        {
            var path = note.Key;
            var list = new List<(NoteLink Link, string Replacement)>();
            foreach (var (_, link, meant, known) in note)
            {
                // Only a link that led to no note; an ambiguous one if it is known which note it meant.
                if (before.Resolve(path, link).Kind is not LinkKind.NotFound and var kind && !(known && kind == LinkKind.Ambiguous)) continue;
                if (after.Resolve(path, link) is var leads && NoteMover.Found(leads) && leads.Target == meant) continue;
                list.Add((link, NoteMover.Retargeted(link, path, meant, after)));
            }

            // An article's text is its source's; what may not be written keeps its link.
            if (list.Count == 0 || caller.Refuse(Mv, path) is not null || await store.GetForUpkeepAsync(path, ct) is not { Source: null } current) continue;
            if (NoteMover.Apply(current.Content, list) is not { } content) return null;
            // Upkeep of the system's, as the links within a vault (ADR 0147, 0148).
            var upkeep = current.ReadOnly.Any || current.Hidden;
            if (upkeep) batch.LinkRewrites.Add(path);
            batch.Replaces.Add((current, NoteWriter.Next(
                current, content, Writers.Marked(writer, Mv), reference, now, upkeep ? null : changeset, keepCurrent: true, message: upkeep ? NoteMover.LinkRewrite : null)
                with { Travels = current.Travels?.Rewritten(list, content) }));
            count += list.Count;
            // Never named to an agent it is hidden from.
            if (current.Hidden) hidden++;
            else named.Add(path.Value);
        }

        if (batch.Replaces.Count == 0) return "";
        if ((await store.TryCommitAsync(batch, writer, reference, now, ct)).Count > 0) return null;
        named.Sort(TextOrder.Default);
        if (hidden > 0) named.Add(hidden == 1 ? "a note hidden from you" : $"{hidden} notes hidden from you");
        return $"; {count} {(count == 1 ? "link" : "links")} in {string.Join(", ", named)} {(count == 1 ? "leads" : "lead")} to {(moved.Count == 1 ? "it" : "what moved")} again";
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
