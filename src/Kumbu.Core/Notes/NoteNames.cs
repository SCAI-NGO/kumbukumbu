// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>Which paths Kumbu² creates notes at (concept §4: it never creates names Windows can't store).</summary>
public static class NoteNames
{
    private static readonly HashSet<string> Reserved = new(
        ["CON", "PRN", "AUX", "NUL",
         .. Enumerable.Range(1, 9).Select(i => $"COM{i}"), .. Enumerable.Range(1, 9).Select(i => $"LPT{i}")],
        StringComparer.OrdinalIgnoreCase);

    /// <summary>Returns why a note can't be created at the path, or null if it can.</summary>
    public static string? Problem(VaultPath path)
    {
        if (path.Segments.Count < 2) return "notes live inside a vault, e.g. /Work/plan.md";
        if (!path.IsNote) return "note names end in .md";
        return NameProblem(path);
    }

    /// <summary>The longest name: what file systems store (ext4, NTFS, APFS), so a name always syncs to Obsidian.</summary>
    public const int MaxNameBytes = 255;

    /// <summary>
    /// Characters besides the controls (DEL and the C1 ones too, <see cref="Rune.IsControl"/>) that a name can't hold
    /// because a reader can't see them (security audit 0.8.0, L8-25): the line and paragraph separators, and the format characters, among them the direction overrides
    /// that show <c>a&lt;U+202E&gt;vsc.txt</c> as <c>atxt.csv</c> and the zero-width space that makes a twin of
    /// <c>a.csv</c>. Three kinds of format character stay, as names are written with them: the zero-width joiner and
    /// non-joiner (emoji sequences, Persian and the Indic scripts) and the tag characters of subdivision flags.
    /// </summary>
    private static bool Invisible(Rune rune) => Rune.GetUnicodeCategory(rune) switch
    {
        UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator => true,
        UnicodeCategory.Format => rune.Value is not (0x200C or 0x200D) and not (>= 0xE0020 and <= 0xE007F),
        _ => false,
    };

    private static string Shortened(string segment) => segment.Length <= 40 ? segment : segment[..40] + "…";

    /// <summary>Why nothing, note or attachment, can be created at the path because of a name in it; null if
    /// the names are fine. Asked on creation only: a name made before these rules stays readable.</summary>
    public static string? NameProblem(VaultPath path)
    {
        for (var i = 0; i < path.Segments.Count; i++)
        {
            var segment = path.Segments[i];

            // A folder marker is the one dot name Kumbu² creates, and only as the last segment.
            if (i == path.Segments.Count - 1 && segment == FolderMarker.Name) continue;
            if (segment.StartsWith('.')) return $"'{segment}' starts with '.', which hides it in Obsidian";
            if (Encoding.UTF8.GetByteCount(segment) > MaxNameBytes) return $"'{Shortened(segment)}' is longer than {MaxNameBytes} bytes, which file systems can't store";
            foreach (var rune in segment.EnumerateRunes())
            {
                if (Rune.IsControl(rune)) return $"'{segment}' contains a control character";
                if (Invisible(rune)) return $"'{segment}' contains U+{rune.Value:X4}, a character that can't be seen or turns the name's direction";
                if (rune.Value < 128 && "<>:\"\\|?*".Contains((char)rune.Value)) return $"'{segment}' contains '{rune}', which Windows can't store";
            }

            if (segment.EndsWith('.') || segment.EndsWith(' ')) return $"'{segment}' ends with a dot or space, which Windows can't store";
            if (Reserved.Contains(segment.Split('.')[0])) return $"'{segment}' is a reserved name on Windows";
        }

        return null;
    }
}
