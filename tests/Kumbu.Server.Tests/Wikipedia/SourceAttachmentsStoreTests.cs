// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Dav;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>An article's pictures are its source's (external note images design, ADR 0200): they lie in
/// <c>{note folder}/.wikipedia/{note name}/</c>, only the source writes them, nobody else creates anything there, and
/// they go wherever their note goes, in the same batch: a rename, a move, a folder's move, a copy to another vault, the
/// archive, the trash and back. Clients that don't show external notes don't see them either.</summary>
[Collection("app")]
public sealed class SourceAttachmentsStoreTests(KumbuAppFactory app)
{
    private const string Vault = "A";

    private const string Picture = "Schiller_1794.jpg";

    private static readonly WriterRef Source = WriterRef.ForSource(NoteSources.Wikipedia);

    private static readonly WriterRef Session = WriterRef.ForOwner(WriterRef.Session, null);

    private static readonly WriterRef Agent = WriterRef.ForOwner(WriterRef.Agent, "key-1");

    private static readonly DateTime At = DateTime.UtcNow;

    private static readonly byte[] Bytes = Encoding.ASCII.GetBytes("not really a JPEG, but the store doesn't look");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>Where <paramref name="note"/>'s picture lies.</summary>
    private static VaultPath PictureOf(string note) => SourceFolders.For(P(note), NoteSources.Wikipedia).Child(Picture);

    /// <summary>An article with one stored picture, embedded in its body.</summary>
    private static NoteSource Article(string title) => new(
        NoteSources.Wikipedia, "Q" + title.Length,
        new Dictionary<string, SourceLanguage> { ["de"] = new(title, 251234567, DateTime.SpecifyKind(new DateTime(2026, 12, 3, 10, 12, 0), DateTimeKind.Utc)) },
        "de",
        new Dictionary<string, string> { ["de"] = $"{title} war ein Dichter.\n\n![{title} 1794](kumbu-source-image:{Picture})\n" },
        new Dictionary<string, SourceImage> { [Picture] = new(Picture, "0123456789abcdef0123456789abcdef01234567", "Anton Graff", "Public domain") });

    /// <summary>The article's text as its source composes it at <paramref name="path"/>: the embed leads into the note's own folder.</summary>
    private static string Composed(NoteSource source, string path) => ArticleNote.Compose(source, "de", (_, _) => null, P(path));

    /// <summary>A user with her vaults A and B, her session's store and a shell on it.</summary>
    private async Task<(RestClient User, EncryptedNoteStore Store, Shell Shell)> NewAsync()
    {
        var user = await RestClient.NewAsync(app.PublicApi, Vault);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "B" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var caller = _caller = Caller(user);
        var store = new EncryptedNoteStore(app.PublicApi.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        return (user, store, new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller)));
    }

    /// <summary>The caller of the shell <see cref="NewAsync"/> made.</summary>
    private RequestCaller? _caller;

    private RequestCaller Caller(RestClient user) =>
        RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, app.PublicApi.Services.GetRequiredService<VaultCatalog>());

    /// <summary>The article at <paramref name="path"/> and its picture, both written by the source.</summary>
    private static async Task<NoteSource> ArticleAsync(EncryptedNoteStore store, string path = "/A/Schiller.md", string title = "Schiller")
    {
        var source = Article(title);
        var note = P(path);
        var state = new AttachmentState("image/jpeg", Bytes.Length, 960, 1200, VersionToken.Of(Bytes), await store.PutBlobAsync(note.Vault!, Bytes, Ct));
        var batch = new NoteBatch
        {
            Creates = { new StoredNote(note, Composed(source, path), 1, "Wikipedia", At, [], Ref: Source, Source: source) },
            AttachmentCreates = { new StoredAttachment(PictureOf(path), state, 1, "Wikipedia", At, [], null, Source, SourceOf: note) },
        };
        Assert.Empty(await store.TryCommitAsync(batch, "Wikipedia", Source, At, Ct));
        return source;
    }

    private static async Task<StoredAttachment> PictureAsync(EncryptedNoteStore store, string note) =>
        (await store.GetAttachmentAsync(PictureOf(note), Ct)) ?? throw new InvalidOperationException($"No picture of {note}");

    private static Task<IReadOnlyList<VaultPath>> CommitAsync(EncryptedNoteStore store, NoteBatch batch, WriterRef by) =>
        store.TryCommitAsync(batch, by == Source ? "Wikipedia" : "alice", by, At, Ct);

    private static void AssertBelongs(VaultReadOnlyException refused, string note)
    {
        Assert.Equal(Refusals.SourceText, refused.Code);
        Assert.Equal($"This picture belongs to {note}: it moves and goes with its note.", refused.Message);
    }

    /// <summary>The picture lies beside the note at <paramref name="note"/>, belongs to it, holds its bytes, and the
    /// article's embed leads to it; nothing is left at <paramref name="gone"/>.</summary>
    private static async Task AssertCarriedAsync(EncryptedNoteStore store, string note, NoteSource source, string? gone = null)
    {
        var picture = await PictureAsync(store, note);
        Assert.Equal(P(note), picture.SourceOf);
        Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, picture.Path, picture.Current, Ct));
        var article = (await store.GetAsync(P(note), Ct))!;
        Assert.NotNull(article.Source);
        Assert.Equal(Composed(source, note), article.Content);
        if (gone is not null) Assert.Null(await store.GetAttachmentAsync(PictureOf(gone), Ct));
    }

    [Fact]
    public async Task Person_write_to_source_folder_refused()
    {
        var (user, store, _) = await NewAsync();
        await ArticleAsync(store);
        var picture = await PictureAsync(store, "/A/Schiller.md");

        var next = AttachmentWriter.Next(picture, picture.Current with { Size = 3, Version = VersionToken.Of("abc"u8) }, "alice", Session, At, null);
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentReplaces = { (picture, next) } }, Session)), "/A/Schiller.md");

        using var put = await user.PutFileAsync(".wikipedia/Schiller/" + Picture, "mine"u8.ToArray(), picture.Version);
        Assert.False(put.IsSuccessStatusCode);
        Assert.Equal(picture.Version, (await PictureAsync(store, "/A/Schiller.md")).Version);
    }

    [Fact]
    public async Task Agent_write_refused()
    {
        var (user, store, _) = await NewAsync();
        await ArticleAsync(store);
        var picture = await PictureAsync(store, "/A/Schiller.md");

        var next = AttachmentWriter.Next(picture, picture.Current with { Size = 3, Version = VersionToken.Of("abc"u8) }, "Claude", Agent, At, null);
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentReplaces = { (picture, next) } }, Agent)), "/A/Schiller.md");

        var key = await user.KeyAsync("Claude", KeyRight.Write);
        var (isError, _) = await user.ShAsync($"rm \"{picture.Path.Value}\"", key);
        Assert.True(isError);
        var (moveError, _) = await user.ShAsync($"mv \"{picture.Path.Value}\" /A/mine.jpg", key);
        Assert.True(moveError);
        Assert.Equal(picture.Version, (await PictureAsync(store, "/A/Schiller.md")).Version);
    }

    [Fact]
    public async Task Picture_move_alone_refused()
    {
        var (_, store, shell) = await NewAsync();
        await ArticleAsync(store);
        var picture = await PictureAsync(store, "/A/Schiller.md");

        var moved = picture with { Path = P("/A/Schiller.jpg"), Revision = picture.Revision + 1, SourceOf = null };
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentMoves = { (picture, moved) }, IsMove = true }, Session)), "/A/Schiller.md");

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => shell.RunAsync($"mv \"{picture.Path.Value}\" /A/Schiller.jpg", Ct)), "/A/Schiller.md");
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => shell.RunAsync("mv /A/.wikipedia/ /A/Pictures/", Ct)), "/A/Schiller.md");
        Assert.NotNull(await store.GetAttachmentAsync(picture.Path, Ct));
        Assert.Null(await store.GetAttachmentAsync(P("/A/Schiller.jpg"), Ct));
    }

    [Fact]
    public async Task Picture_trash_alone_refused()
    {
        var (_, store, shell) = await NewAsync();
        await ArticleAsync(store);
        var picture = await PictureAsync(store, "/A/Schiller.md");

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentTrashes = { picture } }, Session)), "/A/Schiller.md");

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => shell.RunAsync($"rm \"{picture.Path.Value}\"", Ct)), "/A/Schiller.md");
        Assert.NotNull(await store.GetAttachmentAsync(picture.Path, Ct));
    }

    [Fact]
    public async Task Person_cannot_create_dot_source_folder()
    {
        var (user, store, shell) = await NewAsync();
        await ArticleAsync(store);
        var state = new AttachmentState("image/png", Bytes.Length, 1, 1, VersionToken.Of(Bytes), await store.PutBlobAsync(Vault, Bytes, Ct));

        // Not with a note to belong to, nor without one, nor a note there.
        foreach (var file in new[]
        {
            new StoredAttachment(P("/A/.wikipedia/Schiller/mine.png"), state, 1, "alice", At, [], null, Session, SourceOf: P("/A/Schiller.md")),
            new StoredAttachment(P("/A/.wikipedia/Mine/mine.png"), state, 1, "alice", At, [], null, Session),
            new StoredAttachment(P("/A/Work/.zotero/Paper/paper.png"), state, 1, "alice", At, [], null, Session),
        })
        {
            var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, new NoteBatch { AttachmentCreates = { file } }, Session));
            Assert.Equal(Refusals.SourceText, refused.Code);
            Assert.Null(await store.GetAttachmentAsync(file.Path, Ct));
        }

        var note = new StoredNote(P("/A/.wikipedia/Mine.md"), "Mine\n", 1, "alice", At, [], Ref: Session);
        Assert.Equal(Refusals.SourceText, (await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, new NoteBatch { Creates = { note } }, Session))).Code);

        using var put = await user.PutFileAsync(".wikipedia/Mine/mine.png", Bytes);
        Assert.Equal(HttpStatusCode.BadRequest, put.StatusCode);
        Assert.True((await shell.RunAsync("mv /A/Schiller.md /A/.wikipedia/Schiller.md", Ct)).IsError);
        Assert.Equal([PictureOf("/A/Schiller.md")], (await store.ListAttachmentsUnderAsync(P("/A/.wikipedia"), Ct)).Select(a => a.Path));
    }

    [Fact]
    public async Task Note_rename_carries_pictures_in_one_changeset()
    {
        var (_, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);

        var moved = await shell.RunAsync("mv /A/Schiller.md \"/A/Friedrich Schiller.md\"", Ct);

        Assert.False(moved.IsError, moved.Output);
        await AssertCarriedAsync(store, "/A/Friedrich Schiller.md", source, gone: "/A/Schiller.md");
        var note = await store.FindMoveAsync(P("/A/Schiller.md"), Ct);
        var picture = await store.FindMoveAsync(PictureOf("/A/Schiller.md"), Ct);
        Assert.Equal(PictureOf("/A/Friedrich Schiller.md"), picture!.To);
        Assert.Equal(note!.Changeset!.Id, picture.Changeset!.Id);
        // The old folder goes with its last picture: no marker keeps it.
        Assert.Empty(await store.ListAttachmentsUnderAsync(SourceFolders.For(P("/A/Schiller.md"), NoteSources.Wikipedia), Ct));
    }

    [Fact]
    public async Task Note_move_to_folder_carries_pictures()
    {
        var (_, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);
        Assert.False((await shell.RunAsync("mkdir /A/People", Ct)).IsError);

        var moved = await shell.RunAsync("mv /A/Schiller.md /A/People/", Ct);

        Assert.False(moved.IsError, moved.Output);
        await AssertCarriedAsync(store, "/A/People/Schiller.md", source, gone: "/A/Schiller.md");
    }

    [Fact]
    public async Task Folder_move_carries_every_articles_pictures()
    {
        var (_, store, shell) = await NewAsync();
        var schiller = await ArticleAsync(store, "/A/Poets/Schiller.md", "Schiller");
        var goethe = await ArticleAsync(store, "/A/Poets/Goethe.md", "Goethe");

        var moved = await shell.RunAsync("mv /A/Poets/ /A/Dichter/", Ct);
        Assert.False(moved.IsError, moved.Output);
        await AssertCarriedAsync(store, "/A/Dichter/Schiller.md", schiller, gone: "/A/Poets/Schiller.md");
        await AssertCarriedAsync(store, "/A/Dichter/Goethe.md", goethe, gone: "/A/Poets/Goethe.md");

        var copied = await shell.RunAsync("cp /A/Dichter/ /B/", Ct);
        Assert.False(copied.IsError, copied.Output);
        foreach (var note in new[] { "/B/Dichter/Schiller.md", "/B/Dichter/Goethe.md" })
        {
            var picture = await PictureAsync(store, note);
            Assert.Equal(P(note), picture.SourceOf);
            Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, picture.Path, picture.Current, Ct));
        }

        var removed = await new TreeWriter(store, TimeProvider.System, _caller!).RemoveAsync(P("/A/Dichter"), Ct);
        Assert.False(removed.Result.IsError, removed.Result.Output);
        Assert.Empty(await store.ListAttachmentsUnderAsync(P("/A/Dichter"), Ct));

        Assert.False((await shell.RunAsync("restore /A/Dichter/Schiller.md", Ct)).IsError);
        Assert.False((await shell.RunAsync("restore /A/Dichter/Goethe.md", Ct)).IsError);
        await AssertCarriedAsync(store, "/A/Dichter/Schiller.md", schiller);
        await AssertCarriedAsync(store, "/A/Dichter/Goethe.md", goethe);
    }

    [Fact]
    public async Task Copy_to_other_vault_carries_pictures_with_source()
    {
        var (_, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);
        var original = await PictureAsync(store, "/A/Schiller.md");

        var copied = await shell.RunAsync("cp /A/Schiller.md /B/Schiller.md", Ct);

        Assert.False(copied.IsError, copied.Output);
        Assert.Equal(source.Item, (await store.GetAsync(P("/B/Schiller.md"), Ct))!.Source!.Item);
        var picture = await PictureAsync(store, "/B/Schiller.md");
        Assert.Equal(P("/B/Schiller.md"), picture.SourceOf);
        Assert.Equal(original.Version, picture.Version);
        Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, picture.Path, picture.Current, Ct));
        // Nothing brought along beside it as a file of hers.
        Assert.Equal([picture.Path], (await store.ListAttachmentsUnderAsync(P("/B"), Ct)).Where(a => !FolderMarker.Is(a.Path)).Select(a => a.Path));
        await AssertCarriedAsync(store, "/A/Schiller.md", source);
    }

    [Fact]
    public async Task Copy_with_made_up_pictures_refused()
    {
        var (_, store, _) = await NewAsync();
        await ArticleAsync(store);
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        var other = "other bytes"u8.ToArray();
        var state = new AttachmentState("image/jpeg", other.Length, 1, 1, VersionToken.Of(other), await store.PutBlobAsync("B", other, Ct));

        var batch = new NoteBatch
        {
            Creates = { article with { Path = P("/B/Schiller.md"), Ref = Session } },
            AttachmentCreates = { new StoredAttachment(PictureOf("/B/Schiller.md"), state, 1, "alice", At, [], null, Session, SourceOf: P("/B/Schiller.md")) },
        };
        batch.SourceCopies[P("/B/Schiller.md")] = article.Path;

        Assert.Equal(Refusals.SourceText, (await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, batch, Session))).Code);
        Assert.Null(await store.GetAsync(P("/B/Schiller.md"), Ct));
    }

    [Fact]
    public async Task Copy_within_vault_refused_pictures_untouched()
    {
        var (_, store, shell) = await NewAsync();
        await ArticleAsync(store, "/A/Poets/Schiller.md");
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/A/Poets/mine.md"), "Mine\n", 1, "alice", At, [], Ref: Session), Ct));

        Assert.True((await shell.RunAsync("cp /A/Poets/Schiller.md /A/Copy.md", Ct)).IsError);
        var folder = await shell.RunAsync("cp /A/Poets/ /A/More/", Ct);

        Assert.False(folder.IsError, folder.Output);
        Assert.NotNull(await store.GetAsync(P("/A/More/Poets/mine.md"), Ct));
        Assert.Equal([PictureOf("/A/Poets/Schiller.md")], (await store.ListAttachmentsUnderAsync(P("/A"), Ct)).Where(a => SourceFolders.IsWithin(a.Path)).Select(a => a.Path));
        Assert.Equal(P("/A/Poets/Schiller.md"), (await PictureAsync(store, "/A/Poets/Schiller.md")).SourceOf);
    }

    [Fact]
    public async Task Trash_and_restore_carry_pictures()
    {
        var (_, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);

        var removed = await shell.RunAsync("rm /A/Schiller.md", Ct);
        Assert.False(removed.IsError, removed.Output);
        Assert.Null(await store.GetAttachmentAsync(PictureOf("/A/Schiller.md"), Ct));
        Assert.Contains(await store.ListAttachmentTrashAsync(P("/A"), Ct), t => t.Attachment.Path == PictureOf("/A/Schiller.md"));

        var restored = await shell.RunAsync("restore /A/Schiller.md", Ct);
        Assert.False(restored.IsError, restored.Output);
        await AssertCarriedAsync(store, "/A/Schiller.md", source);
        Assert.Empty(await store.ListAttachmentTrashAsync(P("/A"), Ct));
    }

    [Fact]
    public async Task Archive_carries_pictures()
    {
        var (_, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);

        var archived = await shell.RunAsync("archive /A/Schiller.md", Ct);

        Assert.False(archived.IsError, archived.Output);
        var path = Assert.Single(await store.ListNotesUnderAsync(P("/A/_archive"), Ct));
        await AssertCarriedAsync(store, path.Value, source, gone: "/A/Schiller.md");
    }

    [Fact]
    public async Task Note_move_with_picture_elsewhere_refused()
    {
        var (_, store, _) = await NewAsync();
        await ArticleAsync(store);
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        var picture = await PictureAsync(store, "/A/Schiller.md");

        var batch = new NoteBatch { IsMove = true };
        batch.Moves.Add((article, article with { Path = P("/A/People/Schiller.md"), Revision = article.Revision + 1 }));
        batch.AttachmentMoves.Add((picture, picture with { Path = P("/A/People/.wikipedia/Goethe/" + Picture), Revision = picture.Revision + 1 }));

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(store, batch, Session)), "/A/Schiller.md");
        Assert.NotNull(await store.GetAsync(article.Path, Ct));
        Assert.NotNull(await store.GetAttachmentAsync(picture.Path, Ct));
    }

    [Fact]
    public async Task Leftover_picture_under_a_note_of_hers_may_be_trashed()
    {
        var (_, store, _) = await NewAsync();
        await ArticleAsync(store);
        var picture = await PictureAsync(store, "/A/Schiller.md");
        // The source's file stays behind, as an interrupted write could leave it, and a note of hers takes the article's place.
        var article = (await store.GetAsync(P("/A/Schiller.md"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { article } }, Source));
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/A/Schiller.md"), "Mine\n", 1, "alice", At, [], Ref: Session), Ct));

        Assert.Empty(await CommitAsync(store, new NoteBatch { AttachmentTrashes = { picture } }, Session));

        Assert.Null(await store.GetAttachmentAsync(picture.Path, Ct));
    }

    /// <summary>A checkpoint named "before", made now through the API.</summary>
    private static async Task CheckpointAsync(RestClient user)
    {
        using var made = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints", new { name = "before" });
        Assert.Equal(HttpStatusCode.Created, made.StatusCode);
    }

    /// <summary>The restore to "before", previewed and applied: its message.</summary>
    private static async Task<string> RestoreCheckpointAsync(RestClient user)
    {
        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/preview", new { });
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var plan = (await RestClient.JsonAsync(preview))["plan"]!.GetValue<string>();
        using var restored = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/checkpoints/before/restore", new { plan });
        var body = await RestClient.JsonAsync(restored);
        Assert.True(restored.StatusCode == HttpStatusCode.OK, body.ToJsonString());
        return body["message"]!.GetValue<string>();
    }

    /// <summary>Wikipedia changed the article and its pictures since the checkpoint: one added, one replaced, one dropped.
    /// The restore leaves the article and all its pictures as they are, names it, and restores her note.</summary>
    [Fact]
    public async Task Checkpoint_restore_skips_article_whose_pictures_changed()
    {
        var (user, store, _) = await NewAsync();
        var source = await ArticleAsync(store);
        var note = P("/A/Schiller.md");
        var folder = SourceFolders.For(note, NoteSources.Wikipedia);
        var state = new AttachmentState("image/jpeg", Bytes.Length, 1, 1, VersionToken.Of(Bytes), await store.PutBlobAsync(Vault, Bytes, Ct));
        Assert.Empty(await CommitAsync(store, new NoteBatch { AttachmentCreates = { new StoredAttachment(folder.Child("Old.jpg"), state, 1, "Wikipedia", At, [], null, Source, SourceOf: note) } }, Source));
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/A/mine.md"), "Erst\n", 1, "alice", At, [], Ref: Session), Ct));
        await CheckpointAsync(user);

        var now = DateTime.UtcNow;
        var other = "newer bytes"u8.ToArray();
        var newer = new AttachmentState("image/jpeg", other.Length, 1, 1, VersionToken.Of(other), await store.PutBlobAsync(Vault, other, Ct));
        var picture = await PictureAsync(store, "/A/Schiller.md");
        var article = (await store.GetAsync(note, Ct))!;
        var updated = source with { Bodies = new Dictionary<string, string> { ["de"] = "Schiller war ein deutscher Dichter.\n" } };
        var update = new NoteBatch
        {
            Replaces = { (article, NoteWriter.Next(article, Composed(updated, note.Value), "Wikipedia", Source, now) with { Source = updated }) },
            AttachmentReplaces = { (picture, AttachmentWriter.Next(picture, newer, "Wikipedia", Source, now, null)) },
            AttachmentTrashes = { (await store.GetAttachmentAsync(folder.Child("Old.jpg"), Ct))! },
            AttachmentCreates = { new StoredAttachment(folder.Child("New.jpg"), newer, 1, "Wikipedia", now, [], null, Source, SourceOf: note) },
        };
        Assert.Empty(await store.TryCommitAsync(update, "Wikipedia", Source, now, Ct));
        var mine = (await store.GetAsync(P("/A/mine.md"), Ct))!;
        Assert.True(await store.TryReplaceAsync(mine, NoteWriter.Next(mine, "Dann\n", "alice", Session, now), Ct));

        var message = await RestoreCheckpointAsync(user);

        Assert.Contains("left 1 article as it is, as only Wikipedia writes its text: /A/Schiller.md", message, StringComparison.Ordinal);
        Assert.Equal("Erst\n", (await store.GetAsync(P("/A/mine.md"), Ct))!.Content);
        Assert.Equal(Composed(updated, note.Value), (await store.GetAsync(note, Ct))!.Content);
        Assert.Equal(
            [folder.Child("New.jpg"), folder.Child(Picture)],
            (await store.ListAttachmentsUnderAsync(folder, Ct)).Select(a => a.Path).OrderBy(p => p.Value, StringComparer.Ordinal));
        Assert.Equal(newer.Version, (await PictureAsync(store, "/A/Schiller.md")).Version);
    }

    [Fact]
    public async Task Checkpoint_restore_moves_article_back_with_pictures()
    {
        var (user, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);
        await CheckpointAsync(user);
        Assert.False((await shell.RunAsync("mv /A/Schiller.md \"/A/People/Friedrich Schiller.md\"", Ct)).IsError);

        await RestoreCheckpointAsync(user);

        await AssertCarriedAsync(store, "/A/Schiller.md", source, gone: "/A/People/Friedrich Schiller.md");
        Assert.Null(await store.GetAsync(P("/A/People/Friedrich Schiller.md"), Ct));
    }

    /// <summary>An article trashed since the checkpoint stays out of the restore, as a checkpoint keeps its text but not
    /// its source: it is named, its pictures stay in the trash with it, and the rest is restored.</summary>
    [Fact]
    public async Task Checkpoint_restore_of_trashed_article_with_pictures()
    {
        var (user, store, shell) = await NewAsync();
        await ArticleAsync(store);
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/A/mine.md"), "Erst\n", 1, "alice", At, [], Ref: Session), Ct));
        await CheckpointAsync(user);
        Assert.False((await shell.RunAsync("rm /A/Schiller.md", Ct)).IsError);
        var mine = (await store.GetAsync(P("/A/mine.md"), Ct))!;
        Assert.True(await store.TryReplaceAsync(mine, NoteWriter.Next(mine, "Dann\n", "alice", Session, DateTime.UtcNow), Ct));

        var message = await RestoreCheckpointAsync(user);

        Assert.Contains("left 1 article as it is, as only Wikipedia writes its text: /A/Schiller.md", message, StringComparison.Ordinal);
        Assert.Equal("Erst\n", (await store.GetAsync(P("/A/mine.md"), Ct))!.Content);
        Assert.Null(await store.GetAsync(P("/A/Schiller.md"), Ct));
        Assert.Null(await store.GetAttachmentAsync(PictureOf("/A/Schiller.md"), Ct));
        Assert.Contains(await store.ListTrashAsync(P("/A"), Ct), t => t.Note.Path == P("/A/Schiller.md"));
        Assert.Contains(await store.ListAttachmentTrashAsync(P("/A"), Ct), t => t.Attachment.Path == PictureOf("/A/Schiller.md"));
    }

    /// <summary>Her newest changeset reverted through the API, which must go through: its preview's changes and skips as text.</summary>
    private static async Task<string> RevertAsync(RestClient user)
    {
        using var activity = await user.GetAsync($"/api/vaults/{Vault}/activity");
        var id = (await RestClient.JsonAsync(activity))["rows"]!.AsArray()
            .First(r => r!["id"] is not null && r["writerKind"]?.GetValue<string>() == "self")!["id"]!.GetValue<string>();
        using var preview = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/preview", new { });
        var body = await RestClient.JsonAsync(preview);
        Assert.True(preview.StatusCode == HttpStatusCode.OK, body.ToJsonString());
        var plan = body["plan"]!.GetValue<string>();
        using var reverted = await user.SendAsync(HttpMethod.Post, $"/api/vaults/{Vault}/changesets/{id}/revert", new { plan });
        Assert.True(reverted.StatusCode == HttpStatusCode.OK, (await RestClient.JsonAsync(reverted)).ToJsonString());
        return body["changes"]!.ToJsonString() + "|" + body["skipped"]!.ToJsonString();
    }

    /// <summary>The source writes the article at <paramref name="path"/> again, now: its text, or only its picture.</summary>
    private static async Task UpdateAsync(EncryptedNoteStore store, string path, NoteSource? text, byte[]? picture = null)
    {
        var now = DateTime.UtcNow;
        var batch = new NoteBatch();
        if (text is not null)
        {
            var article = (await store.GetAsync(P(path), Ct))!;
            batch.Replaces.Add((article, NoteWriter.Next(article, Composed(text, path), "Wikipedia", Source, now) with { Source = text }));
        }

        if (picture is not null)
        {
            var state = new AttachmentState("image/jpeg", picture.Length, 960, 1200, VersionToken.Of(picture), await store.PutBlobAsync(Vault, picture, Ct));
            var current = await PictureAsync(store, path);
            batch.AttachmentReplaces.Add((current, AttachmentWriter.Next(current, state, "Wikipedia", Source, now, null) with { SourceOf = P(path) }));
        }

        Assert.Empty(await store.TryCommitAsync(batch, "Wikipedia", Source, now, Ct));
    }

    /// <summary>Her folder move reverted after the source updated one of its articles: that article stays where it is, with
    /// its pictures, and the other goes back with its own.</summary>
    [Fact]
    public async Task Revert_of_folder_move_leaves_an_updated_article_with_its_pictures()
    {
        var (user, store, shell) = await NewAsync();
        var schiller = await ArticleAsync(store, "/A/Poets/Schiller.md", "Schiller");
        var goethe = await ArticleAsync(store, "/A/Poets/Goethe.md", "Goethe");
        Assert.False((await shell.RunAsync("mv /A/Poets/ /A/Dichter/", Ct)).IsError);
        var updated = schiller with { Bodies = new Dictionary<string, string> { ["de"] = $"Schiller war ein deutscher Dichter.\n\n![Schiller 1794](kumbu-source-image:{Picture})\n" } };
        await UpdateAsync(store, "/A/Dichter/Schiller.md", updated);

        var changes = await RevertAsync(user);

        Assert.Contains("\"path\":\"/A/Dichter/Schiller.md\",\"reason\":\"changed\"", changes, StringComparison.Ordinal);
        await AssertCarriedAsync(store, "/A/Poets/Goethe.md", goethe, gone: "/A/Dichter/Goethe.md");
        await AssertCarriedAsync(store, "/A/Dichter/Schiller.md", updated, gone: "/A/Poets/Schiller.md");
    }

    /// <summary>Her rename reverted after the source replaced only the article's picture: the article goes back with it.</summary>
    [Fact]
    public async Task Revert_of_rename_takes_a_picture_the_source_replaced_along()
    {
        var (user, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);
        Assert.False((await shell.RunAsync("mv /A/Schiller.md \"/A/Friedrich Schiller.md\"", Ct)).IsError);
        var other = "newer bytes"u8.ToArray();
        await UpdateAsync(store, "/A/Friedrich Schiller.md", null, other);

        await RevertAsync(user);

        Assert.NotNull((await store.GetAsync(P("/A/Schiller.md"), Ct))!.Source);
        Assert.Null(await store.GetAsync(P("/A/Friedrich Schiller.md"), Ct));
        var picture = await PictureAsync(store, "/A/Schiller.md");
        Assert.Equal(P("/A/Schiller.md"), picture.SourceOf);
        Assert.Equal(other, await StoreAttachments.ReadBytesAsync(store, picture.Path, picture.Current, Ct));
        Assert.Null(await store.GetAttachmentAsync(PictureOf("/A/Friedrich Schiller.md"), Ct));
        Assert.Equal(Composed(source, "/A/Schiller.md"), (await store.GetAsync(P("/A/Schiller.md"), Ct))!.Content);
    }

    /// <summary>Her removal of an article reverted: it comes back with its pictures, and the trash keeps nothing of it.</summary>
    [Fact]
    public async Task Revert_of_rm_restores_article_with_its_pictures()
    {
        var (user, store, shell) = await NewAsync();
        var source = await ArticleAsync(store);
        Assert.False((await shell.RunAsync("rm /A/Schiller.md", Ct)).IsError);

        await RevertAsync(user);

        await AssertCarriedAsync(store, "/A/Schiller.md", source);
        Assert.Empty(await store.ListAttachmentTrashAsync(P("/A"), Ct));
    }

    [Fact]
    public async Task Api_key_lists_leave_out_pictures()
    {
        var (user, store, _) = await NewAsync();
        await ArticleAsync(store);
        var key = await user.KeyAsync("Obsidian", KeyRight.Maintain, ApiKeyKind.Device);

        using var versions = await user.GetAsync($"/api/vaults/{Vault}/versions?attachments=1", bearer: key);
        Assert.Equal(HttpStatusCode.OK, versions.StatusCode);
        Assert.DoesNotContain(".wikipedia", await versions.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        using var tree = await user.GetAsync($"/api/vaults/{Vault}/tree", bearer: key);
        Assert.Equal(HttpStatusCode.OK, tree.StatusCode);
        Assert.DoesNotContain(".wikipedia", await tree.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        using var read = await user.GetAsync(user.Url(".wikipedia/Schiller/" + Picture, "files"), bearer: key);
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
        using var put = await user.PutFileAsync(".wikipedia/Schiller/" + Picture, "mine"u8.ToArray(), bearer: key);
        Assert.False(put.IsSuccessStatusCode);
        Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, PictureOf("/A/Schiller.md"), (await PictureAsync(store, "/A/Schiller.md")).Current, Ct));
    }

    /// <summary>A checkpoint read with an API key leaves out an article's pictures, also once the article has left the vault.</summary>
    [Fact]
    public async Task Api_key_checkpoint_leaves_out_pictures_of_a_removed_article()
    {
        var (user, store, shell) = await NewAsync();
        await ArticleAsync(store);
        await CheckpointAsync(user);
        Assert.False((await shell.RunAsync("rm /A/Schiller.md", Ct)).IsError);
        var key = await user.KeyAsync("Obsidian", KeyRight.Maintain, ApiKeyKind.Device);
        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var caller = await RequestCaller.ForApiKeyAsync((await app.PublicApi.Services.GetRequiredService<ApiKeys>().ResolveAsync(key, Ct))!, key, catalog, Ct);
        var asKey = new EncryptedNoteStore(catalog, caller.Credential) { HidesExternal = true };

        var checkpoint = Assert.Single(await asKey.ListCheckpointsAsync(P("/A"), Ct));

        Assert.DoesNotContain(checkpoint.Attachments, f => SourceFolders.IsWithin(f.Path));
        Assert.Contains(Assert.Single(await store.ListCheckpointsAsync(P("/A"), Ct)).Attachments, f => f.Path == PictureOf("/A/Schiller.md"));
    }

    [Fact]
    public async Task Dav_propfind_leaves_out_pictures_put_refused()
    {
        var (user, store, _) = await NewAsync();
        await ArticleAsync(store);
        var dav = await DavClient.NewAsync(app.PublicApi, owner: user, vaults: new Dictionary<string, string> { [Vault] = "write" });

        var hrefs = DavAssert.Hrefs(await DavAssert.MultistatusAsync(await dav.PropfindAsync($"/dav/{Vault}/", depth: "1")));
        Assert.DoesNotContain(hrefs, h => h.Contains(".wikipedia", StringComparison.Ordinal));
        using (var get = await dav.SendAsync(HttpMethod.Get, $"/dav/{Vault}/.wikipedia/Schiller/{Picture}")) Assert.Equal(HttpStatusCode.NotFound, get.StatusCode);
        using (var put = await dav.SendAsync(HttpMethod.Put, $"/dav/{Vault}/.wikipedia/Schiller/{Picture}", new ByteArrayContent("mine"u8.ToArray())))
        {
            Assert.False(put.IsSuccessStatusCode);
        }

        Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, PictureOf("/A/Schiller.md"), (await PictureAsync(store, "/A/Schiller.md")).Current, Ct));
    }

    /// <summary>An article marked Not for AI takes its pictures with it: an agent sees neither them nor their folder,
    /// which carries the article's name, and can't write there, as for files that aren't there (ADR 0148).</summary>
    [Fact]
    public async Task Agent_sees_nothing_of_the_pictures_of_an_article_not_for_ai()
    {
        var (user, store, _) = await NewAsync();
        await ArticleAsync(store);
        var picture = await PictureAsync(store, "/A/Schiller.md");
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/A/Schiller.md", notForAi = true }))
        {
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }

        var key = await user.KeyAsync("Claude", KeyRight.Write);
        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var caller = await RequestCaller.ForApiKeyAsync((await app.PublicApi.Services.GetRequiredService<ApiKeys>().ResolveAsync(key, Ct))!, key, catalog, Ct);
        var agent = new EncryptedNoteStore(catalog, caller.Credential);
        var shell = new Shell(agent, new NoteWriter(agent, TimeProvider.System, caller), new NoteMover(agent, TimeProvider.System, caller));

        Assert.Null(await agent.GetAttachmentAsync(PictureOf("/A/Schiller.md"), Ct));
        Assert.Empty(await agent.ListAttachmentsUnderAsync(P("/A"), Ct));
        var ls = await shell.RunAsync("ls /A", Ct);
        Assert.DoesNotContain(".wikipedia", ls.Output, StringComparison.Ordinal);
        Assert.DoesNotContain("Schiller", ls.Output, StringComparison.Ordinal);
        Assert.True((await shell.RunAsync("ls /A/.wikipedia", Ct)).IsError);
        Assert.True((await shell.RunAsync($"img /A/.wikipedia/Schiller/{Picture}", Ct)).IsError);

        var next = AttachmentWriter.Next(picture, picture.Current with { Size = 3, Version = VersionToken.Of("abc"u8) }, "Claude", Agent, At, null);
        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(() => CommitAsync(agent, new NoteBatch { AttachmentReplaces = { (picture, next) } }, Agent));
        Assert.Equal(Refusals.Protected, refused.Code);
        Assert.DoesNotContain("Schiller", refused.Message, StringComparison.Ordinal);

        Assert.NotNull(await store.GetAttachmentAsync(PictureOf("/A/Schiller.md"), Ct));
    }

    /// <summary>A picture in the trash goes by the article it went there with, not by a note made at its path since.</summary>
    [Fact]
    public async Task Agent_sees_no_trashed_picture_of_an_article_not_for_ai_under_a_new_note()
    {
        var (user, store, shell) = await NewAsync();
        await ArticleAsync(store);
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/A/Schiller.md", notForAi = true }))
        {
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }

        var removed = await shell.RunAsync("rm /A/Schiller.md", Ct);
        Assert.False(removed.IsError, removed.Output);
        Assert.Empty(await CommitAsync(store, new NoteBatch { Creates = { new StoredNote(P("/A/Schiller.md"), "Mine.\n", 1, "alice", At, [], Ref: Session) } }, Session));

        var key = await user.KeyAsync("Claude", KeyRight.Write);
        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var caller = await RequestCaller.ForApiKeyAsync((await app.PublicApi.Services.GetRequiredService<ApiKeys>().ResolveAsync(key, Ct))!, key, catalog, Ct);
        var agent = new EncryptedNoteStore(catalog, caller.Credential);

        Assert.NotNull(await agent.GetAsync(P("/A/Schiller.md"), Ct));
        Assert.DoesNotContain(await agent.ListAttachmentTrashAsync(P("/A"), Ct), t => t.Attachment.Path == PictureOf("/A/Schiller.md"));
        Assert.Contains(await store.ListAttachmentTrashAsync(P("/A"), Ct), t => t.Attachment.Path == PictureOf("/A/Schiller.md"));
    }

    [Fact]
    public async Task Session_lists_pictures()
    {
        var (user, store, _) = await NewAsync();
        await ArticleAsync(store);

        using var versions = await user.GetAsync($"/api/vaults/{Vault}/versions?attachments=1");
        Assert.Equal(HttpStatusCode.OK, versions.StatusCode);
        Assert.Contains(PictureOf("/A/Schiller.md").Value, await versions.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        using var read = await user.GetAsync(user.Url(".wikipedia/Schiller/" + Picture, "files"));
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
    }
}
