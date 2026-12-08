// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Links;

/// <summary>Pandoc citation keys (<c>[@smith2024]</c>) and the notes that stand for a cited work: a top-level front-matter
/// <c>citekey</c> equal to the key, ignoring case, or the name <c>@key.md</c> (citation keys spec, ADR 0133).</summary>
public static partial class Citations
{
    /// <summary>The longest key (in characters) asked for, as a file name has a limit.</summary>
    internal const int MaxKeyLength = 200;

    /// <summary>A key as Pandoc reads one: a letter, digit or <c>_</c>, then those and internal punctuation
    /// (<c>:.#$%&amp;-+?&lt;&gt;~/</c>), never ending in punctuation. The web app's <c>citations.ts</c> reads the same.</summary>
    public static bool IsKey(string key) => key.Length <= MaxKeyLength && Key().IsMatch(key);

    /// <summary>The notes of <paramref name="vault"/> among <paramref name="notes"/> that stand for <paramref name="key"/>,
    /// by path; archived notes left out.</summary>
    public static IReadOnlyList<VaultPath> NotesWith(IEnumerable<Note> notes, string vault, string key) =>
        [.. notes
            .Where(n => n.Path.Vault == vault && !ArchiveFolder.Contains(n.Path)
                && (n.Path.Name.Equals($"@{key}.md", StringComparison.OrdinalIgnoreCase) || string.Equals(KeyOf(n.Content), key, StringComparison.OrdinalIgnoreCase)))
            .Select(n => n.Path)
            .OrderBy(p => p.Value, StringComparer.Ordinal)];

    /// <summary>The note's top-level <c>citekey</c> text, trimmed; null if it has none or its front matter doesn't parse.</summary>
    private static string? KeyOf(string content)
    {
        if (!content.StartsWith("---", StringComparison.Ordinal)) return null;
        var lines = Lines.Split(content);
        var end = Outline.FrontmatterEnd(lines);
        // Most notes cite nothing; skip parsing their front matter.
        if (end == 0 || !lines.Take(end).Any(l => l.StartsWith("citekey", StringComparison.Ordinal))) return null;
        if (lines.Take(end).Sum(l => l.Length + 1) > NoteAliases.MaxFrontmatterLength) return null;
        try
        {
            return Frontmatter.Read(content).Values.GetValueOrDefault("citekey") is string key ? key.Trim() : null;
        }
        catch (Exception e) when (e is not (OutOfMemoryException or OperationCanceledException))
        {
            // As NoteAliases: a failure Frontmatter.Read doesn't know still means no key, never an exception reaching a request.
            return null;
        }
    }

    [GeneratedRegex(@"^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|[:.#$%&\-+?<>~/](?=[\p{L}\p{N}_:.#$%&\-+?<>~/]*[\p{L}\p{N}_]))*$")]
    private static partial Regex Key();
}
