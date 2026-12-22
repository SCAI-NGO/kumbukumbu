// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;

namespace Kumbu.Server.Drives;

/// <summary>Whether the drive can be read and indexed: the server refused the password, or the index reached its owner's
/// storage limit (the WebDAV drives design §4.4), or this month's budget for semantic search is used up and pauses indexing
/// (the embedding limits design §5).</summary>
public enum DriveStatus
{
    Ok,
    Unauthorised,
    OutOfSpace,
    Paused,
}

/// <summary>
/// What a drive needs to connect (the WebDAV drives design §4.1): the server's address, the credentials, the folders
/// picked (paths relative to the address, as <see cref="DavEntry.Path"/>), the folder's sync token, its status, and
/// whether the password came from a sign-in with Nextcloud (§3.4), which Kumbu² revokes when the drive goes (§8), and the
/// picks the last check didn't find on the server (<see cref="Missing"/>): kept picked, so she sees them and unticks them
/// (or the folder comes back), their files out of the listing and the index meanwhile.
/// Sealed under the vault key in <c>drives</c>, the password with it.
/// </summary>
public sealed record DriveSettings(
    Uri Address, string Username, string Password, IReadOnlyList<string> Picks, string? SyncToken, DriveStatus Status, bool SignedInWithNextcloud = false,
    IReadOnlyList<string>? Missing = null)
{
    /// <summary>Its text leaves the password out, should it ever reach a log.</summary>
    private bool PrintMembers(StringBuilder b)
    {
        b.Append($"Address = {Address}, Username = {Username}, Picks = [{string.Join(", ", Picks)}], Status = {Status}, SignedInWithNextcloud = {SignedInWithNextcloud}");
        return true;
    }
}

/// <summary>A file of a picked folder as the server listed it; <see cref="Path"/> is the server's, relative to the
/// address (<see cref="DavEntry.Path"/>).</summary>
public sealed record DriveFile(string Path, long Size, DateTimeOffset? Modified, string? ETag, bool Indexable)
{
    /// <summary>Markdown, the text types Kumbu² reads as text (<see cref="AttachmentFormat.DataExtensions"/>, <c>.txt</c>
    /// among them) and PDFs are indexed; every other file is listed only (§4.2).</summary>
    public static bool IsIndexable(string path) =>
        path.EndsWith(".md", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase) || AttachmentFormat.IsDataName(path);
}

/// <summary>The listing of the picked folders, by vault path: their files, and the folders that hold them.</summary>
public sealed record DriveListing(ImmutableDictionary<VaultPath, DriveFile> Files, ImmutableHashSet<VaultPath> Folders)
{
    public static DriveListing Empty { get; } = new(ImmutableDictionary<VaultPath, DriveFile>.Empty, []);
}

/// <summary>A link of an indexed Markdown file: its target and its line, not its text (§4.1).</summary>
public sealed record DriveLinkTarget(string Target, int Line);

/// <summary>What a drive keeps of an indexed Markdown file's links: their targets, and the file's aliases, which links
/// resolve by.</summary>
public sealed record DriveLinks(IReadOnlyList<DriveLinkTarget> Targets, IReadOnlyList<string> Aliases);

/// <summary>What an unlocked drive holds in its working set (<see cref="Vaults.UnlockedVault.Drive"/>); with its settings'
/// server (<see cref="Host"/>, as <see cref="Uri.Authority"/>) and <see cref="Picks"/>, which the shell names (§6.2)
/// without opening the settings each time.</summary>
public sealed record DriveState(
    DriveListing Listing, ImmutableDictionary<VaultPath, DriveLinks> Links, DriveStatus Status, string? Host = null, IReadOnlyList<string>? Picks = null)
{
    public static DriveState Empty { get; } = new(DriveListing.Empty, ImmutableDictionary<VaultPath, DriveLinks>.Empty, DriveStatus.Ok);
}

/// <summary>The sealed form of the settings.</summary>
internal sealed record DriveSettingsPayload(
    string Address, string Username, string Password, List<string> Picks, string? SyncToken, DriveStatus Status, bool SignedInWithNextcloud = false,
    List<string>? Missing = null)
{
    /// <summary>Its text leaves the password out, as <see cref="DriveSettings"/>'s.</summary>
    private bool PrintMembers(StringBuilder b)
    {
        b.Append($"Address = {Address}, Username = {Username}, Picks = [{string.Join(", ", Picks)}], Status = {Status}, SignedInWithNextcloud = {SignedInWithNextcloud}");
        return true;
    }
}

/// <summary>A file in a part of the listing, under its vault path (<c>V</c>).</summary>
internal sealed record DriveFilePayload(string V, string Path, long Size, DateTimeOffset? Modified, string? ETag, bool Indexable);

/// <summary>One part of a listing: number <see cref="Part"/> of <see cref="Parts"/>, each a share of its files and folders.</summary>
internal sealed record DriveListingPayload(int Part, int Parts, List<DriveFilePayload> Files, List<string> Folders);

/// <summary>The sealed form of a file's links, with its vault path, which the document's path id is checked against.</summary>
internal sealed record DriveLinksPayload(string Path, List<DriveLinkTarget> Targets, List<string> Aliases);
