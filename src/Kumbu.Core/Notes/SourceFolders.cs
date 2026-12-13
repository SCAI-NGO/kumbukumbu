// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>
/// Where a source keeps the files that belong to one of its notes (external note images design): beside the note, in
/// <c>.{source type}/{note name}/</c>, the convention Zotero's PDFs follow too.
/// </summary>
public static class SourceFolders
{
    /// <summary>The source types that keep files beside their notes.</summary>
    private static readonly string[] Types = [NoteSources.Wikipedia, "zotero"];

    /// <summary>The folder of <paramref name="note"/>'s files from the source <paramref name="type"/>: its own folder's
    /// <c>.{type}/{note name without .md}</c>.</summary>
    public static VaultPath For(VaultPath note, string type)
    {
        var folder = note.Segments.Take(note.Segments.Count - 1).Aggregate(VaultPath.Root, (path, segment) => path.Child(segment));
        var name = note.Name.EndsWith(".md", StringComparison.Ordinal) ? note.Name[..^3] : note.Name;
        return folder.Child("." + type).Child(name);
    }

    /// <summary>Some segment of <paramref name="path"/> is the folder of a known source (<c>.wikipedia</c>, <c>.zotero</c>).</summary>
    public static bool IsWithin(VaultPath path) => path.Segments.Skip(1).Any(s => s.Length > 1 && s[0] == '.' && Types.Contains(s[1..], StringComparer.Ordinal));
}
