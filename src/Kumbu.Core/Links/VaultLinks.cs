// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Links;

/// <summary>An address in a note whose vault the caller can open. <paramref name="Named"/>: the path it names, in the
/// caller's name for the vault; where <paramref name="Resolution"/> leads elsewhere, the note has moved.</summary>
public sealed record ResolvedVaultLink(VaultLink Link, VaultPath Named, LinkResolution Resolution);

/// <summary>
/// Links by web address, which may cross vaults (links across vaults design): read from the notes in memory for each
/// caller, over the vaults open to them, and never stored. An address into a vault the caller can't open is no link here
/// and isn't mentioned: nobody learns of a vault that isn't theirs.
/// </summary>
public static class VaultLinks
{
    private const int MaxHops = 10;

    /// <summary>The addresses in <paramref name="content"/> that lead into the caller's vaults, in order.</summary>
    public static async Task<IReadOnlyList<ResolvedVaultLink>> OfAsync(INoteReader notes, string content, CancellationToken ct)
    {
        var links = VaultLink.Parse(content);
        if (links.Count == 0) return [];
        var vaults = (await notes.VaultIdsAsync(ct)).ToDictionary(v => v.Value, v => v.Key, StringComparer.Ordinal);
        var result = new List<ResolvedVaultLink>();
        foreach (var link in links)
        {
            if (!vaults.TryGetValue(link.VaultId, out var vault)) continue;
            var named = In(vault, link.Path);
            var target = await FollowAsync(notes, named, ct);
            var resolution =
                target is null ? new LinkResolution(LinkKind.NotFound, null, [])
                : (await notes.HiddenAsync(VaultPath.Root.Child(vault), ct)).Contains(target) ? new LinkResolution(LinkKind.Hidden, null, [])
                : new LinkResolution(target.IsNote ? LinkKind.Note : LinkKind.Attachment, target, []);
            result.Add(new ResolvedVaultLink(link, named, resolution));
        }

        return result;
    }

    /// <summary>The note or file at <paramref name="path"/>, or where the vault's record says it moved to; null if it is
    /// nowhere. What lies at the path now always counts first.</summary>
    public static async Task<VaultPath?> FollowAsync(INoteReader notes, VaultPath path, CancellationToken ct)
    {
        if (path.Segments.Count < 2) return null;
        var graph = await notes.GraphAsync(VaultPath.Root.Child(path.Segments[0]), ct);
        var since = DateTime.MinValue;
        for (var hop = 0; hop <= MaxHops; hop++)
        {
            if (graph.IndexOf(path) is { } node && graph.Nodes[node].Path == path) return path;
            if (await notes.FindMoveAsync(path, ct) is not { } move || move.MovedAt < since) return null;
            (path, since) = (move.To, move.MovedAt);
        }

        return null;
    }

    /// <summary>The lines in all the caller's vaults that hold the address of <paramref name="target"/>, an older one of it
    /// included: its own vault first, then the others by name. A drive's files aren't read for it: their text isn't kept.</summary>
    public static async Task<IReadOnlyList<Backlink>> ToAsync(INoteReader notes, VaultPath target, CancellationToken ct)
    {
        var vaults = await notes.VaultIdsAsync(ct);
        if (!vaults.TryGetValue(target.Segments[0], out var id)) return [];
        if ((await notes.HiddenAsync(VaultPath.Root.Child(target.Segments[0]), ct)).Contains(target)) return [];
        var leads = new Dictionary<VaultPath, bool>();
        var result = new List<Backlink>();
        foreach (var vault in vaults.Keys.OrderBy(v => v != target.Segments[0]).ThenBy(v => v, TextOrder.Default))
        {
            foreach (var (source, links) in await HoldingAsync(notes, vault, id, ct))
            {
                if (source.Path == target) continue;
                var lines = Lines.Split(source.Content);
                foreach (var line in links.GroupBy(l => l.Line))
                {
                    foreach (var link in line)
                    {
                        var named = In(target.Segments[0], link.Path);
                        if (!leads.TryGetValue(named, out var here)) leads[named] = here = await FollowAsync(notes, named, ct) == target;
                        if (!here) continue;
                        result.Add(new Backlink(source.Path, line.Key, lines[line.Key], Ambiguous: false));
                        break;
                    }
                }
            }
        }

        return result;
    }

    /// <summary>The notes of <paramref name="vault"/> with addresses into the vault <paramref name="id"/>, by path; none of a drive.</summary>
    internal static async Task<IReadOnlyList<(Note Note, IReadOnlyList<VaultLink> Links)>> HoldingAsync(INoteReader notes, string vault, string id, CancellationToken ct)
    {
        if (await notes.VaultInfoAsync(vault, ct) is { Drive: true }) return [];
        var mark = VaultLink.Mark(id);
        var result = new List<(Note, IReadOnlyList<VaultLink>)>();
        foreach (var note in (await notes.ReadNotesUnderAsync(VaultPath.Root.Child(vault), ct)).Where(n => n.Content.Contains(mark, StringComparison.Ordinal)).OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            ct.ThrowIfCancellationRequested();
            var links = VaultLink.Parse(note.Content).Where(l => l.VaultId == id).ToList();
            if (links.Count > 0) result.Add((note, links));
        }

        return result;
    }

    internal static VaultPath In(string vault, VaultPath inside) => inside.Segments.Aggregate(VaultPath.Root.Child(vault), (path, segment) => path.Child(segment));
}
