// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Notes;

/// <summary>One language of a source's note: the article's title there and the revision its text is of.</summary>
public sealed record SourceLanguage(string Title, long Revision, DateTime At);

/// <summary>
/// What a source keeps about a note it wrote (mount vaults design §3.4, ADR 0176), sealed in the payload beside the
/// content, never in the frontmatter, where a write could take it away. Only the source writes a note that has one.
/// </summary>
/// <param name="Type">The source's kind, as its writer reference's id: <see cref="NoteSources.Wikipedia"/>.</param>
/// <param name="Item">The Wikidata item, null for an article Wikipedia hasn't linked to one yet.</param>
/// <param name="Main">The main language: the one the note's content is in, set on adding and moved by a maintainer
/// (external notes design §4).</param>
/// <param name="Bodies">Each stored language's Markdown with Wikipedia's links, the canonical text: the content is
/// <c>Bodies[Main]</c> relinked, so relinking is always computed afresh from it.</param>
public sealed record NoteSource(
    string Type, string? Item, IReadOnlyDictionary<string, SourceLanguage> Languages, string Main, IReadOnlyDictionary<string, string> Bodies);

/// <summary>The sources a note can come from (external notes design §3), by their type, <see cref="NoteSource.Type"/>.</summary>
public static class NoteSources
{
    public const string Wikipedia = "wikipedia";

    /// <summary>A source's name in a sentence, by its type.</summary>
    public static string Name(string type) => type == Wikipedia ? "Wikipedia" : type;
}
