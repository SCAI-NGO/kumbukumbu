// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Notes;

/// <summary>A changeset reverted in one batch, around what changed since (teamwork design §2, ADR 0126).</summary>
public class ChangesetReverterTests
{
    private readonly InMemoryNoteStore _store = new(
        ("/W/a.md", "a1"), ("/W/b.md", "b1"), ("/W/gone.md", "g1"), ("/W/old.md", "old"), ("/W/links.md", "see [[old]]"),
        ("/W/Board/Board.md", "## Todo\n"));

    private readonly FakeTimeProvider _time = new(InMemoryNoteStore.Seeded.AddDays(1));

    private static readonly ICaller Agent = new FixedCaller("claude") { Reference = WriterRef.ForOwner(WriterRef.Agent, "claude") };

    private static readonly ICaller Lea = new FixedCaller("lea") { Reference = WriterRef.ForOwner(WriterRef.Agent, "lea") };

    private static readonly ICaller Owner = new FixedCaller("chris") { Reference = WriterRef.ForOwner(WriterRef.Session, null) };

    private readonly Plans _plans = new();

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private NoteWriter Writer(ICaller caller) => new(_store, _time, caller);

    private ChangesetReverter Reverter(ICaller? caller = null) => new(_store, Writer(caller ?? Owner), _plans);

    private async Task<string> Version(string path) => (await _store.GetAsync(P(path), Ct))!.Version;

    private async Task Write(ICaller caller, string path, string content)
    {
        var existing = await _store.GetAsync(P(path), Ct);
        Assert.False((await Writer(caller).WriteAsync(path, content, existing?.Version, Ct)).IsError);
        _time.Advance(TimeSpan.FromSeconds(10));
    }

    private async Task Remove(ICaller caller, string path)
    {
        Assert.False((await Writer(caller).RemoveAsync(P(path), Ct)).IsError);
        _time.Advance(TimeSpan.FromSeconds(10));
    }

    private async Task Move(ICaller caller, string from, string to)
    {
        Assert.False((await new NoteMover(_store, _time, caller).MoveAsync(P(from), P(to), rewriteLinks: true, Ct)).IsError);
        _time.Advance(TimeSpan.FromSeconds(10));
    }

    /// <summary>The agent's session: two notes changed, one added, one deleted, one renamed (its link rewritten in another).</summary>
    private async Task<string> AgentSessionAsync()
    {
        await Write(Agent, "/W/a.md", "a2");
        await Write(Agent, "/W/b.md", "b2");
        await Write(Agent, "/W/new.md", "new");
        await Remove(Agent, "/W/gone.md");
        await Move(Agent, "/W/old.md", "/W/renamed.md");
        _time.Advance(TimeSpan.FromMinutes(30));
        return (await _store.GetAsync(P("/W/a.md"), Ct))!.Changeset!.Id;
    }

    private async Task<RevertPreview> PreviewAsync(string id, ICaller? caller = null)
    {
        var (preview, error) = await Reverter(caller).PreviewAsync("W", id, Ct);
        Assert.Null(error);
        return preview!;
    }

    private static IEnumerable<(RevertChangeKind, string, string?)> Shown(RevertPreview preview) =>
        preview.Changes.Select(c => (c.Kind, c.Path.Value, c.From?.Value));

    [Fact]
    public async Task The_preview_lists_every_file_and_the_apply_reverts_them_in_one_commit()
    {
        var id = await AgentSessionAsync();

        var preview = await PreviewAsync(id);

        Assert.Equal(
            [
                (RevertChangeKind.Back, "/W/a.md", null), (RevertChangeKind.Back, "/W/b.md", null), (RevertChangeKind.Restore, "/W/gone.md", null),
                (RevertChangeKind.Back, "/W/links.md", null), (RevertChangeKind.Trash, "/W/new.md", null), (RevertChangeKind.Move, "/W/old.md", "/W/renamed.md"),
            ],
            Shown(preview));
        Assert.Empty(preview.Skipped);
        Assert.NotNull(preview.Plan);

        var commits = _store.Commits;
        var result = await Reverter().ApplyAsync("W", id, preview.Plan!, Ct);

        Assert.False(result.Result.IsError, result.Result.Output);
        Assert.Equal(6, result.Reverted);
        Assert.Equal(commits + 1, _store.Commits);
        Assert.Equal("a1", await _store.ReadAsync(P("/W/a.md"), Ct));
        Assert.Equal("b1", await _store.ReadAsync(P("/W/b.md"), Ct));
        Assert.Equal("see [[old]]", await _store.ReadAsync(P("/W/links.md"), Ct));
        Assert.Equal("old", await _store.ReadAsync(P("/W/old.md"), Ct));
        Assert.Null(await _store.GetAsync(P("/W/renamed.md"), Ct));
        Assert.Null(await _store.GetAsync(P("/W/new.md"), Ct));
        Assert.Contains(await _store.ListTrashAsync(P("/W"), Ct), t => t.Note.Path == P("/W/new.md"));
        var gone = (await _store.GetAsync(P("/W/gone.md"), Ct))!;
        Assert.Equal(("g1", true), (gone.Content, gone.Restored));
        Assert.DoesNotContain(await _store.ListTrashAsync(P("/W"), Ct), t => t.Note.Path == P("/W/gone.md"));
        // Each note keeps the state it replaced, so the revert can itself be undone note by note.
        Assert.Contains((await _store.GetAsync(P("/W/a.md"), Ct))!.History, h => h.Content == "a2");
    }

    [Fact]
    public async Task The_revert_is_a_restore_row_of_its_own_without_a_changeset()
    {
        var id = await AgentSessionAsync();
        var preview = await PreviewAsync(id);

        await Reverter().ApplyAsync("W", id, preview.Plan!, Ct);

        var a = (await _store.GetAsync(P("/W/a.md"), Ct))!;
        Assert.Equal(("chris (restore)", (Changeset?)null), (a.LastWriter, a.Changeset));
        var notes = new List<StoredNote>();
        foreach (var path in await _store.ListNotesUnderAsync(P("/W"), Ct)) notes.Add((await _store.GetAsync(path, Ct))!);
        var rows = Activity.Rows(notes, await _store.ListTrashAsync(P("/W"), Ct), await _store.ListMovesAsync(P("/W"), Ct), null, 50);
        var revert = rows[0];
        Assert.Equal((null, true), (revert.Id, revert.Restore));
        Assert.Equal(6, revert.Files.Count);
        Assert.Contains(rows, r => r.Id == id);
    }

    [Fact]
    public async Task A_file_changed_since_by_anyone_is_named_and_left_as_it_is()
    {
        var id = await AgentSessionAsync();
        await Write(Lea, "/W/a.md", "lea's");
        // The agent's own later write counts as much as anyone's.
        _time.Advance(TimeSpan.FromMinutes(30));
        await Write(Agent, "/W/links.md", "see [[renamed]] and more");

        var preview = await PreviewAsync(id);

        Assert.Equal(
            [("/W/a.md", RevertSkipReason.Changed, "lea"), ("/W/links.md", RevertSkipReason.Changed, "claude")],
            preview.Skipped.Select(s => (s.Path.Value, s.Reason, s.By)));
        Assert.DoesNotContain(preview.Changes, c => c.Path == P("/W/a.md") || c.Path == P("/W/links.md"));

        Assert.False((await Reverter().ApplyAsync("W", id, preview.Plan!, Ct)).Result.IsError);
        Assert.Equal("lea's", await _store.ReadAsync(P("/W/a.md"), Ct));
        Assert.Equal("b1", await _store.ReadAsync(P("/W/b.md"), Ct));
    }

    [Fact]
    public async Task A_file_moved_or_deleted_since_is_named_and_left_as_it_is()
    {
        var id = await AgentSessionAsync();
        await Move(Lea, "/W/new.md", "/W/kept.md");
        await Remove(Lea, "/W/b.md");
        await Move(Lea, "/W/renamed.md", "/W/again.md");

        var preview = await PreviewAsync(id);

        Assert.Equal(
            [("/W/again.md", RevertSkipReason.Moved, "lea"), ("/W/b.md", RevertSkipReason.Deleted, "lea"), ("/W/kept.md", RevertSkipReason.Moved, "lea")],
            preview.Skipped.Where(s => s.Path != P("/W/links.md")).Select(s => (s.Path.Value, s.Reason, s.By)));
    }

    [Fact]
    public async Task A_path_taken_since_keeps_a_deleted_or_renamed_file_where_it_is()
    {
        var id = await AgentSessionAsync();
        await Write(Lea, "/W/gone.md", "someone else's");
        await Write(Lea, "/W/old.md", "another old");

        var preview = await PreviewAsync(id);

        Assert.Equal(
            [("/W/gone.md", RevertSkipReason.Taken, "lea"), ("/W/renamed.md", RevertSkipReason.Taken, "lea")],
            preview.Skipped.Select(s => (s.Path.Value, s.Reason, s.By)));
        Assert.DoesNotContain(preview.Changes, c => c.Kind is RevertChangeKind.Restore or RevertChangeKind.Move);
    }

    [Fact]
    public async Task A_place_the_revert_itself_empties_is_free()
    {
        // The agent renames a note and makes a new one at its old name: the revert trashes the new one and moves the old back.
        await Move(Agent, "/W/old.md", "/W/renamed.md");
        await Write(Agent, "/W/old.md", "agent's");
        var id = (await _store.GetAsync(P("/W/old.md"), Ct))!.Changeset!.Id;

        var preview = await PreviewAsync(id);

        Assert.Empty(preview.Skipped);
        Assert.False((await Reverter().ApplyAsync("W", id, preview.Plan!, Ct)).Result.IsError);
        Assert.Equal("old", await _store.ReadAsync(P("/W/old.md"), Ct));
        Assert.Null(await _store.GetAsync(P("/W/renamed.md"), Ct));
    }

    [Fact]
    public async Task A_state_before_that_the_history_no_longer_keeps_is_lost()
    {
        var changeset = new Changeset("c0ffee00c0ffee00", InMemoryNoteStore.Seeded);
        // Eleven states of one changeset, kept apart (as an upload's are): the oldest of them, before which nothing is kept.
        var history = Enumerable.Range(1, NoteWriter.HistoryLimit).Reverse()
            .Select(i => new HistoryEntry($"v{i}", "claude", InMemoryNoteStore.Seeded.AddSeconds(i), changeset, Agent.Reference)).ToList();
        _store.Put(new StoredNote(P("/W/full.md"), "v11", 12, "claude", InMemoryNoteStore.Seeded.AddSeconds(11), history, Changeset: changeset, Ref: Agent.Reference));

        var preview = await PreviewAsync(changeset.Id);

        Assert.Equal([("/W/full.md", RevertSkipReason.Lost, (string?)null)], preview.Skipped.Select(s => (s.Path.Value, s.Reason, s.By)));
        Assert.Null(preview.Plan);
    }

    [Fact]
    public async Task An_apply_after_a_change_since_the_preview_writes_nothing_and_names_the_file()
    {
        var id = await AgentSessionAsync();
        var preview = await PreviewAsync(id);
        await Write(Lea, "/W/a.md", "lea's");
        var commits = _store.Commits;

        var result = await Reverter().ApplyAsync("W", id, preview.Plan!, Ct);

        Assert.True(result.Result.IsError);
        Assert.Equal(ShellErrorKind.Conflict, result.Result.Kind);
        Assert.Equal(["/W/a.md"], result.Changed);
        Assert.Equal(commits, _store.Commits);
        Assert.Equal("b2", await _store.ReadAsync(P("/W/b.md"), Ct));

        // Preview again: the note is named, the rest goes back.
        var again = await PreviewAsync(id);
        Assert.Equal(RevertSkipReason.Changed, Assert.Single(again.Skipped).Reason);
        Assert.False((await Reverter().ApplyAsync("W", id, again.Plan!, Ct)).Result.IsError);
        Assert.Equal("b1", await _store.ReadAsync(P("/W/b.md"), Ct));
        Assert.Equal("lea's", await _store.ReadAsync(P("/W/a.md"), Ct));
    }

    [Fact]
    public async Task A_plan_is_applied_once_and_only_to_its_changeset()
    {
        var id = await AgentSessionAsync();
        var preview = await PreviewAsync(id);

        var other = await Reverter().ApplyAsync("W", "0123456789abcdef", preview.Plan!, Ct);
        Assert.Equal(ShellErrorKind.Invalid, other.Result.Kind);
        Assert.False((await Reverter().ApplyAsync("W", id, preview.Plan!, Ct)).Result.IsError);

        var twice = await Reverter().ApplyAsync("W", id, preview.Plan!, Ct);
        Assert.Contains("was already applied", twice.Result.Output);
        var unknown = await Reverter().ApplyAsync("W", id, "nonsense", Ct);
        Assert.Contains("unknown or expired plan", unknown.Result.Output);
    }

    [Fact]
    public async Task An_id_the_vaults_activity_does_not_have_is_not_found()
    {
        await AgentSessionAsync();

        var (preview, error) = await Reverter().PreviewAsync("W", "0123456789abcdef", Ct);

        Assert.Null(preview);
        Assert.Equal(ShellErrorKind.NotFound, error!.Kind);
    }

    [Fact]
    public async Task A_changeset_is_found_by_the_short_id_a_notes_history_shows()
    {
        var id = await AgentSessionAsync();
        var shortId = (await _store.GetAsync(P("/W/a.md"), Ct))!.Changeset!.Short;

        var preview = await PreviewAsync(shortId);

        Assert.Equal(6, preview.Changes.Count);
        Assert.False((await Reverter().ApplyAsync("W", shortId, preview.Plan!, Ct)).Result.IsError);
        // Shorter than that names no changeset.
        var (_, error) = await Reverter().PreviewAsync("W", id[..7], Ct);
        Assert.Equal(ShellErrorKind.NotFound, error!.Kind);
    }

    [Fact]
    public async Task Below_write_the_revert_is_refused()
    {
        var id = await AgentSessionAsync();
        var reader = new FixedCaller("reader", CanWriteVault: _ => false);

        var (_, error) = await Reverter(reader).PreviewAsync("W", id, Ct);

        Assert.Equal(Refusals.ReadOnly, error!.Code);
    }

    [Fact]
    public async Task Below_maintain_a_revert_that_writes_a_structural_file_is_refused_whole()
    {
        await Write(Agent, "/W/a.md", "a2");
        await Write(Agent, "/W/Board/Board.md", "## Todo\n## Done\n");
        var id = (await _store.GetAsync(P("/W/a.md"), Ct))!.Changeset!.Id;
        var writer = new FixedCaller("bob", LevelOf: _ => AccessLevel.Write);

        var (preview, error) = await Reverter(writer).PreviewAsync("W", id, Ct);

        Assert.Null(preview);
        Assert.Equal(Refusals.Structural, error!.Code);
        Assert.Contains("Board/Board.md", error.Output);
        var maintainer = new FixedCaller("max", LevelOf: _ => AccessLevel.Maintain);
        Assert.Equal(2, (await PreviewAsync(id, maintainer)).Changes.Count);
    }

    [Fact]
    public async Task A_structural_file_changed_since_does_not_stand_in_the_way()
    {
        await Write(Agent, "/W/a.md", "a2");
        await Write(Agent, "/W/Board/Board.md", "## Todo\n## Done\n");
        var id = (await _store.GetAsync(P("/W/a.md"), Ct))!.Changeset!.Id;
        await Write(Lea, "/W/Board/Board.md", "## Todo\n## Doing\n## Done\n");

        var preview = await PreviewAsync(id, new FixedCaller("bob", LevelOf: _ => AccessLevel.Write));

        Assert.Equal([(RevertChangeKind.Back, "/W/a.md", (string?)null)], Shown(preview));
    }

    [Fact]
    public async Task Attachments_follow_the_rules_of_notes()
    {
        var changed = _store.AddAttachment("/W/pic.png");
        var removed = _store.AddAttachment("/W/doc.pdf");
        var changeset = Changeset.New(_time.GetUtcNow().UtcDateTime);
        var at = _time.GetUtcNow().UtcDateTime;
        var bytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1 };
        var blob = await _store.PutBlobAsync("W", bytes, Ct);
        var state = new AttachmentState("image/png", bytes.Length, null, null, VersionToken.Of(bytes), blob);
        var added = new StoredAttachment(P("/W/new.png"), state, 1, "claude", at, [], changeset, Agent.Reference);
        var batch = new NoteBatch
        {
            AttachmentReplaces = { (changed, AttachmentWriter.Next(changed, state, "claude", Agent.Reference, at, changeset)) },
            AttachmentCreates = { added },
            AttachmentTrashes = { removed },
            Changeset = changeset,
        };
        Assert.Empty(await _store.TryCommitAsync(batch, "claude", Agent.Reference, at, Ct));
        _time.Advance(TimeSpan.FromMinutes(30));

        var preview = await PreviewAsync(changeset.Id);

        Assert.Equal(
            [(RevertChangeKind.Restore, "/W/doc.pdf", null), (RevertChangeKind.Trash, "/W/new.png", null), (RevertChangeKind.Back, "/W/pic.png", null)],
            Shown(preview));
        Assert.False((await Reverter().ApplyAsync("W", changeset.Id, preview.Plan!, Ct)).Result.IsError);
        Assert.Equal(changed.Version, (await _store.GetAttachmentAsync(P("/W/pic.png"), Ct))!.Version);
        Assert.True((await _store.GetAttachmentAsync(P("/W/doc.pdf"), Ct))!.Restored);
        Assert.Null(await _store.GetAttachmentAsync(P("/W/new.png"), Ct));
    }

    [Fact]
    public async Task A_folder_the_changeset_made_goes_once_nothing_else_is_in_it()
    {
        Assert.False((await Writer(Agent).ForAttachments()!.MakeFolderAsync(P("/W/Drafts"), Ct)).IsError);
        await Write(Agent, "/W/Drafts/one.md", "one");
        Assert.False((await Writer(Agent).ForAttachments()!.MakeFolderAsync(P("/W/Empty"), Ct)).IsError);
        var id = (await _store.GetAsync(P("/W/Drafts/one.md"), Ct))!.Changeset!.Id;
        _time.Advance(TimeSpan.FromMinutes(30));
        await Write(Lea, "/W/Empty/lea.md", "mine");

        var preview = await PreviewAsync(id);

        Assert.Equal(
            [(RevertChangeKind.Trash, "/W/Drafts/.vaultkeep", null), (RevertChangeKind.Trash, "/W/Drafts/one.md", null)],
            Shown(preview));
        var kept = Assert.Single(preview.Skipped);
        Assert.Equal(("/W/Empty/.vaultkeep", RevertSkipReason.Changed, "folder"), (kept.Path.Value, kept.Reason, kept.FileKind));
    }

    [Fact]
    public async Task A_folder_the_changeset_deleted_comes_back_with_what_was_in_it()
    {
        Assert.False((await Writer(Lea).ForAttachments()!.MakeFolderAsync(P("/W/Drafts"), Ct)).IsError);
        await Write(Lea, "/W/Drafts/one.md", "one");
        _time.Advance(TimeSpan.FromMinutes(30));
        var marker = (await _store.GetAttachmentAsync(P("/W/Drafts/.vaultkeep"), Ct))!;
        var note = (await _store.GetAsync(P("/W/Drafts/one.md"), Ct))!;
        var changeset = Changeset.New(_time.GetUtcNow().UtcDateTime);
        Assert.Empty(await _store.TryCommitAsync(
            new NoteBatch { Trashes = { note }, AttachmentTrashes = { marker }, Changeset = changeset }, "claude", Agent.Reference, _time.GetUtcNow().UtcDateTime, Ct));
        _time.Advance(TimeSpan.FromMinutes(30));

        var preview = await PreviewAsync(changeset.Id);

        Assert.Equal(
            [(RevertChangeKind.Restore, "/W/Drafts/.vaultkeep", null), (RevertChangeKind.Restore, "/W/Drafts/one.md", null)],
            Shown(preview));
        Assert.False((await Reverter().ApplyAsync("W", changeset.Id, preview.Plan!, Ct)).Result.IsError);
        Assert.NotNull(await _store.GetAttachmentAsync(P("/W/Drafts/.vaultkeep"), Ct));
        Assert.Equal("one", await _store.ReadAsync(P("/W/Drafts/one.md"), Ct));
    }

    [Fact]
    public async Task A_note_restored_in_the_changeset_goes_to_the_trash_again()
    {
        await Remove(Lea, "/W/gone.md");
        _time.Advance(TimeSpan.FromMinutes(30));
        Assert.False((await Writer(Agent).RestoreAsync(P("/W/gone.md"), null, Ct)).IsError);
        var id = (await _store.GetAsync(P("/W/gone.md"), Ct))!.Changeset!.Id;
        _time.Advance(TimeSpan.FromMinutes(30));

        var preview = await PreviewAsync(id);

        Assert.Equal([(RevertChangeKind.Trash, "/W/gone.md", (string?)null)], Shown(preview));
    }
}
