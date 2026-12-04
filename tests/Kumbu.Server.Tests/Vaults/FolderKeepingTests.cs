// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Vaults.VaultWorld;

namespace Kumbu.Server.Tests.Vaults;

/// <summary>Every folder holds its marker (ADR 0072): written wherever a folder comes into being, so a folder stays when
/// its last file leaves; and a vault from before gets the markers it lacks when it is opened.</summary>
[Collection("mongo")]
public sealed class FolderKeepingTests(MongoFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DateTime T0 = new(2026, 12, 4, 9, 0, 0, DateTimeKind.Utc);

    private readonly FakeTimeProvider _time = new(T0);

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    private async Task<(VaultWorld World, VaultCatalog Catalog, EncryptedNoteStore Store)> WorldAsync()
    {
        var world = new VaultWorld(fixture.NewDatabase());
        var catalog = world.Catalog(time: _time);
        await catalog.CreateAsync("Work", Token, (_, _) => Task.CompletedTask, Ct);
        return (world, catalog, Store(catalog));
    }

    private StoredNote Note(string path, string content = "# Plan\n") => new(P(path), content, 1, Writers.Dev, Now, [], Ref: WriterRef.Server);

    private static async Task<string[]> MarkersAsync(EncryptedNoteStore store) =>
        [.. (await store.ListAttachmentsUnderAsync(P("/Work"), Ct)).Where(a => FolderMarker.Is(a.Path)).Select(a => a.Path.Value).Order(StringComparer.Ordinal)];

    private Task<IReadOnlyList<Kumbu.Core.Paths.VaultPath>> CommitAsync(EncryptedNoteStore store, NoteBatch batch) =>
        store.TryCommitAsync(batch, Writers.Dev, WriterRef.Server, Now, Ct);

    [Fact]
    public async Task A_note_in_new_folders_brings_their_markers()
    {
        var (_, _, store) = await WorldAsync();

        Assert.True(await store.TryCreateAsync(Note("/Work/A/B/plan.md"), Ct));

        Assert.Equal(["/Work/A/.vaultkeep", "/Work/A/B/.vaultkeep"], await MarkersAsync(store));
        var marker = (await store.GetAttachmentAsync(P("/Work/A/B/.vaultkeep"), Ct))!;
        Assert.Equal(0, marker.Current.Size);
        Assert.Equal(FolderMarker.Version, marker.Current.Version);
        Assert.Equal(Writers.Dev, marker.LastWriter);
    }

    [Fact]
    public async Task A_note_in_the_vault_root_brings_no_marker()
    {
        var (_, _, store) = await WorldAsync();

        Assert.True(await store.TryCreateAsync(Note("/Work/plan.md"), Ct));

        Assert.Empty(await MarkersAsync(store));
    }

    [Fact]
    public async Task The_folder_stays_when_its_last_note_goes_to_the_trash()
    {
        var (_, _, store) = await WorldAsync();
        var note = Note("/Work/A/plan.md");
        Assert.True(await store.TryCreateAsync(note, Ct));

        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { (await store.GetAsync(note.Path, Ct))! } }));

        Assert.Null(await store.GetAsync(note.Path, Ct));
        Assert.Equal(["/Work/A/.vaultkeep"], await MarkersAsync(store));
    }

    [Fact]
    public async Task A_batch_marks_the_folders_it_places_files_in_once()
    {
        var (_, _, store) = await WorldAsync();
        var blob = await store.PutBlobAsync("Work", ReadOnlyMemory<byte>.Empty, Ct);
        // A batch that brings a marker of its own (the seeder's, a copy's) gets no second one.
        var own = new StoredAttachment(FolderMarker.In(P("/Work/A")), FolderMarker.State(blob), 1, Writers.Dev, Now, [], null, WriterRef.Server);

        Assert.Empty(await CommitAsync(store, new NoteBatch { Creates = { Note("/Work/A/one.md"), Note("/Work/A/C/two.md") }, AttachmentCreates = { own } }));

        Assert.Equal(["/Work/A/.vaultkeep", "/Work/A/C/.vaultkeep"], await MarkersAsync(store));
    }

    [Fact]
    public async Task A_move_marks_the_folder_it_moves_into_and_keeps_the_one_it_leaves()
    {
        var (_, _, store) = await WorldAsync();
        Assert.True(await store.TryCreateAsync(Note("/Work/A/plan.md"), Ct));
        var current = (await store.GetAsync(P("/Work/A/plan.md"), Ct))!;

        Assert.Empty(await CommitAsync(store, new NoteBatch { Moves = { (current, current with { Path = P("/Work/B/C/plan.md"), Revision = current.Revision + 1 }) } }));

        Assert.Equal(["/Work/A/.vaultkeep", "/Work/B/.vaultkeep", "/Work/B/C/.vaultkeep"], await MarkersAsync(store));
    }

    [Fact]
    public async Task A_note_restored_into_a_folder_that_went_to_the_trash_brings_the_folder_back()
    {
        var (_, _, store) = await WorldAsync();
        Assert.True(await store.TryCreateAsync(Note("/Work/A/plan.md"), Ct));
        var note = (await store.GetAsync(P("/Work/A/plan.md"), Ct))!;
        var marker = (await store.GetAttachmentAsync(P("/Work/A/.vaultkeep"), Ct))!;
        Assert.Empty(await CommitAsync(store, new NoteBatch { Trashes = { note }, AttachmentTrashes = { marker } }));
        Assert.Empty(await MarkersAsync(store));

        Assert.NotNull(await store.TryRestoreFromTrashAsync(note.Path, null, Writers.Dev, WriterRef.Server, Now, Changeset.New(Now), Ct));

        Assert.Equal(["/Work/A/.vaultkeep"], await MarkersAsync(store));
    }

    [Fact]
    public async Task A_vault_from_before_gets_the_markers_it_lacks_when_it_is_opened()
    {
        var (world, catalog, store) = await WorldAsync();
        Assert.True(await store.TryCreateAsync(Note("/Work/A/B/plan.md"), Ct));
        Assert.True(await store.TryCreateAsync(Note("/Work/C/idea.md"), Ct));
        Assert.True(await store.TryCreateAsync(Note("/Work/root.md"), Ct));
        // As a vault written before every folder held a marker: none of its derived folders has one.
        var vaultId = Assert.Single(await catalog.OpenAsync(Token, Ct)).Vault.Id;
        await world.Db.GetCollection<SealedDocument>("attachments").DeleteManyAsync(d => d.Vault == vaultId, Ct);

        // A second process opens it.
        var opened = Store(world.Catalog(time: _time));

        Assert.Equal(["/Work/A/.vaultkeep", "/Work/A/B/.vaultkeep", "/Work/C/.vaultkeep"], await MarkersAsync(opened));
        var marker = (await opened.GetAttachmentAsync(P("/Work/C/.vaultkeep"), Ct))!;
        Assert.Equal(Writers.Seed, marker.LastWriter);
    }

    [Fact]
    public async Task Opening_a_vault_again_adds_no_marker_twice()
    {
        var (world, catalog, store) = await WorldAsync();
        Assert.True(await store.TryCreateAsync(Note("/Work/A/plan.md"), Ct));
        var vaultId = Assert.Single(await catalog.OpenAsync(Token, Ct)).Vault.Id;
        await world.Db.GetCollection<SealedDocument>("attachments").DeleteManyAsync(d => d.Vault == vaultId, Ct);

        Assert.Equal(["/Work/A/.vaultkeep"], await MarkersAsync(Store(world.Catalog(time: _time))));
        Assert.Equal(["/Work/A/.vaultkeep"], await MarkersAsync(Store(world.Catalog(time: _time))));
        Assert.Equal(1, await world.Db.GetCollection<SealedDocument>("attachments").CountDocumentsAsync(d => d.Vault == vaultId, cancellationToken: Ct));
    }
}
