// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Search;

public enum SearchMode
{
    /// <summary>Cosine similarity plus the word bonus; by words alone while meaning isn't available.</summary>
    Hybrid,

    /// <summary>BM25 alone.</summary>
    Words,

    /// <summary>Cosine similarity alone; nothing while meaning isn't available.</summary>
    Meaning,
}

/// <summary>A ranked section; <paramref name="Score"/> is null when it was ranked by words (BM25 scores say
/// nothing outside their own search).</summary>
public sealed record SectionHit(Chunk Chunk, double? Score)
{
    /// <summary>For a page of a PDF: its number. <see cref="Chunk"/> then holds the PDF's path and no text (the
    /// index has only the page's vector; its text is read for the output).</summary>
    public int? Page { get; init; }

    /// <summary>With <see cref="Page"/>: the part of the page's best-ranking chunk (<see cref="PageChunk.Part"/>).</summary>
    public int? PagePart { get; init; }

    /// <summary>A section of a drive's file, or a page of a drive's PDF (the WebDAV drives design §6.3), ranked by its stored
    /// embedding and read live.</summary>
    public bool Drive { get; init; }

    /// <summary>With <see cref="Drive"/>: the file couldn't be read live, so <see cref="Chunk"/> holds its path and start
    /// line, and no text.</summary>
    public bool ExcerptUnavailable { get; init; }

    /// <summary>With <see cref="ExcerptUnavailable"/>: why, in a few words (<see cref="LiveReadException.Why"/>).</summary>
    public string? WhyUnavailable { get; init; }
}

/// <param name="Semantic">The semantic search, or null for <see cref="SearchMode.Words"/>.</param>
/// <param name="FellBackToWords">Ranked by words because nothing had a cosine yet (first indexing, a model switch).</param>
public sealed record SectionSearchResult(IReadOnlyList<SectionHit> Hits, SemanticResult? Semantic, bool FellBackToWords)
{
    /// <summary>Asked for meaning only, but semantic search isn't available.</summary>
    public bool MeaningUnavailable { get; init; }
}

/// <summary>
/// The ranking of <c>semsearch</c> (concept §6), for the command and the REST API alike: embeddings for meaning,
/// BM25 for exact words and names. The hybrid ranks by cosine similarity plus a small bonus for the query's words.
/// </summary>
public static class SectionSearch
{
    private const int SnippetLength = 160;

    /// <summary>The k of reciprocal rank fusion: an item scores 1 / (k + its rank) in each list (<c>skills find</c> fuses so too).</summary>
    internal const double RankFusionK = 60;

    /// <summary>Ranks the sections of <paramref name="notes"/> (the notes below <paramref name="scope"/>) and returns
    /// the best <paramref name="max"/>; headings with nothing below them don't count. With <paramref name="pages"/>,
    /// the pages of PDFs the index found by meaning rank among them, by their cosine alone (their text isn't at hand
    /// for a word bonus); a search by words finds notes only. The pages of PDFs in a vault's archive take part only
    /// with <paramref name="archive"/> or a scope inside it; leaving archived notes out is the caller's. With
    /// <paramref name="alternate"/>, which gives a Wikipedia article's text in another stored language
    /// (<see cref="Wikipedia.ArticleNote.Searchable"/>), the hits in those languages rank too, by meaning, as chunks
    /// that carry their <see cref="Chunk.Lang"/>; without it they are left out. With <paramref name="drives"/>, the
    /// reader that tells drives and reads their files, the sections of drive files the index found rank among them too
    /// (the WebDAV drives design §6.3): by their cosine and their file name, as Kumbu² keeps no text of them; those
    /// listed are read live for their text, each file once; without it they are left out.</summary>
    public static async Task<SectionSearchResult> RankAsync(
        IReadOnlyList<Note> notes, VaultPath scope, string query, SearchMode mode, int max, ISearchIndex index, CancellationToken ct, bool pages = false,
        bool archive = false, Func<VaultPath, bool>? leftOut = null, Func<VaultPath, string, CancellationToken, Task<Note?>>? alternate = null,
        INoteReader? drives = null)
    {
        // The same bound as the stored chunks, so that the boundaries match theirs.
        var bound = index.Bound;
        var chunks = notes.OrderBy(n => n.Path.Value, TextOrder.Default).SelectMany(n => Chunker.Split(n, bound)).ToList();

        // Every chunk with a cosine takes part, so the bonus can lift a section from anywhere in the scope.
        SemanticResult? semantic = null;
        var fellBack = false;
        List<(Chunk Chunk, double? Score)> ranked;
        var pageChunks = new Dictionary<Chunk, (int Page, int Part)>(ReferenceEqualityComparer.Instance);
        var driveChunks = new HashSet<Chunk>(ReferenceEqualityComparer.Instance);
        if (mode == SearchMode.Words) ranked = RankByWords(chunks, query);
        else
        {
            semantic = await index.SearchAsync(scope, query, int.MaxValue, ct);
            if (semantic.State == SemanticState.Ready)
            {
                // Vaults whose provider is unavailable, and notes being chunked anew, are ranked by words; so are the
                // sections written since, of a note whose indexing is held back.
                var wordsOnly = semantic.WordsOnlyVaults.ToHashSet(StringComparer.Ordinal);
                var stale = semantic.StaleNotes.ToHashSet();
                var edited = semantic.EditedNotes.ToHashSet();
                var embedded = edited.Count == 0 ? [] : semantic.Hits.Where(h => h.Lang is null && edited.Contains(h.Path)).Select(h => (h.Path, h.StartLine, h.Part)).ToHashSet();
                bool ByWords(Chunk c) => wordsOnly.Contains(c.Path.Vault!) || stale.Contains(c.Path) || (edited.Contains(c.Path) && !embedded.Contains(c.Key));
                var (byMeaning, byWords) = wordsOnly.Count == 0 && stale.Count == 0 && edited.Count == 0
                    ? (chunks, [])
                    : (chunks.Where(c => !ByWords(c)).ToList(), chunks.Where(ByWords).ToList());
                var alternates = alternate is null ? [] : await AlternatesAsync(
                    edited.Count == 0 ? byMeaning : chunks.Where(c => !wordsOnly.Contains(c.Path.Vault!) && !stale.Contains(c.Path)).ToList(), semantic, bound, alternate, ct);
                ranked = RankByMeaning([.. byMeaning, .. alternates], semantic, query, mode == SearchMode.Meaning);
                if (pages) ranked = WithPages(ranked, semantic, pageChunks, ArchiveFolder.Shown(scope, archive), leftOut);
                if (drives is not null)
                {
                    ranked = await WithDrivesAsync(ranked, chunks, semantic, drives, query, mode == SearchMode.Meaning, driveChunks, ArchiveFolder.Shown(scope, archive), leftOut, ct);
                }

                // Right after a model switch or on first indexing nothing has a cosine yet; the words still find something.
                if (ranked.Count == 0 && semantic.Pending > 0 && mode != SearchMode.Meaning)
                {
                    ranked = RankByWords(chunks, query);
                    fellBack = true;
                }
                else if (byWords.Count > 0 && mode != SearchMode.Meaning)
                {
                    ranked = FuseByRank(ranked, RankByWords(byWords, query));
                }
            }
            else if (mode == SearchMode.Meaning) return new SectionSearchResult([], semantic, false) { MeaningUnavailable = true };
            else ranked = RankByWords(chunks, query);
        }

        // Headings with nothing below them say little; they still rank, but the next section takes their place.
        var listed = ranked.Where(r => !IsHeadingOnly(r.Chunk)).Take(max)
            .Select(r => pageChunks.TryGetValue(r.Chunk, out var page)
                ? new SectionHit(r.Chunk, r.Score) { Page = page.Page, PagePart = page.Part }
                : new SectionHit(r.Chunk, r.Score) { Drive = driveChunks.Contains(r.Chunk) }).ToList();
        if (driveChunks.Count > 0) listed = await ReadLiveAsync(listed, drives!, bound, ct);
        // A drive's PDF pages are marked too; the command reads their text live.
        if (drives is not null && pageChunks.Count > 0)
        {
            var isDrive = new Dictionary<string, bool>(StringComparer.Ordinal);
            for (var i = 0; i < listed.Count; i++)
            {
                if (listed[i].Page is null || listed[i].Chunk.Path.Vault is not { } vault) continue;
                if (!isDrive.TryGetValue(vault, out var drive)) isDrive[vault] = drive = await drives.VaultInfoAsync(vault, ct) is { Drive: true };
                if (drive) listed[i] = listed[i] with { Drive = true };
            }
        }

        return new SectionSearchResult(listed, semantic, fellBack);
    }

    /// <summary>The drives below <paramref name="scope"/>, by name: what a search by words, tags or exact text leaves out.</summary>
    public static async Task<IReadOnlyList<string>> DrivesInAsync(INoteReader notes, VaultPath scope, CancellationToken ct)
    {
        IEnumerable<string> vaults = scope.IsRoot ? await notes.ListVaultsAsync(ct) : [scope.Segments[0]];
        var drives = new List<string>();
        foreach (var vault in vaults)
        {
            if (await notes.VaultInfoAsync(vault, ct) is { Drive: true }) drives.Add(vault);
        }

        return drives;
    }

    /// <summary>The line that says a search <paramref name="by"/> words, tags or exact text left <paramref name="drives"/>
    /// out, and what finds their files instead (the WebDAV drives design §6.3).</summary>
    public static string DrivesLeftOut(IReadOnlyList<string> drives, string by, string instead) =>
        $"{(drives.Count == 1 ? $"the drive {drives[0]} is" : $"the drives {string.Join(", ", drives)} are")} left out: "
        + $"Kumbu² keeps no text or tags of a drive's files, so {by} can't search them; {instead} finds them by meaning";

    /// <summary>
    /// <c>rg -F -i</c> over the notes, grouped by section: each section (chunk) with a line containing
    /// <paramref name="query"/>, ignoring case, in path and line order, with its first such line. A match in YAML
    /// frontmatter belongs to no section and isn't listed.
    /// </summary>
    public static IReadOnlyList<(Chunk Chunk, string FirstMatch)> Exact(IReadOnlyList<Note> notes, string query, int max)
    {
        var regex = Sh.Commands.Rg.Pattern([query], fixedStrings: true, wordRegexp: false, ignoreCase: true);
        var result = new List<(Chunk, string)>();
        foreach (var note in notes.OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            var lines = Lines.Split(note.Content);
            var matches = Enumerable.Range(0, lines.Count).Where(i => regex.IsMatch(lines[i])).ToList();
            if (matches.Count == 0) continue;
            foreach (var chunk in Chunker.Sections(note))
            {
                var first = matches.FirstOrDefault(m => m >= chunk.StartLine && m < chunk.EndLine, -1);
                if (first < 0) continue;
                result.Add((chunk, lines[first]));
                if (result.Count == max) return result;
            }
        }

        return result;
    }

    /// <summary>The start of a section's text, without its headings, on one line.</summary>
    public static string Snippet(Chunk chunk)
    {
        var text = string.Join(' ', Body(chunk).Select(l => l.Trim()));
        if (text.Length == 0) text = chunk.Text.Trim();
        return Shorten(text);
    }

    /// <summary>
    /// The line of the section, below its heading, that matched best, trimmed like <see cref="Snippet"/>: the first
    /// that contains the whole query (ignoring case; a substring, so "Pumpe 5" is in "Pumpe 50"), else the first
    /// with the most distinct words of the query (<see cref="Bm25.QueryTerms"/>); the start of the section if no line
    /// holds any of them. Both are compared as <see cref="Bm25.Terms"/> reads them (FormKC), so a note written
    /// decomposed matches as well.
    /// </summary>
    public static string Snippet(Chunk chunk, string query)
    {
        var terms = Bm25.QueryTerms(query);
        var whole = query.Normalize(NormalizationForm.FormKC);
        string? best = null;
        var most = 0;
        foreach (var line in Body(chunk).Select(l => l.Trim()).Where(l => l.Length > 0))
        {
            if (line.Normalize(NormalizationForm.FormKC).Contains(whole, StringComparison.OrdinalIgnoreCase)) return Shorten(line);
            var count = Bm25.Terms(line).Where(terms.Contains).Distinct().Count();
            if (count > most) (best, most) = (line, count);
        }

        return best is null ? Snippet(chunk) : Shorten(best);
    }

    /// <summary>The non-blank lines of a chunk that aren't headings (a merged chunk holds several; a table part starts
    /// with its header row instead). A "# comment" in fenced code is no heading, also in a part of a code block that
    /// starts after its fence (<see cref="Chunk.Fence"/>).</summary>
    private static IEnumerable<string> Body(Chunk chunk)
    {
        var lines = chunk.Text.Split('\n');
        var code = chunk.Fence is null ? Outline.CodeLines(lines) : Outline.CodeLines([chunk.Fence, .. lines])[1..];
        return lines.Where((l, i) => l.Trim().Length > 0 && (code[i] || !Outline.HeadingRegex().IsMatch(l)));
    }

    /// <summary>At most the length of a snippet, with an ellipsis if cut.</summary>
    public static string Shorten(string text) => text.Length <= SnippetLength ? text : text[..SnippetLength] + "…";

    private static List<(Chunk, double?)> RankByWords(List<Chunk> chunks, string query) =>
        [.. Bm25.Rank(chunks.Select(c => c.EmbeddingText).ToList(), query).Select(r => (chunks[r.Index], (double?)null))];

    /// <summary>The chunks of the other languages the hits of <paramref name="chunks"/>' notes are in, each language's
    /// text as <paramref name="alternate"/> gives it, split as indexing split it.</summary>
    private static async Task<List<Chunk>> AlternatesAsync(
        List<Chunk> chunks, SemanticResult semantic, ChunkBound bound, Func<VaultPath, string, CancellationToken, Task<Note?>> alternate, CancellationToken ct)
    {
        var paths = chunks.Select(c => c.Path).ToHashSet();
        var alternates = new List<Chunk>();
        foreach (var (path, lang) in semantic.Hits.Where(h => h.Lang is not null && paths.Contains(h.Path)).Select(h => (h.Path, h.Lang!)).Distinct())
        {
            if (await alternate(path, lang, ct) is { } note) alternates.AddRange(Chunker.Split(note, bound).Select(c => c with { Lang = lang }));
        }

        return alternates;
    }

    private static List<(Chunk, double?)> RankByMeaning(List<Chunk> chunks, SemanticResult semantic, string query, bool meaningOnly)
    {
        var byKey = new Dictionary<((VaultPath, int, int), string?), Chunk>();
        foreach (var chunk in chunks) byKey.TryAdd((chunk.Key, chunk.Lang), chunk);
        var byPath = chunks.GroupBy(c => (c.Path, c.Lang)).ToDictionary(g => g.Key, g => g.ToList());
        var terms = meaningOnly ? [] : Bm25.QueryTerms(query);
        var cosines = new Dictionary<((VaultPath, int, int), string?), double>();
        foreach (var hit in semantic.Hits)
        {
            if (Locate(hit, byPath, byKey) is not { } key) continue;
            cosines[key] = Math.Max(cosines.GetValueOrDefault(key, double.MinValue), hit.Score);
        }

        // Ties keep the order of the notes and of the sections within them.
        return [.. chunks.Where(c => cosines.ContainsKey((c.Key, c.Lang)))
            .Select(c => (Chunk: c, Score: Fusion.Score(cosines[(c.Key, c.Lang)], terms, Bm25.Terms(c.EmbeddingText).ToHashSet())))
            .OrderByDescending(r => r.Score)
            .Select(r => (r.Chunk, (double?)r.Score))];
    }

    /// <summary>The pages of PDFs among the hits, one per page with the cosine and part of its best chunk, merged
    /// into <paramref name="ranked"/> by score; a section goes first on a tie, and of a page's parts on a tie, the
    /// first hit. Those in a vault's archive only if <paramref name="archived"/>; none of a PDF <paramref name="leftOut"/> leaves out.</summary>
    private static List<(Chunk, double?)> WithPages(
        List<(Chunk Chunk, double? Score)> ranked, SemanticResult semantic, Dictionary<Chunk, (int Page, int Part)> pageChunks, bool archived,
        Func<VaultPath, bool>? leftOut)
    {
        var best = new Dictionary<(VaultPath, int), (double Score, int Part)>();
        foreach (var hit in semantic.Hits)
        {
            if (!AttachmentFormat.IsPdf(hit.Path) || (!archived && ArchiveFolder.Contains(hit.Path)) || leftOut?.Invoke(hit.Path) == true) continue;
            if (!best.TryGetValue((hit.Path, hit.StartLine), out var known) || hit.Score > known.Score) best[(hit.Path, hit.StartLine)] = (hit.Score, hit.Part);
        }

        if (best.Count == 0) return ranked;
        foreach (var ((path, page), (_, part)) in best) pageChunks[new Chunk(path, "", page, page, "", "")] = (page, part);
        var found = pageChunks.Select(p => (Chunk: p.Key, Score: (double?)best[(p.Key.Path, p.Value.Page)].Score))
            .OrderBy(p => p.Chunk.Path.Value, TextOrder.Default).ThenBy(p => p.Chunk.StartLine);
        return [.. ranked.Select(r => (r.Chunk, r.Score, List: 0)).Concat(found.Select(p => (p.Chunk, p.Score, List: 1)))
            .OrderByDescending(r => r.Score).ThenBy(r => r.List).Select(r => (r.Chunk, r.Score))];
    }

    /// <summary>
    /// The sections of drive files among the hits, merged into <paramref name="ranked"/> by score, a vault's section first
    /// on a tie: by the best cosine of each (start line, part), plus the word bonus for the query's words in the file's
    /// name, which counts as a title. Each holds its path and start line, no text, until <see cref="ReadLiveAsync"/> reads
    /// it. A hit is a drive's when its vault, which has no note among <paramref name="chunks"/>, says it is a drive.
    /// </summary>
    private static async Task<List<(Chunk, double?)>> WithDrivesAsync(
        List<(Chunk Chunk, double? Score)> ranked, List<Chunk> chunks, SemanticResult semantic, INoteReader drives, string query, bool meaningOnly,
        HashSet<Chunk> driveChunks, bool archived, Func<VaultPath, bool>? leftOut, CancellationToken ct)
    {
        var known = chunks.Select(c => c.Path).ToHashSet();
        var candidates = semantic.Hits.Where(h => !AttachmentFormat.IsPdf(h.Path) && !known.Contains(h.Path)).ToList();
        if (candidates.Count == 0) return ranked;
        var isDrive = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var vault in candidates.Select(h => h.Path.Vault!).Distinct(StringComparer.Ordinal))
        {
            isDrive[vault] = await drives.VaultInfoAsync(vault, ct) is { Drive: true };
        }

        var best = new Dictionary<(VaultPath, int, int), double>();
        foreach (var hit in candidates)
        {
            if (!isDrive[hit.Path.Vault!] || (!archived && ArchiveFolder.Contains(hit.Path)) || leftOut?.Invoke(hit.Path) == true) continue;
            var key = (hit.Path, hit.StartLine, hit.Part);
            best[key] = Math.Max(best.GetValueOrDefault(key, double.MinValue), hit.Score);
        }

        if (best.Count == 0) return ranked;
        var terms = meaningOnly ? [] : Bm25.QueryTerms(query);
        var found = new List<(Chunk Chunk, double? Score)>();
        foreach (var ((path, line, part), cosine) in best.OrderBy(b => b.Key.Item1.Value, TextOrder.Default).ThenBy(b => b.Key.Item2).ThenBy(b => b.Key.Item3))
        {
            var chunk = new Chunk(path, "", line, line + 1, "", "") { Part = part };
            driveChunks.Add(chunk);
            found.Add((chunk, Fusion.Score(cosine, terms, Bm25.Terms(Title(path)).ToHashSet())));
        }

        return [.. ranked.Select(r => (r.Chunk, r.Score, List: 0)).Concat(found.Select(f => (f.Chunk, f.Score, List: 1)))
            .OrderByDescending(r => r.Score).ThenBy(r => r.List).Select(r => (r.Chunk, r.Score))];

        static string Title(VaultPath path) => path.Name.LastIndexOf('.') is var dot and > 0 ? path.Name[..dot] : path.Name;
    }

    /// <summary>
    /// The hits with the drive files' sections read live (<see cref="LiveReads"/>): each file listed once, its section found
    /// again by start line and part as indexing split it (or the section that now holds that line). A file that can't be read, or no longer
    /// holds the line, keeps its hit with <see cref="SectionHit.ExcerptUnavailable"/>.
    /// </summary>
    private static async Task<List<SectionHit>> ReadLiveAsync(List<SectionHit> listed, INoteReader drives, ChunkBound bound, CancellationToken ct)
    {
        var (texts, unavailable) = await LiveReads.ReadAsync(drives, listed.Where(h => h.Drive).Select(h => h.Chunk.Path), ct);
        var files = texts.ToDictionary(t => t.Key, t => t.Value is { } text ? Chunker.Split(new Note(t.Key, text), bound) : null);
        return [.. listed.Select(h =>
        {
            if (!h.Drive) return h;
            var (line, part) = (h.Chunk.StartLine, h.Chunk.Part);
            var chunk = files.GetValueOrDefault(h.Chunk.Path) is { } split
                ? split.FirstOrDefault(c => c.StartLine == line && c.Part == part) ?? split.FirstOrDefault(c => c.StartLine <= line && line < c.EndLine)
                : null;
            return chunk is null ? h with { ExcerptUnavailable = true, WhyUnavailable = unavailable.GetValueOrDefault(h.Chunk.Path) } : h with { Chunk = chunk };
        })];
    }

    /// <summary>
    /// Reciprocal rank fusion of the vaults ranked by meaning with those whose embedding provider is unavailable and
    /// the notes being chunked anew, ranked by words: each section scores 1 / (60 + its rank in its own list), ties going to meaning. A cosine and a
    /// BM25 score say nothing about each other, so only the ranks are merged (the meaning list keeps its scores, the
    /// words list has none, as in a search by words). Hybrid ranking over one model uses the cosine and the word bonus
    /// instead (<see cref="Fusion"/>), which measured better; this merges lists that can't share a score.
    /// </summary>
    private static List<(Chunk, double?)> FuseByRank(List<(Chunk Chunk, double? Score)> meaning, List<(Chunk Chunk, double? Score)> words)
    {
        return [.. meaning.Select((r, i) => (Hit: r, Fused: 1 / (RankFusionK + i + 1), List: 0))
            .Concat(words.Select((r, i) => (Hit: r, Fused: 1 / (RankFusionK + i + 1), List: 1)))
            .OrderByDescending(r => r.Fused)
            .ThenBy(r => r.List)
            .Select(r => r.Hit)];
    }

    internal static bool IsHeadingOnly(Chunk chunk)
    {
        return chunk.Text.Trim().Length > 0 && !Body(chunk).Any();
    }

    /// <summary>The current chunk for a hit: the same start line and part, or the chunk that now contains it (the index
    /// may lag behind a write by a moment), looked for among the note's own chunks, in the hit's language. A PDF's page is
    /// no note's.</summary>
    private static ((VaultPath, int, int), string?)? Locate(
        SemanticHit hit, Dictionary<(VaultPath, string?), List<Chunk>> byPath, Dictionary<((VaultPath, int, int), string?), Chunk> byKey)
    {
        if (AttachmentFormat.IsPdf(hit.Path)) return null;
        if (byKey.ContainsKey(((hit.Path, hit.StartLine, hit.Part), hit.Lang))) return ((hit.Path, hit.StartLine, hit.Part), hit.Lang);
        return byPath.GetValueOrDefault((hit.Path, hit.Lang))?.FirstOrDefault(c => c.StartLine <= hit.StartLine && hit.StartLine < c.EndLine) is { } found
            ? (found.Key, found.Lang)
            : null;
    }
}
