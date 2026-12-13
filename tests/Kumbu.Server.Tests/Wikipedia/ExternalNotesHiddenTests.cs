// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Dav;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>Clients without per-file read-only don't see external notes (ADR 0190, external notes design §6): an API key
/// on the REST API, Obsidian's devices among them, and a WebDAV share find no article and write none; a session and an
/// agent through <c>sh</c> see them.</summary>
[Collection("app")]
public sealed class ExternalNotesHiddenTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Article = "/Arbeit/Friedrich Schiller.md";

    private const string ArticleUrl = "/api/notes/Arbeit/Friedrich%20Schiller.md";

    private const string Refusal =
        "/Arbeit/Friedrich Schiller.md is an external note (from Wikipedia); this client doesn't show external notes, so it can't be written here.";

    private WebApplicationFactory<Program>? _api;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureTestServices(services =>
        services.AddHttpClient(Kumbu.Server.Wikipedia.WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => World())));

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
    }

    private static FakeWikipediaWorld World()
    {
        var world = new FakeWikipediaWorld();
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet in [[Weimar]]."), "German poet");
        return world;
    }

    /// <summary>A user with her vault Arbeit, Schiller's article in it and a note of her own.</summary>
    private async Task<RestClient> NewAsync()
    {
        var user = await RestClient.NewAsync(Api, "Arbeit");
        using var languages = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "en" } });
        Assert.Equal(HttpStatusCode.OK, languages.StatusCode);
        using var added = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Q22670" }, folder = "/Arbeit" });
        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        Assert.Equal(Article, (await RestClient.JsonAsync(added)).AsArray().Single()!["path"]!.GetValue<string>());
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/mine.md", new { content = "My own note on Schiller.\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        return user;
    }

    /// <summary>Her Obsidian device's key: a person's, which no Not for AI mark hides anything from.</summary>
    private static Task<string> DeviceAsync(RestClient user) => user.KeyAsync("Obsidian", KeyRight.Maintain, ApiKeyKind.Device);

    /// <summary>Her store as the server under test has it: each factory keeps its own unlocked vaults.</summary>
    private EncryptedNoteStore Store(RestClient user) =>
        new(Api.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey));

    /// <summary>The article as stored, unchanged, and no other note beside it but hers: no conflict copy, nothing moved.</summary>
    private async Task AssertUntouchedAsync(RestClient user, string before)
    {
        var store = Store(user);
        var article = await store.GetAsync(P(Article), Ct);
        Assert.NotNull(article?.Source);
        Assert.Equal(before, article.Content);
        Assert.Equal([Article, "/Arbeit/mine.md"], (await store.ListNotesUnderAsync(P("/Arbeit"), Ct)).Select(p => p.Value).Order(StringComparer.Ordinal));
    }

    private static async Task AssertExternalRefusalAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal(Refusals.ExternalHidden, body["code"]?.GetValue<string>());
        Assert.Equal(Refusal, body["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task Api_key_lists_and_versions_leave_out_articles()
    {
        var user = await NewAsync();
        var key = await DeviceAsync(user);

        using var versions = await user.GetAsync("/api/vaults/Arbeit/versions?attachments=1", bearer: key);
        Assert.Equal(HttpStatusCode.OK, versions.StatusCode);
        var listed = (await RestClient.JsonAsync(versions))["notes"]!.AsArray().Select(n => n!["path"]!.GetValue<string>()).ToList();
        Assert.Contains("/Arbeit/mine.md", listed);
        Assert.DoesNotContain(Article, listed);

        using var tree = await user.GetAsync("/api/vaults/Arbeit/tree", bearer: key);
        Assert.Equal(HttpStatusCode.OK, tree.StatusCode);
        var text = await tree.Content.ReadAsStringAsync(Ct);
        Assert.Contains("mine.md", text, StringComparison.Ordinal);
        Assert.DoesNotContain("Friedrich Schiller", text, StringComparison.Ordinal);

        using var search = await user.GetAsync("/api/search?q=Schiller&mode=exact", bearer: key);
        Assert.Equal(HttpStatusCode.OK, search.StatusCode);
        var found = await search.Content.ReadAsStringAsync(Ct);
        Assert.Contains("mine.md", found, StringComparison.Ordinal);
        Assert.DoesNotContain("Friedrich Schiller", found, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Api_key_read_of_article_is_404()
    {
        var user = await NewAsync();
        var key = await DeviceAsync(user);

        using var read = await user.GetAsync(ArticleUrl, bearer: key);

        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
    }

    [Fact]
    public async Task Api_key_put_to_article_path_refused_no_conflict_copy()
    {
        var user = await NewAsync();
        var key = await DeviceAsync(user);
        var before = (await Store(user).GetAsync(P(Article), Ct))!.Content;

        // Obsidian makes an empty file when a link to a note it doesn't know is clicked, and uploads it as new.
        using var put = await user.SendAsync(HttpMethod.Put, ArticleUrl, new { content = "" }, bearer: key);

        await AssertExternalRefusalAsync(put);
        await AssertUntouchedAsync(user, before);
    }

    [Fact]
    public async Task Api_key_move_onto_or_from_article_refused()
    {
        var user = await NewAsync();
        var key = await DeviceAsync(user);
        var before = (await Store(user).GetAsync(P(Article), Ct))!.Content;

        using var onto = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/mine.md", to = Article, exact = true }, bearer: key);
        await AssertExternalRefusalAsync(onto);

        // For this client there is nothing at the article's path to move.
        using var from = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = Article, to = "/Arbeit/Schiller.md" }, bearer: key);
        Assert.Equal(HttpStatusCode.NotFound, from.StatusCode);

        using var trash = await user.SendAsync(HttpMethod.Delete, ArticleUrl, bearer: key);
        Assert.Equal(HttpStatusCode.NotFound, trash.StatusCode);

        await AssertUntouchedAsync(user, before);
    }

    [Fact]
    public async Task Api_key_purge_of_whole_trash_leaves_trashed_article()
    {
        var user = await NewAsync();
        using (var trashed = await user.SendAsync(HttpMethod.Delete, ArticleUrl)) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        using (var trashed = await user.SendAsync(HttpMethod.Delete, "/api/notes/Arbeit/mine.md")) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        var key = await DeviceAsync(user);
        var catalog = Api.Services.GetRequiredService<VaultCatalog>();
        var caller = await RequestCaller.ForApiKeyAsync((await Api.Services.GetRequiredService<ApiKeys>().ResolveAsync(key, Ct))!, key, catalog, Ct);
        var asKey = new EncryptedNoteStore(catalog, caller.Credential) { HidesExternal = true };

        Assert.Equal(1, await asKey.PurgeTrashAsync("Arbeit", null, Ct));

        var trash = await Store(user).ListTrashAsync(P("/Arbeit"), Ct);
        Assert.Equal([Article], trash.Select(t => t.Note.Path.Value));
    }

    [Fact]
    public async Task Api_key_restore_of_trashed_article_is_404()
    {
        var user = await NewAsync();
        var key = await DeviceAsync(user);
        using (var trashed = await user.SendAsync(HttpMethod.Delete, ArticleUrl)) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);

        using var restore = await user.SendAsync(HttpMethod.Post, "/api/restore/Arbeit/Friedrich%20Schiller.md", new { }, bearer: key);

        Assert.Equal(HttpStatusCode.NotFound, restore.StatusCode);
        var store = Store(user);
        Assert.Null(await store.GetAsync(P(Article), Ct));
        Assert.Contains(await store.ListTrashAsync(P(Article), Ct), t => t.Note.Path.Value == Article);
    }

    /// <summary>A checkpoint keeps which of its notes were external notes: one that has left the vault since stays out
    /// of what an API key reads of the checkpoint, as one still there does.</summary>
    [Theory]
    [InlineData("as it was")]
    [InlineData("removed since")]
    [InlineData("moved since")]
    public async Task Api_key_checkpoint_leaves_out_articles(string since)
    {
        var user = await NewAsync();
        var key = await DeviceAsync(user);
        using (var made = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/checkpoints", new { name = "before" })) Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        if (since == "removed since")
        {
            using var trashed = await user.SendAsync(HttpMethod.Delete, ArticleUrl);
            Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        }
        else if (since == "moved since")
        {
            using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = Article, to = "/Arbeit/People/Friedrich Schiller.md" });
            Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        }

        using (var tree = await user.GetAsync("/api/vaults/Arbeit/checkpoints/before/tree", bearer: key))
        {
            var text = await tree.Content.ReadAsStringAsync(Ct);
            Assert.Contains("mine.md", text, StringComparison.Ordinal);
            Assert.DoesNotContain("Friedrich Schiller", text, StringComparison.Ordinal);
        }

        using (var read = await user.GetAsync("/api/vaults/Arbeit/checkpoints/before/notes/Friedrich%20Schiller.md", bearer: key)) Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
        using (var read = await user.GetAsync("/api/vaults/Arbeit/checkpoints/before/notes/Friedrich%20Schiller.md")) Assert.Equal(HttpStatusCode.OK, read.StatusCode);
    }

    [Fact]
    public async Task Api_key_folder_rename_holding_an_article_refused()
    {
        var user = await NewAsync();
        using (var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = Article, to = "/Arbeit/Dichter/Friedrich Schiller.md" }))
        {
            Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        }

        using (var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/Dichter/notes.md", new { content = "Mine.\n" })) Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        var key = await DeviceAsync(user);

        using var rename = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/Dichter/", to = "/Arbeit/Poets/" }, bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, rename.StatusCode);
        var body = await RestClient.JsonAsync(rename);
        Assert.Equal(Refusals.ExternalHidden, body["code"]?.GetValue<string>());
        Assert.Equal(
            "/Arbeit/Dichter holds external notes (from Wikipedia); this client doesn't show external notes, so it can't move or remove it here.",
            body["error"]!.GetValue<string>());
        var paths = (await Store(user).ListNotesUnderAsync(P("/Arbeit"), Ct)).Select(p => p.Value).Order(StringComparer.Ordinal);
        Assert.Equal(["/Arbeit/Dichter/Friedrich Schiller.md", "/Arbeit/Dichter/notes.md", "/Arbeit/mine.md"], paths);
    }

    [Fact]
    public async Task Agent_key_on_api_does_not_see_articles()
    {
        var user = await NewAsync();
        var key = await user.KeyAsync("Claude", KeyRight.Write);

        using var read = await user.GetAsync(ArticleUrl, bearer: key);
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
        using var put = await user.SendAsync(HttpMethod.Put, ArticleUrl, new { content = "" }, bearer: key);
        await AssertExternalRefusalAsync(put);
    }

    [Fact]
    public async Task Dav_propfind_leaves_out_and_put_refused()
    {
        var user = await NewAsync();
        var dav = await DavClient.NewAsync(Api, owner: user, vaults: new Dictionary<string, string> { ["Arbeit"] = "write" });
        var before = (await Store(user).GetAsync(P(Article), Ct))!.Content;

        var hrefs = DavAssert.Hrefs(await DavAssert.MultistatusAsync(await dav.PropfindAsync("/dav/Arbeit/", depth: "1")));
        Assert.Contains(hrefs, h => h.EndsWith("/mine.md", StringComparison.Ordinal));
        Assert.DoesNotContain(hrefs, h => h.Contains("Schiller", StringComparison.Ordinal));

        using (var get = await dav.SendAsync(HttpMethod.Get, "/dav/Arbeit/Friedrich%20Schiller.md")) Assert.Equal(HttpStatusCode.NotFound, get.StatusCode);

        using (var put = await dav.SendAsync(HttpMethod.Put, "/dav/Arbeit/Friedrich%20Schiller.md", new StringContent("Mine now.\n", Encoding.UTF8)))
        {
            Assert.Equal(HttpStatusCode.Forbidden, put.StatusCode);
            Assert.Contains(Refusal, await put.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        }

        using (var move = await dav.SendAsync(DavClient.Move, "/dav/Arbeit/mine.md", headers: new Dictionary<string, string> { ["Destination"] = "https://localhost/dav/Arbeit/Friedrich%20Schiller.md" }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, move.StatusCode);
            Assert.Contains(Refusal, await move.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        }

        await AssertUntouchedAsync(user, before);
    }

    [Fact]
    public async Task Session_sees_articles()
    {
        var user = await NewAsync();

        using var read = await user.GetAsync(ArticleUrl);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        using var versions = await user.GetAsync("/api/vaults/Arbeit/versions");
        Assert.Contains(Article, (await RestClient.JsonAsync(versions))["notes"]!.AsArray().Select(n => n!["path"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Mcp_agent_reads_article_via_sh()
    {
        var user = await NewAsync();
        var key = await user.KeyAsync("Claude", KeyRight.Write);

        var (isError, text) = await user.ShAsync($"cat \"{Article}\"", key);

        Assert.False(isError, text);
        Assert.Contains("Schiller was a poet", text, StringComparison.Ordinal);
    }
}
