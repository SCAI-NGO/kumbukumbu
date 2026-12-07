// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Tests.Fakes;

namespace Kumbu.Core.Tests.Notes;

/// <summary>A batch brings notes back from the trash, with their history, or writes nothing.</summary>
public class NoteRestoreBatchTests
{
    private static readonly DateTime Now = new(2026, 12, 7, 9, 0, 0, DateTimeKind.Utc);

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static CancellationToken Ct => CancellationToken.None;

    /// <summary>A store with /work/a.md written twice and then trashed, and /work/b.md.</summary>
    private static async Task<(InMemoryNoteStore Store, TrashedNote Trashed)> TrashedAsync()
    {
        var store = new InMemoryNoteStore(("/work/a.md", "one"), ("/work/b.md", "b"));
        var a = (await store.GetAsync(P("/work/a.md"), Ct))!;
        var two = NoteWriter.Next(a, "two", "lea", WriterRef.Server, Now);
        Assert.True(await store.TryReplaceAsync(a, two, Ct));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { Trashes = { two } }, "lea", WriterRef.Server, Now, Ct));
        return (store, Assert.Single(await store.ListTrashAsync(P("/work"), Ct)));
    }

    private static StoredNote Back(TrashedNote trashed) => NoteWriter.Restored(trashed.Note, "dev (restore)", WriterRef.Server, Now.AddMinutes(1), null);

    [Fact]
    public async Task A_restore_removes_the_trash_entry_and_keeps_the_history()
    {
        var (store, trashed) = await TrashedAsync();

        Assert.Empty(await store.TryCommitAsync(new NoteBatch { Restores = { (trashed, Back(trashed)) } }, "dev (restore)", WriterRef.Server, Now, Ct));

        var back = (await store.GetAsync(P("/work/a.md"), Ct))!;
        Assert.Equal("two", back.Content);
        Assert.True(back.Restored);
        Assert.Contains(back.History, h => h.Content == "one");
        Assert.Empty(await store.ListTrashAsync(P("/work"), Ct));
    }

    [Fact]
    public async Task A_restore_whose_trash_entry_went_meanwhile_writes_nothing()
    {
        var (store, trashed) = await TrashedAsync();
        Assert.NotNull(await store.TryRestoreFromTrashAsync(P("/work/a.md"), null, "lea", WriterRef.Server, Now, Changeset.New(Now), Ct));
        var b = (await store.GetAsync(P("/work/b.md"), Ct))!;
        var commits = store.Commits;

        var batch = new NoteBatch { Restores = { (trashed, Back(trashed) with { Path = P("/work/a.md") }) }, Trashes = { b } };
        Assert.Equal([P("/work/a.md")], await store.TryCommitAsync(batch, "dev (restore)", WriterRef.Server, Now, Ct));

        Assert.Equal(commits, store.Commits);
        Assert.NotNull(await store.GetAsync(P("/work/b.md"), Ct));
    }

    [Fact]
    public async Task A_restore_onto_a_taken_path_writes_nothing()
    {
        var (store, trashed) = await TrashedAsync();
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/work/a.md"), "new", 1, "lea", Now, [], Ref: WriterRef.Server), Ct));
        var b = (await store.GetAsync(P("/work/b.md"), Ct))!;

        var batch = new NoteBatch { Restores = { (trashed, Back(trashed)) }, Trashes = { b } };
        Assert.Equal([P("/work/a.md")], await store.TryCommitAsync(batch, "dev (restore)", WriterRef.Server, Now, Ct));

        Assert.Equal("new", await store.ReadAsync(P("/work/a.md"), Ct));
        Assert.Single(await store.ListTrashAsync(P("/work"), Ct));
        Assert.NotNull(await store.GetAsync(P("/work/b.md"), Ct));
    }

    [Fact]
    public async Task A_restore_may_land_where_the_batch_trashes_a_note()
    {
        var (store, trashed) = await TrashedAsync();
        var taken = new StoredNote(P("/work/a.md"), "new", 1, "lea", Now, [], Ref: WriterRef.Server);
        Assert.True(await store.TryCreateAsync(taken, Ct));

        var batch = new NoteBatch { Restores = { (trashed, Back(trashed)) }, Trashes = { (await store.GetAsync(P("/work/a.md"), Ct))! } };
        Assert.Empty(await store.TryCommitAsync(batch, "dev (restore)", WriterRef.Server, Now, Ct));

        Assert.Equal("two", await store.ReadAsync(P("/work/a.md"), Ct));
        Assert.Equal("new", Assert.Single(await store.ListTrashAsync(P("/work"), Ct)).Note.Content);
    }
}
