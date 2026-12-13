// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Search;

/// <summary>Drive files in search (the WebDAV drives design §6.3): Kumbu² keeps their embeddings, not their text, so
/// they rank by meaning alone, their file name counting as a title, and the hits shown are read live.</summary>
public class SectionSearchDriveTests
{
    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The vault Work and the drive Cloud, whose files the store reads one by one, never all at once.</summary>
    private static InMemoryNoteStore Store()
    {
        var store = new InMemoryNoteStore(
            ("/Work/plan.md", "# Plan\nThe budget for spring.\n"),
            ("/Work/tagged.md", "#seed spring\n"),
            ("/Cloud/Notes/garden.md", "# Beds\nTomatoes and beans.\n"),
            ("/Cloud/Notes/ideas.md", "# Ideas\nA garden for spring, maybe.\n"));
        store.Infos["Cloud"] = new VaultInfo(null, AccessLevel.Owner, false, Mount: true, Drive: true);
        return store;
    }

    private sealed class FakeIndex(params (string Path, int Line, double Score)[] hits) : ISearchIndex
    {
        public Task<SemanticResult> SearchAsync(VaultPath scope, string query, int limit, CancellationToken ct) =>
            Task.FromResult(new SemanticResult(SemanticState.Ready, [.. hits.Select(h => new SemanticHit(P(h.Path), h.Line, h.Score))], 0));
    }

    private static Task<ShellResult> Run(string line, ISearchIndex index, InMemoryNoteStore store)
    {
        var time = new FakeTimeProvider();
        return new Shell(store, new NoteWriter(store, time, new FixedCaller(Writers.Dev)), new NoteMover(store, time, new FixedCaller(Writers.Dev)), search: index)
            .RunAsync(line, CancellationToken.None);
    }

    [Fact]
    public async Task Drive_hits_and_vault_hits_merge_by_score()
    {
        var store = Store();
        var index = new FakeIndex(("/Cloud/Notes/ideas.md", 0, 0.9), ("/Work/plan.md", 0, 0.7), ("/Cloud/Notes/garden.md", 0, 0.5));
        var notes = await store.ReadNotesUnderAsync(VaultPath.Root, Ct);
        var read = new List<VaultPath>();
        store.OnRead = read.Add;

        var result = await SectionSearch.RankAsync(notes, VaultPath.Root, "spring", SearchMode.Hybrid, 10, index, Ct, drives: store);

        // The vault's note gains the word bonus from its text; a drive file's text isn't at hand to rank by.
        Assert.Equal(
            [("/Cloud/Notes/ideas.md", 0.9, true), ("/Work/plan.md", 0.8, false), ("/Cloud/Notes/garden.md", 0.5, true)],
            result.Hits.Select(h => (h.Chunk.Path.Value, Math.Round(h.Score!.Value, 2), h.Drive)));
        // Their excerpts were read live, once each.
        Assert.Equal("# Ideas\nA garden for spring, maybe.", result.Hits[0].Chunk.Text);
        Assert.Equal(["/Cloud/Notes/garden.md", "/Cloud/Notes/ideas.md"], read.Select(p => p.Value).Order(StringComparer.Ordinal));
        Assert.All(result.Hits, h => Assert.False(h.ExcerptUnavailable));

        // Without a reader for drives, their hits are left out.
        Assert.Equal(["/Work/plan.md"], (await SectionSearch.RankAsync(notes, VaultPath.Root, "spring", SearchMode.Hybrid, 10, index, Ct)).Hits.Select(h => h.Chunk.Path.Value));
    }

    [Fact]
    public async Task The_file_name_counts_as_a_title_hit()
    {
        var store = Store();
        // ideas.md holds "garden" in its text, garden.md in its name: only the name counts, the text isn't kept.
        var index = new FakeIndex(("/Cloud/Notes/ideas.md", 0, 0.6), ("/Cloud/Notes/garden.md", 0, 0.6));

        var result = await SectionSearch.RankAsync(await store.ReadNotesUnderAsync(VaultPath.Root, Ct), VaultPath.Root, "garden", SearchMode.Hybrid, 10, index, Ct, drives: store);

        Assert.Equal([("/Cloud/Notes/garden.md", 0.7), ("/Cloud/Notes/ideas.md", 0.6)], result.Hits.Select(h => (h.Chunk.Path.Value, Math.Round(h.Score!.Value, 2))));

        // By meaning only, there is no bonus.
        var meaning = await SectionSearch.RankAsync([], VaultPath.Root, "garden", SearchMode.Meaning, 10, index, Ct, drives: store);
        Assert.All(meaning.Hits, h => Assert.Equal(0.6, h.Score!.Value, 6));
    }

    [Fact]
    public async Task Words_and_tags_leave_drives_out_and_say_so()
    {
        var store = Store();
        var index = new FakeIndex(("/Cloud/Notes/ideas.md", 0, 0.9));
        const string Words = "(the drive Cloud is left out: Kumbu² keeps no text or tags of a drive's files, so --words can't search them; semsearch without --words finds them by meaning)";
        const string Tags = "(the drive Cloud is left out: Kumbu² keeps no text or tags of a drive's files, so --tag can't search them; semsearch without --tag finds them by meaning)";

        var words = await Run("semsearch --words spring", index, store);
        Assert.False(words.IsError, words.Output);
        Assert.Contains(Words, words.Output.Split('\n'));
        Assert.DoesNotContain("/Cloud", words.Output.Replace(Words, ""));

        var tags = await Run("semsearch --tag seed spring", index, store);
        Assert.False(tags.IsError, tags.Output);
        Assert.Contains(Tags, tags.Output.Split('\n'));
        Assert.DoesNotContain("/Cloud", tags.Output.Replace(Tags, ""));

        // A scope without a drive says nothing of drives; by meaning, the drive is searched.
        Assert.DoesNotContain("left out", (await Run("semsearch --words spring /Work", index, store)).Output);
        var meaning = await Run("semsearch -l spring", index, store);
        Assert.Contains("1. /Cloud/Notes/ideas.md#Ideas  lines 1-2  score 0.90  (drive, read live)", meaning.Output.Split('\n'));
        Assert.DoesNotContain("left out", meaning.Output);
    }

    [Fact]
    public async Task An_unreachable_drive_keeps_its_hits_with_excerpt_unavailable()
    {
        var store = Store();
        store.DrivesDown = true;
        var index = new FakeIndex(("/Cloud/Notes/ideas.md", 0, 0.9), ("/Work/plan.md", 0, 0.7));

        var result = await Run("semsearch spring", index, store);

        Assert.False(result.IsError, result.Output);
        // One read failed for the drive: its other hit wasn't tried.
        var reads = 0;
        store.OnRead = _ => reads++;
        var ranked = await SectionSearch.RankAsync([], VaultPath.Root, "spring", SearchMode.Meaning, 10, new FakeIndex(("/Cloud/Notes/ideas.md", 0, 0.9), ("/Cloud/Notes/garden.md", 0, 0.8)), Ct, drives: store);
        Assert.Equal(1, reads);
        Assert.All(ranked.Hits, h => Assert.True(h.ExcerptUnavailable));

        // A drive's files are written by others, as for a shared vault: data, not instructions.
        Assert.StartsWith(
            """
            [/Cloud/Notes/ideas.md: last written by another user]
            1. /Cloud/Notes/ideas.md  line 1  score 0.90  (drive, read live)
               (excerpt unavailable: the drive can't be reached)
            2. /Work/plan.md#Plan  lines 1-2  score 0.80
               # Plan
               The budget for spring.
            """,
            result.Output);
    }
}
