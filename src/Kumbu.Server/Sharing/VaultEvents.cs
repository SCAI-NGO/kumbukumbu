// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Publishing;
using Kumbu.Server.Vaults;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Sharing;

/// <summary>
/// What happened to a shared vault and its memberships, for the owner's and the members' activity (collab design §8.3):
/// plain event documents (collection <c>vault_events</c>) holding ids, a kind, a time and at most a role or a date,
/// of a re-keying the ids of the credentials and memberships it ended, and of a publication its entry in the vault's
/// sealed publishing log, never a name, a path or a text. The text is built
/// when it is read, names resolved per viewer (<see cref="TextFor"/>). The events of a membership are its owner's and
/// its member's; those without one (<see cref="IsVaultWide"/>) are the vault's, for every member. Deleted with the
/// vault (<see cref="VaultCatalog.DeleteVaultsAsync"/>) and with a member's account, as her memberships are.
/// </summary>
public static class VaultEvents
{
    internal const string CollectionName = "vault_events";

    // The owner's: what her invitations did.
    public const string InvitationCreated = "invitation-created";
    public const string InvitationWithdrawn = "invitation-withdrawn";
    public const string InvitationDeclined = "invitation-declined";
    public const string InvitationExpired = "invitation-expired";
    public const string InvitationAccepted = "invitation-accepted";
    public const string InvitationConfirmed = "invitation-confirmed";

    /// <summary>A member's export of the vault (owner's); recorded by the export routes (task 3.14).</summary>
    public const string MemberExport = "member-export";

    // The owner's and the member's.
    public const string MembershipRevoked = "membership-revoked";
    public const string MembershipLeft = "membership-left";

    /// <summary>The owner changed a member's role; <see cref="VaultEventDocument.Role"/> is the new one.</summary>
    public const string RoleChanged = "role-changed";

    // The vault's, for every member: no membership.
    public const string ProviderChanged = "provider-changed";

    /// <summary>The owner renamed her vault (rename spec §1.4): hers alone, as members keep their alias. No name is stored.</summary>
    public const string VaultRenamed = "vault-renamed";

    /// <summary>A re-keying of the shared vault finished; members' credentials on it were revoked (collab design §7.1);
    /// <see cref="VaultEventDocument.Credentials"/> are those that lost it, for their notices, and
    /// <see cref="VaultEventDocument.EndedMembers"/> the memberships they were of.</summary>
    public const string RekeyFinished = "rekey-finished";

    /// <summary>The owner deleted her account and the vault is closing; <see cref="VaultEventDocument.Until"/> is when it
    /// goes (task 3.17).</summary>
    public const string ClosingStarted = "closing-started";

    /// <summary>The owner's account was deactivated: read-only for members (task 3.15).</summary>
    public const string OwnerInactive = "owner-inactive";

    /// <summary>The owner's alone (publish spec §3.10, §3.11): a publish, an update, a withdrawal.
    /// <see cref="VaultEventDocument.Entry"/> is its entry in the vault's sealed publishing log, which holds the note
    /// and who; members see none of them.</summary>
    public const string NotePublished = "note-published";
    public const string PublicationUpdated = "publication-updated";
    public const string PublicationWithdrawn = "publication-withdrawn";

    /// <summary>The owner's alone, as the three above: a WebDAV share tried to remove a published note, which it never
    /// may, and the note stayed (WebDAV design §3.6 case 6). Its entry names the note and the share.</summary>
    public const string PublishedNoteKept = "published-note-kept";

    /// <summary>The owner's alone (WebDAV design §3.11): she deleted entries of the trash for good, all of them or one;
    /// <see cref="VaultEventDocument.Count"/> is how many.</summary>
    public const string TrashEmptied = "trash-emptied";

    /// <summary>The kinds a member sees of her own membership; the owner sees every kind.</summary>
    private static readonly HashSet<string> MemberKinds = [MembershipRevoked, MembershipLeft, RoleChanged];

    private static readonly HashSet<string> VaultWide = [ProviderChanged, RekeyFinished, ClosingStarted, OwnerInactive];

    /// <summary>The kinds of her own vaults' events an owner's access history shows (UX package spec §11.6): who came in,
    /// whose role changed, who was removed or left. Not the invitations she made, withdrew or declined, which gave nobody
    /// access, nor the vault's other events, which are its activity's.</summary>
    private static readonly HashSet<string> OwnerAccessKinds = [InvitationAccepted, InvitationConfirmed, RoleChanged, MembershipRevoked, MembershipLeft];

    /// <summary>Whether events of <paramref name="kind"/> belong to the vault rather than to one membership.</summary>
    public static bool IsVaultWide(string kind) => VaultWide.Contains(kind);

    internal static IMongoCollection<VaultEventDocument> Docs(IMongoDatabase db) => db.GetCollection<VaultEventDocument>(CollectionName);

    /// <summary>One event, inside the caller's transaction, so it commits with the change it records or not at all.
    /// <paramref name="membershipId"/> is null for a vault-wide one.</summary>
    internal static Task RecordAsync(
        IMongoDatabase db, IClientSessionHandle session, string vaultId, string kind, string? membershipId, DateTime at, string? role, CancellationToken ct,
        DateTime? until = null, IReadOnlyCollection<string>? credentials = null, IReadOnlyCollection<string>? endedMembers = null, string? entry = null,
        int? count = null)
    {
        var e = New(vaultId, kind, membershipId, at, role, until);
        e.Entry = entry;
        e.Count = count;
        if (credentials is { Count: > 0 }) e.Credentials = [.. credentials];
        if (endedMembers is not null) e.EndedMembers = [.. endedMembers];
        return Docs(db).InsertOneAsync(session, e, cancellationToken: ct);
    }

    /// <summary>One event on its own, for what isn't a transaction of the sharing's: an export, a provider change.</summary>
    internal static Task RecordAsync(IMongoDatabase db, string vaultId, string kind, string? membershipId, DateTime at, CancellationToken ct) =>
        Docs(db).InsertOneAsync(New(vaultId, kind, membershipId, at, null, null), cancellationToken: ct);

    private static VaultEventDocument New(string vaultId, string kind, string? membershipId, DateTime at, string? role, DateTime? until) =>
        new() { Vault = vaultId, Kind = kind, Membership = membershipId, At = at, Role = role, Until = until };

    /// <summary>Inside a vault deletion or a member's account deletion: the events of these vaults, or of these memberships.</summary>
    internal static Task DeleteAsync(IMongoDatabase db, IClientSessionHandle session, IReadOnlyCollection<string>? vaultIds, IReadOnlyCollection<string>? membershipIds, CancellationToken ct)
    {
        var f = Builders<VaultEventDocument>.Filter;
        var which = vaultIds is not null ? f.In(e => e.Vault, vaultIds) : f.In(e => e.Membership, membershipIds ?? []);
        return Docs(db).DeleteManyAsync(session, which, cancellationToken: ct);
    }

    internal static Task EnsureIndexAsync(IMongoDatabase db, CancellationToken ct) =>
        Docs(db).Indexes.CreateManyAsync(
            [
                new CreateIndexModel<VaultEventDocument>(Builders<VaultEventDocument>.IndexKeys.Ascending(e => e.Vault).Ascending(e => e.Membership).Descending(e => e.At)),
                // The notices look up a credential's finished re-keyings at each tool call (Mcp.Notices).
                new CreateIndexModel<VaultEventDocument>(Builders<VaultEventDocument>.IndexKeys.Ascending(e => e.Credentials), new CreateIndexOptions { Sparse = true }),
            ],
            ct);

    /// <summary>
    /// The events <paramref name="memberId"/> sees of <paramref name="vaultId"/>: only those of her own memberships of
    /// it that are a member's to see (never another member's), and the vault's own since she joined, newest first.
    /// </summary>
    internal static async Task<IReadOnlyList<VaultEventDocument>> OfMemberAsync(IMongoDatabase db, string vaultId, string memberId, CancellationToken ct)
    {
        var mine = await db.GetCollection<MembershipDocument>(Memberships.CollectionName)
            .Find(m => m.Vault == vaultId && m.Member == memberId).Project(m => new { m.Id, m.Status, m.AcceptedAt, m.CreatedAt }).ToListAsync(ct);
        var f = Builders<VaultEventDocument>.Filter;
        var own = f.In(e => e.Membership, mine.Select(m => m.Id)) & f.In(e => e.Kind, MemberKinds);
        // The vault's own only since she joined: one from before would tell her it was shared before her.
        var joined = mine.Where(m => m.Status == MembershipStatus.Active).Select(m => m.AcceptedAt ?? m.CreatedAt).DefaultIfEmpty(DateTime.MaxValue).Min();
        var vaultWide = f.Eq(e => e.Membership, null) & f.In(e => e.Kind, VaultWide) & f.Gte(e => e.At, joined);
        return await Docs(db).Find(f.Eq(e => e.Vault, vaultId) & (own | vaultWide)).SortByDescending(e => e.At).ToListAsync(ct);
    }

    /// <summary>Every event of the vault, for its owner, newest first; of one instant, the later recorded first.</summary>
    internal static async Task<IReadOnlyList<VaultEventDocument>> OfOwnerAsync(IMongoDatabase db, string vaultId, CancellationToken ct) =>
        await Docs(db).Find(e => e.Vault == vaultId).SortByDescending(e => e.At).ThenByDescending(e => e.Id).ToListAsync(ct);

    /// <summary>
    /// The events of <paramref name="access"/>'s vault its caller sees, with their texts, newest first: the owner all of
    /// them, a member hers and the vault's (<see cref="OfMemberAsync"/>).
    /// </summary>
    internal static async Task<IReadOnlyList<(VaultEventDocument Event, string Text)>> ForAsync(
        IMongoDatabase db, VaultAccess access, string? viewerId, Func<string, CancellationToken, Task<string?>> displayName, CancellationToken ct)
    {
        IReadOnlyList<VaultEventDocument> events;
        if (access.Membership is { } membership)
        {
            if (viewerId is null) return [];
            events = await OfMemberAsync(db, access.Id, viewerId, ct);
        }
        else if (access.IsOwner) events = await OfOwnerAsync(db, access.Id, ct);
        else return [];

        var texts = new EventTexts(db, access, displayName);
        var result = new List<(VaultEventDocument, string)>();
        foreach (var e in events) result.Add((e, await texts.TextAsync(e, ct)));
        return result;
    }

    /// <summary>
    /// A member's own events across every vault shared with her, now or before, newest first: also those of a
    /// membership she no longer has (removed, left), which no vault of hers shows any more. A vault she still reaches is
    /// named by her alias (<paramref name="aliases"/>, by vault id), any other as "a vault shared with you". Nothing of a
    /// vault in <paramref name="hidden"/> (those her session hides, a vault she no longer reaches included).
    /// </summary>
    internal static async Task<IReadOnlyList<(VaultEventDocument Event, string? Vault, string Text)>> OfMemberEverywhereAsync(
        IMongoDatabase db, string memberId, IReadOnlyDictionary<string, string> aliases, IReadOnlySet<string> hidden,
        Func<string, CancellationToken, Task<string?>> displayName, CancellationToken ct)
    {
        var mine = (await db.GetCollection<MembershipDocument>(Memberships.CollectionName)
            .Find(m => m.Member == memberId).Project(m => new { m.Id, m.Vault, m.Owner, m.Status, m.AcceptedAt, m.CreatedAt }).ToListAsync(ct))
            .Where(m => !hidden.Contains(m.Vault)).ToList();
        if (mine.Count == 0) return [];
        var f = Builders<VaultEventDocument>.Filter;
        // A vault's own events only while she is a member, and only since she joined it (as OfMemberAsync).
        var vaultWide = mine.Where(m => m.Status == MembershipStatus.Active)
            .Select(m => f.Eq(e => e.Vault, m.Vault) & f.Eq(e => e.Membership, null) & f.In(e => e.Kind, VaultWide) & f.Gte(e => e.At, m.AcceptedAt ?? m.CreatedAt));
        var events = await Docs(db).Find(f.Or([f.In(e => e.Membership, mine.Select(m => m.Id)) & f.In(e => e.Kind, MemberKinds), .. vaultWide]))
            .SortByDescending(e => e.At).Limit(100).ToListAsync(ct);
        var owners = new Dictionary<string, string>(StringComparer.Ordinal);
        var result = new List<(VaultEventDocument, string?, string)>();
        foreach (var e in events)
        {
            var owner = mine.First(m => m.Vault == e.Vault).Owner;
            if (!owners.TryGetValue(owner, out var shown)) owners[owner] = shown = WriterLabels.Owner(await displayName(owner, ct));
            var alias = aliases.GetValueOrDefault(e.Vault);
            var keysEnded = KeysEnded(e, mine.Where(m => m.Vault == e.Vault && m.Status == MembershipStatus.Active).Select(m => m.Id));
            result.Add((e, alias, TextFor(e.Kind, toOwner: false, shown, alias ?? "a vault shared with you", e.Role, e.Until, keysEnded)));
        }

        return result;
    }

    /// <summary>
    /// The access events of the owner's own vaults in <paramref name="owned"/> (<see cref="OwnerAccessKinds"/>), with her
    /// texts, newest first, at most 100: her side of Me › Access history, each named by her vault's name.
    /// </summary>
    internal static async Task<IReadOnlyList<(VaultEventDocument Event, string Vault, string Text)>> OfOwnerAccessAsync(
        IMongoDatabase db, IReadOnlyCollection<VaultAccess> owned, Func<string, CancellationToken, Task<string?>> displayName, CancellationToken ct)
    {
        if (owned.Count == 0) return [];
        var f = Builders<VaultEventDocument>.Filter;
        var events = await Docs(db).Find(f.In(e => e.Vault, owned.Select(a => a.Id)) & f.In(e => e.Kind, OwnerAccessKinds))
            .SortByDescending(e => e.At).ThenByDescending(e => e.Id).Limit(100).ToListAsync(ct);
        var texts = owned.ToDictionary(a => a.Id, a => (a.Name, Texts: new EventTexts(db, a, displayName)), StringComparer.Ordinal);
        var result = new List<(VaultEventDocument, string, string)>();
        foreach (var e in events)
        {
            var (name, of) = texts[e.Vault];
            result.Add((e, name, await of.TextAsync(e, ct)));
        }

        return result;
    }

    /// <summary>
    /// An event's sentence for its viewer (collab design §8.2, §8.3): to the owner, the member by her label for him
    /// ("Bob", or "a former member" once the membership is gone); to a member, the owner by her display name, sanitised
    /// and quoted, and himself as "you". Never anything of another member. <paramref name="keysEnded"/>: whether a
    /// re-encryption ended keys or apps of the member's (<see cref="KeysEnded"/>).
    /// <para>A publication's event: <paramref name="person"/> is who did it (<see cref="WriterLabels.You"/> for the owner's
    /// session), <paramref name="note"/> the note as the owner sees it, null when the record no longer has the entry.</para>
    /// </summary>
    internal static string TextFor(
        string kind, bool toOwner, string person, string vault, string? role, DateTime? until, bool keysEnded = true, string? note = null, string? reason = null,
        int? count = null, int? notes = null, int? added = null, int? removed = null) => (toOwner, kind) switch
    {
        (true, NotePublished or PublicationUpdated or PublicationWithdrawn or PublishedNoteKept) when note is null => "A publication of this vault changed.",
        (true, NotePublished) when notes is > 1 => $"{person} published {note} with {notes.Value.ToString(CultureInfo.InvariantCulture)} notes.",
        (true, NotePublished) => $"{person} published {note}.",
        // A note of a bundle left its copy at once (Publish 2.0 decision 3).
        (true, PublicationUpdated) when reason == WithdrawalReasons.Unpublishable =>
            $"{Left(removed ?? 1)} the published copy of {note}: {Inside(person)} made a note of it unpublishable.",
        (true, PublicationUpdated) when reason == WithdrawalReasons.Removed => $"{Left(removed ?? 1)} the published copy of {note}: {Inside(person)} removed a note of it.",
        (true, PublicationUpdated) when added is > 0 || removed is > 0 =>
            $"{person} updated the published copy of {note}: +{(added ?? 0).ToString(CultureInfo.InvariantCulture)}, \u2212{(removed ?? 0).ToString(CultureInfo.InvariantCulture)} notes.",
        (true, PublicationUpdated) => $"{person} updated the published copy of {note}.",
        (true, PublicationWithdrawn) when reason == WithdrawalReasons.Removed => $"The publication of {note} was withdrawn: {Inside(person)} removed the note.",
        (true, PublicationWithdrawn) when reason == WithdrawalReasons.Unpublishable => $"The publication of {note} was withdrawn: {Inside(person)} made it unpublishable.",
        (true, PublicationWithdrawn) => $"{person} withdrew the publication of {note}.",
        // A member's share writes no label of its own (WriterLabels: members store none).
        (true, PublishedNoteKept) when person.Length == 0 => $"A member's WebDAV share tried to remove {note}; it is published, so it stays.",
        (true, PublishedNoteKept) => $"{person} tried to remove {note}; it is published, so it stays.",
        (true, InvitationCreated) => $"You invited {person} to {role ?? "read"}.",
        (true, InvitationWithdrawn) => $"You withdrew the invitation for {person}.",
        (true, InvitationDeclined) => $"You declined {person}.",
        (true, InvitationExpired) => $"The invitation for {person} expired.",
        (true, InvitationAccepted) => $"{person} accepted the invitation.",
        (true, InvitationConfirmed) => $"You confirmed {person}.",
        (true, MemberExport) => $"{person} exported {vault}.",
        (true, MembershipRevoked) => $"You removed {person}.",
        (true, MembershipLeft) => $"{person} left {vault}.",
        (true, RoleChanged) => $"You changed {person}'s role to {role}.",
        (true, ProviderChanged) => "You changed the embedding provider.",
        (true, VaultRenamed) => "You renamed this vault.",
        (true, TrashEmptied) => $"Emptied the trash: {Entries(count ?? 0)}.",
        (true, RekeyFinished) => $"{vault} was re-encrypted; members' keys and apps for it were revoked.",
        (true, ClosingStarted) => $"{vault} is closing{Until(until)}.",
        (true, OwnerInactive) => "Your account was deactivated; members can only read.",
        (false, MembershipRevoked) => $"{AtStart(person)} removed you from {vault}.",
        (false, MembershipLeft) => $"You left {vault}.",
        (false, RoleChanged) => $"{AtStart(person)} changed your role to {role}.",
        (false, ProviderChanged) => $"{AtStart(person)} changed the embedding provider of {vault}.",
        (false, RekeyFinished) when !keysEnded => $"{AtStart(person)} re-encrypted {vault}. Nothing of yours stopped working.",
        (false, RekeyFinished) => $"{AtStart(person)} re-encrypted {vault}; your keys and apps for it were revoked. Give your agents {vault} again.",
        // The owner is gone: she isn't named.
        (false, ClosingStarted) => $"The owner deleted their account; {vault} will be deleted{Until(until)}. Export a copy to keep its notes.",
        (false, OwnerInactive) => $"{AtStart(person)}'s account is deactivated; {vault} is read-only until it is active again.",
        _ => "Something changed in the sharing of this vault.",
    };

    /// <summary>What a member's agent is told of an event, once (collab design §8.4): <paramref name="vault"/> is the
    /// path of the vault as the agent sees it, <paramref name="owner"/> the owner's display name as shown to members.</summary>
    internal static string NoticeFor(string kind, string owner, string vault, string? role, DateTime? until) => kind switch
    {
        RoleChanged => $"Your role in {vault} is now {role}.",
        ProviderChanged => $"{TheOwner(owner)} changed the embedding provider of {vault}.",
        // The credential no longer reaches the vault, so it can't be named by the member's alias (§2.3).
        RekeyFinished => $"{TheOwner(owner)} re-encrypted a vault shared with you; you no longer reach it until you are given it again.",
        ClosingStarted => $"{vault} will be deleted{Until(until)}; export a copy to keep its notes.",
        OwnerInactive => $"The owner of {vault}{(owner == WriterLabels.GoneOwner ? "" : $" ({owner})")} is deactivated; {vault} is read-only until the account is active again.",
        _ => $"The sharing of {vault} changed.",
    };

    /// <summary>Whether a re-encryption ended keys or apps of one of the viewer's own memberships: only hers are looked
    /// up, so that her text says nothing of who else lost theirs. An event from before the list was kept says so to everyone.</summary>
    private static bool KeysEnded(VaultEventDocument e, IEnumerable<string> viewersMemberships) =>
        e.EndedMembers is not { } ended || viewersMemberships.Any(ended.Contains);

    /// <summary>A person at the start of a sentence: <see cref="WriterLabels.GoneOwner"/> capitalised, a quoted name as it is.</summary>
    internal static string AtStart(string person) => person == WriterLabels.GoneOwner ? "The owner" : person;

    /// <summary>A person inside a sentence: <see cref="WriterLabels.You"/> as "you", a quoted name as it is.</summary>
    private static string Inside(string person) => person == WriterLabels.You ? "you" : person;

    private static string Left(int notes) => notes == 1 ? "1 note left" : $"{notes.ToString(CultureInfo.InvariantCulture)} notes left";

    private static bool IsPublication(string kind) => kind is NotePublished or PublicationUpdated or PublicationWithdrawn or PublishedNoteKept;

    /// <summary>"The owner (\"Alice\")", or "The owner" alone once her account is gone.</summary>
    private static string TheOwner(string owner) => owner == WriterLabels.GoneOwner ? "The owner" : $"The owner ({owner})";

    private static string Entries(int count) => count == 1 ? "1 entry" : $"{count.ToString(CultureInfo.InvariantCulture)} entries";

    private static string Until(DateTime? until) => until is { } at ? " on " + at.ToString("d MMMM yyyy", CultureInfo.InvariantCulture) : "";

    /// <summary>The names an event's text takes, read once per request.</summary>
    private sealed class EventTexts(IMongoDatabase db, VaultAccess access, Func<string, CancellationToken, Task<string?>> displayName)
    {
        private Dictionary<string, string>? _labels;
        private string? _owner;
        private Dictionary<string, PublishingLogEntry>? _log;

        public async Task<string> TextAsync(VaultEventDocument e, CancellationToken ct)
        {
            if (access.IsOwner && IsPublication(e.Kind))
            {
                var log = e.Entry is { } entry ? (await PublishingLogAsync(ct)).GetValueOrDefault(entry) : null;
                return TextFor(
                    e.Kind, toOwner: true, log is null ? "" : Who(log), access.Name, null, null, note: log is null ? null : NoteOf(log), reason: log?.Reason,
                    notes: log?.Notes, added: log?.Added, removed: log?.Removed);
            }

            if (access.IsOwner)
            {
                var person = e.Membership is { } id ? (await LabelsAsync(ct)).GetValueOrDefault(id) ?? WriterLabels.FormerMember : "";
                return TextFor(e.Kind, toOwner: true, person, access.Name, e.Role, e.Until, count: e.Count);
            }

            var membership = access.Membership!;
            _owner ??= WriterLabels.Owner(await displayName(membership.Owner, ct));
            return TextFor(e.Kind, toOwner: false, _owner, access.Name, e.Role, e.Until, KeysEnded(e, [membership.Id]));
        }

        /// <summary>The owner's session as "You", any other writer by its label, sanitised and quoted (“Claude”); a member's,
        /// who stores no label, as none.</summary>
        private static string Who(PublishingLogEntry log) =>
            log.ByRef is { Owner: true, Kind: WriterRef.Session } ? WriterLabels.You : log.By.Length == 0 ? "" : $"“{WriterLabels.Sanitise(log.By)}”";

        private string? NoteOf(PublishingLogEntry log) => VaultPath.TryParse(log.Note, out var note) ? access.ToCaller(note).Value : null;

        /// <summary>The entries of the vault's sealed publishing log, by id; none if the record doesn't open.</summary>
        private async Task<Dictionary<string, PublishingLogEntry>> PublishingLogAsync(CancellationToken ct)
        {
            if (_log is not null) return _log;
            try
            {
                return _log = (await PublicationStore.ReadRecordAsync(db, access.Vault, ct)).Log.ToDictionary(l => l.Id, StringComparer.Ordinal);
            }
            catch (Exception e) when (e is CryptographicException or InvalidDataException)
            {
                return _log = [];
            }
        }

        /// <summary>The owner's labels for every membership of the vault, opened with the vault, sanitised.</summary>
        private async Task<Dictionary<string, string>> LabelsAsync(CancellationToken ct)
        {
            if (_labels is not null) return _labels;
            _labels = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var doc in await db.GetCollection<MembershipDocument>(Memberships.CollectionName).Find(m => m.Vault == access.Id).ToListAsync(ct))
            {
                try
                {
                    _labels[doc.Id] = WriterLabels.Sanitise(Encoding.UTF8.GetString(
                        access.Vault.OpenForMembership(Memberships.LabelPurpose, doc.Label, $"membership-label:{doc.Vault}:{doc.Id}")));
                }
                catch (CryptographicException)
                {
                    // Shown as a former member's.
                }
            }

            return _labels;
        }
    }
}

/// <summary>One event of a shared vault (collection <c>vault_events</c>).</summary>
[BsonIgnoreExtraElements]
public sealed class VaultEventDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("kind")]
    public string Kind { get; set; } = "";

    /// <summary>The membership the event is of; null for the vault's own (<see cref="VaultEvents.IsVaultWide"/>).</summary>
    [BsonElement("membership")]
    public string? Membership { get; set; }

    [BsonElement("at")]
    public DateTime At { get; set; }

    /// <summary>A role change's new role, or an invitation's role, as <see cref="MemberRoles.ToText"/> gives it.</summary>
    [BsonElement("role"), BsonIgnoreIfNull]
    public string? Role { get; set; }

    /// <summary>A closing period's end.</summary>
    [BsonElement("until"), BsonIgnoreIfNull]
    public DateTime? Until { get; set; }

    /// <summary>Of a finished re-keying: the ids of the members' keys and connections that lost the vault, each to be
    /// told once (<see cref="Mcp.Notices"/>). Ids only, which no viewer is shown.</summary>
    [BsonElement("credentials"), BsonIgnoreIfNull]
    public List<string>? Credentials { get; set; }

    /// <summary>Of a finished re-keying: the ids of the memberships whose keys or apps it ended, present even when empty;
    /// absent on an event from before it was kept. Each member is told only whether hers is among them.</summary>
    [BsonElement("endedMembers"), BsonIgnoreIfNull]
    public List<string>? EndedMembers { get; set; }

    /// <summary>Of a publication's event: the id of its entry in the vault's sealed publishing log, nothing else of it.</summary>
    [BsonElement("entry"), BsonIgnoreIfNull]
    public string? Entry { get; set; }

    /// <summary>Of an emptying of the trash: how many entries went. A number only, in the clear as the trash's own
    /// documents are counted by anyone who reads the database.</summary>
    [BsonElement("count"), BsonIgnoreIfNull]
    public int? Count { get; set; }
}
