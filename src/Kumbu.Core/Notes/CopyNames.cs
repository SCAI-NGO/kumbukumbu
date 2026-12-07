// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>The names a copy takes where its own is taken, as the web app's Duplicate names a note's: "Copy of plan.md",
/// then "Copy of plan 2.md", "Copy of plan 3.md"; a file keeps its extension, a folder has none.</summary>
public static class CopyNames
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
}
