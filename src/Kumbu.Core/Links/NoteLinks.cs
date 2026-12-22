// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Graph;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Links;

/// <summary>A link of a note and where it leads.</summary>
public sealed record ResolvedLink(NoteLink Link, LinkResolution Resolution);

/// <summary>A line of another note that links to a note or attachment; <paramref name="Line"/> 0-based.
/// <paramref name="Ambiguous"/>: the link matches several, this one among them. <paramref name="Text"/>: null for a
/// drive's file its server couldn't give right now (the line is the index's).</summary>
public sealed record Backlink(VaultPath Source, int Line, string? Text, bool Ambiguous);

/// <summary>The links of a note and the notes that link to a note or attachment, resolved within the vault, and by web
/// address across vaults: what <c>links</c>, <c>backlinks</c> and the REST API answer from.</summary>
public static class NoteLinks
{
    /// <summary>The links in <paramref name="content"/> (the note at <paramref name="path"/>, or a version of it),
    /// resolved against the notes and attachments of its vault as they are now.</summary>
    public static async Task<IReadOnlyList<ResolvedLink>> OfAsync(INoteReader notes, VaultPath path, string content, CancellationToken ct)
    {
        var vault = VaultPath.Root.Child(path.Segments[0]);
        var graph = await notes.GraphAsync(vault, ct);
        var hidden = await notes.HiddenAsync(vault, ct);
        // The current content's links are the graph's; another version's are read from it, and resolve the same way. A
        // drive's graph holds only its links' targets and lines (the WebDAV drives design §4.1): its file's links are read
        // from its content.
        if (graph.Extracts.ContainsKey(path) && await notes.VaultInfoAsync(path.Segments[0], ct) is not { Drive: true } && await notes.ReadAsync(path, ct) == content)
        {
            return Hide(graph.LinksOf(path), hidden);
        }


        var resolver = new LinkResolver(
            graph.Vault, graph.Extracts.Keys, graph.Attachments, graph.Extracts.ToDictionary(e => e.Key, e => e.Value.Aliases));
        return Hide([.. NoteLink.Parse(content).Select(link => new ResolvedLink(link, resolver.Resolve(path, link)))], hidden);
    }

    /// <summary>The links with those to a file hidden from the reader (ADR 0148) as <see cref="LinkKind.Hidden"/>, and
    /// hidden candidates of an ambiguous one left out: nothing names a hidden file.</summary>
    private static IReadOnlyList<ResolvedLink> Hide(IReadOnlyList<ResolvedLink> links, IReadOnlySet<VaultPath> hidden)
    {
        if (hidden.Count == 0) return links;
        return [.. links.Select(l => l.Resolution switch
        {
            { Target: { } t } when hidden.Contains(t) => l with { Resolution = new LinkResolution(LinkKind.Hidden, null, []) },
            { Candidates.Count: > 0 } r when r.Candidates.Any(hidden.Contains) =>
                l with { Resolution = r with { Candidates = [.. r.Candidates.Where(c => !hidden.Contains(c))] } },
            _ => l,
        })];
    }

    /// <summary>The lines that link to <paramref name="path"/>: those of its vault, by source path and line, then the lines
    /// whose link is ambiguous and may mean it, then those that hold its web address, in any vault the caller can open
    /// (<see cref="VaultLinks"/>).</summary>
    public static async Task<IReadOnlyList<Backlink>> ToAsync(INoteReader notes, VaultPath path, CancellationToken ct)
    {
        var within = await WithinAsync(notes, path, ct);
        var addressed = await new VaultLinks(notes).ToAsync(path, ct);
        // A line is listed once; one that may mean the note and also holds its address does mean it.
        var certain = addressed.Select(b => (b.Source, b.Line)).ToHashSet();
        var shown = within.Where(b => !b.Ambiguous || !certain.Contains((b.Source, b.Line))).ToList();
        var known = shown.Select(b => (b.Source, b.Line)).ToHashSet();
        return [.. shown, .. addressed.Where(b => !known.Contains((b.Source, b.Line)))];
    }

    private static async Task<IReadOnlyList<Backlink>> WithinAsync(INoteReader notes, VaultPath path, CancellationToken ct)
    {
        var vault = VaultPath.Root.Child(path.Segments[0]);
        var graph = await notes.GraphAsync(vault, ct);
        if (graph.IndexOf(path) is not { } node || graph.InEdges(node).Count == 0) return [];
        if ((await notes.HiddenAsync(vault, ct)).Contains(path)) return [];
        var contents = (await notes.ReadNotesUnderAsync(vault, ct)).ToDictionary(n => n.Path, n => n.Content);
        IReadOnlySet<VaultPath> unreachable = new HashSet<VaultPath>();
        // A drive keeps no text (the WebDAV drives design §6.2): the files that link here are read live (LiveReads); one
        // its server can't give now keeps its lines, from the index, without their text.
        if (await notes.VaultInfoAsync(vault.Segments[0], ct) is { Drive: true })
        {
            var (texts, unavailable) = await LiveReads.ReadAsync(notes, graph.InEdges(node).Select(e => graph.Nodes[graph.Edges[e].From].Path!), ct);
            foreach (var (source, text) in texts)
            {
                if (text is not null) contents[source] = text;
            }

            unreachable = unavailable.Keys.ToHashSet();
        }

        return To(graph, contents.GetValueOrDefault, path, unreachable);
    }

    /// <summary><see cref="WithinAsync"/> from <paramref name="graph"/>, each line's text from <paramref name="content"/>:
    /// per in-edge, the lines of its source where a link leads to <paramref name="target"/>, then those where one is
    /// ambiguous with it among the candidates. The content is read after the graph, so a write in between may have
    /// removed a source (null) or shortened it: what it no longer has is left out. A source in <paramref name="unreachable"/>
    /// gives its lines as the graph has them, without their text.</summary>
    public static IReadOnlyList<Backlink> To(LinkGraph graph, Func<VaultPath, string?> content, VaultPath target, IReadOnlySet<VaultPath>? unreachable = null)
    {
        if (graph.IndexOf(target) is not { } node) return [];
        var exact = new List<Backlink>();
        var maybe = new List<Backlink>();
        foreach (var edge in graph.InEdges(node))
        {
            var source = graph.Nodes[graph.Edges[edge].From].Path!;
            IReadOnlyList<string>? lines = null;
            if (content(source) is { } text) lines = Lines.Split(text);
            else if (unreachable?.Contains(source) != true) continue;
            var links = graph.LinksOf(source).Where(l => l.Link.Target.Trim().Length > 0 && (lines is null || l.Link.Line < lines.Count)).ToList();
            exact.AddRange(links.Where(l => l.Resolution.Target == target).Select(l => l.Link.Line).Distinct()
                .Select(line => new Backlink(source, line, lines?[line], Ambiguous: false)));
            maybe.AddRange(links
                .Where(l => l.Resolution.Kind == LinkKind.Ambiguous && l.Resolution.Candidates.Contains(target))
                .Select(l => l.Link.Line).Distinct()
                .Select(line => new Backlink(source, line, lines?[line], Ambiguous: true)));
        }

        return [.. exact, .. maybe];
    }

    /// <summary>The lines of the other notes in the vault that name <paramref name="path"/> without linking to it (see
    /// <see cref="Mentions"/>), by source path and line; archived notes only when <see cref="ArchiveFolder.Shown"/>.
    /// An attachment has none.</summary>
    public static async Task<IReadOnlyList<Mention>> MentionsAsync(INoteReader notes, VaultPath path, bool archive, CancellationToken ct)
    {
        if (!path.IsNote) return [];
        var title = path.Name[..^".md".Length].Normalize(NormalizationForm.FormC);

        var vault = VaultPath.Root.Child(path.Segments[0]);
        var all = await notes.ReadNotesUnderAsync(vault, ct);
        // The minimum length counts per term: a short title may still have long aliases.
        string[] terms = [title, .. all.FirstOrDefault(n => n.Path == path) is { } own ? NoteAliases.Of(own.Content) : []];
        var shown = ArchiveFolder.Shown(path, archive);
        var result = new List<Mention>();
        foreach (var source in all.OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            ct.ThrowIfCancellationRequested();
            if (source.Path == path || (!shown && ArchiveFolder.Contains(source.Path))) continue;
            var lines = Lines.Split(source.Content);
            result.AddRange(Mentions.In(source.Content, terms, ct).Select(m => new Mention(source.Path, m.Line, lines[m.Line], m.Marks)));
        }

        return result;
    }
}
