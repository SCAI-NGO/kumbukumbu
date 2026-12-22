// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Drives;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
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
    internal sealed class Wire(FakeWebDav server) : DelegatingHandler(server)
    {
        public bool Down { get; set; }

        private int _refused;

        /// <summary>The requests refused while <see cref="Down"/>.</summary>
        public int Refused => Volatile.Read(ref _refused);

        /// <summary>Set: every GET signals <see cref="Reached"/> and waits for this.</summary>
        public TaskCompletionSource? Gate { get; set; }

        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (Down)
            {
                Interlocked.Increment(ref _refused);
                throw new HttpRequestException("Connection refused");
            }

            if (request.RequestUri!.Host == HeldHost)
            {
                HeldReached.TrySetResult();
                await HeldGate.Task.WaitAsync(ct);
            }

            if (request.Method == HttpMethod.Get && Gate is { } gate)
            {
                Reached.TrySetResult();
                await gate.Task.WaitAsync(ct);
            }

            var response = await base.SendAsync(request, ct);
            if (request.Method.Method == "REPORT" && ReportGate is { } held)
            {
                ReportAnswered.TrySetResult();
                await held.Task.WaitAsync(ct);
            }

            return response;
        }

        /// <summary>Set: every request to this host signals <see cref="HeldReached"/> and waits for <see cref="HeldGate"/>.</summary>
        public string? HeldHost { get; set; }

        public TaskCompletionSource HeldGate { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource HeldReached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>Set: every REPORT, once the server answered it, signals <see cref="ReportAnswered"/> and waits for this.</summary>
        public TaskCompletionSource? ReportGate { get; set; }

        public TaskCompletionSource ReportAnswered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    internal sealed record World(
        WebApplicationFactory<Program> Host, RestClient User, FakeWebDav Server, Wire Wire, UnlockedVault Drive, DriveIndexer Indexer, DriveStore Store,
        VaultCatalog Catalog, FakeTimeProvider Time, string Marker, FakePdfSidecar Sidecar)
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
    private Task<World> WorldAsync(params string[] picks) => NewWorldAsync(app, picks);

    /// <inheritdoc cref="WorldAsync"/>
    internal static Task<World> NewWorldAsync(KumbuAppFactory app, params string[] picks) => NewWorldAsync(app, null, picks);

    internal static async Task<World> NewWorldAsync(KumbuAppFactory app, Action<IWebHostBuilder>? configure, params string[] picks)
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
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            configure?.Invoke(b);
            b.ConfigureServices(s =>
            {
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => wire);
                s.RemoveAll<TimeProvider>();
                s.AddSingleton<TimeProvider>(time);
                s.RemoveAll<IPdfSidecar>();
                s.AddSingleton<IPdfSidecar>(sidecar);
            });
        });
        var user = await RestClient.NewAsync(host, "Arbeit");
        var drive = await DriveAsync(host, user, "Cloud", picks.Length == 0 ? ["/Notes"] : picks);
        server.Requests.Clear();
        return new World(host, user, server, wire, drive, host.Services.GetRequiredService<DriveIndexer>(), host.Services.GetRequiredService<DriveStore>(),
            host.Services.GetRequiredService<VaultCatalog>(), time, marker, sidecar);
    }

    private static async Task<UnlockedVault> DriveAsync(WebApplicationFactory<Program> host, RestClient user, string name, IReadOnlyList<string> picks, Uri? address = null)
    {
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        var drive = await catalog.CreateForUserAsync(name, user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        await host.Services.GetRequiredService<DriveStore>()
            .SaveSettingsAsync(drive, new DriveSettings(address ?? FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, picks, null, DriveStatus.Ok), Ct);
        return drive;
    }

    /// <summary>The same server under another host, which <see cref="Wire.HeldHost"/> can hold.</summary>
    private static readonly Uri Slow = new("https://slow.example.org" + FakeWebDav.Base.AbsolutePath);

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
    public async Task A_check_keeps_what_reads_changed_while_it_listed()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var reader = w.Host.Services.GetRequiredService<DriveReader>();
        w.Server.Put("/Notes/new.md", "# New\n");
        w.Wire.ReportGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        // The server has answered the check's report; before the check saves its listing, two reads find a file changed
        // and another gone.
        var check = w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Wire.ReportAnswered.Task.WaitAsync(Ct);
        w.Server.Put("/Notes/todo.txt", "changed\n");
        w.Server.Remove("/Notes/Sub/deep.md");
        Assert.NotNull(await reader.ReadTextAsync(w.Drive, P("/Cloud/Notes/todo.txt"), Ct));
        Assert.Null(await reader.ReadTextAsync(w.Drive, P("/Cloud/Notes/Sub/deep.md"), Ct));
        w.Wire.ReportGate.SetResult();
        await check;

        var files = w.Drive.Drive!.Listing.Files;
        Assert.True(files.ContainsKey(P("/Cloud/Notes/new.md")));
        Assert.Equal(w.Server.ETagOf("/Notes/todo.txt"), files[P("/Cloud/Notes/todo.txt")].ETag);
        Assert.False(files.ContainsKey(P("/Cloud/Notes/Sub/deep.md")));
    }

    [Fact]
    public async Task A_read_changes_the_listing_as_it_is_under_the_gate()
    {
        var w = await WorldAsync();
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var reader = w.Host.Services.GetRequiredService<DriveReader>();
        w.Server.Put("/Notes/todo.txt", "changed\n");
        w.Wire.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        // A read waits for its answer while the vault's gate is held and a check's new listing lands; the read's change
        // goes onto that listing, not onto the one it started from.
        var read = reader.ReadTextAsync(w.Drive, P("/Cloud/Notes/todo.txt"), Ct);
        await w.Wire.Reached.Task.WaitAsync(Ct);
        var added = P("/Cloud/Notes/added.md");
        await w.Drive.Gate.WaitAsync(Ct);
        w.Wire.Gate.SetResult();
        try
        {
            w.Drive.Drive = w.Drive.Drive! with
            {
                Listing = w.Drive.Drive.Listing with { Files = w.Drive.Drive.Listing.Files.Add(added, new DriveFile("/Notes/added.md", 3, null, "\"a\"", true)) },
            };
        }
        finally
        {
            w.Drive.Gate.Release();
        }

        Assert.NotNull(await read);
        var files = w.Drive.Drive!.Listing.Files;
        Assert.True(files.ContainsKey(added));
        Assert.Equal(w.Server.ETagOf("/Notes/todo.txt"), files[P("/Cloud/Notes/todo.txt")].ETag);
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
    public async Task A_sync_answer_too_large_to_read_falls_back_to_the_walk()
    {
        var w = await WorldAsync();
        w.Server.SyncTooLarge = true;

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(4, w.Drive.Embeddings.Count);
        Assert.Contains(w.Server.Requests, r => r is { Method: "PROPFIND", Path: "/Notes/Sub" });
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
    public async Task Drives_of_one_owner_indexed_at_once_share_her_storage_room()
    {
        var w = await WorldAsync();
        var quota = w.Host.Services.GetRequiredService<StorageQuota>();
        var before = (await quota.FigureAsync(w.User.User.Id, Ct)).Used;
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var used = (await quota.FigureAsync(w.User.User.Id, Ct)).Used;
        // Room for one and a half drives' index.
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == w.User.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used + (used - before) * 3 / 2), cancellationToken: Ct);
        var one = await DriveAsync(w.Host, w.User, "One", ["/Notes"]);
        var two = await DriveAsync(w.Host, w.User, "Two", ["/Notes"]);
        w.Wire.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var turn = w.Indexer.TurnAsync(Ct);
        // Both runs under way, neither with a file read yet.
        while (w.Indexer.Progress(one.Id) is null || w.Indexer.Progress(two.Id) is null) await Task.Delay(20, Ct);
        w.Wire.Gate.SetResult();
        await turn;

        Assert.Equal(4, w.Drive.Embeddings.Count);
        Assert.InRange(one.Embeddings.Count + two.Embeddings.Count, 1, 7);
        Assert.Contains(DriveStatus.OutOfSpace, new[] { one.Drive!.Status, two.Drive!.Status });

        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == w.User.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, null), cancellationToken: Ct);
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

        using (var view = await w.User.GetAsync("/api/drives/Cloud/settings"))
            Assert.Equal("unauthorised", (await RestClient.JsonAsync(view))["status"]!.GetValue<string>());

        // The password replaced in the drive's settings: fine again, and checked again.
        using (var replaced = await w.User.SendAsync(HttpMethod.Put, "/api/drives/Cloud/password", new { password = "replaced-password" }))
        {
            Assert.Equal(HttpStatusCode.OK, replaced.StatusCode);
            Assert.Equal("ok", (await RestClient.JsonAsync(replaced))["status"]!.GetValue<string>());
        }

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

    [Fact]
    public async Task The_address_itself_gone_leaves_the_index_as_it_was()
    {
        var w = await WorldAsync("/Notes", "/Private");
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var indexed = w.Drive.Embeddings;
        var drive = w.Drive.Drive!;
        var settings = await w.Store.SettingsAsync(w.Drive, Ct);
        w.Server.AddressGone = true;

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Same(indexed, w.Drive.Embeddings);
        Assert.Same(drive, w.Drive.Drive);
        var after = await w.Store.SettingsAsync(w.Drive, Ct);
        Assert.Equal((settings.Status, settings.SyncToken), (after.Status, after.SyncToken));
        Assert.Null(after.Missing);
        Assert.Contains(w.Server.Requests, r => r is { Method: "PROPFIND", Path: "/", Depth: "0" });
    }

    [Fact]
    public async Task A_picked_folder_gone_from_the_server_leaves_the_index_and_is_named()
    {
        var w = await WorldAsync("/Notes", "/Private");
        await w.Indexer.CheckAsync(w.Drive, Ct);
        var secret = P("/Cloud/Private/secret.md");
        Assert.True(w.Drive.Embeddings.ContainsKey(secret));
        // Renamed on the server: /Private is gone; /Notes goes on changing.
        w.Server.Remove("/Private/secret.md");
        w.Server.Put("/Archive/secret.md", "# Secret\n");
        w.Server.Put("/Notes/todo.txt", "changed\n");

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.False(w.Drive.Drive!.Listing.Files.ContainsKey(secret));
        Assert.DoesNotContain(P("/Cloud/Private"), w.Drive.Drive.Listing.Folders);
        Assert.False(w.Drive.Embeddings.ContainsKey(secret));
        Assert.False(w.Drive.Drive.Links.ContainsKey(secret));
        Assert.Equal(w.Server.ETagOf("/Notes/todo.txt"), w.Drive.Embeddings[P("/Cloud/Notes/todo.txt")].Version);
        var settings = await w.Store.SettingsAsync(w.Drive, Ct);
        Assert.Equal(["/Notes", "/Private"], settings.Picks);
        Assert.Equal(["/Private"], settings.Missing!);
        Assert.Equal(DriveStatus.Ok, settings.Status);
        using (var view = await w.User.GetAsync("/api/drives/Cloud/settings"))
        {
            var json = await RestClient.JsonAsync(view);
            Assert.Equal(["/Private"], json["missing"]!.AsArray().Select(m => m!.GetValue<string>()));
            Assert.Equal("ok", json["status"]!.GetValue<string>());
        }

        // Back on the server: listed and indexed again, and no longer named.
        w.Server.Put("/Private/secret.md", "# Secret\n");
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.True(w.Drive.Embeddings.ContainsKey(secret));
        Assert.Null((await w.Store.SettingsAsync(w.Drive, Ct)).Missing);
    }

    [Fact]
    public async Task Without_a_sidecar_pdfs_are_listed_and_never_read()
    {
        var w = await WorldAsync();
        w.Sidecar.Configured = false;

        await w.Indexer.CheckAsync(w.Drive, Ct);
        w.Server.Put("/Notes/todo.txt", "changed\n");
        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.True(w.Drive.Drive!.Listing.Files.ContainsKey(P("/Cloud/Notes/report.pdf")));
        Assert.False(w.Drive.Embeddings.ContainsKey(P("/Cloud/Notes/report.pdf")));
        Assert.Equal(0, w.Gets("/Notes/report.pdf"));
        Assert.Equal(0, w.Sidecar.Analyses);
        Assert.Equal(2, w.Gets("/Notes/todo.txt"));
    }

    [Fact]
    public async Task A_pdf_the_sidecar_cant_take_now_waits_longer_after_each_try()
    {
        var w = await WorldAsync();
        w.Sidecar.Down = true;

        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(1, w.Gets("/Notes/report.pdf"));
        Assert.Equal(3, w.Drive.Embeddings.Count);

        // The next turn leaves it; after the wait it is tried again, then waits twice as long.
        w.Time.Advance(DriveIndexer.Interval);
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(1, w.Gets("/Notes/report.pdf"));
        w.Time.Advance(DriveIndexer.Interval);
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(2, w.Gets("/Notes/report.pdf"));
        w.Time.Advance(DriveIndexer.Interval * 3);
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(2, w.Gets("/Notes/report.pdf"));

        // The sidecar back, and the wait over: indexed.
        w.Sidecar.Down = false;
        w.Time.Advance(DriveIndexer.Interval);
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(3, w.Gets("/Notes/report.pdf"));
        Assert.True(w.Drive.Embeddings.ContainsKey(P("/Cloud/Notes/report.pdf")));
    }

    [Fact]
    public async Task Without_an_embedding_provider_no_file_is_read()
    {
        var w = await WorldAsync();
        w.Drive.EmbeddingProvider = "not-configured";

        await w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(5, w.Drive.Drive!.Listing.Files.Count);
        Assert.Empty(w.Drive.Embeddings);
        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "GET");
    }

    private const string TensorX = "c_seed_tensorx";

    /// <summary>A world of its own database whose drive is embedded with the page's TensorX key, under <paramref name="limits"/>.</summary>
    private async Task<World> LimitedWorldAsync(Action<CapabilityDocument> limits)
    {
        var database = app.NewDatabase().DatabaseNamespace.DatabaseName;
        var w = await NewWorldAsync(app, b =>
        {
            b.UseSetting("Kumbu:Mongo:Database", database);
            b.UseSetting("Kumbu:Providers:SealingKey", Convert.ToBase64String(Enumerable.Repeat((byte)13, 32).ToArray()));
            b.ConfigureServices(s => s.AddHttpClient(EmbeddingDrivers.HttpClientName(TensorX)).ConfigurePrimaryHttpMessageHandler(() => new ByokDriversTests.TensorX()));
        }, "/Notes");
        var store = w.Host.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        await store.SetKeyAsync(TensorX, null, "sk-page-server-key-0001", Ct);
        await store.ChangeAsync(TensorX, c => c.Rows[Capabilities.Embeddings].Serves = "all", Ct);
        await LimitAsync(w, limits);
        await w.Catalog.SetEmbeddingProviderAsync(w.Drive, "tensorx", Ct);
        w.Server.Requests.Clear();
        return w;
    }

    private static async Task LimitAsync(World w, Action<CapabilityDocument> limits)
    {
        await w.Host.Services.GetRequiredService<ProviderStore>().SetCapabilityAsync(Capabilities.Embeddings, limits, Ct);
        await w.Host.Services.GetRequiredService<EmbeddingsAccess>().PageAsync(Ct);
    }

    [Fact]
    public async Task Over_a_budget_that_pauses_no_file_is_read_and_the_drive_says_so_until_a_later_check()
    {
        var w = await LimitedWorldAsync(c => (c.PauseOverBudget, c.PersonBudget) = (true, 0));

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "GET");
        Assert.Equal(5, w.Drive.Drive!.Listing.Files.Count);
        Assert.Empty(w.Drive.Embeddings);
        Assert.Equal(DriveStatus.Paused, w.Drive.Drive.Status);
        using (var settings = await w.User.GetAsync("/api/drives/Cloud/settings"))
        {
            Assert.Equal("paused", (await RestClient.JsonAsync(settings))["status"]!.GetValue<string>());
        }

        await LimitAsync(w, c => c.PersonBudget = 1_000_000);
        w.Time.Advance(DriveIndexer.Interval);
        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(4, w.Drive.Embeddings.Count);
        Assert.Equal(DriveStatus.Ok, w.Drive.Drive.Status);
    }

    [Fact]
    public async Task Over_the_rate_a_check_waits_beside_the_turn_with_no_file_read_and_goes_on_by_itself()
    {
        var w = await LimitedWorldAsync(c => c.TokensPerMinute = 1);

        // More drives of hers than a turn checks at once, all of them waiting before long; the turn ends all the same.
        var others = new List<UnlockedVault>();
        for (var i = 0; i < DriveIndexer.ChecksAtOnce; i++)
        {
            var drive = await DriveAsync(w.Host, w.User, $"Cloud {i}", ["/Notes"]);
            await w.Catalog.SetEmbeddingProviderAsync(drive, "tensorx", Ct);
            others.Add(drive);
        }

        await w.Indexer.TurnAsync(Ct);

        List<UnlockedVault> all = [w.Drive, .. others];
        // The run that waits goes on beside the turn; no more files were read than its slots hold.
        Assert.InRange(all.Sum(d => d.Embeddings.Count), 1, DriveIndexer.PerOwner);
        Assert.InRange(w.Server.Requests.Count(r => r.Method == "GET"), 1, DriveIndexer.PerOwner);
        Assert.All(all, d => Assert.NotNull(w.Indexer.Progress(d.Id)));

        await LimitAsync(w, c => c.TokensPerMinute = null);
        while (all.Any(d => w.Indexer.Progress(d.Id) is not null))
        {
            w.Time.Advance(TimeSpan.FromSeconds(10));
            await Task.Delay(20, Ct);
        }

        Assert.All(all, d => Assert.Equal(4, d.Embeddings.Count));
    }

    [Fact]
    public async Task A_first_index_that_waits_for_the_rate_no_longer_keeps_the_drive_open_and_ends_with_its_lock()
    {
        var w = await LimitedWorldAsync(c => c.TokensPerMinute = 1);
        for (var i = 0; i < 40; i++) w.Server.Put($"/Notes/more/n{i}.txt", $"Text number {i}.\n");

        var first = w.Indexer.IndexPickAsync(w.Drive, "/Notes", Ct);
        while (w.Catalog.IsOpen(w.Drive))
        {
            w.Time.Advance(TimeSpan.FromSeconds(30));
            w.Catalog.Sweep();
            await Task.Delay(20, Ct);
        }

        // The wait under way ends, and no other file's begins.
        var embedded = w.Drive.Embeddings.Count;
        // Three advances, as a wait may be about to begin at the first; a minute per file left would take twenty.
        for (var i = 0; i < 3 && !first.IsCompleted; i++)
        {
            w.Time.Advance(TimeSpan.FromMinutes(1));
            await Task.WhenAny(first, Task.Delay(TimeSpan.FromSeconds(2), Ct));
        }

        await first.WaitAsync(TimeSpan.FromSeconds(30), Ct);
        Assert.InRange(w.Drive.Embeddings.Count, embedded, embedded + DriveIndexer.PerDrive);
        Assert.True(embedded < 40);
    }

    [Fact]
    public async Task The_settings_show_the_index_run_under_way()
    {
        var w = await WorldAsync();
        w.Wire.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var check = w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Wire.Reached.Task.WaitAsync(Ct);
        using (var running = await w.User.GetAsync("/api/drives/Cloud/settings"))
        {
            var indexing = (await RestClient.JsonAsync(running))["indexing"]!;
            Assert.Equal(0, indexing["done"]!.GetValue<int>());
            Assert.Equal(4, indexing["total"]!.GetValue<int>());
        }

        w.Wire.Gate.SetResult();
        await check;
        using var done = await w.User.GetAsync("/api/drives/Cloud/settings");
        var json = await RestClient.JsonAsync(done);
        Assert.Null(json["indexing"]);
        Assert.Equal(4, json["indexed"]!.GetValue<int>());
    }

    [Fact]
    public async Task Signing_in_again_lets_a_refused_drive_be_checked_again()
    {
        var server = new FakeNextcloud();
        var time = new FakeTimeProvider(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mounts:WebDav", "true");
            b.ConfigureServices(s =>
            {
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => server);
                s.RemoveAll<TimeProvider>();
                s.AddSingleton<TimeProvider>(time);
            });
        });
        var user = await RestClient.NewAsync(host, "Arbeit");

        async Task<JsonNode> SignInAsync(string path)
        {
            using var started = await user.SendAsync(HttpMethod.Post, path, new { address = "https://cloud.example.org" });
            var flow = (await RestClient.JsonAsync(started))["flow"]!.GetValue<string>();
            server.Grant();
            time.Advance(TimeSpan.FromSeconds(2));
            using var polled = await user.SendAsync(HttpMethod.Post, $"/api/drives/nextcloud/{flow}/poll");
            Assert.Equal(HttpStatusCode.OK, polled.StatusCode);
            return await RestClient.JsonAsync(polled);
        }

        var connection = (await SignInAsync("/api/drives/nextcloud"))["connection"]!.GetValue<string>();
        using (var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes" } }))
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        var drive = (await catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == "Cloud").Vault;
        var store = host.Services.GetRequiredService<DriveStore>();
        var indexer = host.Services.GetRequiredService<DriveIndexer>();
        // As a 401 during a check leaves it.
        await store.SaveSettingsAsync(drive, (await store.SettingsAsync(drive, Ct)) with { Status = DriveStatus.Unauthorised }, Ct);
        server.Dav.Requests.Clear();
        await indexer.TurnAsync(Ct);
        Assert.Empty(server.Dav.Requests);

        Assert.Equal("signed-in", (await SignInAsync("/api/drives/Cloud/nextcloud"))["state"]!.GetValue<string>());

        using (var view = await user.GetAsync("/api/drives/Cloud/settings"))
            Assert.Equal("ok", (await RestClient.JsonAsync(view))["status"]!.GetValue<string>());
        server.Dav.Requests.Clear();
        await indexer.TurnAsync(Ct);
        Assert.Contains(server.Dav.Requests, r => r is { Method: "GET", Path: "/Notes/plan.md" });
        Assert.True(drive.Embeddings.ContainsKey(P("/Cloud/Notes/plan.md")));
    }

    [Fact]
    public async Task A_listing_stops_at_its_characters_and_keeps_what_fits()
    {
        var w = await WorldAsync();
        // "/Notes/Sub/deep.md" and its ETag "e2" fit; the next file passes the budget.
        w.Indexer.ListingChars = 25;

        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(["/Cloud/Notes/Sub/deep.md"], w.Drive.Drive!.Listing.Files.Keys.Select(p => p.Value));
    }

    [Fact]
    public async Task A_stuck_server_holds_up_no_other_drives_check()
    {
        var w = await WorldAsync();
        var slow = await DriveAsync(w.Host, w.User, "Slow", ["/Notes"], Slow);
        w.Wire.HeldHost = Slow.Host;

        var turn = w.Indexer.TurnAsync(Ct);
        await w.Wire.HeldReached.Task.WaitAsync(Ct);
        while (w.Drive.Embeddings.Count < 4 && !turn.IsCompleted) await Task.Delay(20, Ct);

        Assert.Equal(4, w.Drive.Embeddings.Count);
        Assert.False(turn.IsCompleted);
        w.Wire.HeldGate.SetResult();
        await turn;
        Assert.Equal(4, slow.Embeddings.Count);
    }

    [Fact]
    public async Task A_check_starts_no_file_after_its_hour_and_the_next_takes_up_the_rest()
    {
        var w = await WorldAsync();
        w.Wire.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var check = w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Wire.Reached.Task.WaitAsync(Ct);
        w.Time.Advance(DriveIndexer.IndexingTime + TimeSpan.FromMinutes(1));
        w.Wire.Gate.SetResult();
        await check;

        Assert.InRange(w.Drive.Embeddings.Count, 1, 2);
        var indexed = w.Drive.Embeddings.Keys.ToList();
        w.Server.Requests.Clear();
        await w.Indexer.CheckAsync(w.Drive, Ct);

        Assert.Equal(4, w.Drive.Embeddings.Count);
        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "GET" && indexed.Any(p => p.Value == "/Cloud" + r.Path));
    }
}
