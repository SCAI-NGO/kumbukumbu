// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kumbu.Core.Attachments;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Skills;
using Kumbu.Core.Wikipedia;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Proposals;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Zotero;

/// <summary>An item a search found in her library: Zotero's hit, and, for the folder's vault, where its work is already
/// (<see cref="AlreadyIn"/>, in her view) and whose item it came from (<see cref="Home"/>, the home block's heading);
/// <see cref="Joins"/> when the work is there from another library item, so that her annotations join it;
/// <see cref="PrivateCount"/>, in a shared vault, her annotations and notes on it tagged private, which stay out.</summary>
public sealed record ZoteroHitView(
    string Library, string Key, string Title, string Creators, string? Year, string ItemType, bool HasPdf, int Annotations,
    string? AlreadyIn, string? Home, bool Joins, int PrivateCount);

/// <summary>What became of one input of an add, or one note of an update: the note's path in the caller's view, and a
/// sentence when nothing was written (<see cref="Code"/> says which refusal it is); <see cref="Line"/>, what was written,
/// as "updated: metadata, PDF unchanged, your annotations 3 → 4 (2 private left out)"; <see cref="Proposal"/>, an agent's
/// change in a shared vault, waiting for its person's approval in that proposal (ADR 0171), nothing written yet.</summary>
public sealed record ZoteroOutcome(
    string Input, string? Path, string? Refusal, bool Unchanged = false, string? Code = null, string? Line = null, string? Proposal = null);

/// <summary>A block of a work's note as the reading bar shows it: its heading, whether it is the caller's, whether its
/// person has left (nobody updates it), and whether the caller may update it now; its library item names it for a removal.</summary>
public sealed record ZoteroBlockState(string Heading, bool Mine, bool Frozen, bool MayUpdate, string Library, string Key);

/// <summary>A work's note for its reading bar: the home's heading (null once the last block is gone), the blocks in the
/// order they joined, whether the caller may update the home's metadata and PDF, the stored PDF's path, and where Open in
/// Zotero goes (an <c>https</c> or <c>zotero://select/</c> address).</summary>
public sealed record ZoteroState(string? Home, IReadOnlyList<ZoteroBlockState> Blocks, bool MayUpdateHome, string? Pdf, string Url);

/// <summary>Why nothing was asked or written; <see cref="Code"/> says which, with its sentence (Zotero items design §5, §7.1).</summary>
public sealed class ZoteroRefusedException(string code, string message) : Exception(message)
{
    public const string NotConnected = "not-connected";
    public const string NotInLibrary = "not-in-library";
    public const string AlreadyHere = "already-here";
    public const string NoAccess = "no-access";
    public const string ReadOnly = "read-only";
    public const string SwitchedOff = "switched-off";
    public const string NotFolder = "not-a-folder";
    public const string Invalid = "invalid";
    public const string NotItem = "not-an-item";
    public const string Changed = "changed-meanwhile";
    public const string NotForSkills = Refusals.NotForSkills;
    public const string RateLimited = FetchRefusals.RateLimited;

    public const string NotConnectedSentence = "Connect your Zotero library first: Settings › Data sources › Zotero.";
    public const string NotInLibrarySentence = "Not in your Zotero library. Add it in Zotero first; Kumbu² only reads.";
    public const string NoAccessSentence = "Only people with access to this work in their Zotero library can update it.";
    public const string NoLongerSentence = "No longer in your Zotero library: your annotations stay as they were; remove them if they should go.";

    public string Code { get; } = code;

    public static ZoteroRefusedException Off() => new(SwitchedOff, Api.ZoteroApi.OffSentence);
}

/// <summary>
/// Zotero items, external notes in any vault (Zotero items design §3 to §5): one note per work and vault, by its identity
/// (DOI, else ISBN, else library and item key, <see cref="ZoteroWork.Identity"/>), with a block per library item that
/// brought it. Every request to Zotero carries the caller's own key and no one else's (ADR 0193): her rights to a block
/// or to the home's metadata and PDF are read from what her key reaches now (<see cref="IZotero.KeyAsync"/>), never from
/// what was stored when she connected. The note, its PDF and its blocks are written by the source alone
/// (<see cref="WriterRef.ForSource"/>), as one batch per note and call, so a failure leaves nothing half written. The
/// home is the earliest block whose person is still a member, still connected, and whose item her last update found
/// (§4); it is worked out afresh on every write. Switched off (<c>KUMBU_ZOTERO</c>), every add, update and removal is
/// refused; what is stored stays readable. An agent's requests count against the agents' limit of external notes. Where
/// an agent's change needs a person's approval (a shared vault she doesn't trust, ADR 0171), an add, join, update or
/// removal of its block is fetched at once and waits in the agent's proposal, stripped of the private parts and without
/// the PDF's bytes; approved, the source writes it, the PDF fetched then with her key (<see cref="ApplyProposedAsync"/>).
/// </summary>
public sealed partial class ZoteroItems(
    IZotero zotero, ZoteroKeys keys, EncryptedNoteStore notes, RequestCaller caller, IMongoDatabase db, IOptions<KumbuOptions> options,
    [Microsoft.Extensions.DependencyInjection.FromKeyedServices(WikipediaArticles.Limits)] FetchLimits limits,
    [Microsoft.Extensions.DependencyInjection.FromKeyedServices(WikipediaArticles.SessionLimits)] FetchLimits sessionLimits, TimeProvider time,
    Proposals.Proposals? proposals = null)
{
    private const string Writer = "Zotero";

    /// <summary>The person a block of the vault's owner names (<see cref="ZoteroBlock.AddedBy"/>); a member's block names
    /// her writer id in the vault, never an account id.</summary>
    internal const string OwnerPerson = "owner";

    private static readonly WriterRef Source = WriterRef.ForSource(NoteSources.Zotero);

    /// <summary>The numbered names tried for a new note after its plain name.</summary>
    private const int MaxNames = 20;

    /// <summary>In a shared vault, how many of a search's items are asked for their private parts: each is a request or
    /// more to Zotero.</summary>
    private const int MaxPrivateChecks = 20;

    private const string HiddenAlready = "This work is already in the vault.";

    private const string OutOfSpace = "PDF left out: this vault is out of space";

    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Writing = new(StringComparer.Ordinal);

    private static readonly IReadOnlyDictionary<string, SourceLanguage> NoLanguages = new Dictionary<string, SourceLanguage>();

    private static readonly IReadOnlyDictionary<string, string> NoBodies = new Dictionary<string, string>();

    private IMongoCollection<MembershipDocument> Memberships { get; } = db.GetCollection<MembershipDocument>(Sharing.Memberships.CollectionName);

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private bool IsAgent => caller.Kind != CallerKind.Session;

    /// <summary>Whether this request of her session has been counted: a search asks Zotero for a page and up to
    /// <see cref="MaxPrivateChecks"/> items, and she searches as she types, so a session counts what she asks, not what
    /// that leads to; her agents count every request.</summary>
    private int _counted;

    /// <summary>Her key and what it reaches now, as Zotero answered on this request.</summary>
    private sealed record Connection(string ApiKey, ZoteroKey Info)
    {
        public string Own => $"users/{Info.UserId}";

        public bool Reaches(string library) => (library == Own && Info.Library) || Info.Groups.Any(g => g.Ref == library);
    }

    /// <summary>The vault's people now, each by the person a block names (<see cref="OwnerPerson"/>, or a member's writer
    /// id there): the caller (<see cref="Me"/>), the owner and the active members, those of them with a Zotero connection,
    /// and whether anyone but its owner reaches it (<see cref="PrivateStrip.SharedAsync"/>).</summary>
    private sealed record People(string Me, IReadOnlySet<string> Members, IReadOnlySet<string> Connected, bool Shared);

    /// <summary>The PDF as the home's item has it: its attachment (null: none), and its bytes, or the line that stands for it.</summary>
    private sealed record Pdf(ZoteroChild? Attachment, byte[]? Bytes, string? Line);

    // ----- Search

    /// <summary>Her items in <paramref name="library"/> (her own when null) that match; with <paramref name="folder"/>, each
    /// says where its work is already in that folder's vault and whether hers would join it.</summary>
    public async Task<IReadOnlyList<ZoteroHitView>> SearchAsync(
        string? words, string? library, string? collection, bool annotatedOnly, string? folder, CancellationToken ct)
    {
        RequireOffered();
        var vault = folder is null ? null : (await FolderAsync(folder, ct)).Vault;
        var connection = await ConnectAsync(ct);
        var lib = LibraryOf(library, connection);
        if (collection is not null && !KeyPattern().IsMatch(collection)) collection = await CollectionKeyAsync(connection, lib, collection, ct);
        var hits = await LimitedAsync(() => zotero.SearchAsync(connection.ApiKey, lib, words, collection, annotatedOnly, ct));
        var works = vault is null ? [] : await WorksAsync(vault, ct);
        var shared = vault is not null && (await PeopleAsync(vault, ct)).Shared;

        var views = new List<ZoteroHitView>();
        var asked = 0;
        foreach (var hit in hits)
        {
            var there = works.FirstOrDefault(w => w.Source!.Item == Identity(hit));
            var work = there?.Source!.Zotero;
            var joins = work is not null && !work.Blocks.Any(b => b.Library == hit.Library && b.Key == hit.Key);
            var privateCount = 0;
            if (shared && (there is null || joins) && asked++ < MaxPrivateChecks
                && await LimitedAsync(() => zotero.ItemAsync(connection.ApiKey, hit.Library, hit.Key, ct)) is { } item)
            {
                privateCount = PrivateKeys(item).Count;
            }

            views.Add(new ZoteroHitView(
                hit.Library, hit.Key, hit.Title, hit.Creators, hit.Year, hit.ItemType, hit.HasPdf, hit.Annotations,
                there?.Path.Value, work is not null && HomeBlock(work) is { } home ? home.Heading : null, joins, privateCount));
        }

        return views;
    }

    /// <summary>The library <paramref name="library"/> names among those her key reaches: her own for null or <c>mine</c>,
    /// a library as Zotero names it (<c>groups/4711</c>), or a group by its id or its name.</summary>
    private static string LibraryOf(string? library, Connection connection)
    {
        var lib = library?.Trim() switch
        {
            null or "mine" => connection.Own,
            var named when LibraryPattern().IsMatch(named) => named,
            var id when GroupId().IsMatch(id) => $"groups/{id}",
            var name => connection.Info.Groups.Where(g => string.Equals(g.Name, name, StringComparison.OrdinalIgnoreCase)).Select(g => g.Ref).ToList() is [var only] ? only : "",
        };
        return connection.Reaches(lib) ? lib : throw NotALibrary();
    }

    /// <summary>The key of the library's one collection named <paramref name="name"/>, in any case.</summary>
    private async Task<string> CollectionKeyAsync(Connection connection, string library, string name, CancellationToken ct)
    {
        var named = (await LimitedAsync(() => zotero.CollectionsAsync(connection.ApiKey, library, ct)))
            .Where(c => string.Equals(c.Name, name.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
        return named switch
        {
            [var one] => one.Key,
            [] => throw new ZoteroRefusedException(ZoteroRefusedException.Invalid, $"No collection of that library is named {name}."),
            _ => throw new ZoteroRefusedException(ZoteroRefusedException.Invalid, $"Several collections of that library are named {name}; give its key."),
        };
    }

    /// <summary>Whether the caller has a Zotero connection she can use here: the server's switch on, and her key opens.</summary>
    public async Task<bool> ConnectedAsync(CancellationToken ct) => options.Value.Zotero.Enabled && await keys.ForCallerAsync(caller, ct) is not null;

    /// <summary>The collections of a library her key reaches (her own when null), as Zotero lists them.</summary>
    public async Task<IReadOnlyList<ZoteroCollection>> CollectionsAsync(string? library, CancellationToken ct)
    {
        RequireOffered();
        var connection = await ConnectAsync(ct);
        var lib = LibraryOf(library, connection);
        return await LimitedAsync(() => zotero.CollectionsAsync(connection.ApiKey, lib, ct));
    }

    // ----- Add and join

    /// <summary>Adds each input (a DOI, a zotero.org link, a <c>zotero://select/</c> link, <c>library/key</c> or a bare key
    /// of her own library) to <paramref name="folder"/>, a folder or the top of a vault she may write: a new note for a work
    /// the vault hasn't, her block joining the note of one it has.</summary>
    public async Task<IReadOnlyList<ZoteroOutcome>> AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct)
    {
        RequireOffered();
        var (vault, at) = await FolderAsync(folder, ct);
        RequireWritable(vault, proposable: true);
        var connection = await ConnectAsync(ct);
        var people = await PeopleAsync(vault, ct);
        return await EachAsync(inputs, i => i, input => AddOneAsync(input, vault, at, connection, people, ct));
    }

    private async Task<ZoteroOutcome> AddOneAsync(string input, VaultAccess vault, VaultPath folder, Connection connection, People people, CancellationToken ct)
    {
        if (await ResolveAsync(input, connection, ct) is not { } target)
        {
            return Refused(input, null, ZoteroRefusedException.NotInLibrary, ZoteroRefusedException.NotInLibrarySentence);
        }

        ZoteroItem? item;
        try
        {
            item = await LimitedAsync(() => zotero.ItemAsync(connection.ApiKey, target.Library, target.Key, ct));
        }
        catch (ZoteroKeyRejectedException)
        {
            item = null;
        }

        if (item is null) return Refused(input, null, ZoteroRefusedException.NotInLibrary, ZoteroRefusedException.NotInLibrarySentence);
        var identity = ZoteroWork.Identity(item);
        var before = await WorkAsync(vault, identity, ct);
        if (before is not null && Already(input, before, item) is { } already) return already;

        // What only the home gives is asked of Zotero before the lock: for a new note, and for one whose last block went.
        var homing = before is null || before.Source!.Zotero!.Blocks.Count == 0;
        var pdf = homing ? await PdfAsync(connection, item, ct) : null;
        var collections = homing ? await CollectionNamesAsync(connection, item, ct) : null;
        var block = Block(item, connection, people);

        return await LockedAsync(vault, async () =>
        {
            var current = await WorkAsync(vault, identity, ct);
            if (current is not null && Already(input, current, item) is { } there) return there;
            // What the agent's proposal holds already counts as there: the same library item isn't proposed twice, and a
            // new note's name isn't one a proposed note has.
            var pending = Proposing(vault) ? await AgentProposals.PendingAsync(proposals!, caller, vault, ct) : [];
            if (AlreadyProposed(vault, pending, identity, item.Library, item.Key) is { } waiting) return Refused(input, waiting, ZoteroRefusedException.AlreadyHere, $"Already proposed as {waiting}.");
            var now = time.GetUtcNow().UtcDateTime;
            var message = $"Added by {AskedBy(vault)}";

            if (current is null)
            {
                if (pdf is null) return Changed(input, null);
                var name = ZoteroNote.Name(item);
                var taken = pending.Select(n => vault.ToCaller(AgentProposals.ParsePath(n.Path))).ToHashSet();
                if (await FreePathAsync(folder, name, taken, ct) is not { } path) return new ZoteroOutcome(input, null, $"No name is free for {name} in {folder.Value}.");
                var work = Sourced(new ZoteroSource(identity, 0, [block], item, null, null), item, pdf, collections, path);
                return await WriteAsync(input, vault, path, null, work, people, pdf, message, now,
                    $"added: {Joined(PdfWords(pdf, null), BlockWords(block, null, people))}", ct);
            }

            // A note hidden from an agent (ADR 0148) is neither named to it nor written by it.
            if (current.Hidden) return Refused(input, null, ZoteroRefusedException.AlreadyHere, HiddenAlready);
            if (current.ReadOnly.Any) return Refused(input, current.Path.Value, ZoteroRefusedException.ReadOnly, $"{current.Path.Value} is read-only; nothing was added.");
            var stored = current.Source!.Zotero!;
            if (stored.Blocks.Count > 0)
            {
                // A join changes nothing of the note but her block.
                var joined = stored with { Blocks = [.. Settled(stored.Blocks, people), block] };
                return await WriteAsync(input, vault, current.Path, current, joined with { Home = HomeOf(joined.Blocks, people, joined.Home) }, people, null, message, now,
                    $"joined: {BlockWords(block, null, people)}", ct);
            }

            // Its last block went meanwhile, or before: she makes it hers again, as its home.
            if (pdf is null) return Changed(input, current.Path.Value);
            var homed = Sourced(stored with { Home = 0, Blocks = [block] }, item, pdf, collections, current.Path);
            return await WriteAsync(input, vault, current.Path, current, homed, people, pdf, message, now,
                $"joined: {Joined("metadata", PdfWords(pdf, stored), BlockWords(block, null, people))}", ct);
        }, ct);
    }

    /// <summary>The refusal of an add whose library item the note has a block of already: "Already in …", also for a
    /// second member of a group whose block is there.</summary>
    private static ZoteroOutcome? Already(string input, StoredNote note, ZoteroItem item)
    {
        if (!note.Source!.Zotero!.Blocks.Any(b => b.Library == item.Library && b.Key == item.Key)) return null;
        return note.Hidden
            ? Refused(input, null, ZoteroRefusedException.AlreadyHere, HiddenAlready)
            : Refused(input, note.Path.Value, ZoteroRefusedException.AlreadyHere, $"Already in {note.Path.Value}.");
    }

    // ----- Update

    /// <summary>Updates what the caller may update (§5) of the note at <paramref name="path"/>, or of every work's note
    /// under <paramref name="folder"/> she has a part of: her blocks, a group's block her key reaches, and, as its home's
    /// person, the metadata and the PDF.</summary>
    public async Task<IReadOnlyList<ZoteroOutcome>> UpdateAsync(string? path, string? folder, CancellationToken ct)
    {
        RequireOffered();
        if (path is not null && folder is not null) throw new ZoteroRefusedException(ZoteroRefusedException.NotFolder, "Name a note or a folder, not both.");
        if (path is null && folder is null) throw new ZoteroRefusedException(ZoteroRefusedException.NotFolder, "Name a note or a folder to update.");
        var (vault, at) = path is not null ? await NoteVaultAsync(path, ct) : await FolderAsync(folder!, ct);
        var works = await WorksAsync(vault, ct);
        var under = works.Where(w => w.Path.Value.StartsWith(at.Value + "/", StringComparison.Ordinal)).ToList();
        // A folder without Zotero items asks nothing, of her rights, her connection or Zotero.
        if (path is null && under.Count == 0) return [];
        RequireWritable(vault, proposable: true);
        var people = await PeopleAsync(vault, ct);
        Connection connection;
        try
        {
            connection = await ConnectAsync(ct);
        }
        catch (ZoteroRefusedException e) when (path is null && e.Code == ZoteroRefusedException.NotConnected
                                               && !under.Any(w => w.Source!.Zotero!.Blocks.Any(b => b.AddedBy == people.Me)))
        {
            // Without her connection she could update none of them but a group's, which she can't tell: nothing is hers here.
            return [];
        }

        if (path is not null)
        {
            var note = works.FirstOrDefault(w => w.Path == at) ?? throw NotItem(path);
            return await EachAsync([note], n => n.Path.Value, n => UpdateOneAsync(n, vault, connection, people, ct));
        }

        var chosen = under.Where(w => Settled(w.Source!.Zotero!.Blocks, people).Any(b => MayUpdate(b, connection, people)))
            .OrderBy(w => w.Path.Value, StringComparer.Ordinal).ToList();
        return await EachAsync(chosen, n => n.Path.Value, n => UpdateOneAsync(n, vault, connection, people, ct));
    }

    private async Task<ZoteroOutcome> UpdateOneAsync(StoredNote note, VaultAccess vault, Connection connection, People people, CancellationToken ct)
    {
        var path = note.Path;
        // Her read-only mark binds the source too (ADR 0147): nothing is asked for a note that can't be written.
        if (note.ReadOnly.Any) return Refused(path.Value, null, ZoteroRefusedException.ReadOnly, $"{path.Value} is read-only; it wasn't updated.");
        var stored = note.Source!.Zotero!;
        var blocks = Settled(stored.Blocks, people);
        var hers = Enumerable.Range(0, blocks.Count).Where(i => MayUpdate(blocks[i], connection, people)).ToList();
        if (hers.Count == 0) return Refused(path.Value, null, ZoteroRefusedException.NoAccess, ZoteroRefusedException.NoAccessSentence);

        var fetched = new Dictionary<int, ZoteroItem?>();
        foreach (var i in hers)
        {
            try
            {
                fetched[i] = await LimitedAsync(() => zotero.ItemAsync(connection.ApiKey, blocks[i].Library, blocks[i].Key, ct));
            }
            catch (ZoteroKeyRejectedException)
            {
                fetched[i] = null;
            }
        }

        var updated = blocks.ToList();
        foreach (var (i, item) in fetched)
        {
            // A group's block keeps whoever brought it, its heading the group's name as her key sees it now.
            updated[i] = item is null ? blocks[i] with { Gone = true }
                : Block(item, connection, people) is var fresh && Group(fresh.Library) ? fresh with { AddedBy = blocks[i].AddedBy }
                : fresh with { Heading = blocks[i].Heading };
        }

        var home = HomeOf(updated, people, stored.Home);
        var work = stored with { Blocks = updated, Home = home };
        Pdf? pdf = null;
        var words = new List<string>();
        if (home >= 0 && fetched.GetValueOrDefault(home) is { } homeItem)
        {
            var storedPdf = stored.PdfPath is null ? null : await notes.GetAttachmentAsync(ZoteroPaths.PdfFor(path), ct);
            pdf = SamePdf(storedPdf, homeItem) ? null : await PdfAsync(connection, homeItem, ct);
            // Asked again (Zotero gave no checksum), the same bytes are no change.
            if (pdf?.Bytes is { } bytes && storedPdf?.Current.Version == VersionToken.Of(bytes)) pdf = null;
            var collections = await CollectionNamesAsync(connection, homeItem, ct);
            var metadata = !SameJson(stored.HomeItem with { Children = [] }, homeItem with { Children = [] }) || !SameJson(stored.Collections, collections);
            work = pdf is null ? work with { HomeItem = homeItem, Collections = collections, Address = homeItem.Address } : Sourced(work, homeItem, pdf, collections, path);
            words.Add(metadata ? "metadata" : "metadata unchanged");
            words.Add(pdf is null ? "PDF unchanged" : PdfWords(pdf, stored));
        }

        foreach (var (i, item) in fetched)
        {
            words.Add(item is null ? "no longer in your Zotero library" : BlockWords(updated[i], blocks[i], people));
        }

        var gone = fetched.Values.All(i => i is null);
        return await LockedAsync(vault, async () =>
        {
            if (await notes.GetAsync(path, ct) is not { Source.Zotero: not null } current)
            {
                return new ZoteroOutcome(path.Value, null, $"{path.Value} was moved or removed meanwhile; nothing was updated.");
            }

            if (current.Version != note.Version) return Changed(path.Value, null);
            // Whether the vault is shared is read again under the lock: a share made while Zotero was asked has stripped the
            // vault by now, or strips it again once this write is done (§6).
            people = people with { Shared = await PrivateStrip.SharedAsync(db, vault.Id, ct) };
            var shared = people.Shared;
            var linked = ZoteroPaths.At(shared ? PrivateStrip.Strip(work) : work, path);
            if (pdf is null && ZoteroNote.Compose(linked, shared) == current.Content && SameJson(linked, ZoteroPaths.At(stored, path)))
            {
                return gone
                    ? Refused(path.Value, path.Value, ZoteroRefusedException.NotInLibrary, ZoteroRefusedException.NoLongerSentence)
                    : new ZoteroOutcome(path.Value, path.Value, null, Unchanged: true, Line: "up to date");
            }

            var outcome = await WriteAsync(path.Value, vault, path, current, work, people, pdf, $"Updated by {AskedBy(vault)}", time.GetUtcNow().UtcDateTime,
                $"updated: {Joined([.. words])}", ct);
            return gone && outcome.Refusal is null ? Refused(path.Value, path.Value, ZoteroRefusedException.NotInLibrary, ZoteroRefusedException.NoLongerSentence) : outcome;
        }, ct);
    }

    // ----- Remove a block

    /// <summary>Removes the block of library item <paramref name="library"/>/<paramref name="key"/> from the note at
    /// <paramref name="path"/>: her own with write, anyone's with maintain. The block is named by its item, never by its
    /// place, and found again under the lock, so a block that went meanwhile can't make it take another. Nothing is asked
    /// of Zotero. The home passes on if it was hers; the note's last block gone, the note stays as it is, frozen, until
    /// someone adds the work again.</summary>
    public async Task RemoveBlockAsync(string path, string library, string key, CancellationToken ct)
    {
        RequireOffered();
        var (vault, at) = await NoteVaultAsync(path, ct);
        if (await notes.GetAsync(at, ct) is not { Source.Zotero: { } work } note) throw NotItem(path);
        bool Named(ZoteroBlock b) => b.Library == library && b.Key == key;
        ZoteroRefusedException NoBlock() => new(ZoteroRefusedException.NotItem, $"{path} has no annotations from {library}/{key}.");
        if (work.Blocks.FirstOrDefault(Named) is not { } named) throw NoBlock();
        var people = await PeopleAsync(vault, ct);
        var mine = named.AddedBy == people.Me;
        if (vault.Level < (mine ? AccessLevel.Write : AccessLevel.Maintain))
        {
            throw new ZoteroRefusedException(ZoteroRefusedException.ReadOnly, mine ? $"Nothing was changed: {Sentence(vault)}." : "Only maintainers remove another person's annotations.");
        }

        RequireWritable(vault);
        if (note.ReadOnly.Any) throw new ZoteroRefusedException(ZoteroRefusedException.ReadOnly, $"{path} is read-only; its annotations stay.");
        var outcome = await LockedAsync(vault, async () =>
        {
            if (await notes.GetAsync(at, ct) is not { Source.Zotero: { } now } current || current.Version != note.Version) return Changed(path, null);
            var block = Enumerable.Range(0, now.Blocks.Count).FirstOrDefault(i => Named(now.Blocks[i]), -1);
            if (block < 0) return Changed(path, null);
            List<ZoteroBlock> blocks = [.. now.Blocks.Where((_, i) => i != block)];
            var home = now.Home == block ? -1 : now.Home > block ? now.Home - 1 : now.Home;
            var settled = Settled(blocks, people);
            var next = now with { Blocks = settled, Home = settled.Count == 0 ? -1 : HomeOf(settled, people, home) };
            return await WriteAsync(path, vault, at, current, next, people, null, $"Annotations removed by {AskedBy(vault)}", time.GetUtcNow().UtcDateTime, "removed", ct);
        }, ct);
        if (outcome.Refusal is not null) throw new ZoteroRefusedException(outcome.Code ?? ZoteroRefusedException.Changed, outcome.Refusal);
    }

    /// <summary>Takes the caller's own blocks out of the note at <paramref name="path"/> (<c>external unjoin</c>), with
    /// write, as <see cref="RemoveBlockAsync"/> does for one; nothing is asked of Zotero. An agent's waits as a proposal
    /// where its changes need approval.</summary>
    public async Task<ZoteroOutcome> UnjoinAsync(string path, CancellationToken ct)
    {
        RequireOffered();
        var (vault, at) = await NoteVaultAsync(path, ct);
        if (await notes.GetAsync(at, ct) is not { Source.Zotero: { } work } note) throw NotItem(path);
        RequireWritable(vault, proposable: true);
        if (note.ReadOnly.Any) throw new ZoteroRefusedException(ZoteroRefusedException.ReadOnly, $"{path} is read-only; its annotations stay.");
        var people = await PeopleAsync(vault, ct);
        if (!work.Blocks.Any(b => b.AddedBy == people.Me)) return Refused(path, path, ZoteroRefusedException.NoAccess, $"You have no annotations in {path}.");
        return await LockedAsync(vault, async () =>
        {
            if (await notes.GetAsync(at, ct) is not { Source.Zotero: { } now } current || current.Version != note.Version) return Changed(path, null);
            var kept = Enumerable.Range(0, now.Blocks.Count).Where(i => now.Blocks[i].AddedBy != people.Me).ToList();
            var blocks = Settled([.. kept.Select(i => now.Blocks[i])], people);
            var next = now with { Blocks = blocks, Home = blocks.Count == 0 ? -1 : HomeOf(blocks, people, Math.Max(kept.IndexOf(now.Home), 0)) };
            return await WriteAsync(path, vault, at, current, next, people, null, $"Annotations removed by {AskedBy(vault)}", time.GetUtcNow().UtcDateTime,
                "your annotations removed", ct);
        }, ct);
    }

    // ----- Proposals

    /// <summary>
    /// Writes a Zotero item an agent's approved proposal holds (ADR 0171, Zotero items design §8), as the source, its history
    /// naming who asked: a new one only while its path is free and the vault hasn't its work yet, a change only onto the
    /// version it was fetched for. Its PDF, which the proposal links but doesn't hold, is fetched now with the approving
    /// person's key, as the agent's was its person's; whether the vault is shared is read again under the lock, and the
    /// source stripped if so. False if the vault changed so that it can't be written; whoever applies the proposal says
    /// so. Zotero switched off, her connection gone or Zotero away throw a 409 that says which.
    /// </summary>
    public async Task<bool> ApplyProposedAsync(VaultAccess vault, SealedProposalNote note, CancellationToken ct)
    {
        var proposed = note.Source?.Zotero ?? throw new ArgumentException("Not a Zotero item's proposal", nameof(note));
        if (!options.Value.Zotero.Enabled) throw NotApplied(ZoteroRefusedException.Off());
        var at = vault.ToCaller(AgentProposals.ParsePath(note.Path));
        var before = note.BaseVersion is null ? null : await notes.GetAsync(at, ct);
        if (note.BaseVersion is not null && before?.Version != note.BaseVersion) return false;

        // Only a PDF the proposal changed is asked for, and only where the note doesn't hold it as Zotero has it now: an
        // add's, or an update's by the home's person; one the item no longer has goes.
        Pdf? pdf = null;
        var homeChanged = before?.Source?.Zotero is not { } stored || !SameJson(stored.HomeItem, proposed.HomeItem);
        if (proposed.PdfPath is null && before?.Source?.Zotero?.PdfPath is not null) pdf = new Pdf(null, null, proposed.PdfLine);
        else if (proposed.PdfPath is not null && homeChanged
                 && !SamePdf(before is null ? null : await notes.GetAttachmentAsync(ZoteroPaths.PdfFor(at), ct), proposed.HomeItem))
        {
            try
            {
                pdf = await PdfAsync(await ConnectAsync(ct), proposed.HomeItem, ct);
            }
            catch (ZoteroRefusedException e)
            {
                throw NotApplied(e);
            }
            catch (ZoteroKeyRejectedException)
            {
                throw NotApplied(new ZoteroRefusedException(ZoteroRefusedException.NotConnected, ZoteroRefusedException.NotConnectedSentence));
            }
            catch (ZoteroUnavailableException e)
            {
                throw new Api.ApiException(StatusCodes.Status409Conflict, e.Message);
            }
        }

        var work = pdf is { Bytes: null } ? Sourced(proposed, proposed.HomeItem, pdf, proposed.Collections, at) : proposed;
        var outcome = await LockedAsync(vault, async () =>
        {
            StoredNote? current = null;
            if (note.BaseVersion is null)
            {
                if (await WorkAsync(vault, proposed.Identity, ct) is not null) return Changed(note.Path, null);
                if (await notes.GetForUpkeepAsync(at, ct) is not null || (await notes.ListNotesUnderAsync(at, ct)).Count > 0
                    || await notes.GetAttachmentAsync(ZoteroPaths.PdfFor(at), ct) is not null)
                {
                    return Changed(note.Path, null);
                }
            }
            else if ((current = await notes.GetAsync(at, ct)) is not { Source.Zotero: not null } || current.Version != note.BaseVersion || current.ReadOnly.Any)
            {
                return Changed(note.Path, null);
            }

            // Only whether it is shared counts of the people here: it is read again in the write.
            var people = new People("", new HashSet<string>(), new HashSet<string>(), true);
            return await WriteAsync(note.Path, vault, at, current, work, people, pdf, note.Message ?? $"{(current is null ? "Added" : "Updated")} by a member",
                time.GetUtcNow().UtcDateTime, "", ct);
        }, ct);
        return outcome.Refusal is null;
    }

    /// <summary>Why an approval can't write the item now, as a 409 with the refusal's own sentence and code: nothing
    /// changed, so "changed just now" would mislead; the proposal waits again.</summary>
    private static Api.ApiException NotApplied(ZoteroRefusedException e) => new(StatusCodes.Status409Conflict, e.Message, code: e.Code);

    /// <summary>Whether the vault has, as it is now, the work a proposed Zotero item's source is of: a proposed new one
    /// can't be added there any more.</summary>
    internal async Task<Func<NoteSource, bool>> HoldsAsync(VaultAccess vault, CancellationToken ct)
    {
        var items = (await WorksAsync(vault, ct, hidden: true)).Select(w => w.Source!.Item).ToHashSet(StringComparer.Ordinal);
        return source => items.Contains(source.Item);
    }

    // ----- State

    /// <summary>The note's state for its reading bar. Rights are read from what her key reaches now; Zotero switched off,
    /// away, or her key gone, she may update nothing, and the rest is answered from the stored note.</summary>
    public async Task<ZoteroState> StateAsync(string path, CancellationToken ct)
    {
        var (vault, at) = await NoteVaultAsync(path, ct);
        if (await notes.GetAsync(at, ct) is not { Source.Zotero: { } work } note) throw NotItem(path);
        var people = await PeopleAsync(vault, ct);
        var blocks = Settled(work.Blocks, people);
        Connection? connection = null;
        if (options.Value.Zotero.Enabled && vault.Protected(!IsAgent).Writable && !note.ReadOnly.Any)
        {
            try
            {
                connection = await ConnectAsync(ct);
            }
            catch (Exception e) when (e is ZoteroRefusedException or ZoteroUnavailableException)
            {
            }
        }

        bool May(ZoteroBlock b) => connection is not null && MayUpdate(b, connection, people);
        var home = HomeOf(blocks, people, work.Home);
        return new ZoteroState(
            home >= 0 ? blocks[home].Heading : null,
            [.. blocks.Select(b => new ZoteroBlockState(b.Heading, b.AddedBy == people.Me, b.Frozen, May(b), b.Library, b.Key))],
            home >= 0 && May(blocks[home]),
            work.PdfPath is null ? null : ZoteroPaths.PdfFor(at).Value,
            ZoteroNote.OpenAddress(work));
    }

    // ----- Relinking

    /// <summary>The PDF links of the vault's works pointed at where each note's PDF is now, after a work's note was copied
    /// into it, or went to the trash and came back, by anyone but the source (<see cref="EncryptedNoteStore.RelinkArticles"/>):
    /// a copy keeps its text as it was, its link the PDF's place in the vault it came from. Only the link changes, as a
    /// link rewrite of the source's own; nothing is composed afresh, so nothing a share took out comes back (a copy into a
    /// shared vault came stripped, <see cref="PrivateStrip.CopyStripped"/>). Nothing is asked of Zotero; nothing if the
    /// caller hasn't the vault open.</summary>
    public async Task RelinkAsync(string vaultId, CancellationToken ct)
    {
        if ((await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Id == vaultId) is not { } vault) return;
        await LockedAsync(vault, async () =>
        {
            var now = time.GetUtcNow().UtcDateTime;
            var batch = new NoteBatch();
            foreach (var work in (await WorksAsync(vault, ct)).Where(w => !w.Hidden && !w.ReadOnly.Any && w.Source!.Zotero!.PdfPath is not null))
            {
                var stored = work.Source!.Zotero!;
                var linked = ZoteroPaths.At(stored, work.Path);
                if (!VaultPath.TryParse("/" + work.Path.Vault + stored.PdfPath, out var was)) continue;
                var (before, after) = (PdfLink(was), PdfLink(ZoteroPaths.PdfFor(work.Path)));
                if (before == after || !work.Content.Contains(before, StringComparison.Ordinal)) continue;
                batch.Replaces.Add((work, NoteMover.Relinked(work, work.Content.Replace(before, after, StringComparison.Ordinal), now) with
                {
                    Source = work.Source with { Zotero = linked },
                }));
            }

            return batch.Replaces.Count == 0 || (await notes.TryCommitAsync(batch, Writer, Source, now, ct)).Count == 0;
        }, ct);
    }

    private static string PdfLink(VaultPath pdf) => $"[PDF]({Kumbu.Core.Links.MarkdownLink.Encode(pdf)})";

    // ----- Writing

    /// <summary>The source's one write of the note at <paramref name="path"/> (a new one when <paramref name="current"/> is
    /// null), its PDF with it in the same batch: stored, replaced, or trashed when <paramref name="pdf"/> has none. A PDF
    /// the vault's storage can't take stays out, its line saying so.</summary>
    private async Task<ZoteroOutcome> WriteAsync(
        string input, VaultAccess vault, VaultPath path, StoredNote? current, ZoteroSource work, People people, Pdf? pdf, string message, DateTime now,
        string line, CancellationToken ct)
    {
        // In a shared vault the private parts stay out of the sealed source as well as the text (§6). Read under the lock, as
        // every write here is made: a share made since the caller first asked counts.
        people = people with { Shared = await PrivateStrip.SharedAsync(db, vault.Id, ct) };
        if (people.Shared) work = PrivateStrip.Strip(work);
        while (true)
        {
            var linked = ZoteroPaths.At(work, path);
            var content = ZoteroNote.Compose(linked, people.Shared);
            var done = current is null ? "added" : "changed";
            if (Encoding.UTF8.GetByteCount(content) > NoteWriter.MaxBytes)
            {
                return new ZoteroOutcome(input, null, $"{ZoteroNote.Name(work.HomeItem)} is longer than a note may be ({NoteWriter.MaxBytes} bytes, 1 MiB); nothing was {done}.");
            }

            var source = new NoteSource(NoteSources.Zotero, current?.Source?.Item ?? work.Identity, NoLanguages, "", NoBodies, Zotero: linked);
            var next = current is null
                ? new StoredNote(path, content, 1, Writer, now, [], Ref: Source, Message: message, CreatedAt: now, Source: source)
                : NoteWriter.Next(current, content, Writer, Source, now, message: message) with { Source = source };
            if (WikipediaArticles.Fitted(current, next) is not { } fitted)
            {
                return new ZoteroOutcome(input, null, $"{ZoteroNote.Name(work.HomeItem)} is more than one note can keep; nothing was {done}.");
            }

            if (Proposing(vault))
            {
                // Sealed as it would be written, in a shared vault stripped already; the PDF is fetched again at the approval.
                var proposed = new SealedProposalNote(vault.ToVault(path).Value, current?.Version, current?.Content, fitted.Content, message, fitted.Source);
                var (id, refusal) = await AgentProposals.ProposeSourceAsync(proposals!, caller, vault, proposed, pending =>
                    // Another add of the agent's took the name meanwhile.
                    current is null && pending.Any(n => n.Path == proposed.Path && n.Source?.Item != source.Item) ? $"{path.Value} changed meanwhile; nothing was proposed. Try again." : null, ct);
                return refusal is not null ? new ZoteroOutcome(input, null, refusal) : new ZoteroOutcome(input, path.Value, null, Line: line, Proposal: id);
            }

            var batch = new NoteBatch();
            if (current is null) batch.Creates.Add(fitted);
            else batch.Replaces.Add((current, fitted));
            try
            {
                // Putting the PDF's bytes is the quota's check: bytes that don't fit are never put. Bytes put before a
                // commit that then fails are referenced by nothing, and the blob sweep releases them (BlobSweep.Grace).
                if (pdf is not null) await AddPdfAsync(batch, vault, path, pdf.Bytes, now, ct);
                if ((await notes.TryCommitAsync(batch, Writer, Source, now, ct)).Count > 0) return Changed(input, null);
            }
            catch (QuotaExceededException) when (pdf?.Bytes is not null)
            {
                // The PDF doesn't fit the vault owner's storage: the one stored stays as it was (the next update asks for
                // the new one again), and an item without one comes without it.
                var kept = current?.Source?.Zotero?.PdfPath;
                var words = kept is null ? OutOfSpace : "PDF unchanged: this vault is out of space";
                pdf = kept is null ? pdf with { Bytes = null, Line = OutOfSpace } : null;
                work = work with { PdfPath = kept, PdfLine = kept is null ? OutOfSpace : null };
                line = line.Replace("PDF stored", words, StringComparison.Ordinal).Replace("PDF added", words, StringComparison.Ordinal).Replace("PDF updated", words, StringComparison.Ordinal);
                continue;
            }

            return new ZoteroOutcome(input, path.Value, null, Line: line);
        }
    }

    /// <summary>The PDF's part of the source's write of the note at <paramref name="note"/>: put and created beside it, or
    /// replaced where its bytes changed, or trashed when the item has none stored any more.</summary>
    private async Task AddPdfAsync(NoteBatch batch, VaultAccess vault, VaultPath note, byte[]? bytes, DateTime now, CancellationToken ct)
    {
        var path = ZoteroPaths.PdfFor(note);
        var current = await notes.GetAttachmentAsync(path, ct);
        if (bytes is null)
        {
            if (current is not null) batch.AttachmentTrashes.Add(current);
            return;
        }

        var version = VersionToken.Of(bytes);
        if (current is not null && current.Current.Version == version) return;
        var (sha1, md5) = FileChecksums.Of(bytes);
        var state = new AttachmentState("application/pdf", bytes.Length, 0, 0, version, await notes.PutBlobAsync(vault.Name, bytes, ct), sha1, md5);
        if (current is null) batch.AttachmentCreates.Add(new StoredAttachment(path, state, 1, Writer, now, [], null, Source, SourceOf: note));
        else batch.AttachmentReplaces.Add((current, AttachmentWriter.Next(current, state, Writer, Source, now) with { SourceOf = note }));
    }

    /// <summary>The work with the home's item, collections and PDF from <paramref name="item"/>; the PDF's link is set from
    /// <paramref name="path"/> when it is stored, its line otherwise.</summary>
    private static ZoteroSource Sourced(ZoteroSource work, ZoteroItem item, Pdf pdf, IReadOnlyList<string>? collections, VaultPath path) =>
        ZoteroPaths.At(work with
        {
            HomeItem = item, Collections = collections, Address = item.Address,
            PdfPath = pdf.Bytes is null ? null : ZoteroPaths.PdfFor(path).Value, PdfLine = pdf.Bytes is null ? pdf.Line : null,
        }, path);

    // ----- Asking Zotero

    /// <summary>Her connection, opened as the caller opens it, and what her key reaches now.</summary>
    private async Task<Connection> ConnectAsync(CancellationToken ct)
    {
        if (await keys.ForCallerAsync(caller, ct) is not { } apiKey)
        {
            throw new ZoteroRefusedException(ZoteroRefusedException.NotConnected, ZoteroRefusedException.NotConnectedSentence);
        }

        try
        {
            return new Connection(apiKey, await LimitedAsync(() => zotero.KeyAsync(apiKey, ct)));
        }
        catch (ZoteroKeyRejectedException)
        {
            throw new ZoteroRefusedException(ZoteroRefusedException.NotConnected, ZoteroRefusedException.NotConnectedSentence);
        }
    }

    /// <summary>The first PDF attachment of the item stored in Zotero (<c>imported_file</c> or <c>imported_url</c>), fetched
    /// within the attachment cap; none, too large, or not a PDF after all, its line instead.</summary>
    private async Task<Pdf> PdfAsync(Connection connection, ZoteroItem item, CancellationToken ct)
    {
        if (PdfOf(item) is not { } attachment)
        {
            // A PDF that is a file on her own disk (linked, not in Zotero's storage) can't be fetched.
            return item.Children.FirstOrDefault(c => IsPdf(c) && Text(c, "linkMode") == "linked_file") is { } linked
                ? new Pdf(linked, null, ZoteroNote.NoPdfLine)
                : new Pdf(null, null, null);
        }

        var file = await LimitedAsync(() => zotero.FileAsync(connection.ApiKey, item.Library, attachment.Key, AttachmentFormat.MaxBytes, ct));
        if (file.TooLarge) return new Pdf(attachment, null, ZoteroNote.PdfLeftOutLine(item));
        return file.Bytes is { } bytes && bytes.AsSpan().StartsWith("%PDF-"u8) ? new Pdf(attachment, bytes, null) : new Pdf(attachment, null, ZoteroNote.NoPdfLine);
    }

    private static ZoteroChild? PdfOf(ZoteroItem item) =>
        item.Children.FirstOrDefault(c => IsPdf(c) && Text(c, "linkMode") is "imported_file" or "imported_url");

    private static bool IsPdf(ZoteroChild child) => child.ItemType == "attachment" && Text(child, "contentType") == "application/pdf";

    /// <summary>Whether the PDF stored beside the note is the file the item's attachment has in Zotero, by Zotero's MD5
    /// checksum against the stored bytes': so a PDF kept when a new one didn't fit is asked for again. A PDF that wasn't
    /// stored, or an attachment without a checksum, is asked for again.</summary>
    private static bool SamePdf(StoredAttachment? stored, ZoteroItem item) =>
        stored?.Current.Md5 is { } md5 && PdfOf(item) is { } now && string.Equals(Text(now, "md5"), md5, StringComparison.OrdinalIgnoreCase);

    /// <summary>The names of the item's collections, which become its tags; null when it lies in none.</summary>
    private async Task<IReadOnlyList<string>?> CollectionNamesAsync(Connection connection, ZoteroItem item, CancellationToken ct)
    {
        if (!item.Data.TryGetValue("collections", out var list) || list.ValueKind != JsonValueKind.Array) return null;
        var wanted = list.EnumerateArray().Where(c => c.ValueKind == JsonValueKind.String).Select(c => c.GetString()!).ToList();
        if (wanted.Count == 0) return null;
        var all = await LimitedAsync(() => zotero.CollectionsAsync(connection.ApiKey, item.Library, ct));
        return [.. wanted.Select(k => all.FirstOrDefault(c => c.Key == k)?.Name).OfType<string>()];
    }

    /// <summary>Her block of the item: its annotations and notes, those tagged private named, under her name, or the
    /// group's for a group library.</summary>
    private ZoteroBlock Block(ZoteroItem item, Connection connection, People people)
    {
        var heading = Group(item.Library)
            ? connection.Info.Groups.FirstOrDefault(g => g.Ref == item.Library)?.Name ?? item.Library
            : caller.User is { } user ? (user.Display.Length > 0 ? user.Display : user.Username) : "Zotero";
        return new ZoteroBlock(
            item.Library, item.Key, heading, people.Me, item.Version,
            [.. item.Children.Where(c => c.ItemType == "annotation")], [.. item.Children.Where(c => c.ItemType == "note")], PrivateKeys(item), false,
            Date: ZoteroWork.Text(item.Data, "date"), Publisher: ZoteroWork.Text(item.Data, "publisher"));
    }

    /// <summary>The keys of the item's annotations and notes tagged <c>private</c>, in any case (§6): checked here, as
    /// Zotero's tag filter doesn't reach annotations.</summary>
    private static List<string> PrivateKeys(ZoteroItem item) =>
        [.. item.Children.Where(c => c.ItemType is "annotation" or "note" && Tagged(c)).Select(c => c.Key)];

    internal static bool Tagged(ZoteroChild child) =>
        child.Data.TryGetValue("tags", out var tags) && tags.ValueKind == JsonValueKind.Array
        && tags.EnumerateArray().Any(t => t.ValueKind == JsonValueKind.Object && t.TryGetProperty("tag", out var v) && v.ValueKind == JsonValueKind.String
            && string.Equals(v.GetString(), "private", StringComparison.OrdinalIgnoreCase));

    private static string? Text(ZoteroChild child, string name) =>
        child.Data.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    /// <summary>The library item an input names in her libraries, or null when it names none (or none her key reaches): a
    /// DOI is looked for in her own library, then in her groups'.</summary>
    private async Task<(string Library, string Key)?> ResolveAsync(string input, Connection connection, CancellationToken ct)
    {
        var text = input.Trim();
        (string Library, string Key)? named = null;
        if (KeyPattern().IsMatch(text)) named = (connection.Own, text);
        else if (LibraryKeyPattern().Match(text) is { Success: true } lk) named = (lk.Groups["library"].Value, lk.Groups["key"].Value);
        else if (SelectPattern().Match(text) is { Success: true } select)
        {
            named = (select.Groups["group"].Success ? $"groups/{select.Groups["group"].Value}" : connection.Own, select.Groups["key"].Value);
        }
        else if (Uri.TryCreate(text, UriKind.Absolute, out var url) && url.Scheme is "https" or "http"
                 && (url.IdnHost.Equals("zotero.org", StringComparison.OrdinalIgnoreCase) || url.IdnHost.Equals("www.zotero.org", StringComparison.OrdinalIgnoreCase)))
        {
            var segments = url.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.UnescapeDataString).ToList();
            var items = segments.IndexOf("items");
            if (items < 1 || segments.Skip(items + 1).LastOrDefault(KeyPattern().IsMatch) is not { } key) return null;
            if (segments[0] == "groups") named = segments.Count > 1 && GroupId().IsMatch(segments[1]) ? ($"groups/{segments[1]}", key) : null;
            else named = string.Equals(segments[0], connection.Info.Username, StringComparison.OrdinalIgnoreCase) ? (connection.Own, key) : null;
        }
        else if (ZoteroIdentity.Doi(text) is { } doi)
        {
            var libraries = (connection.Info.Library ? [connection.Own] : Array.Empty<string>()).Concat(connection.Info.Groups.Select(g => g.Ref));
            foreach (var library in libraries)
            {
                if (await LimitedAsync(() => zotero.FindAsync(connection.ApiKey, library, doi, ct)) is { } hit) return (hit.Library, hit.Key);
            }
        }

        return named is { } n && connection.Reaches(n.Library) ? n : null;
    }

    /// <summary>The identity a hit's work has (<see cref="ZoteroWork.Identity"/>), from what the list shows.</summary>
    private static string Identity(ZoteroHit hit) =>
        hit.Doi is { } doi ? $"zotero:doi:{doi}" : hit.Isbn is { } isbn ? $"zotero:isbn:{isbn}" : $"zotero:item:{hit.Library}/{hit.Key}";

    // ----- Rights and the home

    private static bool Group(string library) => library.StartsWith("groups/", StringComparison.Ordinal);

    /// <summary>Whether her key, as it is now, may update the block (§5): her own library's block while it is hers, a
    /// group's while her key reaches the group; never the personal block of someone who left.</summary>
    private static bool MayUpdate(ZoteroBlock block, Connection connection, People people) =>
        !block.Frozen && (Group(block.Library)
            ? connection.Info.Groups.Any(g => g.Ref == block.Library)
            : block.AddedBy == people.Me && block.Library == connection.Own && connection.Info.Library);

    /// <summary>The blocks with <see cref="ZoteroBlock.Frozen"/> as the vault's people are now: a personal library's
    /// block whose person left stays as it was, and nobody updates it. A group's block is the group's: any member whose
    /// key reaches the group updates it, whoever brought it.</summary>
    private static List<ZoteroBlock> Settled(IReadOnlyList<ZoteroBlock> blocks, People people) =>
        [.. blocks.Select(b => b with { Frozen = !Group(b.Library) && !people.Members.Contains(b.AddedBy) })];

    /// <summary>The home (§4): the earliest block whose item the last update found and whose person is a member with a
    /// Zotero connection, or that is a group's; when none is, the one it was; -1 for a note without blocks.</summary>
    private static int HomeOf(IReadOnlyList<ZoteroBlock> blocks, People people, int current)
    {
        for (var i = 0; i < blocks.Count; i++)
        {
            var b = blocks[i];
            if (!b.Gone && (Group(b.Library) || (people.Members.Contains(b.AddedBy) && people.Connected.Contains(b.AddedBy)))) return i;
        }

        return blocks.Count == 0 ? -1 : Math.Clamp(current, 0, blocks.Count - 1);
    }

    private static ZoteroBlock? HomeBlock(ZoteroSource work) => work.Home >= 0 && work.Home < work.Blocks.Count ? work.Blocks[work.Home] : null;

    /// <summary>The vault's people, each by the person a block names: the owner as <see cref="OwnerPerson"/>, a member
    /// by her sessions' writer id in the vault, as a shared vault names a writer (no account id is stored there).</summary>
    private async Task<People> PeopleAsync(VaultAccess vault, CancellationToken ct)
    {
        var me = vault.Membership is null ? OwnerPerson
            : PersonOf(vault, vault.Membership) ?? throw new InvalidOperationException("A member without a writer id");
        var accounts = await AccountsAsync(db, vault, caller.User?.Id, ct);
        var ids = accounts.Values.ToList();
        var connected = (await Users.Find(u => ids.Contains(u.Id) && u.Zotero != null).Project(u => u.Id).ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);
        return new People(
            me, accounts.Keys.ToHashSet(StringComparer.Ordinal), accounts.Where(a => connected.Contains(a.Value)).Select(a => a.Key).ToHashSet(StringComparer.Ordinal),
            await PrivateStrip.SharedAsync(db, vault.Id, ct));
    }

    /// <summary>The account behind each person of the vault a block can name: its owner (<see cref="OwnerPerson"/>) and
    /// its active members, by their writer ids there.</summary>
    private static async Task<Dictionary<string, string>> AccountsAsync(IMongoDatabase db, VaultAccess vault, string? me, CancellationToken ct)
    {
        var owner = vault.Membership?.Owner ?? vault.Vault.Owner ?? me ?? "";
        var memberships = await db.GetCollection<MembershipDocument>(Sharing.Memberships.CollectionName).Find(m => m.Vault == vault.Id).ToListAsync(ct);
        var accounts = new Dictionary<string, string>(StringComparer.Ordinal) { [OwnerPerson] = owner };
        foreach (var m in memberships.Where(m => m.Status == MembershipStatus.Active && m.Member is not null))
        {
            if (PersonOf(vault, m) is { } person) accounts[person] = m.Member!;
        }

        return accounts;
    }

    /// <summary>What a block of a copy names when its person isn't one of the vault's it was copied into: nobody there,
    /// so the block stays as it was, as a leaver's does.</summary>
    internal const string NoPerson = "none";

    /// <summary>
    /// The work's blocks as a copy from <paramref name="origin"/> into <paramref name="target"/> holds them (Zotero items
    /// design §4: who may update there follows §5 by membership in the target vault): each names its person in the
    /// target's terms, her writer id there or <see cref="OwnerPerson"/> when she is one of its people, else
    /// <see cref="NoPerson"/>, frozen. A block names a person of its own vault only, so a copy taken as it is would give
    /// the target's owner the origin owner's block and freeze a member's own.
    /// </summary>
    internal static async Task<Func<ZoteroSource, ZoteroSource>> CopyTermsAsync(IMongoDatabase db, VaultAccess origin, VaultAccess target, CancellationToken ct)
    {
        var from = await AccountsAsync(db, origin, null, ct);
        var to = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (person, account) in await AccountsAsync(db, target, null, ct)) to.TryAdd(account, person);
        return work => work with
        {
            Blocks =
            [
                .. work.Blocks.Select(b => from.TryGetValue(b.AddedBy, out var account) && account.Length > 0 && to.TryGetValue(account, out var person)
                    ? b with { AddedBy = person }
                    : b with { AddedBy = NoPerson, Frozen = !Group(b.Library) }),
            ],
        };
    }

    /// <summary>The member's sessions' writer id in the vault; null when her writer ids don't open.</summary>
    private static string? PersonOf(VaultAccess vault, MembershipDocument membership)
    {
        try
        {
            var writerIds = JsonSerializer.Deserialize<Dictionary<string, string>>(vault.Vault.OpenForMembership(
                Sharing.Memberships.WriterIdsPurpose, membership.WriterIds, $"membership-writer-ids:{membership.Vault}:{membership.Id}"))!;
            return writerIds.FirstOrDefault(w => w.Value == Sharing.Memberships.SessionWriter).Key;
        }
        catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or JsonException)
        {
            return null;
        }
    }

    // ----- Outcome lines

    private static string PdfWords(Pdf pdf, ZoteroSource? before) =>
        pdf.Attachment is null ? "no PDF"
        : pdf.Bytes is null ? (pdf.Line == ZoteroNote.NoPdfLine ? "no PDF in Zotero's storage" : "PDF left out: larger than 15 MB")
        : before is null ? "PDF stored"
        : before.PdfPath is null ? "PDF added"
        : "PDF updated";

    /// <summary>"your annotations 3 → 4 (2 private left out)": the annotations the note shows of the block, before and
    /// now, its notes where their number changed, and in a shared vault the private ones left out.</summary>
    private static string BlockWords(ZoteroBlock now, ZoteroBlock? before, People people)
    {
        var shared = people.Shared;
        int Shown(IReadOnlyList<ZoteroChild> children, ZoteroBlock block) => children.Count(c => !shared || !block.PrivateKeys.Contains(c.Key));
        var whose = Group(now.Library) ? $"{now.Heading}'s" : now.AddedBy == people.Me ? "your" : $"{now.Heading}'s";
        var annotations = Shown(now.Annotations, now);
        var words = before is null ? $"{whose} annotations {annotations}" : $"{whose} annotations {Shown(before.Annotations, before)} → {annotations}";
        if (before is not null && Shown(before.Notes, before) != Shown(now.Notes, now)) words += $", {whose} notes {Shown(before.Notes, before)} → {Shown(now.Notes, now)}";
        var left = shared ? now.PrivateKeys.Count : 0;
        return left > 0 ? $"{words} ({left} private left out)" : words;
    }

    private static string Joined(params string[] parts) => string.Join(", ", parts);

    private static bool SameJson<T>(T a, T b) => JsonSerializer.Serialize(a) == JsonSerializer.Serialize(b);

    // ----- Where: the vault of a folder or a note

    private async Task<(VaultAccess Vault, VaultPath At)?> LocateAsync(string path, CancellationToken ct) =>
        VaultPath.TryParse(path, out var at) && !at.IsRoot && (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == at.Vault) is { } vault
            ? (vault, at)
            : null;

    /// <summary>A folder, or the top, of a vault she has; never a note, nor a skills location.</summary>
    private async Task<(VaultAccess Vault, VaultPath At)> FolderAsync(string folder, CancellationToken ct)
    {
        if (await LocateAsync(folder, ct) is not { } found)
        {
            throw new ZoteroRefusedException(ZoteroRefusedException.NotFolder, $"{folder} isn't a folder of a vault you have.");
        }

        RequireNoDrive(found.Vault);

        if (await notes.GetForUpkeepAsync(found.At, ct) is not null)
        {
            throw new ZoteroRefusedException(ZoteroRefusedException.NotFolder, $"{found.At.Value} is a note, not a folder; Zotero items are added to a folder.");
        }

        if (SkillPaths.LocationOf(found.At, await notes.SkillsVaultAsync(ct)) is not null)
        {
            throw new ZoteroRefusedException(ZoteroRefusedException.NotForSkills, Refusals.ArticleInSkills);
        }

        return found;
    }

    private async Task<(VaultAccess Vault, VaultPath At)> NoteVaultAsync(string path, CancellationToken ct)
    {
        var found = await LocateAsync(path, ct) ?? throw NotItem(path);
        RequireNoDrive(found.Vault);
        return found;
    }

    /// <summary>A drive holds no Zotero items and takes none (the WebDAV drives design §6.2): refused before anything of it
    /// is read, as each of its files would be read live from its server.</summary>
    private static void RequireNoDrive(VaultAccess vault)
    {
        if (vault.Vault.Kind == VaultKinds.WebDav)
            throw new ZoteroRefusedException(Refusals.DriveReadOnly, $"Nothing was changed: {Refusals.DriveIsReadOnly(vault.Name)}");
    }

    /// <summary>The first free note path in <paramref name="folder"/> for the item's name, then numbered, and none
    /// <paramref name="taken"/> by a proposed note; its PDF's place free too.</summary>
    private async Task<VaultPath?> FreePathAsync(VaultPath folder, string name, IReadOnlySet<VaultPath> taken, CancellationToken ct)
    {
        foreach (var candidate in Enumerable.Range(1, MaxNames).Select(n => n == 1 ? name : ArticleNote.FileName($"{name} ({n})")))
        {
            var path = folder.Child(candidate + ".md");
            if (NoteNames.Problem(path) is null && !taken.Contains(path) && await notes.GetForUpkeepAsync(path, ct) is null && (await notes.ListNotesUnderAsync(path, ct)).Count == 0
                && await notes.GetAttachmentAsync(ZoteroPaths.PdfFor(path), ct) is null)
            {
                return path;
            }
        }

        return null;
    }

    /// <summary>The works' notes of the vault, those hidden from an agent too (read as upkeep, marked hidden): one work, one note.</summary>
    private async Task<List<StoredNote>> WorksAsync(VaultAccess vault, CancellationToken ct, bool hidden = false)
    {
        // A drive's files would each be read live from its server, and none is a work's note.
        if (vault.Vault.Kind == VaultKinds.WebDav) return [];
        var root = VaultPath.Root.Child(vault.Name);
        var works = new List<StoredNote>();
        foreach (var path in await notes.ListNotesUnderAsync(root, ct))
        {
            if (await notes.GetAsync(path, ct) is { Source: { Type: NoteSources.Zotero, Zotero: not null } } work) works.Add(work);
        }

        if (!hidden) return works;
        foreach (var path in await notes.HiddenAsync(root, ct))
        {
            if (await notes.GetForUpkeepAsync(path, ct) is { Source: { Type: NoteSources.Zotero, Zotero: not null } } work) works.Add(work);
        }

        return works;
    }

    private async Task<StoredNote?> WorkAsync(VaultAccess vault, string identity, CancellationToken ct) =>
        (await WorksAsync(vault, ct, hidden: true)).FirstOrDefault(w => w.Source!.Item == identity);

    private void RequireOffered()
    {
        if (!options.Value.Zotero.Enabled) throw ZoteroRefusedException.Off();
    }

    /// <summary>A vault she may not write, or one made read-only, refuses before anything is asked of Zotero; with
    /// <paramref name="proposable"/>, an agent's change that would wait for approval passes (<see cref="Proposing"/>),
    /// bound by the vault's read-only mark still.</summary>
    private void RequireWritable(VaultAccess vault, bool proposable = false)
    {
        if ((proposable && Proposing(vault) ? vault with { ReadOnlyCode = null } : vault).Protected(!IsAgent).Writable) return;
        throw new ZoteroRefusedException(ZoteroRefusedException.ReadOnly, $"Nothing was changed: {Sentence(vault)}.");
    }

    /// <summary>Whether an agent's change in the vault waits for its person's approval (ADR 0171), as a note's write does:
    /// a shared vault whose people she doesn't trust.</summary>
    private bool Proposing(VaultAccess vault) => caller.IsAgent && vault.ReadOnlyCode == Refusals.NeedsApproval;

    /// <summary>Where the agent's proposal holds the work already with the library item's block, as the caller sees it.</summary>
    private static string? AlreadyProposed(VaultAccess vault, IReadOnlyList<SealedProposalNote> pending, string identity, string library, string key) =>
        pending.FirstOrDefault(n => n.Source is { Type: NoteSources.Zotero, Zotero: { } work } source && source.Item == identity
                                    && work.Blocks.Any(b => b.Library == library && b.Key == key)) is { } note
            ? vault.ToCaller(AgentProposals.ParsePath(note.Path)).Value
            : null;

    private string Sentence(VaultAccess vault)
    {
        var access = vault.Protected(!IsAgent);
        return VaultAccess.ReadOnlySentence(access.ReadOnlyCode ?? "", access.Name, access.ProtectedBy);
    }

    /// <summary>Who asked for a write of the source, as its history names them: the caller in her own vault, "a member" in
    /// a shared one, where nothing names her.</summary>
    private string AskedBy(VaultAccess vault) => vault.Membership is null ? caller.Writer : "a member";

    private static ZoteroRefusedException NotItem(string path) => new(ZoteroRefusedException.NotItem, $"{path} isn't a Zotero item.");

    private static ZoteroRefusedException NotALibrary() => new(ZoteroRefusedException.NotInLibrary, "That isn't a library your Zotero key reaches.");

    private static ZoteroOutcome Refused(string input, string? path, string code, string sentence) => new(input, path, sentence, Code: code);

    private static ZoteroOutcome Changed(string input, string? path) =>
        Refused(input, path, ZoteroRefusedException.Changed, $"{path ?? input} changed meanwhile; nothing was written. Try again.");

    // ----- One at a time

    /// <summary>One outcome for each of <paramref name="items"/>, in order: a failure of one is its outcome alone, and once
    /// Zotero asked us to wait, or an agent reached its limit, the rest aren't asked for but told the same.</summary>
    private static async Task<IReadOnlyList<ZoteroOutcome>> EachAsync<T>(IReadOnlyList<T> items, Func<T, string> name, Func<T, Task<ZoteroOutcome>> one)
    {
        var outcomes = new List<ZoteroOutcome>();
        ZoteroOutcome? stopped = null;
        foreach (var item in items)
        {
            if (stopped is not null)
            {
                outcomes.Add(stopped with { Input = name(item) });
                continue;
            }

            try
            {
                outcomes.Add(await one(item));
            }
            catch (ZoteroUnavailableException e) when (e.RetryAfter is not null)
            {
                outcomes.Add(stopped = new ZoteroOutcome(name(item), null, e.Message));
            }
            catch (ZoteroRefusedException e) when (e.Code == ZoteroRefusedException.RateLimited)
            {
                outcomes.Add(stopped = new ZoteroOutcome(name(item), null, e.Message, Code: e.Code));
            }
            catch (ZoteroKeyRejectedException)
            {
                outcomes.Add(stopped = Refused(name(item), null, ZoteroRefusedException.NotConnected, ZoteroRefusedException.NotConnectedSentence));
            }
            catch (Exception e) when (e is ZoteroUnavailableException or VaultReadOnlyException)
            {
                outcomes.Add(new ZoteroOutcome(name(item), null, e.Message));
            }
        }

        return outcomes;
    }

    /// <summary>For tests: whether the vault's write lock is held now.</summary>
    internal static bool Held(string vaultId) => Writing.TryGetValue(vaultId, out var gate) && gate.CurrentCount == 0;

    internal static async Task<T> LockedAsync<T>(VaultAccess vault, Func<Task<T>> write, CancellationToken ct)
    {
        var gate = Writing.GetOrAdd(vault.Id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            return await write();
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>A call to Zotero, counted against the person's limits of external notes: her agents', each request one
    /// count, or her sessions', one count for all that a request of hers to this server asks of Zotero (<see cref="_counted"/>).</summary>
    private async Task<T> LimitedAsync<T>(Func<Task<T>> call)
    {
        if (caller.User is not { } user) return await call();
        if (IsAgent) return await LimitedAsync(limits, user.Id, call);
        var first = Interlocked.Exchange(ref _counted, 1) == 0;
        try
        {
            return await LimitedAsync(sessionLimits, user.Id, call, first ? 1 : 0);
        }
        catch (ZoteroRefusedException e) when (first && e.Code == ZoteroRefusedException.RateLimited)
        {
            _counted = 0;
            throw;
        }
    }

    /// <summary>A call to Zotero for the person <paramref name="userId"/>, within <paramref name="limits"/>: one of the
    /// calls she may have running at once, counted <paramref name="requests"/> (0: counted already, with an earlier call of
    /// the same request of hers), or, without it, each request it sends one count (<see cref="ZoteroClient.Charge"/>), as
    /// many as Zotero's answers lead it to. Beyond them nothing more is asked: the refusal says <c>rate_limited</c>.</summary>
    internal static async Task<T> LimitedAsync<T>(FetchLimits limits, string userId, Func<Task<T>> call, int? requests = null)
    {
        if (limits.TryEnter(userId, requests ?? 0, counted: requests == 0) is { } busy) throw new ZoteroRefusedException(ZoteroRefusedException.RateLimited, Sentence(busy));
        ZoteroClient.Charge.Value = requests is null ? () => limits.TryCount(userId) is { } refused ? Sentence(refused) : null : null;
        try
        {
            return await call();
        }
        finally
        {
            limits.Leave(userId);
        }

        static string Sentence(string reason) => char.ToUpperInvariant(reason[0]) + reason[1..] + ".";
    }

    [GeneratedRegex(@"^[A-Z0-9]{8}\z")]
    private static partial Regex KeyPattern();

    [GeneratedRegex(@"^[1-9][0-9]{0,15}\z")]
    private static partial Regex GroupId();

    [GeneratedRegex(@"^(users|groups)/[1-9][0-9]{0,15}\z")]
    private static partial Regex LibraryPattern();

    [GeneratedRegex(@"^(?<library>(users|groups)/[1-9][0-9]{0,15})/(items/)?(?<key>[A-Z0-9]{8})\z")]
    private static partial Regex LibraryKeyPattern();

    [GeneratedRegex(@"^zotero://select/(library|groups/(?<group>[1-9][0-9]{0,15}))/items/(?<key>[A-Z0-9]{8})\z")]
    private static partial Regex SelectPattern();
}
