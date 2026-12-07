// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;

namespace Kumbu.Core.Callouts;

/// <summary>
/// The mentions of a comment (teamwork design §1.3): <c>@</c> at the start of a line or after a character that is not a
/// letter, digit, <c>_</c>, <c>.</c> or <c>@</c> (so <c>a@b.c</c> is none), then 1 to 64 letters, digits, <c>_</c>,
/// <c>.</c> and <c>-</c>, a trailing <c>.</c> or <c>-</c> not counted. Handles are compared after NFKC and invariant
/// lower-casing. Whom a handle names is the server's matter, per viewer.
/// </summary>
public static class Mentions
{
    public const int MaxLength = 64;

    /// <summary>The handles <paramref name="text"/> mentions, folded, in order.</summary>
    public static IReadOnlyList<string> Find(string text)
    {
        var folded = text.Normalize(NormalizationForm.FormKC);
        var found = new List<string>();
        for (var i = folded.IndexOf('@'); i >= 0; i = folded.IndexOf('@', i + 1))
        {
            if (i > 0 && Before(folded, i) is var before && (before.Value is '_' or '.' or '@' || Word(before))) continue;
            var end = i + 1;
            while (end < folded.Length && At(folded, end) is var (rune, length) && (rune.Value is '_' or '.' or '-' || Word(rune))) end += length;
            var handle = folded[(i + 1)..end].TrimEnd('.', '-');
            if (handle.Length is > 0 and <= MaxLength) found.Add(handle.ToLowerInvariant());
        }

        return found;
    }

    /// <summary>A person's name as a handle: without its spaces, folded as <see cref="Find"/> folds a mention.</summary>
    public static string Handle(string name) =>
        string.Concat(name.Normalize(NormalizationForm.FormKC).Where(c => !char.IsWhiteSpace(c))).ToLowerInvariant();

    /// <summary>Whether any of <paramref name="lines"/> mentions one of <paramref name="names"/>.</summary>
    public static bool Names(IEnumerable<string> lines, IEnumerable<string> names)
    {
        var handles = names.Select(Handle).Where(h => h.Length > 0).ToHashSet(StringComparer.Ordinal);
        return handles.Count > 0 && lines.Any(line => Find(line).Any(handles.Contains));
    }

    /// <summary>A letter or digit, or a mark that combines with one.</summary>
    private static bool Word(Rune rune) =>
        Rune.IsLetterOrDigit(rune) || Rune.GetUnicodeCategory(rune) is UnicodeCategory.NonSpacingMark or UnicodeCategory.SpacingCombiningMark;

    /// <summary>The character at <paramref name="index"/>, a lone surrogate as the replacement character.</summary>
    private static (Rune Rune, int Length) At(string text, int index) =>
        Rune.TryGetRuneAt(text, index, out var rune) ? (rune, rune.Utf16SequenceLength) : (Rune.ReplacementChar, 1);

    /// <summary>The character before <paramref name="index"/>, a pair read whole.</summary>
    private static Rune Before(string text, int index) =>
        index >= 2 && char.IsSurrogatePair(text[index - 2], text[index - 1]) ? At(text, index - 2).Rune : At(text, index - 1).Rune;
}
