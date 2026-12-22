// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Notes;

public sealed partial class NoteMover
{
    /// <summary>What a move did to the web addresses of what it moved; <paramref name="Note"/>: what it left, as the end of
    /// the move's message, or "". <paramref name="Hidden"/>: how many notes hidden from the caller were rewritten.</summary>
    private sealed record Addresses(int Links, IReadOnlyList<VaultPath> Changed, int Hidden, string Note);

    /// <summary>
    /// After a move, rewrites the web addresses that name what moved (links across vaults design §4): in its own vault, and in
    /// the caller's vaults that nobody else reaches. In a vault others read the address stays, as the new one would tell them
    /// where the note went, and nobody approved the change (ADR 0208); it is followed by the move's record. One batch a
    /// vault. The move is written and stands: what can't be rewritten is only told.
    /// </summary>
    private async Task<Addresses> RewriteAddressesAsync(IReadOnlyDictionary<VaultPath, VaultPath> moves, string home, string command, DateTime now)
    {
        // The move is done, whether or not its caller still waits.
        var ct = CancellationToken.None;
        var vaults = await store.VaultIdsAsync(ct);
        if (!vaults.TryGetValue(home, out var id)) return new Addresses(0, [], 0, "");
        var (links, hidden, changed, failed, kept, sharing) = (0, 0, new List<VaultPath>(), new List<VaultPath>(), 0, new List<string>());
        List<VaultLink> Moved(IEnumerable<VaultLink> held) => [.. held.Where(l => l.VaultId == id && moves.ContainsKey(VaultLinks.In(home, l.Path)))];
        foreach (var vault in vaults.Keys.Order(StringComparer.Ordinal))
        {
            var holding = (await VaultLinks.HoldingAsync(store, vault, id, ct)).Select(h => (h.Note.Path, Links: Moved(h.Links))).Where(h => h.Links.Count > 0).ToList();
            if (vault != home && await store.VaultInfoAsync(vault, ct) is { } info && (info.Shared || info.Owner is not null))
            {
                if (holding.Count == 0) continue;
                kept += holding.Sum(h => h.Links.Count);
                sharing.Add(vault);
                continue;
            }

            // A note hidden from an agent (ADR 0148) is rewritten too, as its links within the vault are, and never named.
            var unnamed = (await store.HiddenAsync(VaultPath.Root.Child(vault), ct)).Where(p => p.IsNote).ToHashSet();
            foreach (var path in unnamed)
            {
                if (await store.GetForUpkeepAsync(path, ct) is { Source: null } note && Moved(VaultLink.Parse(note.Content)) is { Count: > 0 } held) holding.Add((path, held));
            }

            if (holding.Count == 0) continue;

            var (writer, reference) = (caller.WriterIn(vault), caller.ReferenceIn(vault));
            var changeset = await Changeset.ForAsync(store, vault, reference, writer, caller.ChangesetIdle, now, ct);
            var batch = new NoteBatch { Changeset = changeset, IsMove = true };
            var count = 0;
            foreach (var (path, held) in holding)
            {
                // An article's text is its source's; a note changed since is left to its address, which is followed.
                if (caller.Refuse(command, path) is not null || await store.GetForUpkeepAsync(path, ct) is not { Source: null } current
                    || Readdressed(current.Content, held, l => moves[VaultLinks.In(home, l.Path)]) is not { } content)
                {
                    if (!unnamed.Contains(path)) failed.Add(path);
                    continue;
                }

                // Upkeep of the system's, as the links within the vault (ADR 0147).
                var upkeep = current.ReadOnly.Any || current.Hidden;
                if (upkeep) batch.LinkRewrites.Add(path);
                batch.Replaces.Add((current, NoteWriter.Next(
                    current, content, Writers.Marked(writer, command), reference, now, upkeep ? null : changeset, message: upkeep ? LinkRewrite : null)));
                count += held.Count;
            }

            if (batch.Replaces.Count == 0) continue;
            if (await CommittedAsync(batch, writer, reference, now, ct))
            {
                links += count;
                hidden += batch.Replaces.Count(r => r.Current.Hidden);
                changed.AddRange(batch.Replaces.Where(r => !r.Current.Hidden).Select(r => r.Current.Path));
            }
            else failed.AddRange(batch.Replaces.Select(r => r.Current.Path).Where(p => !unnamed.Contains(p)));
        }

        var said = failed.Count == 0 ? "" : $"; the old web address still stands in {string.Join(", ", failed.Select(p => p.Value).Order(TextOrder.Default))} and leads here for 30 days";
        if (kept > 0)
        {
            said += $"; {kept} {(kept == 1 ? "link" : "links")} in {string.Join(", ", sharing)} {(kept == 1 ? "keeps" : "keep")} the old web address, as others read {(sharing.Count == 1 ? "that vault" : "those vaults")}: {(kept == 1 ? "it leads" : "they lead")} here for 30 days";
        }

        return new Addresses(links, changed, hidden, said);
    }

    /// <summary>Whether the batch was written. Whatever stopped it, a note changed meanwhile or a vault that takes no
    /// writes right now, the move before it stands and must not be reported as failed.</summary>
    private async Task<bool> CommittedAsync(NoteBatch batch, string writer, WriterRef reference, DateTime now, CancellationToken ct)
    {
        try
        {
            return (await store.TryCommitAsync(batch, writer, reference, now, ct)).Count == 0;
        }
        catch (Exception)
        {
            return false;
        }
    }

    /// <summary>The content with each address leading to its target; null if one no longer stands where it was read.</summary>
    private static string? Readdressed(string content, IEnumerable<VaultLink> links, Func<VaultLink, VaultPath> target)
    {
        var lines = Lines.Split(content).ToArray();
        foreach (var link in links.OrderByDescending(l => l.Start))
        {
            if (link.Line >= lines.Length || link.Start > lines[link.Line].Length
                || !lines[link.Line].AsSpan(link.Start).StartsWith(link.Raw, StringComparison.Ordinal)) return null;
            var line = lines[link.Line];
            lines[link.Line] = string.Concat(line.AsSpan(0, link.Start), link.WithPath(target(link)), line.AsSpan(link.Start + link.Raw.Length));
        }

        var result = Lines.Join(lines);
        return content.EndsWith('\n') ? result + "\n" : result;
    }
}
