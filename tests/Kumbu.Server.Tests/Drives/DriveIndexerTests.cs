// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Drives;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The drive indexer (the WebDAV drives design §4, §5): it keeps the listing, the embeddings and the link targets
/// of the picked folders current, by <c>sync-collection</c> or by comparing ETags, and never keeps a file's text.</summary>
[Collection("app")]
public sealed class DriveIndexerTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>Between the client and the fake server: a switch for a server that can't be reached, and a gate GETs can
    /// be held at.</summary>
    private sealed class Wire(FakeWebDav server) : DelegatingHandler(server)
    {
        public bool Down { get; set; }

        /// <summary>Set: every GET signals <see cref="Reached"/> and waits for this.</summary>
        public TaskCompletionSource? Gate { get; set; }

        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (Down) throw new HttpRequestException("Connection refused");
            if (request.Method == HttpMethod.Get && Gate is { } gate)
            {
                Reached.TrySetResult();
                await gate.Task.WaitAsync(ct);
            }

            return await base.SendAsync(request, ct);
        }
    }

    private sealed record World(
        WebApplicationFactory<Program> Host, RestClient User, FakeWebDav Server, Wire Wire, UnlockedVault Drive, DriveIndexer Indexer, DriveStore Store,
        VaultCatalog Catalog, FakeTimeProvider Time, string Marker)
    {
        public int Gets(string path) => Server.Requests.Count(r => r.Method == "GET" && r.Path == path);

        /// <summary>How often the embedding model was given a text holding <paramref name="needle"/>.</summary>
        public int Embedded(FakeEmbedder embedder, string needle)
        {
            lock (embedder.Seen) return embedder.Seen.Count(s => !s.Query && s.Text.Contains(needle, StringComparison.Ordinal));
        }
    }

    /// <summary>
    /// A server whose drives reach a <see cref="FakeWebDav"/> holding /Notes (Markdown, text, a PDF, a picture) and
    /// /Private, a user with her vault Arbeit and the drive Cloud, which picked /Notes and isn't indexed yet. Its clock
    /// starts in 2037; its PDF sidecar answers two pages holding the world's marker.
    /// </summary>
    private async Task<World> WorldAsync()
    {
        var marker = "marker" + Guid.NewGuid().ToString("N");
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", $"---\naliases: [Planning]\n---\n# Plan\nThe {marker} plan.\nSee [[Budget]] and [the deep one](Sub/deep.md).\n");
        server.Put("/Notes/Sub/deep.md", "# Deep\nDeep thoughts.\n");
        server.Put("/Notes/todo.txt", $"{marker} to do\n");
        server.Put("/Notes/report.pdf", "%PDF-1.7\n%%EOF\n");
        server.Put("/Notes/beach.jpg", "not really a picture");
        server.Put("/Private/secret.md", "# Secret\n");
        var wire = new Wire(server);
        var time = new FakeTimeProvider(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));
        var sidecar = new FakePdfSidecar { Analysis = _ => FakePdfSidecar.Canned(2, n => $"The {marker} report, page {n}.") };
        var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => wire);
            s.RemoveAll<TimeProvider>();
            s.AddSingleton<TimeProvider>(time);
            s.RemoveAll<IPdfSidecar>();
            s.AddSingleton<IPdfSidecar>(sidecar);
        }));
        var user = await RestClient.NewAsync(host, "Arbeit");
        var drive = await DriveAsync(host, user, "Cloud", ["/Notes"]);
        server.Requests.Clear();
        return new World(host, user, server, wire, drive, host.Services.GetRequiredService<DriveIndexer>(), host.Services.GetRequiredService<DriveStore>(),
            host.Services.GetRequiredService<VaultCatalog>(), time, marker);
    }

    private static async Task<UnlockedVault> DriveAsync(WebApplicationFactory<Program> host, RestClient user, string name, IReadOnlyList<string> picks)
    {
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        var drive = await catalog.CreateForUserAsync(name, user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        await host.Services.GetRequiredService<DriveStore>()
            .SaveSettingsAsync(drive, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, picks, null, DriveStatus.Ok), Ct);
        return drive;
    }

    private Task<long> DocsAsync(string collection, UnlockedVault v, VaultPath? path = null)
    {
        var filter = new BsonDocument("vault", v.Id);
        if (path is { } p) filter["pid"] = new BsonBinaryData(v.PathId(p));
        return app.Database.GetCollection<BsonDocument>(collection).CountDocumentsAsync(filter, cancellationToken: Ct);
    }

    [Fact]
    public async Task Indexing_stores_embeddings_and_link_targets_but_no_text()
    {
        var w = await WorldAsync();

        await w.Indexer.CheckAsync(w.Drive, Ct);

        var drive = w.Drive.Drive!;
        Assert.Equal(
            ["/Cloud/Notes/Sub/deep.md", "/Cloud/Notes/beach.jpg", "/Cloud/Notes/plan.md", "/Cloud/Notes/report.pdf", "/Cloud/Notes/todo.txt"],
            drive.Listing.Files.Keys.Select(p => p.Value).Order(StringComparer.Ordinal));
        Assert.Contains(P("/Cloud/Notes/Sub"), drive.Listing.Folders);
        Assert.Equal(
            ["/Cloud/Notes/Sub/deep.md", "/Cloud/Notes/plan.md", "/Cloud/Notes/report.pdf", "/Cloud/Notes/todo.txt"],
            w.Drive.Embeddings.Keys.Select(p => p.Value).Order(StringComparer.Ordinal));
        Assert.Equal(w.Server.ETagOf("/Notes/plan.md"), w.Drive.Embeddings[P("/Cloud/Notes/plan.md")].Version);
        Assert.Equal(2, w.Drive.Embeddings[P("/Cloud/Notes/report.pdf")].Chunks.Select(c => c.StartLine).Distinct().Count());
        var links = drive.Links[P("/Cloud/Notes/plan.md")];
        Assert.Equal([("Budget", 5), ("Sub/deep.md", 5)], links.Targets.Select(t => (t.Target, t.Line)));
        Assert.Equal(["Planning"], links.Aliases);
        Assert.True(w.Embedded(app.Embedder, w.Marker) >= 3);
        Assert.Equal(0, w.Gets("/Notes/beach.jpg"));

        // Kept sealed, and nothing of the files' text: no note, no PDF analysis, no blob, and no marker anywhere.
        Assert.Equal(0, await DocsAsync("notes", w.Drive));
        Assert.Equal(0, await DocsAsync("pdf_analyses", w.Drive));
        Assert.Equal(0, await DocsAsync("blobs", w.Drive));
        Assert.Equal(4, await DocsAsync("embeddings", w.Drive));
        Assert.Equal(1, await DocsAsync("drive_links", w.Drive));
        var needle = Encoding.UTF8.GetBytes(w.Marker);
        var db = app.Database;
        foreach (var name in await (await db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct))
        {
            foreach (var doc in await db.GetCollection<BsonDocument>(name).Find(FilterDefinition<BsonDocument>.Empty).ToListAsync(Ct))
            {
                Assert.True(doc.ToBson().AsSpan().IndexOf(needle) < 0, $"{name} holds a file's text");
            }
        }

        // What another process loads is the same.
        var loaded = await DriveStore.LoadAsync(w.Catalog, w.Drive, Ct);
        Assert.Equal(drive.Listing.Files.Count, loaded.Listing.Files.Count);
        Assert.Equal(links.Targets, loaded.Links[P("/Cloud/Notes/plan.md")].Targets);
    }

    [Fact]
    public async Task Sync_collection_reindexes_only_what_changed()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Contains(w.Server.Requests, r => r.Method == "REPORT");
        w.Server.Requests.Clear();
        w.Server.Put("/Notes/todo.txt", $"{w.Marker} done\n");

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(["/Notes/todo.txt"], w.Server.Requests.Where(r => r.Method == "GET").Select(r => r.Path));
        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "PROPFIND");
        Assert.Equal(w.Server.ETagOf("/Notes/todo.txt"), w.Drive.Embeddings[P("/Cloud/Notes/todo.txt")].Version);
        Assert.Equal(w.Server.ETagOf("/Notes/todo.txt"), w.Drive.Drive!.Listing.Files[P("/Cloud/Notes/todo.txt")].ETag);

        // Nothing changed: nothing is read.
        w.Server.Requests.Clear();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "GET");
    }

    [Fact]
    public async Task Without_sync_collection_etags_are_compared()
    {
        var w = await WorldAsync();
        w.Server.SyncRefusal = 405;
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(4, w.Drive.Embeddings.Count);
        w.Server.Requests.Clear();
        w.Server.Put("/Notes/Sub/deep.md", "# Deep\nDeeper thoughts.\n");

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(["/Notes/Sub/deep.md"], w.Server.Requests.Where(r => r.Method == "GET").Select(r => r.Path));
        Assert.All(w.Server.Requests.Where(r => r.Method == "PROPFIND"), r => Assert.Equal("1", r.Depth));
        Assert.Contains(w.Server.Requests, r => r is { Method: "PROPFIND", Path: "/Notes/Sub" });
        Assert.Equal(w.Server.ETagOf("/Notes/Sub/deep.md"), w.Drive.Embeddings[P("/Cloud/Notes/Sub/deep.md")].Version);
    }

    [Fact]
    public async Task A_removed_file_leaves_the_index()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var plan = P("/Cloud/Notes/plan.md");
        // An embedding of a path the listing doesn't have, as an unpicking under a concurrent re-keying may leave.
        var stale = P("/Cloud/Old/stale.md");
        await w.Host.Services.GetRequiredService<SearchIndex>().EmbedTextAsync(w.Drive, stale, "\"s1\"", [(0, 0, "stale words")], Ct);
        Assert.True(w.Drive.Embeddings.ContainsKey(stale));
        w.Server.Remove("/Notes/plan.md");

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.False(w.Drive.Drive!.Listing.Files.ContainsKey(plan));
        Assert.False(w.Drive.Embeddings.ContainsKey(plan));
        Assert.False(w.Drive.Drive.Links.ContainsKey(plan));
        Assert.False(w.Drive.Embeddings.ContainsKey(stale));
        Assert.Equal(0, await DocsAsync("embeddings", w.Drive, plan));
        Assert.Equal(0, await DocsAsync("embeddings", w.Drive, stale));
        Assert.Equal(0, await DocsAsync("drive_links", w.Drive, plan));
        Assert.True(w.Drive.Embeddings.ContainsKey(P("/Cloud/Notes/todo.txt")));
    }

    [Fact]
    public async Task A_moved_file_reuses_its_embeddings()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var embedded = w.Embedded(app.Embedder, w.Marker);
        var content = $"---\naliases: [Planning]\n---\n# Plan\nThe {w.Marker} plan.\nSee [[Budget]] and [the deep one](Sub/deep.md).\n";
        w.Server.Remove("/Notes/plan.md");
        w.Server.Put("/Notes/Sub/plan.md", content);

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.True(w.Drive.Embeddings.ContainsKey(P("/Cloud/Notes/Sub/plan.md")));
        Assert.False(w.Drive.Embeddings.ContainsKey(P("/Cloud/Notes/plan.md")));
        Assert.True(w.Drive.Drive!.Links.ContainsKey(P("/Cloud/Notes/Sub/plan.md")));
        Assert.Equal(embedded, w.Embedded(app.Embedder, w.Marker));
    }

    [Fact]
    public async Task Indexing_stops_at_the_storage_limit_and_marks_the_drive()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var quota = w.Host.Services.GetRequiredService<StorageQuota>();
        var used = (await quota.FigureAsync(w.User.User.Id, Ct)).Used;
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == w.User.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used), cancellationToken: Ct);
        w.Server.Put("/Notes/new.md", $"# New\nThe {w.Marker} news.\n");
        var added = P("/Cloud/Notes/new.md");

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.True(w.Drive.Drive!.Listing.Files.ContainsKey(added));
        Assert.False(w.Drive.Embeddings.ContainsKey(added));
        Assert.Equal(DriveStatus.OutOfSpace, w.Drive.Drive.Status);
        Assert.Equal(DriveStatus.OutOfSpace, (await w.Store.SettingsAsync(w.Drive, Ct)).Status);

        // Space again: the index goes on, and the mark goes.
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == w.User.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, null), cancellationToken: Ct);
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.True(w.Drive.Embeddings.ContainsKey(added));
        Assert.Equal(DriveStatus.Ok, w.Drive.Drive.Status);
    }

    [Fact]
    public async Task A_401_during_a_check_marks_the_drive_and_stops_checking()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var indexed = w.Drive.Embeddings;
        var listing = w.Drive.Drive!.Listing;
        w.Server.Accepts = (_, password) => password == "replaced-password";
        w.Server.Put("/Notes/todo.txt", "changed\n");

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(DriveStatus.Unauthorised, (await w.Store.SettingsAsync(w.Drive, Ct)).Status);
        Assert.Equal(DriveStatus.Unauthorised, w.Drive.Drive!.Status);
        Assert.Same(indexed, w.Drive.Embeddings);
        Assert.Same(listing, w.Drive.Drive.Listing);

        w.Server.Requests.Clear();
        await w.Indexer.TurnAsync(Ct);
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Empty(w.Server.Requests);

        // The password replaced (as the drive's settings do): checked again.
        var settings = await w.Store.SettingsAsync(w.Drive, Ct);
        await w.Store.SaveSettingsAsync(w.Drive, settings with { Password = "replaced-password", Status = DriveStatus.Ok }, Ct);
        await w.Indexer.TurnAsync(Ct);
        Assert.Contains(w.Server.Requests, r => r is { Method: "GET", Path: "/Notes/todo.txt" });
        Assert.Equal(DriveStatus.Ok, w.Drive.Drive.Status);
    }

    [Fact]
    public async Task A_locked_drive_isnt_checked()
    {
        var w = await WorldAsync();
        await w.Indexer.TurnAsync(Ct);
        Assert.NotEmpty(w.Drive.Embeddings);
        w.Time.Advance(TimeSpan.FromMinutes(16));
        w.Catalog.Sweep();
        Assert.Null(w.Catalog.Current(w.Drive.Id));
        w.Server.Put("/Notes/todo.txt", "changed\n");
        w.Server.Requests.Clear();

        await w.Indexer.TurnAsync(Ct);

        Assert.Empty(w.Server.Requests);
    }

    [Fact]
    public async Task A_first_index_keeps_the_drive_open_until_done_then_it_locks_when_idle()
    {
        var w = await WorldAsync();
        w.Wire.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var first = w.Indexer.IndexPickAsync(w.Drive, "/Notes", Ct);
        await w.Wire.Reached.Task.WaitAsync(Ct);
        w.Time.Advance(TimeSpan.FromHours(1));
        w.Catalog.Sweep();
        Assert.Same(w.Drive, w.Catalog.Current(w.Drive.Id));

        w.Wire.Gate.SetResult();
        await first;
        Assert.Equal(4, w.Drive.Embeddings.Count);
        // A check doesn't count as use: idle for an hour, the drive locks now.
        w.Catalog.Sweep();
        Assert.Null(w.Catalog.Current(w.Drive.Id));
    }

    [Fact]
    public async Task Two_drives_on_one_server_keep_separate_indexes()
    {
        var w = await WorldAsync();
        var other = await RestClient.NewAsync(w.Host, "Arbeit");
        var second = await DriveAsync(w.Host, other, "Cloud", ["/Notes", "/Private"]);

        await w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Indexer.CheckAsync(second, Ct);

        Assert.DoesNotContain(P("/Cloud/Private/secret.md"), w.Drive.Drive!.Listing.Files.Keys);
        Assert.Contains(P("/Cloud/Private/secret.md"), second.Drive!.Listing.Files.Keys);
        Assert.DoesNotContain(P("/Cloud/Private/secret.md"), w.Drive.Embeddings.Keys);
        Assert.Contains(P("/Cloud/Private/secret.md"), second.Embeddings.Keys);
        Assert.Equal(4, await DocsAsync("embeddings", w.Drive));
        Assert.Equal(5, await DocsAsync("embeddings", second));
        Assert.True(second.Drive.Links.ContainsKey(P("/Cloud/Notes/plan.md")));
        // Each drive's text went to the model on its own: no vector is shared between vaults.
        Assert.Equal(2, w.Embedded(app.Embedder, $"The {w.Marker} plan."));
    }

    [Fact]
    public async Task An_unreachable_server_leaves_the_index_as_it_was()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var indexed = w.Drive.Embeddings;
        var drive = w.Drive.Drive!;
        var settings = await w.Store.SettingsAsync(w.Drive, Ct);
        w.Wire.Down = true;

        await w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Indexer.TurnAsync(Ct);

        Assert.Same(indexed, w.Drive.Embeddings);
        Assert.Same(drive, w.Drive.Drive);
        var after = await w.Store.SettingsAsync(w.Drive, Ct);
        Assert.Equal((settings.Status, settings.SyncToken), (after.Status, after.SyncToken));

        // Back: the next turn catches up.
        w.Wire.Down = false;
        w.Server.Put("/Notes/todo.txt", "changed\n");
        await w.Indexer.TurnAsync(Ct);
        Assert.Equal(w.Server.ETagOf("/Notes/todo.txt"), w.Drive.Embeddings[P("/Cloud/Notes/todo.txt")].Version);
    }
}
