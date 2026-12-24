// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Graph;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Vaults;

/// <summary>A trash entry as the trash lists it and a restore names it: its path in the caller's view, and its version.</summary>
internal sealed record TrashEntryRef(VaultPath Path, string Version);

/// <summary>
/// <see cref="INoteStore"/> and <see cref="IAttachmentStore"/> over encrypted vaults, for one credential (one request).
/// Reads come from the unlocked working set, but for attachments' bytes, which are read from MongoDB on demand; every
/// write is one MongoDB transaction over sealed documents (compare-and-swap on the revision), and changes the working
/// set only after MongoDB committed it.
/// </summary>
public sealed class EncryptedNoteStore(
    VaultCatalog catalog, ICredential credential, Search.SearchIndex? index = null, Accounts.ApiKeys? keys = null, Attachments.PdfAnalysisRunner? pdf = null)
    : INoteStore, IAttachmentStore, Kumbu.Core.Search.ISearchIndex
{
    private static FilterDefinitionBuilder<SealedDocument> F => Builders<SealedDocument>.Filter;

    /// <summary>Publications follow removals and moves in their transaction (<see cref="Publishing.Publications.FollowAsync"/>).
    /// Only the request's store has them, through DI (Program.cs): <see cref="Publishing.Publications"/> is internal, so
    /// it can't be a parameter of the public constructor. The public one is for callers that only create (the seeder,
    /// the welcome vault): without publications, a trash or move in a vault that publishes is refused.</summary>
    private readonly Publishing.Publications? _publications;

    /// <summary>The storage quota every write that adds data passes (<see cref="RequireSpace"/>). Only the request's store
    /// has it, as it has publications: the seeder and the welcome vault write without a limit (WebDAV design §3.10).</summary>
    private readonly Accounts.StorageQuota? _quota;

    internal EncryptedNoteStore(
        VaultCatalog catalog, ICredential credential, Search.SearchIndex? index, Accounts.ApiKeys? keys, Attachments.PdfAnalysisRunner? pdf,
        Publishing.Publications? publications, Accounts.StorageQuota? quota = null, string? account = null)
        : this(catalog, credential, index, keys, pdf)
    {
        _publications = publications;
        _quota = quota;
        _account = account ?? "";
    }

    /// <summary>The account the request's credential belongs to (its user's id; "" for the dev token and the stores of
    /// the seeder and the welcome vault): whose share of the large uploads' slots a put takes
    /// (<see cref="VaultCatalog.TakeFileWriteAsync"/>).</summary>
    private readonly string _account = "";

    /// <summary>What a record (an attachment's, a checkpoint's) takes beside the content it names, roughly: the quota's
    /// estimate, which the recount corrects.</summary>
    private const long RecordBytes = 256;

    private Dictionary<string, VaultAccess>? _vaults;

    /// <summary>The same accesses by vault id, to show a path of the vault in the caller's view.</summary>
    private Dictionary<string, VaultAccess> _byId = [];

    /// <summary>Whether reading a vault counts as the credential's use of it (<see cref="VaultCatalog.Used"/>); off while
    /// the MCP handshake lists the skills of every vault the credential reaches (<c>HandshakeInstructions</c>).</summary>
    internal bool CountsUse { get; set; } = true;

    public async Task<IReadOnlyList<string>> ListVaultsAsync(CancellationToken ct) => [.. (await VaultsAsync(ct)).Keys];

    public async Task<string?> ReadAsync(VaultPath path, CancellationToken ct) => (await GetAsync(path, ct))?.Content;

    public async Task<string?> ReadVersionAsync(VaultPath path, string version, CancellationToken ct) =>
        await GetAsync(path, ct) is { } note ? Versions.Find(note, version) : null;

    public async Task<IReadOnlyList<VaultPath>> ListNotesUnderAsync(VaultPath dir, CancellationToken ct)
    {
        if (await DriveAsync(dir, ct) is { } drive) return [.. DriveFilesUnder(drive, dir).Where(f => f.Path.IsNote).Select(f => f.Path)];
        return [.. (await NotesUnderAsync(dir, ct)).Select(n => n.Path)];
    }

    public async Task<IReadOnlyList<Note>> ReadNotesUnderAsync(VaultPath dir, CancellationToken ct) =>
        [.. (await NotesUnderAsync(dir, ct)).Select(n => new Note(n.Path, n.Content))];

    /// <summary>From the working set, so no more than the listing costs.</summary>
    public async Task<IReadOnlyList<NoteStamp>> ListNoteStampsAsync(VaultPath dir, CancellationToken ct)
    {
        if (await DriveAsync(dir, ct) is { } drive)
        {
            var listed = DriveFilesUnder(drive, dir);
            if (!dir.IsRoot && drive.Vault.Drive!.Listing.Files.TryGetValue(drive.ToVault(dir), out var itself)) listed = listed.Prepend((dir, itself));
            return [.. listed.Where(f => f.Path.IsNote).Select(f => new NoteStamp(f.Path, f.File.Size, f.File.Modified?.UtcDateTime, DriveReadOnly))];
        }

        var below = await NotesUnderAsync(dir, ct);
        var own = dir.IsRoot ? null : await GetAsync(dir, ct);
        return [.. (own is null ? below : below.Prepend(own)).Select(n => new NoteStamp(n.Path, Encoding.UTF8.GetByteCount(n.Content), n.LastWriteAt, n.ReadOnly, n.NotForAi))];
    }

    /// <summary>The files of the vault hidden from the caller (ADR 0148), in her names, with the external notes her client
    /// doesn't show (ADR 0190); none for a person on any other client.</summary>
    public async Task<IReadOnlySet<VaultPath>> HiddenAsync(VaultPath vault, CancellationToken ct)
    {
        if (!MayHide || await VaultAsync(vault, ct) is not { } a) return new HashSet<VaultPath>();
        return a.Vault.Notes.Where(n => Hides(a, n.Value.Note)).Select(n => a.ToCaller(n.Key))
            .Concat(a.Vault.Attachments.Where(f => Hides(a, f.Value.Attachment)).Select(f => a.ToCaller(f.Key)))
            .ToHashSet();
    }

    /// <summary>The vault's graph from its working set (graph backend spec §4.4), in the caller's names; a vault the
    /// caller doesn't have is an empty graph, as the reader's default has it.</summary>
    public async Task<LinkGraph> GraphAsync(VaultPath vault, CancellationToken ct)
    {
        if (await VaultAsync(vault, ct) is not { } a) return LinkGraph.Build(vault.Segments[0], new Dictionary<VaultPath, LinkExtract>(), []);
        return a.Vault.Drive is { } drive ? DriveGraph(a, drive, ct) : await a.Vault.GraphAsync(a.Name, ct);
    }

    /// <summary>
    /// A drive's graph, from what its indexer keeps (the WebDAV drives design §4.1, §6.2): its Markdown files with their
    /// links' targets and lines and their aliases, its other files as attachments. A kept target doesn't say whether it
    /// was a wikilink or a Markdown link; it resolves as a wikilink, which differs only in that a bare name may be an alias.
    /// </summary>
    private static LinkGraph DriveGraph(VaultAccess a, Drives.DriveState drive, CancellationToken ct)
    {
        var notes = new Dictionary<VaultPath, LinkExtract>();
        var attachments = new List<VaultPath>();
        foreach (var path in drive.Listing.Files.Keys)
        {
            if (!path.IsNote)
            {
                attachments.Add(a.ToCaller(path));
                continue;
            }

            var links = drive.Links.GetValueOrDefault(path);
            notes[a.ToCaller(path)] = new LinkExtract(
                [.. (links?.Targets ?? []).Select(t => new Kumbu.Core.Links.WikiLink(t.Line, 0, $"[[{t.Target}]]", false, t.Target, "", ""))], links?.Aliases ?? [], [], null, null);
        }

        return LinkGraph.Build(a.Name, notes, attachments, ct);
    }

    public async Task<IReadOnlyDictionary<string, string>> VaultIdsAsync(CancellationToken ct) =>
        (await VaultsAsync(ct)).Values.Where(a => !a.Vault.Pending).ToDictionary(a => a.Name, a => a.Id, StringComparer.Ordinal);

    public async Task<IReadOnlyDictionary<VaultPath, Travels>> TravelsAsync(string vault, CancellationToken ct) =>
        await VaultAsync(VaultPath.Root.Child(vault), ct) is { } a
            ? a.Vault.Notes.Values.Where(n => n.Note.Travels is not null).ToDictionary(n => a.ToCaller(n.Note.Path), n => n.Note.Travels!)
            : new Dictionary<VaultPath, Travels>();

    public async Task<MoveRecord?> FindMoveAsync(VaultPath from, CancellationToken ct)
    {
        if (await VaultAsync(from, ct) is not { } a) return null;
        var path = a.ToVault(from);
        return a.Vault.Moves.Where(m => m.From == path).MaxBy(m => m.MovedAt) is { } move && !HiddenIn(a, move.To) ? Shown(a, move) : null;
    }

    public async Task<IReadOnlyList<MoveRecord>> ListMovesAsync(VaultPath dir, CancellationToken ct)
    {
        IEnumerable<VaultAccess> vaults = dir.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(dir, ct) is { } v ? [v] : [];
        var prefix = dir.IsRoot ? "/" : dir.Value + "/";
        return [.. vaults.SelectMany(v => v.Vault.Moves.Where(m => !HiddenIn(v, m.To) && !HiddenIn(v, m.From)).Select(m => Shown(v, m)))
            .Where(m => m.From.Value.StartsWith(prefix, StringComparison.Ordinal) || m.To.Value.StartsWith(prefix, StringComparison.Ordinal))];
    }

    /// <summary>Only the marker: <see cref="GetAsync"/>, which every command reads a note with first, already
    /// checked a damaged path against MongoDB again.</summary>
    public async Task<bool> IsDamagedAsync(VaultPath path, CancellationToken ct) =>
        await VaultAsync(path, ct) is { } a && a.ToVault(path) is var p && !a.Vault.Notes.ContainsKey(p) && !a.Vault.Attachments.ContainsKey(p) && a.Vault.IsDamaged(p);

    public async Task<int> CountDamagedAsync(VaultPath vaultOrRoot, CancellationToken ct)
    {
        IEnumerable<UnlockedVault> vaults = vaultOrRoot.IsRoot
            ? (await VaultsAsync(ct)).Values.Select(a => a.Vault).Where(v => !v.Pending)
            : await VaultAsync(vaultOrRoot, ct) is { } a ? [a.Vault] : [];
        return vaults.Sum(v => v.DamagedPathIds.Count);
    }

    public Task<int> CountLockedVaultsAsync(CancellationToken ct) => credential.CountLockedAsync(catalog, ct);

    /// <summary>The vault marked as the vault Skills, by the name the caller has for it: her own vault only, never one shared with her.</summary>
    public async Task<string?> SkillsVaultAsync(CancellationToken ct) =>
        (await VaultsAsync(ct)).Values.FirstOrDefault(a => a.Vault.Kind == VaultKinds.Skills && a.IsOwner && a.Membership is null)?.Name;

    private readonly Dictionary<string, VaultInfo> _infos = new(StringComparer.Ordinal);

    /// <summary>
    /// What the caller is to the vault (collab design §8.6, §10.3), once per request: on a vault shared with her, the
    /// owner's display name (sanitised and quoted, as names that cross between users are) and her effective level, the
    /// one her requests act at (role and credential together); on her own, her level and whether it is shared.
    /// </summary>
    public async Task<VaultInfo?> VaultInfoAsync(string vault, CancellationToken ct)
    {
        if (!(await VaultsAsync(ct)).TryGetValue(vault, out var access)) return null;
        if (_infos.TryGetValue(vault, out var known)) return known;
        var info = access.Membership is { } membership
            ? new VaultInfo(Api.WriterLabels.Owner(await catalog.DisplayNameAsync(membership.Owner, ct)), access.Level, Shared: true, ReadOnly: access.ReadOnlyCode == Refusals.Protected, NotForAi: access.Vault.NotForAi, NeedsApproval: access.ReadOnlyCode == Refusals.NeedsApproval, Adult: access.Vault.Adult)
            : new VaultInfo(null, access.Level, await catalog.IsSharedAsync(null, access.Id, ct), ReadOnly: access.ReadOnlyCode == Refusals.Protected, NotForAi: access.Vault.NotForAi, NeedsApproval: access.ReadOnlyCode == Refusals.NeedsApproval, Adult: access.Vault.Adult,
                Drive: access.Vault.Kind == VaultKinds.WebDav, DriveHost: access.Vault.Drive?.Host, DrivePicks: access.Vault.Drive?.Picks,
                DriveTakesChanges: DrivesTakeChanges && access.Vault.Drive?.TakesChanges == true);
        return _infos[vault] = info;
    }

    /// <summary>The vaults the caller marked Not for AI for herself (ADR 0144), by id: only a session can read them, sealed
    /// under her user key; null reads as none. Set for the request's store (Program.cs).</summary>
    internal Func<CancellationToken, Task<IReadOnlySet<string>>>? MineNotForAi { get; init; }

    /// <summary>The source's relink of the articles of a vault, by its id, after an article went to the trash, came back
    /// from it or was copied into it by anyone but the source (mount vaults design §5.4): the links to it turn to
    /// Wikipedia's and back. Set for the request's store (Program.cs); called after the commit, which stands.</summary>
    internal Func<string, CancellationToken, Task>? RelinkArticles { get; init; }

    private Task RelinkIfArticlesAsync(UnlockedVault vault, WriterRef? by, IEnumerable<StoredNote?> articles, CancellationToken ct) =>
        RelinkArticles is { } relink && !IsSource(by) && articles.Any(n => n?.Source is not null)
            ? relink(vault.Id, ct)
            : Task.CompletedTask;

    public async Task<VaultPath?> SourceItemAsync(string vault, string type, string item, CancellationToken ct) =>
        await VaultAsync(VaultPath.Root.Child(vault), ct) is { } a
        && a.Vault.Notes.Values.FirstOrDefault(n => n.Note.Source is { } s && s.Type == type && s.Item == item).Note is { } note
            ? a.ToCaller(note.Path)
            : null;

    private readonly Dictionary<string, VaultRights> _rights = new(StringComparer.Ordinal);

    /// <summary>
    /// The caller's rights to the vault for <c>ls -l</c> (ADR 0166), once per request, from her access: her level is
    /// already role and credential together, so a member's group triplet is it, down to read under a mark or while the
    /// owner is gone; the owner's triplet is the owner's own access when she is the caller, else the owner's rights
    /// without <c>w</c> under her mark. For the owner, the group triplet is the members' highest level, read through
    /// <see cref="VaultGroup"/>.
    /// </summary>
    public async Task<VaultRights?> VaultRightsAsync(string vault, CancellationToken ct)
    {
        if (!(await VaultsAsync(ct)).TryGetValue(vault, out var access)) return null;
        if (_rights.TryGetValue(vault, out var known)) return known;
        var isOwner = access.IsOwner && access.Membership is null;
        var group = VaultGroup.Of(access.Vault);
        var ownerId = access.Membership?.Owner ?? access.Vault.Owner;
        var owner = Api.WriterLabels.Owner(ownerId is null ? null : await catalog.DisplayNameAsync(ownerId, ct));
        var inactive = access.ReadOnlyCode is Refusals.OwnerInactive or Refusals.Closing ? access.ReadOnlyCode : null;
        var role = access.Membership is { } membership ? VaultCatalog.LevelOf(membership) : AccessLevel.Owner;
        var seen = access.ReadOnlySeen;
        var groupLevel = isOwner
            ? await group.HighestLevelAsync(catalog, access.Id, ct) is { } highest ? seen.Mine ? AccessLevel.Read : highest : (AccessLevel?)null
            : access.Writable ? access.Level : AccessLevel.Read;
        var notForAi = await NotForAiAsync(access, ct);
        return _rights[vault] = new VaultRights(
            owner, await group.NameAsync(catalog, ct), isOwner, OwnerWrites: isOwner ? access.Writable : !seen.Owner && inactive is null,
            groupLevel, role, Key: access.Level < role && inactive is null ? access.Level : null, inactive,
            new ReadOnlySeen(seen.Mine, seen.Owner), notForAi, Person, NeedsApproval: access.ReadOnlyCode == Refusals.NeedsApproval, Adult: access.Vault.Adult);
    }

    /// <summary>Whether the vault is Not for AI for the caller, by her own mark or the owner's: as it is now, not once per
    /// request, as it is asked again right before a text or picture goes out.</summary>
    public async Task<bool> VaultNotForAiAsync(string vault, CancellationToken ct) =>
        (await VaultsAsync(ct)).TryGetValue(vault, out var access) && await NotForAiAsync(access, ct) is { Mine: true } or { Owner: true };

    private async Task<ReadOnlySeen> NotForAiAsync(VaultAccess access, CancellationToken ct) =>
        access.IsOwner && access.Membership is null
            ? new ReadOnlySeen(Mine: access.Vault.NotForAi, Owner: false)
            : new ReadOnlySeen(Mine: MineNotForAi is { } mine && (await mine(ct)).Contains(access.Id), Owner: access.Vault.NotForAi);

    public async Task<(Changeset Changeset, DateTime LastWrite)?> LatestChangesetAsync(string vault, string changesetKey, CancellationToken ct) =>
        await VaultAsync(VaultPath.Root.Child(vault), ct) is { Vault: var v }
            ? Changeset.Latest(
                v.Notes.Values.Select(n => n.Note), v.Trash.Select(t => t.Trashed), v.Moves, changesetKey,
                v.Attachments.Values.Select(a => a.Attachment), v.AttachmentTrash.Select(t => t.Trashed))
            : null;

    /// <summary>A path marked damaged is read from MongoDB again first, so a repair or removal in the database
    /// counts on the first access, without restarting the server.</summary>
    public async Task<StoredNote?> GetAsync(VaultPath path, CancellationToken ct)
    {
        if (await VaultAsync(path, ct) is not { } a) return null;
        if (a.Vault.Drive is not null) return await DriveNoteAsync(a, path, ct);
        var (vault, stored) = (a.Vault, a.ToVault(path));
        if (!vault.Notes.ContainsKey(stored)) await RefreshDamagedAsync(vault, stored, ct);
        return vault.Notes.TryGetValue(stored, out var n) && !Hides(a, n.Note) ? Shown(a, n.Note) : null;
    }

    /// <summary>As <see cref="GetAsync"/>, also a note hidden from the caller, for a move's link rewrite alone (ADR 0148).</summary>
    public async Task<StoredNote?> GetForUpkeepAsync(VaultPath path, CancellationToken ct)
    {
        if (await VaultAsync(path, ct) is not { } a) return null;
        var (vault, stored) = (a.Vault, a.ToVault(path));
        if (!vault.Notes.ContainsKey(stored)) await RefreshDamagedAsync(vault, stored, ct);
        return vault.Notes.TryGetValue(stored, out var n) ? Shown(a, n.Note) with { Hidden = Hides(a, n.Note) } : null;
    }

    /// <summary>A note or attachment path marked damaged is read from MongoDB again (<see cref="GetAsync"/>).</summary>
    private async Task RefreshDamagedAsync(UnlockedVault vault, VaultPath path, CancellationToken ct)
    {
        if (!vault.IsDamaged(path)) return;
        // The refresh writes the working set: not of an object a re-keying made old, nor during a run.
        catalog.CheckWritable(vault);
        await vault.Gate.WaitAsync(ct);
        try
        {
            catalog.CheckWritable(vault);
            await catalog.RefreshAsync(vault, path, ct);
        }
        finally
        {
            vault.Gate.Release();
        }
    }

    public async Task<bool> TryCreateAsync(StoredNote note, CancellationToken ct)
    {
        if (await VaultAsync(note.Path, ct) is not { } a) return false;
        RequireNoDrive(a);
        var vault = a.Vault;
        note = Stored(a, note);
        note = note with { Authorship = Authorship.After(null, note), Source = SourceAfter(note.Ref, null, note) };
        RequireShown(a, [note.Path]);
        if (note.Source is not null) RequireNoArticlesInSkills(a, [note.Path]);
        await PutMarkerBlobAsync(a, [note.Path], ct);
        var paths = new List<VaultPath> { note.Path };
        return await WriteAsync(vault, paths, async session =>
        {
            var id = ObjectId.GenerateNewId();
            note = note with { Protection = OriginalsMarks(vault, note.Path, note.Ref) };
            WriterRef.RequireStorable(note.Ref);
            if (Clash(vault, [], [note.Path]) is not null) return null;
            if (!await InsertNoteAsync(session, vault, id, note, ct)) return null;
            if (await InsertMarkersAsync(session, vault, [], [note.Path], note.LastWriter, note.Ref, note.LastWriteAt, note.Changeset, paths, ct) is not { } marked) return null;
            return () =>
            {
                vault.Notes = vault.Notes.SetItem(note.Path, (id, note));
                marked();
            };
        }, ct, adding: Bytes(note.Content), counted: Counted(note.Ref, note.Path));
    }

    /// <summary>
    /// Marks the notes a publication copies at <paramref name="stored"/> (vault paths) as copied (<see cref="StoredNote.Copied"/>,
    /// ADR 0025), in the publication's transaction under the vault's gate, which the caller holds and which checked their
    /// versions in the working set. Returns what to change in the working set once the transaction committed, under the
    /// same gate; a note changed in MongoDB meanwhile throws <see cref="Publishing.PublishingConflictException"/>, so the
    /// publication is made again. Only the mark and the revision change: no content, so nothing new is recorded or indexed.
    /// </summary>
    internal async Task<Action> MarkCopiedAsync(IClientSessionHandle session, UnlockedVault vault, IEnumerable<VaultPath> stored, CancellationToken ct)
    {
        var apply = new List<Action>();
        foreach (var path in stored)
        {
            var (id, note) = vault.Notes[path];
            if (note.Copied) continue;
            // The revision counts up: what is read off revision 1, the creation and who wrote the lines, is recorded, as a move does.
            var (createdAt, createdAtLeast) = NoteCreation.Of(note);
            var next = note with { Revision = note.Revision + 1, Copied = true, CreatedAt = createdAt, CreatedAtLeast = createdAtLeast, Authorship = Authorship.Of(note) };
            if (!await ReplaceAtRevisionAsync(session, catalog.Notes, vault, id, path, note.Revision, next.Revision, vault.SealNote(id, next), ct))
            {
                throw new Publishing.PublishingConflictException();
            }

            apply.Add(() => vault.Notes = vault.Notes.SetItem(path, (id, next)));
        }

        return () => apply.ForEach(a => a());
    }

    public async Task<bool> TryReplaceAsync(StoredNote current, StoredNote next, CancellationToken ct) =>
        (await TryCommitAsync(new NoteBatch { Replaces = { (current, next) } }, next.LastWriter, next.Ref ?? WriterRef.Unknown, next.LastWriteAt, ct)).Count == 0;

    /// <summary>
    /// Who wrote which line is recorded here for every note the batch writes (blame spec §5.4), from the working set's
    /// state the compare-and-swap replaces, never from the caller's: whatever record a caller's state carries is ignored.
    /// One transaction: replaces (compare-and-swap on the revision), notes and attachments to the trash, restored
    /// notes and attachments out of it, then the sources of all moves (notes' and attachments') are deleted (same check) before
    /// created notes and attachments, restored notes and attachments and move targets are inserted, so a note may move to where
    /// another one just left. Every move, of a note or an attachment, is recorded in the moves. The unique index refuses a target that exists. Any refusal aborts the transaction: nothing is written.
    /// The blobs the attachments name are put before (<see cref="PutBlobAsync"/>), outside the transaction, and checked in
    /// it (<see cref="RequireBlobsAsync"/>).
    /// </summary>
    public async Task<IReadOnlyList<VaultPath>> TryCommitAsync(NoteBatch batch, string by, WriterRef byRef, DateTime at, CancellationToken ct)
    {
        if (batch.IsEmpty) return [];
        var asked = batch.Paths.ToList();
        if (asked.Select(p => p.Vault).Distinct().Count() != 1) throw new ArgumentException("A batch changes notes of one vault", nameof(batch));
        if (await VaultAsync(asked[0], ct) is not { } access) return asked;
        RequireNoDrive(access);
        var vault = access.Vault;
        batch = Stored(access, batch);
        var paths = batch.Paths.ToList();

        // The last check of the rule a skill's folder stands under: it keeps text, PDFs and images, never other bytes.
        var skillsVault = vault.Kind == VaultKinds.Skills ? access.Vault.Name : null;
        var files = batch.AttachmentCreates.Concat(batch.AttachmentReplaces.Select(r => r.Next))
            .Concat(batch.AttachmentMoves.Select(m => m.Target)).Concat(batch.AttachmentRestores.Select(r => r.Restored));
        if (files.Any(a => a.Current.MediaType == AttachmentFormat.OctetStream && !FolderMarker.Is(a.Path) && SkillPaths.IsInSkillFolder(a.Path, skillsVault)))
        {
            throw new InvalidOperationException("A binary file inside a skill's folder; nothing was written.");
        }

        RequireUnprotected(access, batch);
        RequireSourceWrites(access, batch, byRef);
        var origins = await OriginsAsync(batch, vault, ct);
        var owners = SourceFiles(access, batch, byRef, origins);
        RequireNoArticlesInSkills(access, [
            .. batch.Creates.Where(c => (IsSource(byRef) && c.Source is not null) || origins.ContainsKey(c.Path)).Select(c => c.Path),
            .. batch.Moves.Where(m => vault.Notes.TryGetValue(m.Current.Path, out var entry) && entry.Note.Source is not null).Select(m => m.Target.Path),
            .. batch.Restores.Where(r => r.Trashed.Note.Source is not null).Select(r => r.Restored.Path),
        ]);
        await PutMarkerBlobAsync(access, Placed(batch), ct);
        // A Zotero item copied into a shared vault comes without its private parts, in this same commit (Zotero items design
        // §6). The question and the commit are made under the Zotero items' write lock of the vault, which the strip of a
        // share takes too: a share made before the question is seen by it, one made after it strips once the copy is in. A
        // failure to ask refuses the copy.
        var zoteroCopies = origins.Count > 0 && batch.Creates.Any(c => origins.ContainsKey(c.Path) && c.Source?.Type == NoteSources.Zotero);
        var strippedCopies = false;
        var copyTerms = new Dictionary<string, Func<Kumbu.Core.Zotero.ZoteroSource, Kumbu.Core.Zotero.ZoteroSource>>(StringComparer.Ordinal);
        VaultPath? conflict = null;
        IReadOnlyList<ObjectId> withdrawn = [];
        var createdNotes = new List<StoredNote>();
        HashSet<VaultPath> replaced = batch.Overwrites ? [.. batch.Trashes.Select(t => t.Path), .. batch.AttachmentTrashes.Select(t => t.Path)] : [];
        var held = batch.Checkpoint is { } name ? vault.Checkpoints.FirstOrDefault(c => c.Checkpoint.Name == name) : null;
        // Removed since it was read: its marks aren't known any more, and nothing may come back without them.
        if (batch.Checkpoint is not null && held is null) return asked;
        var written = zoteroCopies ? await Zotero.ZoteroItems.LockedAsync(access, CommitAsync, ct) : await CommitAsync();

        if (written) await DeleteAiLinksAsync(withdrawn);
        if (written) await RelinkIfArticlesAsync(vault, byRef, batch.Trashes.Concat(batch.Restores.Select(r => r.Trashed.Note)).Concat(createdNotes), ct);

        // After the commit, which stands: a PDF whose job isn't queued now is queued at the vault's next unlock.
        if (written && pdf is not null)
        {
            var states = batch.AttachmentCreates.Concat(batch.AttachmentReplaces.Select(r => r.Next))
                .Concat(batch.AttachmentRestores.Select(r => r.Restored)).Concat(batch.AttachmentMoves.Select(m => m.Target))
                .Select(a => a.Current);
            await pdf.EnqueueAsync(vault, states, CancellationToken.None);
        }

        return written ? [] : [access.ToCaller(conflict ?? paths[0])];

        async Task<bool> CommitAsync()
        {
            if (zoteroCopies)
            {
                // Each block of a copy names its person as the vault it comes into knows her (Zotero items design §4).
                foreach (var from in origins.Values.Select(o => o.Access).DistinctBy(a => a.Id))
                {
                    copyTerms[from.Id] = await Zotero.ZoteroItems.CopyTermsAsync(catalog.Database, from, access, ct);
                }

                strippedCopies = await Zotero.PrivateStrip.SharedAsync(catalog.Database, vault.Id, ct);
                if (Zotero.PrivateStrip.CopyAsked.TryGetValue(vault.Id, out var asked)) await asked();
            }

            return await WriteAsync(vault, paths, async session =>
            {
                withdrawn = [];
                createdNotes.Clear();
                var apply = new List<Action>();
                foreach (var (current, given) in batch.Replaces)
                {
                    WriterRef.RequireStorable(given.Ref, kept: WriterRef.Keeps(current, given));
                    // At another revision than the working set's, the record would be computed from a state it doesn't replace.
                    if (!vault.Notes.TryGetValue(current.Path, out var entry) || entry.Note.Revision != current.Revision) return Refuse(current.Path);
                    // The marks are the stored state's (ADR 0147): no caller's state changes them; nor the source's record but the source's (ADR 0176).
                    var next = given with { Authorship = Authorship.After(entry.Note, given), Protection = MarksOf(current.Path, entry.Note.Protection), Source = SourceAfter(byRef, entry.Note, given) };
                    if (!await ReplaceAtRevisionAsync(session, catalog.Notes, vault, entry.Id, current.Path, current.Revision, next.Revision, vault.SealNote(entry.Id, next), ct))
                    {
                        return Refuse(current.Path);
                    }

                    apply.Add(() => vault.Notes = vault.Notes.SetItem(current.Path, (entry.Id, next)));
                }

                foreach (var (current, given) in batch.AttachmentReplaces)
                {
                    WriterRef.RequireStorable(given.Ref, kept: WriterRef.Keeps(current, given));
                    if (!vault.Attachments.TryGetValue(current.Path, out var entry)
                        || given with { Protection = MarksOf(current.Path, entry.Attachment.Protection), SourceOf = owners.GetValueOrDefault(given.Path) } is var next
                        && !await ReplaceAtRevisionAsync(session, catalog.Attachments, vault, entry.Id, current.Path, current.Revision, next.Revision, vault.SealAttachment(entry.Id, next), ct))
                    {
                        return Refuse(current.Path);
                    }

                    apply.Add(() => vault.Attachments = vault.Attachments.SetItem(current.Path, (entry.Id, next)));
                }

                foreach (var current in batch.Trashes)
                {
                    if (await TrashInAsync(session, vault, KeptFromAi(current.Path) is { } hidden ? current with { Protection = hidden } : current, by, byRef, at, batch.Changeset, ct) is not { } trashed) return Refuse(current.Path);
                    apply.Add(trashed);
                }

                foreach (var current in batch.AttachmentTrashes)
                {
                    if (!vault.Attachments.TryGetValue(current.Path, out var entry)) return Refuse(current.Path);
                    var deleted = await catalog.Attachments.DeleteOneAsync(session, AtRevision(entry.Id, current.Revision, vault.PathId(current.Path)), cancellationToken: ct);
                    if (deleted.DeletedCount == 0) return Refuse(current.Path);

                    var trashed = new TrashedAttachment(KeptFromAi(current.Path) is { } hidden ? current with { Protection = hidden } : current, by, at, batch.Changeset, byRef);
                    WriterRef.RequireStorable(trashed.Ref);
                    var trashId = ObjectId.GenerateNewId();
                    await catalog.AttachmentTrash.InsertOneAsync(
                        session,
                        new SealedDocument { Id = trashId, Vault = vault.Id, PathId = vault.PathId(current.Path), DeletedAt = at, Blob = vault.SealAttachmentTrash(trashId, trashed) },
                        cancellationToken: ct);
                    apply.Add(() =>
                    {
                        vault.Attachments = vault.Attachments.Remove(current.Path);
                        vault.AttachmentTrash = vault.AttachmentTrash.Add((trashId, trashed));
                    });
                }

                var restoring = new List<(TrashedNote Was, StoredNote Restored)>();
                foreach (var (trashed, restored) in batch.Restores)
                {
                    var entry = vault.Trash.FirstOrDefault(t => t.Trashed.IsSameEntry(trashed));
                    if (entry.Trashed is null) return Refuse(restored.Path);
                    var removed = await catalog.Trash.DeleteOneAsync(
                        session, F.Eq(d => d.Id, entry.Id) & F.Eq(d => d.PathId, vault.PathId(trashed.Note.Path)), cancellationToken: ct);
                    if (removed.DeletedCount == 0) return Refuse(restored.Path);
                    restoring.Add((entry.Trashed, restored));
                    apply.Add(() => vault.Trash = vault.Trash.Remove(entry));
                }

                foreach (var (trashed, restored) in batch.AttachmentRestores)
                {
                    var entry = vault.AttachmentTrash.FirstOrDefault(t => t.Trashed.IsSameEntry(trashed));
                    if (entry.Trashed is null) return Refuse(restored.Path);
                    var removed = await catalog.AttachmentTrash.DeleteOneAsync(
                        session, F.Eq(d => d.Id, entry.Id) & F.Eq(d => d.PathId, vault.PathId(trashed.Attachment.Path)), cancellationToken: ct);
                    if (removed.DeletedCount == 0) return Refuse(restored.Path);
                    apply.Add(() => vault.AttachmentTrash = vault.AttachmentTrash.Remove(entry));
                }

                foreach (var (current, _) in batch.Moves)
                {
                    // As for replaces: the target's record is computed from this entry.
                    if (!vault.Notes.TryGetValue(current.Path, out var entry) || entry.Note.Revision != current.Revision) return Refuse(current.Path);
                    var deleted = await catalog.Notes.DeleteOneAsync(session, AtRevision(entry.Id, current.Revision, vault.PathId(current.Path)), cancellationToken: ct);
                    if (deleted.DeletedCount == 0) return Refuse(current.Path);
                    apply.Add(() => vault.Notes = vault.Notes.Remove(current.Path));
                }

                foreach (var (current, _) in batch.AttachmentMoves)
                {
                    if (!vault.Attachments.TryGetValue(current.Path, out var entry)) return Refuse(current.Path);
                    var deleted = await catalog.Attachments.DeleteOneAsync(session, AtRevision(entry.Id, current.Revision, vault.PathId(current.Path)), cancellationToken: ct);
                    if (deleted.DeletedCount == 0) return Refuse(current.Path);
                    apply.Add(() => vault.Attachments = vault.Attachments.Remove(current.Path));
                }

                foreach (var create in batch.Creates)
                {
                    // A new file starts unmarked, a copy too (ADR 0147), but for one moved here (KeptFromAi), a conflict copy and one put back (OriginalsMarks), and is an article only if the source wrote it or it is a
                    // copy of one, checked here against the article as stored now (ADR 0176).
                    var given = create;
                    var copied = origins.TryGetValue(given.Path, out var origin) ? CopiedSource(origin.Access, origin.Path, given) : null;
                    if (copied?.Zotero is { } work && copyTerms.TryGetValue(origin.Access.Id, out var terms)) copied = copied with { Zotero = terms(work) };
                    if (strippedCopies && copied?.Zotero is not null) (given, copied) = Zotero.PrivateStrip.CopyStripped(given, copied);
                    var note = given with { Authorship = Authorship.After(null, given), Protection = MarksOf(given.Path, KeptFromAi(given.Path) ?? OriginalsMarks(vault, given.Path, given.Ref, batch.Again.Contains(given.Path))), Source = SourceAfter(byRef, null, given, copied) };
                    var id = ObjectId.GenerateNewId();
                    WriterRef.RequireStorable(note.Ref);
                    if (!await InsertNoteAsync(session, vault, id, note, ct)) return Refuse(note.Path);
                    createdNotes.Add(note);
                    apply.Add(() => vault.Notes = vault.Notes.SetItem(note.Path, (id, note)));
                }

                foreach (var (was, given) in restoring)
                {
                    // Who wrote which line carries on from the state that went to the trash.
                    var restored = given with
                    {
                        Authorship = Authorship.After(was.Note, given), Protection = was.Note.Protection, Source = SourceAfter(byRef, was.Note, given),
                        Travels = Travels.Back(was, vault.Id, at),
                    };
                    var id = ObjectId.GenerateNewId();
                    WriterRef.RequireStorable(restored.Ref);
                    if (!await InsertNoteAsync(session, vault, id, restored, ct)) return Refuse(restored.Path);
                    apply.Add(() => vault.Notes = vault.Notes.SetItem(restored.Path, (id, restored)));
                }

                var attachmentTrash = vault.AttachmentTrash;
                foreach (var created in batch.AttachmentCreates.Select(c => c with { Protection = MarksOf(c.Path, KeptFromAi(c.Path) ?? OriginalsMarks(vault, c.Path, c.Ref, batch.Again.Contains(c.Path))), SourceOf = owners.GetValueOrDefault(c.Path) })
                    .Concat(batch.AttachmentRestores.Select(r => r.Restored with
                    {
                        Protection = attachmentTrash.FirstOrDefault(t => t.Trashed.IsSameEntry(r.Trashed)).Trashed?.Attachment.Protection,
                        SourceOf = owners.GetValueOrDefault(r.Restored.Path),
                    })))
                {
                    var id = ObjectId.GenerateNewId();
                    WriterRef.RequireStorable(created.Ref);
                    if (!await InsertAttachmentAsync(session, vault, id, created, ct)) return Refuse(created.Path);
                    apply.Add(() => vault.Attachments = vault.Attachments.SetItem(created.Path, (id, created)));
                }

                foreach (var (current, given) in batch.Moves)
                {
                    // The source is still in the working set: it leaves it only once the transaction stands.
                    // Its marks move with it (ADR 0147), and so does the source's record (ADR 0176). A link that another vault's
                    // note took along may name it by the place it leaves here (ADR 0221).
                    var was = vault.Notes[current.Path].Note;
                    var target = given with
                    {
                        Authorship = Authorship.After(was, given), Protection = MarksOf(given.Path, was.Protection), Source = SourceAfter(byRef, was, given), Travels = Travels.After(was, vault.Id, at, given.Travels?.Links),
                    };
                    var id = ObjectId.GenerateNewId();
                    WriterRef.RequireStorable(target.Ref, kept: WriterRef.Keeps(current, target));
                    if (!await InsertNoteAsync(session, vault, id, target, ct)) return Refuse(target.Path);
                    var move = await RecordMoveAsync(session, current.Path, target.Path);
                    apply.Add(() =>
                    {
                        vault.Notes = vault.Notes.SetItem(target.Path, (id, target));
                        vault.Moves = vault.Moves.Add(move);
                    });
                }

                foreach (var (current, given) in batch.AttachmentMoves)
                {
                    var target = given with { Protection = MarksOf(given.Path, vault.Attachments[current.Path].Attachment.Protection), SourceOf = owners.GetValueOrDefault(given.Path) };
                    var id = ObjectId.GenerateNewId();
                    WriterRef.RequireStorable(target.Ref, kept: WriterRef.Keeps(current, target));
                    if (!await InsertAttachmentAsync(session, vault, id, target, ct)) return Refuse(target.Path);
                    var move = await RecordMoveAsync(session, current.Path, target.Path);
                    apply.Add(() =>
                    {
                        vault.Attachments = vault.Attachments.SetItem(target.Path, (id, target));
                        vault.Moves = vault.Moves.Add(move);
                    });
                }

                var placed = Placed(batch);
                var leaving = batch.Trashes.Select(t => t.Path).Concat(batch.AttachmentTrashes.Select(t => t.Path))
                    .Concat(batch.Moves.Select(m => m.Current.Path)).Concat(batch.AttachmentMoves.Select(m => m.Current.Path)).ToList();
                if (Clash(vault, leaving, placed) is { } clash) return Refuse(clash);
                if (await InsertMarkersAsync(session, vault, leaving, placed, by, byRef, at, batch.Changeset, paths, ct) is not { } marked) return Refuse(placed[0]);
                apply.Add(marked);

                await RequireBlobsAsync(session, vault, NamedBlobs(batch), ct);
                withdrawn = await FollowAsync(session, access, batch, by, byRef, at, ct);
                return () => apply.ForEach(a => a());
            }, ct, adding: batch.AddsData ? Incoming(batch) : null, counted: Counted(batch, byRef));
        }

        // Not for AI in the vault it was moved from, so here too, by her own mark (NoteBatch.NotForAi).
        Protection? KeptFromAi(VaultPath path) => batch.NotForAi.Contains(path) ? Protection.None.WithNotForAi(MarkedAs(access), true) : null;

        // Beside the file's own marks those of the file whose place it takes, as a replace keeps them (ADR 0147), and the ones
        // Not for AI of the checkpoint its content comes from (ADR 0153). What goes to the trash is still in the working set here.
        Protection? MarksOf(VaultPath path, Protection? own)
        {
            if (replaced.Contains(path)) own = Protection.Both(own, vault.Notes.TryGetValue(path, out var note) ? note.Note.Protection : vault.Attachments.TryGetValue(path, out var file) ? file.Attachment.Protection : null);
            return held is not null && batch.FromCheckpoint.Contains(path) && held.Marks.TryGetValue(path, out var then)
                ? Protection.Both(own, then.NotForAiOnly)
                : own;
        }

        Action? Refuse(VaultPath path)
        {
            conflict = path;
            return null;
        }

        async Task<MoveRecord> RecordMoveAsync(IClientSessionHandle session, VaultPath from, VaultPath to)
        {
            var move = new MoveRecord(from, to, by, at, batch.Changeset, byRef);
            WriterRef.RequireStorable(move.Ref);
            var moveId = ObjectId.GenerateNewId();
            await catalog.Moves.InsertOneAsync(
                session,
                new SealedDocument { Id = moveId, Vault = vault.Id, PathId = vault.PathId(from), At = at, Blob = vault.SealMove(moveId, move) },
                cancellationToken: ct);
            return move;
        }
    }

    /// <summary>Up to this many placed paths, <see cref="Clash"/> scans the vault's paths once per placed path instead of
    /// building their folders: a few scans of some thousand keys cost less than a set of them all.</summary>
    private const int FewPlaced = 64;

    /// <summary>
    /// The file and folder rule (<see cref="FileOrFolder"/>) once more, under the vault's gate in the write's transaction,
    /// so two writes racing can't break it: the path in the way when <paramref name="placed"/> are stored and
    /// <paramref name="leaving"/> are gone, or null. The writers checked it before, with their sentences.
    /// </summary>
    private static VaultPath? Clash(UnlockedVault vault, IEnumerable<VaultPath> leaving, IReadOnlyCollection<VaultPath> placed)
    {
        if (placed.Count == 0) return null;
        // Most writes place a path or a few: look those up, rather than build a set of the whole vault under its gate.
        if (placed.Count <= FewPlaced)
        {
            return FileOrFolder.Clash(
                placed, leaving.ToHashSet(), p => vault.Notes.ContainsKey(p) || vault.Attachments.ContainsKey(p), vault.Notes.Keys.Concat(vault.Attachments.Keys));
        }

        var stored = vault.Notes.Keys.Concat(vault.Attachments.Keys).ToHashSet();
        stored.ExceptWith(leaving);
        stored.UnionWith(placed);
        return FileOrFolder.Clash(placed, stored);
    }

    /// <summary>Where the batch puts a note or a file: what it creates, restores and moves to.</summary>
    private static List<VaultPath> Placed(NoteBatch batch) =>
    [
        .. batch.Creates.Select(c => c.Path), .. batch.Restores.Select(r => r.Restored.Path), .. batch.AttachmentCreates.Select(c => c.Path),
        .. batch.AttachmentRestores.Select(r => r.Restored.Path),
        .. batch.Moves.Select(m => m.Target.Path), .. batch.AttachmentMoves.Select(m => m.Target.Path),
    ];

    /// <summary>
    /// The folders of <paramref name="placed"/> that hold no marker once <paramref name="leaving"/> has left (ADR 0072):
    /// every folder holds one, written wherever a folder comes into being, so that it stays when its last file leaves.
    /// A marker the write places itself is its folder's. A source's folders hold none (<see cref="SourceFolders"/>): they are
    /// there while they hold its files, and go with the last one, as its note does.
    /// </summary>
    private static List<VaultPath> UnmarkedFolders(UnlockedVault vault, IEnumerable<VaultPath> leaving, IEnumerable<VaultPath> placed)
    {
        var placing = placed.ToHashSet();
        var gone = leaving.Where(FolderMarker.Is).ToHashSet();
        return [.. placing.SelectMany(FileOrFolder.FoldersAbove).Distinct()
            .Where(f => !SourceFolders.IsWithin(f) && FolderMarker.In(f) is var m && !placing.Contains(m) && (!vault.Attachments.ContainsKey(m) || gone.Contains(m)))];
    }

    /// <summary>The bytes of a marker (none) put before a write that will need one, as every blob is put before the
    /// transaction that names it; the transaction looks for the markers its folders need again, under the gate.</summary>
    private async Task PutMarkerBlobAsync(VaultAccess access, IEnumerable<VaultPath> placed, CancellationToken ct)
    {
        if (UnmarkedFolders(access.Vault, [], placed).Count > 0) await PutBlobAsync(access.Name, ReadOnlyMemory<byte>.Empty, ct);
    }

    /// <summary>
    /// In the write's transaction, under the vault's gate: a marker for every folder of <paramref name="placed"/> that
    /// holds none, written as the write's own, its paths added to <paramref name="paths"/> so that the change record has
    /// them. What to change in the working set once the transaction committed, or null if a marker's path was taken.
    /// </summary>
    private async Task<Action?> InsertMarkersAsync(
        IClientSessionHandle session, UnlockedVault vault, IEnumerable<VaultPath> leaving, IEnumerable<VaultPath> placed,
        string by, WriterRef? byRef, DateTime at, Changeset? changeset, List<VaultPath> paths, CancellationToken ct)
    {
        var folders = UnmarkedFolders(vault, leaving, placed);
        if (folders.Count == 0) return () => { };
        var blob = Convert.ToBase64String(vault.BlobId([]));
        var markers = new List<(ObjectId Id, StoredAttachment Marker)>();
        foreach (var folder in folders)
        {
            var marker = new StoredAttachment(FolderMarker.In(folder), FolderMarker.State(blob), 1, by, at, [], changeset, byRef);
            var id = ObjectId.GenerateNewId();
            if (!await InsertAttachmentAsync(session, vault, id, marker, ct)) return null;
            markers.Add((id, marker));
        }

        await RequireBlobsAsync(session, vault, [(markers[0].Marker.Path, blob)], ct);
        paths.AddRange(markers.Select(m => m.Marker.Path));
        return () => vault.Attachments = vault.Attachments.SetItems(markers.Select(m => KeyValuePair.Create(m.Marker.Path, m)));
    }

    /// <summary>
    /// The blobs the batch's new attachment states name, but for those the records it replaces, moves or takes out of
    /// the trash hold already: the batch checks those records at their revision, so their blobs are still referenced.
    /// The others came from a checkpoint, another record or a put, read before the commit.
    /// </summary>
    private static IEnumerable<(VaultPath Path, string BlobId)> NamedBlobs(NoteBatch batch)
    {
        var held = batch.AttachmentReplaces.Select(r => r.Current)
            .Concat(batch.AttachmentMoves.Select(m => m.Current))
            .Concat(batch.AttachmentRestores.Select(r => r.Trashed.Attachment))
            .SelectMany(States).Select(s => s.BlobId).ToHashSet(StringComparer.Ordinal);
        return batch.AttachmentReplaces.Select(r => r.Next)
            .Concat(batch.AttachmentCreates)
            .Concat(batch.AttachmentRestores.Select(r => r.Restored))
            .Concat(batch.AttachmentMoves.Select(m => m.Target))
            .SelectMany(a => States(a).Select(s => (a.Path, s.BlobId)))
            .Where(n => !held.Contains(n.BlobId));

        static IEnumerable<AttachmentState> States(StoredAttachment a) => a.History.Select(h => h.State).Prepend(a.Current);
    }

    /// <summary>The index <see cref="RequireBlobsAsync"/> reads by: it holds all it needs, so no blob is fetched.</summary>
    internal static readonly BsonDocument BlobTimeIndex = new() { { "vault", 1 }, { "bid", 1 }, { "at", 1 } };

    /// <summary>
    /// Within the transaction, under the vault's gate: every blob <paramref name="named"/> must be stored, or the
    /// transaction is refused with <see cref="ContentMissingException"/>. A reference read before the commit (from a
    /// checkpoint, say) may name a blob that only something removed meanwhile held. Whether each is stored, and when it
    /// was last put, is read from <see cref="BlobTimeIndex"/> alone, never from the blobs. A blob that the sweep could
    /// release soon (older than half its <see cref="BlobSweep.Grace"/>) and that nothing in the working set holds any
    /// more is made young again: the touch moves it past the sweep's cutoff and conflicts with a sweep deleting it at the
    /// same time. One the working set still holds can't be released while the gate is held, since every sweep of this
    /// process takes it; only a process whose working set is behind another's removals is left to the check above.
    /// </summary>
    private async Task RequireBlobsAsync(IClientSessionHandle session, UnlockedVault vault, IEnumerable<(VaultPath Path, string BlobId)> named, CancellationToken ct)
    {
        var wanted = named.DistinctBy(n => n.BlobId).ToList();
        if (wanted.Count == 0) return;
        var ids = wanted.Select(n => TryParseBlobId(n.BlobId, out var id) ? id : []).Where(id => id.Length > 0).ToList();
        var f = Builders<BlobDocument>.Filter;
        var filter = f.Eq(d => d.Vault, vault.Id) & f.In(d => d.BlobId, ids);
        var stored = new Dictionary<string, DateTime>(StringComparer.Ordinal);
        var found = await catalog.Blobs.Find(session, filter, new FindOptions { Hint = BlobTimeIndex })
            .Project(new BsonDocument { { "bid", 1 }, { "at", 1 }, { "_id", 0 } })
            .ToListAsync(ct);
        foreach (var doc in found) stored[Convert.ToBase64String(doc["bid"].AsByteArray)] = doc["at"].ToUniversalTime();

        if (wanted.Where(n => !stored.ContainsKey(n.BlobId)).Select(n => Shown(vault, n.Path).Value).Distinct().Order(StringComparer.Ordinal).ToList() is { Count: > 0 } missing)
        {
            throw new ContentMissingException($"The content of {string.Join(", ", missing)} is no longer stored (it was removed meanwhile); nothing was written. Try again.");
        }

        var soon = catalog.Now - BlobSweep.Grace / 2;
        var old = stored.Where(b => b.Value < soon).Select(b => b.Key).ToList();
        if (old.Count == 0) return;
        var held = BlobSweep.References(
            vault.Attachments.Values.Select(a => a.Attachment), vault.AttachmentTrash.Select(t => t.Trashed), vault.Checkpoints.Select(c => c.Checkpoint));
        var touch = old.Where(id => !held.Contains(id)).Select(Convert.FromBase64String).ToList();
        if (touch.Count == 0) return;
        var touched = await catalog.Blobs.UpdateManyAsync(
            session, f.Eq(d => d.Vault, vault.Id) & f.In(d => d.BlobId, touch), Builders<BlobDocument>.Update.Set(d => d.At, catalog.Now), cancellationToken: ct);
        if (touched.MatchedCount < touch.Count)
        {
            throw new ContentMissingException("The content of a file is no longer stored (it was removed meanwhile); nothing was written. Try again.");
        }
    }

    /// <summary>As <see cref="GetAsync"/>, a damaged path is read from MongoDB again first.</summary>
    public async Task<StoredAttachment?> GetAttachmentAsync(VaultPath path, CancellationToken ct)
    {
        if (await VaultAsync(path, ct) is not { } access) return null;
        if (access.Vault.Drive is { } drive)
        {
            return path.IsAttachment && drive.Listing.Files.TryGetValue(access.ToVault(path), out var file) ? DriveAttachment(access, path, file) : null;
        }

        var (vault, stored) = (access.Vault, access.ToVault(path));
        if (!vault.Attachments.ContainsKey(stored)) await RefreshDamagedAsync(vault, stored, ct);
        return vault.Attachments.TryGetValue(stored, out var a) && !Hides(access, a.Attachment) ? Shown(access, a.Attachment) : null;
    }

    public async Task<IReadOnlyList<StoredAttachment>> ListAttachmentsUnderAsync(VaultPath folder, CancellationToken ct)
    {
        if (await DriveAsync(folder, ct) is { } drive) return [.. DriveFilesUnder(drive, folder).Where(f => f.Path.IsAttachment).Select(f => DriveAttachment(drive, f.Path, f.File))];
        IEnumerable<VaultAccess> vaults = folder.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(folder, ct) is { } v ? [v] : [];
        var prefix = folder.IsRoot ? "/" : folder.Value + "/";
        return [.. vaults.SelectMany(v => v.Vault.Attachments.Values.Where(a => !Hides(v, a.Attachment)).Select(a => Shown(v, a.Attachment)))
            .Where(a => a.Path.Value.StartsWith(prefix, StringComparison.Ordinal))];
    }

    public async Task<IReadOnlyList<TrashedAttachment>> ListAttachmentTrashAsync(VaultPath? path, CancellationToken ct)
    {
        var scope = path ?? VaultPath.Root;
        IEnumerable<VaultAccess> vaults = scope.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(scope, ct) is { } v ? [v] : [];
        return [.. vaults
            .SelectMany(v => v.Vault.AttachmentTrash.Where(t => !Hides(v, t.Trashed)).Select(t => Shown(v, t.Trashed)))
            .Where(t => InScope(scope, t.Attachment.Path))
            .OrderByDescending(t => t.DeletedAt)];
    }

    /// <summary>
    /// The blob read from MongoDB and opened (<see cref="VaultCatalog.OpenBlobAsync"/>): the read and the decryption,
    /// when a file costs about twice its size, take one of the server's <see cref="VaultCatalog.FileReads"/> slots, so a
    /// slow download holds only its own bytes, never a slot. A file larger than 15 MB is read a chunk at a time, a slot
    /// for each.
    /// </summary>
    public async Task<Stream?> OpenBlobAsync(string vault, string blobId, CancellationToken ct)
    {
        if (blobId.StartsWith(DriveBlobPrefix, StringComparison.Ordinal))
        {
            if (await VaultAsync(VaultPath.Root.Child(vault), ct) is not { Vault: { Drive: { } drive } d } || DriveReader is not { } reader) return null;
            var file = drive.Listing.Files.Keys.FirstOrDefault(p => DriveBlobId(d, p) == blobId)
                ?? throw new Drives.DriveException(Drives.DriveException.Gone, "This file or folder is no longer on the server.");
            return new Drives.DriveContent(await reader.OpenAsync(d, file, ct));
        }

        if (await VaultAsync(VaultPath.Root.Child(vault), ct) is not { Vault: var v } || !TryParseBlobId(blobId, out var id)) return null;
        return await catalog.OpenBlobAsync(v, id, ct);
    }

    /// <summary>The unlocked vault of a path, as every read finds it; null if the credential has no such vault.</summary>
    internal async Task<UnlockedVault?> VaultOfAsync(VaultPath path, CancellationToken ct) => (await VaultAsync(path, ct))?.Vault;

    /// <summary>
    /// Stores the bytes sealed under their keyed hash unless the vault holds them already, in which case only their time
    /// is set to now: a blob that nothing references yet stays for <see cref="BlobSweep.Grace"/> after its last put, so
    /// the record that will name it can commit. Under the vault's gate, so neither a sweep, a deletion nor a re-keying run
    /// meets it half way.
    /// </summary>
    public async Task<string> PutBlobAsync(string vault, ReadOnlyMemory<byte> bytes, CancellationToken ct)
    {
        if (bytes.Length > AttachmentFormat.MaxBytes) throw new ArgumentException("An attachment holds at most 15 MB.", nameof(bytes));
        if (await VaultAsync(VaultPath.Root.Child(vault), ct) is not { Vault: var v } a) throw new ArgumentException($"There is no vault named '{vault}'.", nameof(vault));
        RequireNoDrive(a);
        var id = v.BlobId(bytes.Span);
        var filter = Builders<BlobDocument>.Filter.Eq(d => d.Vault, v.Id) & Builders<BlobDocument>.Filter.Eq(d => d.BlobId, id);

        catalog.CheckWritable(v, _byId.GetValueOrDefault(v.Id));
        // Counted as new bytes whether or not the vault holds them already: the check can't know before the gate. Bytes
        // found there give their space back.
        var reservation = RequireSpace(v, bytes.Length);
        try
        {
            await v.Gate.WaitAsync(ct);
            try
            {
                catalog.CheckWritable(v, _byId.GetValueOrDefault(v.Id));
                var touch = Builders<BlobDocument>.Update.Set(d => d.At, catalog.Now);
                if ((await catalog.Blobs.UpdateOneAsync(filter, touch, cancellationToken: ct)).MatchedCount == 0)
                {
                    try
                    {
                        await catalog.Blobs.InsertOneAsync(
                            new BlobDocument { Id = ObjectId.GenerateNewId(), Vault = v.Id, BlobId = id, Blob = v.SealBlob(id, bytes.Span), At = catalog.Now },
                            cancellationToken: ct);
                        if (reservation is not null) _quota!.Commit(reservation);
                    }
                    catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
                    {
                        // Another process put the same bytes meanwhile.
                        await catalog.Blobs.UpdateOneAsync(filter, touch, cancellationToken: ct);
                    }
                }
            }
            finally
            {
                v.Gate.Release();
            }
        }
        finally
        {
            _quota?.Release(reservation);
        }

        return Convert.ToBase64String(id);
    }

    /// <summary>
    /// Stores a file from <paramref name="content"/>, read once to its end, up to the server's bound
    /// (<see cref="VaultCatalog.MaxFileBytes"/>; <see cref="FileTooLargeException"/> beyond it, before a byte is read if
    /// <paramref name="declaredLength"/> says so, which is also checked against the quota first). Up to 15 MB it is one
    /// document, exactly as the bytes' overload stores it, and gets the same id; above, chunks and a head
    /// (<see cref="PutLargeBlobAsync"/>). What tells the two apart is reading past 15 MB, so up to that much is held
    /// while it is read, unless the declared length is larger.
    /// </summary>
    public Task<string> PutBlobAsync(string vault, Stream content, long? declaredLength, CancellationToken ct) =>
        PutBlobAsync(vault, ReadOnlyMemory<byte>.Empty, content, declaredLength, ct);

    /// <summary>
    /// As the stream's overload, for a body whose start, <paramref name="head"/>, the caller read already. A body known to
    /// be larger than 15 MB (a head longer than that, or a declared length above it) takes its write slots
    /// (<see cref="VaultCatalog.TakeFileWriteAsync"/>; <see cref="TooManyUploadsException"/> if they don't come in time)
    /// holding only that head, and is streamed on from it as it is: copied, a head
    /// of 15 MB and a byte, read to tell the body from a small one, would be held twice while it waits for a slot. Any
    /// other is read on after the head, as the stream's overload reads it.
    /// </summary>
    public async Task<string> PutBlobAsync(string vault, ReadOnlyMemory<byte> head, Stream rest, long? declaredLength, CancellationToken ct)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(declaredLength ?? 0, nameof(declaredLength));
        if (await VaultAsync(VaultPath.Root.Child(vault), ct) is not { Vault: var v } a) throw new ArgumentException($"There is no vault named '{vault}'.", nameof(vault));
        RequireNoDrive(a);
        var bound = catalog.MaxFileBytes;
        if (declaredLength > bound) throw new FileTooLargeException(bound);
        catalog.CheckWritable(v, _byId.GetValueOrDefault(v.Id));
        // A check only: each chunk holds its own space as it is written.
        if (declaredLength is { } declared) _quota?.Release(RequireSpace(v, declared));

        if (head.Length <= AttachmentFormat.MaxBytes && declaredLength is not > AttachmentFormat.MaxBytes)
        {
            var start = new MemoryStream();
            start.Write(head.Span);
            var buffer = new byte[81920];
            int read;
            while (start.Length <= AttachmentFormat.MaxBytes && (read = await rest.ReadAsync(buffer, ct)) > 0) start.Write(buffer, 0, read);
            if (start.Length <= AttachmentFormat.MaxBytes)
            {
                CheckLength(start.Length, declaredLength);
                return await PutBlobAsync(vault, start.GetBuffer().AsMemory(0, (int)start.Length), ct);
            }

            head = start.GetBuffer().AsMemory(0, (int)start.Length);
        }

        // Slots for the whole upload: each holds two chunks' bytes while it streams, whatever its link's speed.
        using (await catalog.TakeFileWriteAsync(_account, ct))
        {
            return await PutLargeBlobAsync(v, head, rest, bound, declaredLength, ct);
        }
    }

    /// <summary>A body whose length was declared must have had exactly that many bytes: a shorter one, cut off on its
    /// way, would be stored as a whole file, and one declared larger than 15 MB as a large one.</summary>
    private static void CheckLength(long size, long? declaredLength)
    {
        if (declaredLength is { } declared && size != declared)
        {
            throw new InvalidDataException($"The body held {(size > declared ? "more" : "fewer")} than the {declared} bytes it declared: nothing was stored.");
        }
    }

    /// <summary>
    /// A file larger than 15 MB (files spec, decisions 9–11): its chunks are sealed and written as they arrive, under a
    /// random data key of the file's own, then its head, so it exists only once the head does. Each chunk passes the
    /// quota before it is written and holds its space until the head commits it, or the put gives up and gives it back.
    /// The chunks are written outside the vault's gate: a gigabyte arriving over a slow link must not hold up every other
    /// write to the vault, and chunks no head names are harmless. Only the head's insert takes the gate, as the bytes'
    /// overload does. A put that fails or is refused half way deletes the chunks it wrote (as far as it can: the sweep
    /// takes what it leaves once it is older than <see cref="BlobSweep.Grace"/>); one whose head finds the same bytes
    /// stored makes that blob young again and deletes its own chunks.
    /// </summary>
    private async Task<string> PutLargeBlobAsync(UnlockedVault v, ReadOnlyMemory<byte> head, Stream content, long bound, long? declaredLength, CancellationToken ct)
    {
        var headId = ObjectId.GenerateNewId();
        var key = Kumbu.Core.Crypto.VaultCrypto.NewKey();
        using var hash = System.Security.Cryptography.IncrementalHash.CreateHash(System.Security.Cryptography.HashAlgorithmName.SHA256);
        var reservations = new List<Accounts.QuotaReservation>();
        var c = Builders<BlobChunkDocument>.Filter;
        var ours = c.Eq(d => d.Vault, v.Id) & c.Eq(d => d.Head, headId);
        try
        {
            var chunk = new byte[LargeBlobHead.ChunkBytes];
            var next = new byte[LargeBlobHead.ChunkBytes];
            int length;
            (length, head) = await FillAsync(head, content, chunk, ct);
            var (size, n) = (0L, 0);
            while (true)
            {
                // The next chunk is read before this one is sealed: only then is it known whether this is the last.
                var nextLength = 0;
                if (length == chunk.Length) (nextLength, head) = await FillAsync(head, content, next, ct);
                size += length;
                if (size > bound) throw new FileTooLargeException(bound);
                if (size > declaredLength || nextLength == 0) CheckLength(size, declaredLength);
                // Stopped here once the vault is deleted or being re-keyed, rather than at the head.
                catalog.CheckWritable(v, _byId.GetValueOrDefault(v.Id));
                if (RequireSpace(v, length) is { } reservation) reservations.Add(reservation);
                hash.AppendData(chunk, 0, length);
                await catalog.BlobChunks.InsertOneAsync(
                    new BlobChunkDocument
                    {
                        Id = ObjectId.GenerateNewId(), Vault = v.Id, Head = headId, N = n, Blob = v.SealChunk(key, headId, n, nextLength == 0, chunk.AsSpan(0, length)),
                        At = catalog.Now,
                    },
                    cancellationToken: ct);
                if (nextLength == 0) break;
                (chunk, next, length, n) = (next, chunk, nextLength, n + 1);
            }

            var sha = hash.GetHashAndReset();
            var id = v.LargeBlobId(sha);
            if (await PutHeadAsync(v, headId, id, new LargeBlobHead(LargeBlobHead.Marker, key, size, n + 1, LargeBlobHead.ChunkBytes, sha), ct))
            {
                foreach (var reservation in reservations) _quota!.Commit(reservation);
            }
            else
            {
                await catalog.BlobChunks.DeleteManyAsync(ours, CancellationToken.None);
            }

            return Convert.ToBase64String(id);
        }
        catch
        {
            try
            {
                // A head whose insert reached the server while the call failed (cancelled after it was sent, a
                // connection reset) keeps its chunks: it is whole, and another upload of its bytes may have found it
                // meanwhile; unreferenced, the sweep releases it with them.
                if (await catalog.Blobs.CountDocumentsAsync(Builders<BlobDocument>.Filter.Eq(d => d.Id, headId), cancellationToken: CancellationToken.None) == 0)
                {
                    await catalog.BlobChunks.DeleteManyAsync(ours, CancellationToken.None);
                }
            }
            catch (MongoException)
            {
                // The sweep's to take, past its grace; the put's own failure is what the caller learns.
            }

            throw;
        }
        finally
        {
            foreach (var reservation in reservations) _quota?.Release(reservation);
        }
    }

    /// <summary>
    /// The head of a large file, under the vault's gate: true if it was inserted, false if the vault holds the same bytes
    /// already, whose blob is made young again. The sweep, under the same gate, takes chunks without a head once the
    /// newest of them is older than its grace: an upload that waited longer than that between two chunks may have lost
    /// some. It counts its chunks before the head goes in, so a file the sweep cut short is refused, never stored. A head
    /// of the same bytes found without all its chunks (one whose upload failed as its insert reached the server, and
    /// whose chunks went) is replaced by this one, chunks and all, rather than found: otherwise every later upload of
    /// those bytes would find it, and none would ever open.
    /// </summary>
    private async Task<bool> PutHeadAsync(UnlockedVault v, ObjectId headId, byte[] id, LargeBlobHead head, CancellationToken ct)
    {
        var filter = Builders<BlobDocument>.Filter.Eq(d => d.Vault, v.Id) & Builders<BlobDocument>.Filter.Eq(d => d.BlobId, id);
        var touch = Builders<BlobDocument>.Update.Set(d => d.At, catalog.Now);
        var c = Builders<BlobChunkDocument>.Filter;
        await v.Gate.WaitAsync(ct);
        try
        {
            catalog.CheckWritable(v, _byId.GetValueOrDefault(v.Id));
            if (await catalog.Blobs.Find(filter).FirstOrDefaultAsync(ct) is { } held)
            {
                var of = c.Eq(d => d.Vault, v.Id) & c.Eq(d => d.Head, held.Id);
                if (held.Chunks is not { } count || await catalog.BlobChunks.CountDocumentsAsync(of, cancellationToken: ct) == count)
                {
                    await catalog.Blobs.UpdateOneAsync(Builders<BlobDocument>.Filter.Eq(d => d.Id, held.Id), touch, cancellationToken: ct);
                    return false;
                }

                await catalog.Blobs.DeleteOneAsync(Builders<BlobDocument>.Filter.Eq(d => d.Id, held.Id), ct);
                await catalog.BlobChunks.DeleteManyAsync(of, ct);
            }

            if (await catalog.BlobChunks.CountDocumentsAsync(c.Eq(d => d.Vault, v.Id) & c.Eq(d => d.Head, headId), cancellationToken: ct) != head.Chunks)
            {
                throw new ContentMissingException("The upload was too slow: part of the file was removed meanwhile, so nothing was stored. Try again.");
            }

            try
            {
                await catalog.Blobs.InsertOneAsync(
                    new BlobDocument { Id = headId, Vault = v.Id, BlobId = id, Blob = v.SealLargeBlobHead(id, head), At = catalog.Now, Chunks = head.Chunks },
                    cancellationToken: ct);
                return true;
            }
            catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                // Another process put the same bytes meanwhile.
                await catalog.Blobs.UpdateOneAsync(filter, touch, cancellationToken: ct);
                return false;
            }
        }
        finally
        {
            v.Gate.Release();
        }
    }

    /// <summary>Fills <paramref name="buffer"/> from what was read already, <paramref name="head"/>, then from
    /// <paramref name="content"/>; less only at the end. Returns how much it filled, and what is left of the head.</summary>
    private static async Task<(int Filled, ReadOnlyMemory<byte> Head)> FillAsync(ReadOnlyMemory<byte> head, Stream content, byte[] buffer, CancellationToken ct)
    {
        var filled = Math.Min(head.Length, buffer.Length);
        head[..filled].CopyTo(buffer);
        // Used up, let go of: of a start the store read itself, nothing else holds it.
        head = filled == head.Length ? ReadOnlyMemory<byte>.Empty : head[filled..];
        while (filled < buffer.Length)
        {
            var read = await content.ReadAsync(buffer.AsMemory(filled), ct);
            if (read == 0) break;
            filled += read;
        }

        return (filled, head);
    }

    internal static bool TryParseBlobId(string blobId, out byte[] id)
    {
        id = new byte[32];
        return Convert.TryFromBase64String(blobId, id, out var written) && written == id.Length;
    }

    /// <summary>
    /// Sets or clears the caller's own read-only mark on a note or attachment (ADR 0147): the owner's for the owner, hers
    /// for a member. A new revision of the stored state, its content untouched, so no version, no history entry and the
    /// same version token. Null if there is no such file (or vault), false if it changed meanwhile; a vault read-only for
    /// her refuses it, as every write. Only the web app's marking endpoint calls this.
    /// </summary>
    internal Task<bool?> SetReadOnlyAsync(VaultPath path, bool readOnly, CancellationToken ct) =>
        SetMarkAsync(path, (p, m) => p.SeenBy(m).Mine == readOnly, (p, m) => p.With(m, readOnly), ct);

    /// <summary>Sets or clears the caller's own Not for AI mark on a file (ADR 0148), as <see cref="SetReadOnlyAsync"/>.</summary>
    internal Task<bool?> SetNotForAiAsync(VaultPath path, bool notForAi, CancellationToken ct) =>
        SetMarkAsync(path, (p, m) => p.NotForAiSeenBy(m).Mine == notForAi, (p, m) => p.WithNotForAi(m, notForAi), ct);

    /// <summary>
    /// Changes the caller's own mark on the file at <paramref name="path"/> by <paramref name="next"/>, unless
    /// <paramref name="already"/> says it is so: a new revision, no new version. Null when there is no such file, false
    /// when it changed meanwhile.
    /// </summary>
    private async Task<bool?> SetMarkAsync(VaultPath path, Func<Protection, string?, bool> already, Func<Protection, string?, Protection?> next, CancellationToken ct)
    {
        if (await VaultAsync(path, ct) is not { } a) return null;
        var vault = a.Vault;
        var stored = a.ToVault(path);
        var membership = MarkedAs(a);
        if (vault.Notes.TryGetValue(stored, out var note))
        {
            if (already(note.Note.Protection ?? Protection.None, membership)) return true;
            return await UnderGateAsync(vault, [stored], async session =>
            {
                if (!vault.Notes.TryGetValue(stored, out var entry) || entry.Note.Revision != note.Note.Revision) return null;
                var changed = entry.Note with { Revision = entry.Note.Revision + 1, Protection = next(entry.Note.Protection ?? Protection.None, membership) };
                if (!await ReplaceAtRevisionAsync(session, catalog.Notes, vault, entry.Id, stored, entry.Note.Revision, changed.Revision, vault.SealNote(entry.Id, changed), ct)) return null;
                return () => vault.Notes = vault.Notes.SetItem(stored, (entry.Id, changed));
            }, a, null, ct);
        }

        if (!vault.Attachments.TryGetValue(stored, out var file) || FolderMarker.Is(stored)) return null;
        if (already(file.Attachment.Protection ?? Protection.None, membership)) return true;
        return await UnderGateAsync(vault, [stored], async session =>
        {
            if (!vault.Attachments.TryGetValue(stored, out var entry) || entry.Attachment.Revision != file.Attachment.Revision) return null;
            var changed = entry.Attachment with { Revision = entry.Attachment.Revision + 1, Protection = next(entry.Attachment.Protection ?? Protection.None, membership) };
            if (!await ReplaceAtRevisionAsync(session, catalog.Attachments, vault, entry.Id, stored, entry.Attachment.Revision, changed.Revision, vault.SealAttachment(entry.Id, changed), ct)) return null;
            return () => vault.Attachments = vault.Attachments.SetItem(stored, (entry.Id, changed));
        }, a, null, ct);
    }

    public async Task<bool> TryTrashAsync(StoredNote current, string deletedBy, WriterRef deletedByRef, DateTime deletedAt, CancellationToken ct)
    {
        if (await VaultAsync(current.Path, ct) is not { } a) return false;
        RequireNoDrive(a);
        var vault = a.Vault;
        current = Stored(a, current);
        RequireUnprotected(a, new NoteBatch { Trashes = { current } });
        IReadOnlyList<ObjectId> withdrawn = [];
        var written = await WriteAsync(vault, [current.Path], async session =>
        {
            withdrawn = [];
            if (await TrashInAsync(session, vault, current, deletedBy, deletedByRef, deletedAt, null, ct) is not { } trashed) return null;
            withdrawn = await FollowAsync(session, a, new NoteBatch { Trashes = { current } }, deletedBy, deletedByRef, deletedAt, ct);
            return trashed;
        }, ct, counted: Counted(deletedByRef, current.Path));
        if (written) await DeleteAiLinksAsync(withdrawn);
        if (written) await RelinkIfArticlesAsync(vault, deletedByRef, [current], ct);
        return written;
    }

    /// <summary>The vault's publications and marks after a batch, in its transaction; a refusal aborts the batch. A store
    /// without <see cref="Publishing.Publications"/> fails closed: it trashes and moves nothing in a vault that has a
    /// publishing record. Returns the publications withdrawn, for <see cref="DeleteAiLinksAsync"/>.</summary>
    private async Task<IReadOnlyList<ObjectId>> FollowAsync(
        IClientSessionHandle session, VaultAccess access, NoteBatch batch, string by, WriterRef byRef, DateTime at, CancellationToken ct)
    {
        if (_publications is not null)
        {
            return await _publications.FollowAsync(
                session, access, credential is ApiKeyCredential { Device: true }, credential is UserCredential, batch, by, byRef, at, ct);
        }

        if ((batch.Trashes.Count > 0 || batch.Moves.Count > 0 || batch.AttachmentMoves.Count > 0)
            && await catalog.Publishing.Find(session, F.Eq(d => d.Vault, access.Id)).AnyAsync(ct))
        {
            throw new InvalidOperationException("A note store without publications can't trash or move in a vault that publishes; nothing was written.");
        }

        return [];
    }

    /// <summary>The AI links of the publications a committed batch withdrew, outside its transaction.</summary>
    private Task DeleteAiLinksAsync(IReadOnlyList<ObjectId> withdrawn) =>
        withdrawn.Count > 0 && _publications is not null ? _publications.DeleteAiLinksAsync(withdrawn) : Task.CompletedTask;

    /// <summary>The bound the index chunks with, for search-time chunking.</summary>
    public Kumbu.Core.Search.ChunkBound Bound => index?.Bound ?? Kumbu.Core.Search.ChunkBound.Fallback;

    /// <summary>
    /// Semantic search over the embeddings of the credential's vaults: the query's vector against every chunk's, in
    /// memory. Each vault is searched with its own provider's model, so the query is embedded once per provider in the
    /// scope; a provider that is unavailable leaves its vaults to the words (<see cref="Kumbu.Core.Search.SemanticResult.WordsOnlyVaults"/>),
    /// and the result says so in its reason.
    /// Notes whose current version isn't indexed yet count as pending, and so do notes embedded with another model:
    /// their vectors don't compare with the query's, so they are skipped until re-embedded. Notes chunked under another
    /// scheme are pending too, and queued: their chunks no longer match the note's (<see cref="Kumbu.Core.Search.SemanticResult.StaleNotes"/>).
    /// Where a limit holds indexing back (<see cref="Search.SearchIndex.HeldIn"/>), pending notes may wait for weeks: they
    /// are left to the words too, an edited one section by section (<see cref="Kumbu.Core.Search.SemanticResult.EditedNotes"/>).
    /// <para>
    /// The cosines of two providers' models end up in one list as they are, though they aren't on one scale. Measured
    /// (docs/notes-search-external.md), that costs about a query of 37 against the better model alone, and
    /// standardising each model's cosines didn't do better.
    /// </para>
    /// </summary>
    public async Task<Kumbu.Core.Search.SemanticResult> SearchAsync(VaultPath scope, string query, int limit, CancellationToken ct)
    {
        if (index is null) return new(Kumbu.Core.Search.SemanticState.Off, [], 0, "semantic search is off on this server");

        IEnumerable<VaultAccess> vaults = scope.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(scope, ct) is { } v ? [v] : [];
        var unavailable = new List<(Kumbu.Core.Search.SemanticState State, string Reason, IReadOnlyList<VaultAccess> Vaults)>();
        // A shared vault whose provider the member hasn't OKed is left out, also when it is the scope (collab design
        // §8.5, §13 M5): the owner's choice decides where her notes go, not where the member's queries go.
        var unconsented = vaults.Where(a => !ProviderConsented(a)).ToList();
        if (unconsented.Count > 0)
        {
            vaults = vaults.Except(unconsented).ToList();
            foreach (var provider in unconsented.GroupBy(a => a.Vault.EmbeddingProvider, StringComparer.Ordinal).OrderBy(g => g.Key, StringComparer.Ordinal))
            {
                unavailable.Add((Kumbu.Core.Search.SemanticState.Off, UnconsentedReason(provider.Key), [.. provider]));
            }
        }

        // The owner's own key is hers to spend: while her account is deactivated, or gone, her vault is searched by words.
        var ownerAway = vaults.Where(a => a.Vault.EmbeddingProvider == Search.Byok.Provider && catalog.OwnerInactive(a.Id)).ToList();
        if (ownerAway.Count > 0)
        {
            vaults = vaults.Except(ownerAway).ToList();
            unavailable.Add((Kumbu.Core.Search.SemanticState.Off, "its owner's account is deactivated, and its owner's own key isn't used meanwhile", ownerAway));
        }

        // By route: per provider, and per key for vaults on people's own keys (EmbeddingProviders.RouteOf).
        var groups = vaults.GroupBy(v => index.Providers.RouteOf(v.Vault), StringComparer.Ordinal).OrderBy(g => g.Key, StringComparer.Ordinal).ToList();
        if (groups.Count == 0 && unavailable.Count == 0)
        {
            var driver = index.Providers.InternalProvider.Driver;
            if (driver.State != Kumbu.Core.Search.SemanticState.Ready) return new(driver.State, [], 0, driver.Reason);
            return new(Kumbu.Core.Search.SemanticState.Ready, [], 0);
        }

        // Chunks are matched by the bound they were made with; until it has settled, nothing compares.
        if (groups.Count > 0 && !index.TokenizerSettled)
            return new(Kumbu.Core.Search.SemanticState.Preparing, [], 0, "semantic search is getting ready (the tokenizer is loading)");

        var hits = new List<Kumbu.Core.Search.SemanticHit>();
        var stale = new List<VaultPath>();
        var edited = new List<VaultPath>();
        var held = new List<Kumbu.Core.Search.HeldNotes>();
        var pending = 0;
        var scheme = index.Bound.Scheme;
        var searched = false;
        // One request per provider, at the same time: a search waits for the slowest provider, not for all of them in turn.
        // Its tokens go to the vaults' owner where they have one, else to everyone's only: never to a member who searches.
        var queries = await Task.WhenAll(groups.Select(g => EmbedQueryAsync(g.First().Vault, query, SingleOwner(g), ct)));
        foreach (var (group, (state, reason, vector)) in groups.Zip(queries))
        {
            if (vector is null)
            {
                unavailable.Add((state, reason!, [.. group]));
                continue;
            }

            searched = true;
            var model = index.Providers.Resolve(group.First().Vault)!.Driver.ModelKey;
            foreach (var access in group)
            {
                var vault = access.Vault;
                var within = access.ToVault(scope);
                var embeddings = vault.Embeddings;
                var rechunk = new List<VaultPath>();
                var hold = index.HeldIn(vault);
                var before = pending;
                foreach (var (path, (_, note)) in vault.Notes)
                {
                    if (!InScope(within, path) || Hides(access, note)) continue;
                    if (!embeddings.TryGetValue(path, out var e) || e.Model != model)
                    {
                        pending++;
                        if (hold is not null) stale.Add(access.ToCaller(path));
                        continue;
                    }

                    // Same key, other length: the provider's model changed its output (no Dimensions configured).
                    // They don't compare; the note is embedded again.
                    if (e.Chunks.Any(c => c.Vector.Length != vector.Length))
                    {
                        pending++;
                        if (hold is not null) stale.Add(access.ToCaller(path));
                        index.Requeue(vault, [path]);
                        continue;
                    }

                    // Chunked under another scheme: its hits would go to chunks the note no longer has. The words rank
                    // it until it is chunked anew.
                    if (e.Scheme != scheme)
                    {
                        pending++;
                        rechunk.Add(path);
                        stale.Add(access.ToCaller(path));
                        continue;
                    }

                    IEnumerable<(EmbeddedChunk Chunk, int StartLine, int Part)> embedded = e.Chunks.Select(c => (c, c.StartLine, c.Part));
                    if (e.Version != Kumbu.Core.Wikipedia.ArticleNote.FullVersion(note))
                    {
                        pending++;
                        if (hold is not null)
                        {
                            edited.Add(access.ToCaller(path));
                            embedded = StillAsEmbedded(note, e, index.Bound);
                        }
                    }

                    foreach (var (chunk, line, part) in embedded) hits.Add(new(access.ToCaller(path), line, Search.Vectors.Dot(vector, chunk.Vector), chunk.Lang) { Part = part });
                }

                if (hold is not null && pending > before) held.Add(new(access.Name, pending - before, Why(hold)));

                // The pages of PDFs, as embedded for their current version; any other version's pages are left out
                // (their text is no longer the PDF's). PDFs don't count as pending: semsearch --words doesn't find them.
                // Those of another scheme are queued, and found by page meanwhile: a page is the same page under any.
                foreach (var (path, (_, file)) in vault.Attachments)
                {
                    if (!AttachmentFormat.IsPdf(file.Current) || !InScope(within, path) || Hides(access, file)) continue;
                    if (!embeddings.TryGetValue(path, out var e) || e.Model != model || e.Version != file.Version) continue;
                    if (e.Chunks.Any(c => c.Vector.Length != vector.Length))
                    {
                        index.Requeue(vault, [path]);
                        continue;
                    }

                    var current = e.Scheme == scheme;
                    if (!current) rechunk.Add(path);
                    foreach (var chunk in e.Chunks)
                    {
                        hits.Add(new(access.ToCaller(path), chunk.StartLine, Search.Vectors.Dot(vector, chunk.Vector)) { Part = current ? chunk.Part : 0 });
                    }
                }

                // A drive's indexed files, as embedded for the listing's current version of each (the WebDAV drives design
                // §6.3): by their cosine alone, as PDF pages, since their text isn't kept. Its indexer keeps them current,
                // so none is queued here, and none counts as pending.
                if (vault.Drive is { } drive)
                {
                    foreach (var (path, file) in drive.Listing.Files)
                    {
                        if (!file.Indexable || !InScope(within, path)) continue;
                        if (!embeddings.TryGetValue(path, out var e) || e.Model != model || e.Version != Drives.DriveIndexer.Version(file)) continue;
                        if (e.Chunks.Any(c => c.Vector.Length != vector.Length)) continue;
                        var current = e.Scheme == scheme;
                        foreach (var chunk in e.Chunks)
                        {
                            hits.Add(new(access.ToCaller(path), chunk.StartLine, Search.Vectors.Dot(vector, chunk.Vector)) { Part = current ? chunk.Part : 0 });
                        }
                    }
                }

                if (rechunk.Count > 0) index.Requeue(vault, rechunk);
            }
        }

        if (!searched)
        {
            var state = unavailable.Any(u => u.State == Kumbu.Core.Search.SemanticState.Preparing) ? Kumbu.Core.Search.SemanticState.Preparing : Kumbu.Core.Search.SemanticState.Off;
            return new(state, [], 0, unavailable.Count == 1 ? unavailable[0].Reason : string.Join("; ", unavailable.Select(Named)));
        }

        // Some vaults were searched by meaning, others not: the search ranks the others' notes by words (SectionSearch).
        var partial = unavailable.Count == 0 ? null : string.Join("; ", unavailable.Select(Named));
        return new(Kumbu.Core.Search.SemanticState.Ready, [.. hits.OrderByDescending(h => h.Score).Take(limit)], pending, partial)
        {
            WordsOnlyVaults = [.. unavailable.SelectMany(u => u.Vaults).Select(v => v.Name)],
            StaleNotes = stale,
            EditedNotes = edited,
            Held = [.. held.OrderBy(h => h.Vault, StringComparer.Ordinal)],
        };

        static string Why(Search.EmbeddingHold hold) => hold.Renews is { } renews
            ? $"this month's budget for semantic search is used up, until {renews.ToString("d MMMM", System.Globalization.CultureInfo.InvariantCulture)}"
            : "this server limits the tokens it embeds per minute";

        static string Named((Kumbu.Core.Search.SemanticState, string Reason, IReadOnlyList<VaultAccess> Vaults) u) =>
            $"{string.Join(", ", u.Vaults.Select(v => v.Name).Order(StringComparer.Ordinal))}: {u.Reason}";
    }

    /// <summary>The sections of the note as it is now, an article's other languages included, whose text was embedded, at the
    /// line and part they are at now.</summary>
    private static IEnumerable<(EmbeddedChunk Chunk, int StartLine, int Part)> StillAsEmbedded(StoredNote note, NoteEmbeddings e, Kumbu.Core.Search.ChunkBound bound)
    {
        var byText = e.Chunks.GroupBy(c => (c.Lang, c.Hash)).ToDictionary(g => g.Key, g => g.First());
        IEnumerable<(string? Lang, string Text)> texts = [(null, note.Content)];
        if (note.Source is { } source) texts = texts.Concat(Kumbu.Core.Wikipedia.ArticleNote.Alternates(source).Select(a => ((string?)a.Language, a.Text)));
        foreach (var (lang, text) in texts)
        {
            foreach (var chunk in Kumbu.Core.Search.Chunker.Split(new Note(note.Path, text), bound))
            {
                if (byText.TryGetValue((lang, Search.SearchIndex.Hash(chunk.EmbeddingText)), out var known)) yield return (known, chunk.StartLine, chunk.Part);
            }
        }
    }

    /// <summary>
    /// The stored vectors of the notes below the scope, for <c>similar</c>: per note, the chunks its vault's current model
    /// embedded under the current chunking scheme, the model's key as their space. Nothing is embedded, so no provider is
    /// asked and no consent is needed; a vault whose provider isn't configured is left out (its current model is unknown).
    /// Notes without such embeddings count as pending. Embeddings of an earlier version of the note stay in, as for a
    /// search: the caller matches them to the note's current chunks.
    /// </summary>
    public async Task<Kumbu.Core.Search.StoredVectors> VectorsAsync(VaultPath scope, CancellationToken ct)
    {
        if (index is null) return new(Kumbu.Core.Search.SemanticState.Off, [], 0, "semantic search is off on this server");
        if (!index.TokenizerSettled) return new(Kumbu.Core.Search.SemanticState.Preparing, [], 0, "semantic search is getting ready (the tokenizer is loading)");

        IReadOnlyList<VaultAccess> vaults = scope.IsRoot ? [.. await AllVaultsAsync(ct)] : await VaultAsync(scope, ct) is { } v ? [v] : [];
        var chunks = new List<Kumbu.Core.Search.ChunkVector>();
        var unconfigured = new List<string>();
        var off = new List<(string Vault, string Reason)>();
        var pending = 0;
        var scheme = index.Bound.Scheme;
        foreach (var access in vaults)
        {
            var vault = access.Vault;
            if (index.Providers.Resolve(vault) is not { } provider)
            {
                if (vault.EmbeddingsUnread) off.Add((access.Name, UnreadReason));
                else unconfigured.Add(access.Name);
                continue;
            }

            // A model that is off (semantic search switched off, say) is off for comparing too, as for a search:
            // the vectors it stored earlier aren't handed out. One that is still loading compares what it stored.
            if (provider.Driver.State == Kumbu.Core.Search.SemanticState.Off)
            {
                off.Add((access.Name, provider.Driver.Reason ?? "semantic search is off"));
                continue;
            }

            var model = provider.Driver.ModelKey;
            var within = access.ToVault(scope);
            var embeddings = vault.Embeddings;
            var held = index.HeldIn(vault) is not null;
            foreach (var (path, (_, note)) in vault.Notes)
            {
                if (!InScope(within, path) || HiddenIn(access, path)) continue;
                if (!embeddings.TryGetValue(path, out var e) || e.Model != model || e.Scheme != scheme) { pending++; continue; }
                var caller = access.ToCaller(path);
                if (held && e.Version != Kumbu.Core.Wikipedia.ArticleNote.FullVersion(note))
                {
                    // Not for seconds but for as long as the hold lasts: only the text the note still has, where it is now.
                    // A note with none of it left isn't compared, and counts as pending.
                    var still = StillAsEmbedded(note, e, index.Bound).Where(c => c.Chunk.Lang is null).ToList();
                    if (still.Count == 0) pending++;
                    foreach (var (chunk, line, part) in still) chunks.Add(new(caller, line, part, model, chunk.Vector));
                    continue;
                }

                // An article's other languages aren't compared: similar and the graph go by the text a note shows.
                foreach (var chunk in e.Chunks.Where(c => c.Lang is null)) chunks.Add(new(caller, chunk.StartLine, chunk.Part, model, chunk.Vector));
            }
        }

        var reasons = new List<string>();
        if (unconfigured.Count > 0)
            reasons.Add($"{string.Join(", ", unconfigured.Order(StringComparer.Ordinal))}: its embedding provider isn't configured on this server any more");
        // Every vault in scope off: by meaning, the whole scope is off, with the model's own reason.
        if (off.Count > 0 && unconfigured.Count == 0 && off.Count == vaults.Count)
            return new(Kumbu.Core.Search.SemanticState.Off, [], 0, off[0].Reason);
        foreach (var (name, why) in off.OrderBy(o => o.Vault, StringComparer.Ordinal)) reasons.Add($"{name}: {why}");
        return new(Kumbu.Core.Search.SemanticState.Ready, chunks, pending, reasons.Count == 0 ? null : string.Join("; ", reasons));
    }

    /// <summary>How long a query with meaning waits for its text's vector, each of its two tries (embeddable properties
    /// design §4); settable for the tests.</summary>
    internal TimeSpan MeaningTimeout { get; init; } = TimeSpan.FromSeconds(5);

    /// <summary>
    /// The text's vector by the vault's provider, under the same rules as a search's query (its consent, the owner's own
    /// key while she is away), and each note's stored vector of <paramref name="property"/>: of the current model, of the
    /// note's current text for it (a summary edited and not yet embedded again has none) and of the text's length.
    /// The provider is asked once, and once more if it doesn't answer in time: within <see cref="MeaningTimeout"/>, or
    /// within its driver's own timeout, whichever runs out first. It isn't asked again after any other failure.
    /// </summary>
    public async Task<Kumbu.Core.Search.MeaningResult> MeaningAsync(VaultPath vault, string property, string text, CancellationToken ct)
    {
        static Kumbu.Core.Search.MeaningResult Not(Kumbu.Core.Search.SemanticState state, string reason) => new(state, null, new Dictionary<VaultPath, float[]>(), reason);

        if (index is null) return Not(Kumbu.Core.Search.SemanticState.Off, "semantic search is off on this server");
        if (!index.TokenizerSettled) return Not(Kumbu.Core.Search.SemanticState.Preparing, "semantic search is getting ready (the tokenizer is loading)");
        if (await VaultAsync(vault, ct) is not { } access) return Not(Kumbu.Core.Search.SemanticState.Off, $"there is no vault {vault.Value}");
        if (!ProviderConsented(access)) return Not(Kumbu.Core.Search.SemanticState.Off, UnconsentedReason(access.Vault.EmbeddingProvider));
        if (access.Vault.EmbeddingProvider == Search.Byok.Provider && catalog.OwnerInactive(access.Id))
            return Not(Kumbu.Core.Search.SemanticState.Off, "its owner's account is deactivated, and its owner's own key isn't used meanwhile");

        (Kumbu.Core.Search.SemanticState State, string? Reason, float[]? Vector) embedded = default;
        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(MeaningTimeout);
            try
            {
                embedded = await EmbedQueryAsync(access.Vault, text, access.Vault.Owner, timeout.Token, throwTimeouts: true);
                break;
            }
            catch (Search.EmbeddingUnavailableException e) when (e.TimedOut)
            {
                embedded = (Kumbu.Core.Search.SemanticState.Off, e.Message, null);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                embedded = (Kumbu.Core.Search.SemanticState.Off, $"its embedding provider didn't answer within {MeaningTimeout.TotalSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture)} seconds", null);
            }
        }

        if (embedded.Vector is not { } query) return Not(embedded.State, embedded.Reason!);

        var model = index.Providers.Resolve(access.Vault)!.Driver.ModelKey;
        var bound = index.Bound;
        var vectors = new Dictionary<VaultPath, float[]>();
        foreach (var (path, (_, note)) in access.Vault.Notes)
        {
            if (!access.Vault.Embeddings.TryGetValue(path, out var e) || e.Model != model) continue;
            if (e.Properties?.FirstOrDefault(p => p.Name == property) is not { } stored || stored.Vector.Length != query.Length) continue;
            // The same version and chunking scheme as were embedded: the stored hash is current by construction, so the note isn't parsed again.
            if (!(e.Version == Kumbu.Core.Wikipedia.ArticleNote.FullVersion(note) && e.Scheme == bound.Scheme)
                && (Kumbu.Core.Search.PropertyTexts.Of(path, note.Content, bound, [property]).FirstOrDefault() is not { Text: { } current }
                    || Search.SearchIndex.Hash(current) != stored.Hash)) continue;
            vectors[access.ToCaller(path)] = stored.Vector;
        }

        return new(Kumbu.Core.Search.SemanticState.Ready, query, vectors, null);
    }

    /// <summary>The properties the vault searches by meaning (ADR 0054), in its owner's order; the default list for a
    /// vault the caller can't open.</summary>
    public async Task<IReadOnlyList<string>> SemanticPropertiesAsync(VaultPath vault, CancellationToken ct) =>
        await VaultAsync(vault, ct) is { } access ? access.Vault.Semantic : Kumbu.Core.Search.PropertyTexts.Defaults;

    /// <summary>
    /// For each semantic property of the vault (<see cref="UnlockedVault.Semantic"/>, in its order), how many notes
    /// have a text for it (<c>Total</c>) and how many of those have its vector of the current model and of that text
    /// (<c>Embedded</c>), as <see cref="MeaningAsync"/> would use it. Without semantic search none is embedded.
    /// Null for a vault the caller can't open.
    /// </summary>
    public async Task<IReadOnlyDictionary<string, (int Embedded, int Total)>?> SemanticProgressAsync(VaultPath vault, CancellationToken ct)
    {
        if (await VaultAsync(vault, ct) is not { } access) return null;
        var model = index?.Providers.Resolve(access.Vault)?.Driver.ModelKey;
        var semantic = access.Vault.Semantic;
        var progress = semantic.ToDictionary(n => n, _ => (Embedded: 0, Total: 0), StringComparer.Ordinal);
        if (index is null)
        {
            foreach (var (path, (_, note)) in access.Vault.Notes)
            {
                foreach (var (name, _) in Kumbu.Core.Search.PropertyTexts.Of(path, note.Content, Kumbu.Core.Search.ChunkBound.Fallback, semantic)) progress[name] = progress[name] with { Total = progress[name].Total + 1 };
            }

            return progress;
        }

        var bound = index.Bound;
        foreach (var (path, (_, note)) in access.Vault.Notes)
        {
            var stored = access.Vault.Embeddings.TryGetValue(path, out var e) && e.Model == model ? e : null;
            foreach (var (name, text) in Kumbu.Core.Search.PropertyTexts.Of(path, note.Content, bound, semantic))
            {
                var vector = stored?.Properties?.FirstOrDefault(p => p.Name == name);
                var current = vector is not null && stored!.Scheme == bound.Scheme && Search.SearchIndex.Hash(text) == vector.Hash;
                progress[name] = (progress[name].Embedded + (current ? 1 : 0), progress[name].Total + 1);
            }
        }

        return progress;
    }

    /// <summary>Whether the caller's searches may go to the provider of <paramref name="access"/>'s vault: her own vault's
    /// always; a shared one's once she has acknowledged the provider it has now (<c>providerSeen</c>). Fails closed: a
    /// membership without one hasn't. The name the vault stored counts as well where the page reads it as a type
    /// (<see cref="UnlockedVault.EmbeddingAlias"/>): a <c>.env</c> provider <c>my-tx</c> moved to the page is the same
    /// provider and model, so her OK of it holds. A vault whose settings weren't read at its unlock sends nothing anywhere,
    /// so nothing waits for her OK; it gives its own reason.</summary>
    internal static bool ProviderConsented(VaultAccess access) =>
        access.Membership is not { } membership || access.Vault.EmbeddingsUnread
        || string.Equals(membership.ProviderSeen, access.Vault.EmbeddingProvider, StringComparison.Ordinal)
        || (access.Vault.EmbeddingAlias is { } alias && string.Equals(membership.ProviderSeen, alias, StringComparison.Ordinal));

    /// <summary>Why a shared vault is left out of the member's semantic search, in the result's words.</summary>
    internal static string UnconsentedReason(string provider) =>
        $"its owner changed its embedding provider to '{provider}', and your searches don't go there until you OK the change";

    /// <summary>The caller's vaults, unlocked, each under the caller's name for it (the vault endpoints show each one's
    /// embedding provider; the version list reads the working set).</summary>
    internal async Task<IReadOnlyList<VaultAccess>> UnlockedVaultsAsync(CancellationToken ct) => [.. (await VaultsAsync(ct)).Values];

    /// <summary>The vault of a path, or at the root all of them, marked as used, as a command that reads them takes
    /// them: at the root without a vault in its two-key period, by name <see cref="VaultBusyException"/> for one.</summary>
    internal async Task<IReadOnlyList<VaultAccess>> UsedVaultsAsync(VaultPath vaultOrRoot, CancellationToken ct) =>
        vaultOrRoot.IsRoot ? [.. await AllVaultsAsync(ct)] : await VaultAsync(vaultOrRoot, ct) is { } access ? [access] : [];

    private static bool InScope(VaultPath scope, VaultPath path) =>
        scope.IsRoot || path == scope || path.Value.StartsWith(scope.Value + "/", StringComparison.Ordinal);

    /// <summary>Why a vault whose search-by-meaning settings weren't read at its unlock is searched by words.</summary>
    private const string UnreadReason = "the server couldn't read its search-by-meaning settings when it was unlocked; it is searched by words until it is unlocked again";

    /// <summary>The owner every vault of <paramref name="group"/> has, or null where they have several or none.</summary>
    private static string? SingleOwner(IEnumerable<VaultAccess> group)
    {
        var owners = group.Select(a => a.Vault.Owner).Distinct(StringComparer.Ordinal).Take(2).ToList();
        return owners.Count == 1 ? owners[0] : null;
    }

    /// <summary>The query's vector by one provider, or why there is none; with <paramref name="throwTimeouts"/>, a provider
    /// that didn't answer in time throws its <see cref="Search.EmbeddingUnavailableException"/>, for the caller to try again.
    /// A server key's tokens are charged to <paramref name="chargeTo"/>, or to everyone's only where it is null.</summary>
    private async Task<(Kumbu.Core.Search.SemanticState State, string? Reason, float[]? Vector)> EmbedQueryAsync(
        UnlockedVault vault, string query, string? chargeTo, CancellationToken ct, bool throwTimeouts = false)
    {
        if (index!.Providers.Resolve(vault) is not { Driver: var driver } provider)
        {
            if (vault.EmbeddingsUnread) return (Kumbu.Core.Search.SemanticState.Off, UnreadReason, null);
            return (Kumbu.Core.Search.SemanticState.Off, $"its embedding provider '{vault.EmbeddingProvider}' isn't configured on this server any more (the vault's owner can pick another)", null);
        }

        if (driver.State != Kumbu.Core.Search.SemanticState.Ready) return (driver.State, driver.Reason ?? "semantic search isn't available", null);
        try
        {
            var embedded = await driver.EmbedCountedAsync([query], query: true, ct);
            await index.ChargeAsync(provider, chargeTo, embedded.Tokens, CancellationToken.None);
            return (Kumbu.Core.Search.SemanticState.Ready, null, embedded.Vectors[0]);
        }
        catch (Search.EmbeddingUnavailableException e) when (!(throwTimeouts && e.TimedOut))
        {
            return (Kumbu.Core.Search.SemanticState.Off, e.Message, null);
        }
    }

    public async Task<IReadOnlyList<Checkpoint>> ListCheckpointsAsync(VaultPath vaultOrRoot, CancellationToken ct)
    {
        IEnumerable<VaultAccess> vaults = vaultOrRoot.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(vaultOrRoot, ct) is { } v ? [v] : [];
        return [.. vaults.SelectMany(v => v.Vault.Checkpoints.Select(c => Shown(v, Unhidden(v, c)))).OrderBy(c => c.Vault, StringComparer.Ordinal).ThenBy(c => c.CreatedAt).ThenBy(c => c.Name, StringComparer.Ordinal)];
    }

    /// <summary>The checkpoint without the files hidden from the caller (ADR 0148), named in <see cref="Checkpoint.Withheld"/>.</summary>
    private Checkpoint Unhidden(VaultAccess a, StoredCheckpoint stored)
    {
        var c = stored.Checkpoint;
        if (!MayHide) return c;
        var withheld = c.Notes.Select(n => n.Path).Concat(c.Attachments.Select(f => f.Path)).Where(p => HiddenThen(a, stored, p)).ToHashSet();
        if (withheld.Count == 0) return c;
        return c with
        {
            Notes = [.. c.Notes.Where(n => !withheld.Contains(n.Path))],
            Attachments = [.. c.Attachments.Where(f => !withheld.Contains(f.Path))],
            Withheld = withheld.Select(a.ToCaller).ToHashSet(),
        };
    }

    /// <summary>
    /// Whether the file a checkpoint holds at <paramref name="stored"/> is hidden from the caller: by its marks when the
    /// checkpoint was made (ADR 0153), or by whether it was an external note then (ADR 0190) or lies in a source's folder
    /// (an article's picture, which stays hidden after its article has left the vault), or by the file at that path now,
    /// which alone holds for a checkpoint made before marks and sources were sealed into it.
    /// </summary>
    private bool HiddenThen(VaultAccess a, StoredCheckpoint checkpoint, VaultPath stored) =>
        MayHide && ((checkpoint.Marks.TryGetValue(stored, out var then) && Hides(a, then))
            || (HidesExternal && (checkpoint.Checkpoint.Sources.ContainsKey(stored) || SourceFolders.IsWithin(stored))) || HiddenIn(a, stored));

    /// <summary>One transaction: the checkpoint's document, and each content it holds that the vault doesn't
    /// store yet (an upsert on the content's keyed hash, so equal texts are stored once). Its attachments name blobs the
    /// vault holds (checked in the transaction, <see cref="RequireBlobsAsync"/>); <see cref="BlobSweep"/> keeps them while
    /// the checkpoint exists.</summary>
    public async Task<bool> TryAddCheckpointAsync(Checkpoint checkpoint, IReadOnlyList<Note> notes, CancellationToken ct)
    {
        WriterRef.RequireStorable(checkpoint.Ref);
        if (await VaultAsync(checkpoint.Path, ct) is not { } access) return false;
        RequireNoDrive(access);
        var vault = access.Vault;
        checkpoint = Stored(access, checkpoint);
        notes = [.. notes.Select(n => n with { Path = access.ToVault(n.Path) })];
        if (checkpoint.Folder && MayHide) (checkpoint, notes) = WithHidden(access, checkpoint, notes);
        var marks = new Dictionary<VaultPath, Protection>();
        foreach (var path in checkpoint.Notes.Select(n => n.Path).Concat(checkpoint.Attachments.Select(f => f.Path)))
        {
            var p = vault.Notes.TryGetValue(path, out var n) ? n.Note.Protection : vault.Attachments.TryGetValue(path, out var f) ? f.Attachment.Protection : null;
            if (p is { NotForAi: true } or { NotForAiBy.Count: > 0 }) marks[path] = p;
        }

        return await WriteAsync(vault, [], async session =>
        {
            // A source's note is saved as it is now, under the lock, not as its caller read it earlier: a strip of private
            // parts (Zotero items design §6) may have written it since, and its later look at the checkpoints would have
            // missed this one. An external note is the source's own text, which nobody else wrote.
            var sources = checkpoint.Notes.Select(n => vault.Notes.TryGetValue(n.Path, out var held) ? held.Note : null)
                .OfType<StoredNote>().Where(n => n.Source is not null).ToDictionary(n => n.Path);
            var texts = notes.Select(n => sources.TryGetValue(n.Path, out var now) ? n with { Content = now.Content } : n).ToList();
            var saved = checkpoint with
            {
                Notes = [.. checkpoint.Notes.Select(n => sources.TryGetValue(n.Path, out var now) ? n with { Version = VersionToken.Of(now.Content) } : n)],
                Sources = sources.ToDictionary(n => n.Key, n => n.Value.Source!.Type),
            };
            var textIds = texts.ToDictionary(n => n.Path, n => vault.TextId(n.Content));
            var id = ObjectId.GenerateNewId();
            try
            {
                await catalog.Checkpoints.InsertOneAsync(
                    session,
                    new SealedDocument { Id = id, Vault = vault.Id, PathId = vault.NameId(saved.Name), At = saved.CreatedAt, Blob = vault.SealCheckpoint(id, saved, textIds, marks) },
                    cancellationToken: ct);
            }
            catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return null;
            }

            foreach (var note in texts.DistinctBy(n => n.Content))
            {
                var textId = textIds[note.Path];
                await catalog.CheckpointTexts.UpdateOneAsync(
                    session,
                    F.Eq(d => d.Vault, vault.Id) & F.Eq(d => d.PathId, textId),
                    Builders<SealedDocument>.Update.SetOnInsert(d => d.Blob, vault.SealText(textId, note.Content)),
                    new UpdateOptions { IsUpsert = true },
                    ct);
            }

            await RequireBlobsAsync(session, vault, saved.Attachments.Select(a => (a.Path, a.State.BlobId)), ct);
            var stored = new StoredCheckpoint(id, saved, textIds, marks);
            return () => vault.Checkpoints = vault.Checkpoints.Add(stored);
        }, ct, adding: RecordBytes + notes.DistinctBy(n => n.Content).Sum(n => Bytes(n.Content)));
    }

    /// <summary>
    /// An agent's folder checkpoint with the files in its scope hidden from her added (ADR 0164): it holds the vault's
    /// state as a person's does, so a person's restore of it doesn't trash them as made since. What she reads of it
    /// stays filtered (<see cref="Unhidden"/>), and the answer to her <c>mkcp</c> counts only what she sees.
    /// </summary>
    private (Checkpoint, IReadOnlyList<Note>) WithHidden(VaultAccess a, Checkpoint checkpoint, IReadOnlyList<Note> notes)
    {
        var hiddenNotes = a.Vault.Notes.Values.Select(n => n.Note).Where(n => InScope(checkpoint.Path, n.Path) && Hides(a, n)).ToList();
        var hiddenFiles = a.Vault.Attachments.Values.Select(f => f.Attachment).Where(f => InScope(checkpoint.Path, f.Path) && Hides(a, f)).ToList();
        if (hiddenNotes.Count == 0 && hiddenFiles.Count == 0) return (checkpoint, notes);
        return (checkpoint with
        {
            Notes = [.. checkpoint.Notes.Concat(hiddenNotes.Select(n => new CheckpointNote(n.Path, VersionToken.Of(n.Content)))).OrderBy(n => n.Path.Value, TextOrder.Default)],
            Attachments = [.. checkpoint.Attachments.Concat(hiddenFiles.Select(f => new CheckpointAttachment(f.Path, f.Current))).OrderBy(f => f.Path.Value, TextOrder.Default)],
        }, [.. notes, .. hiddenNotes.Select(n => new Note(n.Path, n.Content))]);
    }

    /// <summary>One transaction: the checkpoint's document, and the texts no other checkpoint holds. The blobs of its
    /// attachments that nothing else references any more go with the next <see cref="BlobSweep"/>.</summary>
    public async Task<bool> TryRemoveCheckpointAsync(string vaultName, string name, CancellationToken ct)
    {
        if (await VaultAsync(VaultPath.Root.Child(vaultName), ct) is not { Vault: var vault } a) return false;
        RequireNoDrive(a);
        return await WriteAsync(vault, [], async session =>
        {
            if (vault.Checkpoints.FirstOrDefault(c => c.Checkpoint.Name == name) is not { } stored) return null;
            if (Agent && (await catalog.IsSharedAsync(session, vault.Id, ct) || HoldsSkills(stored.Checkpoint)))
            {
                throw new VaultReadOnlyException(Refusals.NeedsApproval, $"checkpoint '{name}' stays: in a shared vault, or where it holds skills, only your user removes one, in Kumbu²");
            }

            // Also on the name's id: an object of the vault's old key computes one that a resealed document no longer has.
            var deleted = await catalog.Checkpoints.DeleteOneAsync(session, F.Eq(d => d.Id, stored.Id) & F.Eq(d => d.PathId, vault.NameId(name)), cancellationToken: ct);
            if (deleted.DeletedCount == 0) return null;

            var kept = vault.Checkpoints.Where(c => c.Id != stored.Id).SelectMany(c => c.TextIds.Values).Select(Convert.ToBase64String).ToHashSet();
            var unused = stored.TextIds.Values.DistinctBy(Convert.ToBase64String).Where(t => !kept.Contains(Convert.ToBase64String(t))).ToList();
            if (unused.Count > 0)
            {
                await catalog.CheckpointTexts.DeleteManyAsync(session, F.Eq(d => d.Vault, vault.Id) & F.In(d => d.PathId, unused), cancellationToken: ct);
            }

            return () => vault.Checkpoints = vault.Checkpoints.Remove(stored);
        }, ct);

        // The vault Skills never opens to an agent for writing; here the _skills folders of the others.
        static bool HoldsSkills(Checkpoint checkpoint) =>
            checkpoint.Notes.Select(n => n.Path).Concat(checkpoint.Attachments.Select(a => a.Path)).Any(p => SkillPaths.LocationOf(p, skillsVault: null) is not null);
    }

    public async Task<IReadOnlyList<Note>> ReadCheckpointAsync(Checkpoint checkpoint, CancellationToken ct)
    {
        if (await VaultAsync(checkpoint.Path, ct) is not { } access
            || access.Vault.Checkpoints.FirstOrDefault(c => c.Checkpoint.Name == checkpoint.Name) is not { } stored)
        {
            return [];
        }

        var vault = access.Vault;

        var ids = stored.TextIds.Values.DistinctBy(Convert.ToBase64String).ToList();
        var texts = new Dictionary<string, string>();
        foreach (var doc in await catalog.CheckpointTexts.Find(F.Eq(d => d.Vault, vault.Id) & F.In(d => d.PathId, ids)).ToListAsync(ct))
        {
            try
            {
                texts[Convert.ToBase64String(doc.PathId)] = vault.OpenText(doc);
            }
            catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or System.Text.Json.JsonException or InvalidDataException)
            {
                // Skipping it would make a restore move the note to the trash: refuse the whole checkpoint instead.
                break;
            }
        }

        if (stored.TextIds.Values.Any(t => !texts.ContainsKey(Convert.ToBase64String(t))))
        {
            throw new VaultUnavailableException(
                $"checkpoint '{checkpoint.Name}' doesn't open: content it holds is missing, or was changed or damaged outside Kumbu²");
        }

        return [.. stored.TextIds.Where(t => !HiddenThen(access, stored, t.Key)).Select(t => new Note(access.ToCaller(t.Key), texts[Convert.ToBase64String(t.Value)]))];
    }

    /// <summary>Within a transaction: deletes the note if it is still at <c>current.Revision</c> and keeps it in
    /// the trash. Returns the change to the working set, or null if the note changed.</summary>
    private async Task<Action?> TrashInAsync(
        IClientSessionHandle session, UnlockedVault vault, StoredNote current, string deletedBy, WriterRef deletedByRef, DateTime deletedAt, Changeset? changeset,
        CancellationToken ct)
    {
        if (!vault.Notes.TryGetValue(current.Path, out var entry)) return null;
        var deleted = await catalog.Notes.DeleteOneAsync(session, AtRevision(entry.Id, current.Revision, vault.PathId(current.Path)), cancellationToken: ct);
        if (deleted.DeletedCount == 0) return null;

        // The record the trash keeps is the stored one, not one the caller's state carries.
        var trashed = new TrashedNote(current with { Authorship = entry.Note.Authorship }, deletedBy, deletedAt, changeset, deletedByRef);
        WriterRef.RequireStorable(trashed.Ref);
        var trashId = ObjectId.GenerateNewId();
        await catalog.Trash.InsertOneAsync(
            session,
            new SealedDocument { Id = trashId, Vault = vault.Id, PathId = vault.PathId(current.Path), DeletedAt = deletedAt, Blob = vault.SealTrash(trashId, trashed) },
            cancellationToken: ct);
        return () =>
        {
            vault.Notes = vault.Notes.Remove(current.Path);
            vault.Trash = vault.Trash.Add((trashId, trashed));
        };
    }

    public async Task<IReadOnlyList<TrashedNote>> ListTrashAsync(VaultPath path, CancellationToken ct)
    {
        IEnumerable<VaultAccess> vaults = path.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(path, ct) is { } v ? [v] : [];
        var prefix = path.IsRoot ? "/" : path.Value + "/";
        return [.. vaults
            .SelectMany(v => v.Vault.Trash.Where(t => !Hides(v, t.Trashed.Note)).Select(t => Shown(v, t.Trashed)))
            .Where(t => t.Note.Path == path || t.Note.Path.Value.StartsWith(prefix, StringComparison.Ordinal))
            .OrderByDescending(t => t.DeletedAt)];
    }

    public async Task<StoredNote?> TryRestoreFromTrashAsync(VaultPath path, string? version, string writer, WriterRef reference, DateTime at, Changeset changeset, CancellationToken ct)
    {
        if (await VaultAsync(path, ct) is not { } access) return null;
        RequireNoDrive(access);
        var vault = access.Vault;
        path = access.ToVault(path);
        StoredNote? restored = null;
        // The entry's size as the working set has it now, for the quota's check; the transaction reads it again.
        // An entry hidden from the caller reads as absent, as in the trash's listing: nothing is restored.
        var adding = vault.Trash.Where(t => t.Trashed.Note.Path == path && (version is null || t.Trashed.Note.Version == version) && !Hides(access, t.Trashed.Note))
            .Select(t => Bytes(t.Trashed.Note.Content) + RecordBytes * Files(t.Trashed).Count).DefaultIfEmpty(0).Max();
        await PutMarkerBlobAsync(access, [path], ct);
        var paths = new List<VaultPath> { path };
        var written = await WriteAsync(vault, paths, async session =>
        {
            var latest = vault.Trash
                .Where(t => t.Trashed.Note.Path == path && (version is null || t.Trashed.Note.Version == version) && !Hides(access, t.Trashed.Note))
                .OrderByDescending(t => t.Trashed.DeletedAt)
                .FirstOrDefault();
            if (latest.Trashed is null) return null;

            var note = latest.Trashed.Note;
            restored = NoteWriter.Restored(note, writer, reference, at, changeset);
            restored = restored with { Authorship = Authorship.After(note, restored), Travels = Travels.Back(latest.Trashed, vault.Id, at) };
            var id = ObjectId.GenerateNewId();
            WriterRef.RequireStorable(restored.Ref);
            var files = Files(latest.Trashed);
            paths.AddRange(files.Select(f => f.Trashed.Attachment.Path));
            if (Clash(vault, [], [path, .. files.Select(f => f.Trashed.Attachment.Path)]) is not null) return null;
            if (!await InsertNoteAsync(session, vault, id, restored, ct)) return null;
            var removed = await catalog.Trash.DeleteOneAsync(session, F.Eq(d => d.Id, latest.Id) & F.Eq(d => d.PathId, vault.PathId(path)), cancellationToken: ct);
            if (removed.DeletedCount == 0) return null;
            var back = new List<(ObjectId Id, StoredAttachment File)>();
            foreach (var (trashId, trashed) in files)
            {
                var file = AttachmentWriter.Restored(trashed.Attachment, writer, reference, at, changeset);
                var fileId = ObjectId.GenerateNewId();
                WriterRef.RequireStorable(file.Ref);
                if (!await InsertAttachmentAsync(session, vault, fileId, file, ct)) return null;
                var gone = await catalog.AttachmentTrash.DeleteOneAsync(session, F.Eq(d => d.Id, trashId) & F.Eq(d => d.PathId, vault.PathId(file.Path)), cancellationToken: ct);
                if (gone.DeletedCount == 0) return null;
                back.Add((fileId, file));
            }

            if (await InsertMarkersAsync(session, vault, [], [path], writer, reference, at, changeset, paths, ct) is not { } marked) return null;
            return () =>
            {
                vault.Notes = vault.Notes.SetItem(path, (id, restored));
                vault.Trash = vault.Trash.Remove(latest);
                foreach (var (fileId, file) in back) vault.Attachments = vault.Attachments.SetItem(file.Path, (fileId, file));
                vault.AttachmentTrash = vault.AttachmentTrash.RemoveAll(t => files.Any(f => f.Id == t.Id));
                marked();
            };
        }, ct, adding, Counted(reference, path));
        if (written) await RelinkIfArticlesAsync(vault, reference, [restored], ct);
        return written ? Shown(access, restored!) : null;

        // The files its source kept beside it that went to the trash with it, in the same write, come back with it
        // (external note images design).
        List<(ObjectId Id, TrashedAttachment Trashed)> Files(TrashedNote note) => note.Note.Source is null ? [] :
        [
            .. vault.AttachmentTrash.Where(t => t.Trashed.Attachment.SourceOf == path && t.Trashed.DeletedAt == note.DeletedAt && !Hides(access, t.Trashed))
                .GroupBy(t => t.Trashed.Attachment.Path).Select(g => g.First()),
        ];
    }

    /// <summary>
    /// Deletes entries of the vault's trash for good (WebDAV design §3.11): every note and attachment entry, or those
    /// <paramref name="entries"/> names, each as a restore finds it (the most recently removed at its path with that
    /// version); one that isn't there any more is passed over. A note's entry carries its history, which goes with it;
    /// the blobs only an attachment's entry held go with the next <see cref="BlobSweep"/>. One transaction under the
    /// vault's gate, with the owner's event; it adds nothing, so it passes over the quota. Returns how many went.
    /// </summary>
    internal async Task<int> PurgeTrashAsync(string vault, IReadOnlyList<TrashEntryRef>? entries, CancellationToken ct)
    {
        if (await VaultAsync(VaultPath.Root.Child(vault), ct) is not { } access) return 0;
        var v = access.Vault;
        var count = 0;
        await WriteAsync(v, [], async session =>
        {
            var wanted = entries?.Select(e => (Path: access.ToVault(e.Path), e.Version)).ToList();
            // What is hidden from the caller is neither listed nor restored for it, so it isn't purged either.
            var trash = v.Trash.Where(t => !Hides(access, t.Trashed.Note)).ToList();
            var fileTrash = v.AttachmentTrash.Where(t => !Hides(access, t.Trashed)).ToList();
            var notes = wanted is null ? trash : wanted.Where(e => e.Path.IsNote)
                .Select(e => trash.Where(t => t.Trashed.Note.Path == e.Path && t.Trashed.Note.Version == e.Version).OrderByDescending(t => t.Trashed.DeletedAt).FirstOrDefault())
                .Where(t => t.Trashed is not null).Distinct().ToList();
            var files = wanted is null ? fileTrash : wanted.Where(e => !e.Path.IsNote)
                .Select(e => fileTrash.Where(t => t.Trashed.Attachment.Path == e.Path && t.Trashed.Attachment.Version == e.Version).OrderByDescending(t => t.Trashed.DeletedAt).FirstOrDefault())
                .Where(t => t.Trashed is not null).Distinct().ToList();
            if (notes.Count + files.Count == 0) return null;

            var noteIds = notes.Select(t => t.Id).ToHashSet();
            var fileIds = files.Select(t => t.Id).ToHashSet();
            // The trash's TTL index may have taken one meanwhile: what MongoDB deleted is what counts.
            var deleted = noteIds.Count == 0 ? 0 : (await catalog.Trash.DeleteManyAsync(session, F.Eq(d => d.Vault, v.Id) & F.In(d => d.Id, noteIds), cancellationToken: ct)).DeletedCount;
            deleted += fileIds.Count == 0 ? 0 : (await catalog.AttachmentTrash.DeleteManyAsync(session, F.Eq(d => d.Vault, v.Id) & F.In(d => d.Id, fileIds), cancellationToken: ct)).DeletedCount;
            if (deleted == 0) return null;
            count = (int)deleted;
            await catalog.RecordTrashEmptiedAsync(session, v.Id, count, ct);
            var paths = notes.Select(t => t.Trashed.Note.Path).Concat(files.Select(t => t.Trashed.Attachment.Path)).Distinct().ToList();
            return () =>
            {
                // Also on a newer object of the vault (one locked and opened again meanwhile): the ids are the documents'.
                foreach (var target in new[] { v, catalog.Loaded(v.Id) }.OfType<UnlockedVault>().Distinct())
                {
                    target.Trash = target.Trash.RemoveAll(t => noteIds.Contains(t.Id));
                    target.AttachmentTrash = target.AttachmentTrash.RemoveAll(t => fileIds.Contains(t.Id));
                }

                // Embeddings belong to a path's current note or PDF; one left for a removed path goes now.
                index?.Enqueue(v, paths.Where(p => !p.IsAttachment || AttachmentFormat.IsPdf(p)));
                catalog.RaiseNotesChanged(v.Id);
            };
        }, ct);
        return count;
    }

    /// <summary>
    /// A source's notes of the vault given new states at once, with no earlier version kept (Zotero items design §6): each
    /// note of the source's <paramref name="type"/>, in the vault or its trash, for which <paramref name="strip"/> gives a
    /// state takes its text and source, and its history goes, since every earlier state of an external note is its
    /// source's text, whatever name a restore or a move put on it, and history shows it to every member. Every checkpoint
    /// entry of a note of the source becomes the text of the source's note at its path now (in the trash, if it is
    /// there), or leaves the checkpoint where the source has no note there, another note having taken the path or none:
    /// a person can't restore an earlier text of an external note anyway. Written by the source with
    /// <paramref name="message"/> in one transaction under the vault's gate; read-only marks don't stop it. Returns how many
    /// notes and trash entries changed, or null if the vault didn't open or the write lost a race (a note moved meanwhile):
    /// nothing changed then, and the caller tries again. A vault marked read-only takes it (<c>pastMark</c>).
    /// </summary>
    internal async Task<int?> ReplaceSourceStatesAsync(VaultPath vaultPath, string type, Func<StoredNote, StoredNote?> strip, string message, DateTime at, CancellationToken ct)
    {
        if (await VaultAsync(vaultPath, ct) is not { } access) return null;
        var vault = access.Vault;
        var by = WriterRef.ForSource(type);
        var notes = vault.Notes.Values.Where(e => e.Note.Source?.Type == type)
            .Select(e => (e.Id, Was: e.Note, Next: strip(e.Note))).Where(n => n.Next is not null).ToList();
        var trash = vault.Trash.Where(t => t.Trashed.Note.Source?.Type == type)
            .Select(t => (t.Id, t.Trashed, Next: strip(t.Trashed.Note))).Where(t => t.Next is not null).ToList();

        // Every checkpoint entry of the source's notes holds, from now, the text of the source's note at its path as it is
        // after this write, in the vault, else in its trash (the latest), and leaves the checkpoint where neither has one:
        // whether or not this pass changes that note, since a checkpoint may hold an older text of a note gone or moved
        // away, or one made after an earlier strip was worked out. Worked out first to know whether there is anything to
        // write, then again inside the write, from the vault as it is then, so a checkpoint made meanwhile is seen.
        List<(StoredCheckpoint Was, StoredCheckpoint Next, Dictionary<VaultPath, string> Texts)> Checkpoints()
        {
            var changed = notes.ToDictionary(n => n.Was.Path, n => n.Next!.Content);
            var changedTrash = trash.ToDictionary(t => t.Id, t => t.Next!.Content);
            var result = new List<(StoredCheckpoint, StoredCheckpoint, Dictionary<VaultPath, string>)>();
            foreach (var stored in vault.Checkpoints)
            {
                var c = stored.Checkpoint;
                var texts = new Dictionary<VaultPath, string>();
                var gone = new HashSet<VaultPath>();
                foreach (var path in c.Sources.Where(s => s.Value == type).Select(s => s.Key))
                {
                    string? text = null;
                    if (vault.Notes.TryGetValue(path, out var live))
                    {
                        if (live.Note.Source?.Type == type) text = changed.TryGetValue(path, out var t) ? t : live.Note.Content;
                    }
                    else if (vault.Trash.Where(t => t.Trashed.Note.Path == path && t.Trashed.Note.Source?.Type == type).OrderByDescending(t => t.Trashed.DeletedAt).FirstOrDefault() is { Trashed: not null } latest)
                    {
                        text = changedTrash.TryGetValue(latest.Id, out var t) ? t : latest.Trashed.Note.Content;
                    }

                    if (text is null) gone.Add(path);
                    else if (!stored.TextIds.TryGetValue(path, out var id) || !id.AsSpan().SequenceEqual(vault.TextId(text))) texts[path] = text;
                }

                if (texts.Count == 0 && gone.Count == 0) continue;
                var next = c with
                {
                    Notes = [.. c.Notes.Where(n => !gone.Contains(n.Path)).Select(n => texts.TryGetValue(n.Path, out var t) ? n with { Version = VersionToken.Of(t) } : n)],
                    Sources = c.Sources.Where(s => !gone.Contains(s.Key)).ToDictionary(),
                };
                var ids = stored.TextIds.Where(t => !gone.Contains(t.Key)).ToDictionary(t => t.Key, t => texts.TryGetValue(t.Key, out var text) ? vault.TextId(text) : t.Value);
                result.Add((stored, new StoredCheckpoint(stored.Id, next, ids, stored.Marks.Where(m => !gone.Contains(m.Key)).ToDictionary()), texts));
            }

            return result;
        }

        if (notes.Count + trash.Count + Checkpoints().Count == 0) return 0;
        var written = await WriteAsync(vault, [.. notes.Select(n => n.Was.Path)], async session =>
        {
            var apply = new List<Action>();
            foreach (var (id, was, given) in notes)
            {
                if (!vault.Notes.TryGetValue(was.Path, out var entry) || entry.Note.Revision != was.Revision) return null;
                var (createdAt, createdAtLeast) = NoteCreation.Of(was);
                var next = was with
                {
                    Content = given!.Content, Source = given.Source, Revision = was.Revision + 1, LastWriter = NoteSources.Name(type), LastWriteAt = at, History = [],
                    Changeset = null, Ref = by, Message = message, Restored = false, Copied = false, CreatedAt = createdAt, CreatedAtLeast = createdAtLeast,
                };
                next = next with { Authorship = Authorship.After(was, next) };
                if (!await ReplaceAtRevisionAsync(session, catalog.Notes, vault, id, was.Path, was.Revision, next.Revision, vault.SealNote(id, next), ct)) return null;
                apply.Add(() => vault.Notes = vault.Notes.SetItem(was.Path, (id, next)));
            }

            foreach (var (id, trashed, given) in trash)
            {
                var (createdAt, createdAtLeast) = NoteCreation.Of(trashed.Note);
                var next = trashed with
                {
                    Note = trashed.Note with { Content = given!.Content, Source = given.Source, History = [], CreatedAt = createdAt, CreatedAtLeast = createdAtLeast },
                };
                var replaced = await catalog.Trash.UpdateOneAsync(
                    session, F.Eq(d => d.Id, id) & F.Eq(d => d.Vault, vault.Id), Builders<SealedDocument>.Update.Set(d => d.Blob, vault.SealTrash(id, next)), cancellationToken: ct);
                if (replaced.MatchedCount == 0) return null;
                apply.Add(() => vault.Trash = vault.Trash.Replace((id, trashed), (id, next)));
            }

            var checkpoints = Checkpoints();
            foreach (var (was, next, texts) in checkpoints)
            {
                foreach (var text in texts.Values.Distinct(StringComparer.Ordinal))
                {
                    var textId = vault.TextId(text);
                    await catalog.CheckpointTexts.UpdateOneAsync(
                        session, F.Eq(d => d.Vault, vault.Id) & F.Eq(d => d.PathId, textId), Builders<SealedDocument>.Update.SetOnInsert(d => d.Blob, vault.SealText(textId, text)),
                        new UpdateOptions { IsUpsert = true }, ct);
                }

                var replaced = await catalog.Checkpoints.UpdateOneAsync(
                    session, F.Eq(d => d.Id, was.Id) & F.Eq(d => d.Vault, vault.Id),
                    Builders<SealedDocument>.Update.Set(d => d.Blob, vault.SealCheckpoint(was.Id, next.Checkpoint, next.TextIds, next.Marks)), cancellationToken: ct);
                if (replaced.MatchedCount == 0) return null;
                apply.Add(() => vault.Checkpoints = vault.Checkpoints.Replace(was, next));
            }

            if (checkpoints.Count > 0)
            {
                // The texts no checkpoint holds any more go, as when a checkpoint is removed.
                var changed = checkpoints.Select(c => c.Was.Id).ToHashSet();
                var kept = vault.Checkpoints.Where(c => !changed.Contains(c.Id)).Concat(checkpoints.Select(c => c.Next))
                    .SelectMany(c => c.TextIds.Values).Select(Convert.ToBase64String).ToHashSet();
                var unused = checkpoints.SelectMany(c => c.Was.TextIds.Values).DistinctBy(Convert.ToBase64String).Where(t => !kept.Contains(Convert.ToBase64String(t))).ToList();
                if (unused.Count > 0) await catalog.CheckpointTexts.DeleteManyAsync(session, F.Eq(d => d.Vault, vault.Id) & F.In(d => d.PathId, unused), cancellationToken: ct);
            }

            return () => apply.ForEach(a => a());
        }, ct, pastMark: true);
        return written ? notes.Count + trash.Count : null;
    }

    /// <summary>
    /// Runs <paramref name="work"/> in one transaction under the vault's gate. It returns what to change in the
    /// working set, or null to abort. The working set changes only after MongoDB committed; after an abort,
    /// <paramref name="paths"/> are read again, since someone else wrote them. A cancelled request aborts too,
    /// so it can't leave half a change behind. A change of notes or attachments by an API key is recorded on the key
    /// afterwards, outside the gate (<see cref="Accounts.ApiKeys.RecordWriteAsync"/>). A write that adds data says about how
    /// many bytes in <paramref name="adding"/>: it passes the quota first (<see cref="RequireSpace"/>), and counts after
    /// its commit. One without (a removal, a move) always passes. What it adds to the activity chart, <paramref name="counted"/>,
    /// is counted after its commit too, still under the gate (<see cref="WriteActivity"/>).
    /// </summary>
    private async Task<bool> WriteAsync(
        UnlockedVault vault, IReadOnlyList<VaultPath> paths, Func<IClientSessionHandle, Task<Action?>> work, CancellationToken ct, long? adding = null,
        IReadOnlyCollection<CountedWrite>? counted = null, bool pastMark = false)
    {
        var written = await WriteUnderGateAsync(vault, paths, work, adding, ct, counted, pastMark);
        if (written && paths.Count > 0 && credential is ApiKeyCredential key && keys is not null) await keys.RecordWriteAsync(key.KeyId);
        return written;
    }

    /// <summary>A write of one file by <paramref name="reference"/>, as the activity chart counts it: not a folder's marker.</summary>
    private static IReadOnlyCollection<CountedWrite> Counted(WriterRef? reference, VaultPath path) =>
        !FolderMarker.Is(path) && WriteActivity.Of(reference) is { } write ? [write] : [];

    /// <summary>
    /// What a batch adds to the activity chart (activity chart design §3): each file it creates, restores, moves or trashes,
    /// and each it changes in a changeset other than the one that wrote it last, so that a person's editor saving every few
    /// seconds counts a note once per changeset, as an agent writing it again and again does. A move's link rewrites are the
    /// move's, not counted on their own. Folders' markers aren't counted.
    /// </summary>
    private static List<CountedWrite> Counted(NoteBatch batch, WriterRef byRef)
    {
        var counted = new List<CountedWrite>();
        if (!batch.IsMove)
        {
            foreach (var (current, next) in batch.Replaces) Add(next.Ref, next.Path, NewChangeset(current.Changeset, next.Changeset));
            foreach (var (current, next) in batch.AttachmentReplaces) Add(next.Ref, next.Path, NewChangeset(current.Changeset, next.Changeset));
        }

        foreach (var created in batch.Creates) Add(created.Ref, created.Path);
        foreach (var (_, restored) in batch.Restores) Add(restored.Ref, restored.Path);
        foreach (var created in batch.AttachmentCreates) Add(created.Ref, created.Path);
        foreach (var (_, restored) in batch.AttachmentRestores) Add(restored.Ref, restored.Path);
        foreach (var (current, _) in batch.Moves) Add(byRef, current.Path);
        foreach (var (current, _) in batch.AttachmentMoves) Add(byRef, current.Path);
        foreach (var trashed in batch.Trashes) Add(byRef, trashed.Path);
        foreach (var trashed in batch.AttachmentTrashes) Add(byRef, trashed.Path);
        return counted;

        void Add(WriterRef? reference, VaultPath path, bool counts = true)
        {
            if (counts) counted.AddRange(Counted(reference, path));
        }

        static bool NewChangeset(Changeset? before, Changeset? after) => after is null || before?.Id != after.Id;
    }

    /// <summary><see cref="WriteAsync"/> without the key's record: checks that the vault takes writes, takes the quota's
    /// reservation, and runs the write under the gate (<see cref="UnderGateAsync"/>), giving the reservation back on every
    /// way out but the commit.</summary>
    private async Task<bool> WriteUnderGateAsync(
        UnlockedVault vault, IReadOnlyList<VaultPath> paths, Func<IClientSessionHandle, Task<Action?>> work, long? adding, CancellationToken ct,
        IReadOnlyCollection<CountedWrite>? counted = null, bool pastMark = false)
    {
        // Before waiting too: nothing queues behind a re-keying run. With the caller's own record of the vault: one
        // read-only for her refuses here, whichever route came (collab design §7.4). <paramref name="pastMark"/>: the
        // source's strip of private parts (ReplaceSourceStatesAsync), which removes text, passes a read-only mark of the
        // vault (ADR 0147), never a deactivated owner or a closing vault.
        var access = _byId.GetValueOrDefault(vault.Id);
        if (pastMark && access?.ReadOnlyCode == Refusals.Protected) access = access with { ReadOnlyCode = null };
        catalog.CheckWritable(vault, access);
        // What it holds of the quota is given back on every way out but the commit, which counts it.
        var reservation = adding is { } bytes ? RequireSpace(vault, bytes) : null;
        try
        {
            return await UnderGateAsync(vault, paths, work, access, reservation, ct, counted);
        }
        finally
        {
            _quota?.Release(reservation);
        }
    }

    /// <summary>The write under the vault's gate: the transaction, the working set after the commit, the quota's
    /// figure (<see cref="Accounts.StorageQuota.Commit"/>) and the activity chart's <paramref name="counted"/>.</summary>
    private async Task<bool> UnderGateAsync(
        UnlockedVault vault, IReadOnlyList<VaultPath> paths, Func<IClientSessionHandle, Task<Action?>> work, VaultAccess? access,
        Accounts.QuotaReservation? reservation, CancellationToken ct, IReadOnlyCollection<CountedWrite>? counted = null)
    {
        IReadOnlyList<(VaultPath Path, string? Content)> written;
        await vault.Gate.WaitAsync(ct);
        try
        {
            catalog.CheckWritable(vault, access is null ? null : await catalog.GuardedNowAsync(access, ct));
            using var session = await catalog.StartSessionAsync(ct);
            session.StartTransaction();
            Action? apply;
            try
            {
                apply = await work(session);
            }
            catch (Exception e) when (e is Publishing.PublishingConflictException || (e is MongoException m && m.HasErrorLabel("TransientTransactionError")))
            {
                // A write conflict with another transaction, or the publishing record changed: someone else got there first.
                apply = null;
            }
            catch
            {
                await AbortAsync(session);
                throw;
            }

            if (apply is null)
            {
                await AbortAsync(session);
                foreach (var path in paths) await catalog.RefreshAsync(vault, path, ct);
                return false;
            }

            // Once the commit is sent, wait for it: the working set must follow what MongoDB holds.
            await session.CommitTransactionAsync(CancellationToken.None);
            apply();
            if (reservation is not null) _quota!.Commit(reservation);
            written = VaultCatalog.ContentsOf(vault, paths);
            index?.Written(vault, paths.Where(p => !p.IsAttachment || AttachmentFormat.IsPdf(p)));
            catalog.RaiseWritten(vault, paths);
            await RecordAsync(vault, paths);
            // Sealed under the vault key, read and written again: under the gate, so no other write or re-keying meets it.
            if (counted is { Count: > 0 }) await catalog.Activity.RecordAsync(vault, counted, catalog.Now, CancellationToken.None);
        }
        finally
        {
            vault.Gate.Release();
        }

        // After the commit, not in it, and parsed outside the gate, so that the vault's other writers never wait for a
        // note's links to be read: a stale or missing extract is parsed anew on the next unlock (graph backend spec §4.1).
        await catalog.WriteExtractsAsync(vault, written);
        return true;
    }

    /// <summary>
    /// The change record and the hint (sync spec §5), under the gate after the commit: every way a note changes
    /// commits here, so none is missed. Checkpoints made or removed change no note and record nothing. A request
    /// holding an older object of the vault (one locked and opened again meanwhile) changed only that object's working
    /// set: the current one, which every other request and a sync client read, reads the paths again from MongoDB
    /// (under the gate the two share) and records them too.
    /// </summary>
    private async Task RecordAsync(UnlockedVault vault, IReadOnlyList<VaultPath> paths)
    {
        if (paths.Count == 0) return;
        var targets = new List<UnlockedVault> { vault };
        if (catalog.Loaded(vault.Id) is { } current && !ReferenceEquals(current, vault))
        {
            try
            {
                foreach (var path in paths) await catalog.RefreshAsync(current, path, CancellationToken.None);
                targets.Add(current);
            }
            catch (Exception e)
            {
                // The write has committed and stands; the current object just can't show it. It is let go, so the next
                // request loads the vault afresh (and a sync cursor from before gets the full list).
                catalog.Forget(current, e);
            }
        }

        var now = catalog.Now;
        foreach (var target in targets) target.ChangedAt = target.ChangedAt.SetItems(paths.Select(p => KeyValuePair.Create(p, now)));
        catalog.RaiseNotesChanged(vault.Id);
    }

    private static async Task AbortAsync(IClientSessionHandle session)
    {
        try
        {
            if (session.IsInTransaction) await session.AbortTransactionAsync(CancellationToken.None);
        }
        catch (MongoException)
        {
            // The server already aborted it (a failed write inside a transaction does that).
        }
    }

    /// <summary>
    /// The storage quota's check of a write that adds about <paramref name="incoming"/> bytes to <paramref name="vault"/>
    /// (WebDAV design §3.10): against its owner's account, never the caller's, from the cache alone, so it never waits for
    /// MongoDB. <see cref="QuotaExceededException"/> if it doesn't fit; else the space it holds in its owner's figure until
    /// the write commits or gives up, or null (no quota, the seeder's store; a vault without an owner). A vault the store
    /// has no access record for passes: every path that writes found the vault through <see cref="VaultAsync"/>, which
    /// records it, so none arises but from a misuse inside the store, and refusing there would hide that bug behind "out
    /// of space".
    /// </summary>
    private Accounts.QuotaReservation? RequireSpace(UnlockedVault vault, long incoming) =>
        _quota is not null && _byId.GetValueOrDefault(vault.Id) is { } access ? _quota.Require(access, incoming) : null;

    /// <summary>What a batch that adds data adds, roughly: the new notes' text (a replace keeps the old one in the
    /// history) and the records of attachments, whose bytes were counted when they were put.</summary>
    private static long Incoming(NoteBatch batch) =>
        batch.Creates.Sum(n => Bytes(n.Content)) + batch.Restores.Sum(r => Bytes(r.Restored.Content)) + batch.Replaces.Sum(r => Bytes(r.Next.Content))
        + RecordBytes * (batch.AttachmentCreates.Count + batch.AttachmentReplaces.Count + batch.AttachmentRestores.Count);

    private static long Bytes(string text) => Encoding.UTF8.GetByteCount(text);

    /// <summary>Every caller checks the entry first (<see cref="WriterRef.RequireStorable"/>): it throws inside the
    /// transaction, so a write path that forgets a reference is refused whole (collab design §8.1, fail closed).</summary>
    private Task<bool> InsertNoteAsync(IClientSessionHandle session, UnlockedVault vault, ObjectId id, StoredNote note, CancellationToken ct) =>
        InsertAtPathAsync(session, catalog.Notes, vault, id, note.Path, note.Revision, vault.SealNote(id, note), ct);

    private Task<bool> InsertAttachmentAsync(IClientSessionHandle session, UnlockedVault vault, ObjectId id, StoredAttachment attachment, CancellationToken ct) =>
        InsertAtPathAsync(session, catalog.Attachments, vault, id, attachment.Path, attachment.Revision, vault.SealAttachment(id, attachment), ct);

    /// <summary>Inserts a sealed note or attachment record; false if one exists at that path (the unique index refuses it).</summary>
    private static async Task<bool> InsertAtPathAsync(
        IClientSessionHandle session, IMongoCollection<SealedDocument> collection, UnlockedVault vault, ObjectId id, VaultPath path, long revision, byte[] blob, CancellationToken ct)
    {
        try
        {
            await collection.InsertOneAsync(
                session, new SealedDocument { Id = id, Vault = vault.Id, PathId = vault.PathId(path), Revision = revision, Blob = blob }, cancellationToken: ct);
            return true;
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            return false;
        }
    }

    /// <summary>Replaces a sealed note or attachment record if it is still at <paramref name="revision"/> (compare-and-swap);
    /// false if it changed.</summary>
    private static async Task<bool> ReplaceAtRevisionAsync(
        IClientSessionHandle session, IMongoCollection<SealedDocument> collection, UnlockedVault vault, ObjectId id, VaultPath path, long revision, long nextRevision, byte[] blob,
        CancellationToken ct)
    {
        var update = Builders<SealedDocument>.Update.Set(d => d.Revision, nextRevision).Set(d => d.Blob, blob);
        return (await collection.UpdateOneAsync(session, AtRevision(id, revision, vault.PathId(path)), update, cancellationToken: ct)).MatchedCount > 0;
    }

    /// <summary>
    /// The document at this revision, and still under this path id: a re-keying keeps <c>_id</c> and <c>rev</c> but not
    /// the pid, so a writer still holding the old key (another process, say) matches nothing, rather than leaving
    /// a blob sealed under the old key beside the new key's pid.
    /// </summary>
    private static FilterDefinition<SealedDocument> AtRevision(ObjectId id, long revision, byte[] pathId) =>
        F.Eq(d => d.Id, id) & F.Eq(d => d.Revision, revision) & F.Eq(d => d.PathId, pathId);

    private async Task<IEnumerable<StoredNote>> NotesUnderAsync(VaultPath dir, CancellationToken ct)
    {
        IEnumerable<VaultAccess> vaults = dir.IsRoot ? await AllVaultsAsync(ct) : await VaultAsync(dir, ct) is { } v ? [v] : [];
        var prefix = dir.IsRoot ? "/" : dir.Value + "/";
        return vaults.SelectMany(v => v.Vault.Notes.Values.Where(n => !Hides(v, n.Note)).Select(n => Shown(v, n.Note)))
            .Where(n => n.Path.Value.StartsWith(prefix, StringComparison.Ordinal));
    }

    /// <summary>The vault of a path, marked as used now: only vaults a request actually touches count for
    /// the idle timeout and the least-recently-used order, not every vault its token can open. A vault in its
    /// two-key period is named but not served: <see cref="VaultBusyException"/>.</summary>
    private async Task<VaultAccess?> VaultAsync(VaultPath path, CancellationToken ct)
    {
        if (path.Vault is not { } name || !(await VaultsAsync(ct)).TryGetValue(name, out var access)) return null;
        if (access.Vault.Pending) throw VaultBusyException.Being();
        access.Vault.Touch(catalog.Now);
        if (CountsUse) catalog.Used(access);
        return access;
    }

    /// <summary>All of the credential's vaults, marked as used (a search or listing over every vault); a vault in its
    /// two-key period is left out.</summary>
    private async Task<IEnumerable<VaultAccess>> AllVaultsAsync(CancellationToken ct)
    {
        var all = (await VaultsAsync(ct)).Values.Where(v => !v.Vault.Pending).ToList();
        foreach (var v in all)
        {
            v.Vault.Touch(catalog.Now);
            if (CountsUse) catalog.Used(v);
        }

        return all;
    }

    /// <summary>
    /// The credential's vaults by the caller's names for them (collab design §3.2), unlocked once per store (one request);
    /// a vault in its two-key period as a placeholder (<see cref="UnlockedVault.Pending"/>), so that the name lists keep
    /// it. Two vaults under one name can't arise (the name index arbitrates own names and aliases alike); if they do,
    /// the request fails loudly rather than hide one of them (planner's decision 12).
    /// </summary>
    private async Task<Dictionary<string, VaultAccess>> VaultsAsync(CancellationToken ct)
    {
        if (_vaults is not null) return _vaults;
        var byName = new Dictionary<string, VaultAccess>(StringComparer.Ordinal);
        foreach (var access in await credential.OpenAsync(catalog, ct))
        {
            if (!byName.TryAdd(access.Name, access) && byName[access.Name].Id != access.Id)
            {
                throw new InvalidOperationException($"Vaults {byName[access.Name].Id} and {access.Id} have one name for this caller; neither is served.");
            }
        }

        _byId = byName.Values.ToDictionary(a => a.Id, StringComparer.Ordinal);
        _vaults = byName;
        foreach (var access in byName.Values) await KeepFoldersAsync(access, ct);
        return byName;
    }

    /// <summary>
    /// The markers the folders of a vault written before every folder held one lack (ADR 0072), written by the server
    /// once the vault is opened: looked for once per unlock, and idempotent, since it writes only what is missing, under
    /// the gate. A vault that takes no write now (busy, read-only, gone) is looked at again on the next request.
    /// </summary>
    private async Task KeepFoldersAsync(VaultAccess access, CancellationToken ct)
    {
        var vault = access.Vault;
        if (vault.Pending || vault.FoldersKept) return;
        try
        {
            if (UnmarkedFolders(vault, [], [.. vault.Notes.Keys, .. vault.Attachments.Keys]).Count > 0)
            {
                await PutBlobAsync(access.Name, ReadOnlyMemory<byte>.Empty, ct);
                var paths = new List<VaultPath>();
                var written = await UnderGateAsync(
                    vault, paths,
                    session => InsertMarkersAsync(session, vault, [], [.. vault.Notes.Keys, .. vault.Attachments.Keys], Writers.Seed, WriterRef.Server, catalog.Now, null, paths, ct),
                    access, null, ct);
                if (!written) return;
            }

            vault.FoldersKept = true;
        }
        catch (Exception e) when (e is VaultUnavailableException or VaultDeletedException or VaultReadOnlyException or MongoException)
        {
            // Not now: the next request looks again.
        }
    }

    /// <summary>A path of the vault as the caller sees it, for what the store says about it.</summary>
    private VaultPath Shown(UnlockedVault vault, VaultPath path) => _byId.TryGetValue(vault.Id, out var a) ? a.ToCaller(path) : path;

    // What the store hands out is in the caller's view (Shown), what it is given back is stored in the vault's own
    // (Stored): its notes' paths are sealed under the vault's own name. Both are the same objects unless the caller sees
    // the vault under another name: a member's alias, or the name its owner renamed it to.

    private static StoredNote Shown(VaultAccess a, StoredNote n) =>
        (a.Renamed ? n with { Path = a.ToCaller(n.Path) } : n) with { ReadOnly = Seen(a, n.Protection), NotForAi = NotForAiSeen(a, n.Protection) };

    private static StoredNote Stored(VaultAccess a, StoredNote n) => a.Renamed ? n with { Path = a.ToVault(n.Path) } : n;

    private static StoredAttachment Shown(VaultAccess a, StoredAttachment f) =>
        (a.Renamed ? f with { Path = a.ToCaller(f.Path), SourceOf = f.SourceOf is { } of ? a.ToCaller(of) : null } : f) with { ReadOnly = Seen(a, f.Protection), NotForAi = NotForAiSeen(a, f.Protection) };

    /// <summary>
    /// The marks Not for AI a new file has from the one whose text it holds: as the conflict copy of a marked one, by its
    /// name (<see cref="CopyNames.ConflictOriginal"/>), or put back where it was (<paramref name="again"/>, <see cref="NoteBatch.Again"/>).
    /// Only for the text of a person or her device, not for an agent's that she approved: the agent would learn from it
    /// which files are marked. The original may have gone since, and another file may have its name by now, so the marks
    /// of all that has or had it add up: here, where the moves lead, and in the trash.
    /// </summary>
    private static Protection? OriginalsMarks(UnlockedVault vault, VaultPath path, WriterRef? by, bool again = false)
    {
        if (by?.Kind is not (WriterRef.Session or WriterRef.Device)) return null;
        var places = new List<VaultPath>();
        if (again) places.Add(path);
        if (CopyNames.ConflictOriginal(path) is { } original) places.Add(original);
        if (places.Count == 0) return null;
        for (var i = 0; i < places.Count; i++)
        {
            foreach (var move in vault.Moves.Where(m => m.From == places[i]))
            {
                if (!places.Contains(move.To)) places.Add(move.To);
            }
        }

        var marks = places.Select(p => vault.Notes.TryGetValue(p, out var note) ? note.Note.Protection : null)
            .Concat(places.Select(p => vault.Attachments.TryGetValue(p, out var file) ? file.Attachment.Protection : null))
            .Concat(vault.Trash.Where(t => places.Contains(t.Trashed.Note.Path)).Select(t => t.Trashed.Note.Protection))
            .Concat(vault.AttachmentTrash.Where(t => places.Contains(t.Trashed.Attachment.Path)).Select(t => t.Trashed.Attachment.Protection));
        return marks.Aggregate((Protection?)null, Protection.Both)?.NotForAiOnly;
    }

    /// <summary>A file's Not for AI marks as they read for the caller (ADR 0148).</summary>
    private static ReadOnlySeen NotForAiSeen(VaultAccess a, Protection? p) => (p ?? Protection.None).NotForAiSeenBy(MarkedAs(a));

    /// <summary>
    /// Whether a file with the marks <paramref name="p"/> is hidden from the caller (ADR 0148): she is an agent (no
    /// session, no paired device of hers) and the owner's Not for AI mark, or her member's own, holds it. For such a
    /// caller the store treats the file as absent.
    /// </summary>
    private bool Hides(VaultAccess a, Protection? p) => p is not null && !Person && p.HiddenFrom(MarkedAs(a));

    /// <summary>
    /// Whether the client can't keep a single file read-only, so that external notes are hidden from it, person or agent
    /// (ADR 0190): an API key on the REST API, Obsidian's devices among them, and a WebDAV share. Set for the request's
    /// store (Program.cs).
    /// </summary>
    internal bool HidesExternal { get; init; }

    /// <summary>Whether anything can be hidden from the caller: she is an agent (ADR 0148), or her client doesn't show
    /// external notes.</summary>
    internal bool MayHide => !Person || HidesExternal;

    /// <summary><see cref="Hides(VaultAccess, Protection?)"/> for a note, which an external note's source hides too
    /// (<see cref="HidesExternal"/>).</summary>
    private bool Hides(VaultAccess a, StoredNote n) => Hides(a, n.Protection) || (HidesExternal && n.Source is not null);

    /// <summary><see cref="Hides(VaultAccess, Protection?)"/> for an attachment, which a source's file hides too, as its
    /// note (<see cref="HidesExternal"/>).</summary>
    private bool Hides(VaultAccess a, StoredAttachment f) => HiddenByMark(a, f) || (HidesExternal && f.SourceOf is not null);

    /// <summary><see cref="Hides(VaultAccess, StoredAttachment)"/> for a file in the trash, which goes by the note that
    /// went there with it, at its path in the same write, rather than by a note made at that path since.</summary>
    private bool Hides(VaultAccess a, TrashedAttachment t) => HiddenByMark(a, t.Attachment, t.DeletedAt) || (HidesExternal && t.Attachment.SourceOf is not null);

    /// <summary>Whether a Not for AI mark hides the attachment from the caller: its own, or, for a source's file, its
    /// note's (ADR 0148, ADR 0200). The file is part of the note, and its folder carries the note's name. A file in the
    /// trash (removed at <paramref name="deletedAt"/>) goes by the note trashed with it, else by its note there.</summary>
    private bool HiddenByMark(VaultAccess a, StoredAttachment f, DateTime? deletedAt = null) =>
        Hides(a, f.Protection) || (!Person && f.SourceOf is { } of
            && ((deletedAt is { } at ? a.Vault.Trash.FirstOrDefault(t => t.Trashed.Note.Path == of && t.Trashed.DeletedAt == at).Trashed?.Note : null)
                ?? (a.Vault.Notes.TryGetValue(of, out var n) ? n.Note : a.Vault.Trash.Where(t => t.Trashed.Note.Path == of).MaxBy(t => t.Trashed.DeletedAt).Trashed?.Note)) is { } note
            && Hides(a, note.Protection));

    /// <summary><see cref="Hides(VaultAccess, StoredNote)"/> for the note or attachment at <paramref name="stored"/>, a
    /// path in the vault's own name.</summary>
    internal bool HiddenIn(VaultAccess a, VaultPath stored) =>
        MayHide && (a.Vault.Notes.TryGetValue(stored, out var n) ? Hides(a, n.Note)
            : a.Vault.Attachments.TryGetValue(stored, out var f) && Hides(a, f.Attachment));

    /// <summary>Whether the file at <paramref name="stored"/>, hidden from the caller, is hidden by a Not for AI mark
    /// (ADR 0148) rather than as an external note, or a file of one, alone.</summary>
    private bool HiddenByMark(VaultAccess a, VaultPath stored) =>
        a.Vault.Notes.TryGetValue(stored, out var n) ? Hides(a, n.Note.Protection)
            : !a.Vault.Attachments.TryGetValue(stored, out var f) || HiddenByMark(a, f.Attachment);

    /// <summary>The external note a client that doesn't show them is refused at <paramref name="stored"/> for, as the
    /// caller names it, with its source's type: the note there, or the one whose file is there.</summary>
    private static (VaultPath Path, string Type) External(VaultAccess a, VaultPath stored)
    {
        if (a.Vault.Notes.TryGetValue(stored, out var n)) return (a.ToCaller(stored), n.Note.Source!.Type);
        var of = a.Vault.Attachments[stored].Attachment.SourceOf!;
        return (a.ToCaller(of), a.Vault.Notes.TryGetValue(of, out var note) && note.Note.Source is { } source ? source.Type : SourceFolders.TypeOf(stored) ?? NoteSources.Wikipedia);
    }

    /// <summary>
    /// Refuses a write that touches a file hidden from the caller (<paramref name="stored"/>, paths in the vault's own
    /// name, each one the write names): an agent's by a Not for AI mark as <see cref="HiddenThere"/>, naming none; a
    /// client's that doesn't show external notes naming the article, whose path the write gave (ADR 0190). Not for AI
    /// first, so that nothing hidden by a mark is named.
    /// </summary>
    private void RequireShown(VaultAccess a, IEnumerable<VaultPath> stored)
    {
        var hidden = stored.Where(p => HiddenIn(a, p)).ToList();
        if (hidden.Count == 0) return;
        if (hidden.Any(p => HiddenByMark(a, p))) throw HiddenThere();
        var (article, type) = External(a, hidden[0]);
        throw new VaultReadOnlyException(Refusals.ExternalHidden, Refusals.ExternalNote(article, type));
    }

    /// <summary>As <see cref="INoteReader.HidesAnyAsync"/>, which what moves or removes a folder, or takes a place, asks
    /// before it writes. Where only external notes are hidden there (<see cref="HidesExternal"/>), it refuses at once,
    /// naming <paramref name="path"/> alone, which the caller gave, rather than letting the caller say that something is
    /// not for AI: the article itself (<see cref="RequireShown"/>), or the folder that holds articles.</summary>
    public async Task<bool> HidesAnyAsync(VaultPath path, CancellationToken ct)
    {
        if (path.Segments.Count < 2 || !MayHide || await VaultAsync(path, ct) is not { } a) return false;
        var at = a.ToVault(path);
        var hidden = a.Vault.Notes.Keys.Concat(a.Vault.Attachments.Keys)
            .Where(p => (p == at || p.Value.StartsWith(at.Value + "/", StringComparison.Ordinal)) && HiddenIn(a, p)).ToList();
        if (hidden.Count == 0 || hidden.Any(p => HiddenByMark(a, p))) return hidden.Count > 0;
        if (hidden.Contains(at)) RequireShown(a, [at]);
        throw new VaultReadOnlyException(Refusals.ExternalHidden, Refusals.ExternalFolder(path, External(a, hidden[0]).Type));
    }

    /// <summary>The caller's membership id on the vault, by which her own read-only marks are kept (ADR 0147); null for
    /// the owner and the dev token, whose mark is the owner's.</summary>
    internal static string? MarkedAs(VaultAccess a) => a.IsOwner && a.Membership is null ? null : a.Membership?.Id;

    /// <summary>A file's read-only marks as they read for the caller, with her vault's (ADR 0147).</summary>
    private static ReadOnlySeen Seen(VaultAccess a, Protection? p) =>
        (p ?? Protection.None).SeenBy(MarkedAs(a)) with { Vault = a.ReadOnlyCode == Refusals.Protected };

    /// <summary>The caller is a person, whom a refusal tells "by you" (<see cref="VaultAccess.By"/>): her session, or her
    /// own device.</summary>
    private bool Person => credential is UserCredential or ApiKeyCredential { Device: true };

    /// <summary>An agent's credential (ADR 0171), as <see cref="Auth.RequestCaller.IsAgent"/> has it.</summary>
    private bool Agent => credential is ConnectionCredential or ApiKeyCredential { Device: false };

    /// <summary>
    /// An agent's proposal of a write of the note at <paramref name="path"/> is refused as the write itself would be by the
    /// marks (ADR 0171): a note read-only for the caller (ADR 0147), or one hidden from it (ADR 0148). A proposal never
    /// reaches the store's own check, so it asks here first.
    /// </summary>
    public async Task RequireProposableAsync(VaultPath path, CancellationToken ct)
    {
        if (await VaultAsync(path, ct) is not { } a) return;
        var stored = a.ToVault(path);
        RequireShown(a, [stored]);
        if (a.Vault.Notes.TryGetValue(stored, out var entry) && entry.Note.Protection?.SeenBy(MarkedAs(a)) is { Any: true } seen)
        {
            throw Protected(a, [(stored, seen)]);
        }
    }

    /// <summary>
    /// The read-only marks (ADR 0147), the store's last check of every write: a batch that replaces, moves or removes a
    /// file read-only for the caller is refused as a whole, naming each such file, whatever route it came by. Only a
    /// move's link rewrites (<see cref="NoteBatch.LinkRewrites"/>) pass. A vault read-only for her never gets here: its
    /// access refuses every write (<see cref="VaultCatalog.CheckWritable(UnlockedVault, VaultAccess)"/>).
    /// </summary>
    private void RequireUnprotected(VaultAccess a, NoteBatch batch)
    {
        var vault = a.Vault;
        var membership = MarkedAs(a);
        var blocked = new List<(VaultPath Path, ReadOnlySeen Seen)>();
        void Check(VaultPath path, Protection? p)
        {
            if (p?.SeenBy(membership) is { Any: true } seen) blocked.Add((path, seen));
        }

        void Note(VaultPath path)
        {
            if (vault.Notes.TryGetValue(path, out var entry)) Check(path, entry.Note.Protection);
        }

        void File(VaultPath path)
        {
            if (vault.Attachments.TryGetValue(path, out var entry)) Check(path, entry.Attachment.Protection);
        }

        // Not for AI first (ADR 0148): an agent learns only that something there is hidden from it, never what. Then the
        // external notes a client doesn't show (ADR 0190).
        if (MayHide)
        {
            IEnumerable<VaultPath> touched =
            [
                .. batch.Replaces.Where(r => !batch.LinkRewrites.Contains(r.Current.Path)).Select(r => r.Current.Path),
                .. batch.Trashes.Select(t => t.Path), .. batch.Creates.Select(c => c.Path), .. batch.Restores.Select(r => r.Restored.Path),
                .. batch.Moves.SelectMany(m => new[] { m.Current.Path, m.Target.Path }),
                .. batch.AttachmentReplaces.Select(r => r.Current.Path), .. batch.AttachmentTrashes.Select(t => t.Path),
                .. batch.AttachmentCreates.Select(c => c.Path), .. batch.AttachmentRestores.Select(r => r.Restored.Path),
                .. batch.AttachmentMoves.SelectMany(m => new[] { m.Current.Path, m.Target.Path }),
            ];
            RequireShown(a, touched);
        }

        foreach (var (current, _) in batch.Replaces.Where(r => !batch.LinkRewrites.Contains(r.Current.Path))) Note(current.Path);
        foreach (var current in batch.Trashes) Note(current.Path);
        foreach (var (current, _) in batch.Moves) Note(current.Path);
        foreach (var (current, _) in batch.AttachmentReplaces) File(current.Path);
        foreach (var current in batch.AttachmentTrashes) File(current.Path);
        foreach (var (current, _) in batch.AttachmentMoves) File(current.Path);
        if (blocked.Count == 0) return;
        throw Protected(a, blocked);
    }

    /// <summary>
    /// Articles, notes with a source, are written by their source only, in every vault (ADR 0176, external notes design
    /// §3), whatever route a write came by: a batch that
    /// changes an article's text under any other writer is refused as a whole, naming each such article. That is a replace,
    /// a move whose target brings other text (a checkpoint's or a revert's older version) and a restore from the trash with
    /// other text than the trashed state's. A move's link rewrites (<see cref="NoteBatch.LinkRewrites"/>, by path for a
    /// replace and by target for a move) pass, as the source's own; plain moves, the trash and restores from it pass too.
    /// Creating an article is the source's alone as well, but no refusal is needed: any other writer's note starts
    /// without a source, but for a copy of an article (<see cref="SourceAfter"/>). Read-only marks bind the source as everyone (<see cref="RequireUnprotected"/>).
    /// </summary>
    private static void RequireSourceWrites(VaultAccess a, NoteBatch batch, WriterRef byRef)
    {
        var vault = a.Vault;
        if (IsSource(byRef)) return;
        var blocked = new List<(VaultPath Path, NoteSource Source)>();
        void Check(VaultPath path, StoredNote? stored, string? content)
        {
            if (stored?.Source is { } source && (content is null || content != stored.Content)) blocked.Add((path, source));
        }

        foreach (var (current, _) in batch.Replaces.Where(r => !batch.LinkRewrites.Contains(r.Current.Path)))
        {
            Check(current.Path, vault.Notes.TryGetValue(current.Path, out var entry) ? entry.Note : null, null);
        }

        foreach (var (current, target) in batch.Moves.Where(m => !batch.LinkRewrites.Contains(m.Target.Path)))
        {
            Check(current.Path, vault.Notes.TryGetValue(current.Path, out var entry) ? entry.Note : null, target.Content);
        }

        foreach (var (trashed, restored) in batch.Restores)
        {
            Check(restored.Path, vault.Trash.FirstOrDefault(t => t.Trashed.IsSameEntry(trashed)).Trashed?.Note, restored.Content);
        }

        if (blocked.Count == 0) return;
        var paths = blocked.Select(b => a.ToCaller(b.Path).Value).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var name = NoteSources.Name(blocked[0].Source.Type);
        throw new VaultReadOnlyException(Refusals.SourceText, paths.Count == 1
            ? $"{paths[0]} is a {name} article: its text comes from {name} and isn't changed here. Write a note of your own about it beside it."
            : $"{string.Join(", ", paths)} are {name} articles: their text comes from {name} and isn't changed here. Write notes of your own about them beside them.");
    }

    /// <summary>Reads a drive's files live (the WebDAV drives design §6.1); set for the request's store (Program.cs).
    /// Without it, a drive's files are listed but don't open.</summary>
    internal Drives.DriveReader? DriveReader { get; init; }

    /// <summary>Whether the server lets a drive's owner allow changes there (writing to drives design §6); set for the request's store.</summary>
    internal bool DrivesTakeChanges { get; init; }

    /// <summary>The start of a drive file's blob id: its bytes are read live, never stored (§4.3).</summary>
    internal const string DriveBlobPrefix = "drive:";

    /// <summary>Every file of a drive is read-only for everyone (§6.1), as its vault is.</summary>
    private static readonly ReadOnlySeen DriveReadOnly = new(Mine: false, Owner: false, Vault: true);

    /// <summary>Who a drive file is by: its drive, as a source's, so that its text counts as written by others (§6.2).</summary>
    private static readonly WriterRef DriveWriter = WriterRef.ForSource(VaultKinds.WebDav);

    /// <summary>
    /// A drive is read-only in this preview (§6.2): every write to it is refused here, whatever route it came by. Its
    /// vault holds no notes or attachments of its own, so only the refusal names it; the reads answer from its listing.
    /// </summary>
    private static void RequireNoDrive(VaultAccess a)
    {
        if (a.Vault.Kind == VaultKinds.WebDav) throw new VaultReadOnlyException(Refusals.DriveReadOnly, Refusals.DriveIsReadOnly(a.Name));
    }

    /// <summary>The drive <paramref name="dir"/> is in, if it is in one; null for the root, whose listings of every vault
    /// leave drives out (§6.4): what lists them all reads each one next.</summary>
    private async Task<VaultAccess?> DriveAsync(VaultPath dir, CancellationToken ct) =>
        !dir.IsRoot && await VaultAsync(dir, ct) is { Vault.Drive: not null } a ? a : null;

    /// <summary>The listed files below <paramref name="dir"/>, in the caller's names.</summary>
    private static IEnumerable<(VaultPath Path, Drives.DriveFile File)> DriveFilesUnder(VaultAccess a, VaultPath dir)
    {
        var prefix = a.ToVault(dir).Value + "/";
        return a.Vault.Drive!.Listing.Files.Where(f => f.Key.Value.StartsWith(prefix, StringComparison.Ordinal)).Select(f => (a.ToCaller(f.Key), f.Value));
    }

    /// <summary>A listed Markdown or text file of a drive, read live; null if it isn't listed (outside the picked folders)
    /// or the server no longer has it.</summary>
    private async Task<StoredNote?> DriveNoteAsync(VaultAccess a, VaultPath path, CancellationToken ct)
    {
        var stored = a.ToVault(path);
        if (DriveReader is not { } reader || !(path.IsNote || AttachmentFormat.IsDataName(path.Name)) || !a.Vault.Drive!.Listing.Files.TryGetValue(stored, out var file)) return null;
        if (await reader.ReadTextAsync(a.Vault, stored, ct) is not { } read) return null;
        return new StoredNote(path, read.Content, 1, a.Name, file.Modified?.UtcDateTime ?? catalog.Now, [], Ref: DriveWriter) { ReadOnly = DriveReadOnly };
    }

    /// <summary>A listed file of a drive as an attachment, from the listing alone: its media type by its name (text for
    /// the data types, bytes for any other name), its version by the server's ETag.</summary>
    private StoredAttachment DriveAttachment(VaultAccess a, VaultPath path, Drives.DriveFile file)
    {
        var format = AttachmentFormat.ForPath(path, null);
        var type = format is null || format == AttachmentFormat.File
            ? AttachmentFormat.IsDataName(path.Name) ? AttachmentFormat.TextMediaType : AttachmentFormat.OctetStream
            : format.MediaType;
        var version = VersionToken.Of($"{file.ETag}|{file.Size}|{file.Modified:O}");
        var state = new AttachmentState(type, file.Size, null, null, version, DriveBlobId(a.Vault, a.ToVault(path)));
        return new StoredAttachment(path, state, 1, a.Name, file.Modified?.UtcDateTime ?? catalog.Now, [], null, DriveWriter) { ReadOnly = DriveReadOnly };
    }

    /// <summary>A drive file's blob id: <see cref="DriveBlobPrefix"/> and its path id, which names no path.</summary>
    private static string DriveBlobId(UnlockedVault v, VaultPath stored) => DriveBlobPrefix + System.Buffers.Text.Base64Url.EncodeToString(v.PathId(stored));

    private static bool IsSource(WriterRef? by) => by is { Owner: true, Kind: WriterRef.SourceKind };

    /// <summary>
    /// A source's files (external note images design): an attachment whose <see cref="StoredAttachment.SourceOf"/> names a
    /// note lies in that note's folder (<see cref="SourceFolders.For"/>) and is the source's, as the note's text is (ADR
    /// 0176), whatever route a write came by. Under any other writer a batch is refused as a whole if it replaces such a
    /// file, or moves, trashes or restores one without its note: the change rides with its note, to the same place in the
    /// folder of the note's target (as a move's <see cref="NoteBatch.LinkRewrites"/> ride with it). One left behind, its
    /// note gone or no article any more, goes to the trash on its own. A create of one passes only as the copy of a copied article's file, which its vault
    /// holds with the same state (<see cref="NoteBatch.SourceCopies"/>, <see cref="CopiedFile"/>); any other create starts
    /// as a file of her own, and nothing else, note or file, is placed in a source's folder. Returns the note each file the
    /// batch places belongs to afterwards, by its path in the vault: as the source gives it, else as the rule finds it; a
    /// file not in it belongs to none.
    /// </summary>
    private Dictionary<VaultPath, VaultPath> SourceFiles(
        VaultAccess a, NoteBatch batch, WriterRef byRef, Dictionary<VaultPath, (VaultAccess Access, VaultPath Path)> origins)
    {
        var vault = a.Vault;
        var owners = new Dictionary<VaultPath, VaultPath>();
        if (IsSource(byRef))
        {
            foreach (var file in batch.AttachmentCreates.Concat(batch.AttachmentReplaces.Select(r => r.Next))
                .Concat(batch.AttachmentMoves.Select(m => m.Target)).Concat(batch.AttachmentRestores.Select(r => r.Restored)))
            {
                if (file.SourceOf is { } of) owners[file.Path] = of;
            }

            return owners;
        }

        // Where each article the batch moves or restores goes, with its source's type.
        var moved = new Dictionary<VaultPath, (VaultPath To, string Type)>();
        foreach (var (current, target) in batch.Moves)
        {
            if (vault.Notes.TryGetValue(current.Path, out var entry) && entry.Note.Source is { } source) moved[current.Path] = (target.Path, source.Type);
        }

        var restored = new Dictionary<VaultPath, (VaultPath To, string Type)>();
        foreach (var (trashed, to) in batch.Restores)
        {
            if (vault.Trash.FirstOrDefault(t => t.Trashed.IsSameEntry(trashed)).Trashed?.Note.Source is { } source) restored[trashed.Note.Path] = (to.Path, source.Type);
        }

        var trashes = batch.Trashes.Select(t => t.Path).ToHashSet();
        (VaultPath Note, VaultPath File)? bound = null;
        VaultPath? folder = null;
        StoredAttachment? Stored(VaultPath path) => vault.Attachments.TryGetValue(path, out var entry) ? entry.Attachment : null;
        void Follow(VaultPath? of, VaultPath from, VaultPath to, Dictionary<VaultPath, (VaultPath To, string Type)> notes)
        {
            if (of is null)
            {
                if (SourceFolders.IsWithin(to)) folder ??= to;
            }
            else if (notes.TryGetValue(of, out var its) && SourceFolders.Rebased(from, of, its.To, its.Type) == to) owners[to] = its.To;
            else bound ??= (of, from);
        }

        foreach (var (current, _) in batch.AttachmentReplaces)
        {
            if (Stored(current.Path)?.SourceOf is { } of) bound ??= (of, current.Path);
        }

        foreach (var current in batch.AttachmentTrashes)
        {
            if (Stored(current.Path)?.SourceOf is { } of && !trashes.Contains(of) && vault.Notes.TryGetValue(of, out var its) && its.Note.Source is not null) bound ??= (of, current.Path);
        }

        foreach (var (current, target) in batch.AttachmentMoves) Follow(Stored(current.Path)?.SourceOf, current.Path, target.Path, moved);
        foreach (var (trashed, to) in batch.AttachmentRestores)
        {
            Follow(vault.AttachmentTrash.FirstOrDefault(t => t.Trashed.IsSameEntry(trashed)).Trashed?.Attachment.SourceOf, trashed.Attachment.Path, to.Path, restored);
        }

        foreach (var created in batch.AttachmentCreates)
        {
            if (created.SourceOf is { } of && origins.TryGetValue(of, out var origin) && CopiedFile(origin.Access, origin.Path, of, created)) owners[created.Path] = of;
            else if (SourceFolders.IsWithin(created.Path)) folder ??= created.Path;
        }

        folder ??= batch.Creates.Select(c => c.Path).Concat(batch.Restores.Select(r => r.Restored.Path)).Concat(batch.Moves.Select(m => m.Target.Path))
            .FirstOrDefault(SourceFolders.IsWithin);
        if (bound is (var note, var path))
        {
            throw SourceFolders.TypeOf(path) == NoteSources.Zotero
                ? new VaultReadOnlyException(Refusals.SourceFile, Refusals.ZoteroPdf(a.ToCaller(path), a.ToCaller(note)))
                : new VaultReadOnlyException(Refusals.SourceText, Refusals.SourceAttachment(a.ToCaller(note)));
        }

        if (folder is not null) throw new VaultReadOnlyException(Refusals.SourceText, Refusals.SourceFolder(a.ToCaller(folder)));
        return owners;
    }

    /// <summary>Whether <paramref name="copy"/>, a file of <paramref name="note"/>, the copy of the article at
    /// <paramref name="path"/> in <paramref name="origin"/>'s vault, is the copy of that article's file at the same place in
    /// its folder, as stored now and readable by the caller: the same state but for the blob, which the other vault seals
    /// under its own key. So a file a writer made up never passes for the source's.</summary>
    private bool CopiedFile(VaultAccess origin, VaultPath path, VaultPath note, StoredAttachment copy) =>
        origin.Vault.Notes.TryGetValue(path, out var article) && article.Note.Source is { } source
        && SourceFolders.Rebased(copy.Path, note, path, source.Type) is { } at
        && origin.Vault.Attachments.TryGetValue(at, out var file) && !Hides(origin, file.Attachment)
        && file.Attachment.SourceOf == path && file.Attachment.Current with { BlobId = copy.Current.BlobId } == copy.Current;

    /// <summary>
    /// No external note in a skills location, the vault Skills or a vault's <c>_skills</c> folder, whatever route it came
    /// by (controller ruling, external notes): a skill's files are read as instructions, and an article's text is its
    /// source's. <paramref name="placed"/> are the vault's paths a batch puts an article at, created, copied, moved there
    /// or restored; one in a skills location refuses the whole batch.
    /// </summary>
    private static void RequireNoArticlesInSkills(VaultAccess a, IEnumerable<VaultPath> placed)
    {
        var skillsVault = a.Vault.Kind == VaultKinds.Skills ? a.Vault.Name : null;
        if (placed.Any(p => SkillPaths.LocationOf(p, skillsVault) is not null)) throw new VaultReadOnlyException(Refusals.NotForSkills, Refusals.ArticleInSkills);
    }

    /// <summary>The source's record a note keeps after a write (ADR 0176): the one the source gives; under any other writer
    /// the <paramref name="stored"/> state's, for a new note the <paramref name="copied"/> article's (<see cref="CopiedSource"/>),
    /// else none.</summary>
    private static NoteSource? SourceAfter(WriterRef? by, StoredNote? stored, StoredNote given, NoteSource? copied = null) =>
        IsSource(by) ? given.Source : stored?.Source ?? copied;

    /// <summary>The vaults and stored paths of the articles a batch's creates copy (<see cref="NoteBatch.SourceCopies"/>), by
    /// the create's path; one in a vault the caller can't open, or in the batch's own vault, is left out, and its copy starts
    /// without a source.</summary>
    private async Task<Dictionary<VaultPath, (VaultAccess Access, VaultPath Path)>> OriginsAsync(NoteBatch batch, UnlockedVault target, CancellationToken ct)
    {
        var origins = new Dictionary<VaultPath, (VaultAccess, VaultPath)>();
        foreach (var (copy, origin) in batch.SourceCopies)
        {
            // A copy within the vault would be the same article twice (external notes design §3): never an article.
            if (await VaultAsync(origin, ct) is { } a && a.Id != target.Id) origins[copy] = (a, a.ToVault(origin));
        }

        return origins;
    }

    /// <summary>The source of the article at <paramref name="path"/> in <paramref name="origin"/>'s vault, as stored now,
    /// where the caller may read it and <paramref name="copy"/> has its text and source: a copy of it stays an article
    /// (external notes design §3). Null otherwise, so a source a writer made up is never stored.</summary>
    private NoteSource? CopiedSource(VaultAccess origin, VaultPath path, StoredNote copy) =>
        origin.Vault.Notes.TryGetValue(path, out var entry) && !Hides(origin, entry.Note)
        && entry.Note.Source is { } source && copy.Source is { } given && entry.Note.Content == copy.Content && Same(source, given)
            ? source
            : null;

    private static bool Same(NoteSource one, NoteSource other) =>
        (one.Type, one.Item, one.Main) == (other.Type, other.Item, other.Main)
        && one.Languages.Count == other.Languages.Count && one.Languages.All(l => other.Languages.TryGetValue(l.Key, out var o) && o == l.Value)
        && one.Bodies.Count == other.Bodies.Count && one.Bodies.All(b => other.Bodies.TryGetValue(b.Key, out var o) && o == b.Value);

    /// <summary>The refusal of an agent's write that would touch a file hidden from it (ADR 0148), naming none.</summary>
    private static VaultReadOnlyException HiddenThere() =>
        new(Refusals.Protected, Refusals.HiddenSentence);

    /// <summary>The refusal of a write to read-only files, named as the caller sees them.</summary>
    private VaultReadOnlyException Protected(VaultAccess a, IReadOnlyList<(VaultPath Path, ReadOnlySeen Seen)> blocked)
    {
        var paths = blocked.Select(b => a.ToCaller(b.Path).Value).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var by = VaultAccess.By(blocked[0].Seen, Person, a.Membership is not null && !a.IsOwner);
        return new VaultReadOnlyException(Refusals.Protected, $"{string.Join(", ", paths)} {(paths.Count == 1 ? "is" : "are")} read-only ({by})");
    }

    private static StoredAttachment Stored(VaultAccess a, StoredAttachment f) =>
        a.Renamed ? f with { Path = a.ToVault(f.Path), SourceOf = f.SourceOf is { } of ? a.ToVault(of) : null } : f;

    private static TrashedNote Shown(VaultAccess a, TrashedNote t) => a.Renamed ? t with { Note = Shown(a, t.Note) } : t;

    private static TrashedAttachment Shown(VaultAccess a, TrashedAttachment t) => a.Renamed ? t with { Attachment = Shown(a, t.Attachment) } : t;

    private static TrashedNote Stored(VaultAccess a, TrashedNote t) => a.Renamed ? t with { Note = Stored(a, t.Note) } : t;

    private static TrashedAttachment Stored(VaultAccess a, TrashedAttachment t) => a.Renamed ? t with { Attachment = Stored(a, t.Attachment) } : t;

    private static MoveRecord Shown(VaultAccess a, MoveRecord m) => a.Renamed ? m with { From = a.ToCaller(m.From), To = a.ToCaller(m.To) } : m;

    private static Checkpoint Shown(VaultAccess a, Checkpoint c) => a.Renamed ? Rebased(c, a.ToCaller) : c;

    private static Checkpoint Stored(VaultAccess a, Checkpoint c) => a.Renamed ? Rebased(c, a.ToVault) : c;

    private static Checkpoint Rebased(Checkpoint c, Func<VaultPath, VaultPath> to) => c with
    {
        Path = to(c.Path),
        Notes = [.. c.Notes.Select(n => n with { Path = to(n.Path) })],
        Attachments = [.. c.Attachments.Select(f => f with { Path = to(f.Path) })],
        Sources = c.Sources.ToDictionary(s => to(s.Key), s => s.Value),
    };

    /// <summary>A batch in the vault's own paths: every note and attachment in it.</summary>
    private static NoteBatch Stored(VaultAccess a, NoteBatch batch)
    {
        if (!a.Renamed) return batch;
        var stored = new NoteBatch { Changeset = batch.Changeset, IsMove = batch.IsMove, Checkpoint = batch.Checkpoint, Overwrites = batch.Overwrites };
        stored.FromCheckpoint.UnionWith(batch.FromCheckpoint.Select(a.ToVault));
        stored.LinkRewrites.UnionWith(batch.LinkRewrites.Select(a.ToVault));
        stored.NotForAi.UnionWith(batch.NotForAi.Select(a.ToVault));
        stored.Again.UnionWith(batch.Again.Select(a.ToVault));
        // The note a copy names is in the caller's paths, of whichever vault it is in.
        foreach (var (copy, origin) in batch.SourceCopies) stored.SourceCopies[a.ToVault(copy)] = origin;
        stored.Replaces.AddRange(batch.Replaces.Select(r => (Stored(a, r.Current), Stored(a, r.Next))));
        stored.Moves.AddRange(batch.Moves.Select(m => (Stored(a, m.Current), Stored(a, m.Target))));
        stored.Trashes.AddRange(batch.Trashes.Select(n => Stored(a, n)));
        stored.Creates.AddRange(batch.Creates.Select(n => Stored(a, n)));
        stored.Restores.AddRange(batch.Restores.Select(r => (Stored(a, r.Trashed), Stored(a, r.Restored))));
        stored.AttachmentReplaces.AddRange(batch.AttachmentReplaces.Select(r => (Stored(a, r.Current), Stored(a, r.Next))));
        stored.AttachmentMoves.AddRange(batch.AttachmentMoves.Select(m => (Stored(a, m.Current), Stored(a, m.Target))));
        stored.AttachmentTrashes.AddRange(batch.AttachmentTrashes.Select(f => Stored(a, f)));
        stored.AttachmentCreates.AddRange(batch.AttachmentCreates.Select(f => Stored(a, f)));
        stored.AttachmentRestores.AddRange(batch.AttachmentRestores.Select(r => (Stored(a, r.Trashed), Stored(a, r.Restored))));
        return stored;
    }
}
