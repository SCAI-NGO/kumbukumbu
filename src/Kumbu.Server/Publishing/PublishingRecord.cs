// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Publishing;

/// <summary>
/// A vault's record of what it publishes (publish spec §4), sealed under the vault key, one document per vault in
/// <c>publishing</c> (<see cref="UnlockedVault.SealPublishing"/>): its publications with their keys, the unpublishable
/// marks and a log of the newest <see cref="Publications.LogLimit"/> changes; for the skills of the vault, the share codes
/// of link copies, the sealed origins of copies, the folders the last check found an update for, the updates skipped
/// and the skill folders whose link was withdrawn since they were last shared (Decisions 13, 15, 22, 33); in the vault Skills'
/// record alone, its owner's marketplaces (skills spec §3.9). Paths as the vault stores them, under its own name. A
/// record written before a field existed reads it as empty.
/// </summary>
internal sealed record PublishingRecord(
    IReadOnlyList<PublicationEntry> Publications, IReadOnlyList<string> Unpublishable, IReadOnlyList<PublishingLogEntry> Log,
    IReadOnlyList<SkillCode>? SkillCodes = null, IReadOnlyList<SkillOrigin>? Origins = null, IReadOnlyList<SkippedUpdate>? Skipped = null,
    IReadOnlyList<string>? Updates = null, IReadOnlyList<string>? Withdrawn = null, IReadOnlyList<MarketplaceEntry>? Marketplaces = null)
{
    public static readonly PublishingRecord Empty = new([], [], []);

    public IReadOnlyList<SkillCode> SkillCodes { get; init; } = SkillCodes ?? [];

    public IReadOnlyList<SkillOrigin> Origins { get; init; } = Origins ?? [];

    public IReadOnlyList<SkippedUpdate> Skipped { get; init; } = Skipped ?? [];

    public IReadOnlyList<string> Updates { get; init; } = Updates ?? [];

    /// <summary>Skill folders whose link went (by any withdrawal) and that weren't shared again since: sharing one anew
    /// warns that copies made from the old link lose their updates (Decision 15).</summary>
    public IReadOnlyList<string> Withdrawn { get; init; } = Withdrawn ?? [];

    /// <summary>The marketplaces the vault's owner added, kept in the vault Skills' record only.</summary>
    public IReadOnlyList<MarketplaceEntry> Marketplaces { get; init; } = Marketplaces ?? [];

    public override string ToString() =>
        $"PublishingRecord {{ Publications = {Publications.Count}, Unpublishable = {Unpublishable.Count}, Log = {Log.Count}, SkillCodes = {SkillCodes.Count}, Origins = {Origins.Count}, Skipped = {Skipped.Count}, Updates = {Updates.Count}, Withdrawn = {Withdrawn.Count}, Marketplaces = {Marketplaces.Count} }}";
}

/// <summary>The share code a link copy came from, by the copy's folder: kept only here, sealed (Global Constraints). Not
/// logged: <see cref="ToString"/> leaves out the code.</summary>
internal sealed record SkillCode(string Path, string Code)
{
    public override string ToString() => $"SkillCode {{ Path = {Path} }}";
}

/// <summary>Where a copy of a skill came from, by its folder: its <c>kumbu-source</c> and <c>kumbu-hash</c> as written
/// when it came in, which the frontmatter's are checked against (Decision 33).</summary>
internal sealed record SkillOrigin(string Path, string Source, string Hash);

/// <summary>A marketplace on the Skills screen: its repository as <c>owner/repo</c>, and when it was added.</summary>
internal sealed record MarketplaceEntry(string Repo, DateTime AddedAt);

/// <summary>An update of the skill at <see cref="Path"/> its owner chose to skip, by the <c>kumbu-hash</c> it would have brought.</summary>
internal sealed record SkippedUpdate(string Path, string Hash);

/// <summary>
/// One publication. Id: 16 random bytes in lower-case hex. Code: the share code, normalised (for Copy link again).
/// Key: the publication key; this is the vault-side slot (decision 6). NoteVersion and the files' versions tell when
/// the copy is older than what it was made from. Kind: <see cref="PublicationKinds.Skill"/> for a skill shared by link,
/// whose Note is the skill's folder, NoteVersion the copy's <see cref="PublishedSkillCopy.Hash"/> and Files every file
/// of the folder; null for a note. Not logged: <see cref="ToString"/> leaves out the code and the key.
/// </summary>
/// <param name="Depth">How many links deep the publication goes (Publish 2.0); null, 0: the note alone, as before.</param>
/// <param name="Without">The notes the owner took out of the bundle (stored paths), kept across updates.</param>
/// <param name="Members">Every note of the bundle but the start, with its id in the copy and the version copied.</param>
/// <param name="Auto">The copy follows its notes (ADR 0101): updated by the server a while after they are written; null: off.</param>
/// <param name="Origin">The origin the owner's session had when she turned <paramref name="Auto"/> on: what an automatic
/// update makes the copy's links with when <c>Kumbu:PublicUrl</c> isn't set.</param>
/// <param name="ExpiresAt">When the link stops opening the copy (ADR 0128); null: never.</param>
/// <param name="Locked">The link asks for a reader password (ADR 0128), kept in its reader slot; null: it doesn't.</param>
internal sealed record PublicationEntry(
    string Id, string Note, string Code, byte[] Key, DateTime SnapshotAt, string NoteVersion, IReadOnlyList<PublishedFile> Files, string By, WriterRefPayload ByRef,
    string? Kind = null, int? Depth = null, IReadOnlyList<string>? Without = null, IReadOnlyList<BundleMember>? Members = null,
    bool? Auto = null, string? Origin = null, DateTime? ExpiresAt = null, bool? Locked = null)
{
    public override string ToString() => $"PublicationEntry {{ Id = {Id}, Note = {Note}, SnapshotAt = {SnapshotAt:O}, Files = {Files.Count}, Kind = {Kind} }}";
}

internal static class PublicationKinds
{
    public const string Skill = "skill";
}

internal sealed record PublishedFile(string Path, string Version);

/// <summary>A note of a bundle other than its start (id 0): its id in the copy, its stored path, the version copied.</summary>
internal sealed record BundleMember(int Id, string Note, string Version);

/// <summary>An entry of the record's log: a publication, an update or a withdrawal, and why (<see cref="WithdrawalReasons"/>),
/// or a removal that was kept (<see cref="PublishingKinds.Kept"/>).</summary>
/// <param name="Notes">A bundle's notes after the change; null for a single note.</param>
/// <param name="Added">Notes an update took in; <paramref name="Removed"/>, the ones that left.</param>
internal sealed record PublishingLogEntry(
    string Id, string Kind, string Note, DateTime At, string By, WriterRefPayload ByRef, string? Reason, int? Notes = null, int? Added = null, int? Removed = null);

internal static class PublishingKinds
{
    public const string Published = "published", Updated = "updated", Withdrawn = "withdrawn";

    /// <summary>A caller that may not withdraw the publication tried to remove its note, and the note stayed (WebDAV
    /// design §3.6 case 6: a share's <c>DELETE</c>). Nothing of the publication changed.</summary>
    public const string Kept = "kept";
}

internal static class UpdateReasons
{
    /// <summary>The server updated the copy, as its notes were written (ADR 0101).</summary>
    public const string Auto = "auto";
}

internal static class WithdrawalReasons
{
    public const string ByRight = "withdrawn", Removed = "removed", Unpublishable = "unpublishable";
}

/// <summary>What a reader sees, sealed under the publication key: the filtered Markdown, its title, when it was taken
/// and the files it embeds, by index, without their names in the vault (a copy that stored one opens all the same).</summary>
/// <param name="Notes">A bundle's notes in walk order, the start (id 0, also <paramref name="Title"/> and
/// <paramref name="Markdown"/>) first; null for a single note.</param>
/// <param name="Edges">The links between them as [from, to] ids: kept for a graph of the copy, never served yet.</param>
internal sealed record PublishedCopy(
    string Title, string Markdown, DateTime SnapshotAt, IReadOnlyList<PublishedCopyFile> Files,
    IReadOnlyList<PublishedBundleNote>? Notes = null, IReadOnlyList<int[]>? Edges = null);

/// <summary>A note of a bundle's copy: <paramref name="Files"/>[n] is the copy's file that its <c>f/n</c> shows.</summary>
internal sealed record PublishedBundleNote(int Id, string Title, string Markdown, int Depth, IReadOnlyList<int> Files);

internal sealed record PublishedCopyFile(int Index, string MediaType);

/// <summary>What a skill's link opens, sealed under the publication key: the folder's name, the manifest's description and
/// text, when it was taken, every file of the folder by its path relative to it, and their <c>kumbu-hash</c>
/// (<see cref="Kumbu.Core.Skills.SkillHash"/>).</summary>
internal sealed record PublishedSkillCopy(string Name, string Description, string Manifest, DateTime SnapshotAt, IReadOnlyList<PublishedSkillFile> Files, string Hash);

internal sealed record PublishedSkillFile(int Index, string Path, string MediaType, long Size);

/// <summary>The reader slot, sealed under the reader key: the publication key, and the owner, whose account the
/// reader endpoint checks before it opens the copy (decision 7); and the reader password's lock, if the link has one
/// (ADR 0128).</summary>
internal sealed record ReaderSlot(byte[] Key, string Owner, ReaderLock? Lock = null)
{
    public override string ToString() => $"ReaderSlot {{ Owner = {Owner}, Locked = {Lock is not null} }}";
}

/// <summary>A reader password as the slot keeps it: its Argon2id salt and output (<see cref="ReaderPasswords"/>).</summary>
internal sealed record ReaderLock(byte[] Salt, byte[] Hash)
{
    public override string ToString() => "ReaderLock";
}

internal sealed class PublishingConflictException() : Exception("The vault's publications changed meanwhile; try again.");
