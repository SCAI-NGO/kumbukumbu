// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Notes;

public sealed partial class NoteMover
{
    /// <summary>What a move did to the web addresses of what it moved; <paramref name="Note"/>: what it left, as the end of
    /// the move's message, or "". <paramref name="Hidden"/>: how many notes hidden from the caller were rewritten.
    /// <paramref name="Versions"/>: the version each rewritten note has now.</summary>
    private sealed record Addresses(int Links, IReadOnlyList<VaultPath> Changed, int Hidden, string Note, IReadOnlyDictionary<VaultPath, string> Versions);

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
        var (links, hidden, changed, failed, kept, sharing) = (0, 0, new List<VaultPath>(), new List<string>(), 0, new List<string>());
        var versions = new Dictionary<VaultPath, string>();
        IReadOnlyDictionary<string, string> vaults;
        try
        {
            vaults = await store.VaultIdsAsync(ct);
        }
        catch (Exception)
        {
            return new Addresses(0, [], 0, Stands([home]), versions);
        }

        if (!vaults.TryGetValue(home, out var id)) return new Addresses(0, [], 0, "", versions);
        foreach (var vault in vaults.Keys.Order(StringComparer.Ordinal))
        {
            try
            {
                await RewriteInAsync(vault);
            }
            catch (Exception)
            {
                // Whatever stopped it (the database, a vault that takes no writes right now), the move before it stands
                // and must not be reported as failed.
                failed.Add(vault);
            }
        }

        var said = failed.Count == 0 ? "" : Stands(failed);
        if (kept > 0)
        {
            said += $"; {kept} {(kept == 1 ? "link" : "links")} in {string.Join(", ", sharing)} {(kept == 1 ? "keeps" : "keep")} the old web address, as others read {(sharing.Count == 1 ? "that vault" : "those vaults")}: {(kept == 1 ? "it leads" : "they lead")} here for 30 days";
        }

        return new Addresses(links, changed, hidden, said, versions);

        static string Stands(IEnumerable<string> where) =>
            $"; the old web address may still stand in {string.Join(", ", where.Order(TextOrder.Default))} and leads here for 30 days";

        async Task RewriteInAsync(string vault)
        {
            List<VaultLink> Moved(IEnumerable<VaultLink> held) => [.. held.Where(l => l.VaultId == id && moves.ContainsKey(VaultLinks.In(home, l.Path)))];
            var holding = (await VaultLinks.HoldingAsync(store, vault, id, ct)).Select(h => (h.Note.Path, Links: Moved(h.Links))).Where(h => h.Links.Count > 0).ToList();
            var named = holding.Count;
            // A note hidden from an agent (ADR 0148) is rewritten too, as its links within the vault are, and never named.
            foreach (var path in (await store.HiddenAsync(VaultPath.Root.Child(vault), ct)).Where(p => p.IsNote))
            {
                if (await store.GetForUpkeepAsync(path, ct) is { Source: null } note && Moved(VaultLink.Parse(note.Content)) is { Count: > 0 } held) holding.Add((path, held));
            }

            if (holding.Count == 0) return;
            if (vault != home && await store.VaultInfoAsync(vault, ct) is { } info && (info.Shared || info.Owner is not null))
            {
                if (named == 0) return;
                kept += holding.Take(named).Sum(h => h.Links.Count);
                sharing.Add(vault);
                return;
            }

            var unnamed = holding.Skip(named).Select(h => h.Path).ToHashSet();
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
                    if (!unnamed.Contains(path)) failed.Add(path.Value);
                    continue;
                }

                // Upkeep of the system's, as the links within the vault (ADR 0147).
                var upkeep = current.ReadOnly.Any || current.Hidden;
                if (upkeep) batch.LinkRewrites.Add(path);
                batch.Replaces.Add((current, NoteWriter.Next(
                    current, content, Writers.Marked(writer, command), reference, now, upkeep ? null : changeset, message: upkeep ? LinkRewrite : null)));
                count += held.Count;
            }

            if (batch.Replaces.Count == 0) return;
            var written = batch.Replaces.Select(r => r.Current.Path).ToList();
            if ((await store.TryCommitAsync(batch, writer, reference, now, ct)).Count == 0)
            {
                links += count;
                foreach (var (_, next) in batch.Replaces) versions[next.Path] = next.Version;
                hidden += written.Count(unnamed.Contains);
                changed.AddRange(written.Where(p => !unnamed.Contains(p)));
            }
            else failed.AddRange(written.Where(p => !unnamed.Contains(p)).Select(p => p.Value));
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
