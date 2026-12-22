// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Graph;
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
/// and isn't mentioned: nobody learns of a vault that isn't theirs. One instance answers one request: it asks for a vault's
/// graph and hidden files, and for where a path leads, once, as a note may hold any number of addresses.
/// </summary>
public sealed class VaultLinks(INoteReader notes)
{
    private const int MaxHops = 10;

    private readonly Dictionary<string, LinkGraph> _graphs = new(StringComparer.Ordinal);
    private readonly Dictionary<string, IReadOnlySet<VaultPath>> _hidden = new(StringComparer.Ordinal);
    private readonly Dictionary<VaultPath, VaultPath?> _leads = [];
    private Dictionary<string, string>? _names;

    /// <summary>The addresses in <paramref name="content"/> that lead into the caller's vaults, in order.</summary>
    public async Task<IReadOnlyList<ResolvedVaultLink>> OfAsync(string content, CancellationToken ct)
    {
        var links = VaultLink.Parse(content);
        if (links.Count == 0) return [];
        _names ??= (await notes.VaultIdsAsync(ct)).ToDictionary(v => v.Value, v => v.Key, StringComparer.Ordinal);
        var result = new List<ResolvedVaultLink>();
        foreach (var link in links)
        {
            ct.ThrowIfCancellationRequested();
            if (!_names.TryGetValue(link.VaultId, out var vault)) continue;
            var named = In(vault, link.Path);
            var target = await FollowAsync(named, ct);
            var resolution =
                target is null ? new LinkResolution(LinkKind.NotFound, null, [])
                : (await HiddenAsync(vault, ct)).Contains(target) ? new LinkResolution(LinkKind.Hidden, null, [])
                : new LinkResolution(target.IsNote ? LinkKind.Note : LinkKind.Attachment, target, []);
            result.Add(new ResolvedVaultLink(link, named, resolution));
        }

        return result;
    }

    /// <summary>The note or file at <paramref name="path"/>, or where the vault's record says it moved to; null if it is
    /// nowhere. What lies at the path now always counts first.</summary>
    public async Task<VaultPath?> FollowAsync(VaultPath path, CancellationToken ct)
    {
        if (path.Segments.Count < 2) return null;
        if (_leads.TryGetValue(path, out var known)) return known;
        var vault = path.Segments[0];
        if (!_graphs.TryGetValue(vault, out var graph)) _graphs[vault] = graph = await notes.GraphAsync(VaultPath.Root.Child(vault), ct);
        var (at, since) = (path, DateTime.MinValue);
        for (var hop = 0; hop <= MaxHops; hop++)
        {
            if (graph.IndexOf(at) is { } node && graph.Nodes[node].Path == at) return _leads[path] = at;
            if (await notes.FindMoveAsync(at, ct) is not { } move || move.MovedAt < since) break;
            (at, since) = (move.To, move.MovedAt);
        }

        return _leads[path] = null;
    }

    private async Task<IReadOnlySet<VaultPath>> HiddenAsync(string vault, CancellationToken ct) =>
        _hidden.TryGetValue(vault, out var known) ? known : _hidden[vault] = await notes.HiddenAsync(VaultPath.Root.Child(vault), ct);

    /// <summary>The lines in all the caller's vaults that hold the address of <paramref name="target"/>, an older one of it
    /// included: its own vault first, then the others by name. A drive's files aren't read for it: their text isn't kept.</summary>
    public async Task<IReadOnlyList<Backlink>> ToAsync(VaultPath target, CancellationToken ct)
    {
        var vaults = await notes.VaultIdsAsync(ct);
        if (!vaults.TryGetValue(target.Segments[0], out var id)) return [];
        if ((await HiddenAsync(target.Segments[0], ct)).Contains(target)) return [];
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
                        if (await FollowAsync(In(target.Segments[0], link.Path), ct) != target) continue;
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
        var mark = VaultLink.Mark(id);
        var result = new List<(Note, IReadOnlyList<VaultLink>)>();
        foreach (var note in (await notes.ReadNotesUnderAsync(VaultPath.Root.Child(vault), ct)).Where(n => n.Content.Contains(mark, StringComparison.Ordinal)).OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            ct.ThrowIfCancellationRequested();
            var links = VaultLink.Parse(note.Content).Where(l => l.VaultId == id).ToList();
            if (links.Count > 0) result.Add((note, links));
        }

        // Asked last: it may cost a query, and most vaults hold no such address.
        return result.Count > 0 && await notes.VaultInfoAsync(vault, ct) is { Drive: true } ? [] : result;
    }

    internal static VaultPath In(string vault, VaultPath inside) => inside.Segments.Aggregate(VaultPath.Root.Child(vault), (path, segment) => path.Child(segment));
}
