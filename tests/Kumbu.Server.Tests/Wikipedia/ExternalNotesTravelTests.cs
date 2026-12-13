// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Publishing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>An external note goes where notes go (external notes design §3): a vault holding articles is shared,
/// published, served over WebDAV and paired with Obsidian like any other, and an article moves and copies to another
/// vault with its source, but not within its vault.</summary>
[Collection("app")]
public sealed class ExternalNotesTravelTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Article = "/Arbeit/Friedrich Schiller.md";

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

    /// <summary>A user with her ordinary vault Arbeit, Schiller's article in it and a note of her own, and a second vault, Notizen.</summary>
    private async Task<RestClient> NewAsync()
    {
        var user = await RestClient.NewAsync(Api, "Arbeit");
        using var languages = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "en" } });
        Assert.Equal(HttpStatusCode.OK, languages.StatusCode);
        using var added = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Q22670" }, folder = "/Arbeit" });
        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        Assert.Equal(Article, (await RestClient.JsonAsync(added)).AsArray().Single()!["path"]!.GetValue<string>());
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Arbeit/mine.md", new { content = "My own note.\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        using var other = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Notizen" });
        Assert.Equal(HttpStatusCode.Created, other.StatusCode);
        return user;
    }

    /// <summary>Her store as the server under test has it: each factory keeps its own unlocked vaults.</summary>
    private EncryptedNoteStore Store(RestClient user) =>
        new(Api.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey));

    [Fact]
    public async Task Vault_with_articles_can_be_shared()
    {
        var user = await NewAsync();

        using var invited = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/invitations", new { password = RestClient.Password, label = "Bob", role = "read" });

        Assert.Equal(HttpStatusCode.Created, invited.StatusCode);
    }

    [Fact]
    public async Task Vault_with_articles_is_published_with_the_attribution()
    {
        var user = await NewAsync();

        using var published = await user.SendAsync(HttpMethod.Post, "/api/publications/Arbeit/Friedrich%20Schiller.md", new { password = RestClient.Password });

        Assert.Equal(HttpStatusCode.Created, published.StatusCode);
        var link = (await RestClient.JsonAsync(published))["link"]!.GetValue<string>();
        using var reader = new ReaderApiTests.Reader(Api, "203.0.113.188");
        using var read = await reader.PostAsync(link[(link.IndexOf('#') + 1)..]);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        var markdown = JsonNode.Parse(await read.Content.ReadAsStringAsync(Ct))!["markdown"]!.GetValue<string>();
        Assert.Contains("Schiller was a poet", markdown, StringComparison.Ordinal);
        Assert.Contains("by the Wikipedia contributors", markdown, StringComparison.Ordinal);
        Assert.Contains("CC BY-SA 4.0", markdown, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Vault_with_articles_is_served_by_dav_share()
    {
        var user = await NewAsync();

        using var created = await user.SendAsync(HttpMethod.Post, "/api/dav-shares", new { label = "PC", vaults = new Dictionary<string, string> { ["Arbeit"] = "write" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    [Fact]
    public async Task Vault_with_articles_pairing_works()
    {
        var user = await NewAsync();

        using var paired = await user.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/pairing", new { });

        Assert.Equal(HttpStatusCode.Created, paired.StatusCode);
    }

    [Fact]
    public async Task A_key_syncs_the_vault_and_its_ticket_holds_it()
    {
        var user = await NewAsync();
        var key = await user.KeyAsync("Obsidian", KeyRight.Maintain);
        var vaultId = (await Api.Services.GetRequiredService<VaultCatalog>().OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == "Arbeit").Id;

        using var versions = await user.GetAsync("/api/vaults/Arbeit/versions", bearer: key);
        Assert.Equal(HttpStatusCode.OK, versions.StatusCode);
        using var ticket = await user.SendAsync(HttpMethod.Post, "/api/ws-ticket", bearer: key);
        var tickets = Api.Services.GetRequiredService<Kumbu.Server.Sync.SyncTickets>();
        Assert.Equal([vaultId], tickets.Take((await RestClient.JsonAsync(ticket))["ticket"]!.GetValue<string>())!.Vaults.Select(v => v.VaultId));
    }

    [Fact]
    public async Task An_article_is_copied_and_moved_to_another_vault_keeping_its_source()
    {
        var user = await NewAsync();
        var store = Store(user);

        using var copied = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = Article, to = "/Notizen/" });
        Assert.Equal(HttpStatusCode.OK, copied.StatusCode);
        Assert.Equal("Q22670", (await store.GetAsync(P("/Notizen/Friedrich Schiller.md"), Ct))!.Source!.Item);

        using var gone = await user.SendAsync(HttpMethod.Delete, "/api/notes/Notizen/Friedrich%20Schiller.md");
        Assert.Equal(HttpStatusCode.NoContent, gone.StatusCode);
        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = Article, to = "/Notizen/" });
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        Assert.Equal("Q22670", (await store.GetAsync(P("/Notizen/Friedrich Schiller.md"), Ct))!.Source!.Item);
        Assert.Null(await store.GetAsync(P(Article), Ct));
    }

    private const string Copied = "The Wikipedia article is already in /Arbeit, at /Arbeit/Friedrich Schiller.md; a vault holds each article once.";

    [Fact]
    public async Task An_article_isnt_copied_within_its_vault_and_a_folder_copy_skips_it_but_a_note_of_hers_is_copied()
    {
        var user = await NewAsync();
        using var single = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = Article, to = "/Arbeit/Copy.md" });
        Assert.Equal(HttpStatusCode.Forbidden, single.StatusCode);
        Assert.Equal($"cp: {Article}: {Copied}", await RestClient.ErrorAsync(single));
        Assert.Equal(Refusals.SourceCopied, (await RestClient.JsonAsync(single))["code"]?.GetValue<string>());

        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = Article, to = "/Arbeit/Poets/Friedrich Schiller.md" });
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        using var folder = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/Poets/", to = "/Arbeit/More/" });
        Assert.Equal(HttpStatusCode.OK, folder.StatusCode);
        Assert.Contains(
            "/Arbeit/Poets/Friedrich Schiller.md (already in /Arbeit/Poets/Friedrich Schiller.md)", (await RestClient.JsonAsync(folder))["message"]!.GetValue<string>(), StringComparison.Ordinal);

        foreach (var path in new[] { "Copy.md", "More/Poets/Friedrich%20Schiller.md" })
        {
            using var none = await user.GetAsync($"/api/notes/Arbeit/{path}");
            Assert.Equal(HttpStatusCode.NotFound, none.StatusCode);
        }

        using var own = await user.SendAsync(HttpMethod.Post, "/api/copy", new { from = "/Arbeit/mine.md", to = "/Arbeit/mine again.md" });
        Assert.Equal(HttpStatusCode.OK, own.StatusCode);
    }

    [Fact]
    public async Task Sh_cp_copies_no_article_within_its_vault_but_out_of_it()
    {
        var user = await NewAsync();
        var catalog = Api.Services.GetRequiredService<VaultCatalog>();
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, catalog);
        var store = new EncryptedNoteStore(catalog, caller.Credential);
        var shell = new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller));

        var refused = await shell.RunAsync($"cp \"{Article}\" /Arbeit/Copy.md", Ct);
        Assert.True(refused.IsError);
        Assert.Equal((ShellErrorKind.Refused, Refusals.SourceCopied), (refused.Kind, refused.Code));
        Assert.Equal($"cp: {Article}: {Copied}", refused.Output);
        Assert.Null(await store.GetAsync(P("/Arbeit/Copy.md"), Ct));

        Assert.False((await shell.RunAsync($"cp \"{Article}\" \"/Notizen/Friedrich Schiller.md\"", Ct)).IsError);
        Assert.Equal("Q22670", (await store.GetAsync(P("/Notizen/Friedrich Schiller.md"), Ct))!.Source!.Item);
        Assert.False((await shell.RunAsync("cp /Arbeit/mine.md /Arbeit/mine2.md", Ct)).IsError);
    }
}
