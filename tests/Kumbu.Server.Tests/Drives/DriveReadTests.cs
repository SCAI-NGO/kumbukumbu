// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Net;
using System.Text;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Reading a drive through the store (the WebDAV drives design §4, §6.1, §6.4, §7): its files come live from the
/// server and nothing of them is kept, its listing answers without asking the server, every write is refused, and it
/// never leaves its owner's Kumbu².</summary>
[Collection("app")]
public sealed class DriveReadTests(KumbuAppFactory app)
{
    private const string Stays = "A drive vault stays in your Kumbu²: it isn't shared, synced to Obsidian, served over WebDAV or published.";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>A server that is never reached.</summary>
    private sealed class Down : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new HttpRequestException("Connection refused");
    }

    private sealed record World(
        WebApplicationFactory<Program> Host, RestClient User, FakeWebDav Server, EncryptedNoteStore Store, UnlockedVault Drive, DriveReader Reader);

    /// <summary>
    /// A server whose drives reach <paramref name="handler"/> (by default a <see cref="FakeWebDav"/> holding /Notes and
    /// /Private), a user with her vault Arbeit and the drive Cloud, which picked /Notes and lists what the server holds there.
    /// </summary>
    private async Task<World> WorldAsync(HttpMessageHandler? handler = null)
    {
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", "# Plan\nThe plan.\n");
        server.Put("/Notes/Sub/deep.md", "# Deep\n");
        server.Put("/Notes/beach.jpg", "not really a picture");
        server.Put("/Notes/data.csv", "a,b\n1,2\n");
        server.Put("/Private/secret.md", "# Secret\n");
        var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
            s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => handler ?? server)));
        var user = await RestClient.NewAsync(host, "Arbeit");
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        await catalog.CreateForUserAsync("Cloud", user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        var reader = host.Services.GetRequiredService<DriveReader>();
        var store = new EncryptedNoteStore(catalog, new UserCredential(user.User.Id, user.UserKey)) { DriveReader = reader };
        var drive = (await store.UnlockedVaultsAsync(Ct)).Single(v => v.Name == "Cloud").Vault;

        var drives = host.Services.GetRequiredService<DriveStore>();
        await drives.SaveSettingsAsync(drive, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, ["/Notes"], null, DriveStatus.Ok), Ct);
        var files = ImmutableDictionary.CreateBuilder<VaultPath, DriveFile>();
        foreach (var path in new[] { "/Notes/plan.md", "/Notes/Sub/deep.md", "/Notes/beach.jpg", "/Notes/data.csv" })
        {
            files[P("/Cloud" + path)] = new DriveFile(path, 10, new DateTimeOffset(2026, 12, 1, 10, 0, 0, TimeSpan.Zero), server.ETagOf(path), DriveFile.IsIndexable(path));
        }

        await drives.SaveListingAsync(drive, new DriveListing(files.ToImmutable(), [P("/Cloud/Notes"), P("/Cloud/Notes/Sub")]), Ct);
        server.Requests.Clear();
        return new World(host, user, server, store, drive, reader);
    }

    [Fact]
    public async Task Get_reads_live_and_stores_nothing()
    {
        var w = await WorldAsync();
        var marker = "marker-" + Guid.NewGuid().ToString("N");
        w.Server.Put("/Notes/plan.md", $"# Plan\n{marker}\n", w.Server.ETagOf("/Notes/plan.md"));

        var note = await w.Store.GetAsync(P("/Cloud/Notes/plan.md"), Ct);

        Assert.NotNull(note);
        Assert.Equal($"# Plan\n{marker}\n", note.Content);
        Assert.True(note.ReadOnly.Any);
        Assert.Equal("Cloud", note.LastWriter);
        Assert.Equal(WriterRef.SourceKind, note.Ref?.Kind);
        Assert.Contains(w.Server.Requests, r => r is { Method: "GET", Path: "/Notes/plan.md" });

        using var read = await w.User.GetAsync("/api/notes/Cloud/Notes/plan.md");
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        Assert.Equal($"# Plan\n{marker}\n", (await RestClient.JsonAsync(read))["content"]!.GetValue<string>());

        var needle = Encoding.UTF8.GetBytes(marker);
        var db = app.Database;
        foreach (var name in await (await db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct))
        {
            foreach (var doc in await db.GetCollection<BsonDocument>(name).Find(FilterDefinition<BsonDocument>.Empty).ToListAsync(Ct))
            {
                Assert.True(doc.ToBson().AsSpan().IndexOf(needle) < 0, $"{name} holds the file's text");
            }
        }
    }

    [Fact]
    public async Task Listing_answers_without_asking_the_server()
    {
        var w = await WorldAsync();

        Assert.Equal(["/Cloud/Notes/Sub/deep.md", "/Cloud/Notes/plan.md"], (await w.Store.ListNotesUnderAsync(P("/Cloud"), Ct)).Select(p => p.Value).Order(StringComparer.Ordinal));
        Assert.Equal(["/Cloud/Notes/Sub/deep.md"], (await w.Store.ListNotesUnderAsync(P("/Cloud/Notes/Sub"), Ct)).Select(p => p.Value));
        var stamps = await w.Store.ListNoteStampsAsync(P("/Cloud/Notes"), Ct);
        Assert.Equal(2, stamps.Count);
        Assert.All(stamps, s => Assert.True(s.ReadOnly.Any));
        var attachments = await w.Store.ListAttachmentsUnderAsync(P("/Cloud"), Ct);
        Assert.Equal(["/Cloud/Notes/beach.jpg", "/Cloud/Notes/data.csv"], attachments.Select(a => a.Path.Value).Order(StringComparer.Ordinal));
        Assert.All(attachments, a => Assert.StartsWith("drive:", a.Current.BlobId, StringComparison.Ordinal));
        Assert.Equal("image/jpeg", attachments.Single(a => a.Path.Name == "beach.jpg").Current.MediaType);
        Assert.NotNull(await w.Store.GetAttachmentAsync(P("/Cloud/Notes/beach.jpg"), Ct));
        // A listing of every vault leaves drives out: what lists them all reads each of them next.
        Assert.DoesNotContain(await w.Store.ListNotesUnderAsync(VaultPath.Root, Ct), p => p.Vault == "Cloud");

        Assert.Empty(w.Server.Requests);

        // A file's bytes come live, through its blob id.
        await using var bytes = await w.Store.OpenBlobAsync("Cloud", attachments.Single(a => a.Path.Name == "beach.jpg").Current.BlobId, Ct);
        Assert.NotNull(bytes);
        Assert.Equal("not really a picture", await new StreamReader(bytes).ReadToEndAsync(Ct));
        using var served = await w.User.GetAsync("/api/files/Cloud/Notes/beach.jpg");
        Assert.Equal(HttpStatusCode.OK, served.StatusCode);
        Assert.Equal("not really a picture", await served.Content.ReadAsStringAsync(Ct));
    }

    [Fact]
    public async Task ReadNotesUnder_a_drive_is_empty()
    {
        var w = await WorldAsync();

        Assert.Empty(await w.Store.ReadNotesUnderAsync(P("/Cloud"), Ct));
        Assert.DoesNotContain(await w.Store.ReadNotesUnderAsync(VaultPath.Root, Ct), n => n.Path.Vault == "Cloud");
        Assert.Empty(w.Server.Requests);
    }

    [Fact]
    public async Task Every_write_is_refused_with_the_drive_sentence()
    {
        var w = await WorldAsync();
        var current = (await w.Store.GetAsync(P("/Cloud/Notes/plan.md"), Ct))!;
        var now = DateTime.UtcNow;
        var by = WriterRef.ForOwner(WriterRef.Session, "s1");

        async Task RefusedAsync(Func<Task> write)
        {
            var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(write);
            Assert.Equal(Refusals.DriveReadOnly, refused.Code);
            Assert.Equal(Refusals.DriveIsReadOnly("Cloud"), refused.Message);
        }

        await RefusedAsync(() => w.Store.TryCreateAsync(new StoredNote(P("/Cloud/Notes/new.md"), "New.\n", 1, "Chris", now, [], Ref: by), Ct));
        await RefusedAsync(() => w.Store.TryReplaceAsync(current, current with { Content = "Changed.\n", Ref = by }, Ct));
        await RefusedAsync(() => w.Store.TryCommitAsync(new NoteBatch { Moves = { (current, current with { Path = P("/Cloud/Notes/moved.md") }) } }, "Chris", by, now, Ct));
        await RefusedAsync(() => w.Store.TryTrashAsync(current, "Chris", by, now, Ct));
        await RefusedAsync(() => w.Store.TryRestoreFromTrashAsync(P("/Cloud/Notes/plan.md"), null, "Chris", by, now, new Changeset("c1", now), Ct));
        await RefusedAsync(() => w.Store.PutBlobAsync("Cloud", Encoding.UTF8.GetBytes("bytes"), Ct));
        await RefusedAsync(() => w.Store.PutBlobAsync("Cloud", new MemoryStream(Encoding.UTF8.GetBytes("bytes")), null, Ct));
        await RefusedAsync(() => w.Store.TryAddCheckpointAsync(new Checkpoint("before", P("/Cloud"), true, "Chris", now, []) { Ref = by }, [], Ct));
        await RefusedAsync(() => w.Store.TryRemoveCheckpointAsync("Cloud", "before", Ct));

        using var put = await w.User.SendAsync(HttpMethod.Put, "/api/notes/Cloud/Notes/new.md", new { content = "New.\n" });
        Assert.Equal(HttpStatusCode.Forbidden, put.StatusCode);
        Assert.Equal(Refusals.DriveIsReadOnly("Cloud"), await RestClient.ErrorAsync(put));
        Assert.Equal(Refusals.DriveReadOnly, (await RestClient.JsonAsync(put))["code"]?.GetValue<string>());
        Assert.DoesNotContain(w.Server.Requests, r => r.Method is not ("GET" or "PROPFIND" or "REPORT"));
    }

    [Fact]
    public async Task Get_of_a_file_removed_on_the_server_drops_it_from_the_listing()
    {
        var w = await WorldAsync();
        var changed = new List<VaultPath>();
        void Changed(UnlockedVault v, VaultPath p)
        {
            if (v.Id == w.Drive.Id) changed.Add(p);
        }

        w.Reader.FileChanged += Changed;
        try
        {
            w.Server.Remove("/Notes/plan.md");
            w.Server.Remove("/Notes/beach.jpg");

            Assert.Null(await w.Store.GetAsync(P("/Cloud/Notes/plan.md"), Ct));
            Assert.False(w.Drive.Drive!.Listing.Files.ContainsKey(P("/Cloud/Notes/plan.md")));
            Assert.Equal([P("/Cloud/Notes/plan.md")], changed);
            using var gone = await w.User.GetAsync("/api/files/Cloud/Notes/beach.jpg");
            Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
            using var still = await w.User.GetAsync("/api/files/Cloud/Notes/beach.jpg");
            Assert.Equal(HttpStatusCode.NotFound, still.StatusCode);

            // Kept so: another process loads the listing without them.
            var reloaded = await DriveStore.LoadAsync(w.Host.Services.GetRequiredService<VaultCatalog>(), w.Drive, Ct);
            Assert.Equal(["/Cloud/Notes/Sub/deep.md", "/Cloud/Notes/data.csv"], reloaded.Listing.Files.Keys.Select(k => k.Value).Order(StringComparer.Ordinal));
        }
        finally
        {
            w.Reader.FileChanged -= Changed;
        }
    }

    [Fact]
    public async Task A_file_changed_on_the_server_updates_its_listing_entry()
    {
        var w = await WorldAsync();
        var changed = new List<VaultPath>();
        void Changed(UnlockedVault v, VaultPath p)
        {
            if (v.Id == w.Drive.Id) changed.Add(p);
        }

        w.Reader.FileChanged += Changed;
        try
        {
            w.Server.Put("/Notes/plan.md", "# Plan\nChanged.\n");

            Assert.Equal("# Plan\nChanged.\n", (await w.Store.GetAsync(P("/Cloud/Notes/plan.md"), Ct))?.Content);
            Assert.Equal(w.Server.ETagOf("/Notes/plan.md"), w.Drive.Drive!.Listing.Files[P("/Cloud/Notes/plan.md")].ETag);
            Assert.Equal([P("/Cloud/Notes/plan.md")], changed);

            await w.Store.GetAsync(P("/Cloud/Notes/plan.md"), Ct);
            Assert.Single(changed);
        }
        finally
        {
            w.Reader.FileChanged -= Changed;
        }
    }

    [Fact]
    public async Task An_unreachable_server_is_a_drive_exception_not_a_500()
    {
        var w = await WorldAsync(new Down());
        const string Sentence = "Cloud can't be reached right now. Kumbu² reads its files live, so this one opens again once the server answers. Search still finds it: the index stays here.";

        var refused = await Assert.ThrowsAsync<DriveException>(() => w.Store.GetAsync(P("/Cloud/Notes/plan.md"), Ct));
        Assert.Equal((DriveException.Unreachable, Sentence), (refused.Code, refused.Message));

        foreach (var route in new[] { "/api/notes/Cloud/Notes/plan.md", "/api/files/Cloud/Notes/beach.jpg" })
        {
            using var read = await w.User.GetAsync(route);
            Assert.Equal(HttpStatusCode.BadGateway, read.StatusCode);
            Assert.Equal(Sentence, await RestClient.ErrorAsync(read));
            Assert.Equal(DriveException.Unreachable, (await RestClient.JsonAsync(read))["code"]?.GetValue<string>());
        }

        // The listing stays as it was.
        Assert.Equal(4, w.Drive.Drive!.Listing.Files.Count);
    }

    [Fact]
    public async Task The_ways_out_are_refused()
    {
        var w = await WorldAsync();
        var user = w.User;
        var open = await w.Host.Services.GetRequiredService<VaultCatalog>().OpenForUserAsync(user.User.Id, user.UserKey, Ct);
        await w.Host.Services.GetRequiredService<DriveStore>().ChangeAgentsReadAsync(w.Drive, true, Ct);
        var (key, _) = await w.Host.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, "Obsidian", open.ToDictionary(v => v.Id, _ => KeyRight.Maintain), Ct);

        async Task RefusedAsync(HttpResponseMessage response, HttpStatusCode status)
        {
            Assert.Equal(status, response.StatusCode);
            Assert.Equal(Stays, await RestClient.ErrorAsync(response));
        }

        using (var invited = await user.SendAsync(HttpMethod.Post, "/api/vaults/Cloud/invitations", new { password = RestClient.Password, label = "Bob", role = "read" }))
        {
            await RefusedAsync(invited, HttpStatusCode.Conflict);
        }

        using (var dav = await user.SendAsync(HttpMethod.Post, "/api/dav-shares", new { label = "PC", vaults = new Dictionary<string, string> { ["Cloud"] = "read" } }))
        {
            await RefusedAsync(dav, HttpStatusCode.Conflict);
        }

        using (var paired = await user.SendAsync(HttpMethod.Post, "/api/vaults/Cloud/pairing", new { }))
        {
            await RefusedAsync(paired, HttpStatusCode.Conflict);
        }

        using (var synced = await user.SendAsync(HttpMethod.Get, "/api/vaults/Cloud/versions", bearer: key))
        {
            await RefusedAsync(synced, HttpStatusCode.Forbidden);
        }

        using (var published = await user.SendAsync(HttpMethod.Post, "/api/publications/Cloud/Notes/plan.md", new { }))
        {
            await RefusedAsync(published, HttpStatusCode.Forbidden);
        }

        // Her own vault goes the same ways.
        using var ordinary = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/pairing", new { });
        Assert.Equal(HttpStatusCode.Created, ordinary.StatusCode);
    }

    [Fact]
    public async Task No_file_is_copied_or_moved_out_of_a_drive_nor_into_one_and_none_is_read_for_it()
    {
        var w = await WorldAsync();
        using (var own = await w.User.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/mine.md", new { content = "Mine.\n" }))
        {
            Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        }

        var stays = Refusals.DriveFileStays("Cloud");
        foreach (var (route, from, to, sentence) in new[]
        {
            ("copy", "/Cloud/Notes/plan.md", "/Arbeit/", $"cp: /Cloud/Notes/plan.md: {stays}"),
            ("copy", "/Cloud/Notes/", "/Arbeit/Copied/", $"cp: /Cloud/Notes: {stays}"),
            ("move", "/Cloud/Notes/plan.md", "/Arbeit/plan.md", $"mv: /Cloud/Notes/plan.md: {stays}"),
        })
        {
            using var refused = await w.User.SendAsync(HttpMethod.Post, $"/api/{route}", new { from, to });
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Equal(sentence, await RestClient.ErrorAsync(refused));
            Assert.Equal(Refusals.MountVault, (await RestClient.JsonAsync(refused))["code"]?.GetValue<string>());
        }

        using (var into = await w.User.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/mine.md", to = "/Cloud/Notes/" }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, into.StatusCode);
            Assert.Equal($"cp: {Refusals.DriveIsReadOnly("Cloud")}", await RestClient.ErrorAsync(into));
            Assert.Equal(Refusals.DriveReadOnly, (await RestClient.JsonAsync(into))["code"]?.GetValue<string>());
        }

        // Refused before a file is read. (The shell below may read one after its refusal, for its pasted-path hint.)
        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "GET");
        var catalog = w.Host.Services.GetRequiredService<VaultCatalog>();
        var caller = Kumbu.Server.Auth.RequestCaller.ForSession(w.User.User, w.User.UserKey, DateTime.UtcNow, true, catalog);
        var store = new EncryptedNoteStore(catalog, caller.Credential) { DriveReader = w.Reader };
        var shell = new Kumbu.Core.Sh.Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller));
        foreach (var command in new[] { "cp /Cloud/Notes/ /Arbeit/Copied/", "cp /Cloud/Notes/beach.jpg /Arbeit/beach.jpg", "mv /Cloud/Notes/plan.md /Arbeit/plan.md" })
        {
            var refused = await shell.RunAsync(command, Ct);
            Assert.True(refused.IsError, command);
            Assert.Equal(Refusals.MountVault, refused.Code);
            Assert.Contains(stays, refused.Output, StringComparison.Ordinal);
        }

        Assert.Null(await store.GetAsync(P("/Arbeit/plan.md"), Ct));
        Assert.Empty(await store.ListNotesUnderAsync(P("/Arbeit/Copied"), Ct));
        Assert.Null(await store.GetAttachmentAsync(P("/Arbeit/beach.jpg"), Ct));
        Assert.Equal(4, w.Drive.Drive!.Listing.Files.Count);
    }

    [Fact]
    public async Task Whole_vault_reads_leave_drives_out()
    {
        var w = await WorldAsync();
        w.Server.Put("/Notes/plan.md", "# Plan\n> [!question] Open?\n", w.Server.ETagOf("/Notes/plan.md"));

        using var callouts = await w.User.GetAsync("/api/callouts");
        Assert.Equal(HttpStatusCode.OK, callouts.StatusCode);
        Assert.DoesNotContain("/Cloud/", await callouts.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        using var recent = await w.User.GetAsync("/api/recent");
        Assert.Equal(HttpStatusCode.OK, recent.StatusCode);
        Assert.DoesNotContain("/Cloud/", await recent.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        Assert.Empty(w.Server.Requests);
    }

    [Fact]
    public async Task The_tree_of_a_drive_comes_from_its_listing()
    {
        var w = await WorldAsync();

        using var tree = await w.User.GetAsync("/api/vaults/Cloud/tree");

        Assert.Equal(HttpStatusCode.OK, tree.StatusCode);
        var text = await tree.Content.ReadAsStringAsync(Ct);
        foreach (var path in new[] { "/Cloud/Notes/plan.md", "/Cloud/Notes/Sub/deep.md", "/Cloud/Notes/beach.jpg", "/Cloud/Notes/data.csv" })
        {
            Assert.Contains($"\"{path}\"", text, StringComparison.Ordinal);
        }

        Assert.Empty(w.Server.Requests);
    }

    [Fact]
    public async Task An_export_holds_no_drive_file_and_reads_none()
    {
        var w = await WorldAsync();
        using (var own = await w.User.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/mine.md", new { content = "Mine.\n" }))
        {
            Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        }

        using var ticket = await w.User.SendAsync(HttpMethod.Post, "/api/export/ticket", new { password = RestClient.Password });
        Assert.Equal(HttpStatusCode.OK, ticket.StatusCode);
        var issued = (await RestClient.JsonAsync(ticket))["ticket"]!.GetValue<string>();

        using var export = await w.User.GetAsync("/api/export?vault=Arbeit&vault=Cloud&ticket=" + Uri.EscapeDataString(issued));

        Assert.Equal(HttpStatusCode.OK, export.StatusCode);
        using var zip = new System.IO.Compression.ZipArchive(new MemoryStream(await export.Content.ReadAsByteArrayAsync(Ct)));
        Assert.Contains(zip.Entries, e => e.FullName == "Arbeit/mine.md");
        Assert.DoesNotContain(zip.Entries, e => e.FullName.StartsWith("Cloud/", StringComparison.Ordinal));
        Assert.Empty(w.Server.Requests);
    }

    [Fact]
    public async Task Activity_history_and_blame_of_a_drive_read_no_file()
    {
        var w = await WorldAsync();

        using var activity = await w.User.GetAsync("/api/vaults/Cloud/activity");
        Assert.Equal(HttpStatusCode.OK, activity.StatusCode);
        using var earlier = await w.User.GetAsync("/api/search/earlier?q=plan&path=/Cloud");
        Assert.Equal(HttpStatusCode.OK, earlier.StatusCode);
        using var single = await w.User.GetAsync("/api/search/earlier?q=plan&path=/Cloud/Notes/plan.md");
        Assert.Equal(HttpStatusCode.OK, single.StatusCode);

        var catalog = w.Host.Services.GetRequiredService<VaultCatalog>();
        var caller = Kumbu.Server.Auth.RequestCaller.ForSession(w.User.User, w.User.UserKey, DateTime.UtcNow, true, catalog);
        var store = new EncryptedNoteStore(catalog, caller.Credential) { DriveReader = w.Reader };
        var shell = new Kumbu.Core.Sh.Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller));
        Assert.Contains("the drive's settings", (await shell.RunAsync("history /Cloud/Notes", Ct)).Output, StringComparison.Ordinal);
        Assert.False((await shell.RunAsync("blame /Cloud/Notes", Ct)).IsError);

        Assert.DoesNotContain(w.Server.Requests, r => r.Method == "GET");

        // Refused before the files are read. (The shell's pasted-path hint may read one after a refusal: Task 8.)
        foreach (var command in new[] { "rm /Cloud/Notes/plan.md", "mv /Cloud/Notes/ /Cloud/Moved/", "mv /Cloud/Notes/plan.md /Cloud/plan.md" })
        {
            var refused = await shell.RunAsync(command, Ct);
            Assert.True(refused.Code == Refusals.DriveReadOnly, $"{command}: {refused.Code}: {refused.Output}");
        }
    }

    [Fact]
    public async Task A_write_to_a_drive_note_is_refused_even_while_its_server_is_down()
    {
        var w = await WorldAsync(new Down());

        using var put = await w.User.SendAsync(HttpMethod.Put, "/api/notes/Cloud/Notes/plan.md", new { content = "Changed.\n", version = "v" });

        Assert.Equal(HttpStatusCode.Forbidden, put.StatusCode);
        Assert.Equal(Refusals.DriveIsReadOnly("Cloud"), await RestClient.ErrorAsync(put));
    }

    [Fact]
    public async Task A_path_outside_the_picks_is_not_found()
    {
        var w = await WorldAsync();

        Assert.Null(await w.Store.GetAsync(P("/Cloud/Private/secret.md"), Ct));
        Assert.Null(await w.Store.GetAttachmentAsync(P("/Cloud/Private/secret.md"), Ct));
        Assert.Empty(await w.Store.ListNotesUnderAsync(P("/Cloud/Private"), Ct));
        using var read = await w.User.GetAsync("/api/notes/Cloud/Private/secret.md");
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
        Assert.Empty(w.Server.Requests);
    }
}
