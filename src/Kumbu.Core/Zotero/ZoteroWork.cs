// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;

namespace Kumbu.Core.Zotero;

/// <summary>One contributor's part of a work's note (Zotero items design §4): her annotations and Zotero notes on the item,
/// under her heading. <see cref="PrivateKeys"/> are the keys of the annotations and notes tagged <c>private</c>, which a
/// shared vault doesn't show; <see cref="Frozen"/> when her person has left, so that her block stays as it was;
/// <see cref="Gone"/> when her last update found the item no longer in her library, so that it can't be the home.
/// <see cref="Date"/> and <see cref="Publisher"/> are her item's, so that the block can say which edition its page labels
/// are from when they differ from the home's (§4).</summary>
public sealed record ZoteroBlock(
    string Library, string Key, string Heading, string AddedBy, int Version,
    IReadOnlyList<ZoteroChild> Annotations, IReadOnlyList<ZoteroChild> Notes, IReadOnlyList<string> PrivateKeys, bool Frozen, bool Gone = false,
    string? Date = null, string? Publisher = null);

/// <summary>
/// What a Zotero item's note is composed from, sealed with the note (<see cref="Notes.NoteSource.Zotero"/>).
/// </summary>
/// <param name="Identity">The work, <see cref="ZoteroWork.Identity"/>.</param>
/// <param name="Home">The index in <paramref name="Blocks"/> of the contributor whose item gives the metadata and the PDF.</param>
/// <param name="HomeItem">The home's item as it was fetched; its metadata and attachments are the note's.</param>
/// <param name="PdfPath">The stored PDF's path from the vault's root, which the note links; null when none is stored.</param>
/// <param name="PdfLine">The attachment line that stands for a PDF that isn't stored ("PDF left out: …", "No PDF in
/// Zotero's storage"), as it is shown; used only when <paramref name="PdfPath"/> is null.</param>
/// <param name="Collections">The names of the home item's collections, which become tags.</param>
/// <param name="Address">The item's address on zotero.org, from the API's own answer, which names the account.</param>
public sealed record ZoteroSource(
    string Identity, int Home, IReadOnlyList<ZoteroBlock> Blocks, ZoteroItem HomeItem, string? PdfPath, string? PdfLine,
    IReadOnlyList<string>? Collections = null, string? Address = null);

/// <summary>The identity of a work (Zotero items design §3.1).</summary>
public static class ZoteroWork
{
    /// <summary>The item's DOI, else its ISBN-13, else its library and key: <c>zotero:doi:…</c>, <c>zotero:isbn:…</c>,
    /// <c>zotero:item:users/{id}/{key}</c> (or <c>groups/…</c>).</summary>
    public static string Identity(ZoteroItem item) =>
        ZoteroIdentity.Doi(Text(item.Data, "DOI")) is { } doi ? $"zotero:doi:{doi}"
        : ZoteroIdentity.Isbn13(Text(item.Data, "ISBN")) is { } isbn ? $"zotero:isbn:{isbn}"
        : $"zotero:item:{item.Library}/{item.Key}";

    /// <summary>A text field of an item or child, or null when it is missing, empty or not a text.</summary>
    public static string? Text(IReadOnlyDictionary<string, JsonElement> data, string name) =>
        data.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.String && value.GetString() is { Length: > 0 } text ? text : null;
}
