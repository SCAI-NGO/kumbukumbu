// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;

namespace Kumbu.Core.Zotero;

/// <summary>What a Zotero API key may do: the account it belongs to, its access to the person's own library
/// (<see cref="Library"/>, <see cref="Notes"/>, <see cref="Files"/>), whether it can write (Kumbu² asks for a read-only key),
/// and the group libraries it reaches.</summary>
public sealed record ZoteroKey(long UserId, string Username, bool Library, bool Notes, bool Files, bool Write, IReadOnlyList<ZoteroLibrary> Groups);

/// <summary>A library: <see cref="Ref"/> is <c>users/{id}</c> or <c>groups/{id}</c>.</summary>
public sealed record ZoteroLibrary(string Ref, string Name);

public sealed record ZoteroCollection(string Key, string Name, string? Parent);

/// <summary>A top-level item as a list shows it. <see cref="Annotations"/> is counted only by a search for annotated items
/// (0 otherwise); <see cref="Doi"/> is lower-cased without its resolver prefix, <see cref="Isbn"/> an ISBN-13 of digits.</summary>
public sealed record ZoteroHit(
    string Library, string Key, string Title, string Creators, string? Year, string ItemType, bool HasPdf, int Annotations, string? Doi, string? Isbn);

/// <summary>An item with its children as Zotero's API answers them (<c>data</c> of each): the attachments, the notes, and
/// the annotations, whose <see cref="ZoteroChild.Parent"/> is the PDF attachment they are made on. <see cref="Address"/> is
/// the item's page on zotero.org as the API names it (<c>links.alternate</c>), unchecked.</summary>
public sealed record ZoteroItem(
    string Library, string Key, int Version, IReadOnlyDictionary<string, JsonElement> Data, IReadOnlyList<ZoteroChild> Children, string? Address = null);

public sealed record ZoteroChild(string Key, string ItemType, string? Parent, IReadOnlyDictionary<string, JsonElement> Data);

/// <summary>An attachment's file: its bytes, or none, either because Zotero keeps none for it (<see cref="TooLarge"/> false)
/// or because it is larger than was asked (nothing of it read then).</summary>
public sealed record ZoteroFile(byte[]? Bytes, bool TooLarge)
{
    public static readonly ZoteroFile None = new(null, false);

    public static readonly ZoteroFile Large = new(null, true);
}

/// <summary>The server's only way to Zotero's Web API. Every call carries the key it is given and no other.</summary>
public interface IZotero
{
    Task<ZoteroKey> KeyAsync(string apiKey, CancellationToken ct);

    Task<IReadOnlyList<ZoteroCollection>> CollectionsAsync(string apiKey, string library, CancellationToken ct);

    /// <summary>Top-level items whose title, creators or year match <paramref name="words"/>, in a collection if one is
    /// given; with <paramref name="annotatedOnly"/> only those with annotations on one of their PDFs.</summary>
    Task<IReadOnlyList<ZoteroHit>> SearchAsync(string apiKey, string library, string? words, string? collection, bool annotatedOnly, CancellationToken ct);

    /// <summary>The item with this DOI or ISBN (any spelling), or null. Zotero's search doesn't look at either, so the
    /// library is paged through.</summary>
    Task<ZoteroHit?> FindAsync(string apiKey, string library, string doiOrIsbn, CancellationToken ct);

    Task<ZoteroItem?> ItemAsync(string apiKey, string library, string key, CancellationToken ct);

    /// <summary>The attachment's file; <see cref="ZoteroFile.Large"/> when it is larger than <paramref name="maxBytes"/>
    /// (nothing of the body is read then), <see cref="ZoteroFile.None"/> when Zotero has none.</summary>
    Task<ZoteroFile> FileAsync(string apiKey, string library, string attachmentKey, long maxBytes, CancellationToken ct);
}

/// <summary>Zotero gave no usable answer: unreachable, too slow, an error, a 429 or a Backoff. <see cref="Exception.Message"/>
/// is a sentence to show as it is; <see cref="RetryAfter"/> is how long to wait, if Zotero said.</summary>
public sealed class ZoteroUnavailableException(string sentence, TimeSpan? retryAfter = null) : Exception(sentence)
{
    public TimeSpan? RetryAfter { get; } = retryAfter;
}

/// <summary>Zotero refused the key (401 or 403): wrong, revoked, or without the access asked.</summary>
public sealed class ZoteroKeyRejectedException() : Exception("Zotero doesn't accept this key.");
