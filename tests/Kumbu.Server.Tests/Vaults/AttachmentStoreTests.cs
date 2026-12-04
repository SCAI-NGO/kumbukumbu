// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Vaults.VaultWorld;

namespace Kumbu.Server.Tests.Vaults;

/// <summary>Attachments in an encrypted vault: sealed records with the notes, their bytes in content-keyed blobs.</summary>
[Collection("mongo")]
public sealed class AttachmentStoreTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DateTime T0 = new(2026, 10, 27, 12, 0, 0, DateTimeKind.Utc);

    private readonly FakeTimeProvider _time = new(T0);

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    private async Task<(VaultWorld World, VaultCatalog Catalog, EncryptedNoteStore Store)> WorldAsync()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var catalog = world.Catalog(time: _time);
        await catalog.CreateAsync("Work", Token, (_, _) => Task.CompletedTask, Ct);
        return (world, catalog, Store(catalog));
    }

    private static byte[] Png(int size, byte fill = 7)
    {
        var bytes = new byte[size];
        Array.Fill(bytes, fill);
        byte[] signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        signature.CopyTo(bytes, 0);
        return bytes;
    }

    private async Task<StoredAttachment> AttachmentAsync(EncryptedNoteStore store, string path, byte[] bytes, Changeset? changeset = null)
    {
        var blobId = await store.PutBlobAsync("Work", bytes, Ct);
        var state = new AttachmentState("image/png", bytes.Length, 640, 480, VersionToken.Of(bytes), blobId);
        return new StoredAttachment(P(path), state, 1, Writers.Dev, Now, [], changeset, Ref: WriterRef.Server);
    }

    private async Task<StoredAttachment> CreateAsync(EncryptedNoteStore store, string path, byte[] bytes, Changeset? changeset = null)
    {
        var attachment = await AttachmentAsync(store, path, bytes, changeset);
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { attachment } }, Writers.Dev, WriterRef.Server, Now, Ct));
        return attachment;
    }

    private static async Task<byte[]?> ReadBlobAsync(EncryptedNoteStore store, string blobId)
    {
        await using var stream = await store.OpenBlobAsync("Work", blobId, Ct);
        if (stream is null) return null;
        using var read = new MemoryStream();
        await stream.CopyToAsync(read, Ct);
        return read.ToArray();
    }

    private static IMongoCollection<BsonDocument> Raw(VaultWorld world, string name) => world.Db.GetCollection<BsonDocument>(name);

    private BlobSweep Sweep(VaultCatalog catalog) => new(catalog, NullLogger.Instance);

    private static async Task<UnlockedVault> VaultAsync(VaultCatalog catalog) => Assert.Single(await catalog.OpenAsync(Token, Ct)).Vault;

    [Fact]
    public async Task An_attachment_round_trips_in_a_second_process()
    {
        var (world, _, store) = await WorldAsync();
        var bytes = Png(3000);
        var older = Png(2000, 9);
        var changeset = Changeset.New(T0);
        var attachment = await AttachmentAsync(store, "/Work/Screens/shot.png", bytes, changeset);
        var olderState = new AttachmentState("image/png", older.Length, 10, 20, VersionToken.Of(older), await store.PutBlobAsync("Work", older, Ct));
        attachment = attachment with { Revision = 2, History = [new AttachmentVersion(olderState, Writers.Seed, T0.AddDays(-1), null, Ref: WriterRef.Server)] };
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { attachment } }, Writers.Dev, WriterRef.Server, T0, Ct));

        var later = Store(world.Catalog(time: _time));
        var read = await later.GetAttachmentAsync(P("/Work/Screens/shot.png"), Ct);

        Assert.NotNull(read);
        Assert.Equal(attachment with { History = [] }, read with { History = [] });
        Assert.Equal(attachment.History, read.History);
        Assert.Equal([P("/Work/Screens/.vaultkeep"), P("/Work/Screens/shot.png")], (await later.ListAttachmentsUnderAsync(P("/Work/Screens"), Ct)).Select(a => a.Path).OrderBy(p => p.Value, StringComparer.Ordinal));
        Assert.Empty(await later.ListAttachmentsUnderAsync(P("/Work/Other"), Ct));
        Assert.Equal(bytes, await ReadBlobAsync(later, read.Current.BlobId));
        Assert.Equal(older, await ReadBlobAsync(later, read.History[0].State.BlobId));
        // Notes and attachments share one changeset per writer.
        Assert.Equal((changeset, T0), await later.LatestChangesetAsync("Work", WriterRef.Server.ChangesetKey(Writers.Dev)!, Ct));
    }

    [Fact]
    public async Task Replacing_and_trashing_an_attachment_and_restoring_it_from_the_trash()
    {
        var (world, _, store) = await WorldAsync();
        var first = await CreateAsync(store, "/Work/a.png", Png(100));
        var second = await AttachmentAsync(store, "/Work/a.png", Png(100, 8));
        var next = second with { Revision = 2, History = [new AttachmentVersion(first.Current, first.LastWriter, first.LastWriteAt, null, Ref: WriterRef.Server)] };
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (first, next) } }, Writers.Dev, WriterRef.Server, Now, Ct));
        // A stale revision is refused.
        Assert.Equal([P("/Work/a.png")], await store.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (first, next with { Revision = 3 }) } }, Writers.Dev, WriterRef.Server, Now, Ct));

        var changeset = Changeset.New(Now);
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { next }, Changeset = changeset }, "lea", WriterRef.Server, Now.AddMinutes(1), Ct));
        Assert.Null(await store.GetAttachmentAsync(P("/Work/a.png"), Ct));
        Assert.Equal((changeset, Now.AddMinutes(1)), await store.LatestChangesetAsync("Work", WriterRef.Server.ChangesetKey("lea")!, Ct));

        var later = Store(world.Catalog(time: _time));
        var trashed = Assert.Single(await later.ListAttachmentTrashAsync(P("/Work"), Ct));
        Assert.Equal(next.Current, trashed.Attachment.Current);
        Assert.Equal(("lea", Now.AddMinutes(1), changeset), (trashed.DeletedBy, trashed.DeletedAt, trashed.Changeset));
        Assert.Equal((changeset, Now.AddMinutes(1)), await later.LatestChangesetAsync("Work", WriterRef.Server.ChangesetKey("lea")!, Ct));

        var restored = trashed.Attachment with { Revision = trashed.Attachment.Revision + 1, Changeset = null };
        Assert.Empty(await later.TryCommitAsync(new NoteBatch { AttachmentRestores = { (trashed, restored) } }, Writers.Dev, WriterRef.Server, Now, Ct));
        // The same trash entry can't come back twice.
        Assert.NotEmpty(await later.TryCommitAsync(new NoteBatch { AttachmentRestores = { (trashed, restored) } }, Writers.Dev, WriterRef.Server, Now, Ct));

        var again = Store(world.Catalog(time: _time));
        Assert.Equal(restored.Current, (await again.GetAttachmentAsync(P("/Work/a.png"), Ct))!.Current);
        Assert.Empty(await again.ListAttachmentTrashAsync(null, Ct));
    }

    [Fact]
    public async Task The_restored_flag_survives_sealing()
    {
        var (world, _, store) = await WorldAsync();
        var first = await CreateAsync(store, "/Work/a.png", Png(100));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { first } }, Writers.Dev, WriterRef.Server, Now, Ct));
        var trashed = Assert.Single(await store.ListAttachmentTrashAsync(P("/Work"), Ct));

        var restored = AttachmentWriter.Restored(trashed.Attachment, Writers.Dev, WriterRef.Server, Now, Changeset.New(Now));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentRestores = { (trashed, restored) } }, Writers.Dev, WriterRef.Server, Now, Ct));

        var read = (await Store(world.Catalog(time: _time)).GetAttachmentAsync(P("/Work/a.png"), Ct))!;
        Assert.True(read.Restored);
        var next = AttachmentWriter.Next(read, (await AttachmentAsync(store, "/Work/a.png", Png(100, 8))).Current, Writers.Dev, WriterRef.Server, Now);
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (read, next) } }, Writers.Dev, WriterRef.Server, Now, Ct));
        Assert.False((await Store(world.Catalog(time: _time)).GetAttachmentAsync(P("/Work/a.png"), Ct))!.Restored);
    }

    [Fact]
    public void A_document_without_the_flag_reads_as_not_restored()
    {
        // As sealed before the flag existed, and as an attachment that wasn't restored is still sealed.
        var json = """
            {"Path":"/Work/a.png","Current":{"MediaType":"image/png","Size":100,"Width":640,"Height":480,"Version":"abc","BlobId":"b1"},
             "LastWriter":"dev","LastWriteAt":"2026-10-27T12:00:00Z","History":[],"Changeset":null}
            """;
        Assert.False(JsonSerializer.Deserialize<AttachmentPayload>(json)!.ToAttachment(1).Restored);

        var state = new AttachmentState("image/png", 100, 640, 480, "abc", "b1");
        var attachment = new StoredAttachment(P("/Work/a.png"), state, 1, Writers.Dev, T0, [], null, WriterRef.Server);
        Assert.DoesNotContain("Restored", Encoding.UTF8.GetString(JsonSerializer.SerializeToUtf8Bytes(AttachmentPayload.From(attachment))), StringComparison.Ordinal);
        Assert.Contains("\"Restored\":true", Encoding.UTF8.GetString(JsonSerializer.SerializeToUtf8Bytes(AttachmentPayload.From(attachment with { Restored = true }))), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_note_and_an_attachment_commit_together_or_not_at_all()
    {
        var (world, _, store) = await WorldAsync();
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/Work/a.md"), "a", 1, Writers.Dev, T0, [], Ref: WriterRef.Server), Ct));
        var attachment = await AttachmentAsync(store, "/Work/x.png", Png(100));

        var conflicts = await store.TryCommitAsync(
            new NoteBatch { Creates = { new StoredNote(P("/Work/a.md"), "again", 1, Writers.Dev, T0, [], Ref: WriterRef.Server) }, AttachmentCreates = { attachment } }, Writers.Dev, WriterRef.Server, T0, Ct);

        Assert.Equal([P("/Work/a.md")], conflicts);
        Assert.Null(await store.GetAttachmentAsync(P("/Work/x.png"), Ct));
        Assert.Null(await Store(world.Catalog()).GetAttachmentAsync(P("/Work/x.png"), Ct));
        Assert.Equal(0, await Raw(world, "attachments").CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
    }

    [Fact]
    public async Task An_attachment_moves_with_a_note_in_one_transaction_and_is_recorded_as_moved()
    {
        var (world, _, store) = await WorldAsync();
        var note = new StoredNote(P("/Work/a.md"), "a", 1, Writers.Dev, T0, [], Ref: WriterRef.Server);
        Assert.True(await store.TryCreateAsync(note, Ct));
        var shot = await CreateAsync(store, "/Work/Screens/shot.png", Png(100));
        var changeset = Changeset.New(T0);
        var batch = new NoteBatch
        {
            Moves = { (note, note with { Path = P("/Work/Trip/a.md"), Revision = 2 }) },
            AttachmentMoves = { (shot, shot with { Path = P("/Work/Trip/shot.png"), Revision = 2 }) },
            Changeset = changeset,
        };

        Assert.Empty(await store.TryCommitAsync(batch, Writers.Dev, WriterRef.Server, T0.AddMinutes(1), Ct));

        var later = Store(world.Catalog(time: _time));
        Assert.Null(await later.GetAttachmentAsync(P("/Work/Screens/shot.png"), Ct));
        var moved = await later.GetAttachmentAsync(P("/Work/Trip/shot.png"), Ct);
        Assert.Equal((shot.Current, 2L), (moved!.Current, moved.Revision));
        Assert.Equal(VersionToken.Of(Png(100)), moved.Version);
        // Sync and 'mv' hints read the moves: an attachment's move is recorded as a note's is.
        var record = await later.FindMoveAsync(P("/Work/Screens/shot.png"), Ct);
        Assert.Equal((P("/Work/Trip/shot.png"), Writers.Dev, T0.AddMinutes(1), changeset.Id), (record!.To, record.MovedBy, record.MovedAt, record.Changeset?.Id));
        Assert.Equal(
            [P("/Work/Trip/a.md"), P("/Work/Trip/shot.png")],
            (await later.ListMovesAsync(P("/Work"), Ct)).Select(m => m.To).OrderBy(p => p.Value));
    }

    [Fact]
    public async Task An_attachment_move_onto_an_existing_attachment_changes_nothing()
    {
        var (world, _, store) = await WorldAsync();
        var note = new StoredNote(P("/Work/a.md"), "a", 1, Writers.Dev, T0, [], Ref: WriterRef.Server);
        Assert.True(await store.TryCreateAsync(note, Ct));
        var shot = await CreateAsync(store, "/Work/shot.png", Png(100));
        await CreateAsync(store, "/Work/taken.png", Png(200));

        var conflicts = await store.TryCommitAsync(
            new NoteBatch
            {
                Moves = { (note, note with { Path = P("/Work/b.md"), Revision = 2 }) },
                AttachmentMoves = { (shot, shot with { Path = P("/Work/taken.png"), Revision = 2 }) },
            },
            Writers.Dev, WriterRef.Server, T0, Ct);

        Assert.NotEmpty(conflicts);
        var later = Store(world.Catalog(time: _time));
        Assert.NotNull(await later.GetAsync(P("/Work/a.md"), Ct));
        Assert.Null(await later.GetAsync(P("/Work/b.md"), Ct));
        Assert.NotNull(await later.GetAttachmentAsync(P("/Work/shot.png"), Ct));
        Assert.Equal(VersionToken.Of(Png(200)), (await later.GetAttachmentAsync(P("/Work/taken.png"), Ct))!.Version);
        Assert.Empty(await later.ListMovesAsync(P("/Work"), Ct));
        Assert.Null(await store.FindMoveAsync(P("/Work/a.md"), Ct));
    }

    [Fact]
    public async Task Identical_bytes_at_two_paths_are_one_blob_and_survive_removing_one()
    {
        var (world, catalog, store) = await WorldAsync();
        var bytes = Png(5000);
        var a = await CreateAsync(store, "/Work/a.png", bytes);
        var b = await CreateAsync(store, "/Work/b-copy.png", bytes.ToArray());
        Assert.Equal(a.Current.BlobId, b.Current.BlobId);
        Assert.Equal(1, await Raw(world, "blobs").CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));

        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { a } }, Writers.Dev, WriterRef.Server, Now, Ct));
        _time.Advance(TimeSpan.FromDays(31));
        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);

        Assert.Empty(await store.ListAttachmentTrashAsync(null, Ct));
        Assert.Equal(0, await Raw(world, "attachment_trash").CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
        Assert.Equal(bytes, await ReadBlobAsync(Store(world.Catalog(time: _time)), b.Current.BlobId));

        // Once the last reference has gone past the trash's retention too, so do the bytes.
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { b } }, Writers.Dev, WriterRef.Server, Now, Ct));
        _time.Advance(TimeSpan.FromDays(29));
        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);
        Assert.NotNull(await ReadBlobAsync(store, b.Current.BlobId));
        _time.Advance(TimeSpan.FromDays(2));
        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);
        Assert.Null(await ReadBlobAsync(store, b.Current.BlobId));
    }

    [Fact]
    public async Task A_blob_id_in_the_database_is_not_a_plain_sha256()
    {
        var (world, _, store) = await WorldAsync();
        var bytes = Png(1000);
        await CreateAsync(store, "/Work/a.png", bytes);

        var doc = Assert.Single(await Raw(world, "blobs").Find(FilterDefinition<BsonDocument>.Empty).ToListAsync(Ct));
        var bid = doc["bid"].AsByteArray;
        Assert.Equal(32, bid.Length);
        Assert.NotEqual(SHA256.HashData(bytes), bid);
        // The bytes are sealed: not even their signature is in the clear.
        Assert.DoesNotContain(Convert.ToHexString(bytes.AsSpan(0, 16)), Convert.ToHexString(doc["blob"].AsByteArray), StringComparison.Ordinal);
        // The record is sealed too: no path, size or blob id in the clear.
        var record = Assert.Single(await Raw(world, "attachments").Find(FilterDefinition<BsonDocument>.Empty).ToListAsync(Ct));
        Assert.Equal(["_id", "vault", "pid", "rev", "blob"], record.Names);
    }

    [Fact]
    public async Task A_blob_that_was_changed_in_the_database_does_not_open()
    {
        var (world, _, store) = await WorldAsync();
        var a = await CreateAsync(store, "/Work/a.png", Png(1000));
        var other = await CreateAsync(store, "/Work/b.png", Png(1000, 3));
        var blobs = Raw(world, "blobs");
        var otherDoc = await blobs.Find(Builders<BsonDocument>.Filter.Eq("bid", Convert.FromBase64String(other.Current.BlobId))).FirstAsync(Ct);

        // Another blob's sealed bytes under this blob's id: the associated data binds the id.
        await blobs.UpdateOneAsync(
            Builders<BsonDocument>.Filter.Eq("bid", Convert.FromBase64String(a.Current.BlobId)),
            Builders<BsonDocument>.Update.Set("blob", otherDoc["blob"]),
            cancellationToken: Ct);

        await Assert.ThrowsAsync<VaultUnavailableException>(() => ReadBlobAsync(store, a.Current.BlobId));
    }

    [Fact]
    public async Task Blobs_are_not_loaded_with_the_vault()
    {
        var (world, _, store) = await WorldAsync();
        var before = (await VaultAsync(world.Catalog(time: _time))).ApproxBytes;

        await CreateAsync(store, "/Work/big.png", Png(5 * 1024 * 1024));

        var after = (await VaultAsync(world.Catalog(time: _time))).ApproxBytes;
        Assert.InRange(after - before, 1, 1023);
    }

    [Fact]
    public async Task A_sweep_releases_a_blob_nothing_references_and_keeps_a_fresh_one()
    {
        var (world, catalog, store) = await WorldAsync();
        var orphan = await store.PutBlobAsync("Work", Png(100, 1), Ct);
        var kept = await CreateAsync(store, "/Work/kept.png", Png(100, 2));
        _time.Advance(TimeSpan.FromMinutes(9));
        var fresh = await store.PutBlobAsync("Work", Png(100, 3), Ct);
        _time.Advance(TimeSpan.FromMinutes(2));

        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);

        Assert.Null(await ReadBlobAsync(store, orphan));
        Assert.NotNull(await ReadBlobAsync(store, kept.Current.BlobId));
        // Younger than ten minutes: an upload whose record isn't committed yet.
        Assert.NotNull(await ReadBlobAsync(store, fresh));
        Assert.Equal(2, await Raw(world, "blobs").CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));

        // Putting bytes the vault holds already makes their blob fresh again.
        _time.Advance(TimeSpan.FromMinutes(20));
        Assert.Equal(fresh, await store.PutBlobAsync("Work", Png(100, 3), Ct));
        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);
        Assert.NotNull(await ReadBlobAsync(store, fresh));
    }

    [Fact]
    public async Task A_sweep_keeps_a_blob_another_process_references()
    {
        var (world, catalog, _) = await WorldAsync();
        var vault = await VaultAsync(catalog);
        // Another process holds the vault too and writes an attachment this one's working set doesn't know.
        var other = Store(world.Catalog(time: _time));
        var attachment = await CreateAsync(other, "/Work/elsewhere.png", Png(100));
        _time.Advance(TimeSpan.FromMinutes(11));

        await Sweep(catalog).RunAsync(vault, Now, Ct);

        Assert.NotNull(await ReadBlobAsync(other, attachment.Current.BlobId));
    }

    [Fact]
    public async Task A_checkpoint_keeps_its_blobs_until_it_is_removed()
    {
        var (world, catalog, _) = await WorldAsync();
        // This process knows the vault from before the checkpoint: only what MongoDB holds tells it about one.
        var stale = await VaultAsync(catalog);
        var otherCatalog = world.Catalog(time: _time);
        var other = Store(otherCatalog);
        var shot = await CreateAsync(other, "/Work/shot.png", Png(100));
        var checkpoint = new Checkpoint("before", P("/Work"), true, Writers.Dev, Now, []) { Attachments = [new(shot.Path, shot.Current)], Ref = WriterRef.Server };
        Assert.True(await other.TryAddCheckpointAsync(checkpoint, [], Ct));
        // The attachment is removed and its trash entry expires: the checkpoint alone references the bytes.
        Assert.Empty(await other.TryCommitAsync(new NoteBatch { AttachmentTrashes = { shot } }, Writers.Dev, WriterRef.Server, Now, Ct));
        _time.Advance(TimeSpan.FromDays(31));

        await Sweep(catalog).RunAsync(stale, Now, Ct);
        await Sweep(otherCatalog).RunAsync(await VaultAsync(otherCatalog), Now, Ct);

        Assert.Empty(await other.ListAttachmentTrashAsync(null, Ct));
        Assert.Equal(Png(100), await ReadBlobAsync(other, shot.Current.BlobId));
        // A second process reads the checkpoint with its attachment.
        var held = Assert.Single(Assert.Single(await Store(world.Catalog(time: _time)).ListCheckpointsAsync(P("/Work"), Ct)).Attachments);
        Assert.Equal((shot.Path, shot.Current), (held.Path, held.State));

        Assert.True(await other.TryRemoveCheckpointAsync("Work", "before", Ct));
        await Sweep(otherCatalog).RunAsync(await VaultAsync(otherCatalog), Now, Ct);
        Assert.Null(await ReadBlobAsync(other, shot.Current.BlobId));
    }

    [Fact]
    public async Task History_versions_keep_their_blobs()
    {
        var (_, catalog, store) = await WorldAsync();
        var first = await CreateAsync(store, "/Work/a.png", Png(100));
        var second = await AttachmentAsync(store, "/Work/a.png", Png(100, 8));
        var next = second with { Revision = 2, History = [new AttachmentVersion(first.Current, first.LastWriter, first.LastWriteAt, null, Ref: WriterRef.Server)] };
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (first, next) } }, Writers.Dev, WriterRef.Server, Now, Ct));
        _time.Advance(TimeSpan.FromHours(1));

        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);

        Assert.NotNull(await ReadBlobAsync(store, first.Current.BlobId));
        Assert.NotNull(await ReadBlobAsync(store, next.Current.BlobId));
    }

    [Fact]
    public async Task A_sealed_blob_of_the_size_limit_fits_in_one_document_and_one_byte_more_is_chunked()
    {
        var (world, _, store) = await WorldAsync();
        var bytes = Png((int)AttachmentFormat.MaxBytes);
        var over = Png((int)AttachmentFormat.MaxBytes + 1);

        var attachment = await CreateAsync(store, "/Work/limit.png", bytes);
        var streamed = await store.PutBlobAsync("Work", new MemoryStream(bytes), null, Ct);
        var chunked = await store.PutBlobAsync("Work", new MemoryStream(over), null, Ct);

        Assert.Equal(attachment.Current.BlobId, streamed);
        Assert.Equal(bytes, await ReadBlobAsync(store, attachment.Current.BlobId));
        Assert.Equal(over, await ReadBlobAsync(store, chunked));
        var blobs = Raw(world, "blobs");
        Assert.False((await blobs.Find(Builders<BsonDocument>.Filter.Eq("bid", Convert.FromBase64String(streamed))).FirstAsync(Ct)).Contains("chunks"));
        Assert.Equal(4, (await blobs.Find(Builders<BsonDocument>.Filter.Eq("bid", Convert.FromBase64String(chunked))).FirstAsync(Ct))["chunks"].AsInt32);
    }

    [Fact]
    public async Task A_restore_names_its_trash_entry_by_value_not_by_instance()
    {
        var (world, _, store) = await WorldAsync();
        var a = await CreateAsync(store, "/Work/a.png", Png(100));
        var next = a with { Revision = 2, History = [new AttachmentVersion(a.Current, a.LastWriter, a.LastWriteAt, null, Ref: WriterRef.Server)] };
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentReplaces = { (a, next) } }, Writers.Dev, WriterRef.Server, Now, Ct));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { next } }, Writers.Dev, WriterRef.Server, Now, Ct));
        var listed = Assert.Single(await store.ListAttachmentTrashAsync(null, Ct));
        // Equal, but with its own history list: as a request that rebuilt it from what it was shown would have it.
        var copy = listed with { Attachment = listed.Attachment with { History = [.. listed.Attachment.History] } };
        Assert.NotEqual(listed, copy);

        Assert.Empty(await store.TryCommitAsync(
            new NoteBatch { AttachmentRestores = { (copy, copy.Attachment with { Revision = 3 }) } }, Writers.Dev, WriterRef.Server, Now, Ct));

        Assert.Equal(3, (await Store(world.Catalog(time: _time)).GetAttachmentAsync(P("/Work/a.png"), Ct))!.Revision);
    }

    [Fact]
    public async Task A_damaged_record_is_marked_damaged_until_it_opens_again()
    {
        var (world, _, store) = await WorldAsync();
        await CreateAsync(store, "/Work/a.png", Png(100));
        var records = Raw(world, "attachments");
        var original = (await records.Find(FilterDefinition<BsonDocument>.Empty).FirstAsync(Ct))["blob"].AsByteArray;
        var tampered = original.ToArray();
        tampered[^1] ^= 1;
        await records.UpdateOneAsync(FilterDefinition<BsonDocument>.Empty, Builders<BsonDocument>.Update.Set("blob", tampered), cancellationToken: Ct);

        var later = Store(world.Catalog(time: _time));
        Assert.Null(await later.GetAttachmentAsync(P("/Work/a.png"), Ct));
        Assert.True(await later.IsDamagedAsync(P("/Work/a.png"), Ct));
        Assert.Equal(1, await later.CountDamagedAsync(P("/Work"), Ct));

        // Repaired in the database: the next read finds it, without a restart.
        await records.UpdateOneAsync(FilterDefinition<BsonDocument>.Empty, Builders<BsonDocument>.Update.Set("blob", original), cancellationToken: Ct);
        Assert.NotNull(await later.GetAttachmentAsync(P("/Work/a.png"), Ct));
        Assert.False(await later.IsDamagedAsync(P("/Work/a.png"), Ct));
        Assert.Equal(0, await later.CountDamagedAsync(P("/Work"), Ct));
    }

    /// <summary>A blob only a checkpoint holds, 31 days old: the file was removed and its trash entry expired.</summary>
    private async Task<(StoredAttachment Shot, IMongoCollection<BsonDocument> Blobs)> HeldByACheckpointAsync(VaultWorld world, VaultCatalog catalog, EncryptedNoteStore store)
    {
        var shot = await CreateAsync(store, "/Work/shot.png", Png(100));
        var checkpoint = new Checkpoint("before", P("/Work"), true, Writers.Dev, Now, []) { Attachments = [new(shot.Path, shot.Current)], Ref = WriterRef.Server };
        Assert.True(await store.TryAddCheckpointAsync(checkpoint, [], Ct));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { shot } }, Writers.Dev, WriterRef.Server, Now, Ct));
        _time.Advance(TimeSpan.FromDays(31));
        await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct);
        Assert.Empty(await store.ListAttachmentTrashAsync(null, Ct));
        return (shot, Raw(world, "blobs"));
    }

    private static async Task<DateTime> AtAsync(IMongoCollection<BsonDocument> blobs) =>
        (await blobs.Find(FilterDefinition<BsonDocument>.Empty).SingleAsync(Ct))["at"].ToUniversalTime();

    [Fact]
    public async Task A_commit_naming_a_blob_the_working_set_holds_writes_nothing_to_it()
    {
        var (world, catalog, store) = await WorldAsync();
        var (shot, blobs) = await HeldByACheckpointAsync(world, catalog, store);
        var at = await AtAsync(blobs);

        // The checkpoint holds the bytes: the commit reads their index entry only, and no sweep can run meanwhile.
        var restored = new StoredAttachment(shot.Path, shot.Current, 1, Writers.Dev, Now, [], null, Ref: WriterRef.Server);
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { restored } }, Writers.Dev, WriterRef.Server, Now, Ct));

        Assert.Equal(at, await AtAsync(blobs));
    }

    [Fact]
    public async Task A_commit_naming_a_blob_nothing_holds_any_more_makes_it_young_again()
    {
        var (world, catalog, store) = await WorldAsync();
        var (shot, blobs) = await HeldByACheckpointAsync(world, catalog, store);
        // A restore read the checkpoint; it is removed before the restore commits, and nothing else holds the bytes.
        var held = Assert.Single(Assert.Single(await store.ListCheckpointsAsync(P("/Work"), Ct)).Attachments);
        Assert.True(await store.TryRemoveCheckpointAsync("Work", "before", Ct));

        var restored = new StoredAttachment(held.Path, held.State, 1, Writers.Dev, Now, [], null, Ref: WriterRef.Server);
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { restored } }, Writers.Dev, WriterRef.Server, Now, Ct));

        // Within the sweep's grace again, whatever a sweep of another process knows of the records.
        Assert.Equal(Now, await AtAsync(blobs));
        Assert.Equal(Png(100), await ReadBlobAsync(store, shot.Current.BlobId));
    }

    [Fact]
    public async Task The_sweeps_candidates_are_read_from_the_index_alone()
    {
        var (world, catalog, store) = await WorldAsync();
        await store.PutBlobAsync("Work", Png(100, 1), Ct);
        await store.PutBlobAsync("Work", Png(100, 2), Ct);
        var vault = (await Raw(world, "blobs").Find(FilterDefinition<BsonDocument>.Empty).FirstAsync(Ct))["vault"];
        _time.Advance(TimeSpan.FromHours(1));

        var explain = await world.Db.RunCommandAsync<BsonDocument>(new BsonDocument
        {
            {
                "explain", new BsonDocument
                {
                    { "find", "blobs" },
                    { "filter", new BsonDocument { { "vault", vault }, { "at", new BsonDocument("$lt", Now - BlobSweep.Grace) } } },
                    { "projection", BlobSweep.CandidateProjection },
                    { "hint", BlobSweep.CandidateIndex },
                }
            },
            { "verbosity", "executionStats" },
        }, cancellationToken: Ct);

        var stats = explain["executionStats"].AsBsonDocument;
        Assert.Equal(2, stats["nReturned"].ToInt32());
        // Covered: no blob document is fetched to find the candidates.
        Assert.Equal(0, stats["totalDocsExamined"].ToInt32());
        // And the sweep reads them so: both are released.
        Assert.Equal(2, await Sweep(catalog).RunAsync(await VaultAsync(catalog), Now, Ct));
    }

    [Fact]
    public async Task A_file_and_a_folder_never_share_a_name_in_the_transaction()
    {
        // What the writers check before: here a write that raced past them, refused under the vault's gate.
        var (_, _, store) = await WorldAsync();
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/Work/v1.2/notes.md"), "n", 1, Writers.Dev, T0, [], Ref: WriterRef.Server), Ct));
        await CreateAsync(store, "/Work/Makefile", Png(64));

        var onFolder = await AttachmentAsync(store, "/Work/v1.2", Png(64));
        var belowFile = await AttachmentAsync(store, "/Work/Makefile/x.png", Png(64));

        Assert.Equal([P("/Work/v1.2")], await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { onFolder } }, Writers.Dev, WriterRef.Server, T0, Ct));
        Assert.Equal([P("/Work/Makefile")], await store.TryCommitAsync(new NoteBatch { AttachmentCreates = { belowFile } }, Writers.Dev, WriterRef.Server, T0, Ct));
        Assert.False(await store.TryCreateAsync(new StoredNote(P("/Work/Makefile/x.md"), "x", 1, Writers.Dev, T0, [], Ref: WriterRef.Server), Ct));
        Assert.Null(await store.GetAttachmentAsync(P("/Work/v1.2"), Ct));
        Assert.Null(await store.GetAsync(P("/Work/Makefile/x.md"), Ct));

        // The folder stays while its marker does (ADR 0072): removed in the same batch with what it holds, it makes room.
        var note = (await store.GetAsync(P("/Work/v1.2/notes.md"), Ct))!;
        Assert.Equal([P("/Work/v1.2")], await store.TryCommitAsync(new NoteBatch { Trashes = { note }, AttachmentCreates = { onFolder } }, Writers.Dev, WriterRef.Server, T0, Ct));
        var marker = (await store.GetAttachmentAsync(P("/Work/v1.2/.vaultkeep"), Ct))!;
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { Trashes = { note }, AttachmentTrashes = { marker }, AttachmentCreates = { onFolder } }, Writers.Dev, WriterRef.Server, T0, Ct));
    }

    [Fact]
    public async Task A_batch_of_many_paths_still_refuses_a_clash()
    {
        // Past the few paths checked one by one: the whole vault's folders are built, and the rule holds the same.
        var (_, _, store) = await WorldAsync();
        await CreateAsync(store, "/Work/Makefile", Png(64));
        var batch = new NoteBatch();
        for (var i = 0; i < 100; i++) batch.Creates.Add(new StoredNote(P($"/Work/many/n{i}.md"), "n", 1, Writers.Dev, T0, [], Ref: WriterRef.Server));
        batch.Creates.Add(new StoredNote(P("/Work/Makefile/x.md"), "x", 1, Writers.Dev, T0, [], Ref: WriterRef.Server));

        Assert.Equal([P("/Work/Makefile")], await store.TryCommitAsync(batch, Writers.Dev, WriterRef.Server, T0, Ct));
        Assert.Null(await store.GetAsync(P("/Work/many/n0.md"), Ct));
    }

    [Fact]
    public async Task Whether_blobs_are_stored_is_read_from_the_index_alone()
    {
        var (world, _, store) = await WorldAsync();
        await CreateAsync(store, "/Work/shot.png", Png(100));
        var blob = await Raw(world, "blobs").Find(FilterDefinition<BsonDocument>.Empty).SingleAsync(Ct);

        var explain = await world.Db.RunCommandAsync<BsonDocument>(new BsonDocument
        {
            {
                "explain", new BsonDocument
                {
                    { "find", "blobs" },
                    { "filter", new BsonDocument { { "vault", blob["vault"] }, { "bid", new BsonDocument("$in", new BsonArray { blob["bid"] }) } } },
                    { "projection", new BsonDocument { { "bid", 1 }, { "at", 1 }, { "_id", 0 } } },
                    { "hint", EncryptedNoteStore.BlobTimeIndex },
                }
            },
            { "verbosity", "executionStats" },
        }, cancellationToken: Ct);

        var stats = explain["executionStats"].AsBsonDocument;
        Assert.Equal(1, stats["nReturned"].ToInt32());
        // Covered: the entry is read from the index, no blob document is fetched.
        Assert.Equal(0, stats["totalDocsExamined"].ToInt32());
    }

    [Fact]
    public async Task A_restore_from_a_checkpoint_whose_blob_was_swept_meanwhile_is_refused()
    {
        var (world, _, store) = await WorldAsync();
        var shot = await CreateAsync(store, "/Work/shot.png", Png(100));
        var checkpoint = new Checkpoint("before", P("/Work"), true, Writers.Dev, Now, []) { Attachments = [new(shot.Path, shot.Current)], Ref = WriterRef.Server };
        Assert.True(await store.TryAddCheckpointAsync(checkpoint, [], Ct));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { shot } }, Writers.Dev, WriterRef.Server, Now, Ct));
        var held = Assert.Single(Assert.Single(await store.ListCheckpointsAsync(P("/Work"), Ct)).Attachments);
        // Between the restore's read and its commit, the checkpoint and the trash entry go, and a sweep with them.
        await Raw(world, "blobs").DeleteManyAsync(FilterDefinition<BsonDocument>.Empty, Ct);

        var restored = new StoredAttachment(held.Path, held.State, 1, Writers.Dev, Now, [], null, Ref: WriterRef.Server);
        var note = new StoredNote(P("/Work/a.md"), "a", 1, Writers.Dev, Now, [], Ref: WriterRef.Server);
        var refused = await Assert.ThrowsAsync<ContentMissingException>(
            () => store.TryCommitAsync(new NoteBatch { AttachmentCreates = { restored }, Creates = { note } }, Writers.Dev, WriterRef.Server, Now, Ct));

        Assert.Contains("/Work/shot.png", refused.Message, StringComparison.Ordinal);
        // Nothing of the batch was written, in MongoDB or the working set.
        var later = Store(world.Catalog(time: _time));
        Assert.Null(await later.GetAttachmentAsync(P("/Work/shot.png"), Ct));
        Assert.Null(await later.GetAsync(P("/Work/a.md"), Ct));
        Assert.Null(await store.GetAttachmentAsync(P("/Work/shot.png"), Ct));

        // Nor is a checkpoint made that names it.
        var again = checkpoint with { Name = "again" };
        await Assert.ThrowsAsync<ContentMissingException>(() => store.TryAddCheckpointAsync(again, [], Ct));
        Assert.DoesNotContain(await later.ListCheckpointsAsync(P("/Work"), Ct), c => c.Name == "again");
    }

    [Fact]
    public async Task A_file_read_waits_for_a_slot_only_while_blobs_are_decrypted()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var catalog = world.Catalog(time: _time, fileReads: 1);
        await catalog.CreateAsync("Work", Token, (_, _) => Task.CompletedTask, Ct);
        var store = Store(catalog);
        var a = await CreateAsync(store, "/Work/a.png", Png(100, 1));
        var b = await CreateAsync(store, "/Work/b.png", Png(100, 2));

        // An answer whose bytes are open but not yet sent (a slow download) holds no slot: another read goes ahead.
        await using var unread = await store.OpenBlobAsync("Work", a.Current.BlobId, Ct);
        await using var other = await Store(catalog).OpenBlobAsync("Work", b.Current.BlobId, Ct).WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.NotNull(other);

        // While a blob is read and decrypted, the slot is taken: a further read waits for it.
        await catalog.FileReads.WaitAsync(Ct);
        var waiting = store.OpenBlobAsync("Work", a.Current.BlobId, Ct);
        await Task.Delay(200, Ct);
        Assert.False(waiting.IsCompleted);
        catalog.FileReads.Release();
        await using var opened = await waiting.WaitAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.NotNull(opened);

        // A blob that isn't there gives its slot back too.
        Assert.Null(await store.OpenBlobAsync("Work", Convert.ToBase64String(new byte[32]), Ct));
        Assert.Equal(1, catalog.FileReads.CurrentCount);
    }
}
