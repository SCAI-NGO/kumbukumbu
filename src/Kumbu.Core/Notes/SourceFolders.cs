// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;

namespace Kumbu.Core.Notes;

/// <summary>
/// Where a source keeps the files that belong to one of its notes (external note images design): beside the note, in
/// <c>.{source type}/{note name}/</c>, the convention Zotero's PDFs follow too.
/// </summary>
public static class SourceFolders
{
    /// <summary>The source types that keep files beside their notes.</summary>
    private static readonly string[] Types = [NoteSources.Wikipedia, NoteSources.Zotero];

    /// <summary>The folder of <paramref name="note"/>'s files from the source <paramref name="type"/>: its own folder's
    /// <c>.{type}/{note name without .md}</c>.</summary>
    public static VaultPath For(VaultPath note, string type)
    {
        var folder = note.Segments.Take(note.Segments.Count - 1).Aggregate(VaultPath.Root, (path, segment) => path.Child(segment));
        var name = note.Name.EndsWith(".md", StringComparison.Ordinal) ? note.Name[..^3] : note.Name;
        return folder.Child("." + type).Child(name);
    }

    /// <summary>Some segment of <paramref name="path"/> is the folder of a known source (<c>.wikipedia</c>, <c>.zotero</c>).</summary>
    public static bool IsWithin(VaultPath path) => TypeOf(path) is not null;

    /// <summary>The source type of the first source's folder <paramref name="path"/> lies in (<see cref="IsWithin"/>), or null.</summary>
    public static string? TypeOf(VaultPath path) =>
        path.Segments.Skip(1).Where(s => s.Length > 1 && s[0] == '.' && Types.Contains(s[1..], StringComparer.Ordinal)).Select(s => s[1..]).FirstOrDefault();

    /// <summary>Where <paramref name="file"/>, one of the files of the note at <paramref name="from"/> (<see cref="For"/>),
    /// lies once the note is at <paramref name="to"/>: at the same place in the folder of <paramref name="to"/>. Null if it
    /// isn't in the folder of <paramref name="from"/>. A Zotero item's PDF is named as its note
    /// (<see cref="ZoteroPaths.PdfFor"/>), so it takes the name of <paramref name="to"/>.</summary>
    public static VaultPath? Rebased(VaultPath file, VaultPath from, VaultPath to, string type)
    {
        if (type == NoteSources.Zotero && file == ZoteroPaths.PdfFor(from)) return ZoteroPaths.PdfFor(to);
        var folder = For(from, type);
        if (!file.Value.StartsWith(folder.Value + "/", StringComparison.Ordinal)) return null;
        return file.Segments.Skip(folder.Segments.Count).Aggregate(For(to, type), (path, segment) => path.Child(segment));
    }
}
