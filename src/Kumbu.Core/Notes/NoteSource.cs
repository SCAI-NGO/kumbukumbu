// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Zotero;

namespace Kumbu.Core.Notes;

/// <summary>One language of a source's note: the article's title there and the revision its text is of.</summary>
public sealed record SourceLanguage(string Title, long Revision, DateTime At);

/// <summary>A picture a source stored with a note: its file name in the note's source folder (<see cref="SourceFolders"/>),
/// the hash of its bytes and what its attribution line names.</summary>
public sealed record SourceImage(string Stored, string Sha1, string Author, string Licence);

/// <summary>One fact of an article's Wikidata item: the property it is written as and its values, more than one only for a
/// list (<see cref="Wikipedia.WikidataFacts"/>).</summary>
public sealed record SourceFact(string Name, IReadOnlyList<string> Values);

/// <summary>An article's facts and the revision of its Wikidata item they were read at.</summary>
public sealed record SourceFacts(long Revision, IReadOnlyList<SourceFact> Items);

/// <summary>
/// What a source keeps about a note it wrote (mount vaults design §3.4, ADR 0176), sealed in the payload beside the
/// content, never in the frontmatter, where a write could take it away. Only the source writes a note that has one.
/// </summary>
/// <param name="Type">The source's kind, as its writer reference's id (<see cref="NoteSources"/>): <c>wikipedia</c> or <c>zotero</c>.</param>
/// <param name="Item">The Wikidata item, null for an article Wikipedia hasn't linked to one yet.</param>
/// <param name="Main">The main language: the one the note's content is in, set on adding and moved by a maintainer
/// (external notes design §4).</param>
/// <param name="Bodies">Each stored language's Markdown with Wikipedia's links, the canonical text: the content is
/// <c>Bodies[Main]</c> relinked, so relinking is always computed afresh from it.</param>
/// <param name="Images">The pictures stored with the note, by their Commons file name; a placeholder in a body whose file
/// isn't here stays a link. Null for a note from before pictures were stored.</param>
/// <param name="Zotero">What a Zotero item's note is composed from; null for any other source.</param>
/// <param name="Facts">What the article's Wikidata item says of it, in no language; null while it has none, or from before
/// facts were kept.</param>
public sealed record NoteSource(
    string Type, string? Item, IReadOnlyDictionary<string, SourceLanguage> Languages, string Main, IReadOnlyDictionary<string, string> Bodies,
    IReadOnlyDictionary<string, SourceImage>? Images = null, ZoteroSource? Zotero = null, SourceFacts? Facts = null);

/// <summary>The sources a note can come from (external notes design §3), by their type, <see cref="NoteSource.Type"/>.</summary>
public static class NoteSources
{
    public const string Wikipedia = "wikipedia";
    public const string Zotero = "zotero";

    /// <summary>A source's name in a sentence, by its type.</summary>
    public static string Name(string type) => type switch { Wikipedia => "Wikipedia", Zotero => "Zotero", _ => type };
}
