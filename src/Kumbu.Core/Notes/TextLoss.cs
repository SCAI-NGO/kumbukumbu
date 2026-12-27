// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;

namespace Kumbu.Core.Notes;

/// <summary>How much of a text a write takes away, measured in the characters one sees.</summary>
public static class TextLoss
{
    /// <summary>What must go for a halved note to be worth a version (ADR 0226): a short list loses half of itself while
    /// it is typed.</summary>
    private const int WorthKeeping = 200;

    /// <summary>Nothing one sees is left of a text that had something.</summary>
    public static bool Empties(string before, string after) => Visible(before) > 0 && Visible(after) == 0;

    /// <summary>Less than half is left, though something is.</summary>
    public static bool Halves(string before, string after) => Visible(after) is > 0 and var left && left < Visible(before) / 2.0;

    /// <summary>Whether what a write replaces is kept even within its session: it empties the note, or takes away most of one
    /// with some length.</summary>
    public static bool IsWorthKeeping(string before, string after) =>
        Empties(before, after) || (Halves(before, after) && Visible(before) - Visible(after) >= WorthKeeping);

    /// <summary>The characters one sees: blank lines and invisible ones don't fill up what was taken away.</summary>
    private static int Visible(string text) =>
        text.EnumerateRunes().Count(r => !Rune.IsWhiteSpace(r) && Rune.GetUnicodeCategory(r) is not (UnicodeCategory.Control or UnicodeCategory.Format)
            // Drawn as nothing though no format character: fillers, joiners, variation selectors, tags.
            && r.Value is not (0x034F or 0x115F or 0x1160 or 0x2065 or 0x1D159 or 0x13441 or 0x17B4 or 0x17B5 or (>= 0x180B and <= 0x180F) or 0x2800 or 0x3164 or (>= 0xFE00 and <= 0xFE0F) or 0xFFA0 or (>= 0xFFF0 and <= 0xFFF8) or (>= 0xE0000 and <= 0xE0FFF)));
}
