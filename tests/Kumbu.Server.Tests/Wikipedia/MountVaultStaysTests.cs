// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>A mount vault never leaves its owner's Kumbu² (mount vaults design §3.2): it isn't shared, synced to
/// Obsidian by a key, served over WebDAV or published, and its articles stay in it; the browser's session still reads it.</summary>
[Collection("app")]
public sealed class MountVaultStaysTests(KumbuAppFactory app)
{
    private const string Sentence = "A Wikipedia vault stays in your Kumbu²: it isn't shared, synced to Obsidian, served over WebDAV or published.";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly WriterRef Source = WriterRef.ForSource("wikipedia");

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>A user with a Wikipedia vault, her ordinary one (Arbeit), an article and a note of her own in the former.</summary>
    private async Task<(RestClient User, string WikiId, string WorkId)> NewAsync()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Wikipedia", kind = "wikipedia" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var store = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey));
        var source = new NoteSource(
            "wikipedia", "Q22670",
            new Dictionary<string, SourceLanguage> { ["en"] = new("Friedrich Schiller", 1, DateTime.SpecifyKind(new DateTime(2026, 12, 1), DateTimeKind.Utc)) },
            "en", new Dictionary<string, string> { ["en"] = "Friedrich Schiller was a poet.\n" });
        Assert.True(await store.TryCreateAsync(
            new StoredNote(P("/Wikipedia/Schiller.md"), "Friedrich Schiller was a poet.\n", 1, "Wikipedia", DateTime.UtcNow, [], Ref: Source, Source: source), Ct));
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Wikipedia/mine.md", new { content = "My own note.\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        var open = await app.PublicApi.Services.GetRequiredService<VaultCatalog>().OpenForUserAsync(user.User.Id, user.UserKey, Ct);
        return (user, open.Single(v => v.Name == "Wikipedia").Id, open.Single(v => v.Name == "Arbeit").Id);
    }

    private async Task<string> KeyAsync(RestClient user, params string[] vaultIds)
    {
        var (key, _) = await app.PublicApi.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, "Obsidian", vaultIds.ToDictionary(v => v, _ => KeyRight.Maintain), Ct);
        return key;
    }

    private static async Task AssertRefusedAsync(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal(Sentence, await RestClient.ErrorAsync(response));
    }

    [Fact]
    public async Task It_is_not_shared_with_members()
    {
        var (user, _, _) = await NewAsync();
        using var invited = await user.SendAsync(HttpMethod.Post, "/api/vaults/Wikipedia/invitations", new { password = RestClient.Password, label = "Bob", role = "read" });
        await AssertRefusedAsync(invited, HttpStatusCode.Conflict);
        Assert.Equal("mount-vault", (await RestClient.JsonAsync(invited))["code"]?.GetValue<string>());
        using var ordinary = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/invitations", new { password = RestClient.Password, label = "Bob", role = "read" });
        Assert.Equal(HttpStatusCode.Created, ordinary.StatusCode);
    }

    [Fact]
    public async Task It_is_not_served_over_WebDAV()
    {
        var (user, _, _) = await NewAsync();
        using var refused = await user.SendAsync(HttpMethod.Post, "/api/dav-shares", new { label = "PC", vaults = new Dictionary<string, string> { ["Arbeit"] = "write", ["Wikipedia"] = "read" } });
        await AssertRefusedAsync(refused, HttpStatusCode.Conflict);
        using var ordinary = await user.SendAsync(HttpMethod.Post, "/api/dav-shares", new { label = "PC", vaults = new Dictionary<string, string> { ["Arbeit"] = "write" } });
        Assert.Equal(HttpStatusCode.Created, ordinary.StatusCode);
    }

    [Fact]
    public async Task Neither_an_article_nor_a_note_of_hers_there_is_published()
    {
        var (user, _, _) = await NewAsync();
        foreach (var note in new[] { "Schiller.md", "mine.md" })
        {
            using var published = await user.SendAsync(HttpMethod.Post, $"/api/publications/Wikipedia/{note}", new { });
            await AssertRefusedAsync(published, HttpStatusCode.Forbidden);
        }
    }

    [Fact]
    public async Task A_key_doesnt_sync_it_but_the_session_reads_it()
    {
        var (user, wiki, work) = await NewAsync();
        var key = await KeyAsync(user, wiki, work);

        using var versions = await user.SendAsync(HttpMethod.Get, "/api/vaults/Wikipedia/versions", bearer: key);
        await AssertRefusedAsync(versions, HttpStatusCode.Forbidden);
        using var read = await user.GetAsync("/api/notes/Wikipedia/mine.md", bearer: key);
        await AssertRefusedAsync(read, HttpStatusCode.Forbidden);

        using var sessionVersions = await user.GetAsync("/api/vaults/Wikipedia/versions");
        Assert.Equal(HttpStatusCode.OK, sessionVersions.StatusCode);
        using var sessionRead = await user.GetAsync("/api/notes/Wikipedia/Schiller.md");
        Assert.Equal(HttpStatusCode.OK, sessionRead.StatusCode);
        using var listed = await user.GetAsync("/api/vaults");
        Assert.Contains((await RestClient.JsonAsync(listed)).AsArray(), v => v!["name"]!.GetValue<string>() == "Wikipedia");

        using var ordinary = await user.GetAsync("/api/vaults/Arbeit/versions", bearer: key);
        Assert.Equal(HttpStatusCode.OK, ordinary.StatusCode);
    }

    [Fact]
    public async Task A_key_moves_nothing_into_it()
    {
        var (user, wiki, work) = await NewAsync();
        var key = await KeyAsync(user, wiki, work);
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/plan.md", new { content = "A plan.\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);

        using var refused = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/plan.md", to = "/Wikipedia/plan.md" }, bearer: key);

        await AssertRefusedAsync(refused, HttpStatusCode.Forbidden);
        using var still = await user.GetAsync("/api/notes/Arbeit/plan.md");
        Assert.Equal(HttpStatusCode.OK, still.StatusCode);
        using var within = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/plan.md", to = "/Arbeit/Plans/plan.md" }, bearer: key);
        Assert.Equal(HttpStatusCode.OK, within.StatusCode);
    }

    [Fact]
    public async Task The_ticket_of_a_key_leaves_it_out_and_the_ticket_of_a_session_holds_it()
    {
        var (user, wiki, work) = await NewAsync();
        var tickets = app.PublicApi.Services.GetRequiredService<Kumbu.Server.Sync.SyncTickets>();

        using var forKey = await user.SendAsync(HttpMethod.Post, "/api/ws-ticket", bearer: await KeyAsync(user, wiki, work));
        Assert.Equal([work], tickets.Take((await RestClient.JsonAsync(forKey))["ticket"]!.GetValue<string>())!.Vaults.Select(v => v.VaultId));

        using var forSession = await user.SendAsync(HttpMethod.Post, "/api/ws-ticket");
        Assert.Contains(wiki, tickets.Take((await RestClient.JsonAsync(forSession))["ticket"]!.GetValue<string>())!.Vaults.Select(v => v.VaultId));
    }

    [Fact]
    public async Task It_is_not_paired_with_Obsidian()
    {
        var (user, _, _) = await NewAsync();
        using var refused = await user.SendAsync(HttpMethod.Post, "/api/vaults/Wikipedia/pairing", new { });
        await AssertRefusedAsync(refused, HttpStatusCode.Conflict);
        using var ordinary = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/pairing", new { });
        Assert.Equal(HttpStatusCode.Created, ordinary.StatusCode);
    }

    [Fact]
    public async Task An_article_is_copied_and_moved_to_another_vault_keeping_its_source()
    {
        var (user, _, _) = await NewAsync();
        var store = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey));

        using var copied = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Wikipedia/Schiller.md", to = "/Arbeit/" });
        Assert.Equal(HttpStatusCode.OK, copied.StatusCode);
        Assert.Equal("Q22670", (await store.GetAsync(P("/Arbeit/Schiller.md"), Ct))!.Source!.Item);

        using var gone = await user.SendAsync(HttpMethod.Delete, "/api/notes/Arbeit/Schiller.md");
        Assert.Equal(HttpStatusCode.NoContent, gone.StatusCode);
        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Wikipedia/Schiller.md", to = "/Arbeit/" });
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        Assert.Equal("Q22670", (await store.GetAsync(P("/Arbeit/Schiller.md"), Ct))!.Source!.Item);
        Assert.Null(await store.GetAsync(P("/Wikipedia/Schiller.md"), Ct));
    }

    private const string Copied = "The Wikipedia article is already in /Wikipedia, at /Wikipedia/Schiller.md; a vault holds each article once.";

    [Fact]
    public async Task An_article_isnt_copied_within_its_vault_and_a_folder_copy_skips_it_but_a_note_of_hers_is_copied()
    {
        var (user, _, _) = await NewAsync();
        using var single = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Wikipedia/Schiller.md", to = "/Wikipedia/Copy.md" });
        Assert.Equal(HttpStatusCode.Forbidden, single.StatusCode);
        Assert.Equal($"cp: /Wikipedia/Schiller.md: {Copied}", await RestClient.ErrorAsync(single));
        Assert.Equal(Refusals.SourceCopied, (await RestClient.JsonAsync(single))["code"]?.GetValue<string>());

        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Wikipedia/Schiller.md", to = "/Wikipedia/Poets/Schiller.md" });
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        using var folder = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Wikipedia/Poets/", to = "/Wikipedia/More/" });
        Assert.Equal(HttpStatusCode.OK, folder.StatusCode);
        Assert.Contains("/Wikipedia/Poets/Schiller.md (already in /Wikipedia/Poets/Schiller.md)", (await RestClient.JsonAsync(folder))["message"]!.GetValue<string>(), StringComparison.Ordinal);

        foreach (var path in new[] { "Copy.md", "More/Poets/Schiller.md" })
        {
            using var gone = await user.GetAsync($"/api/notes/Wikipedia/{path}");
            Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        }

        using var own = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Wikipedia/mine.md", to = "/Wikipedia/mine again.md" });
        Assert.Equal(HttpStatusCode.OK, own.StatusCode);
    }

    [Fact]
    public async Task Sh_cp_copies_no_article_within_its_vault_but_out_of_it()
    {
        var (user, _, _) = await NewAsync();
        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, catalog);
        var store = new EncryptedNoteStore(catalog, caller.Credential);
        var shell = new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller));

        var refused = await shell.RunAsync("cp /Wikipedia/Schiller.md /Wikipedia/Copy.md", Ct);
        Assert.True(refused.IsError);
        Assert.Equal((ShellErrorKind.Refused, Refusals.SourceCopied), (refused.Kind, refused.Code));
        Assert.Equal($"cp: /Wikipedia/Schiller.md: {Copied}", refused.Output);
        Assert.Null(await store.GetAsync(P("/Wikipedia/Copy.md"), Ct));

        Assert.False((await shell.RunAsync("cp /Wikipedia/Schiller.md /Arbeit/Schiller.md", Ct)).IsError);
        Assert.Equal("Q22670", (await store.GetAsync(P("/Arbeit/Schiller.md"), Ct))!.Source!.Item);
        Assert.False((await shell.RunAsync("cp /Wikipedia/mine.md /Wikipedia/mine2.md", Ct)).IsError);
    }
}
