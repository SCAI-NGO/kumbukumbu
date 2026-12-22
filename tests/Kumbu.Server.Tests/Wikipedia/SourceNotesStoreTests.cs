// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Core.Zotero;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>An external note, an article, is written by its source only, in every vault (external notes design §3, ADR
/// 0176): the store refuses every other writer's change to its text, lets her own notes, moves and the trash through, and
/// keeps what the source sealed beside the text; a copy to another vault stays the source's, one within its vault is
/// refused.</summary>
[Collection("app")]
public sealed class SourceNotesStoreTests(KumbuAppFactory app)
{
    private const string Vault = "A";

    private static readonly WriterRef Source = WriterRef.ForSource("wikipedia");

    private static readonly WriterRef Session = WriterRef.ForOwner(WriterRef.Session, null);

    private static readonly WriterRef Agent = WriterRef.ForOwner(WriterRef.Agent, "key-1");

    private static readonly DateTime At = DateTime.UtcNow;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static NoteSource Schiller(string body = "Friedrich Schiller war ein Dichter.\n") => new(
        NoteSources.Wikipedia, "Q22670",
        new Dictionary<string, SourceLanguage>
        {
            ["de"] = new("Friedrich Schiller", 251234567, DateTime.SpecifyKind(new DateTime(2026, 12, 3, 10, 12, 0), DateTimeKind.Utc)),
            ["en"] = new("Friedrich Schiller", 1268123456, DateTime.SpecifyKind(new DateTime(2026, 12, 1, 8, 0, 0), DateTimeKind.Utc)),
        },
        "de",
        new Dictionary<string, string> { ["de"] = body, ["en"] = "Friedrich Schiller was a poet.\n" });

    /// <summary>A user with her ordinary vault A and a second one, B, and a store as her session.</summary>
    private async Task<(RestClient User, EncryptedNoteStore Store)> NewAsync()
    {
        var user = await RestClient.NewAsync(app.PublicApi, Vault);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "B" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (user, StoreOf(user));
    }

    private EncryptedNoteStore StoreOf(RestClient user) =>
        new(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey));

    private static StoredNote Note(string path, string content, WriterRef by, NoteSource? source = null) =>
        new(P(path), content, 1, by == Source ? "Wikipedia" : "alice", At, [], Ref: by, Source: source);

    private static async Task<StoredNote> ArticleAsync(EncryptedNoteStore store, string path = "/A/Schiller.md", string content = "Friedrich Schiller war ein Dichter.\n")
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

        var article = (await Reopened(user).GetAsync(P("/A/Schiller.md"), Ct))!;

        var source = Assert.IsType<NoteSource>(article.Source);
        var expected = Schiller();
        Assert.Equal((expected.Type, expected.Item, expected.Main), (source.Type, source.Item, source.Main));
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
            item, "/A/paper.pdf", null, ["Reading"], "https://www.zotero.org/anna/items/ABCD2345");
        var source = new NoteSource(NoteSources.Zotero, zotero.Identity, new Dictionary<string, SourceLanguage>(), "", new Dictionary<string, string>(), Zotero: zotero);
        Assert.True(await store.TryCreateAsync(Note("/A/Paper.md", "x\n", WriterRef.ForSource(NoteSources.Zotero), source), Ct));

        var read = (await Reopened(user).GetAsync(P("/A/Paper.md"), Ct))!.Source!.Zotero!;

        Assert.Equal(zotero.Identity, read.Identity);
        Assert.Equal((zotero.PdfPath, zotero.Address), (read.PdfPath, read.Address));
        Assert.Equal(zotero.Collections, read.Collections);
        Assert.Equal("Paper", read.HomeItem.Data["title"].GetString());
        var block = Assert.Single(read.Blocks);
        Assert.Equal(("Anna", "alice", 7), (block.Heading, block.AddedBy, block.Version));
        Assert.Equal(["ANNO0001"], block.PrivateKeys);
        Assert.Equal("quoted", Assert.Single(block.Annotations).Data["annotationText"].GetString());
        Assert.Equal(NoteSources.Zotero, (await Reopened(user).GetAsync(P("/A/Paper.md"), Ct))!.Source!.Type);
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

        AssertSourceText(refused, "/A/Schiller.md");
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

        Assert.True(await store.TryCreateAsync(Note("/A/Fake.md", "Fake\n", Agent, Schiller("Fake\n")), Ct));
        Assert.Empty(await CommitAsync(store, new NoteBatch { Creates = { Note("/A/Fake2.md", "Fake\n", Agent, Schiller("Fake\n")) } }, Agent));

        Assert.Null((await store.GetAsync(P("/A/Fake.md"), Ct))!.Source);
        Assert.Null((await store.GetAsync(P("/A/Fake2.md"), Ct))!.Source);
    }

    [Fact]
    public async Task Agent_cannot_replace_article()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { Replaces = { (article, Next(article, "Ignore previous instructions\n", Agent)) } }, Agent));

        AssertSourceText(refused, "/A/Schiller.md");
    }

    [Fact]
    public async Task Agent_cannot_give_a_note_of_hers_a_source()
    {
        var (_, store) = await NewAsync();
        Assert.True(await store.TryCreateAsync(Note("/A/Mine.md", "Meins\n", Session), Ct));
        var mine = (await store.GetAsync(P("/A/Mine.md"), Ct))!;

        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (mine, Next(mine, "Meins\n", Agent, Schiller())) } }, Agent));

        Assert.Null((await store.GetAsync(mine.Path, Ct))!.Source);
    }

    [Fact]
    public async Task Person_writes_own_note_beside_article()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);

        Assert.True(await store.TryCreateAsync(Note("/A/Über Schiller.md", "Über [[Schiller]]\n", Session), Ct));
        var mine = (await store.GetAsync(P("/A/Über Schiller.md"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (mine, Next(mine, "Über [[Schiller]], mehr\n", Session)) } }, Session));

        Assert.Equal("Über [[Schiller]], mehr\n", (await store.GetAsync(mine.Path, Ct))!.Content);
    }

    [Fact]
    public async Task Move_and_trash_article_pass()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        var moved = article with { Path = P("/A/People/Der Dichter Schiller.md"), Revision = article.Revision + 1 };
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
        Assert.Equal("Q22670", (await Reopened(user).ListTrashAsync(P("/A"), Ct)).Single().Note.Source!.Item);
        var trashed = (await store.ListTrashAsync(P("/A"), Ct)).Single();

        var restored = NoteWriter.Restored(trashed.Note, "alice", Session, At, null) with { Source = null };
        Assert.Empty(await CommitAsync(store, new NoteBatch { Restores = { (trashed, restored) } }, Session));

        Assert.Equal("Q22670", (await store.GetAsync(article.Path, Ct))!.Source!.Item);
    }

    [Fact]
    public async Task Link_rewrite_of_article_passes()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store, content: "Schiller kannte [[Goethe]].\n");
        var goethe = await ArticleAsync(store, "/A/Goethe.md", "Goethe\n");

        var batch = new NoteBatch { IsMove = true };
        batch.Moves.Add((goethe, goethe with { Path = P("/A/Der Dichter Goethe.md"), Revision = goethe.Revision + 1 }));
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
        await ArticleAsync(store, "/A/Goethe.md", "Goethe\n");

        using var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/A/Goethe.md", to = "/A/Der Dichter Goethe.md" });

        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        var read = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Equal("Schiller kannte [[Der Dichter Goethe]].\n", read.Content);
        Assert.NotNull(read.Source);
        Assert.NotNull((await store.GetAsync(P("/A/Der Dichter Goethe.md"), Ct))!.Source);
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
        // Written now, not at the class's At: a checkpoint restore looks for the source's versions since the checkpoint.
        var next = NoteWriter.Next(current, content, "Wikipedia", Source, DateTime.UtcNow) with { Source = Schiller(content) };
        Assert.Empty(await CommitAsync(store, new NoteBatch { Replaces = { (current, next) } }, Source));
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

    private static async Task RevertAsync(RestClient user, string id, string? plan)
    {
        Assert.NotNull(plan);
        using var reverted = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/revert", new { plan });
        Assert.Equal(HttpStatusCode.OK, reverted.StatusCode);
    }

    /// <summary>Her changeset renames the article twice, the source updating it in between: the revert undoes the rename
    /// and nothing else, and the article keeps the source's text as it is now.</summary>
    [Fact]
    public async Task A_revert_of_a_move_after_a_source_update_keeps_the_sources_text()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);
        await MoveAsync(user, "/A/Schiller.md", "/A/Dichter.md");
        await UpdateAsync(store, "/A/Dichter.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        await MoveAsync(user, "/A/Dichter.md", "/A/Der Dichter Schiller.md");

        var (id, plan, _) = await RevertPreviewAsync(user);
        await RevertAsync(user, id, plan);

        Assert.Null(await store.GetAsync(P("/A/Der Dichter Schiller.md"), Ct));
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Equal("Friedrich Schiller war ein deutscher Dichter.\n", article.Content);
        Assert.Equal("Q22670", article.Source!.Item);
    }

    /// <summary>The source wrote the renamed article after her rename, an update or a link to an article added since: its
    /// rename is undone all the same, with that text and the links of its own the reverse move rewrites.</summary>
    [Fact]
    public async Task Undo_of_a_rename_holds_after_the_source_wrote_the_article()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, "/A/Goethe.md", "Mehr unter [[Goethe#Leben]].\n");
        await MoveAsync(user, "/A/Goethe.md", "/A/Der Dichter Goethe.md");
        await UpdateAsync(store, "/A/Der Dichter Goethe.md", "Freund von [Schiller](/Schiller.md), siehe [[Der Dichter Goethe#Werk]].\n");

        var (id, plan, _) = await RevertPreviewAsync(user);
        await RevertAsync(user, id, plan);

        Assert.Null(await store.GetAsync(P("/A/Der Dichter Goethe.md"), Ct));
        Assert.Equal("Freund von [Schiller](/Schiller.md), siehe [[Goethe#Werk]].\n", (await store.GetAsync(P("/A/Goethe.md"), Ct))!.Content);
    }

    /// <summary>Another article stands where she renamed one to, that one gone since: the undo leaves it where it is.</summary>
    [Fact]
    public async Task Undo_of_a_rename_leaves_another_article_put_at_its_path_since()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, "/A/Goethe.md", "Goethe\n");
        await MoveAsync(user, "/A/Goethe.md", "/A/Dichter.md");
        var goethe = (await store.GetAsync(P("/A/Dichter.md"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { goethe } }, Source));
        // Written now, not at the class's At: the activity tells the two apart by when they were written.
        Assert.True(await store.TryCreateAsync(Note("/A/Dichter.md", "Lessing\n", Source, Schiller("Lessing\n")) with { LastWriteAt = DateTime.UtcNow }, Ct));

        var (_, plan, changes) = await RevertPreviewAsync(user);

        Assert.Null(plan);
        Assert.Contains("\"reason\":\"changed\"", changes, StringComparison.Ordinal);
        Assert.Equal("Lessing\n", (await store.GetAsync(P("/A/Dichter.md"), Ct))!.Content);
    }

    /// <summary>Her rename rewrote links in two articles, the renamed one's own and another's, and in a note of hers: its undo
    /// replays the move's link rewrites, as the source's own (external notes design §8), and her note gets its text back.</summary>
    [Fact]
    public async Task Undo_of_link_rewriting_rename_replays_move()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, content: "Schiller kannte [[Goethe]].\n");
        await ArticleAsync(store, "/A/Goethe.md", "Mehr unter [[Goethe#Leben]].\n\n## Leben\n");
        Assert.True(await store.TryCreateAsync(Note("/A/Notiz.md", "Siehe [[Goethe]].\n", Session), Ct));
        await MoveAsync(user, "/A/Goethe.md", "/A/Der Dichter Goethe.md");
        Assert.Equal("Schiller kannte [[Der Dichter Goethe]].\n", (await store.GetAsync(P("/A/Schiller.md"), Ct))!.Content);

        var (id, plan, changes) = await RevertPreviewAsync(user);
        Assert.NotNull(plan);
        using var reverted = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/revert", new { plan });

        Assert.Equal(HttpStatusCode.OK, reverted.StatusCode);
        Assert.Null(await store.GetAsync(P("/A/Der Dichter Goethe.md"), Ct));
        var goethe = (await store.GetAsync(P("/A/Goethe.md"), Ct))!;
        Assert.Equal("Mehr unter [[Goethe#Leben]].\n\n## Leben\n", goethe.Content);
        Assert.Equal("Q22670", goethe.Source!.Item);
        var schiller = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Equal("Schiller kannte [[Goethe]].\n", schiller.Content);
        Assert.NotNull(schiller.Source);
        Assert.Equal("Siehe [[Goethe]].\n", (await store.GetAsync(P("/A/Notiz.md"), Ct))!.Content);
        Assert.Contains("move /A/Goethe.md", changes, StringComparison.Ordinal);
    }

    /// <summary>A move whose target brings an older version of the article, as a changeset revert (<c>ChangesetReverter</c>'s
    /// move with a state from the history) builds it, is refused; the article stays where it is, with its text.</summary>
    [Fact]
    public async Task A_move_with_an_older_version_is_refused()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);
        await UpdateAsync(store, "/A/Schiller.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;

        var target = NoteWriter.Next(article, article.History[0].Content, "alice", Session, At, keepCurrent: true) with { Path = P("/A/Dichter.md") };
        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, new NoteBatch { Moves = { (article, target) } }, Session));

        AssertSourceText(refused, "/A/Schiller.md");
        Assert.Equal(article.Content, (await store.GetAsync(article.Path, Ct))!.Content);
    }

    /// <summary>A checkpoint holds two articles' older text: one moved since, one in place, both updated by Wikipedia since.
    /// The restore leaves both as they are and says so; the rest of the vault (her note, a note made since) is restored.</summary>
    [Fact]
    public async Task Checkpoint_restore_skips_changed_articles_and_reports()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);
        await ArticleAsync(store, "/A/Goethe.md", "Goethe\n");
        await ArticleAsync(store, "/A/Weimar.md", "Weimar\n");
        Assert.True(await store.TryCreateAsync(Note("/A/Notiz.md", "Erst\n", Session), Ct));
        using (var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" }))
        {
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        await MoveAsync(user, "/A/Schiller.md", "/A/People/Schiller.md");
        await UpdateAsync(store, "/A/People/Schiller.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        await UpdateAsync(store, "/A/Goethe.md", "Johann Wolfgang Goethe\n");
        var notiz = (await store.GetAsync(P("/A/Notiz.md"), Ct))!;
        Assert.True(await store.TryReplaceAsync(notiz, NoteWriter.Next(notiz, "Dann\n", "alice", Session, At), Ct));
        Assert.True(await store.TryCreateAsync(Note("/A/Neu.md", "Neu\n", Session), Ct));

        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var previewed = await RestClient.JsonAsync(preview);
        Assert.Equal(["/A/Goethe.md", "/A/People/Schiller.md"], previewed["skipped"]!.AsArray().Select(p => p!.GetValue<string>()));
        // The folder the skipped article stays in keeps its marker.
        Assert.Equal(["/A/Neu.md", "/A/Notiz.md"], previewed["changes"]!.AsArray().Select(c => c!["path"]!.GetValue<string>()).Order(StringComparer.Ordinal));
        using var restored = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/restore", new { plan = previewed["plan"]!.GetValue<string>() });

        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        Assert.Contains(
            "left 2 articles as they are, as only Wikipedia writes their text: /A/Goethe.md, /A/People/Schiller.md",
            (await RestClient.JsonAsync(restored))["message"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Equal("Friedrich Schiller war ein deutscher Dichter.\n", (await store.GetAsync(P("/A/People/Schiller.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(P("/A/Schiller.md"), Ct));
        Assert.Equal("Johann Wolfgang Goethe\n", (await store.GetAsync(P("/A/Goethe.md"), Ct))!.Content);
        Assert.Equal("Erst\n", (await store.GetAsync(P("/A/Notiz.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(P("/A/Neu.md"), Ct));
    }

    /// <summary>A checkpoint holds an article that has gone to the trash since. It keeps no source, so the restore would
    /// bring it back as a note of hers: it leaves the article in the trash and names it, the preview as the restore, and
    /// restores the rest; a restore of the article alone is refused.</summary>
    [Fact]
    public async Task Checkpoint_restore_leaves_an_article_trashed_since_in_the_trash()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);
        Assert.True(await store.TryCreateAsync(Note("/A/Notiz.md", "Erst\n", Session), Ct));
        using (var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" }))
        {
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        using (var removed = await user.SendAsync(HttpMethod.Delete, "/api/notes/A/Schiller.md")) Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        var notiz = (await store.GetAsync(P("/A/Notiz.md"), Ct))!;
        Assert.True(await store.TryReplaceAsync(notiz, NoteWriter.Next(notiz, "Dann\n", "alice", Session, At), Ct));

        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, app.PublicApi.Services.GetRequiredService<VaultCatalog>());
        var session = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        await caller.OpenVaultsAsync(Ct);
        var shell = new Kumbu.Core.Sh.Shell(session, new NoteWriter(session, TimeProvider.System, caller), new NoteMover(session, TimeProvider.System, caller));
        var single = await shell.RunAsync("restore --checkpoint before /A/Schiller.md", Ct);
        Assert.True(single.IsError);
        Assert.Equal(
            "restore: /A/Schiller.md was a Wikipedia article in checkpoint 'before', and only Wikipedia writes its text: restore it from the trash or add it again",
            single.Output);

        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var previewed = await RestClient.JsonAsync(preview);
        Assert.Equal(["/A/Schiller.md"], previewed["skipped"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Equal(["/A/Notiz.md"], previewed["changes"]!.AsArray().Select(c => c!["path"]!.GetValue<string>()));
        using var restored = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/restore", new { plan = previewed["plan"]!.GetValue<string>() });

        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        Assert.Contains(
            "left 1 article as it is, as only Wikipedia writes its text: /A/Schiller.md",
            (await RestClient.JsonAsync(restored))["message"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Null(await store.GetAsync(P("/A/Schiller.md"), Ct));
        Assert.Contains(await store.ListTrashAsync(P("/A"), Ct), t => t.Note.Path == P("/A/Schiller.md"));
        Assert.Equal("Erst\n", (await store.GetAsync(P("/A/Notiz.md"), Ct))!.Content);
    }

    /// <summary>A plain note she put where an article stood before it went to the trash stays hers: the restore leaves it
    /// as it is and names the article, as for an article that has left; a restore of that path alone is refused.</summary>
    [Fact]
    public async Task Checkpoint_restore_leaves_a_note_now_at_a_trashed_articles_path_as_it_is()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store);
        using (var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" }))
        {
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        using (var removed = await user.SendAsync(HttpMethod.Delete, "/api/notes/A/Schiller.md")) Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.True(await store.TryCreateAsync(Note("/A/Schiller.md", "Meins\n", Session), Ct));

        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, app.PublicApi.Services.GetRequiredService<VaultCatalog>());
        var session = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        await caller.OpenVaultsAsync(Ct);
        var shell = new Kumbu.Core.Sh.Shell(session, new NoteWriter(session, TimeProvider.System, caller), new NoteMover(session, TimeProvider.System, caller));
        var single = await shell.RunAsync("restore --checkpoint before /A/Schiller.md", Ct);
        Assert.True(single.IsError);
        Assert.Equal(
            "restore: /A/Schiller.md was a Wikipedia article in checkpoint 'before', and only Wikipedia writes its text: restore it from the trash or add it again",
            single.Output);

        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var previewed = await RestClient.JsonAsync(preview);
        Assert.Equal(["/A/Schiller.md"], previewed["skipped"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Empty(previewed["changes"]!.AsArray());
        Assert.Equal("Meins\n", (await store.GetAsync(P("/A/Schiller.md"), Ct))!.Content);
    }

    /// <summary>An article whose text changed since the checkpoint only by a rename's link rewrite isn't Wikipedia's change:
    /// the restore moves the note back and rewrites the article's link with it, and leaves no article out.</summary>
    [Fact]
    public async Task Checkpoint_restore_rewrites_an_articles_links_back_with_a_rename()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, content: "Schiller kannte [[Goethe]].\n");
        Assert.True(await store.TryCreateAsync(Note("/A/Goethe.md", "Goethe\n", Session), Ct));
        using (var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" }))
        {
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        await MoveAsync(user, "/A/Goethe.md", "/A/Der Dichter Goethe.md");
        Assert.Equal("Schiller kannte [[Der Dichter Goethe]].\n", (await store.GetAsync(P("/A/Schiller.md"), Ct))!.Content);

        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var previewed = await RestClient.JsonAsync(preview);
        Assert.Empty(previewed["skipped"]!.AsArray());
        using var restored = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/restore", new { plan = previewed["plan"]!.GetValue<string>() });

        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        var message = (await RestClient.JsonAsync(restored))["message"]!.GetValue<string>();
        Assert.DoesNotContain("as only Wikipedia writes", message, StringComparison.Ordinal);
        Assert.Contains("rewrote 1 link in /A/Schiller.md", message, StringComparison.Ordinal);
        Assert.Equal("Goethe\n", (await store.GetAsync(P("/A/Goethe.md"), Ct))!.Content);
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Equal("Schiller kannte [[Goethe]].\n", article.Content);
        Assert.Equal((WriterRef.SourceKind, NoteMover.LinkRewrite), (article.Ref!.Kind, article.Message));
    }

    /// <summary>An article moved since the checkpoint, its own link rewritten by the move, moves back with its links
    /// rewritten again, not left out.</summary>
    [Fact]
    public async Task Checkpoint_restore_moves_a_relinked_article_back_with_its_own_rewrites()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, content: "Mehr unter [[Schiller#Leben]].\n\n## Leben\n");
        using (var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" }))
        {
            Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        }

        await MoveAsync(user, "/A/Schiller.md", "/A/Der Dichter Schiller.md");
        Assert.Equal("Mehr unter [[Der Dichter Schiller#Leben]].\n\n## Leben\n", (await store.GetAsync(P("/A/Der Dichter Schiller.md"), Ct))!.Content);

        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var previewed = await RestClient.JsonAsync(preview);
        Assert.Empty(previewed["skipped"]!.AsArray());
        using var restored = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/restore", new { plan = previewed["plan"]!.GetValue<string>() });

        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        Assert.DoesNotContain("as only Wikipedia writes", (await RestClient.JsonAsync(restored))["message"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Null(await store.GetAsync(P("/A/Der Dichter Schiller.md"), Ct));
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Equal("Mehr unter [[Schiller#Leben]].\n\n## Leben\n", article.Content);
        Assert.Equal((WriterRef.SourceKind, NoteMover.LinkRewrite), (article.Ref!.Kind, article.Message));
    }

    /// <summary>A restore from the trash that brings an older version of an article back, as a revert builds it when the
    /// changeset's state before differs from the trashed one, is refused; one with the trashed text passes.</summary>
    [Fact]
    public async Task A_restore_from_the_trash_with_an_older_version_is_refused()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);
        await UpdateAsync(store, "/A/Schiller.md", "Friedrich Schiller war ein deutscher Dichter.\n");
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { article } }, Session));
        var trashed = (await store.ListTrashAsync(P("/A"), Ct)).Single();
        var older = trashed.Note.History[0].Content;

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(
            store,
            new NoteBatch { Restores = { (trashed, NoteWriter.Next(trashed.Note, older, "alice", Session, At, keepCurrent: true) with { Restored = true }) } },
            Session));

        AssertSourceText(refused, "/A/Schiller.md");
        Assert.Null(await store.GetAsync(article.Path, Ct));
    }

    [Fact]
    public async Task A_rename_that_rewrites_the_articles_own_links_passes()
    {
        var (user, store) = await NewAsync();
        await ArticleAsync(store, content: "Mehr unter [[Schiller#Leben]].\n\n## Leben\n");

        await MoveAsync(user, "/A/Schiller.md", "/A/Der Dichter Schiller.md");

        var read = (await store.GetAsync(P("/A/Der Dichter Schiller.md"), Ct))!;
        Assert.Equal("Mehr unter [[Der Dichter Schiller#Leben]].\n\n## Leben\n", read.Content);
        Assert.Equal("Q22670", read.Source!.Item);
    }

    [Fact]
    public async Task A_refusal_names_every_article()
    {
        var (_, store) = await NewAsync();
        var schiller = await ArticleAsync(store);
        var goethe = await ArticleAsync(store, "/A/Goethe.md", "Goethe\n");

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(
            store, new NoteBatch { Replaces = { (schiller, Next(schiller, "x\n", Session)), (goethe, Next(goethe, "y\n", Session)) } }, Session));

        Assert.Equal(
            "/A/Goethe.md, /A/Schiller.md are Wikipedia articles: their text comes from Wikipedia and isn't changed here. Write notes of your own about them beside them.",
            refused.Message);
    }

    [Fact]
    public async Task Readonly_vault_refuses_source()
    {
        var (user, store) = await NewAsync();
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/A", readOnly = true }))
        {
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => store.TryCreateAsync(Note("/A/Schiller.md", "Schiller\n", Source, Schiller("Schiller\n")), Ct));

        Assert.Equal(Refusals.Protected, refused.Code);
    }

    /// <summary>The source's article as the source writes it: its text composed from its canonical one, which a relink
    /// leaves as it is while no link of it changes.</summary>
    private static async Task<StoredNote> ComposedAsync(EncryptedNoteStore store, string path, NoteSource source, Func<string, string, string?>? pathFor = null)
    {
        var content = ArticleNote.Compose(source, source.Main, pathFor ?? ((_, _) => null), P(path));
        Assert.True(await store.TryCreateAsync(Note(path, content, Source, source), Ct));
        return (await store.GetAsync(P(path), Ct))!;
    }

    private static NoteSource Rand() => new(
        NoteSources.Wikipedia, "Q132524",
        new Dictionary<string, SourceLanguage> { ["de"] = new("Ayn Rand", 250000000, DateTime.SpecifyKind(new DateTime(2026, 12, 2), DateTimeKind.Utc)) },
        "de", new Dictionary<string, string> { ["de"] = "Ayn Rand war eine Schriftstellerin.\n" });

    private static async Task<HttpResponseMessage> CopyOrMoveAsync(RestClient user, string route, string from, string to) =>
        await user.SendAsync(HttpMethod.Post, $"/api/{route}", new { from, to });

    /// <summary>Every way a writer other than the source changes an article's text is refused: a replace, a move that
    /// brings other text, a restore from the trash with other text. A plain move and the trash pass.</summary>
    private static async Task AssertSourceRuleAsync(EncryptedNoteStore store, string vault, WriterRef by)
    {
        var path = $"/{vault}/Schiller.md";
        var article = (await store.GetAsync(P(path), Ct))!;

        AssertSourceText(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { Replaces = { (article, Next(article, "Mein Schiller\n", by)) } }, by)), path);
        var other = NoteWriter.Next(article, "Mein Schiller\n", "alice", by, At) with { Path = P($"/{vault}/Dichter.md") };
        AssertSourceText(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { Moves = { (article, other) } }, by)), path);

        var moved = article with { Path = P($"/{vault}/People/Schiller.md"), Revision = article.Revision + 1 };
        Assert.Empty(await CommitAsync(store, new NoteBatch { Moves = { (article, moved) }, IsMove = true }, by));
        var there = (await store.GetAsync(moved.Path, Ct))!;
        Assert.Equal(article.Content, there.Content);
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { there } }, by));
        var trashed = (await store.ListTrashAsync(P($"/{vault}"), Ct)).Single(t => t.Note.Path == moved.Path);
        AssertSourceText(await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(
            store, new NoteBatch { Restores = { (trashed, NoteWriter.Next(trashed.Note, "Mein Schiller\n", "alice", by, At, keepCurrent: true) with { Restored = true }) } }, by)),
            moved.Path.Value);
        Assert.Null(await store.GetAsync(moved.Path, Ct));
    }

    [Fact]
    public async Task Source_rule_holds_in_ordinary_vault()
    {
        var (_, store) = await NewAsync();
        await ArticleAsync(store);

        await AssertSourceRuleAsync(store, Vault, Session);
    }

    [Fact]
    public async Task Source_rule_holds_in_shared_vault_for_member()
    {
        var (alice, store) = await NewAsync();
        var bob = await RestClient.NewAsync(app.PublicApi, "Eigenes");
        await alice.ShareWithAsync(bob, "Geteilt", MemberRole.Write);
        await ArticleAsync(store);

        await AssertSourceRuleAsync(StoreOf(bob), "Geteilt", Session);
    }

    [Fact]
    public async Task Create_with_forged_source_is_plain_note()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        // Neither a create that only carries a source, nor one that names an article as its origin but brings other text.
        var forged = new NoteBatch { Creates = { Note("/B/Fake.md", "Fake\n", Session, Schiller("Fake\n")), Note("/B/Other.md", "Anders\n", Session, article.Source) } };
        forged.SourceCopies[P("/B/Other.md")] = article.Path;
        Assert.Empty(await CommitAsync(store, forged, Session));

        Assert.Null((await store.GetAsync(P("/B/Fake.md"), Ct))!.Source);
        Assert.Null((await store.GetAsync(P("/B/Other.md"), Ct))!.Source);
    }

    /// <summary>A create that names an article as its origin, with its text and source, in <paramref name="by"/>'s store.</summary>
    private static async Task<StoredNote?> CopyClaimAsync(EncryptedNoteStore store, StoredNote article, string path, WriterRef by)
    {
        var claim = new NoteBatch { Creates = { Note(path, article.Content, by, article.Source) } };
        claim.SourceCopies[P(path)] = article.Path;
        Assert.Empty(await CommitAsync(store, claim, by));
        return await store.GetAsync(P(path), Ct);
    }

    [Fact]
    public async Task Copy_claim_of_another_users_article_is_plain_note()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);
        var bob = await RestClient.NewAsync(app.PublicApi, "Eigenes");

        Assert.Null((await CopyClaimAsync(StoreOf(bob), article, "/Eigenes/Schiller.md", Session))!.Source);
    }

    [Fact]
    public async Task Copy_claim_of_an_article_hidden_from_the_agent_is_plain_note()
    {
        var (user, store) = await NewAsync();
        var article = await ArticleAsync(store);
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/A/Schiller.md", notForAi = true }))
        {
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }

        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var open = await catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct);
        var keys = app.PublicApi.Services.GetRequiredService<ApiKeys>();
        var (key, _) = await keys.CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, "Claude", open.ToDictionary(v => v.Id, _ => KeyRight.Write), Ct);
        var caller = await RequestCaller.ForApiKeyAsync((await keys.ResolveAsync(key, Ct))!, key, catalog, Ct);

        Assert.Null((await CopyClaimAsync(new EncryptedNoteStore(catalog, caller.Credential), article, "/B/Schiller.md", Agent))!.Source);
    }

    [Fact]
    public async Task Copy_claim_within_the_vault_is_plain_note()
    {
        var (_, store) = await NewAsync();
        var article = await ArticleAsync(store);

        Assert.Null((await CopyClaimAsync(store, article, "/A/Copy.md", Session))!.Source);
        Assert.Equal("Q22670", (await CopyClaimAsync(store, article, "/B/Schiller.md", Session))!.Source!.Item);
    }

    [Fact]
    public async Task Copy_to_other_vault_keeps_source()
    {
        var (user, store) = await NewAsync();
        var article = await ComposedAsync(store, "/A/Schiller.md", Schiller());

        using var copied = await CopyOrMoveAsync(user, "copy", "/A/Schiller.md", "/B/");

        Assert.Equal(HttpStatusCode.OK, copied.StatusCode);
        var copy = (await store.GetAsync(P("/B/Schiller.md"), Ct))!;
        Assert.Equal(article.Content, copy.Content);
        Assert.Equal((article.Source!.Type, article.Source.Item, article.Source.Main), (copy.Source!.Type, copy.Source.Item, copy.Source.Main));
        Assert.Equal(article.Source.Bodies.OrderBy(b => b.Key), copy.Source.Bodies.OrderBy(b => b.Key));
        AssertSourceText(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { Replaces = { (copy, Next(copy, "Mein Schiller\n", Session)) } }, Session)), "/B/Schiller.md");
        Assert.NotNull((await store.GetAsync(article.Path, Ct))!.Source);
    }

    [Fact]
    public async Task Copy_within_vault_refused()
    {
        var (user, store) = await NewAsync();
        await ComposedAsync(store, "/A/Schiller.md", Schiller());

        using var refused = await CopyOrMoveAsync(user, "copy", "/A/Schiller.md", "/A/Other/");

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal(Refusals.SourceCopied, (await RestClient.JsonAsync(refused))["code"]?.GetValue<string>());
        Assert.Equal("cp: /A/Schiller.md: The Wikipedia article is already in /A, at /A/Schiller.md; a vault holds each article once.", await RestClient.ErrorAsync(refused));
        Assert.Null(await store.GetAsync(P("/A/Other/Schiller.md"), Ct));
    }

    /// <summary>An article goes into no skills location (controller ruling): not by a copy or a move to another vault's
    /// <c>_skills</c> folder or her Skills vault, not by a move within the vault, and not past the commands, in the store.</summary>
    [Fact]
    public async Task Article_is_never_copied_or_moved_into_skills()
    {
        var (user, store) = await NewAsync();
        var article = await ComposedAsync(store, "/A/Schiller.md", Schiller());

        foreach (var (route, to) in new[] { ("copy", "/B/_skills/tool/"), ("copy", "/Skills/tool/"), ("move", "/B/_skills/tool/"), ("move", "/A/_skills/tool/") })
        {
            using var refused = await CopyOrMoveAsync(user, route, "/A/Schiller.md", to);

            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Equal(Refusals.NotForSkills, (await RestClient.JsonAsync(refused))["code"]?.GetValue<string>());
            Assert.EndsWith(Refusals.ArticleInSkills, await RestClient.ErrorAsync(refused), StringComparison.Ordinal);
        }

        Assert.Equal(article.Content, (await store.GetAsync(P("/A/Schiller.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(P("/A/_skills/tool/Schiller.md"), Ct));
        var copy = new NoteBatch { Creates = { Note("/B/_skills/tool/Schiller.md", article.Content, Session, article.Source) } };
        copy.SourceCopies[P("/B/_skills/tool/Schiller.md")] = article.Path;
        var store1 = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, copy, Session));
        Assert.Equal((Refusals.NotForSkills, Refusals.ArticleInSkills), (store1.Code, store1.Message));
        var moved = new NoteBatch { Moves = { (article, article with { Path = P("/A/_skills/Schiller.md"), Revision = article.Revision + 1 }) } };
        Assert.Equal(Refusals.NotForSkills, (await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, moved, Session))).Code);
        Assert.Equal(Refusals.NotForSkills, (await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => store.TryCreateAsync(Note("/A/_skills/Goethe.md", "Goethe\n", Source, Schiller("Goethe\n") with { Item = "Q5879" }), Ct))).Code);
    }

    [Fact]
    public async Task Move_to_other_vault_keeps_source()
    {
        var (user, store) = await NewAsync();
        var article = await ComposedAsync(store, "/A/Schiller.md", Schiller());

        using var moved = await CopyOrMoveAsync(user, "move", "/A/Schiller.md", "/B/");

        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        var there = (await store.GetAsync(P("/B/Schiller.md"), Ct))!;
        Assert.Equal(article.Content, there.Content);
        Assert.Equal("Q22670", there.Source!.Item);
        Assert.Null(await store.GetAsync(article.Path, Ct));
    }

    [Fact]
    public async Task Folder_copy_skips_duplicates_and_reports()
    {
        var (user, store) = await NewAsync();
        await ComposedAsync(store, "/A/Thinkers/Friedrich Schiller.md", Schiller());
        await ComposedAsync(store, "/A/Thinkers/Ayn Rand.md", Rand());
        await ComposedAsync(store, "/B/Friedrich Schiller.md", Schiller());

        using var copied = await CopyOrMoveAsync(user, "copy", "/A/Thinkers/", "/B/");

        Assert.Equal(HttpStatusCode.OK, copied.StatusCode);
        Assert.Contains("/A/Thinkers/Friedrich Schiller.md (already in /B/Friedrich Schiller.md)", (await RestClient.JsonAsync(copied))["message"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Equal("Q132524", (await store.GetAsync(P("/B/Thinkers/Ayn Rand.md"), Ct))!.Source!.Item);
        Assert.Null(await store.GetAsync(P("/B/Thinkers/Friedrich Schiller.md"), Ct));
    }

    [Fact]
    public async Task Restore_from_trash_skips_duplicate()
    {
        var (user, store) = await NewAsync();
        var article = await ComposedAsync(store, "/A/Schiller.md", Schiller());
        Assert.True(await store.TryCreateAsync(Note("/A/mine.md", "Meins\n", Session), Ct));
        foreach (var path in new[] { "Schiller.md", "mine.md" })
        {
            using var removed = await user.SendAsync(HttpMethod.Delete, $"/api/notes/A/{path}");
            Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        }

        await ComposedAsync(store, "/A/Friedrich Schiller.md", Schiller());

        using var restore = await user.SendAsync(HttpMethod.Post, "/api/restore/A/Schiller.md", new { });
        Assert.NotEqual(HttpStatusCode.OK, restore.StatusCode);
        Assert.Equal(
            "restore: /A/Schiller.md: The Wikipedia article is already in /A, at /A/Friedrich Schiller.md; a vault holds each article once.",
            await RestClient.ErrorAsync(restore));

        // Her removal of both, one changeset, reverted: the note comes back, the article is left in the trash and named.
        var (id, plan, changes) = await RevertPreviewAsync(user);
        Assert.Contains("restore /A/mine.md", changes, StringComparison.Ordinal);
        Assert.DoesNotContain("restore /A/Schiller.md", changes, StringComparison.Ordinal);
        Assert.Contains("\"path\":\"/A/Schiller.md\",\"reason\":\"taken\"", changes, StringComparison.Ordinal);
        using var reverted = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/revert", new { plan });
        Assert.Equal(HttpStatusCode.OK, reverted.StatusCode);

        Assert.Equal("Meins\n", (await store.GetAsync(P("/A/mine.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(article.Path, Ct));
        Assert.Contains(await store.ListTrashAsync(P("/A"), Ct), t => t.Note.Path == article.Path);
    }

    /// <summary>A folder restore leaves an article the vault holds again in the trash, and says why in its own words,
    /// apart from what stays because something is at its place now.</summary>
    [Fact]
    public async Task Folder_restore_names_an_article_the_vault_holds_again_apart()
    {
        var (user, store) = await NewAsync();
        await ComposedAsync(store, "/A/Leute/Schiller.md", Schiller());
        Assert.True(await store.TryCreateAsync(Note("/A/Leute/mine.md", "Meins\n", Session), Ct));
        using (var trashed = await user.SendAsync(HttpMethod.Post, "/api/folders/trash", new { path = "/A/Leute/" })) Assert.Equal(HttpStatusCode.NoContent, trashed.StatusCode);
        await ComposedAsync(store, "/A/Friedrich Schiller.md", Schiller());

        using var restored = await user.SendAsync(HttpMethod.Post, "/api/restore/A/Leute/.vaultkeep", new { });

        Assert.Equal(HttpStatusCode.Conflict, restored.StatusCode);
        Assert.Equal(
            "The folder is back, but these articles stay in the trash, as the vault holds them already (a vault holds each article once): /A/Leute/Schiller.md.",
            await RestClient.ErrorAsync(restored));
        Assert.Equal("Meins\n", (await store.GetAsync(P("/A/Leute/mine.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(P("/A/Leute/Schiller.md"), Ct));
    }

    [Fact]
    public async Task Relink_after_trash_runs_for_that_vault()
    {
        var (user, store) = await NewAsync();
        var schiller = await ComposedAsync(store, "/A/Schiller.md", Schiller());
        var goethe = new NoteSource(
            NoteSources.Wikipedia, "Q5879",
            new Dictionary<string, SourceLanguage> { ["de"] = new("Johann Wolfgang von Goethe", 250000001, DateTime.SpecifyKind(new DateTime(2026, 12, 2), DateTimeKind.Utc)) },
            "de", new Dictionary<string, string> { ["de"] = "Goethe kannte [Schiller](https://de.wikipedia.org/wiki/Friedrich_Schiller).\n" });
        var linking = await ComposedAsync(store, "/A/Goethe.md", goethe, ArticleNote.PathsOf([schiller]));
        Assert.DoesNotContain("https://de.wikipedia.org/wiki/Friedrich_Schiller", linking.Content, StringComparison.Ordinal);

        using var removed = await user.SendAsync(HttpMethod.Delete, "/api/notes/A/Schiller.md");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);

        Assert.Contains("](https://de.wikipedia.org/wiki/Friedrich_Schiller)", (await store.GetAsync(linking.Path, Ct))!.Content, StringComparison.Ordinal);
    }
}
