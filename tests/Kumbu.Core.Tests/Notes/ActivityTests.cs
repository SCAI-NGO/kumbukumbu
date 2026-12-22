// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Notes;

/// <summary>A vault's note states, trash and move records, folded into changeset rows.</summary>
public class ActivityTests
{
    private static readonly DateTime T0 = new(2026, 10, 26, 9, 0, 0, DateTimeKind.Utc);
    private static readonly Changeset X = new("x0000000", T0);
    private static readonly Changeset Y = new("y0000000", T0.AddHours(2));

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static string V(string content) => VersionToken.Of(content);

    private static HistoryEntry H(string content, DateTime at, Changeset? cs = null, string by = "liz") => new(content, by, at, cs);

    private static StoredNote Note(string path, string content, DateTime at, Changeset? cs, params HistoryEntry[] history) =>
        new(P(path), content, history.Length + 1, "liz", at, history, Changeset: cs);

    private static IReadOnlyList<ActivityRow> Rows(
        IReadOnlyList<StoredNote> notes, IReadOnlyList<TrashedNote>? trash = null, IReadOnlyList<MoveRecord>? moves = null, DateTime? before = null, int limit = 50) =>
        Activity.Rows(notes, trash ?? [], moves ?? [], before, limit);

    [Fact]
    public void Writes_of_one_changeset_are_one_row_with_counts_by_kind()
    {
        var at = T0.AddMinutes(5);
        var seeded = T0.AddDays(-1);
        var notes = new[]
        {
            Note("/W/a.md", "a2", at, X, H("a1", seeded)),
            Note("/W/b.md", "b", at, X),
            // Moved without a new text: the note keeps its state.
            Note("/W/d.md", "c", seeded, null),
        };
        var trash = new[] { new TrashedNote(Note("/W/e.md", "e", seeded, null), "liz", at, X, Ref: WriterRef.Server) };
        var moves = new[] { new MoveRecord(P("/W/c.md"), P("/W/d.md"), "liz", at, X, Ref: WriterRef.Server) };

        var row = Rows(notes, trash, moves).First(r => r.Id == X.Id);

        Assert.Equal("liz", row.Writer);
        Assert.Equal(
            [("/W/a.md", ActivityFileKind.Changed, (string?)null), ("/W/b.md", ActivityFileKind.Added, null), ("/W/d.md", ActivityFileKind.Renamed, "/W/c.md"), ("/W/e.md", ActivityFileKind.Deleted, null)],
            row.Files.Select(f => (f.Path, f.Kind, f.From)));
        var a = row.Files[0];
        Assert.Equal((V("a2"), V("a1"), false), (a.Version, a.Before, a.BeforeLost));
        Assert.Null(row.Files[1].Before);
        var e = row.Files[3];
        Assert.Equal((null, V("e"), true), (e.Version, e.Before, e.Trashed));
    }

    [Fact]
    public void A_state_above_a_gap_has_lost_what_it_replaced()
    {
        var note = Note("/W/a.md", "a4", T0.AddHours(2), Y, H("a3", T0, X) with { Gap = true }, H("a1", T0.AddDays(-1)));

        var file = Assert.Single(Rows([note]).Single(r => r.Id == X.Id).Files);

        Assert.Equal((V("a3"), (string?)null, true), (file.Version, file.Before, file.BeforeLost));
        Assert.Equal(V("a3"), Assert.Single(Rows([note]).Single(r => r.Id == Y.Id).Files).Before);
    }

    [Fact]
    public void An_edit_and_a_rename_in_one_changeset_are_one_file()
    {
        var at = T0.AddMinutes(5);
        var notes = new[] { Note("/W/plan.md", "new text", at, X, H("old text", T0.AddDays(-1))) };
        var moves = new[] { new MoveRecord(P("/W/old.md"), P("/W/plan.md"), "liz", at, X, Ref: WriterRef.Server) };

        var row = Assert.Single(Rows(notes, moves: moves), r => r.Id == X.Id);

        var file = Assert.Single(row.Files);
        Assert.Equal(("/W/plan.md", ActivityFileKind.Renamed, "/W/old.md"), (file.Path, file.Kind, file.From));
        Assert.Equal((V("new text"), V("old text")), (file.Version, file.Before));
    }

    [Fact]
    public void Edits_of_a_note_deleted_later_still_show()
    {
        var trashed = Note("/W/a.md", "a2", T0.AddMinutes(1), X, H("a1", T0.AddDays(-1)));
        var trash = new[] { new TrashedNote(trashed, "liz", Y.Started, Y, Ref: WriterRef.Server) };

        var rows = Rows([], trash);

        var x = Assert.Single(rows, r => r.Id == X.Id);
        var edit = Assert.Single(x.Files);
        Assert.Equal(("/W/a.md", ActivityFileKind.Changed, true), (edit.Path, edit.Kind, edit.Trashed));
        Assert.Equal((V("a2"), V("a1")), (edit.Version, edit.Before));
        var y = Assert.Single(rows, r => r.Id == Y.Id);
        Assert.Equal(ActivityFileKind.Deleted, Assert.Single(y.Files).Kind);
        // Newest first.
        Assert.Equal(Y.Id, rows[0].Id);
    }

    [Fact]
    public void A_full_history_marks_the_oldest_change_as_before_lost()
    {
        var history = Enumerable.Range(0, NoteWriter.HistoryLimit)
            .Select(i => H($"v{i}", T0.AddHours(-i - 1), new Changeset($"c{i:D7}", T0.AddHours(-i - 1))))
            .ToArray();
        var notes = new[] { Note("/W/a.md", "now", T0, X, history) };

        var rows = Rows(notes);

        Assert.Equal(NoteWriter.HistoryLimit + 1, rows.Count);
        var oldest = Assert.Single(rows[^1].Files);
        Assert.Equal((ActivityFileKind.Changed, true, (string?)null, V("v9")), (oldest.Kind, oldest.BeforeLost, oldest.Before, oldest.Version));
        Assert.All(rows.Take(rows.Count - 1), r => Assert.False(Assert.Single(r.Files).BeforeLost));
    }

    [Fact]
    public void A_restore_is_a_row_of_its_own()
    {
        var notes = new[] { Note("/W/a.md", "a1", T0.AddMinutes(30), null, H("a2", T0.AddMinutes(1), X), H("a1", T0.AddDays(-1))) with { LastWriter = "liz (restore)" } };

        var rows = Rows(notes);

        Assert.Equal(3, rows.Count);
        var restore = rows[0];
        Assert.Null(restore.Id);
        Assert.Equal(("liz", true), (restore.Writer, restore.Restore));
        Assert.Equal((ActivityFileKind.Changed, V("a1"), V("a2")), (restore.Files[0].Kind, restore.Files[0].Version, restore.Files[0].Before));
    }

    [Fact]
    public void Rows_are_newest_first_and_paged_by_before()
    {
        var notes = new[]
        {
            Note("/W/a.md", "a", T0, new Changeset("c1", T0)),
            Note("/W/b.md", "b", T0.AddMinutes(20), new Changeset("c2", T0.AddMinutes(20))),
            Note("/W/c.md", "c", T0.AddMinutes(40), new Changeset("c3", T0.AddMinutes(40))),
        };

        var first = Rows(notes, limit: 2);
        Assert.Equal(["c3", "c2"], first.Select(r => r.Id));

        var next = Rows(notes, before: first[1].To, limit: 2);
        Assert.Equal(["c1"], next.Select(r => r.Id));
    }

    [Fact]
    public void A_pure_rename_compares_the_unchanged_text()
    {
        var notes = new[] { Note("/W/d.md", "c", T0.AddDays(-1), null) };
        var moves = new[] { new MoveRecord(P("/W/c.md"), P("/W/d.md"), "liz", T0, X, Ref: WriterRef.Server) };

        var file = Assert.Single(Assert.Single(Rows(notes, moves: moves), r => r.Id == X.Id).Files);

        Assert.Equal((ActivityFileKind.Renamed, V("c"), V("c"), "/W/d.md"), (file.Kind, file.Version, file.Before, file.To));
    }

    [Fact]
    public void Moves_and_removals_without_a_changeset_are_one_row_per_commit()
    {
        var moves = new[]
        {
            // One folder mv from before moves carried a changeset: one writer, one instant.
            new MoveRecord(P("/W/a.md"), P("/W/x/a.md"), "liz", T0, Ref: WriterRef.Server),
            new MoveRecord(P("/W/c.md"), P("/W/x/c.md"), "liz", T0, Ref: WriterRef.Server),
            // Another commit.
            new MoveRecord(P("/W/e.md"), P("/W/f.md"), "liz", T0.AddMinutes(1), Ref: WriterRef.Server),
        };

        var rows = Rows([], moves: moves);

        Assert.Equal([1, 2], rows.Select(r => r.Files.Count));
        Assert.All(rows, r => Assert.Null(r.Id));
    }

    [Fact]
    public void A_checkpoint_restore_is_one_row_marked_as_a_restore()
    {
        var at = T0.AddHours(1);
        var notes = Enumerable.Range(0, 60)
            .Select(i => Note($"/W/n{i:D2}.md", "then", at, null, H($"now {i}", T0, X)) with { LastWriter = "ada (restore)" })
            .ToArray();

        var rows = Rows(notes);

        var restore = rows[0];
        Assert.True(restore.Restore);
        Assert.Equal(("ada", 60), (restore.Writer, restore.Files.Count));
        Assert.False(rows.Single(r => r.Id == X.Id).Restore);
    }

    [Fact]
    public void Rows_ending_at_the_same_instant_page_by_their_key()
    {
        var notes = Enumerable.Range(0, 5)
            .Select(i => Note($"/W/n{i}.md", "x", T0, new Changeset($"c{i}", T0)))
            .ToArray();

        var shown = new List<ActivityRow>();
        DateTime? before = null;
        string? key = null;
        while (true)
        {
            var page = Activity.Rows(notes, [], [], before, 2, key);
            if (page.Count == 0) break;
            shown.AddRange(page);
            (before, key) = (page[^1].To, page[^1].Key);
        }

        Assert.Equal(["c0", "c1", "c2", "c3", "c4"], shown.Select(r => r.Id).Order());
        Assert.Equal(5, shown.Select(r => r.Key).Distinct().Count());
    }

    [Fact]
    public void A_note_renamed_and_moved_again_later_is_one_file()
    {
        var at = T0.AddMinutes(5);
        var notes = new[] { Note("/W/final.md", "new text", at, X, H("old text", T0.AddDays(-1))) };
        var moves = new[]
        {
            new MoveRecord(P("/W/old.md"), P("/W/plan.md"), "liz", at, X, Ref: WriterRef.Server),
            new MoveRecord(P("/W/plan.md"), P("/W/final.md"), "liz", Y.Started, Y, Ref: WriterRef.Server),
        };

        var rows = Rows(notes, moves: moves);

        var file = Assert.Single(Assert.Single(rows, r => r.Id == X.Id).Files);
        Assert.Equal(("/W/final.md", ActivityFileKind.Renamed, "/W/old.md", "/W/plan.md"), (file.Path, file.Kind, file.From, file.To));
        Assert.Equal((V("new text"), V("old text")), (file.Version, file.Before));
        var later = Assert.Single(Assert.Single(rows, r => r.Id == Y.Id).Files);
        Assert.Equal(("/W/final.md", "/W/plan.md", V("new text"), V("new text")), (later.Path, later.From, later.Version, later.Before));
    }

    [Fact]
    public void A_later_note_at_the_same_path_is_not_followed()
    {
        // a.md is renamed to b.md, b.md deleted; a new b.md is made and moved to c.md.
        var trashed = Note("/W/b.md", "first", T0, null);
        var notes = new[] { Note("/W/c.md", "second", T0.AddHours(2), null) };
        var trash = new[] { new TrashedNote(trashed, "liz", T0.AddHours(1), Y, Ref: WriterRef.Server) };
        var moves = new[]
        {
            new MoveRecord(P("/W/a.md"), P("/W/b.md"), "liz", T0.AddMinutes(1), X, Ref: WriterRef.Server),
            new MoveRecord(P("/W/b.md"), P("/W/c.md"), "liz", T0.AddHours(3), Ref: WriterRef.Server),
        };

        var file = Assert.Single(Assert.Single(Rows(notes, trash, moves), r => r.Id == X.Id).Files);

        Assert.Equal(("/W/b.md", V("first"), true), (file.Path, file.Version, file.Trashed));
    }

    [Fact]
    public async Task Activity_lists_an_upload_a_move_and_a_removal_of_an_image()
    {
        var store = new InMemoryNoteStore(("/W/plan.md", "plan\n"));
        var time = new FakeTimeProvider(T0);
        var caller = new FixedCaller(Writers.Dev);
        var files = new AttachmentWriter(store, store, time, caller);
        var ct = CancellationToken.None;
        byte[] png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1];
        var version = (await files.WriteAsync("/W/shot.png", png, (4, 3), null, ct)).Result.Version!.Token;
        await files.WriteAsync("/W/report.pdf", "%PDF-1.7"u8.ToArray(), null, null, ct);
        await new NoteWriter(store, time, caller).WriteAsync("/W/plan.md", "plan ![[shot.png]]\n", V("plan\n"), ct);
        time.Advance(TimeSpan.FromHours(1));
        Assert.False((await new NoteMover(store, time, caller).MoveAsync(P("/W/shot.png"), P("/W/pics/shot.png"), rewriteLinks: false, ct)).IsError);
        time.Advance(TimeSpan.FromHours(1));
        Assert.False((await files.RemoveAsync("/W/pics/shot.png", ct)).IsError);

        var notes = new List<StoredNote>();
        foreach (var path in await store.ListNotesUnderAsync(P("/W"), ct)) notes.Add((await store.GetAsync(path, ct))!);
        var rows = Activity.Rows(
            notes, await store.ListTrashAsync(P("/W"), ct), await store.ListMovesAsync(P("/W"), ct), null, 50,
            attachments: await store.ListAttachmentsUnderAsync(P("/W"), ct), attachmentTrash: await store.ListAttachmentTrashAsync(P("/W"), ct));

        // The removal, the move, the upload; then the seed of plan.md.
        Assert.Equal(4, rows.Count);
        var removal = Assert.Single(rows[0].Files);
        Assert.Equal(("/W/pics/shot.png", ActivityFileKind.Deleted, version, true, "image"), (removal.Path, removal.Kind, removal.Before, removal.Trashed, removal.FileKind));
        var move = Assert.Single(rows[1].Files);
        Assert.Equal(("/W/pics/shot.png", ActivityFileKind.Renamed, "/W/shot.png", version, "image"), (move.Path, move.Kind, move.From, move.Version, move.FileKind));
        // The upload shares the writer's changeset with the note written beside it.
        Assert.Equal(
            [("/W/pics/shot.png", ActivityFileKind.Added, "image"), ("/W/plan.md", ActivityFileKind.Changed, "note"), ("/W/report.pdf", ActivityFileKind.Added, "pdf")],
            rows[2].Files.Select(f => (f.Path, f.Kind, f.FileKind)));
        Assert.Equal((version, (string?)null), (rows[2].Files[0].Version, rows[2].Files[0].Before));
    }

    [Fact]
    public async Task Activity_lists_a_made_folder_in_the_writers_changeset()
    {
        var store = new InMemoryNoteStore(("/W/plan.md", "plan\n"));
        var time = new FakeTimeProvider(T0);
        var caller = new FixedCaller(Writers.Dev);
        var shell = new Kumbu.Core.Sh.Shell(store, new NoteWriter(store, time, caller), new NoteMover(store, time, caller));
        var ct = CancellationToken.None;
        await new NoteWriter(store, time, caller).WriteAsync("/W/plan.md", "plan 2\n", V("plan\n"), ct);
        Assert.False((await shell.RunAsync("mkdir /W/Drafts", ct)).IsError);

        async Task<IReadOnlyList<ActivityRow>> Fold()
        {
            var notes = new List<StoredNote>();
            foreach (var path in await store.ListNotesUnderAsync(P("/W"), ct)) notes.Add((await store.GetAsync(path, ct))!);
            return Activity.Rows(
                notes, await store.ListTrashAsync(P("/W"), ct), await store.ListMovesAsync(P("/W"), ct), null, 50,
                attachments: await store.ListAttachmentsUnderAsync(P("/W"), ct), attachmentTrash: await store.ListAttachmentTrashAsync(P("/W"), ct));
        }

        var made = (await Fold())[0];
        Assert.Equal(
            [("/W/Drafts/.vaultkeep", ActivityFileKind.Added, "folder"), ("/W/plan.md", ActivityFileKind.Changed, "note")],
            made.Files.Select(f => (f.Path, f.Kind, f.FileKind)));

        time.Advance(TimeSpan.FromHours(1));
        Assert.False((await shell.RunAsync("rm /W/Drafts", ct)).IsError);

        var removal = Assert.Single((await Fold())[0].Files);
        Assert.Equal(("/W/Drafts/.vaultkeep", ActivityFileKind.Deleted, "folder"), (removal.Path, removal.Kind, removal.FileKind));
    }

    /// <summary>A vault /W with a.md, worked on through the shell by one writer, and its activity.</summary>
    private sealed class Restoring
    {
        private readonly InMemoryNoteStore _store = new(("/W/a.md", "a\n"));
        private readonly NoteWriter _writer;
        private readonly Kumbu.Core.Sh.Shell _shell;

        public Restoring()
        {
            var caller = new FixedCaller(Writers.Dev);
            _writer = new NoteWriter(_store, Time, caller);
            _shell = new Kumbu.Core.Sh.Shell(_store, _writer, new NoteMover(_store, Time, caller));
        }

        public FakeTimeProvider Time { get; } = new(T0);

        public async Task Run(string line) => Assert.False((await _shell.RunAsync(line, CancellationToken.None)).IsError, line);

        public async Task Write(string path, string content)
        {
            var current = await _store.GetAsync(P(path), CancellationToken.None);
            Assert.False((await _writer.WriteAsync(path, content, current?.Version, CancellationToken.None)).IsError, path);
        }

        public async Task<IReadOnlyList<ActivityRow>> Rows()
        {
            var ct = CancellationToken.None;
            var notes = new List<StoredNote>();
            foreach (var path in await _store.ListNotesUnderAsync(P("/W"), ct)) notes.Add((await _store.GetAsync(path, ct))!);
            return Activity.Rows(notes, await _store.ListTrashAsync(P("/W"), ct), await _store.ListMovesAsync(P("/W"), ct), null, 50);
        }
    }

    [Fact]
    public async Task A_restore_from_the_trash_reads_as_a_restore()
    {
        var vault = new Restoring();
        await vault.Run("rm /W/a.md");
        vault.Time.Advance(TimeSpan.FromHours(1));
        await vault.Run("restore /W/a.md");

        var rows = await vault.Rows();

        var file = Assert.Single(rows[0].Files);
        Assert.Equal(("/W/a.md", ActivityFileKind.Restored, V("a\n"), V("a\n")), (file.Path, file.Kind, file.Version, file.Before));
        Assert.False(rows[0].Restore);
    }

    [Fact]
    public async Task An_attachment_restored_from_the_trash_reads_as_a_restore()
    {
        var store = new InMemoryNoteStore(("/W/plan.md", "plan\n"));
        var time = new FakeTimeProvider(T0);
        var caller = new FixedCaller(Writers.Dev);
        var files = new AttachmentWriter(store, store, time, caller);
        var shell = new Kumbu.Core.Sh.Shell(store, new NoteWriter(store, time, caller), new NoteMover(store, time, caller));
        var ct = CancellationToken.None;
        byte[] png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1];
        var version = (await files.WriteAsync("/W/shot.png", png, (4, 3), null, ct)).Result.Version!.Token;
        time.Advance(TimeSpan.FromHours(1));
        Assert.False((await shell.RunAsync("rm /W/shot.png", ct)).IsError);
        time.Advance(TimeSpan.FromHours(1));
        Assert.False((await shell.RunAsync("restore /W/shot.png", ct)).IsError);

        async Task<IReadOnlyList<ActivityRow>> Fold() => Activity.Rows(
            [], [], await store.ListMovesAsync(P("/W"), ct), null, 50,
            attachments: await store.ListAttachmentsUnderAsync(P("/W"), ct), attachmentTrash: await store.ListAttachmentTrashAsync(P("/W"), ct));

        var file = Assert.Single((await Fold())[0].Files);
        Assert.Equal(("/W/shot.png", ActivityFileKind.Restored, version, version, "image"), (file.Path, file.Kind, file.Version, file.Before, file.FileKind));

        // The next upload clears the flag: no row reads as a restore any more.
        time.Advance(TimeSpan.FromHours(1));
        Assert.False((await files.WriteAsync("/W/shot.png", png.Append((byte)2).ToArray(), (4, 3), version, ct)).Result.IsError);
        Assert.DoesNotContain(await Fold(), r => r.Files.Any(f => f.Kind == ActivityFileKind.Restored));
    }

    [Fact]
    public async Task A_text_changed_back_in_a_changeset_is_not_a_restore()
    {
        var vault = new Restoring();
        await vault.Write("/W/a.md", "b\n");
        await vault.Write("/W/a.md", "a\n");

        var file = Assert.Single((await vault.Rows())[0].Files);
        Assert.Equal((ActivityFileKind.Changed, V("a\n"), V("a\n")), (file.Kind, file.Version, file.Before));
    }

    [Fact]
    public async Task A_rename_takes_precedence_over_restored()
    {
        var vault = new Restoring();
        await vault.Run("rm /W/a.md");
        vault.Time.Advance(TimeSpan.FromHours(1));
        await vault.Run("restore /W/a.md");
        await vault.Run("mv /W/a.md /W/b.md");

        var file = Assert.Single((await vault.Rows())[0].Files);
        Assert.Equal(("/W/b.md", ActivityFileKind.Renamed, "/W/a.md"), (file.Path, file.Kind, file.From));
    }

    [Fact]
    public async Task A_write_removal_and_restore_in_one_changeset_stays_a_change()
    {
        var vault = new Restoring();
        await vault.Write("/W/a.md", "b\n");
        await vault.Run("rm /W/a.md");
        await vault.Run("restore /W/a.md");

        var file = Assert.Single((await vault.Rows())[0].Files);
        Assert.Equal((ActivityFileKind.Changed, V("b\n"), V("a\n")), (file.Kind, file.Version, file.Before));
    }

    [Fact]
    public async Task A_note_created_and_restored_in_one_changeset_stays_added()
    {
        var vault = new Restoring();
        await vault.Write("/W/n.md", "n\n");
        await vault.Run("rm /W/n.md");
        await vault.Run("restore /W/n.md");

        var file = Assert.Single((await vault.Rows())[0].Files);
        Assert.Equal(("/W/n.md", ActivityFileKind.Added, V("n\n")), (file.Path, file.Kind, file.Version));
    }
}
