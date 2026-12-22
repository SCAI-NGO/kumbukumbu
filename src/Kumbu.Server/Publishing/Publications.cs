// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Crypto;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;
using Kumbu.Server.Attachments;
using Kumbu.Server.OAuth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Publishing;

/// <summary>A new publication's link, shown once. Not logged: <see cref="ToString"/> leaves the link out.</summary>
/// <param name="Notes">The notes the copy holds, the start first; <paramref name="LeftOut"/>, the ones the walk left
/// behind; <paramref name="Added"/> and <paramref name="Removed"/>, what an update changed in the set.</param>
public sealed record PublishedNote(
    string Link, DateTime SnapshotAt, IReadOnlyList<string> Plain,
    IReadOnlyList<BundleNoteLine>? Notes = null, IReadOnlyList<BundleLeftOut>? LeftOut = null, IReadOnlyList<VaultPath>? Added = null, IReadOnlyList<VaultPath>? Removed = null)
{
    public override string ToString() => $"PublishedNote {{ SnapshotAt = {SnapshotAt:O}, Plain = [{string.Join(", ", Plain)}] }}";
}

/// <summary>A published note as the caller may see it: for a member only <see cref="Note"/> (publish spec §3.10);
/// <see cref="Link"/> only when asked for, and only for the owner; <see cref="ToString"/> leaves it out.</summary>
/// <para>For the owner also <see cref="Notes"/>, how many notes the copy holds, and the <see cref="Depth"/> and
/// <see cref="Without"/> an update walks with (Publish 2.0), and the note versions the copy was made from, the start
/// first (<see cref="Copied"/>), for comparing the copy with the notes now.</para>
public sealed record PublicationState(
    VaultPath Note, DateTime? SnapshotAt = null, bool? Older = null, DateTime? ChangedAt = null, string? PublishedBy = null, string? Link = null,
    int? Notes = null, int? Depth = null, IReadOnlyList<VaultPath>? Without = null, IReadOnlyList<(VaultPath Note, string Version)>? Copied = null,
    bool? Auto = null, DateTime? ExpiresAt = null, bool? Expired = null, bool? Locked = null)
{
    public override string ToString() =>
        $"PublicationState {{ Note = {Note}, SnapshotAt = {SnapshotAt:O}, Older = {Older}, ChangedAt = {ChangedAt:O}, PublishedBy = {PublishedBy} }}";
}

/// <summary>A skill's new link, shown once (Decision 15). Not logged: <see cref="ToString"/> leaves the link out.</summary>
public sealed record PublishedSkill(string Link, DateTime SnapshotAt)
{
    public override string ToString() => $"PublishedSkill {{ SnapshotAt = {SnapshotAt:O} }}";
}

/// <summary>A skill shared by link, for its owner: the entry's id, the folder in her view, when the copy was taken and
/// whether any file of the folder changed since. Never the link.</summary>
public sealed record SkillPublicationState(string Id, VaultPath Folder, DateTime SnapshotAt, bool Changed);

/// <summary>
/// Publishing, updating and withdrawing one note (publish spec §3.1–3.5), and a skill as a whole (skills design §3.12). Only the vault's owner, and only through a
/// caller that may publish there (<see cref="VaultAccess.MayPublish"/>); never what an unpublishable mark covers. The
/// copy is the note's fair copy (<see cref="FairCopies"/>) with the images it embeds, their metadata stripped, at most
/// <see cref="CopyLimit"/> bytes of them. Each change is one transaction under the vault's gate: the copy, its files,
/// the vault's record and the owner's vault event together. Paths in and out are in the caller's view; the record
/// holds them as the vault stores them. The code is never logged.
/// </summary>
internal sealed partial class Publications(VaultCatalog catalog, PublicationStore store, IMongoDatabase db, IOptions<KumbuOptions> options, TimeProvider time)
{
    public const string PdfsNotYet = PublishOutcome.PdfsNotYet;

    private const string ConflictSentence = "the vault's publications changed meanwhile; try again";

    /// <summary>The most entries the record's log keeps, the newest: the record is one document, and the full history
    /// stays in the vault's events (an event whose entry is gone reads as a publication that changed).</summary>
    internal const int LogLimit = 500;

    /// <summary>How long a kept removal of the same note by the same writer is folded into the last one recorded
    /// (<see cref="RecordKeptAsync"/>): the log keeps only its newest <see cref="LogLimit"/> entries, and a share that
    /// deletes a published note over and over mustn't push the owner's history out of it. An hour still tells her of a
    /// client that keeps at it, without one entry a minute.</summary>
    internal static readonly TimeSpan KeptFold = TimeSpan.FromHours(1);

    // A record that changes under each attempt is a vault being worked on hard; then the caller tries again.
    private const int Attempts = 3;

    /// <summary><c>Kumbu:Publish:Enabled</c>: off, nothing is published or updated; withdrawing still works.</summary>
    public bool Enabled => options.Value.Publish.Enabled;

    /// <summary>The most bytes of images one copy takes, after stripping; an image past it is plain text.</summary>
    internal long CopyLimit { get; init; } = 64L * 1024 * 1024;

    /// <summary>The most files a shared skill holds (Decision 29).</summary>
    internal int SkillFileLimit { get; init; } = 200;

    /// <summary>The most bytes a shared skill holds, its files together (Decision 29).</summary>
    internal long SkillByteLimit { get; init; } = 10L * 1024 * 1024;

    /// <summary>Where links point: <c>Kumbu:PublicUrl</c>, else the request's scheme and host.</summary>
    public static string BaseUrl(HttpContext http, KumbuOptions options) => OAuthUrls.Origin(http, options.PublicUrl);

    /// <summary>A mark covers its own path and, for a folder, everything below it; never a sibling that only starts alike.</summary>
    internal static bool Covered(IReadOnlyList<string> marks, string path) =>
        marks.Any(m => path.StartsWith(m, StringComparison.Ordinal) && (path.Length == m.Length || path[m.Length] == '/'));

    /// <summary>
    /// Publishes <paramref name="note"/> with the notes it reaches to <paramref name="depth"/> links, without
    /// <paramref name="without"/> (Publish 2.0). With <paramref name="expected"/> (the sorted paths a preview showed)
    /// nothing goes out unless the walk takes exactly those notes: <see cref="BundleChangedException"/> then.
    /// </summary>
    /// <para>With <paramref name="auto"/> the copy follows its notes from the start (ADR 0101); with
    /// <paramref name="expiresAt"/> its link stops working then, and with <paramref name="readerLock"/> it asks for a
    /// reader password (ADR 0128).</para>
    public async Task<PublishedNote> PublishAsync(
        VaultAccess access, EncryptedNoteStore notes, VaultPath note, string ownerId, string by, WriterRef byRef, string baseUrl, CancellationToken ct,
        int depth = 0, IReadOnlyList<VaultPath>? without = null, IReadOnlyList<string>? expected = null, bool auto = false,
        DateTime? expiresAt = null, ReaderLock? readerLock = null)
    {
        Check(access, publishing: true);
        CheckDepth(depth);
        CheckExpiry(expiresAt);
        var stored = access.ToVault(note);
        RequireNotInSkillPlace(access.Vault, stored, note);
        for (var attempt = 1; ; attempt++)
        {
            var current = await notes.GetAsync(note, ct) ?? throw NoSuchNote(note);
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            if (Find(record, stored) is not null)
            {
                throw new PublishRefusedException($"{note} is already published; publish update makes a new copy under the same link", ShellErrorKind.Conflict);
            }

            RequireNotMarked(record, stored, note);
            var walk = await CheckedWalkAsync(access, notes, record, note, depth, without ?? [], expected, ct);
            var made = await MakeAnyAsync(access, notes, current, record, walk, baseUrl, ct);
            var (code, key, at) = (ShareCode.New(), VaultCrypto.NewKey(), Now);
            var entry = new PublicationEntry(
                NewId(), stored.Value, code, key, at, current.Version, made.Made.Files, by, Ref(byRef),
                Depth: depth == 0 ? null : depth, Without: StoredWithout(access, without), Members: made.Members,
                Auto: auto ? true : null, Origin: auto ? OriginOf(baseUrl) : null, ExpiresAt: expiresAt, Locked: readerLock is null ? null : true);
            var log = LogEntry(PublishingKinds.Published, stored, at, by, byRef, null) with { Notes = made.Members is null ? null : walk.Notes.Count };
            var next = record with
            {
                Publications = [.. record.Publications, entry],
                Log = Appended(record.Log, log),
            };
            var written = await WriteAsync(access, attempt, async session =>
            {
                RequireUnchanged(access.Vault, stored, current, made);
                await store.InsertCopyAsync(session, access.Id, code, key, ownerId, made.Copy(at), made.Made.Bytes, ct, expiresAt, readerLock);
                await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
                return await notes.MarkCopiedAsync(session, access.Vault, Copied(stored, made), ct);
            }, ct);
            if (written) return new PublishedNote(ShareCode.Link(baseUrl, code), at, made.Made.Plain, walk.Notes, walk.LeftOut, [], []);
        }
    }

    /// <summary>A new copy under the same code, lookup and key (decision 15): the walk again, to the entry's depth and
    /// without its notes unless <paramref name="depth"/> or <paramref name="without"/> say otherwise.</summary>
    /// <para>An automatic update (<paramref name="auto"/>, ADR 0101) is logged with <see cref="UpdateReasons.Auto"/>, and
    /// folded into the note's last automatic update within <see cref="KeptFold"/>, which then raises no new event.</para>
    public async Task<PublishedNote> UpdateAsync(
        VaultAccess access, EncryptedNoteStore notes, VaultPath note, string by, WriterRef byRef, string baseUrl, CancellationToken ct,
        int? depth = null, IReadOnlyList<VaultPath>? without = null, IReadOnlyList<string>? expected = null, bool auto = false)
    {
        Check(access, publishing: true);
        if (depth is { } d) CheckDepth(d);
        var stored = access.ToVault(note);
        RequireNotInSkillPlace(access.Vault, stored, note);
        for (var attempt = 1; ; attempt++)
        {
            var current = await notes.GetAsync(note, ct) ?? throw NoSuchNote(note);
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            var entry = Find(record, stored) ?? throw NotPublished(note);
            RequireNotMarked(record, stored, note);
            var newDepth = depth ?? entry.Depth ?? 0;
            var newWithout = without ?? [.. (entry.Without ?? []).Select(w => access.ToCaller(Parse(w)))];
            var walk = await CheckedWalkAsync(access, notes, record, note, newDepth, newWithout, expected, ct);
            var made = await MakeAnyAsync(access, notes, current, record, walk, baseUrl, ct);
            var at = Now;
            var before = new[] { entry.Note }.Concat((entry.Members ?? []).Select(m => m.Note)).ToHashSet(StringComparer.Ordinal);
            var after = walk.Notes.Select(n => access.ToVault(n.Path).Value).ToHashSet(StringComparer.Ordinal);
            VaultPath[] added = [.. after.Except(before).Order(StringComparer.Ordinal).Select(p => access.ToCaller(Parse(p)))];
            VaultPath[] removed = [.. before.Except(after).Order(StringComparer.Ordinal).Select(p => access.ToCaller(Parse(p)))];
            var updated = entry with
            {
                SnapshotAt = at, NoteVersion = current.Version, Files = made.Made.Files, By = by, ByRef = Ref(byRef),
                Depth = newDepth == 0 ? null : newDepth, Without = StoredWithout(access, newWithout), Members = made.Members,
            };
            var bundled = made.Members is not null || entry.Members is not null;
            var log = LogEntry(PublishingKinds.Updated, stored, at, by, byRef, auto ? UpdateReasons.Auto : null) with
            {
                Notes = bundled ? walk.Notes.Count : null, Added = bundled ? added.Length : null, Removed = bundled ? removed.Length : null,
            };
            var folded = auto ? record.Log.LastOrDefault(l => l.Note == stored.Value) is { Kind: PublishingKinds.Updated, Reason: UpdateReasons.Auto } last
                && at - last.At < KeptFold ? last : null : null;
            var next = record with
            {
                Publications = [.. record.Publications.Select(p => p.Id == entry.Id ? updated : p)],
                Log = folded is null ? Appended(record.Log, log) : [.. record.Log.Select(l => ReferenceEquals(l, folded) ? log with { Id = folded.Id } : l)],
            };
            var written = await WriteAsync(access, attempt, async session =>
            {
                RequireUnchanged(access.Vault, stored, current, made);
                await store.ReplaceCopyAsync(session, entry.Code, entry.Key, made.Copy(at), made.Made.Bytes, ct);
                if (folded is null) await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
                return await notes.MarkCopiedAsync(session, access.Vault, Copied(stored, made), ct);
            }, ct);
            if (written) return new PublishedNote(ShareCode.Link(baseUrl, entry.Code), at, made.Made.Plain, walk.Notes, walk.LeftOut, added, removed);
        }
    }

    /// <summary>The copy, its files and its entry go; the log keeps the withdrawal. Also while switched off: it only
    /// reduces what is out. By the record's entry, so also when the note is gone.</summary>
    public async Task WithdrawAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath note, string by, WriterRef byRef, CancellationToken ct)
    {
        Check(access, publishing: false);
        var stored = access.ToVault(note);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            var entry = Find(record, stored) ?? throw (await notes.GetAsync(note, ct) is null ? NoSuchNote(note) : NotPublished(note));
            var next = record with
            {
                Publications = [.. record.Publications.Where(p => p.Id != entry.Id)],
                Log = Appended(record.Log, LogEntry(PublishingKinds.Withdrawn, stored, Now, by, byRef, WithdrawalReasons.ByRight)),
            };
            ObjectId? copy = null;
            var written = await WriteAsync(access, attempt, async session =>
            {
                copy = await store.DeleteCopyAsync(session, entry.Code, ct);
                await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct);
            if (!written) continue;
            if (copy is { } withdrawn) await store.DeleteAiLinksAsync([withdrawn], CancellationToken.None);
            return;
        }
    }

    /// <summary>
    /// A caller that may not withdraw the publication of <paramref name="note"/> tried to remove the note, which stays
    /// where it is (WebDAV design §3.6 case 6: a share's <c>DELETE</c>, held and not carried out): the attempt in the log,
    /// and the owner's vault event for it, in one transaction; the publication is as it was. Nothing if the note isn't
    /// published (any longer). No check of who may publish: it changes nothing that is out, and it only tells the owner.
    /// A share that tries again and again (a client retrying its sync) is recorded once per note per <see cref="KeptFold"/>.
    /// </summary>
    public async Task RecordKeptAsync(VaultAccess access, VaultPath note, string by, WriterRef byRef, CancellationToken ct)
    {
        var stored = access.ToVault(note);
        var reference = Ref(byRef);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            if (Find(record, stored) is null) return;
            var now = Now;
            // The last attempt on this note by this writer, not the last of all: alternating between notes mustn't defeat
            // the fold.
            if (record.Log.LastOrDefault(l => l.Kind == PublishingKinds.Kept && l.Note == stored.Value && l.By == by && l.ByRef == reference) is { } last
                && now - last.At < KeptFold)
            {
                return;
            }

            var next = record with { Log = Appended(record.Log, LogEntry(PublishingKinds.Kept, stored, now, by, byRef, null)) };
            var written = await WriteAsync(access, attempt, async session =>
            {
                await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct);
            if (written) return;
        }
    }

    /// <summary>The published notes at or below <paramref name="under"/>, in the caller's view: what a caller that may
    /// not withdraw them leaves where they are when it removes a folder (WebDAV design §3.6 case 6). A member learns no
    /// more of them than that they are published (publish spec §3.10).</summary>
    public async Task<IReadOnlyList<VaultPath>> PublishedUnderAsync(VaultAccess access, VaultPath under, CancellationToken ct)
    {
        var scope = access.ToVault(under).Value;
        var record = (await store.ReadAsync(null, access.Vault, ct)).Record;
        return [.. record.Publications.Where(p => p.Kind is null && Covered([scope], p.Note)).Select(p => access.ToCaller(Parse(p.Note)))];
    }

    /// <summary>The vault's unpublishable marks, in the caller's view; none for a member.</summary>
    public async Task<IReadOnlyList<VaultPath>> MarksAsync(VaultAccess access, CancellationToken ct) =>
        IsOwner(access) ? [.. (await store.ReadAsync(null, access.Vault, ct)).Record.Unpublishable.Select(m => access.ToCaller(Parse(m)))] : [];

    /// <summary>
    /// Sets or lifts the mark on <paramref name="path"/>: a note, a file, or a folder with something below it (publish
    /// spec §3.6). Setting one withdraws, in the same transaction, every publication whose note or any file it covers;
    /// lifting removes only that exact mark. Also while switched off: marks only reduce what can go out.
    /// </summary>
    public async Task SetUnpublishableAsync(
        VaultAccess access, EncryptedNoteStore notes, VaultPath path, bool marked, string by, WriterRef byRef, CancellationToken ct)
    {
        Check(access, publishing: false);
        var stored = access.ToVault(path);
        if (marked && !await ExistsAsync(notes, path, ct)) throw new PublishRefusedException($"{path}: no such note, file or folder", ShellErrorKind.NotFound);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            var has = record.Unpublishable.Contains(stored.Value, StringComparer.Ordinal);
            if (has == marked) return;
            if (!marked)
            {
                var lifted = record with { Unpublishable = [.. record.Unpublishable.Where(m => !string.Equals(m, stored.Value, StringComparison.Ordinal))] };
                if (await WriteAsync(access, attempt, session => store.WriteAsync(session, access.Vault, doc, lifted, ct), ct)) return;
                continue;
            }

            string[] marks = [.. record.Unpublishable, stored.Value];
            // A skill's link also goes for a mark on a file its copy doesn't hold yet: it is shared as a whole.
            var withdrawn = record.Publications.Where(p =>
                Covered(marks, p.Note) || p.Files.Any(f => Covered(marks, f.Path)) || (p.Kind == PublicationKinds.Skill && Covered([p.Note], stored.Value))).ToList();
            var at = Now;
            var logged = withdrawn.Select(p => LogEntry(PublishingKinds.Withdrawn, Parse(p.Note), at, by, byRef, WithdrawalReasons.Unpublishable)).ToList();
            var next = record with
            {
                Publications = [.. record.Publications.Except(withdrawn)],
                Unpublishable = marks,
                Withdrawn = WithdrawnWith(record.Withdrawn, withdrawn.Where(p => p.Kind == PublicationKinds.Skill).Select(p => p.Note)),
                Log = Appended(record.Log, [.. logged]),
            };
            // A note inside a bundle leaves its copy at once, the bundle stays (Publish 2.0 decision 3).
            var pruning = next.Publications.Where(p => p.Members?.Any(m => Covered(marks, m.Note)) == true).ToList();
            var copies = new List<ObjectId>();
            var written = await WriteAsync(access, attempt, async session =>
            {
                copies.Clear();
                foreach (var (entry, log) in withdrawn.Zip(logged))
                {
                    if (await store.DeleteCopyAsync(session, entry.Code, ct) is { } id) copies.Add(id);
                    await EventAsync(session, access, log, ct);
                }

                var final = next;
                foreach (var entry in pruning)
                {
                    var leaving = entry.Members!.Where(m => Covered(marks, m.Note)).Select(m => m.Note).ToHashSet(StringComparer.Ordinal);
                    (final, var log) = await PrunedRecordAsync(session, final, entry, leaving, WithdrawalReasons.Unpublishable, at, by, byRef, ct);
                    await EventAsync(session, access, log, ct);
                }

                await store.WriteAsync(session, access.Vault, doc, final, ct);
            }, ct);
            if (!written) continue;
            await store.DeleteAiLinksAsync(copies, CancellationToken.None);
            return;
        }
    }

    /// <summary>
    /// What a batch of the note store does to the vault's publications and marks (publish spec §3.6, §3.7), in the
    /// batch's own transaction, under the vault's gate; <paramref name="batch"/> in stored paths. Marks follow what moves:
    /// a note's or file's mark to its target, a folder's to the folder it was renamed to (<see cref="Followed"/>). Only
    /// the owner's session can lift a mark (<paramref name="bySession"/>); for anyone else, each note or file the batch
    /// moves out from under a mark takes a mark of its own along. A publication whose note goes to the trash is withdrawn (<c>removed</c>), one whose note or file lands
    /// under a mark too (<c>unpublishable</c>); otherwise it follows its note and files, under the same link. Edits
    /// never touch one, and only the owner's session, her key with "May publish" or her device may withdraw a note's:
    /// anyone else gets <see cref="PublishedNoteException"/>, which aborts the batch. A skill's link follows its folder to
    /// another skill folder of the vault and is withdrawn by any writer's batch that trashes its <c>SKILL.md</c> or takes
    /// it out of a skill folder (<c>removed</c>), or lands any of its files under a mark (Decision 31); the record's sealed
    /// skill state follows and goes with the folder the same way (<see cref="SkillFolderAfter"/>). Returns the ids of the
    /// publications withdrawn, whose AI links go once the batch is committed (<see cref="DeleteAiLinksAsync"/>).
    /// </summary>
    internal async Task<IReadOnlyList<ObjectId>> FollowAsync(
        IClientSessionHandle session, VaultAccess access, bool device, bool bySession, NoteBatch batch, string by, WriterRef byRef, DateTime at, CancellationToken ct)
    {
        if (batch.Trashes.Count == 0 && batch.Moves.Count == 0 && batch.AttachmentMoves.Count == 0) return [];
        var (doc, record) = await store.ReadAsync(session, access.Vault, ct);
        if (record.Publications.Count == 0 && record.Unpublishable.Count == 0 && record.SkillCodes.Count == 0 && record.Origins.Count == 0
            && record.Updates.Count == 0 && record.Skipped.Count == 0 && record.Withdrawn.Count == 0)
        {
            return [];
        }

        var moved = batch.Moves.Select(m => (From: m.Current.Path.Value, To: m.Target.Path.Value))
            .Concat(batch.AttachmentMoves.Select(m => (From: m.Current.Path.Value, To: m.Target.Path.Value)))
            .ToDictionary(m => m.From, m => m.To, StringComparer.Ordinal);
        var trashed = batch.Trashes.Select(t => t.Path.Value).ToHashSet(StringComparer.Ordinal);
        var paths = new Lazy<BatchPaths>(() => BatchPaths.Of(access.Vault, batch));
        IReadOnlyList<string> marks = [.. record.Unpublishable.SelectMany(m => Followed(m, moved, paths)).Distinct(StringComparer.Ordinal)];
        if (!(bySession && IsOwner(access)))
        {
            marks = [.. marks, .. moved.Where(m => Covered(record.Unpublishable, m.Key) && !Covered(marks, m.Value)).Select(m => m.Value)];
        }

        // A path is newly covered when it moved under a mark, or a mark that moved now covers it.
        bool Newly(string from, string to) => Covered(marks, to) && (from != to || !Covered(record.Unpublishable, to));

        var kept = new List<PublicationEntry>();
        var withdrawn = new List<(PublicationEntry Entry, string Reason)>();
        var pruning = new List<(string Id, HashSet<string> Leaving, string Reason)>();
        foreach (var entry in record.Publications)
        {
            var files = entry.Files.Select(f => f with { Path = moved.GetValueOrDefault(f.Path, f.Path) }).ToList();
            if (entry.Kind == PublicationKinds.Skill)
            {
                if (SkillFolderAfter(access.Vault, entry.Note, moved, trashed) is not { } folder) withdrawn.Add((entry, WithdrawalReasons.Removed));
                else if (entry.Files.Zip(files).Any(f => Newly(f.First.Path, f.Second.Path))) withdrawn.Add((entry, WithdrawalReasons.Unpublishable));
                else kept.Add(folder == entry.Note && files.SequenceEqual(entry.Files) ? entry : entry with { Note = folder, Files = files });
                continue;
            }

            var note = moved.GetValueOrDefault(entry.Note, entry.Note);
            if (trashed.Contains(entry.Note)) withdrawn.Add((entry, WithdrawalReasons.Removed));
            // A skill is shared as a whole, by link; a note that lands in a skill's place is no longer a note publication.
            else if (note != entry.Note && InSkillPlace(access.Vault, Parse(note))) withdrawn.Add((entry, WithdrawalReasons.Removed));
            else if (Newly(entry.Note, note) || entry.Files.Zip(files).Any(f => Newly(f.First.Path, f.Second.Path))) withdrawn.Add((entry, WithdrawalReasons.Unpublishable));
            else
            {
                var stays = note == entry.Note && files.SequenceEqual(entry.Files) ? entry : entry with { Note = note, Files = files };
                // A bundle's other notes follow their moves; one removed, moved under a mark or into a skill's place
                // leaves the copy at once, with whatever it alone reached (Publish 2.0 decision 3).
                if (entry.Members is { Count: > 0 } members)
                {
                    var leaving = new HashSet<string>(StringComparer.Ordinal);
                    var removed = false;
                    List<BundleMember> after = [];
                    foreach (var member in members)
                    {
                        var to = moved.GetValueOrDefault(member.Note, member.Note);
                        if (trashed.Contains(member.Note)) (removed, _) = (true, leaving.Add(to));
                        else if ((to != member.Note && InSkillPlace(access.Vault, Parse(to))) || Newly(member.Note, to)) leaving.Add(to);
                        after.Add(to == member.Note ? member : member with { Note = to });
                    }

                    if (!after.SequenceEqual(members)) stays = stays with { Members = after };
                    if (leaving.Count > 0) pruning.Add((stays.Id, leaving, removed ? WithdrawalReasons.Removed : WithdrawalReasons.Unpublishable));
                }

                kept.Add(stays);
            }
        }

        // A skill's link goes whoever changes its folder (Decision 31); only a note's publication holds the write back.
        if (withdrawn.FirstOrDefault(w => w.Entry.Kind is null).Entry is { } held && !(IsOwner(access) && (access.MayPublish || device)))
        {
            var shown = access.ToCaller(Parse(held.Note));
            throw new PublishedNoteException(access.Membership is not null
                ? $"{shown} is published by the vault's owner; only the owner can remove it or move it into an unpublishable folder"
                : $"{shown} is published, and {(access.ViaShare ? "a WebDAV share never publishes" : $"this key may not publish in {access.Name}")}, so it can't withdraw it either; withdraw it first with a key that may publish (publish rm) or in the web app");
        }

        // The sealed skill state, by folder, follows the folder as a link does and goes with it.
        string? After(string folder) => SkillFolderAfter(access.Vault, folder, moved, trashed);
        // A withdrawn link's folder is remembered where its SKILL.md went to the trash too: restored or written anew, it warns.
        string? Stays(string folder) => After(folder) ?? (trashed.Contains(folder + "/" + SkillPaths.Manifest) ? folder : null);
        var next = record with
        {
            Publications = kept,
            Unpublishable = marks,
            SkillCodes = [.. record.SkillCodes.Select(c => After(c.Path) is { } to ? c with { Path = to } : null).OfType<SkillCode>()],
            Origins = [.. record.Origins.Select(o => After(o.Path) is { } to ? o with { Path = to } : null).OfType<SkillOrigin>()],
            Updates = [.. record.Updates.Select(After).OfType<string>()],
            Skipped = [.. record.Skipped.Select(k => After(k.Path) is { } to ? k with { Path = to } : null).OfType<SkippedUpdate>()],
            Withdrawn = WithdrawnWith(
                [.. record.Withdrawn.Select(Stays).OfType<string>()],
                withdrawn.Where(w => w.Entry.Kind == PublicationKinds.Skill).Select(w => Stays(w.Entry.Note) ?? w.Entry.Note)),
        };
        if (withdrawn.Count == 0 && pruning.Count == 0 && marks.SequenceEqual(record.Unpublishable) && kept.SequenceEqual(record.Publications)
            && next.SkillCodes.SequenceEqual(record.SkillCodes) && next.Origins.SequenceEqual(record.Origins)
            && next.Updates.SequenceEqual(record.Updates) && next.Skipped.SequenceEqual(record.Skipped) && next.Withdrawn.SequenceEqual(record.Withdrawn))
        {
            return [];
        }

        // Each withdrawal is logged under the path its note had before the batch.
        var logged = withdrawn.Select(w => LogEntry(PublishingKinds.Withdrawn, Parse(w.Entry.Note), at, by, byRef, w.Reason)).ToList();
        var copies = new List<ObjectId>();
        foreach (var ((entry, _), log) in withdrawn.Zip(logged))
        {
            if (await store.DeleteCopyAsync(session, entry.Code, ct) is { } id) copies.Add(id);
            await EventAsync(session, access, log, ct);
        }

        var final = next with { Log = Appended(record.Log, [.. logged]) };
        foreach (var (id, leaving, reason) in pruning)
        {
            (final, var log) = await PrunedRecordAsync(session, final, final.Publications.Single(p => p.Id == id), leaving, reason, at, by, byRef, ct);
            await EventAsync(session, access, log, ct);
        }

        await store.WriteAsync(session, access.Vault, doc, final, ct);
        return copies;
    }

    /// <summary>The AI links of the publications <see cref="FollowAsync"/> withdrew, once the batch is committed.</summary>
    internal Task DeleteAiLinksAsync(IReadOnlyCollection<ObjectId> publications) => store.DeleteAiLinksAsync(publications, CancellationToken.None);

    /// <summary>
    /// Where the skill folder <paramref name="folder"/> (stored) is after the batch, by its <c>SKILL.md</c>: where it was
    /// while the batch leaves that alone, the folder it moves to when that is a skill folder of the vault, and null when
    /// the batch trashes it or moves it anywhere else (out of a skill location, deeper down, or under another name).
    /// </summary>
    private static string? SkillFolderAfter(UnlockedVault vault, string folder, IReadOnlyDictionary<string, string> moved, IReadOnlySet<string> trashed)
    {
        var manifest = folder + "/" + SkillPaths.Manifest;
        if (trashed.Contains(manifest)) return null;
        if (!moved.TryGetValue(manifest, out var to)) return folder;
        var target = Parse(to);
        if (target.Segments[^1] != SkillPaths.Manifest) return null;
        var parent = to[..^(SkillPaths.Manifest.Length + 1)];
        return SkillPaths.FolderOf(target, vault.Kind == VaultKinds.Skills ? vault.Name : null)?.Value == parent ? parent : null;
    }

    /// <summary>
    /// A mark after the batch. A note's or file's goes to its target. A folder's M goes to N only for a real rename:
    /// everything the batch moves from under <c>M/</c> lands under <c>N/</c> with the same rest, and after the batch
    /// nothing else is under <c>N/</c>. While something live stays under <c>M/</c>, M stays alone; while only the trash
    /// holds something there, both stay marked, so that what comes back from the trash is covered too. Folder markers
    /// count as files. The vault's paths are read only for a folder mark with something moved from under it.
    /// </summary>
    private static IEnumerable<string> Followed(string mark, IReadOnlyDictionary<string, string> moved, Lazy<BatchPaths> paths)
    {
        if (moved.TryGetValue(mark, out var target)) return [target];
        var prefix = mark + "/";
        string? folder = null;
        var landed = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (from, to) in moved)
        {
            if (!from.StartsWith(prefix, StringComparison.Ordinal)) continue;
            var rest = from[mark.Length..];
            if (!to.EndsWith(rest, StringComparison.Ordinal) || to.Length == rest.Length) return [mark];
            var into = to[..^rest.Length];
            if (folder is not null && folder != into) return [mark];
            folder = into;
            landed.Add(to);
        }

        if (folder is null) return [mark];
        var (after, trash) = paths.Value;
        var under = folder + "/";
        if (after.Any(p => p.StartsWith(prefix, StringComparison.Ordinal) || (p.StartsWith(under, StringComparison.Ordinal) && !landed.Contains(p)))) return [mark];
        return trash.Any(p => p.StartsWith(prefix, StringComparison.Ordinal)) ? [mark, folder] : [folder];
    }

    /// <summary>The vault's notes and files as the batch leaves them, and the paths its trash holds then, from the
    /// working set as it is before the batch applies.</summary>
    private sealed record BatchPaths(HashSet<string> After, HashSet<string> Trash)
    {
        public static BatchPaths Of(UnlockedVault vault, NoteBatch batch)
        {
            var after = vault.Notes.Keys.Concat(vault.Attachments.Keys).Select(p => p.Value).ToHashSet(StringComparer.Ordinal);
            var trashed = batch.Trashes.Select(n => n.Path.Value).Concat(batch.AttachmentTrashes.Select(a => a.Path.Value)).ToList();
            after.ExceptWith(trashed.Concat(batch.Moves.Select(m => m.Current.Path.Value)).Concat(batch.AttachmentMoves.Select(m => m.Current.Path.Value)));
            after.UnionWith(batch.Creates.Select(n => n.Path.Value).Concat(batch.Restores.Select(r => r.Restored.Path.Value))
                .Concat(batch.AttachmentCreates.Select(a => a.Path.Value))
                .Concat(batch.AttachmentRestores.Select(r => r.Restored.Path.Value))
                .Concat(batch.Moves.Select(m => m.Target.Path.Value)).Concat(batch.AttachmentMoves.Select(m => m.Target.Path.Value)));
            var trash = vault.Trash.Select(t => t.Trashed.Note.Path.Value).Concat(vault.AttachmentTrash.Select(t => t.Trashed.Attachment.Path.Value))
                .Concat(trashed).ToHashSet(StringComparer.Ordinal);
            return new BatchPaths(after, trash);
        }
    }

    /// <summary>A note, a file, or a folder with notes or files below it, as <c>cd</c> finds one.</summary>
    private static async Task<bool> ExistsAsync(EncryptedNoteStore notes, VaultPath path, CancellationToken ct) =>
        await notes.GetAsync(path, ct) is not null
        || await notes.GetAttachmentAsync(path, ct) is not null
        || (await notes.ListNotesUnderAsync(path, ct)).Count > 0
        || (await notes.ListAttachmentsUnderAsync(path, ct)).Count > 0;

    /// <summary>The log entry's event, in the same transaction as the record (publish decision 8): its id alone.</summary>
    private Task EventAsync(IClientSessionHandle session, VaultAccess access, PublishingLogEntry log, CancellationToken ct) =>
        VaultEvents.RecordAsync(db, session, access.Id, EventKind(log), null, log.At, null, ct, entry: log.Id);

    private static string EventKind(PublishingLogEntry log) => log.Kind switch
    {
        PublishingKinds.Published => VaultEvents.NotePublished,
        PublishingKinds.Updated => VaultEvents.PublicationUpdated,
        PublishingKinds.Kept => VaultEvents.PublishedNoteKept,
        _ => VaultEvents.PublicationWithdrawn,
    };

    /// <summary>The publications at or below <paramref name="under"/>. With <paramref name="linkBase"/> the owner's
    /// states carry the link (only her session's single-note read gives one).</summary>
    public async Task<IReadOnlyList<PublicationState>> ListAsync(
        VaultAccess access, EncryptedNoteStore notes, VaultPath under, string? linkBase, CancellationToken ct)
    {
        // The root holds the whole vault; the record is the vault's alone.
        var scope = under.IsRoot ? null : access.ToVault(under).Value;
        var record = (await store.ReadAsync(null, access.Vault, ct)).Record;
        var states = new List<PublicationState>();
        foreach (var entry in record.Publications.Where(p => p.Kind is null && (scope is null || Covered([scope], p.Note))).OrderBy(p => p.Note, StringComparer.Ordinal))
        {
            states.Add(await StateOfAsync(access, notes, entry, linkBase, ct));
        }

        return states;
    }

    /// <summary>Every note published inside a bundle at or below <paramref name="under"/> but its start, with the start
    /// for the owner (Publish 2.0 decision 7). A member learns as much as of a note published alone: that it is
    /// published, once, with no start, as the start would tell her which of her notes link to it.</summary>
    public async Task<IReadOnlyList<(VaultPath Note, VaultPath? Start)>> BundledAsync(VaultAccess access, VaultPath under, CancellationToken ct)
    {
        var scope = under.IsRoot ? null : access.ToVault(under).Value;
        var record = (await store.ReadAsync(null, access.Vault, ct)).Record;
        var owner = IsOwner(access);
        return [.. record.Publications.Where(p => p.Kind is null)
            .SelectMany(p => (p.Members ?? []).Where(m => scope is null || Covered([scope], m.Note))
                .Select(m => (Note: access.ToCaller(Parse(m.Note)), Start: owner ? access.ToCaller(Parse(p.Note)) : (VaultPath?)null)))
            .Distinct()
            .OrderBy(b => b.Note.Value, StringComparer.Ordinal).ThenBy(b => b.Start?.Value, StringComparer.Ordinal)];
    }

    /// <summary>
    /// Refuses a note of <paramref name="without"/> that the walk from <paramref name="note"/> to <paramref name="depth"/>,
    /// with nothing left out, doesn't take, and the start itself: the publisher leaves out only notes the list showed her
    /// (over HTTP; <c>sh publish</c> keeps its own rule).
    /// </summary>
    internal async Task RequireInWalkAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath note, int depth, IReadOnlyList<VaultPath> without, CancellationToken ct)
    {
        if (without.Count == 0) return;
        Check(access, publishing: true);
        CheckDepth(depth);
        var record = (await store.ReadAsync(null, access.Vault, ct)).Record;
        var walk = await WalkAsync(access, notes, record, note, depth, [], ct);
        var taken = walk.Notes.Skip(1).Select(n => n.Path.Value).ToHashSet(StringComparer.Ordinal);
        if (without.FirstOrDefault(w => !taken.Contains(w.Value)) is { } stray)
        {
            throw new PublishRefusedException($"{stray} is not among the notes {note} takes at depth {depth}; leave out only notes the list shows", ShellErrorKind.Invalid);
        }
    }

    public async Task<PublicationState?> StateAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath note, string? linkBase, CancellationToken ct) =>
        Find((await store.ReadAsync(null, access.Vault, ct)).Record, access.ToVault(note)) is { } entry ? await StateOfAsync(access, notes, entry, linkBase, ct) : null;

    /// <summary>A member learns that the note is published, nothing more (publish spec §3.10).</summary>
    private async Task<PublicationState> StateOfAsync(VaultAccess access, EncryptedNoteStore notes, PublicationEntry entry, string? linkBase, CancellationToken ct)
    {
        var shown = access.ToCaller(Parse(entry.Note));
        if (!IsOwner(access)) return new PublicationState(shown);

        var older = false;
        var changed = new List<DateTime>();
        var current = await notes.GetAsync(shown, ct);
        if (current?.Version != entry.NoteVersion)
        {
            older = true;
            if (current is not null) changed.Add(current.LastWriteAt);
        }

        foreach (var member in entry.Members ?? [])
        {
            var now = await notes.GetAsync(access.ToCaller(Parse(member.Note)), ct);
            if (now?.Version == member.Version) continue;
            older = true;
            if (now is not null) changed.Add(now.LastWriteAt);
        }

        foreach (var file in entry.Files)
        {
            var path = access.ToCaller(Parse(file.Path));
            if (await notes.GetAttachmentAsync(path, ct) is { } attachment)
            {
                if (attachment.Version == file.Version) continue;
                changed.Add(attachment.LastWriteAt);
            }
            else if ((await notes.ListAttachmentTrashAsync(path, ct)).FirstOrDefault(t => t.Attachment.Path == path) is { } trashed)
            {
                changed.Add(trashed.DeletedAt);
            }

            older = true;
        }

        return new PublicationState(
            shown, entry.SnapshotAt, older, older && changed.Count > 0 ? changed.Max() : null, entry.By,
            linkBase is null ? null : ShareCode.Link(linkBase, entry.Code),
            1 + (entry.Members?.Count ?? 0), entry.Depth ?? 0, [.. (entry.Without ?? []).Select(w => access.ToCaller(Parse(w)))],
            [(shown, entry.NoteVersion), .. (entry.Members ?? []).Select(m => (access.ToCaller(Parse(m.Note)), m.Version))],
            entry.Auto == true, entry.ExpiresAt, entry.ExpiresAt <= Now, entry.Locked == true);
    }

    /// <summary>
    /// Shares the skill at <paramref name="folder"/> by link: a copy of every file of the folder as it is (notes as their
    /// text, files as their bytes; no fair copy), at most <see cref="SkillFileLimit"/> files and <see cref="SkillByteLimit"/>
    /// bytes, none of them covered by a mark. Only the owner (her session: no <c>sh</c> command shares a skill); one link
    /// per skill, so a skill shared already is refused until its link is withdrawn (Decision 15).
    /// </summary>
    public async Task<PublishedSkill> PublishSkillAsync(
        VaultAccess access, EncryptedNoteStore notes, VaultPath folder, string ownerId, string by, WriterRef byRef, string baseUrl, CancellationToken ct)
    {
        CheckSkill(access, publishing: true);
        var stored = access.ToVault(folder);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            if (FindSkill(record, stored) is not null)
            {
                throw new PublishRefusedException($"{folder} is already shared; withdraw its link first", ShellErrorKind.Conflict, Refusals.SkillShared);
            }

            var made = await MakeSkillAsync(access, notes, folder, record, ct);
            var (code, key, at) = (ShareCode.New(), VaultCrypto.NewKey(), Now);
            var entry = new PublicationEntry(NewId(), stored.Value, code, key, at, made.Hash, made.Files, by, Ref(byRef), PublicationKinds.Skill);
            var next = record with
            {
                Publications = [.. record.Publications, entry],
                Withdrawn = [.. record.Withdrawn.Where(w => !string.Equals(w, stored.Value, StringComparison.Ordinal))],
                Log = Appended(record.Log, LogEntry(PublishingKinds.Published, stored, at, by, byRef, null)),
            };
            var written = await WriteAsync(access, attempt, async session =>
            {
                await store.InsertSkillCopyAsync(session, access.Id, code, key, ownerId, made.Copy(at), made.Bytes, ct);
                await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct);
            if (written) return new PublishedSkill(ShareCode.SkillLink(baseUrl, code), at);
        }
    }

    /// <summary>A new copy of the skill's folder under the same link; when it was taken.</summary>
    public async Task<DateTime> UpdateSkillAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath folder, string by, WriterRef byRef, CancellationToken ct)
    {
        CheckSkill(access, publishing: true);
        var stored = access.ToVault(folder);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            var entry = FindSkill(record, stored) ?? throw new PublishRefusedException($"{folder} is not shared", ShellErrorKind.NotFound);
            var made = await MakeSkillAsync(access, notes, folder, record, ct);
            var at = Now;
            var updated = entry with { SnapshotAt = at, NoteVersion = made.Hash, Files = made.Files, By = by, ByRef = Ref(byRef) };
            var next = record with
            {
                Publications = [.. record.Publications.Select(p => p.Id == entry.Id ? updated : p)],
                Log = Appended(record.Log, LogEntry(PublishingKinds.Updated, stored, at, by, byRef, null)),
            };
            var written = await WriteAsync(access, attempt, async session =>
            {
                await store.ReplaceSkillCopyAsync(session, entry.Code, entry.Key, made.Copy(at), made.Bytes, ct);
                await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct);
            if (written) return at;
        }
    }

    /// <summary>The skill's link goes, by its entry's id, so also when the folder is gone; also while switched off.</summary>
    public async Task WithdrawSkillAsync(VaultAccess access, EncryptedNoteStore notes, string id, string by, WriterRef byRef, CancellationToken ct)
    {
        CheckSkill(access, publishing: false);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            var entry = record.Publications.FirstOrDefault(p => p.Kind == PublicationKinds.Skill && string.Equals(p.Id, id, StringComparison.Ordinal))
                ?? throw new PublishRefusedException("no such shared skill", ShellErrorKind.NotFound);
            var next = record with
            {
                Publications = [.. record.Publications.Where(p => p.Id != entry.Id)],
                Withdrawn = WithdrawnWith(record.Withdrawn, [entry.Note]),
                Log = Appended(record.Log, LogEntry(PublishingKinds.Withdrawn, Parse(entry.Note), Now, by, byRef, WithdrawalReasons.ByRight)),
            };
            ObjectId? copy = null;
            var written = await WriteAsync(access, attempt, async session =>
            {
                copy = await store.DeleteCopyAsync(session, entry.Code, ct);
                await EventAsync(session, access, next.Log[^1], ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct);
            if (!written) continue;
            if (copy is { } withdrawn) await store.DeleteAiLinksAsync([withdrawn], CancellationToken.None);
            return;
        }
    }

    /// <summary>The vault's skills shared by link, by folder; none for anyone but the owner.</summary>
    public async Task<IReadOnlyList<SkillPublicationState>> SkillStatesAsync(VaultAccess access, EncryptedNoteStore notes, CancellationToken ct)
    {
        if (!IsOwner(access)) return [];
        var record = (await store.ReadAsync(null, access.Vault, ct)).Record;
        var states = new List<SkillPublicationState>();
        foreach (var entry in record.Publications.Where(p => p.Kind == PublicationKinds.Skill).OrderBy(p => p.Note, StringComparer.Ordinal))
        {
            var folder = access.ToCaller(Parse(entry.Note));
            var current = new HashSet<PublishedFile>();
            foreach (var path in await notes.ListNotesUnderAsync(folder, ct))
            {
                if (await notes.GetAsync(path, ct) is { } note) current.Add(new PublishedFile(access.ToVault(path).Value, note.Version));
            }

            foreach (var attachment in await StoreAttachments.FilesUnderAsync(notes, folder, ct)) current.Add(new PublishedFile(access.ToVault(attachment.Path).Value, attachment.Version));
            states.Add(new SkillPublicationState(entry.Id, folder, entry.SnapshotAt, !current.SetEquals(entry.Files)));
        }

        return states;
    }

    /// <summary>As <see cref="Check"/>, in the words of a skill: only her session shares one, from the Skills screen.</summary>
    private void CheckSkill(VaultAccess access, bool publishing)
    {
        if (publishing && !Enabled) throw Refused(Refusals.PublishingOff, "publishing is switched off on this server");
        if (!IsOwner(access)) throw Refused(Refusals.NotOwner, $"only the owner of {access.Name} can share its skills");
        if (!access.MayPublish) throw Refused(Refusals.NoPublishRight, "a skill is shared from the Skills screen in the web app");
    }

    private sealed record MadeSkill(
        string Name, string Description, string Manifest, IReadOnlyList<PublishedFile> Files, IReadOnlyList<PublishedSkillFile> CopyFiles, IReadOnlyList<byte[]> Bytes, string Hash)
    {
        public PublishedSkillCopy Copy(DateTime at) => new(Name, Description, Manifest, at, CopyFiles, Hash);
    }

    /// <summary>Every file of the skill's folder as it is: a note's text in UTF-8, a file's bytes. Refused when the folder
    /// isn't a skill with a <c>SKILL.md</c>, holds too much, or a mark covers any of it.</summary>
    private async Task<MadeSkill> MakeSkillAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath folder, PublishingRecord record, CancellationToken ct)
    {
        var marked = access.IsSkillsVault ? access.Name : null;
        if (SkillPaths.FolderOf(folder, marked) != folder) throw new PublishRefusedException($"{folder}: no such skill", ShellErrorKind.NotFound);
        var stored = access.ToVault(folder);
        var prefix = folder.Value.Length + 1;
        var noteFiles = new List<StoredNote>();
        foreach (var path in await notes.ListNotesUnderAsync(folder, ct))
        {
            if (await notes.GetAsync(path, ct) is { } note) noteFiles.Add(note);
        }

        var attachments = await StoreAttachments.FilesUnderAsync(notes, folder, ct);
        if (noteFiles.Count == 0 && attachments.Count == 0) throw new PublishRefusedException($"{folder}: no such skill", ShellErrorKind.NotFound);
        if (noteFiles.FirstOrDefault(n => n.Path == folder.Child(SkillPaths.Manifest)) is not { } manifest)
        {
            throw new PublishRefusedException($"{folder} has no {SkillPaths.Manifest}", ShellErrorKind.Invalid);
        }

        if (noteFiles.Count + attachments.Count > SkillFileLimit) throw new PublishRefusedException($"{folder} has more than {SkillFileLimit} files", ShellErrorKind.Invalid);
        if (noteFiles.Sum(n => (long)Encoding.UTF8.GetByteCount(n.Content)) + attachments.Sum(a => a.Current.Size) > SkillByteLimit)
        {
            throw new PublishRefusedException($"{folder} is larger than {SkillByteLimit / (1024 * 1024)} MB", ShellErrorKind.Invalid);
        }

        var covered = noteFiles.Select(n => n.Path).Concat(attachments.Select(a => a.Path)).FirstOrDefault(p => Covered(record.Unpublishable, access.ToVault(p).Value));
        if (covered is not null || Covered(record.Unpublishable, stored.Value))
        {
            throw Refused(Refusals.Unpublishable, $"{covered ?? folder} is marked unpublishable, so {folder} can't be shared; only the vault's owner can lift the mark, in the web app");
        }

        var files = new List<(string Path, string MediaType, byte[] Bytes, PublishedFile Published)>();
        foreach (var note in noteFiles) files.Add((note.Path.Value[prefix..], NoteMediaType, Encoding.UTF8.GetBytes(note.Content), new PublishedFile(access.ToVault(note.Path).Value, note.Version)));
        foreach (var attachment in attachments)
        {
            var bytes = await StoreAttachments.ReadBytesAsync(notes, attachment.Path, attachment.Current, ct)
                ?? throw new ContentMissingException($"The content of {attachment.Path.Value} is missing.");
            files.Add((attachment.Path.Value[prefix..], attachment.Current.MediaType, bytes, new PublishedFile(access.ToVault(attachment.Path).Value, attachment.Version)));
        }

        // The read sizes, as the check before them counted what the records say.
        if (files.Sum(f => (long)f.Bytes.Length) > SkillByteLimit) throw new PublishRefusedException($"{folder} is larger than {SkillByteLimit / (1024 * 1024)} MB", ShellErrorKind.Invalid);
        files.Sort((a, b) => string.CompareOrdinal(a.Path, b.Path));
        var name = folder.Segments[^1];
        return new MadeSkill(
            name,
            SkillManifest.Read(name, manifest.Content).Description ?? "",
            manifest.Content,
            [.. files.Select(f => f.Published)],
            [.. files.Select((f, n) => new PublishedSkillFile(n, f.Path, f.MediaType, f.Bytes.Length))],
            [.. files.Select(f => f.Bytes)],
            SkillHash.Of(files.Select(f => (f.Path, (ReadOnlyMemory<byte>)f.Bytes))));
    }

    /// <summary>A note of a shared skill is served as Markdown text.</summary>
    private const string NoteMediaType = "text/markdown; charset=utf-8";

    private static PublicationEntry? FindSkill(PublishingRecord record, VaultPath stored) =>
        record.Publications.FirstOrDefault(p => p.Kind == PublicationKinds.Skill && string.Equals(p.Note, stored.Value, StringComparison.Ordinal));

    /// <summary>The checks every change makes first, in this order; the switch only for publishing and updating.</summary>
    private void Check(VaultAccess access, bool publishing)
    {
        if (publishing && !Enabled) throw Refused(Refusals.PublishingOff, "publishing is switched off on this server");
        if (!IsOwner(access)) throw Refused(Refusals.NotOwner, $"only the owner of {access.Name} can publish its notes");
        // Its sentence is made one by the REST API, which adds the full stop.
        if (publishing && VaultKinds.IsMount(access.Vault.Kind)) throw Refused(Refusals.MountVault, Refusals.MountStays(access.Vault.Kind).TrimEnd('.'));
        if (!access.MayPublish)
        {
            throw Refused(
                Refusals.NoPublishRight,
                access.ViaShare
                    ? $"a WebDAV share never publishes, in {access.Name} or any other vault"
                    : $"this key may not publish in {access.Name}; its owner can allow it (\"May publish\") under Access → API keys or Apps in the web app");
        }
    }

    private static bool IsOwner(VaultAccess access) => access.IsOwner && access.Membership is null;

    /// <summary>The vault marked as the skills vault, and a skill location (<c>_skills</c> at a vault's root), hold skills,
    /// which are shared as a whole, not as notes.</summary>
    private static bool InSkillPlace(UnlockedVault vault, VaultPath stored) => vault.Kind == VaultKinds.Skills || SkillPaths.LocationOf(stored, null) is not null;

    private static void RequireNotInSkillPlace(UnlockedVault vault, VaultPath stored, VaultPath note)
    {
        if (InSkillPlace(vault, stored))
        {
            throw Refused(Refusals.Unpublishable, $"{note} is in a skill's place; a skill is shared as a whole, by link, from the Skills screen");
        }
    }

    private static void RequireNotMarked(PublishingRecord record, VaultPath stored, VaultPath note)
    {
        if (Covered(record.Unpublishable, stored.Value))
        {
            throw Refused(Refusals.Unpublishable, $"{note} is marked unpublishable; only the vault's owner can lift the mark, in the web app");
        }
    }

    /// <summary>The text a publication takes of a note: a Zotero item's is composed from its source without the parts tagged
    /// private (Zotero items design §10, ADR 0194), in her own vault too, where its text holds them.</summary>
    private static string Published(StoredNote note, VaultPath stored) =>
        note.Source?.Zotero is { } work ? Kumbu.Core.Zotero.ZoteroNote.Compose(Kumbu.Core.Zotero.ZoteroPaths.At(work, stored), shared: true) : note.Content;

    private sealed record Made(FairCopy Fair, IReadOnlyList<PublishedFile> Files, IReadOnlyList<PublishedCopyFile> CopyFiles, IReadOnlyList<byte[]> Bytes, IReadOnlyList<string> Plain)
    {
        public PublishedCopy Copy(DateTime at) => new(Fair.Title, Fair.Markdown, at, CopyFiles);
    }

    /// <summary>
    /// The fair copy with the images it may take: present, not covered by a mark, and whose bytes
    /// <see cref="ImageMetadata.Strip"/> takes, as long as they fit in <see cref="CopyLimit"/> in the order they appear.
    /// One it doesn't becomes plain text: the copy is made again without it, each file read and stripped once.
    /// </summary>
    private async Task<Made> MakeAsync(VaultAccess access, EncryptedNoteStore notes, StoredNote note, PublishingRecord record, string baseUrl, CancellationToken ct)
    {
        var root = VaultPath.Root.Child(access.Name);
        var attachments = (await notes.ListAttachmentsUnderAsync(root, ct)).ToDictionary(a => access.ToVault(a.Path));
        var resolver = new LinkResolver(access.Vault.Name, (await notes.ListNotesUnderAsync(root, ct)).Select(access.ToVault), attachments.Keys);
        var source = access.ToVault(note.Path);
        var ownOrigin = new Uri(baseUrl).GetLeftPart(UriPartial.Authority);
        var unusable = new HashSet<VaultPath>();
        var stripped = new Dictionary<VaultPath, byte[]?>();

        VaultPath? Attachment(string target) => resolver.Resolve(source, target) is { Kind: LinkKind.Attachment, Target: { } t } ? t : null;

        // A file of a skill's place stays out of a note's copy, as an unpublishable one does: a skill is shared as a whole.
        // The mark decides whether an .svg is an image (the paths are the vault's own, and the skills vault has no other name).
        var marked = access.IsSkillsVault ? access.Vault.Name : null;
        bool MayCopy(VaultPath p) =>
            !unusable.Contains(p) && attachments.TryGetValue(p, out var a) && AttachmentFormat.ForPath(p, marked)?.Kind == AttachmentKind.Image
            // An image larger than 15 MB is kept, not read (files spec, decision 12): left out as a file is, by its name.
            && !AttachmentFormat.IsLarge(a.Current.Size) && !Covered(record.Unpublishable, p.Value)
            && !InSkillPlace(access.Vault, p);

        while (true)
        {
            var fair = FairCopies.Make(source, Published(note, source), Attachment, MayCopy, ownOrigin);
            var bytes = new List<byte[]>();
            var total = 0L;
            foreach (var path in fair.Files)
            {
                if (!stripped.TryGetValue(path, out var file))
                {
                    var state = attachments[path].Current;
                    var raw = EncryptedNoteStore.TryParseBlobId(state.BlobId, out var id) ? await catalog.ReadBlobAsync(access.Vault, id, ct) : null;
                    stripped[path] = file = raw is null ? null : ImageMetadata.Strip(raw, state.MediaType, ct);
                }

                if (file is not null && total + file.Length <= CopyLimit)
                {
                    bytes.Add(file);
                    total += file.Length;
                }
                else unusable.Add(path);
            }

            if (bytes.Count < fair.Files.Count) continue;
            var plain = fair.Plain.Any(n => AttachmentFormat.ForName(n)?.Kind == AttachmentKind.Pdf) ? [.. fair.Plain, PdfsNotYet] : fair.Plain;
            return new Made(
                fair,
                [.. fair.Files.Select(p => new PublishedFile(p.Value, attachments[p].Version))],
                [.. fair.Files.Select((p, n) => new PublishedCopyFile(n, attachments[p].Current.MediaType))],
                bytes,
                plain);
        }
    }

    /// <summary>
    /// Under the vault's gate, before a copy is stored: every note and file it took still stands at its path in the
    /// version read. The copy is made before the gate is taken, so a move, a removal or a write that came between would
    /// otherwise go out as it was read, at a path no later prune names; the mark that covers a moved note is in the
    /// record, which the write compares already. Else the copy is read, walked and made again.
    /// </summary>
    private static void RequireUnchanged(UnlockedVault vault, VaultPath start, StoredNote read, MadeAny made)
    {
        // The working set as it stands under the gate: the store's own reads could take the gate again, for a path marked damaged.
        var taken = new[] { (Path: start.Value, read.Version) }.Concat((made.Members ?? []).Select(m => (Path: m.Note, m.Version)));
        if (taken.Any(t => (vault.Notes.TryGetValue(Parse(t.Path), out var n) ? n.Note.Version : null) != t.Version)) throw new PublishingConflictException();
        if (made.Made.Files.Any(f => (vault.Attachments.TryGetValue(Parse(f.Path), out var a) ? a.Attachment.Version : null) != f.Version)) throw new PublishingConflictException();
    }

    /// <summary>The notes a copy took, as vault paths: the note and a bundle's members. Each keeps the version copied
    /// (ADR 0025): the copy points at it, so Compare must find it in the note's history.</summary>
    private static IEnumerable<VaultPath> Copied(VaultPath start, MadeAny made) => [start, .. (made.Members ?? []).Select(m => Parse(m.Note))];

    /// <summary>
    /// Runs <paramref name="work"/> in one transaction under the vault's gate, as every write of the vault does. False
    /// when the record changed meanwhile, so the caller reads it again; on the last attempt that is a Conflict.
    /// </summary>
    private Task<bool> WriteAsync(VaultAccess access, int attempt, Func<IClientSessionHandle, Task> work, CancellationToken ct) =>
        WriteAsync(access, attempt, async session =>
        {
            await work(session);
            return null;
        }, ct);

    /// <summary><see cref="WriteAsync(VaultAccess, int, Func{IClientSessionHandle, Task}, CancellationToken)"/> whose work
    /// returns what to change in the working set once the transaction committed, still under the gate.</summary>
    private async Task<bool> WriteAsync(VaultAccess access, int attempt, Func<IClientSessionHandle, Task<Action?>> work, CancellationToken ct)
    {
        var vault = access.Vault;
        catalog.CheckWritable(vault, access);
        await vault.Gate.WaitAsync(ct);
        try
        {
            catalog.CheckWritable(vault, await catalog.GuardedNowAsync(access, ct));
            using var session = await catalog.StartSessionAsync(ct);
            session.StartTransaction();
            Action? committed;
            try
            {
                committed = await work(session);
            }
            catch (Exception e) when (e is PublishingConflictException || (e is MongoException m && m.HasErrorLabel("TransientTransactionError")))
            {
                await AbortAsync(session);
                if (attempt >= Attempts) throw new PublishRefusedException(ConflictSentence, ShellErrorKind.Conflict);
                return false;
            }
            catch
            {
                await AbortAsync(session);
                throw;
            }

            await session.CommitTransactionAsync(CancellationToken.None);
            committed?.Invoke();
            return true;
        }
        finally
        {
            vault.Gate.Release();
        }
    }

    private static async Task AbortAsync(IClientSessionHandle session)
    {
        try
        {
            if (session.IsInTransaction) await session.AbortTransactionAsync(CancellationToken.None);
        }
        catch (MongoException)
        {
            // The server already aborted it.
        }
    }

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary><paramref name="withdrawn"/> with the folders of skill links that just went, each once.</summary>
    private static IReadOnlyList<string> WithdrawnWith(IReadOnlyList<string> withdrawn, IEnumerable<string> folders) =>
        [.. withdrawn.Concat(folders).Distinct(StringComparer.Ordinal)];

    /// <summary>A note's publication; a skill's (<see cref="FindSkill"/>) is none.</summary>
    private static PublicationEntry? Find(PublishingRecord record, VaultPath stored) =>
        record.Publications.FirstOrDefault(p => p.Kind is null && string.Equals(p.Note, stored.Value, StringComparison.Ordinal));

    /// <summary>The log with <paramref name="entries"/> after it, cut to its newest <see cref="LogLimit"/>.</summary>
    private static IReadOnlyList<PublishingLogEntry> Appended(IReadOnlyList<PublishingLogEntry> log, params PublishingLogEntry[] entries)
    {
        PublishingLogEntry[] all = [.. log, .. entries];
        return all.Length > LogLimit ? all[^LogLimit..] : all;
    }

    private static PublishingLogEntry LogEntry(string kind, VaultPath stored, DateTime at, string by, WriterRef byRef, string? reason) =>
        new(NewId(), kind, stored.Value, at, by, Ref(byRef), reason);

    private static WriterRefPayload Ref(WriterRef byRef)
    {
        WriterRef.RequireStorable(byRef);
        return WriterRefPayload.From(byRef) ?? throw new InvalidOperationException("A publication without a writer reference");
    }

    private static string NewId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));

    private static VaultPath Parse(string path) =>
        VaultPath.TryParse(path, out var parsed) ? parsed : throw new InvalidDataException("A publishing record holds a path that doesn't parse");

    private static PublishRefusedException Refused(string code, string sentence) => new(sentence, ShellErrorKind.Refused, code);

    private static PublishRefusedException NoSuchNote(VaultPath note) => new($"{note}: no such note", ShellErrorKind.NotFound);

    private static PublishRefusedException NotPublished(VaultPath note) => new($"{note} is not published", ShellErrorKind.NotFound);
}
