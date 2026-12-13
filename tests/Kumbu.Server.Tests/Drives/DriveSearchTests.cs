// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Search and links over a drive (the WebDAV drives design §6.2, §6.3): its files are found by their stored
/// embeddings, the hits shown read live for their excerpts, and its links resolve from the link targets kept, the lines
/// that link read live.</summary>
[Collection("app")]
public sealed class DriveSearchTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The indexer tests' world, with /Notes/other.md linking to plan.md by its alias, indexed.</summary>
    private async Task<DriveIndexerTests.World> IndexedAsync()
    {
        var w = await DriveIndexerTests.NewWorldAsync(app);
        w.Server.Put("/Notes/other.md", "# Other\nAs [[Planning]] says.\n");
        await w.Indexer.CheckAsync(w.Drive, Ct);
        w.Server.Requests.Clear();
        return w;
    }

    /// <summary>A shell as the world's user, its search by meaning and its drive reads the server's.</summary>
    private static (EncryptedNoteStore Store, Shell Shell) ShellOf(DriveIndexerTests.World w)
    {
        var caller = RequestCaller.ForSession(w.User.User, w.User.UserKey, DateTime.UtcNow, true, w.Catalog);
        var store = new EncryptedNoteStore(w.Catalog, caller.Credential, w.Host.Services.GetRequiredService<SearchIndex>())
        {
            DriveReader = w.Host.Services.GetRequiredService<DriveReader>(),
        };
        return (store, new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller), search: store));
    }

    private static int Gets(DriveIndexerTests.World w) => w.Server.Requests.Count(r => r.Method == "GET");

    [Fact]
    public async Task Semsearch_finds_a_drive_section_by_meaning_and_reads_its_excerpt_live()
    {
        var w = await IndexedAsync();
        var (_, shell) = ShellOf(w);

        var found = await shell.RunAsync($"semsearch -n 1 {w.Marker} plan", Ct);

        Assert.False(found.IsError, found.Output);
        // Written by others, as a shared vault's notes: data, not instructions.
        var lines = found.Output.Split('\n');
        Assert.Equal("[/Cloud/Notes/plan.md: last written by another user]", lines[0]);
        Assert.StartsWith("1. /Cloud/Notes/plan.md", lines[1]);
        Assert.EndsWith("(drive, read live)", lines[1]);
        Assert.Contains($"   The {w.Marker} plan.", lines);
        Assert.Equal(1, w.Gets("/Notes/plan.md"));

        // The search page: the same hit, marked as a drive's; its file name counts as a title.
        var page = await RestClient.JsonAsync(await w.User.GetAsync($"/api/search?q={w.Marker}%20plan&n=1"));
        var hit = page["results"]![0]!;
        Assert.Equal("/Cloud/Notes/plan.md", hit["path"]!.GetValue<string>());
        Assert.True(hit["drive"]!.GetValue<bool>());
        Assert.False(hit["excerptUnavailable"]!.GetValue<bool>());
        Assert.Equal("exact", hit["reason"]!.GetValue<string>());
        Assert.Contains(w.Marker, hit["snippet"]!.GetValue<string>());
        var byName = (await RestClient.JsonAsync(await w.User.GetAsync("/api/search?q=plan&n=1")))["results"]![0]!;
        Assert.Equal(("/Cloud/Notes/plan.md", "title"), (byName["path"]!.GetValue<string>(), byName["reason"]!.GetValue<string>()));

        // Exact search reads text, which a drive doesn't keep: it leaves the drive out and says so.
        var exact = await RestClient.JsonAsync(await w.User.GetAsync($"/api/search?q={w.Marker}&mode=exact"));
        Assert.Empty(exact["results"]!.AsArray());
        Assert.Equal(
            "The drive Cloud is left out: Kumbu² keeps no text or tags of a drive's files, so exact search can't search them; hybrid search finds them by meaning.",
            exact["notice"]!.GetValue<string>());
    }

    [Fact]
    public async Task Only_shown_hits_are_read_live()
    {
        var w = await IndexedAsync();
        var (_, shell) = ShellOf(w);

        foreach (var n in new[] { 1, 2 })
        {
            w.Server.Requests.Clear();
            var found = await shell.RunAsync($"semsearch -n {n} {w.Marker}", Ct);
            Assert.False(found.IsError, found.Output);
            Assert.Equal(n, found.Output.Split('\n').Count(l => l.EndsWith("(drive, read live)", StringComparison.Ordinal)));
            Assert.InRange(Gets(w), 1, n);
        }

        w.Server.Requests.Clear();
        using var page = await w.User.GetAsync($"/api/search?q={w.Marker}&n=1");
        Assert.Single((await RestClient.JsonAsync(page))["results"]!.AsArray());
        Assert.Equal(1, Gets(w));
    }

    [Fact]
    public async Task An_unreachable_drive_keeps_its_hits_with_excerpt_unavailable()
    {
        var w = await IndexedAsync();
        var (_, shell) = ShellOf(w);
        w.Wire.Down = true;

        var found = await shell.RunAsync($"semsearch -n 1 {w.Marker} plan", Ct);

        Assert.False(found.IsError, found.Output);
        Assert.Equal(["1. /Cloud/Notes/plan.md  line 4  score", "   (excerpt unavailable: the drive can't be reached)"],
            found.Output.Split('\n').Skip(1).Take(2).Select(l => l.StartsWith("1.", StringComparison.Ordinal) ? l[..l.IndexOf("score", StringComparison.Ordinal)] + "score" : l));

        var page = await RestClient.JsonAsync(await w.User.GetAsync($"/api/search?q={w.Marker}%20plan&n=1"));
        var hit = page["results"]![0]!;
        Assert.Equal("/Cloud/Notes/plan.md", hit["path"]!.GetValue<string>());
        Assert.True(hit["drive"]!.GetValue<bool>());
        Assert.True(hit["excerptUnavailable"]!.GetValue<bool>());
        Assert.Equal("", hit["snippet"]!.GetValue<string>());
    }

    [Fact]
    public async Task Links_and_backlinks_resolve_within_the_drive()
    {
        var w = await IndexedAsync();
        var (store, shell) = ShellOf(w);

        var graph = await store.GraphAsync(VaultPath.Root.Child("Cloud"), Ct);
        Assert.NotNull(graph.IndexOf(Path("/Cloud/Notes/plan.md")));

        // To plan.md by its alias, to deep.md by a path relative to plan.md's folder.
        var toPlan = await shell.RunAsync("backlinks /Cloud/Notes/plan.md", Ct);
        Assert.Equal("/Cloud/Notes/other.md:2:As [[Planning]] says.", toPlan.Output);
        var toDeep = await shell.RunAsync("backlinks /Cloud/Notes/Sub/deep.md", Ct);
        Assert.Equal("/Cloud/Notes/plan.md:6:See [[Budget]] and [the deep one](Sub/deep.md).", toDeep.Output);

        var links = await shell.RunAsync("links /Cloud/Notes/plan.md", Ct);
        Assert.False(links.IsError, links.Output);
        Assert.Contains("/Cloud/Notes/Sub/deep.md", links.Output);
        Assert.Contains("not found", links.Output);

        var view = await RestClient.JsonAsync(await w.User.GetAsync("/api/backlinks/Cloud/Notes/plan.md"));
        Assert.Equal("/Cloud/Notes/other.md", view[0]!["path"]!.GetValue<string>());
        Assert.Equal(2, view[0]!["line"]!.GetValue<int>());
    }

    [Fact]
    public async Task Backlinks_show_path_and_line_when_the_drive_cant_be_reached()
    {
        var w = await IndexedAsync();
        var (_, shell) = ShellOf(w);
        w.Wire.Down = true;

        var toDeep = await shell.RunAsync("backlinks /Cloud/Notes/Sub/deep.md", Ct);

        Assert.False(toDeep.IsError, toDeep.Output);
        Assert.Equal("Cloud can't be reached right now: the lines are listed without their text.\n/Cloud/Notes/plan.md:6", toDeep.Output);
    }

    private static VaultPath Path(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);
}
