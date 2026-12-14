// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Zotero;

/// <summary>Where a Zotero item's files lie (Zotero items design §3.3).</summary>
public static class ZoteroPaths
{
    /// <summary>The PDF of the item whose note is at <paramref name="note"/>: in the note's Zotero folder
    /// (<see cref="SourceFolders.For"/>), named as the note, so <c>{note folder}/.zotero/{note name}/{note name}.pdf</c>.</summary>
    public static VaultPath PdfFor(VaultPath note)
    {
        var folder = SourceFolders.For(note, NoteSources.Zotero);
        return folder.Child(folder.Name + ".pdf");
    }

    /// <summary>The source as the note at <paramref name="note"/> links its PDF, if one is stored: the link is derived from
    /// where the note is now, never from where it was when the source last wrote it, so that a moved, renamed or copied
    /// note composes to a link that holds.</summary>
    public static ZoteroSource At(ZoteroSource source, VaultPath note) =>
        source.PdfPath is null ? source : source with { PdfPath = "/" + string.Join('/', PdfFor(note).Segments.Skip(1)) };
}
