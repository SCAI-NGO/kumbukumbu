// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>The names a copy takes where its own is taken, as the web app's Duplicate names a note's: "Copy of plan.md",
/// then "Copy of plan 2.md", "Copy of plan 3.md"; a file keeps its extension, a folder has none. And the name of a sync
/// client's conflict copy.</summary>
public static partial class CopyNames
{
    private const string Prefix = "Copy of ";

    /// <summary>The <paramref name="n"/>th copy's path (from 1) beside <paramref name="path"/>.</summary>
    public static VaultPath Of(VaultPath path, int n, bool folder)
    {
        var name = path.Name;
        var dot = folder ? -1 : name.LastIndexOf('.');
        var (stem, extension) = dot > 0 ? (name[..dot], name[dot..]) : (name, "");
        var parent = VaultPath.Root;
        foreach (var segment in path.Segments.SkipLast(1)) parent = parent.Child(segment);
        return parent.Child($"{Prefix}{stem}{(n > 1 ? $" {n}" : "")}{extension}");
    }

    /// <summary>The path of the file a conflict copy was made of, by the copy's name, as the Eidolon core writes it
    /// (<c>conflictCopyPath</c>): "Plan (conflict Laptop 2026-10-27 10-15).md" is of "Plan.md". Null for any other name.</summary>
    public static VaultPath? ConflictOriginal(VaultPath path)
    {
        if (path.Segments.Count < 2 || ConflictCopy().Match(path.Name) is not { Success: true } match) return null;
        var parent = VaultPath.Root;
        foreach (var segment in path.Segments.SkipLast(1)) parent = parent.Child(segment);
        return parent.Child(match.Groups["stem"].Value + match.Groups["extension"].Value);
    }

    [GeneratedRegex(@"^(?<stem>.+) \(conflict (?:.+ )?[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}-[0-9]{2}\)(?: [0-9]+)?(?<extension>\.[^.]+)?$", RegexOptions.CultureInvariant)]
    private static partial Regex ConflictCopy();
}
