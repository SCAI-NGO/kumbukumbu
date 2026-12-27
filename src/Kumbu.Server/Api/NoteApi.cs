// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.Json.Serialization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Core.Tags;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Metrics;
using Kumbu.Server.Search;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary><c>embeddings</c>: the name of the embedding provider the vault's notes and searches go to: the one its
/// owner chose, or the server's default (<c>internal</c>, the model on this server, unless the admin set another). <c>pending</c>: the vault is being
/// re-encrypted; until that is done it answers 503 and its notes aren't counted (<c>notes</c> is 0). <c>level</c>: what
/// the caller may do in it, <c>read</c>, <c>write</c>, <c>maintain</c> (also its structure: the board's columns,
/// checkpoints) or <c>owner</c>; for a member, at most her role. <c>id</c>: the vault's own id, the same for its owner and every member whatever each calls it (the web app's note links name it). <c>canWrite</c>: <c>level</c> is <c>write</c> or above
/// (kept for older clients). <c>owner</c>: for a vault shared with the caller, its owner's display name, sanitised and
/// quoted, or <c>the owner</c> once her account is gone; null for her own. <c>shared</c>: others reach it too (her own vault shared with anyone, or one shared with her).
/// <c>members</c>: on the owner's own vault, how many people it is shared with now (what her embedding dialog states);
/// null on a vault shared with the caller, who sees no member list. <c>membership</c>: on a vault shared with the caller,
/// her membership's id (for "OK" and "Leave this vault"). <c>providerChanged</c>: on a vault shared with her, its
/// embedding provider (<c>embeddings</c>) isn't the one she acknowledged: the vault is left out of her searches by
/// meaning until she OKs it (<c>POST /api/memberships/{id}/provider-seen</c>). <c>ownerInactive</c>: on a vault shared
/// with her, its owner's account is deactivated: it is read-only for every member (<c>level</c> <c>read</c>) until it is
/// active again, and she may still export it (the banner: "Alice's account is deactivated …", <c>owner</c> named).
/// <c>closingAt</c>: on a vault shared with her, its owner deleted her account and gave the members time: it is
/// read-only, may be exported, and is deleted at this time. <c>ownerUsername</c>: on a vault shared with her, the
/// owner's username beside <c>owner</c>, which is free text: two owners of one display name stay two. <c>kind</c>: on her
/// own vault, what it is marked as (<c>skills</c>); absent for an ordinary vault and for one shared with her.
/// <c>readOnlyMine</c>: the caller marked it read-only (ADR 0147), the owner's mark for the owner, a member's own for her;
/// <c>readOnlyOwner</c>: for a member, its owner marked it read-only. Either makes <c>canWrite</c> false.
/// <c>notForAi</c>: its owner marked it Not for AI, for everyone who reaches it (ADR 0144); <c>notForAiMine</c>: the
/// caller marked it Not for AI for herself, on a vault shared with her (only a session knows; false for a key).
/// <c>adult</c>: its owner marked it adult (ADR 0186), for everyone who reaches it.
/// <c>discreet</c>: the vault is one of her discreet vaults, so only ever true while her session shows them.
/// <c>queued</c>: how many of its notes and PDFs wait to be embedded by its model, as while it is embedded anew after a
/// switch; 0 once they all are, and while the vault has no semantic search. <c>indexingHeld</c>: why those wait, while the
/// admin's limits hold them: <c>budget</c> (this month's budget is used up, hers or everyone's, until the day
/// <c>indexingRenews</c>) or <c>rate</c> (so many tokens a minute); null while nothing holds them.
/// <c>agentsRead</c>: for a drive, whether her agents may read it (ADR 0227); null for any other vault.
/// <c>embeddingsOffer</c>: on her own vault, the outside provider the server's default names while she never chose one: she is
/// asked about it, or, where <c>embeddings</c> is that provider already, told (ADR 0228); null once she chose.</summary>
public sealed record VaultView(
    string Id, string Name, int Notes, string Embeddings, bool Pending, bool CanWrite, string Level = "owner", string? Owner = null, bool Shared = false,
    int? Members = null, string? Membership = null, bool ProviderChanged = false, bool OwnerInactive = false, DateTime? ClosingAt = null,
    string? OwnerUsername = null, string? Kind = null, bool Discreet = false, int Queued = 0, bool ReadOnlyMine = false, bool ReadOnlyOwner = false, bool NotForAi = false, bool NotForAiMine = false, bool Adult = false,
    string? IndexingHeld = null, DateOnly? IndexingRenews = null, bool? AgentsRead = null, string? EmbeddingsOffer = null);

/// <summary>Not for AI (ADR 0144): the owner's mark on her own vault, or a member's mark for herself on a vault shared
/// with her.</summary>
public sealed record SetNotForAiRequest(bool NotForAi);

/// <summary>Who has access to the owner's vault. <c>apiKeys</c>, <c>connections</c> and <c>shares</c>: what would lose
/// access if the vault were re-encrypted, the names of her API keys with access to it, of her connected apps that list
/// it, and the labels of her WebDAV shares with access to it.
/// <c>deviceKeys</c>: those of <c>apiKeys</c> that are devices, which lose the vault when it is renamed.
/// <c>members</c>: the people it is shared with or who are invited, oldest first. <c>left</c>: who left it since it was
/// last re-encrypted, oldest first, for the offer of a re-encryption (collab design §6.4).</summary>
public sealed record VaultAccessView(string[] ApiKeys, string[] DeviceKeys, string[] Connections, MemberAccessView[] Members, DepartureView[] Left, string[] Shares);

/// <summary>A member who left the vault: the owner's <c>label</c> for her, and when (<c>leftAt</c>).</summary>
public sealed record DepartureView(string Label, DateTime LeftAt);

/// <summary>A membership of the owner's vault: her <c>label</c> for the person, <c>role</c> (<c>read</c>, <c>write</c>,
/// <c>maintain</c>), <c>status</c> (<c>pending</c>: invited, or redeemed and waiting for her confirmation when
/// <c>redeemedAt</c> is set; <c>active</c>), when it was <c>acceptedAt</c>, an open invitation's <c>expiresAt</c>, and
/// the member's <c>credentials</c> on this vault.</summary>
public sealed record MemberAccessView(
    string Id, string Label, string Role, string Status, bool Confirm, DateTime? AcceptedAt, DateTime? RedeemedAt, DateTime? ExpiresAt, MemberCredentialView[] Credentials);

/// <summary>A member's credential on the vault: its <c>name</c> (the agent's or device's part, or a share's label marked
/// "(dav)"), <c>kind</c> (<c>key</c>, <c>connection</c> or <c>share</c>), and <c>lastUsedAt</c>, its last use on this vault (to the minute), never its use elsewhere.</summary>
public sealed record MemberCredentialView(string Name, string Kind, DateTime? LastUsedAt);

/// <summary>Re-encrypting one vault: the owner's current password.</summary>
public sealed record RekeyVaultRequest(string? Password = null, string? Code = null);

/// <summary>How many API keys and WebDAV shares were revoked and apps disconnected because they had the vault.</summary>
public sealed record RekeyVaultView(int RevokedApiKeys, int DisconnectedApps, int WithdrawnInvitations = 0, int RevokedShares = 0);

/// <summary>An embedding provider of this server. <c>external</c>: the text of every section and every search query of
/// a vault that uses it is sent to it. <c>available</c> false with a <c>reason</c> while it can't embed (still loading,
/// switched off, or failing). <c>default</c>: the provider of every vault whose owner never chose one. <c>needsKey</c>:
/// the provider for the person's own TensorX key (<c>tensorx-byok</c>), while she has saved none. <c>encrypted</c>: the
/// text travels encrypted or stays on this machine; false only for the operator's Ollama over plain http.</summary>
public sealed record EmbeddingProviderView(string Name, string Label, string? Description, bool External, bool Available, string? Reason, bool Default, bool NeedsKey, bool Encrypted);

/// <summary><c>provider</c>: the name of one of <c>GET /api/embeddings</c>, <c>internal</c> for the model on this server.</summary>
public sealed record SetEmbeddingsRequest(string Provider);

/// <summary><c>provider</c>: as for <c>PUT /api/vaults/{vault}/embeddings</c>; missing, TensorX with her own key when she
/// saved one, else this server's default.
/// <c>kind</c>: missing for an ordinary vault; every kind is refused until mount vaults exist (WebDAV, mount vaults design §10.1).</summary>
public sealed record CreateVaultRequest(string Name, string? Provider = null, string? Kind = null);

/// <summary>The name the owner sees her vault under from now on; the vault's stored paths keep the name it was made with.</summary>
public sealed record RenameVaultRequest(string Name);

/// <summary>The owner's current password, and <c>confirm</c>: the vault's name, typed out exactly.</summary>
public sealed record DeleteVaultRequest(string Confirm, string? Password = null, string? Code = null);

/// <summary>A vault's notes and attachments as folders and files, each level folders first, then files, both in text order (as <c>ls</c>).
/// <c>damaged</c>: stored notes of the vault that don't open (their paths are what doesn't open, so they aren't in the tree).
/// The vault's archive (<c>/Work/_archive/</c>) is not in the tree; <c>archive</c> sums it up, absent while it holds no
/// file but a <c>.vaultkeep</c>.</summary>
public sealed record TreeView(
    TreeFolder Root, int Damaged, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ArchiveSummary? Archive = null);

/// <summary>What a vault's archive holds: <c>files</c>, notes and attachments without folder markers, and their
/// <c>bytes</c> as <c>du</c> counts them (a note's UTF-8).</summary>
public sealed record ArchiveSummary(int Files, long Bytes);

/// <summary>A vault's archive, item by item (<c>GET /api/vaults/{vault}/archive</c>): those whose name carries the stamp
/// <c>archive</c> gave, newest first, then any other file in it, by <c>archivedAt</c>, newest first. <c>canWrite</c>: the
/// caller may restore and delete them.</summary>
public sealed record ArchiveView(IReadOnlyList<ArchiveItem> Items, bool CanWrite);

/// <summary>A note, attachment or folder in the archive. <c>path</c> where it is (a folder's without the trailing
/// <c>/</c>), <c>name</c> its last segment, <c>originalPath</c> where it was: the same folders below the vault instead of
/// below the archive, the stamp taken off. <c>archivedAt</c>: from the stamp (the server's local time, in UTC here), or
/// for a file without one its last write; null for a stamp naming a time the server's time zone skips. A stamped folder
/// is one item, whatever it holds (stamped names inside it included); <c>files</c> counts its notes and attachments
/// without folder markers, <c>bytes</c> as <c>du</c> does. <c>kind</c>: <c>folder</c>, or as in the tree.</summary>
public sealed record ArchiveItem(string Path, string Name, string OriginalPath, DateTime? ArchivedAt, bool Folder, int Files, long Bytes, string Kind);

/// <summary>A folder to put in the trash with everything below it: its path from the root of the vault tree, ending in
/// <c>/</c> (<c>/Work/_archive/Manual 2026-11-08 213005/</c>).</summary>
public sealed record TrashFolderRequest(string Path);

/// <summary><c>path</c> is the folder's path from the root of the vault tree, e.g. <c>/Work/projects</c>; <c>notes</c>
/// holds its files, notes and attachments together. <c>writtenAt</c>: the newest write of any file below it, at any depth, its
/// folder markers included (so an empty folder is as new as its marker); <c>createdAt</c>: the oldest creation below it,
/// when the folder came into being as far as its files tell (the tree's order by creation). A checkpoint's tree has neither.</summary>
public sealed record TreeFolder(
    string Name,
    string Path,
    IReadOnlyList<TreeFolder> Folders,
    IReadOnlyList<TreeNote> Notes,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? WrittenAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? CreatedAt = null);

/// <summary>A note or attachment; <c>size</c> in bytes (a note's UTF-8). <c>kind</c>: <c>note</c>, <c>image</c>,
/// <c>pdf</c>, <c>file</c> or a skill folder's <c>text</c> (never <c>folder</c>: a folder marker keeps its folder in the
/// tree and is no entry of it); <c>mediaType</c> <c>text/markdown</c> for a note, an attachment's from its checked format
/// or, for a file, its content. <c>writtenAt</c>: its last write (the gallery orders by date); an attachment also has its
/// <c>version</c> (the gallery trashes at the version it shows). <c>createdAt</c>: when it came into being (a note's as
/// <c>ls -l</c> knows it, an attachment's oldest kept version), for the tree's order by creation. A note has its
/// <c>flag</c> (<c>red</c>, <c>done</c>, …) when it carries one, in the frontmatter or the text. A checkpoint's tree has a
/// note's entry without <c>writtenAt</c> and <c>flag</c>. <c>readOnlyMine</c> and <c>readOnlyOwner</c>: the file's own
/// read-only marks (ADR 0147), the caller's and, for a member, its owner's; <c>notForAiMine</c> and <c>notForAiOwner</c> its
/// Not for AI marks alike (ADR 0148); absent when not set, and in a checkpoint's tree. <c>source</c>: a note its source
/// wrote, an external note (ADR 0176, 0188), which the web app marks and doesn't offer to edit, and <c>external</c> that
/// source's type (<c>wikipedia</c>, <c>zotero</c>), for its mark; absent otherwise, and in a checkpoint's tree.</summary>
public sealed record TreeNote(
    string Name,
    string Path,
    long Size,
    string Kind = "note",
    string MediaType = NoteApi.NoteMediaType,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Version = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? WrittenAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Flag = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? CreatedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? ReadOnlyMine = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? ReadOnlyOwner = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAiMine = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAiOwner = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Source = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? External = null)
{
    /// <summary>The entry with the file's own read-only (ADR 0147) and Not for AI (ADR 0148) marks as the caller sees
    /// them, each only when set.</summary>
    public TreeNote Marked(ReadOnlySeen readOnly, ReadOnlySeen notForAi) => this with
    {
        ReadOnlyMine = readOnly.Mine ? true : null, ReadOnlyOwner = readOnly.Owner ? true : null,
        NotForAiMine = notForAi.Mine ? true : null, NotForAiOwner = notForAi.Owner ? true : null,
    };
}

/// <summary>A note; <c>path</c> from the root of the vault tree (<c>/Work/plan.md</c>), <c>version</c> what a write sends back.
/// Read with <c>?version=</c>, it is that version: <c>current</c> false for an earlier one (whose token a write
/// can't go on top of), with the writer and time of that version in <c>lastWriter</c> and <c>lastWriteAt</c>.
/// <c>lastWriter</c> as the caller is shown it (<see cref="WriterLabels"/>); <c>lastWriterKind</c>, for sessions only: <c>self</c>,
/// <c>device</c>, <c>agent</c>, <c>server</c>, or null. <c>readOnlyMine</c> and <c>readOnlyOwner</c>: the note's own
/// read-only marks (ADR 0147), the caller's and, for a member, its owner's; its vault's are in the vault list.
/// <c>notForAiMine</c> and <c>notForAiOwner</c>: its Not for AI marks alike (ADR 0148). <c>source</c>: an external note,
/// <c>external</c> its source's type (null for any other note).</summary>
public sealed record NoteView(
    string Path, string Content, string Version, string LastWriter, DateTime LastWriteAt, bool Current, string? LastWriterKind = null,
    bool ReadOnlyMine = false, bool ReadOnlyOwner = false, bool NotForAiMine = false, bool NotForAiOwner = false, bool Source = false,
    string? External = null)
{
    public static async Task<NoteView> FromAsync(StoredNote note, IWriterLabels labels, CancellationToken ct)
    {
        var (writer, kind) = await labels.RenderAsync(note.Path.Segments[0], note.LastWriter, note.Ref, ct);
        return new(
            note.Path.Value, note.Content, note.Version, writer, note.LastWriteAt, Current: true, kind, note.ReadOnly.Mine, note.ReadOnly.Owner, note.NotForAi.Mine, note.NotForAi.Owner,
            note.Source is not null, note.Source?.Type);
    }
}

/// <summary>Without <c>version</c> a note is created; with it, the note is overwritten if it is still at that version.
/// <c>again</c>, for one that is created: the caller had this note and changed it while it was removed or moved elsewhere,
/// so it is Not for AI if it was (ADR 0225; only from a session or a device).</summary>
public sealed record PutNoteRequest(string Content, string? Version = null, bool Again = false);

public sealed record CurrentNoteView(string Content, string Version);

/// <summary>A write that lost against another one: the note as it is now, for the web app to show or merge.</summary>
public sealed record ConflictView(string Error, CurrentNoteView Current);

/// <summary>Paths from the root of the vault tree, of a note, an attachment or a folder. A <c>from</c> ending in
/// <c>/</c> moves the folder with every note and attachment below it; a <c>to</c> ending in <c>/</c> (or naming an existing folder) moves into it. Links that the move would
/// break are rewritten, unless <c>keepLinks</c>. With <c>exact</c>, to exactly <c>to</c>, never into a folder there: a
/// folder found there is a 409 (the web app's restore from the archive, which checked the place was free).</summary>
public sealed record MoveRequest(string From, string To, bool KeepLinks = false, bool Exact = false);

/// <summary>A copy (ADR 0103): <c>from</c> a note, attachment or folder (ending in '/'), <c>to</c> a path, or a folder to
/// copy into (ending in '/'); also in another vault. <c>freeName</c>: where the name is taken, the first free
/// "Copy of" name instead of a 409 (Paste in the tree).</summary>
public sealed record CopyRequest(string From, string To, bool FreeName = false);

/// <summary><c>path</c> and <c>version</c> of the moved note or attachment; null for a folder move.</summary>
public sealed record MovedView(string Message, string? Path, string? Version);

/// <summary>A link as written, 1-based <c>line</c>. <c>kind</c>: <c>note</c> (<c>path</c> is where it leads), <c>self</c>
/// (<c>[[#Heading]]</c>), <c>ambiguous</c> (<c>candidates</c>), <c>attachment</c> (<c>path</c> is the vault's attachment it
/// leads to; null for a file the vault doesn't keep, e.g. a .docx) or <c>not_found</c>. <c>external</c>: the source type
/// of the note it leads to (<c>wikipedia</c>), null for her own note.</summary>
public sealed record LinkView(int Line, string Raw, string Target, string Kind, string? Path, IReadOnlyList<string> Candidates, string? External = null);

/// <summary>A line linking to the note, 1-based; <c>ambiguous</c>: its link matches several notes, this one among them.
/// <c>external</c>: the source type of the linking note (<c>wikipedia</c>), null for her own note; <c>textUnavailable</c>: a
/// drive's file its server couldn't give, so <c>text</c> is empty (the WebDAV drives design §6.2).</summary>
public sealed record BacklinkView(string Path, int Line, string Text, bool Ambiguous, string? External = null, bool TextUnavailable = false);

/// <summary>Where a note or file is now; <c>path</c> null when it is nowhere the caller can see.</summary>
public sealed record NowAtView(string? Path);

/// <summary>A line of another note naming the note without linking to it, 1-based; <c>marks</c>: where in <c>text</c>
/// the title stands (UTF-16 offsets).</summary>
public sealed record MentionView(string Path, int Line, string Text, MentionMarkView[] Marks);

/// <summary>Where a mention's title stands in its line: <c>start</c> and <c>length</c> in UTF-16 code units.</summary>
public sealed record MentionMarkView(int Start, int Length);

/// <summary>A version of a note or attachment, newest first; <c>size</c> in bytes (a note's UTF-8), <c>changeset</c> the
/// short id of its changeset, if it is in one. <c>writerKind</c>, for sessions only, as <c>lastWriterKind</c> on a note.
/// <c>kind</c> and <c>mediaType</c> as in the tree; an attachment has no <c>lines</c> (0), and its version's bytes
/// come from <c>GET /api/files</c> with <c>?version=</c>.</summary>
public sealed record HistoryEntryView(
    string Version, DateTime WrittenAt, string Writer, int Lines, long Size, bool Current, string? Changeset, string? WriterKind = null,
    string Kind = "note", string MediaType = NoteApi.NoteMediaType, string? Message = null);

/// <summary>Who wrote what in a note (blame spec §7): its content and version, of the same state as the record, and its
/// sections. <c>earlier</c>: the time the lines not recorded were last changed at or before; null when every line is
/// recorded. <c>dropped</c>: the record outgrew its bound and started again at <c>earlier</c>.</summary>
public sealed record BlameView(string Path, string Version, string Content, DateTime? Earlier, bool Dropped, BlameWriterView[] Writers, BlameSectionView[] Sections);

/// <summary>A writer as the history shows her to the caller, without the tool's mark ("Chris", not "Chris (mv)"); <c>kind</c> as
/// <c>writerKind</c> in the history.</summary>
public sealed record BlameWriterView(string Display, string? Kind);

/// <summary>The front matter ("Properties"), the lines before the first heading ("Top"), or a heading to the line before the
/// next one of any level; lines 1-based and inclusive. <c>writer</c>: the index of the writer of most of its non-blank
/// lines (a tie: the one with the newest), null for the lines before the record. <c>others</c>: some non-blank line is
/// another writer's. <c>counts</c>: every writer of its non-blank lines, with the tool's mark, in the order they appear.</summary>
public sealed record BlameSectionView(int Start, int End, string Title, int? Writer, bool Others, BlameCountView[] Counts);

/// <summary>Non-blank lines of a section by one writer as shown, with the newest one's time; <c>writer</c> null and
/// <c>at</c> the record's <c>earlier</c> for the lines before the record.</summary>
public sealed record BlameCountView(int? Writer, string Display, int Lines, DateTime At);

/// <summary>A section found; lines 1-based and inclusive. <c>score</c>: comparable within one search, 1.0 for every
/// exact match, null when ranked by words only. <c>reason</c>: <c>title</c> (the query is in the note's name),
/// <c>exact</c> (the whole query is in the section, ignoring case), <c>all words</c> (every word of it is) or
/// <c>meaning</c>. <c>snippet</c>: the first line of the section with a word of the query, else its start.
/// <c>external</c>: the note's source type (<c>wikipedia</c>), null for her own note. <c>drive</c>: a section of a drive's
/// file, found by meaning and read live (the WebDAV drives design §6.3); <c>excerptUnavailable</c>: its server couldn't be
/// reached, so the snippet is empty and the lines are its start line alone.</summary>
public sealed record SearchResultView(
    string Path, string Address, int StartLine, int EndLine, string Snippet, double? Score, string Reason, string? External = null, bool Drive = false,
    bool ExcerptUnavailable = false);

/// <summary><c>notIndexed</c>: notes in the scope not indexed for meaning yet (they rank by words only, or not at
/// all with <c>mode=meaning</c>). <c>notice</c>: a sentence when the ranking isn't what was asked for.</summary>
public sealed record SearchView(IReadOnlyList<SearchResultView> Results, int NotIndexed, string? Notice);

/// <summary>A section of an earlier version: <c>version</c> opens with <c>?version=</c> on the note; lines as a search
/// result's. <c>before</c>: the version before it, null when there was none or it is no longer kept (<c>beforeLost</c>).
/// <c>writer</c> without the tool ("liz", not "liz (mv)"), <c>writerKind</c> as on a note.</summary>
public sealed record EarlierResultView(
    string Path, string Version, DateTime WrittenAt, string Writer, int StartLine, int EndLine, string Snippet, string? Before, bool BeforeLost, string? WriterKind);

/// <summary>A note whose last write is by one of the user's agents, or by a device back after a long pause (see <c>ChangesAsync</c>).</summary>
public sealed record ChangeView(string Path, string Writer, DateTime LastWriteAt, string Version, string WriterKind = WriterLabels.Agent, DateTime? QuietSince = null, DateTime? ResumedAt = null);

/// <summary>
/// The vault and note endpoints under <c>/api</c> (accounts design §4): the same code paths as the <c>sh</c>
/// commands and the write tools, so the web app sees the notes, links, history and search an agent sees. Every
/// caller may read (a session, an API key, the dev token) what its credential opens; writes follow
/// <see cref="ICaller.CanWrite"/>. Creating or deleting a vault and the agent banner's changes need the user key:
/// sessions only.
/// </summary>
public static class NoteApi
{
    private const int DefaultResults = 10;
    private const int MaxResults = 50;

    /// <summary>What a note is, beside the attachments' media types.</summary>
    public const string NoteMediaType = "text/markdown";

    public static void MapNoteApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter);
        api.MapGet("/vaults", ListVaultsAsync).Errors(401, 503);
        api.MapPost("/vaults", CreateVaultAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 409);
        api.MapPost("/vaults/{vault}/delete", DeleteVaultAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 409, 429);
        api.MapGet("/vaults/{vault}/access", AccessAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(401, 403, 404);
        api.MapPost("/vaults/{vault}/rekey", RekeyVaultAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 429, 503);
        api.MapGet("/vaults/{vault}/tree", TreeAsync).Errors(400, 401, 404, 503);
        api.MapGet("/vaults/{vault}/archive", ArchiveAsync).Errors(400, 401, 404, 503);
        api.MapPut("/vaults/{vault}/not-for-ai", SetNotForAiAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 409, 503);
        api.MapPut("/vaults/{vault}/embeddings", SetEmbeddingsAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 503);
        api.MapPut("/vaults/{vault}/name", RenameVaultAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 409, 429, 503);
        api.MapGet("/embeddings", ListEmbeddingProviders).Errors(401, 503);

        // A sync client names the vault's id too (SyncApi.VaultIdFilter).
        api.MapGet("/notes/{vault}/{**path}", ReadAsync).AddEndpointFilter(SyncApi.VaultIdFilter).Errors(400, 401, 404, 409, 502, 503);
        api.MapPut("/notes/{vault}/{**path}", WriteAsync).WithMetadata(LateSaveMetadata.Instance).AddEndpointFilter(LateSave.Filter).AddEndpointFilter(SyncApi.VaultIdFilter)
            .Errors(400, 401, 403, 404, 413, 503, 507);
        api.MapDelete("/notes/{vault}/{**path}", DeleteAsync).AddEndpointFilter(SyncApi.VaultIdFilter).Errors(400, 401, 403, 404, 409, 503);
        api.MapPost("/move", MoveAsync).AddEndpointFilter(SyncApi.VaultIdFilter).Errors(400, 401, 403, 404, 409, 503, 507);
        api.MapPost("/copy", CopyAsync).Errors(400, 401, 403, 404, 409, 503, 507);
        api.MapPost("/folders/trash", TrashFolderAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 409, 503);

        api.MapGet("/links/{vault}/{**path}", LinksAsync).Errors(400, 401, 404, 503);
        api.MapGet("/backlinks/{vault}/{**path}", BacklinksAsync).Errors(400, 401, 404, 503);
        api.MapGet("/moved/{vault}/{**path}", MovedAsync).Errors(400, 401, 503);
        api.MapGet("/mentions/{vault}/{**path}", MentionsAsync).Errors(400, 401, 404, 503);
        api.MapGet("/citations/{vault}", CitationsAsync).Errors(400, 401, 404, 503);
        api.MapGet("/history/{vault}/{**path}", HistoryAsync).Errors(400, 401, 404, 503);
        api.MapGet("/blame/{vault}/{**path}", BlameAsync).Errors(400, 401, 404, 503);

        api.MapGet("/search", SearchAsync).Errors(400, 401, 404, 503);
        api.MapGet("/search/earlier", EarlierAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 404, 429, 503);
        api.MapGet("/changes", ChangesAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 503);
    }

    private static async Task<Ok<VaultView[]>> ListVaultsAsync(
        EncryptedNoteStore store, VaultCatalog catalog, SearchIndex index, RequestCaller caller, NotForAiVaults notForAi, CancellationToken ct)
    {
        var vaults = (await store.UnlockedVaultsAsync(ct)).ToDictionary(v => v.Name, StringComparer.Ordinal);
        var mine = await MineNotForAiAsync(caller, notForAi, ct);
        var views = new List<VaultView>();
        foreach (var name in (await store.ListVaultsAsync(ct)).Order(TextOrder.Default))
        {
            // A vault being re-encrypted has no notes to count yet; it is listed all the same.
            var notes = vaults[name].Vault.Pending ? 0 : (await store.ListNotesUnderAsync(VaultPath.Root.Child(name), ct)).Count;
            views.Add(await ViewAsync(store, catalog, index, notes, vaults[name], caller, ct) with { NotForAiMine = mine.Contains(vaults[name].Id) });
        }

        return TypedResults.Ok(views.ToArray());
    }

    private static async Task<Ok<EmbeddingProviderView[]>> ListEmbeddingProviders(
        SearchIndex index, VaultCatalog catalog, RequestCaller caller, EmbeddingsKeys keys, CancellationToken ct)
    {
        IReadOnlyList<EmbeddingProvider> providers;
        string fallback;
        ByokDrivers? offered;
        if (index.Providers.Page is { } access)
        {
            // From one read of the page: the internal model, each type whose connection serves her, under that
            // connection's label, and her own TensorX key while a row allows it. A default carried from .env under
            // another name is its type's entry.
            var page = await access.PageAsync(ct);
            providers = [index.Providers.InternalProvider, .. index.Providers.OfferedOn(page, caller.User?.Id)];
            fallback = page.Name(page.DefaultFor(caller.User?.Id));
            offered = index.Providers.ByokOn(page);
        }
        else
        {
            providers = index.Providers.All;
            fallback = await catalog.DefaultEmbeddingProviderAsync(caller.User?.Id, ct);
            offered = index.Providers.Byok;
        }

        var list = providers
            .Select(p => new EmbeddingProviderView(
                p.Name, p.Label, p.Description, p.External, p.Driver.State == SemanticState.Ready, p.Driver.Reason, p.Name == fallback, false, p.Encrypted))
            .ToList();
        if (offered is { } byok)
        {
            // Her own key: offered to a person signed in; an agent's key doesn't bring the user key to open it with.
            var key = caller.User is { } user && caller.UserKey is { } userKey ? (await keys.GetAsync(user.Id, userKey, ct))?.Key : null;
            var driver = key is null ? null : byok.For(key);
            list.Add(new EmbeddingProviderView(
                Byok.Provider, Byok.Preset.Label!, Byok.Preset.Description, true, driver?.State == SemanticState.Ready,
                key is null ? "save your TensorX key in Settings, External first" : driver!.Reason, false, key is null, true));
        }

        return TypedResults.Ok(list.ToArray());
    }

    /// <summary>
    /// The owner points a vault at another embedding provider (her sessions only; a member's session answers 404). The
    /// vault is embedded again with it, in the background; until a note is, it is found by words. Choosing an external
    /// provider is what sends the vault's text there, so the web app asks first.
    /// </summary>
    private static async Task<Ok<VaultView>> SetEmbeddingsAsync(
        string vault, SetEmbeddingsRequest body, EncryptedNoteStore store, VaultCatalog catalog, SearchIndex index, RequestCaller caller,
        MongoDB.Driver.IMongoDatabase db, EmbeddingsKeys keys, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == root.Segments[0])
            ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        // Owner-only (collab design §3.3): a member reaches the vault through the open store, and answers 404 as on the
        // other owner-only endpoints.
        if (!access.IsOwner) throw ApiErrors.NotFound($"You have no vault named '{access.Name}'.");
        var unlocked = access.Vault;
        // BYOK spec, "Decisions": a vault she keeps discreet never uses her TensorX key, and while the page decides, no
        // external provider at all (the providers admin design §12). The operator's Ollama of .env stays open to it (ADR 0076).
        if ((index.Providers.Page is not null ? body.Provider != EmbeddingProviders.Internal : body.Provider == Byok.Provider)
            && (caller.Session?.IsDiscreet(access.Id) == true || unlocked.Discreet))
        {
            throw ApiErrors.BadRequest("A discreet vault's text stays on this server: it can only use the internal model.");
        }

        var key = await ChosenKeyAsync(body.Provider, caller, index, keys, ct);
        // An answer to what she was asked is stored also where the vault runs on it already; one that is there under a name
        // carried from .env keeps the name, and with it its vectors.
        var answers = unlocked.EmbeddingOffer is not null;
        var stored = answers && unlocked.EmbeddingProvider == body.Provider ? unlocked.EmbeddingAlias ?? body.Provider : body.Provider;
        if (answers || unlocked.Pending || unlocked.EmbeddingProvider != body.Provider || unlocked.EmbeddingKey != key?.Key || unlocked.EmbeddingKeyId != key?.Id)
        {
            var changed = !unlocked.Pending && unlocked.EmbeddingProvider != body.Provider;
            await catalog.SetEmbeddingProviderAsync(unlocked, stored, key?.Key, key?.Id, ct);
            index.CatchUp(unlocked);
            // The members' event (collab design §8.5); the name of the provider stays in the sealed meta.
            if (changed && await catalog.IsSharedAsync(null, unlocked.Id, ct))
            {
                await Sharing.VaultEvents.RecordAsync(db, unlocked.Id, Sharing.VaultEvents.ProviderChanged, null, catalog.Now, ct);
            }
        }

        return TypedResults.Ok(await ViewAsync(store, catalog, index, unlocked.Notes.Count, access, caller, ct));
    }

    /// <summary>The owner renames her vault (rename spec §1.4): no password, since it is undone by renaming again and
    /// removes no access. A member's alias answers 404, as on the other owner-only endpoints. Her open pairing codes go,
    /// also when the outcome isn't known; her sockets, of open tabs and of her API keys and devices, are renamed and
    /// told, also when the outcome isn't known (then, unless the vault was loaded again meanwhile, only told); members keep their alias and are told nothing. Nothing of the name is logged.</summary>
    private static async Task<NoContent> RenameVaultAsync(
        string vault, RenameVaultRequest body, EncryptedNoteStore store, VaultCatalog catalog, RequestCaller caller, AccountLimits limits,
        Pairings pairings, Sync.SyncHub hub, CancellationToken ct)
    {
        if (limits.AliasRename(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter);
        var name = VaultNames.Check(body.Name);
        var root = ApiPaths.Parse(vault, null, note: false);
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == root.Segments[0])
            ?? throw ApiErrors.NotFound($"You have no vault named '{root.Segments[0]}'.");
        if (!access.IsOwner) throw ApiErrors.NotFound($"You have no vault named '{access.Name}'.");
        if (access.IsSkillsVault) throw new ApiException(StatusCodes.Status409Conflict, "The vault Skills keeps its name.");
        if (string.Equals(name, access.Name, StringComparison.Ordinal)) return TypedResults.NoContent();
        try
        {
            await RenameOwnedVaultAsync(catalog, pairings, hub, caller.User, caller.UserKey!, access, name, ct);
        }
        // Exactly ArgumentException, her slot not found, as ApiErrors maps it: its subclasses come from bugs.
        catch (ArgumentException e) when (e.GetType() == typeof(ArgumentException))
        {
            throw ApiErrors.NotFound($"You have no vault named '{access.Name}'.");
        }
        catch (VaultNameTakenException)
        {
            if (await HiddenNames.ClashesWithHiddenAsync(caller, name, ct)) throw HiddenNames.Refusal();
            throw;
        }

        return TypedResults.NoContent();
    }

    /// <summary>Renames the user's own vault, with what a rename takes along: her open pairing codes go and her sockets
    /// are told, also when the outcome isn't known. The catalog's refusals, and <see cref="ArgumentException"/> for a
    /// slot not found, come out with neither.</summary>
    internal static async Task RenameOwnedVaultAsync(
        VaultCatalog catalog, Pairings pairings, Sync.SyncHub hub, User user, byte[] userKey, VaultAccess access, string name, CancellationToken ct)
    {
        try
        {
            await catalog.RenameVaultAsync(user.Id, userKey, access.Vault, name, ct);
        }
        // As the catalog has it: anything but a refusal may come after the commit. Her sockets are told too: the catalog
        // forgot the vault, so they keep the name they hold, but her tabs read the vault list again and take a new ticket.
        catch (Exception e) when (e is not (VaultNameTakenException or VaultBusyException or VaultDeletedException) && e.GetType() != typeof(ArgumentException))
        {
            pairings.DropAll(user.Id, signedOut: false);
            hub.VaultRenamed(user.Id, access.Id);
            throw;
        }

        // An open code would hand a device the old name, which no longer finds the vault.
        pairings.DropAll(user.Id, signedOut: false);
        hub.VaultRenamed(user.Id, access.Id, access.Name);
    }

    /// <summary>A vault as the caller sees it: the level from <see cref="EncryptedNoteStore.VaultInfoAsync"/>, the one her
    /// requests act at, and <c>canWrite</c> derived from it; the owner's member count, a member's own membership and
    /// whether she still has to OK its embedding provider (collab design §8.5).</summary>
    private static async Task<VaultView> ViewAsync(
        EncryptedNoteStore store, VaultCatalog catalog, SearchIndex index, int notes, VaultAccess access, RequestCaller caller, CancellationToken ct)
    {
        var (name, vault) = (access.Name, access.Vault);
        var info = await store.VaultInfoAsync(name, ct);
        var level = info?.Level ?? caller.Level(name) ?? AccessLevel.Read;
        var hold = vault.Pending ? null : index.HeldIn(vault);
        var members = access.Membership is null && access.IsOwner && info?.Shared == true ? await catalog.ActiveMemberCountAsync(access.Id, ct) : access.Membership is null ? 0 : (int?)null;
        return new VaultView(
            access.Id, name, notes, vault.EmbeddingProvider, vault.Pending, level >= AccessLevel.Write && access.ReadOnlyCode is null, level.ToString().ToLowerInvariant(), info?.Owner, info?.Shared ?? false,
            members, access.Membership?.Id, !vault.Pending && !EncryptedNoteStore.ProviderConsented(access), access.ReadOnlyCode == Refusals.OwnerInactive,
            access.ReadOnlyCode == Refusals.Closing ? access.Membership?.ClosingAt : null,
            access.Membership is { } membership ? await catalog.UsernameAsync(membership.Owner, ct) : null,
            access.Membership is null && access.IsOwner ? vault.Kind : null,
            caller.Session?.IsDiscreet(access.Id) ?? false,
            vault.Pending ? 0 : index.QueuedIn(vault),
            access.ReadOnlySeen.Mine, access.ReadOnlySeen.Owner, vault.NotForAi, Adult: vault.Adult,
            IndexingHeld: hold is null ? null : hold.Why == EmbeddingHoldReason.Budget ? "budget" : "rate", IndexingRenews: hold?.Renews,
            AgentsRead: vault.Kind == VaultKinds.WebDav ? vault.Drive is { AgentsRead: true } : null,
            // A discreet vault's text stays on this server while the page decides: nothing to ask (SetEmbeddingsAsync).
            EmbeddingsOffer: access.IsOwner && access.Membership is null && !(index.Providers.Page is not null && (vault.Discreet || caller.Session?.IsDiscreet(access.Id) == true))
                ? vault.EmbeddingOffer : null);
    }

    /// <summary>The vaults the caller marked Not for AI for herself; none for a key, which has no user key to open them with.</summary>
    internal static async Task<IReadOnlySet<string>> MineNotForAiAsync(RequestCaller caller, NotForAiVaults notForAi, CancellationToken ct) =>
        caller is { User: { } user, UserKey: { } userKey, Session: not null }
            ? await notForAi.ReadAsync(user.Id, userKey, ct)
            : new HashSet<string>(StringComparer.Ordinal);

    /// <summary>
    /// Not for AI (ADR 0144), her sessions only: on her own vault the owner's mark, for everyone who reaches it; on a vault
    /// shared with her, her own mark, for herself, which leaves the owner's as it is. It is a recommendation the web app
    /// and agents are told of, not a lock: nothing it marks is refused to a key.
    /// </summary>
    private static async Task<Ok<VaultView>> SetNotForAiAsync(
        string vault, SetNotForAiRequest body, EncryptedNoteStore store, VaultCatalog catalog, SearchIndex index, RequestCaller caller,
        NotForAiVaults notForAi, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == root.Segments[0])
            ?? throw ApiErrors.NotFound($"There is no vault '{root.Segments[0]}'.");
        if (access.IsOwner && access.Membership is null)
        {
            await catalog.SetNotForAiAsync(access.Vault, body.NotForAi, ct);
        }
        else
        {
            try
            {
                await notForAi.SetAsync(caller.User!.Id, caller.UserKey!, access.Id, body.NotForAi, ct);
            }
            catch (NotForAiConflictException e)
            {
                throw new ApiException(StatusCodes.Status409Conflict, e.Message);
            }
        }

        var mine = await MineNotForAiAsync(caller, notForAi, ct);
        return TypedResults.Ok(await ViewAsync(store, catalog, index, access.Vault.Pending ? 0 : access.Vault.Notes.Count, access, caller, ct) with { NotForAiMine = mine.Contains(access.Id) });
    }

    /// <summary>
    /// The key for <paramref name="provider"/>: her own, with its id, for <see cref="Byok.Provider"/> where it is offered
    /// (400 without one saved), null for a provider of this server; 400 for any other name.
    /// </summary>
    private static async Task<SavedKey?> ChosenKeyAsync(string provider, RequestCaller caller, SearchIndex index, EmbeddingsKeys keys, CancellationToken ct)
    {
        if (index.Providers.Page is { } access) return await ChosenOnPageAsync(provider, caller, await access.PageAsync(ct), keys, ct);
        if (provider == Byok.Provider && index.Providers.Byok is not null)
        {
            return await keys.GetAsync(caller.User!.Id, caller.UserKey!, ct) ?? throw ApiErrors.BadRequest("Save your TensorX key in Settings, External first.");
        }

        if (index.Providers.Get(provider) is null)
        {
            throw ApiErrors.BadRequest($"This server has no embedding provider '{provider}'; it has {string.Join(", ", index.Providers.All.Select(p => p.Name))}.");
        }

        return null;
    }

    /// <summary>
    /// As <see cref="ChosenKeyAsync"/> while the page decides: the internal model; a provider type while one of its
    /// connections serves her, the vault's owner (a <c>pick</c> row only the people picked); her own TensorX key while a
    /// row allows own keys. Any other name, an alias carried from <c>.env</c> included, is 400: a vault keeps such a name
    /// only as long as it never changes.
    /// </summary>
    private static async Task<SavedKey?> ChosenOnPageAsync(string provider, RequestCaller caller, EmbeddingsPage page, EmbeddingsKeys keys, CancellationToken ct)
    {
        if (provider == Byok.Provider && page.OwnKeys)
        {
            return await keys.GetAsync(caller.User!.Id, caller.UserKey!, ct) ?? throw ApiErrors.BadRequest("Save your TensorX key in Settings, External first.");
        }

        if (provider != EmbeddingProviders.Internal && (provider == Byok.Provider || page.For(provider, caller.User!.Id) is null))
        {
            IEnumerable<string> names = [EmbeddingProviders.Internal, .. page.ServingFor(caller.User!.Id).Select(c => c.Type.Id), .. page.OwnKeys ? [Byok.Provider] : Array.Empty<string>()];
            throw ApiErrors.BadRequest($"This server has no embedding provider '{provider}'; it has {string.Join(", ", names)}.");
        }

        return null;
    }

    private static async Task<Created<VaultView>> CreateVaultAsync(
        CreateVaultRequest body, RequestCaller caller, VaultCatalog catalog, SearchIndex index, EmbeddingsKeys keys, CancellationToken ct)
    {
        var name = VaultNames.Check(body.Name);
        // Only a mount kind can be asked for: Skills is made by the server, and Wikipedia articles are external notes in
        // any vault, not a kind of vault (external notes design §3).
        var kind = body.Kind;
        // A drive needs its server first: the endpoint of the sidebar's "Add a drive" makes it.
        if (kind == VaultKinds.WebDav) throw ApiErrors.BadRequest("Add a drive from the sidebar: a drive needs its server first.");
        if (kind is not null && !VaultKinds.IsMount(kind)) throw ApiErrors.BadRequest($"'{kind}' is not a kind of vault you can make.");

        // The provider before the vault, so that one refused leaves no vault. Only a provider named puts a vault on
        // TensorX (BYOK spec, "Decisions"): the dialog names it when its box is ticked; any other create stays on the
        // server's default.
        var provider = body.Provider;
        var key = provider is null ? null : await ChosenKeyAsync(provider, caller, index, keys, ct);

        UnlockedVault created;
        try
        {
            created = await catalog.CreateForUserAsync(name, caller.User!.Id, caller.UserKey!, ct, caller.CredentialReadAt, kind: kind);
        }
        catch (VaultNameTakenException)
        {
            if (await HiddenNames.ClashesWithHiddenAsync(caller, name, ct)) throw HiddenNames.Refusal();
            throw;
        }

        if (provider is not null && (provider != created.EmbeddingProvider || key is not null || created.EmbeddingOffer is not null))
        {
            await catalog.SetEmbeddingProviderAsync(created, provider, key?.Key, key?.Id, ct);
            index.CatchUp(created);
        }

        return TypedResults.Created($"/api/vaults/{Uri.EscapeDataString(name)}/tree", new VaultView(created.Id, name, 0, created.EmbeddingProvider, Pending: false, CanWrite: true, Members: 0, Kind: kind, EmbeddingsOffer: created.EmbeddingOffer));
    }

    /// <summary>The vault with every note, its history, trash, checkpoints and embeddings, for good. A drive answers whether
    /// the app password a sign-in made for it was revoked on its server (WebDAV drives design §8).</summary>
    private static async Task<Results<NoContent, Ok<DriveRemovalView>>> DeleteVaultAsync(
        string vault, DeleteVaultRequest body, HttpContext http, RequestCaller caller, Deletion deletion, Sessions sessions, AccountLimits limits,
        DriveStore drives, NextcloudLogin login, ILogger<DriveStore> log, CancellationToken ct)
    {
        // The same budget as the other password checks behind a session.
        if (limits.PasswordCheck(caller.User!.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        if ((await caller.OpenVaultsAsync(ct)).Any(v => v.Name == vault && v.IsSkillsVault))
        {
            throw new ApiException(StatusCodes.Status409Conflict, "The vault Skills can't be deleted: it holds your skills. Remove single skills instead.");
        }

        var hidden = await caller.HiddenIdsAsync(ct);
        // Read before the deletion takes them: a drive's settings hold what to revoke.
        var drive = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(v => v.Name == vault && v.IsOwner && v.Vault.Kind == VaultKinds.WebDav)?.Vault;
        var settings = drive is null ? null : await DrivesApi.RemovedSettingsAsync(drive, drives, log, ct);
        // A wrong password throws; null is a right one and no such vault (or one the session hides).
        var deleted = await deletion.DeleteVaultAsync(caller.User!, caller.UserKey!, vault, new(body.Password, body.Code), body.Confirm, hidden, ct);
        await AccountApi.PasswordGivenAsync(http, sessions, ct);
        if (deleted is null) throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        if (drive is null) return TypedResults.NoContent();
        return TypedResults.Ok(new DriveRemovalView(await DrivesApi.RevokeRemovedAsync(settings, login)));
    }

    /// <summary>What re-encrypting the vault would take access from, for the owner to see before deciding, and whom
    /// she shares it with. Owner-only: a member's alias answers 404, and she sees no member list (collab design §8.6).</summary>
    private static async Task<Ok<VaultAccessView>> AccessAsync(string vault, RequestCaller caller, Rekeying rekeying, CancellationToken ct)
    {
        var hidden = await caller.HiddenIdsAsync(ct);
        var list = await rekeying.AccessAsync(caller.User!, caller.UserKey!, vault, hidden, ct)
            ?? throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        return TypedResults.Ok(new VaultAccessView(list.ApiKeys, list.DeviceKeys, list.Connections, [.. list.Members.Select(m => new MemberAccessView(
            m.Id, m.Label, Sharing.MemberRoles.ToText(m.Role), m.Status, m.Confirm, m.AcceptedAt, m.RedeemedAt, m.ExpiresAt,
            [.. m.Credentials.Select(c => new MemberCredentialView(c.Name, c.Kind, c.LastUsedAt))]))],
            [.. list.Left.Select(d => new DepartureView(d.Label, d.LeftAt))], list.Shares));
    }

    /// <summary>The vault under a new vault key; the answer waits for it. API keys with the vault are revoked and apps
    /// that list it disconnected: they can't be given the new key without their owner.</summary>
    private static async Task<Ok<RekeyVaultView>> RekeyVaultAsync(
        string vault, RekeyVaultRequest body, HttpContext http, RequestCaller caller, Rekeying rekeying, Sessions sessions, AccountLimits limits,
        Pairings pairings, VaultCatalog catalog, Sync.SyncHub hub, CancellationToken ct)
    {
        // The same budget as the other password checks behind a session.
        if (limits.PasswordCheck(caller.User!.Username) is { } retryAfter) throw ApiErrors.TooManyPasswordChecks(retryAfter);
        // Before the try: a failure to open the vaults has checked no password, so it drops no pairing.
        var hidden = await caller.HiddenIdsAsync(ct);
        // A wrong password throws; null is a right one and no such vault (or one the session hides).
        RekeySummary? summary;
        var passwordRight = true;
        try
        {
            summary = await rekeying.RekeyVaultAsync(caller.User!, caller.UserKey!, vault, new(body.Password, body.Code), hidden, ct);
        }
        catch (WrongPasswordException)
        {
            passwordRight = false;
            throw;
        }
        finally
        {
            // An open code would make a key after the run, which revoked the vault's keys; also when the client went
            // away and the run goes on without the request, or the run failed part-way.
            if (passwordRight) pairings.DropAll(caller.User!.Id, signedOut: false);
        }

        await AccountApi.PasswordGivenAsync(http, sessions, ct);
        if (summary is null) throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        // Its tag changed: the copies holding it, the members' too, bring it in line now rather than at their next contact.
        if (await catalog.FindForUserAsync(caller.User!.Id, caller.UserKey!, vault, CancellationToken.None) is { } vaultId)
        {
            await hub.VaultRekeyedAsync(vaultId, CancellationToken.None);
        }

        return TypedResults.Ok(new RekeyVaultView(summary.RevokedApiKeys.Count, summary.DisconnectedConnections.Count, summary.WithdrawnInvitations, summary.RevokedShares.Count));
    }

    private static async Task<Ok<TreeView>> TreeAsync(string vault, INoteStore store, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        await RequireVaultAsync(store, root, ct);
        if (await store.VaultInfoAsync(root.Segments[0], ct) is { Drive: true }) return TypedResults.Ok(await DriveTreeAsync(root, store, ct));
        // Each note read whole for its time of writing (in memory in the vault's store); one gone in between is left out.
        var stored = new List<StoredNote>();
        foreach (var path in await store.ListNotesUnderAsync(root, ct))
        {
            if (await store.GetAsync(path, ct) is { } found) stored.Add(found);
        }

        var notes = stored.Select(n => new Note(n.Path, n.Content)).ToList();
        var attachments = await StoreAttachments.UnderAsync(store, root, ct);
        // Here, not in TreeOf: a checkpoint's tree shows the archive as it was.
        var archived = Archived(notes, attachments).ToList();
        var files = archived.Count(f => !FolderMarker.Is(f.Path));
        var summary = files == 0 ? null : new ArchiveSummary(files, archived.Sum(f => f.Bytes));
        // TryAdd, not ToDictionary: a note and an attachment at one path (which the stores keep from happening) mustn't fail the tree.
        var written = new Dictionary<VaultPath, DateTime>();
        foreach (var (path, at) in stored.Select(n => (n.Path, n.LastWriteAt)).Concat(attachments.Select(a => (a.Path, a.LastWriteAt))))
            written.TryAdd(path, at);
        var created = new Dictionary<VaultPath, DateTime>();
        foreach (var (path, at) in stored.Select(n => (n.Path, NoteCreation.Of(n).At)).Concat(attachments.Select(a => (a.Path, CreatedAt(a)))))
            created.TryAdd(path, at);
        var marks = stored.Where(n => n.ReadOnly.Mine || n.ReadOnly.Owner || n.NotForAi.Mine || n.NotForAi.Owner).ToDictionary(n => n.Path, n => (n.ReadOnly, n.NotForAi));
        // Read with the note already: an article's source costs the tree nothing more.
        var sourced = stored.Where(n => n.Source is not null).ToDictionary(n => n.Path, n => n.Source!.Type);
        var tree = TreeOf(
            root, notes.Where(n => !ArchiveFolder.Contains(n.Path)), attachments.Where(a => !ArchiveFolder.Contains(a.Path)),
            p => written.TryGetValue(p, out var at) ? at : null, p => created.TryGetValue(p, out var at) ? at : null,
            p => marks.GetValueOrDefault(p), p => sourced.GetValueOrDefault(p));
        return TypedResults.Ok(new TreeView(tree, await store.CountDamagedAsync(root, ct), summary));
    }

    /// <summary>A drive's tree from its listing alone (the WebDAV drives design §6.1: opening a folder never asks the
    /// server): each file's name, size and time as the server listed them, no file read.</summary>
    private static async Task<TreeView> DriveTreeAsync(VaultPath root, INoteStore store, CancellationToken ct)
    {
        var notes = await store.ListNoteStampsAsync(root, ct);
        var files = await StoreAttachments.UnderAsync(store, root, ct);
        var written = new Dictionary<VaultPath, DateTime>();
        foreach (var (path, at) in notes.Where(n => n.At is not null).Select(n => (n.Path, n.At!.Value)).Concat(files.Select(f => (f.Path, f.LastWriteAt))))
            written.TryAdd(path, at);
        var tree = TreeOf(
            root, notes.Select(n => (n.Path, new TreeNote(n.Path.Name, n.Path.Value, n.Size, WrittenAt: n.At))).Concat(files.Select(f => (f.Path, TreeFile(f)))),
            p => written.TryGetValue(p, out var at) ? at : null, null);
        return new TreeView(tree, 0, null);
    }

    /// <summary>The notes and attachments in an archive, each with its size as <c>du</c> counts it, its kind, and an
    /// attachment's last write (a note's takes reading it).</summary>
    internal static IEnumerable<ArchivedFile> Archived(IEnumerable<Note> notes, IEnumerable<StoredAttachment> attachments) =>
        notes.Where(n => ArchiveFolder.Contains(n.Path))
            .Select(n => new ArchivedFile(n.Path, Encoding.UTF8.GetByteCount(n.Content), null, "note"))
            .Concat(attachments.Where(a => ArchiveFolder.Contains(a.Path))
                .Select(a => new ArchivedFile(a.Path, a.Current.Size, a.LastWriteAt, AttachmentFormat.KindOf(a.Path.Value))));

    internal sealed record ArchivedFile(VaultPath Path, long Bytes, DateTime? WrittenAt, string Kind);

    /// <summary>The vault's archive item by item (see <see cref="ArchiveView"/>), for whoever may read the vault.</summary>
    private static async Task<Ok<ArchiveView>> ArchiveAsync(string vault, INoteStore store, RequestCaller caller, TimeProvider time, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        await RequireVaultAsync(store, root, ct);
        var archive = ArchiveFolder.Of(root.Segments[0]);
        var stamped = new Dictionary<VaultPath, List<ArchivedFile>>();
        var loose = new List<ArchiveItem>();
        foreach (var file in Archived(await store.ReadNotesUnderAsync(archive, ct), await StoreAttachments.UnderAsync(store, archive, ct)))
        {
            // The outermost stamped name wins: what a stamped folder holds is part of it, stamped or not.
            var at = Enumerable.Range(2, file.Path.Segments.Count - 2).FirstOrDefault(i => ArchiveFolder.TryParseStamp(file.Path.Segments[i], out _, out _));
            if (at == 0)
            {
                if (FolderMarker.Is(file.Path)) continue;
                // A Note carries no write time: a loose note, put there by hand, not by archive, costs a read each.
                var written = file.WrittenAt ?? (await store.GetAsync(file.Path, ct))?.LastWriteAt;
                loose.Add(new ArchiveItem(file.Path.Value, file.Path.Name, Original(file.Path, file.Path.Name), written, false, 1, file.Bytes, file.Kind));
                continue;
            }

            var item = file.Path.Segments.Take(at + 1).Aggregate(VaultPath.Root, (p, s) => p.Child(s));
            if (!stamped.TryGetValue(item, out var held)) stamped[item] = held = [];
            held.Add(file);
        }

        var items = stamped
            .Select(s =>
            {
                ArchiveFolder.TryParseStamp(s.Key.Name, out var original, out var local);
                var at = Utc(local, time.LocalTimeZone);
                return s.Value is [{ } file] && file.Path == s.Key
                    ? new ArchiveItem(s.Key.Value, s.Key.Name, Original(s.Key, original), at, false, 1, file.Bytes, file.Kind)
                    : new ArchiveItem(s.Key.Value, s.Key.Name, Original(s.Key, original), at, true, s.Value.Count(f => !FolderMarker.Is(f.Path)), s.Value.Sum(f => f.Bytes), "folder");
            })
            .OrderByDescending(i => i.ArchivedAt).ThenBy(i => i.Path, TextOrder.Default)
            .Concat(loose.OrderByDescending(i => i.ArchivedAt).ThenBy(i => i.Path, TextOrder.Default))
            .ToList();
        return TypedResults.Ok(new ArchiveView(items, caller.CanWrite(root.Segments[0])));
    }

    /// <summary>Where an archived path was: its folders below the archive, below the vault instead, named <paramref name="name"/>.</summary>
    private static string Original(VaultPath archived, string name) =>
        archived.Segments.Skip(2).SkipLast(1).Aggregate(VaultPath.Root.Child(archived.Segments[0]), (p, s) => p.Child(s)).Child(name).Value;

    /// <summary>A stamp's local time in UTC; null for one the zone skips (no stamp the server gave).</summary>
    private static DateTime? Utc(DateTime local, TimeZoneInfo zone) => zone.IsInvalidTime(local) ? null : TimeZoneInfo.ConvertTimeToUtc(local, zone);

    /// <summary>The folder <paramref name="dir"/> and everything below it as a tree; the checkpoints' tree is built the same way,
    /// without times or flags.</summary>
    internal static TreeFolder TreeOf(VaultPath dir, IEnumerable<Note> notes, IEnumerable<StoredAttachment> attachments) =>
        TreeOf(dir, notes.Select(n => (n.Path, new TreeNote(n.Path.Name, n.Path.Value, Encoding.UTF8.GetByteCount(n.Content))))
            .Concat(attachments.Select(a => (a.Path, TreeFile(a)))), null, null);

    /// <summary>The live tree: each note with its flag and <paramref name="writtenAt"/>'s time, each folder as new as the newest
    /// file below it; each file with <paramref name="createdAt"/>'s time, each folder as old as the oldest file below it; each
    /// note a source wrote marked with that source's type, as <paramref name="sourced"/> gives it.</summary>
    internal static TreeFolder TreeOf(
        VaultPath dir, IEnumerable<Note> notes, IEnumerable<StoredAttachment> attachments, Func<VaultPath, DateTime?> writtenAt, Func<VaultPath, DateTime?> createdAt,
        Func<VaultPath, (ReadOnlySeen ReadOnly, ReadOnlySeen NotForAi)> marks, Func<VaultPath, string?> sourced) =>
        TreeOf(dir, notes.Select(n => (n.Path, new TreeNote(
                n.Path.Name, n.Path.Value, Encoding.UTF8.GetByteCount(n.Content), WrittenAt: writtenAt(n.Path), Flag: Flags.Of(n.Content)?.Name, CreatedAt: createdAt(n.Path),
                Source: sourced(n.Path) is null ? null : true, External: sourced(n.Path)).Marked(marks(n.Path).ReadOnly, marks(n.Path).NotForAi)))
            .Concat(attachments.Select(a => (a.Path, TreeFile(a).Marked(a.ReadOnly, a.NotForAi) with { CreatedAt = createdAt(a.Path) }))), writtenAt, createdAt);

    /// <summary>When an attachment came into being: its oldest version kept (the history keeps the last ones only).</summary>
    private static DateTime CreatedAt(StoredAttachment file) => file.History.Count > 0 ? file.History[^1].WrittenAt : file.LastWriteAt;

    private static TreeNote TreeFile(StoredAttachment file) =>
        new(file.Path.Name, file.Path.Value, file.Current.Size, AttachmentFormat.KindOf(file.Path.Value), file.Current.MediaType, file.Current.Version, file.LastWriteAt);

    private static TreeFolder TreeOf(
        VaultPath dir, IEnumerable<(VaultPath Path, TreeNote File)> below, Func<VaultPath, DateTime?>? writtenAt, Func<VaultPath, DateTime?>? createdAt)
    {
        below = below.ToList();
        var depth = dir.Segments.Count;
        var groups = below.GroupBy(n => n.Path.Segments.Count > depth + 1).ToDictionary(g => g.Key, g => g.ToList());
        var folders = groups.GetValueOrDefault(true, [])
            .GroupBy(n => n.Path.Segments[depth], StringComparer.Ordinal)
            .OrderBy(g => g.Key, TextOrder.Default)
            .Select(g => TreeOf(dir.Child(g.Key), g, writtenAt, createdAt))
            .ToList();
        // A folder marker keeps its folder in the tree (it reached here through it) but is never one of its files.
        var files = groups.GetValueOrDefault(false, [])
            .Where(n => !FolderMarker.Is(n.Path))
            .OrderBy(n => n.Path.Name, TextOrder.Default)
            .Select(n => n.File)
            .ToList();
        // Every file below counts, folder markers too: an empty folder is as new as its marker.
        return new TreeFolder(
            dir.Name, dir.Value, folders, files, writtenAt is null ? null : below.Max(n => writtenAt(n.Path)), createdAt is null ? null : below.Min(n => createdAt(n.Path)));
    }

    /// <summary><c>version</c>: a token from the note's history, to read that version instead of the current one
    /// (as <c>cat --version</c>); the web app diffs against it for the agent banner and the Activity sheet. A version
    /// of a note at this path that is in the trash now is found there too (never <c>current</c>), for a session only: the
    /// trash is the owner's, and keys never read a removed note's text.</summary>
    private static async Task<Ok<NoteView>> ReadAsync(
        string vault, string? path, string? version, RequestCaller caller, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, note: true);
        var note = await store.GetAsync(notePath, ct);
        if (version is null) return TypedResults.Ok(await NoteView.FromAsync(note ?? throw await MissingAsync(store, notePath, ct), labels, ct));

        // The same lookup as INoteReader.ReadVersionAsync (Versions.Find), with the version's writer and time.
        var found = note is null ? null : NoteHistory.Versions(note).FirstOrDefault(v => v.Version == version);
        if (found is null && caller.Kind == CallerKind.Session)
        {
            found = (await store.ListTrashAsync(notePath, ct))
                .Where(t => t.Note.Path == notePath)
                .SelectMany(t => NoteHistory.Versions(t.Note))
                .FirstOrDefault(v => v.Version == version) is { } trashed ? trashed with { Current = false } : null;
        }

        if (found is null)
        {
            throw note is null ? await MissingAsync(store, notePath, ct) : ApiErrors.NotFound($"{notePath.Value} has no version {version} (its history lists them).");
        }

        var (writer, kind) = await labels.RenderAsync(notePath.Segments[0], found.Writer, found.Ref, ct);
        return TypedResults.Ok(new NoteView(notePath.Value, found.Content, found.Version, writer, found.WrittenAt, found.Current, kind, note?.ReadOnly.Mine ?? false, note?.ReadOnly.Owner ?? false, note?.NotForAi.Mine ?? false, note?.NotForAi.Owner ?? false, note?.Source is not null, note?.Source?.Type));
    }

    private static async Task<Results<Created<NoteView>, Ok<NoteView>, Conflict<ConflictView>>> WriteAsync(
        string vault, string? path, PutNoteRequest body, RequestCaller caller, INoteStore store, NoteWriter writer, WriterLabels labels, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, note: true);
        await RequireVaultAsync(store, notePath, ct);
        Refuse(caller, "write", notePath);
        // Before the read below, which for a drive's file asks its server: a drive is read-only whether it answers or not.
        if (await store.VaultInfoAsync(notePath.Segments[0], ct) is { Drive: true }) throw new VaultReadOnlyException(Refusals.DriveReadOnly, Refusals.DriveIsReadOnly(notePath.Segments[0]));
        var bytes = Encoding.UTF8.GetByteCount(body.Content.Replace("\r\n", "\n", StringComparison.Ordinal));
        if (bytes > NoteWriter.MaxBytes)
        {
            throw new ApiException(StatusCodes.Status413PayloadTooLarge, $"A note can have at most {NoteWriter.MaxBytes} bytes (1 MiB); this one would have {bytes}.");
        }

        // Asked first, so that a conflict answers with the note as it is; the writer checks again when it writes.
        var existing = await store.GetAsync(notePath, ct);
        if (existing is not null && existing.Version != body.Version) return Conflict(existing, body.Version);
        if (existing is null && body.Version is not null) throw await MissingAsync(store, notePath, ct);

        var result = await writer.WriteAsync(notePath.Value, body.Content, body.Version, ct, again: body.Again);
        var now = await store.GetAsync(notePath, ct);
        if (result.IsError)
        {
            // Another write came in between the check and this one.
            if (now is not null && now.Version != existing?.Version) return Conflict(now, body.Version);
            if (now is null && body.Version is not null) throw await MissingAsync(store, notePath, ct);
            throw ApiErrors.BadRequest(result.Output);
        }

        var view = await NoteView.FromAsync(now!, labels, ct);
        return existing is null ? TypedResults.Created(ApiPaths.Url("notes", notePath), view) : TypedResults.Ok(view);
    }

    internal static Conflict<ConflictView> Conflict(StoredNote current, string? version)
    {
        KumbuMetrics.WriteConflict(KumbuMetrics.WriteVia.Api);
        return TypedResults.Conflict(new ConflictView(
            version is null
                ? $"{current.Path.Value} exists already; to overwrite it, send its version."
                : $"{current.Path.Value} has changed since version {version} (it is now {current.Version}).",
            new CurrentNoteView(current.Content, current.Version)));
    }

    /// <summary><c>version</c>: trash the note only if it is still at that version, else 409 with the note as it is
    /// now (as a stale <c>PUT</c>). Without it, whatever version the note is at.</summary>
    private static async Task<Results<NoContent, Conflict<ConflictView>>> DeleteAsync(
        string vault, string? path, string? version, RequestCaller caller, INoteStore store, NoteWriter writer, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, note: true);
        await RequireVaultAsync(store, notePath, ct);
        Refuse(caller, "rm", notePath);
        if (await store.GetAsync(notePath, ct) is null) throw await MissingAsync(store, notePath, ct);

        var result = await writer.RemoveAsync(notePath, ct, version);
        if (!result.IsError) return TypedResults.NoContent();
        if (version is not null)
        {
            // Changed since the version the caller saw (checked on the state that would have been trashed), or meanwhile.
            if (await store.GetAsync(notePath, ct) is { } now && now.Version != version) return Conflict(now, version);
            if (await store.GetAsync(notePath, ct) is null) throw await MissingAsync(store, notePath, ct);
        }

        throw new ApiException(StatusCodes.Status409Conflict, result.Output);
    }

    /// <summary>The two paths of a move or a copy, checked as every path from a client is.</summary>
    private static (VaultPath Source, VaultPath Target) Paths(string from, string to)
    {
        if (!VaultPath.TryParse(from, out var source) || source.Segments.Count < 2)
        {
            throw ApiErrors.BadRequest("'from' is the path of a note or folder in a vault, e.g. /Work/plan.md or /Work/projects/.");
        }

        if (!VaultPath.TryParse(to, out var target) || target.IsRoot) throw ApiErrors.BadRequest("'to' is a path in a vault, e.g. /Work/archive/plan.md.");
        if (from.Contains('\\') || to.Contains('\\')) throw ApiErrors.BadRequest("Paths separate folders with '/', not '\\'.");
        // As in URL paths: a path names one place exactly, never one reached by stepping up.
        if (new[] { from, to }.SelectMany(p => p.Split('/')).Any(seg => seg is "." or ".."))
        {
            throw ApiErrors.BadRequest("Paths may not contain '.' or '..' segments.");
        }

        return (source, target);
    }

    /// <summary>A copy, or a move into another vault, as <c>cp</c> and <c>mv</c> make them (ADR 0103).</summary>
    private static async Task<Ok<MovedView>> CopyAsync(CopyRequest body, INoteStore store, TreeWriter trees, CancellationToken ct)
    {
        var (source, target) = Paths(body.From, body.To);
        await RequireVaultAsync(store, source, ct);
        await RequireVaultAsync(store, target, ct);
        return await CopyOrMoveAsync(store, trees, source, body.From.EndsWith('/'), target, body.To.EndsWith('/'), body.FreeName, exact: false, move: false, ct);
    }

    private static async Task<Ok<MovedView>> CopyOrMoveAsync(
        INoteStore store, TreeWriter trees, VaultPath source, bool sourceIsFolder, VaultPath target, bool targetIsFolder, bool freeName, bool exact, bool move, CancellationToken ct)
    {
        var command = move ? "mv" : "cp";
        if (await Cp.SourceProblemAsync(store, command, source, sourceIsFolder, target, ct) is { } problem)
        {
            if (problem.Code is not null) throw Refused(problem);
            throw problem.Kind == ShellErrorKind.NotFound ? await MissingAsync(store, source, ct) : ApiErrors.BadRequest(problem.Output);
        }

        // Exact: the client chose the whole path, so the copy goes there or nowhere, never into a folder found there.
        var to = exact ? target : await CopyTarget.ResolveAsync(store, source, sourceIsFolder, target, targetIsFolder, freeName, ct);
        var change = move ? await trees.MoveAcrossAsync(source, to, ct)
            : to.Vault == source.Vault ? await trees.CopyAsync(source, to, deep: true, overwrite: false, ct)
            : await trees.CopyAcrossAsync(source, to, ct);
        var result = change.Result;
        if (result.Code is not null) throw Refused(result);
        if (result.IsError) throw result.Kind == ShellErrorKind.Invalid ? ApiErrors.BadRequest(result.Output) : new ApiException(StatusCodes.Status409Conflict, result.Output);
        return TypedResults.Ok(new MovedView(result.Output, to.Value, result.Version?.Token));
    }

    private static async Task<Ok<MovedView>> MoveAsync(MoveRequest body, RequestCaller caller, INoteStore store, NoteMover mover, TreeWriter trees, CancellationToken ct)
    {
        var (source, target) = Paths(body.From, body.To);
        await RequireVaultAsync(store, source, ct);
        Refuse(caller, "mv", source);
        if (target.Vault != source.Vault)
        {
            await RequireVaultAsync(store, target, ct);
            return await CopyOrMoveAsync(store, trees, source, body.From.EndsWith('/'), target, body.To.EndsWith('/'), freeName: false, body.Exact, move: true, ct);
        }

        // The trailing '/' says "the folder", as in mv: a mistyped note name never moves a folder.
        var folder = body.From.EndsWith('/');
        if (!folder && body.To.EndsWith('/')) target = target.Child(source.Name);
        var file = await StoreAttachments.GetAsync(store, source, ct);
        if (await store.GetAsync(source, ct) is null && file is null
            && (await store.ListNotesUnderAsync(source, ct)).Count == 0 && (await StoreAttachments.UnderAsync(store, source, ct)).Count == 0)
        {
            throw await MissingAsync(store, source, ct);
        }

        // A name that contradicts the file's bytes is the request's fault, not the vault's state.
        if (!folder && file is not null && AttachmentFormat.RenameProblem(source, file.Current.MediaType, file.Current.Size, target, await store.SkillsVaultAsync(ct)) is { } renameProblem)
        {
            throw ApiErrors.BadRequest(renameProblem + ".");
        }

        var result = folder
            ? await mover.MoveFolderAsync(source, target, !body.KeepLinks, "mv", body.Exact, ct)
            : await mover.MoveAsync(source, target, !body.KeepLinks, "mv", body.Exact, ct);
        // The source exists and the request is well-formed, so what's left is the vault's state in the way: a
        // target that exists, a folder into itself, a note where a folder is needed, a change meanwhile.
        // A refusal the move found on its way (its target, a path in a folder) is the caller's, not the vault's.
        if (result.Code is not null) throw Refused(result);
        if (result.IsError) throw new ApiException(StatusCodes.Status409Conflict, result.Output);
        return TypedResults.Ok(new MovedView(result.Output, result.Version?.Path, result.Version?.Token));
    }

    /// <summary>A folder in a vault's archive with every note, file and folder marker below it to the trash, in one batch
    /// (as WebDAV's <c>DELETE</c>), with <c>rm</c>'s rules: the caller's right to write, and to maintain if a structural
    /// file lies below. A published note in it the caller may not withdraw refuses the whole batch (403), and nothing
    /// goes. For the web app's archive only, so a session's: elsewhere a folder goes as <c>rm -r</c> or WebDAV take it.</summary>
    private static async Task<NoContent> TrashFolderAsync(TrashFolderRequest body, INoteStore store, TreeWriter trees, CancellationToken ct)
    {
        if (!body.Path.EndsWith('/') || !VaultPath.TryParse(body.Path, out var folder) || folder.Segments.Count < 2)
        {
            throw ApiErrors.BadRequest("'path' is the path of a folder in a vault, ending in '/', e.g. /Work/Plans/.");
        }

        if (body.Path.Contains('\\')) throw ApiErrors.BadRequest("Paths separate folders with '/', not '\\'.");
        // As in URL paths: a path names one place exactly, never one reached by stepping up.
        if (body.Path.Split('/').Any(seg => seg is "." or "..")) throw ApiErrors.BadRequest("Paths may not contain '.' or '..' segments.");
        // The archive itself is no folder to trash: what it holds goes item by item.
        if (folder == ArchiveFolder.Of(folder.Segments[0])) throw ApiErrors.BadRequest($"The archive itself can't go to the trash, only what it holds, e.g. /{folder.Segments[0]}/_archive/Manual 2026-11-08 213005/.");

        await RequireVaultAsync(store, folder, ct);
        // The trailing '/' says "the folder": a file of that name is not one.
        if (await store.GetAsync(folder, ct) is not null || await StoreAttachments.GetAsync(store, folder, ct) is not null)
        {
            throw ApiErrors.BadRequest($"{folder.Value} is a file, not a folder.");
        }

        var removed = (await trees.RemoveAsync(folder, ct)).Result;
        if (removed.Code is not null) throw Refused(removed);
        if (removed.Kind == ShellErrorKind.NotFound) throw ApiErrors.NotFound($"There is no folder at {folder.Value}.");
        if (removed.IsError) throw new ApiException(StatusCodes.Status409Conflict, removed.Output);
        return TypedResults.NoContent();
    }

    /// <summary>The links of a note; an attachment holds none (its <c>backlinks</c> are the notes that lead to it).</summary>
    private static async Task<Ok<LinkView[]>> LinksAsync(string vault, string? path, INoteStore store, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment);
        if (notePath.IsAttachment)
        {
            return await StoreAttachments.GetAsync(store, notePath, ct) is not null ? TypedResults.Ok(Array.Empty<LinkView>()) : throw await MissingAsync(store, notePath, ct);
        }

        var content = await store.ReadAsync(notePath, ct) ?? throw await MissingAsync(store, notePath, ct);
        return TypedResults.Ok(await LinkViewsAsync(store, notePath, content, ct));
    }

    /// <summary>The links of a note, resolved against <paramref name="notes"/>: the vault, or a checkpoint's view of it.
    /// A checkpoint keeps no sources: its links name none.</summary>
    internal static async Task<LinkView[]> LinkViewsAsync(INoteReader notes, VaultPath path, string content, CancellationToken ct)
    {
        var links = await NoteLinks.OfAsync(notes, path, content, ct);
        var external = notes is INoteStore store
            ? await ExternalsAsync(store, links.Where(l => l.Resolution.Kind == LinkKind.Note && l.Resolution.Target is not null).Select(l => l.Resolution.Target!), ct)
            : [];
        return [.. links.Select(l => new LinkView(
            l.Link.Line + 1,
            l.Link.Raw,
            l.Link.Target,
            KindText(l.Resolution.Kind),
            l.Resolution.Target?.Value,
            l.Resolution.Kind == LinkKind.Ambiguous ? [.. l.Resolution.Candidates.Select(c => c.Value).Order(TextOrder.Default)] : [],
            l.Resolution.Kind == LinkKind.Note && l.Resolution.Target is { } target ? external.GetValueOrDefault(target) : null))];
    }

    /// <summary>The source type of each note of <paramref name="paths"/> that has one (an article's <c>wikipedia</c>), each
    /// read once; her own notes, and those gone in between, aren't in it. A drive's files have no source, and reading one
    /// would fetch it from its server (the WebDAV drives design §6.2): they are passed over unread.</summary>
    internal static async Task<Dictionary<VaultPath, string>> ExternalsAsync(INoteStore store, IEnumerable<VaultPath> paths, CancellationToken ct)
    {
        var types = new Dictionary<VaultPath, string>();
        var drives = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var path in paths.Distinct())
        {
            if (path.Vault is not { } vault) continue;
            if (!drives.TryGetValue(vault, out var drive)) drives[vault] = drive = await store.VaultInfoAsync(vault, ct) is { Drive: true };
            if (!drive && await store.GetAsync(path, ct) is { Source: { } source }) types[path] = source.Type;
        }

        return types;
    }

    private static string KindText(LinkKind kind) => kind switch
    {
        LinkKind.Note => "note",
        LinkKind.Self => "self",
        LinkKind.Ambiguous => "ambiguous",
        LinkKind.Attachment => "attachment",
        LinkKind.Hidden => "hidden",
        _ => "not_found",
    };

    private static async Task<Ok<BacklinkView[]>> BacklinksAsync(string vault, string? path, INoteStore store, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment);
        bool exists;
        try
        {
            exists = notePath.IsAttachment ? await StoreAttachments.GetAsync(store, notePath, ct) is not null : await store.GetAsync(notePath, ct) is not null;
        }
        catch (LiveReadException)
        {
            // A drive's file whose server can't be reached: listed, its backlinks come from the index all the same.
            exists = (await store.ListNoteStampsAsync(notePath, ct)).Any(s => s.Path == notePath);
            if (!exists) throw;
        }

        if (!exists) throw await MissingAsync(store, notePath, ct);
        var backlinks = await NoteLinks.ToAsync(store, notePath, ct);
        var external = await ExternalsAsync(store, backlinks.Select(b => b.Source), ct);
        return TypedResults.Ok(backlinks
            .Select(b => new BacklinkView(b.Source.Value, b.Line + 1, b.Text ?? "", b.Ambiguous, external.GetValueOrDefault(b.Source), TextUnavailable: b.Text is null))
            .ToArray());
    }

    /// <summary>Where the note or file once at the path is now, for an address that names its old place (links across vaults
    /// design §4). Null for whatever reason there is none: no such vault for the caller, or no such note.</summary>
    private static async Task<Ok<NowAtView>> MovedAsync(string vault, string? path, INoteStore store, CancellationToken ct)
    {
        var target = await new VaultLinks(store).FollowAsync(ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment), ct);
        return TypedResults.Ok(new NowAtView(target is not null && !(await store.HiddenAsync(VaultPath.Root.Child(target.Segments[0]), ct)).Contains(target) ? target.Value : null));
    }

    /// <summary>The unlinked mentions of a note: its title as a whole word in other notes of its vault; archived ones
    /// only with <paramref name="archive"/> (or for a note in the archive). An attachment has none.</summary>
    private static async Task<Ok<MentionView[]>> MentionsAsync(string vault, string? path, bool? archive, INoteStore store, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment);
        var exists = notePath.IsAttachment ? await StoreAttachments.GetAsync(store, notePath, ct) is not null : await store.GetAsync(notePath, ct) is not null;
        if (!exists) throw await MissingAsync(store, notePath, ct);
        return TypedResults.Ok((await NoteLinks.MentionsAsync(store, notePath, archive ?? false, ct))
            .Select(m => new MentionView(m.Source.Value, m.Line + 1, m.Text, [.. m.Marks.Select(k => new MentionMarkView(k.Start, k.Length))]))
            .ToArray());
    }

    /// <summary>The notes of the vault that stand for a cited work (ADR 0133): a front-matter <c>citekey</c> equal to
    /// <paramref name="key"/>, or the name <c>@key.md</c>; sorted, archived ones left out.</summary>
    private static async Task<Ok<string[]>> CitationsAsync(string vault, string? key, INoteStore store, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        if (key is null || !Citations.IsKey(key)) throw ApiErrors.BadRequest("Name a citation key without its @: ?key=smith2024.");
        await RequireVaultAsync(store, root, ct);
        var notes = await store.ReadNotesUnderAsync(root, ct);
        return TypedResults.Ok(Citations.NotesWith(notes, root.Segments[0], key).Select(p => p.Value).ToArray());
    }

    private static async Task<Ok<HistoryEntryView[]>> HistoryAsync(string vault, string? path, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment);
        if (notePath.IsAttachment)
        {
            var attachment = await StoreAttachments.GetAsync(store, notePath, ct) ?? throw await MissingAsync(store, notePath, ct);
            var versions = new List<HistoryEntryView>();
            foreach (var v in NoteHistory.Versions(attachment))
            {
                var (writer, kind) = await labels.RenderAsync(notePath.Segments[0], v.Writer, v.Ref, ct);
                versions.Add(new HistoryEntryView(
                    v.Version, v.WrittenAt, writer, 0, v.State.Size, v.Current, v.Changeset?.Short, kind,
                    AttachmentFormat.KindOf(notePath.Value), v.State.MediaType));
            }

            return TypedResults.Ok(versions.ToArray());
        }

        var note = await store.GetAsync(notePath, ct) ?? throw await MissingAsync(store, notePath, ct);
        var entries = new List<HistoryEntryView>();
        foreach (var v in NoteHistory.Versions(note))
        {
            var (writer, kind) = await labels.RenderAsync(notePath.Segments[0], v.Writer, v.Ref, ct);
            entries.Add(new HistoryEntryView(
                v.Version, v.WrittenAt, writer, Lines.Split(v.Content).Count, Encoding.UTF8.GetByteCount(v.Content), v.Current, v.Changeset?.Short, kind, Message: v.Message));
        }

        return TypedResults.Ok(entries.ToArray());
    }

    /// <summary>Who wrote what (blame spec §7): whoever may read the note's history, with the writers it shows.</summary>
    private static async Task<Ok<BlameView>> BlameAsync(string vault, string? path, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        var notePath = ApiPaths.Parse(vault, path, PathKind.NoteOrAttachment);
        if (notePath.IsAttachment) throw ApiErrors.BadRequest($"{notePath.Value} is an attachment: only notes have lines.");
        var note = await store.GetAsync(notePath, ct) ?? throw await MissingAsync(store, notePath, ct);
        var record = Authorship.Shown(note);

        // Writers by identity and kind as shown, so that two writers shown alike are one; each line's index and shown name.
        // The identity is the label's without the tool's mark, rendered: a rendered name may hold brackets of its own.
        var writers = new List<BlameWriterView>();
        var shown = new (int Writer, string Display)[record.Writes.Count];
        for (var i = 0; i < shown.Length; i++)
        {
            var (display, _) = await labels.RenderAsync(notePath.Segments[0], record.Writes[i].Label, record.Writes[i].Ref, ct);
            var (identity, kind) = await labels.RenderAsync(notePath.Segments[0], Writers.Identity(record.Writes[i].Label), record.Writes[i].Ref, ct);
            var writer = new BlameWriterView(identity, kind);
            var index = writers.IndexOf(writer);
            if (index < 0) writers.Add(writer);
            shown[i] = (index < 0 ? writers.Count - 1 : index, display);
        }

        var lines = Lines.Split(note.Content);
        var byLine = record.Runs.SelectMany(r => Enumerable.Repeat(r.Write, r.Lines)).ToArray();
        var sections = new List<BlameSectionView>();
        foreach (var (start, end, title) in BlameSections(lines))
        {
            var counts = new List<BlameCountView>();
            for (var i = start; i < end; i++)
            {
                if (string.IsNullOrWhiteSpace(lines[i])) continue;
                var write = byLine[i];
                var (writer, display, at) = write < 0 ? ((int?)null, "earlier", record.Earlier!.Value) : (shown[write].Writer, shown[write].Display, record.Writes[write].At);
                var found = counts.FindIndex(c => c.Writer == writer && c.Display == display);
                if (found < 0) counts.Add(new BlameCountView(writer, display, 1, at));
                else counts[found] = counts[found] with { Lines = counts[found].Lines + 1, At = at > counts[found].At ? at : counts[found].At };
            }

            var main = counts.GroupBy(c => c.Writer).OrderByDescending(g => g.Sum(c => c.Lines)).ThenByDescending(g => g.Max(c => c.At)).FirstOrDefault();
            sections.Add(new BlameSectionView(start + 1, end, title, main?.Key, counts.Any(c => c.Writer != main?.Key), [.. counts]));
        }

        return TypedResults.Ok(new BlameView(notePath.Value, note.Version, note.Content, record.Earlier, record.Dropped, [.. writers], [.. sections]));
    }

    /// <summary>A note's sections for <c>/api/blame</c> (blame spec §7.1), flat so that no line counts twice: the front
    /// matter, the lines before the first heading if one isn't blank, and each heading to the next of any level.</summary>
    private static IEnumerable<(int Start, int End, string Title)> BlameSections(IReadOnlyList<string> lines)
    {
        var front = Outline.FrontmatterEnd(lines);
        if (front > 0) yield return (0, front, "Properties");
        var headings = Outline.Parse(lines);
        var first = headings.Count > 0 ? headings[0].Line : lines.Count;
        if (Enumerable.Range(front, first - front).Any(i => !string.IsNullOrWhiteSpace(lines[i]))) yield return (front, first, "Top");
        for (var k = 0; k < headings.Count; k++) yield return (headings[k].Line, k + 1 < headings.Count ? headings[k + 1].Line : lines.Count, headings[k].Text);
    }

    /// <summary>
    /// Search in earlier versions: the sections of the notes' history (not their current text) that hold every word of
    /// <c>q</c>, ignoring case, skipping those still in the note today; newest first. <c>path</c> and <c>n</c> as for
    /// <c>/search</c>. Sessions only: old versions are the owner's to look through. Limited with a vault's activity
    /// (<see cref="AccountLimits.HistoryScansPerUser"/>): both read every note in their scope.
    /// </summary>
    private static async Task<Ok<EarlierResultView[]>> EarlierAsync(
        string? q, string? path, int? n, RequestCaller caller, AccountLimits limits, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        var query = q?.Trim() ?? "";
        if (query.Length == 0) throw ApiErrors.BadRequest("Give a query (q).");
        var max = n ?? DefaultResults;
        if (max is < 1 or > MaxResults) throw ApiErrors.BadRequest($"n is 1 to {MaxResults}.");
        var scope = VaultPath.Root;
        if (path is not null && (!VaultPath.TryParse(path, out scope) || path.Contains('\\')))
        {
            throw ApiErrors.BadRequest("The path is a vault, folder or note, e.g. /Work or /Work/projects.");
        }

        if (limits.HistoryScan(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, AccountLimits.HistoryScansRefused);
        var notes = new List<StoredNote>();
        // A drive's files have no earlier versions here, and reading them would ask its server for each (WebDAV drives design §6.4).
        if (!scope.IsRoot && await store.VaultInfoAsync(scope.Segments[0], ct) is { Drive: true }) { }
        else if (!scope.IsRoot && await store.GetAsync(scope, ct) is { } single) notes.Add(single);
        else
        {
            if (!scope.IsRoot) await RequireVaultAsync(store, scope, ct);
            foreach (var p in await store.ListNotesUnderAsync(scope, ct))
            {
                if (await store.GetAsync(p, ct) is { } note) notes.Add(note);
            }
        }

        var views = new List<EarlierResultView>();
        foreach (var h in EarlierSearch.Find(notes, query, max, ct))
        {
            var (writer, kind) = await labels.RenderAsync(h.Path.Segments[0], h.Writer, h.Ref, ct);
            views.Add(new EarlierResultView(h.Path.Value, h.Version, h.WrittenAt, writer, h.StartLine, h.EndLine, h.Snippet, h.Before, h.BeforeLost, kind));
        }

        return TypedResults.Ok(views.ToArray());
    }

    /// <summary>
    /// <c>mode</c>: <c>hybrid</c> (default) and <c>meaning</c> rank as <c>semsearch</c> and <c>semsearch --meaning</c>
    /// do; <c>exact</c> finds the sections with a line containing the query, ignoring case (<c>rg -F -i</c>).
    /// <c>path</c> narrows the search to a vault, folder or note; <c>tag</c> (repeatable) to the notes that carry every
    /// one of those tags, nested ones included, as <c>semsearch --tag</c> (404 for a tag no note there carries);
    /// <c>n</c> results, 1 to 50, default 10. The archive's notes are left out unless <c>archive</c> is true or the
    /// <c>path</c> lies inside an archive, as in <c>semsearch</c>.
    /// </summary>
    private static async Task<Ok<SearchView>> SearchAsync(
        string? q, string? mode, string? path, int? n, string[]? tag, bool? archive, INoteStore store, ISearchIndex index, CancellationToken ct)
    {
        var query = q?.Trim() ?? "";
        if (query.Length == 0) throw ApiErrors.BadRequest("Give a query (q).");
        var exact = mode is "exact";
        var searchMode = mode switch
        {
            null or "hybrid" or "exact" => SearchMode.Hybrid,
            "meaning" => SearchMode.Meaning,
            _ => throw ApiErrors.BadRequest("The mode is 'hybrid', 'meaning' or 'exact'."),
        };
        var max = n ?? DefaultResults;
        if (max is < 1 or > MaxResults) throw ApiErrors.BadRequest($"n is 1 to {MaxResults}.");

        var (scope, notes) = await ReadScopeAsync(path, store, ct);
        if (tag is { Length: > 0 }) notes = TagApi.Narrow(notes, tag, scope);
        var withArchive = archive ?? false;
        if (!ArchiveFolder.Shown(scope, withArchive)) notes = [.. notes.Where(note => !ArchiveFolder.Contains(note.Path))];

        // Exact search and tags read text and tags, which Kumbu² doesn't keep of a drive's files (the WebDAV drives design §6.3).
        var by = exact ? "exact search" : tag is { Length: > 0 } ? "a search by tag" : null;
        var drivesLeftOut = by is not null && await SectionSearch.DrivesInAsync(store, scope, ct) is { Count: > 0 } drives
            ? Sentence(SectionSearch.DrivesLeftOut(drives, by, exact ? "hybrid search" : "a search without tags"))
            : null;
        if (exact)
        {
            var found = SectionSearch.Exact(notes, query, max);
            var externals = await ExternalsAsync(store, found.Select(m => m.Chunk.Path), ct);
            return TypedResults.Ok(new SearchView(
                [.. found.Select(m => Result(m.Chunk, SectionSearch.Snippet(m.Chunk, query), 1.0, InTitle(query, m.Chunk) ? "title" : "exact", externals))],
                0,
                drivesLeftOut));
        }

        var ranked = await SectionSearch.RankAsync(notes, scope, query, searchMode, max, index, ct, archive: withArchive, drives: tag is { Length: > 0 } ? null : store);
        var reason = ranked.Semantic?.Reason ?? "semantic search isn't available";
        var notice = ranked switch
        {
            { MeaningUnavailable: true } => $"Semantic search isn't available: {reason}.",
            { Semantic.State: not SemanticState.Ready } => $"Ranked by words only: {reason}.",
            { FellBackToWords: true } => "Ranked by words only: nothing is indexed for meaning yet.",
            { Semantic: { State: SemanticState.Ready, WordsOnlyVaults.Count: > 0, Reason: { } partial } } when searchMode == SearchMode.Meaning =>
                $"Semantic search isn't available for some vaults, so their notes aren't in these results ({partial}). Hybrid or exact search finds them by words.",
            { Semantic: { State: SemanticState.Ready, WordsOnlyVaults.Count: > 0, Reason: { } partial } } =>
                $"Semantic search isn't available for some vaults, so their notes are ranked by words ({partial}).",
            _ => null,
        };
        var held = ranked.Semantic is { State: SemanticState.Ready } semantic
            ? semantic.Held.Select(h => Sentence(h.Clause(searchMode == SearchMode.Meaning ? "hybrid search finds, by words," : "meanwhile words find")))
            : [];
        var notices = new[] { notice }.Concat(held).Append(drivesLeftOut).OfType<string>().ToList();
        // The pieces of one long line share their start line, by which the web app tells results apart: the best one stays.
        var hits = ranked.Hits.DistinctBy(h => (h.Chunk.Path, h.Chunk.StartLine)).ToList();
        var external = await ExternalsAsync(store, hits.Select(h => h.Chunk.Path), ct);
        return TypedResults.Ok(new SearchView(
            [.. hits.Select(h => h.ExcerptUnavailable
                ? Result(h.Chunk, "", h.Score, InTitle(query, h.Chunk) ? "title" : "meaning", external) with { Drive = true, ExcerptUnavailable = true }
                : Result(h.Chunk, SectionSearch.Snippet(h.Chunk, query), h.Score, Reason(query, h.Chunk), external) with { Drive = h.Drive })],
            ranked.Semantic?.Pending ?? 0,
            notices.Count == 0 ? null : string.Join(' ', notices)));

        static SearchResultView Result(Chunk c, string snippet, double? score, string reason, Dictionary<VaultPath, string> external) =>
            new(c.Path.Value, c.Address, c.StartLine + 1, c.EndLine, snippet, score, reason, external.GetValueOrDefault(c.Path));

        static string Sentence(string text) => char.ToUpperInvariant(text[0]) + text[1..] + ".";
    }

    /// <summary>The notes a search or a tag listing reads: below <paramref name="path"/> (a vault, folder or note), or of
    /// every vault the caller reads when it is null.</summary>
    internal static async Task<(VaultPath Scope, IReadOnlyList<Note> Notes)> ReadScopeAsync(string? path, INoteStore store, CancellationToken ct)
    {
        var scope = VaultPath.Root;
        if (path is not null && (!VaultPath.TryParse(path, out scope) || path.Contains('\\')))
        {
            throw ApiErrors.BadRequest("The path is a vault, folder or note, e.g. /Work or /Work/projects.");
        }

        if (!scope.IsRoot && await store.ReadAsync(scope, ct) is { } single) return (scope, [new Note(scope, single)]);
        if (!scope.IsRoot) await RequireVaultAsync(store, scope, ct);
        return (scope, await store.ReadNotesUnderAsync(scope, ct));
    }

    /// <summary>The reason tags of MOBILE_EDITOR §4, strongest first: the query in the note's name, the whole query
    /// in the section (as <c>mode=exact</c> would find it), every word of it there, or only the meaning.</summary>
    private static string Reason(string query, Chunk chunk)
    {
        if (InTitle(query, chunk)) return "title";
        var literal = Rg.Pattern([query], fixedStrings: true, wordRegexp: false, ignoreCase: true);
        if (chunk.Text.Split('\n').Any(literal.IsMatch)) return "exact";
        var terms = Bm25.QueryTerms(query);
        var words = Bm25.Terms(chunk.Text).ToHashSet(StringComparer.Ordinal);
        return terms.Count > 0 && terms.All(words.Contains) ? "all words" : "meaning";
    }

    private static bool InTitle(string query, Chunk chunk)
    {
        var name = chunk.Path.Name;
        if (name.EndsWith(".md", StringComparison.Ordinal)) name = name[..^3];
        return name.Contains(query, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// The agent banner: notes in the caller's vaults whose last write is by one of the user's agents, API keys or
    /// connections (revoked ones too: their writes stay theirs), after <paramref name="since"/>, newest first. A
    /// device's writes are the user's own (spec §5a) and don't count, unless the device wrote again after a long pause
    /// since then (<see cref="WriterLabels.ResumedAsync"/>), so that a stolen device key's writes stand out: those come
    /// with <c>writerKind</c> <c>device</c>, the device having written nothing between <c>quietSince</c> and
    /// <c>resumedAt</c>. The names are sealed under the user key, hence sessions only.
    /// </summary>
    private static async Task<Ok<ChangeView[]>> ChangesAsync(DateTimeOffset since, INoteStore store, WriterLabels labels, CancellationToken ct)
    {
        var from = since.UtcDateTime;
        var changes = new List<ChangeView>();
        foreach (var path in await store.ListNotesUnderAsync(VaultPath.Root, ct))
        {
            if (await store.GetAsync(path, ct) is not { } note || note.LastWriteAt <= from) continue;
            var (writer, kind) = await labels.RenderAsync(path.Segments[0], Writers.Identity(note.LastWriter), note.Ref, ct);
            // Only the viewer's own agents: on a shared vault the others' are not hers to be told about.
            if (kind == WriterLabels.Agent && await labels.IsOwnAsync(path.Segments[0], note.Ref, ct)) changes.Add(new ChangeView(path.Value, writer, note.LastWriteAt, note.Version));
            else if (await labels.ResumedAsync(path.Segments[0], Writers.Identity(note.LastWriter), note.Ref, note.LastWriteAt, from, ct) is { } resumed)
            {
                changes.Add(new ChangeView(path.Value, writer, note.LastWriteAt, note.Version, WriterLabels.Device, resumed.QuietSince, resumed.At));
            }
        }

        return TypedResults.Ok(changes.OrderByDescending(c => c.LastWriteAt).ThenBy(c => c.Path, TextOrder.Default).ToArray());
    }

    /// <summary>A 404 for a vault the caller has no way into, before anything else is said about the path.</summary>
    internal static async Task RequireVaultAsync(INoteStore store, VaultPath path, CancellationToken ct)
    {
        if (!(await store.ListVaultsAsync(ct)).Contains(path.Segments[0])) throw ApiErrors.NotFound($"There is no vault '{path.Segments[0]}'.");
    }

    /// <summary>The refusal of a write the caller may not make (a vault it may only read, a structural file below
    /// maintain): the same sentence the tools give, with its code.</summary>
    internal static void Refuse(ICaller caller, string command, VaultPath path)
    {
        if (caller.Refuse(command, path) is { } refused) throw Refused(refused);
    }

    /// <summary>The 403 of a refusal a command answered with (<see cref="ShellResult.Code"/> set), with its code.</summary>
    internal static ApiException Refused(ShellResult refused) => new(StatusCodes.Status403Forbidden, refused.Output, code: refused.Code);

    internal static async Task<ApiException> MissingAsync(INoteStore store, VaultPath path, CancellationToken ct) =>
        ApiErrors.NotFound(await store.IsDamagedAsync(path, ct)
            ? Damage.Message("read", path)
            : $"There is no {(path.IsAttachment ? "file" : "note")} at {path.Value}{await Moves.HintAsync(store, path, ct)} (if it was removed, it is in the trash).");
}

/// <summary>What a URL's path must name.</summary>
internal enum PathKind
{
    Folder,
    Note,
    Attachment,
    NoteOrAttachment,
}

/// <summary>Note, attachment and folder paths in URLs: <c>{vault}/{path}</c>, each segment URL-encoded.</summary>
internal static class ApiPaths
{
    public static VaultPath Parse(string vault, string? rest, bool note) => Parse(vault, rest, note ? PathKind.Note : PathKind.Folder);

    /// <summary>
    /// The path of <paramref name="rest"/> in <paramref name="vault"/> (a trailing '/' allowed for a folder). Empty,
    /// '.' and '..' segments and backslashes are refused rather than resolved: a URL names one path exactly, and
    /// one that steps out of its vault is a mistake or an attempt. Each segment is NFC-normalised (<see cref="VaultPath.Child"/>),
    /// so a name a phone sends decomposed names the same note or file as its composed spelling.
    /// </summary>
    public static VaultPath Parse(string vault, string? rest, PathKind kind)
    {
        var segments = new List<string> { vault };
        if (!string.IsNullOrEmpty(rest)) segments.AddRange((kind == PathKind.Folder ? rest.TrimEnd('/') : rest).Split('/'));
        if (segments.Any(s => s is "" or "." or ".." || s.Contains('\\')))
        {
            throw ApiErrors.BadRequest(Refused);
        }

        var path = segments.Aggregate(VaultPath.Root, (p, s) => p.Child(s));
        return kind switch
        {
            PathKind.Note when !path.IsNote => throw ApiErrors.BadRequest($"{path.Value} is no note: note paths end in .md."),
            PathKind.Attachment when path.IsNote => throw ApiErrors.BadRequest($"{path.Value} is a note: /api/notes reads and writes it."),
            _ => path,
        };
    }

    private const string Refused = "A path may not contain empty, '.' or '..' segments or backslashes.";

    /// <summary>
    /// Kestrel resolves '.' and '..' segments, also sent as <c>%2E</c>, before routing: <c>/api/notes/V/a/../b.md</c>
    /// arrives as <c>/api/notes/V/b.md</c>, so <see cref="Parse"/> never sees them over HTTP. This middleware looks at
    /// the target as the client sent it and refuses an <c>/api</c> URL with such a segment, as Parse would.
    /// </summary>
    public static async Task RefuseDotSegmentsAsync(HttpContext context, RequestDelegate next)
    {
        if (context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase)
            && HasDotSegment(context.Features.Get<IHttpRequestFeature>()?.RawTarget))
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            await context.Response.WriteAsJsonAsync(new ApiError(Refused));
            return;
        }

        await next(context);
    }

    /// <summary>Whether the path of a request target (origin or absolute form, the query left out) has a '.' or '..'
    /// segment, percent-encoded or not. An encoded slash separates no segments, for Kestrel neither.</summary>
    internal static bool HasDotSegment(string? target)
    {
        if (string.IsNullOrEmpty(target)) return false;
        var path = target.Split('?', '#')[0];
        if (!path.StartsWith('/'))
        {
            var scheme = path.IndexOf("://", StringComparison.Ordinal);
            var slash = scheme < 0 ? -1 : path.IndexOf('/', scheme + 3);
            if (slash < 0) return false;
            path = path[slash..];
        }

        return path.Split('/').Any(s => Uri.UnescapeDataString(s) is "." or "..");
    }

    public static string Url(string kind, VaultPath path) => $"/api/{kind}/{string.Join('/', path.Segments.Select(Uri.EscapeDataString))}";
}
