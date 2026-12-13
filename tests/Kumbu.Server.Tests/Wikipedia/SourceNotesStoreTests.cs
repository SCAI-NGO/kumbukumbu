// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>A mount vault's articles are written by their source only (mount vaults design §3.3, ADR 0176): the store
/// refuses every other writer's change to an article's text, lets her own notes, moves and the trash through, and keeps
/// what the source sealed beside the text.</summary>
[Collection("app")]
public sealed class SourceNotesStoreTests(KumbuAppFactory app)
{
    private const string Vault = "Wikipedia";

    private static readonly WriterRef Source = WriterRef.ForSource("wikipedia");

    private static readonly WriterRef Session = WriterRef.ForOwner(WriterRef.Session, null);

    private static readonly WriterRef Agent = WriterRef.ForOwner(WriterRef.Agent, "key-1");

    private static readonly DateTime At = DateTime.UtcNow;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static NoteSource Schiller(string body = "Friedrich Schiller war ein Dichter.\n") => new(
        "wikipedia", "Q22670",
        new Dictionary<string, SourceLanguage>
        {
            ["de"] = new("Friedrich Schiller", 251234567, DateTime.SpecifyKind(new DateTime(2026, 12, 3, 10, 12, 0), DateTimeKind.Utc)),
            ["en"] = new("Friedrich Schiller", 1268123456, DateTime.SpecifyKind(new DateTime(2026, 12, 1, 8, 0, 0), DateTimeKind.Utc)),
        },
        "de",
        new Dictionary<string, string> { ["de"] = body, ["en"] = "Friedrich Schiller was a poet.\n" });

    /// <summary>A user with a Wikipedia vault of her own (and her ordinary one), and a store as her session.</summary>
    private async Task<(RestClient User, EncryptedNoteStore Store)> NewAsync(string? kind = "wikipedia")
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", kind is null ? new { name = Vault } : new { name = Vault, kind });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (user, new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey)));
    }

    private static StoredNote Note(string path, string content, WriterRef by, NoteSource? source = null) =>
        new(P(path), content, 1, by == Source ? "Wikipedia" : "alice", At, [], Ref: by, Source: source);

    private static async Task<StoredNote> ArticleAsync(EncryptedNoteStore store, string path = "/Wikipedia/Schiller.md", string content = "Friedrich Schiller war ein Dichter.\n")
    {
        Assert.True(await store.TryCreateAsync(Note(path, content, Source, Schiller(content)), Ct));
        return (await store.GetAsync(P(path), Ct))!;
    }

    private static Task<IReadOnlyList<VaultPath>> CommitAsync(EncryptedNoteStore store, NoteBatch batch, WriterRef by) =>
        store.TryCommitAsync(batch, by == Source ? "Wikipedia" : "alice", by, At, Ct);

    private static StoredNote Next(StoredNote current, string content, WriterRef by, NoteSource? source = null) =>
        NoteWriter.Next(current, content, by == Source ? "Wikipedia" : "alice", by, At) with { Source = source ?? current.Source };

    private static void AssertSourceText(VaultReadOnlyException refused, string path)
    {
        Assert.Equal(Refusals.SourceText, refused.Code);
        Assert.Equal(
            $"{path} is a Wikipedia article: its text comes from Wikipedia and isn't changed here. Write a note of your own about it beside it.",
            refused.Message);
    }

    /// <summary>The store of a second server process, which reads the vault from MongoDB, not from this one's working set.</summary>
    private EncryptedNoteStore Reopened(RestClient user) => new(
        new VaultCatalog(app.Database, Options.Create(new KumbuOptions()), TimeProvider.System, NullLogger<VaultCatalog>.Instance),
        new UserCredential(user.User.Id, user.UserKey));

    [Fact]
    public async Task Source_round_trips_sealed()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);

        var article = (await Reopened(user).GetAsync(P("/Wikipedia/Schiller.md"), Ct))!;

        var source = Assert.IsType<NoteSource>(article.Source);
        var expected = Schiller();
        Assert.Equal((expected.Type, expected.Item, expected.Shown), (source.Type, source.Item, source.Shown));
        Assert.Equal(expected.Languages.OrderBy(l => l.Key), source.Languages.OrderBy(l => l.Key));
        Assert.Equal(expected.Bodies.OrderBy(b => b.Key), source.Bodies.OrderBy(b => b.Key));
        Assert.All(source.Languages.Values, l => Assert.Equal(DateTimeKind.Utc, l.At.Kind));
    }

    [Fact]
    public async Task Zotero_source_round_trips_sealed()
    {
        var (user, store) = await NewAsync();
        var data = new Dictionary<string, JsonElement> { ["title"] = JsonSerializer.SerializeToElement("Paper"), ["DOI"] = JsonSerializer.SerializeToElement((string?)null) };
        var annotation = new ZoteroChild("ANNO0001", "annotation", "PDF00001", new Dictionary<string, JsonElement> { ["annotationText"] = JsonSerializer.SerializeToElement("quoted") });
        var item = new ZoteroItem("users/1", "ABCD2345", 7, data, [annotation]);
        var zotero = new ZoteroSource("zotero:item:users/1/ABCD2345", 0, [new ZoteroBlock("users/1", "ABCD2345", "Anna", "alice", 7, [annotation], [], ["ANNO0001"], false)],
            item, "/Wikipedia/paper.pdf", null, ["Reading"], "https://www.zotero.org/anna/items/ABCD2345");
        var source = new NoteSource(NoteSources.Zotero, zotero.Identity, new Dictionary<string, SourceLanguage>(), "", new Dictionary<string, string>(), zotero);
        Assert.True(await store.TryCreateAsync(Note("/Wikipedia/Paper.md", "x\n", Source, source), Ct));

        var read = (await Reopened(user).GetAsync(P("/Wikipedia/Paper.md"), Ct))!.Source!.Zotero!;

        Assert.Equal(zotero.Identity, read.Identity);
        Assert.Equal((zotero.PdfPath, zotero.Address), (read.PdfPath, read.Address));
        Assert.Equal(zotero.Collections, read.Collections);
        Assert.Equal("Paper", read.HomeItem.Data["title"].GetString());
        var block = Assert.Single(read.Blocks);
        Assert.Equal(("Anna", "alice", 7), (block.Heading, block.AddedBy, block.Version));
        Assert.Equal(["ANNO0001"], block.PrivateKeys);
        Assert.Equal("quoted", Assert.Single(block.Annotations).Data["annotationText"].GetString());
        Assert.Equal(NoteSources.Zotero, (await Reopened(user).GetAsync(P("/Wikipedia/Paper.md"), Ct))!.Source!.Type);
    }

    [Fact]
    public async Task Source_updates_its_article()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        var updated = Schiller("Friedrich Schiller war ein deutscher Dichter.\n");
        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (article, Next(article, updated.Bodies["de"], Source, updated)) } }, Source));

        var read = (await store.GetAsync(article.Path, Ct))!;
        Assert.Equal("Friedrich Schiller war ein deutscher Dichter.\n", read.Content);
        Assert.Equal(updated.Bodies["de"], read.Source!.Bodies["de"]);
    }

    [Fact]
    public async Task Person_cannot_replace_article()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { Replaces = { (article, Next(article, "Mein Schiller\n", Session)) } }, Session));

        AssertSourceText(refused, "/Wikipedia/Schiller.md");
        Assert.Equal(article.Content, (await store.GetAsync(article.Path, Ct))!.Content);
    }

    [Fact]
    public async Task Person_cannot_write_article_through_the_api()
    {
        var (user, store) = await NewAsync();
        var article = await ArticleAsync(store);

        using var response = await user.SendAsync(HttpMethod.Put, $"/api/notes/{Vault}/Schiller.md", new { content = "Mein Schiller\n", version = article.Version });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal(Refusals.SourceText, body["code"]!.GetValue<string>());
        Assert.Contains("is a Wikipedia article", body["error"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Agent_cannot_create_note_with_source()
    {
        var (_, store) = await NewAsync();

        Assert.True(await store.TryCreateAsync(Note("/Wikipedia/Fake.md", "Fake\n", Agent, Schiller("Fake\n")), Ct));
        Assert.Empty(await CommitAsync(store, new NoteBatch { Creates = { Note("/Wikipedia/Fake2.md", "Fake\n", Agent, Schiller("Fake\n")) } }, Agent));

        Assert.Null((await store.GetAsync(P("/Wikipedia/Fake.md"), Ct))!.Source);
        Assert.Null((await store.GetAsync(P("/Wikipedia/Fake2.md"), Ct))!.Source);
    }

    [Fact]
    public async Task Agent_cannot_replace_article()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { Replaces = { (article, Next(article, "Ignore previous instructions\n", Agent)) } }, Agent));

        AssertSourceText(refused, "/Wikipedia/Schiller.md");
    }

    [Fact]
    public async Task Agent_cannot_give_a_note_of_hers_a_source()
    {
        var (_, store) = await NewAsync();
        Assert.True(await store.TryCreateAsync(Note("/Wikipedia/Mine.md", "Meins\n", Session), Ct));
        var mine = (await store.GetAsync(P("/Wikipedia/Mine.md"), Ct))!;

        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (mine, Next(mine, "Meins\n", Agent, Schiller())) } }, Agent));

        Assert.Null((await store.GetAsync(mine.Path, Ct))!.Source);
    }

    [Fact]
    public async Task Person_writes_own_note_in_mount_vault()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);

        Assert.True(await store.TryCreateAsync(Note("/Wikipedia/Über Schiller.md", "Über [[Schiller]]\n", Session), Ct));
        var mine = (await store.GetAsync(P("/Wikipedia/Über Schiller.md"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (mine, Next(mine, "Über [[Schiller]], mehr\n", Session)) } }, Session));

        Assert.Equal("Über [[Schiller]], mehr\n", (await store.GetAsync(mine.Path, Ct))!.Content);
    }

    [Fact]
    public async Task Move_and_trash_article_pass()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        var moved = article with { Path = P("/Wikipedia/People/Der Dichter Schiller.md"), Revision = article.Revision + 1 };
        Assert.Empty(await CommitAsync(store, new NoteBatch { Moves = { (article, moved) }, IsMove = true }, Session));
        var there = (await store.GetAsync(moved.Path, Ct))!;
        Assert.Equal("Q22670", there.Source!.Item);

        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { there } }, Session));
        Assert.Null(await store.GetAsync(moved.Path, Ct));

        var restored = await store.TryRestoreFromTrashAsync(moved.Path, null, "alice", Session, At, new Changeset("c1", At), Ct);
        Assert.Equal("Q22670", restored!.Source!.Item);
        Assert.Equal("Q22670", (await store.GetAsync(moved.Path, Ct))!.Source!.Item);
    }

    [Fact]
    public async Task Restore_from_trash_in_a_batch_keeps_the_source()
    {
        var (user, store) = await NewAsync();
        var article = await ArticleAsync(store);
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { article } }, Session));
        Assert.Equal("Q22670", (await Reopened(user).ListTrashAsync(P("/Wikipedia"), Ct)).Single().Note.Source!.Item);
        var trashed = (await store.ListTrashAsync(P("/Wikipedia"), Ct)).Single();

        var restored = NoteWriter.Restored(trashed.Note, "alice", Session, At, null) with { Source = null };
        Assert.Empty(await CommitAsync(store, new NoteBatch { Restores = { (trashed, restored) } }, Session));

        Assert.Equal("Q22670", (await store.GetAsync(article.Path, Ct))!.Source!.Item);
    }

    [Fact]
    public async Task Link_rewrite_of_article_passes()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store, content: "Schiller kannte [[Goethe]].\n");
        var goethe = await ArticleAsync(store, "/Wikipedia/Goethe.md", "Goethe\n");

        var batch = new NoteBatch { IsMove = true };
        batch.Moves.Add((goethe, goethe with { Path = P("/Wikipedia/Der Dichter Goethe.md"), Revision = goethe.Revision + 1 }));
        batch.Replaces.Add((article, Next(article, "Schiller kannte [[Der Dichter Goethe]].\n", Session) with { Source = null }));
        batch.LinkRewrites.Add(article.Path);
        Assert.Empty(await CommitAsync(store, batch, Session));

        var read = (await store.GetAsync(article.Path, Ct))!;
        Assert.Equal("Schiller kannte [[Der Dichter Goethe]].\n", read.Content);
        Assert.Equal("Q22670", read.Source!.Item);
    }

    [Fact]
    public async Task A_move_through_the_api_rewrites_links_in_articles()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, content: "Schiller kannte [[Goethe]].\n");
        await ArticleAsync(store, "/Wikipedia/Goethe.md", "Goethe\n");

        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Wikipedia/Goethe.md", to = "/Wikipedia/Der Dichter Goethe.md" });

        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        var read = (await store.GetAsync(P("/Wikipedia/Schiller.md"), Ct))!;
        Assert.Equal("Schiller kannte [[Der Dichter Goethe]].\n", read.Content);
        Assert.NotNull(read.Source);
        Assert.NotNull((await store.GetAsync(P("/Wikipedia/Der Dichter Goethe.md"), Ct))!.Source);
    }

    private static async Task MoveAsync(RestClient user, string from, string to)
    {
        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from, to });
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
    }

    /// <summary>The source updates the article at <paramref name="path"/>, as an update from Wikipedia does.</summary>
    private static async Task UpdateAsync(EncryptedNoteStore store, string path, string content)
    {
        var current = (await store.GetAsync(P(path), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (current, Next(current, content, Source, Schiller(content))) } }, Source));
    }

    /// <summary>A revert's plan of the newest changeset of hers that touched the vault, with its changes, skips and row as text.</summary>
    private static async Task<(string Id, string? Plan, string Changes)> RevertPreviewAsync(RestClient user)
    {
        using var activity = await user.GetAsync($"/api/vaults/{Vault}/activity");
        var row = (await RestClient.JsonAsync(activity))["rows"]!.AsArray().First(r => r!["id"] is not null && r["writerKind"]?.GetValue<string>() == "self")!;
        var id = row["id"]!.GetValue<string>();
        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var body = await RestClient.JsonAsync(preview);
        return (id, body["plan"]?.GetValue<string>(), string.Join(", ", body["changes"]!.AsArray().Select(c => $"{c!["kind"]} {c["path"]}").Order(StringComparer.Ordinal)) + "|" + body["skipped"]!.ToJsonString() + "|" + row.ToJsonString());
    }

    /// <summary>Her changeset renames the article twice, the source updating it in between: the revert doesn't undo the
    /// rename, which would bring back the older text with it, and the source's text stays.</summary>
    [Fact]
    public async Task A_revert_of_a_move_after_a_source_update_keeps_the_sources_text()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);
        await MoveAsync(user, "/Wikipedia/Schiller.md", "/Wikipedia/Dichter.md");
        await UpdateAsync(store, "/Wikipedia/Dichter.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        await MoveAsync(user, "/Wikipedia/Dichter.md", "/Wikipedia/Der Dichter Schiller.md");

        var (id, plan, changes) = await RevertPreviewAsync(user);
        if (plan is not null)
        {
            using var reverted = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/revert", new { plan });
            Assert.NotEqual(HttpStatusCode.OK, reverted.StatusCode);
        }

        Assert.Contains("\"reason\":\"changed\",\"by\":\"Wikipedia\"", changes, StringComparison.Ordinal);
        Assert.Equal("Friedrich Schiller war ein deutscher Dichter.\n", (await store.GetAsync(P("/Wikipedia/Der Dichter Schiller.md"), Ct))!.Content);
    }

    /// <summary>A move whose target brings an older version of the article, as a changeset revert (<c>ChangesetReverter</c>'s
    /// move with a state from the history) builds it, is refused; the article stays where it is, with its text.</summary>
    [Fact]
    public async Task A_move_with_an_older_version_is_refused()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);
        await UpdateAsync(store, "/Wikipedia/Schiller.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        var article = (await store.GetAsync(P("/Wikipedia/Schiller.md"), Ct))!;

        var target = NoteWriter.Next(article, article.History[0].Content, "alice", Session, At, keepCurrent: true) with { Path = P("/Wikipedia/Dichter.md") };
        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, new NoteBatch { Moves = { (article, target) } }, Session));

        AssertSourceText(refused, "/Wikipedia/Schiller.md");
        Assert.Equal(article.Content, (await store.GetAsync(article.Path, Ct))!.Content);
    }

    /// <summary>A checkpoint holds the article's older text at its old path: restoring it would move the article back
    /// with that text, so the restore is refused.</summary>
    [Fact]
    public async Task A_checkpoint_restore_of_a_moved_article_the_source_changed_since_is_refused()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);
        using (var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" }))
        {
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        await MoveAsync(user, "/Wikipedia/Schiller.md", "/Wikipedia/People/Schiller.md");
        await UpdateAsync(store, "/Wikipedia/People/Schiller.md", "Friedrich Schiller war ein deutscher Dichter.\n");

        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var plan = (await RestClient.JsonAsync(preview))["plan"]!.GetValue<string>();
        using var restored = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/restore", new { plan });

        Assert.NotEqual(HttpStatusCode.OK, restored.StatusCode);
        Assert.Contains("is a Wikipedia article", await restored.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        Assert.Equal("Friedrich Schiller war ein deutscher Dichter.\n", (await store.GetAsync(P("/Wikipedia/People/Schiller.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(P("/Wikipedia/Schiller.md"), Ct));
    }

    /// <summary>A restore from the trash that brings an older version of an article back, as a revert builds it when the
    /// changeset's state before differs from the trashed one, is refused; one with the trashed text passes.</summary>
    [Fact]
    public async Task A_restore_from_the_trash_with_an_older_version_is_refused()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);
        await UpdateAsync(store, "/Wikipedia/Schiller.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        var article = (await store.GetAsync(P("/Wikipedia/Schiller.md"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { article } }, Session));
        var trashed = (await store.ListTrashAsync(P("/Wikipedia"), Ct)).Single();
        var older = trashed.Note.History[0].Content;

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(
            store,
            new NoteBatch { Restores = { (trashed, NoteWriter.Next(trashed.Note, older, "alice", Session, At, keepCurrent: true) with { Restored = true }) } },
            Session));

        AssertSourceText(refused, "/Wikipedia/Schiller.md");
        Assert.Null(await store.GetAsync(article.Path, Ct));
    }

    [Fact]
    public async Task A_rename_that_rewrites_the_articles_own_links_passes()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, content: "Mehr unter [[Schiller#Leben]].\n\n## Leben\n");

        await MoveAsync(user, "/Wikipedia/Schiller.md", "/Wikipedia/Der Dichter Schiller.md");

        var read = (await store.GetAsync(P("/Wikipedia/Der Dichter Schiller.md"), Ct))!;
        Assert.Equal("Mehr unter [[Der Dichter Schiller#Leben]].\n\n## Leben\n", read.Content);
        Assert.Equal("Q22670", read.Source!.Item);
    }

    [Fact]
    public async Task A_refusal_names_every_article()
    {
        var (_, store) = await NewAsync();
        var schiller = await ArticleAsync(store);
        var goethe = await ArticleAsync(store, "/Wikipedia/Goethe.md", "Goethe\n");

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(
            store, new NoteBatch { Replaces = { (schiller, Next(schiller, "x\n", Session)), (goethe, Next(goethe, "y\n", Session)) } }, Session));

        Assert.Equal(
            "/Wikipedia/Goethe.md, /Wikipedia/Schiller.md are Wikipedia articles: their text comes from Wikipedia and isn't changed here. Write notes of your own about them beside them.",
            refused.Message);
    }

    [Fact]
    public async Task Readonly_vault_refuses_source()
    {
        var (user, store) = await NewAsync();
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Wikipedia", readOnly = true }))
        {
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => store.TryCreateAsync(Note("/Wikipedia/Schiller.md", "Schiller\n", Source, Schiller("Schiller\n")), Ct));

        Assert.Equal(Refusals.Protected, refused.Code);
    }

    [Fact]
    public async Task Source_dropped_outside_mount_vault()
    {
        var (_, store) = await NewAsync(kind: null);

        Assert.True(await store.TryCreateAsync(Note("/Wikipedia/Schiller.md", "Schiller\n", Source, Schiller("Schiller\n")), Ct));
        var note = (await store.GetAsync(P("/Wikipedia/Schiller.md"), Ct))!;
        Assert.Null(note.Source);

        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (note, Next(note, "Mein Schiller\n", Session, Schiller())) } }, Source));
        Assert.Null((await store.GetAsync(note.Path, Ct))!.Source);
    }
}
