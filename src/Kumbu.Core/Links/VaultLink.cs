// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Links;

/// <summary>
/// A note's or file's web address written in a note, <c>https://host/n/&lt;vault id&gt;/&lt;path&gt;</c>: a link that may lead
/// into another vault (links across vaults design §1). It names the vault by its id, which is the same for everyone; the
/// host doesn't count.
/// </summary>
/// <param name="Line">0-based line of the note.</param>
/// <param name="Start">Character index of the address in that line.</param>
/// <param name="Raw">The address as written, without what stands around it.</param>
/// <param name="VaultId">The vault's id, 32 lower-case hex digits.</param>
/// <param name="Path">The path from the vault's root, decoded: <c>/projects/plan.md</c>.</param>
/// <param name="Subpath">"#Heading", "#^block", a query, or "", as written.</param>
public sealed partial record VaultLink(int Line, int Start, string Raw, string VaultId, VaultPath Path, string Subpath)
{
    /// <summary>What every address into the vault holds: a note without it has no such link.</summary>
    public static string Mark(string vaultId) => $"/n/{vaultId}/";

    /// <summary>The addresses in a note, in order: in a Markdown link, in angle brackets or bare; none in code.</summary>
    public static IReadOnlyList<VaultLink> Parse(string content)
    {
        if (!content.Contains("/n/", StringComparison.Ordinal)) return [];
        var lines = Lines.Split(content);
        var code = Outline.CodeLines(lines);
        var result = new List<VaultLink>();
        for (var i = 0; i < lines.Count; i++)
        {
            if (code[i] || !lines[i].Contains("/n/", StringComparison.Ordinal)) continue;
            var spans = NoteLink.CodeSpans(lines[i]);
            var span = 0;
            var end = 0;
            foreach (Match m in AddressRegex().Matches(lines[i]))
            {
                while (span < spans.Count && spans[span].End <= m.Index) span++;
                if (span < spans.Count && spans[span].Start <= m.Index) continue;
                var start = m.Index + m.Length;
                if (start < end) continue;
                var (rest, escaped) = Rest(lines[i], m.Index, start);
                end = start + rest.Length;
                if (Decode(escaped ? EscapeRegex().Replace(rest, "$1") : rest) is not var (path, subpath)) continue;
                result.Add(new VaultLink(i, m.Index, lines[i][m.Index..end], m.Groups["id"].Value, path, subpath));
            }
        }

        return result;
    }

    /// <summary>
    /// What follows the vault's id in an address that begins at <paramref name="start"/>, as Markdown ends it: in a link's
    /// angle brackets at the ">", spaces included; as a link's destination at a space or the bracket that closes the link;
    /// else, bare or in brackets of its own, as GFM ends one, without the punctuation of the sentence around it. A
    /// destination may hold Markdown's escapes. The web app gets the same from its Markdown parser (vaultLinks.ts).
    /// </summary>
    private static (string Text, bool Escaped) Rest(string line, int start, int from)
    {
        var before = line.AsSpan(0, start);
        if (before.EndsWith("](<") && line.IndexOf('>', from) is >= 0 and var close) return (line[from..close], true);
        var destination = before.EndsWith("](");
        var (at, open) = (from, 0);
        for (; at < line.Length && !char.IsWhiteSpace(line[at]) && line[at] is not ('<' or '>'); at++)
        {
            if (destination && line[at] == '\\' && at + 1 < line.Length && char.IsAsciiLetterOrDigit(line[at + 1]) is false && line[at + 1] != ' ') at++;
            else if (!destination && line[at] is '[' or ']' or '"' or '`' or '|' or '\\') break;
            else if (line[at] == '(') open++;
            else if (line[at] == ')' && --open < 0) break;
        }

        return destination ? (line[from..at], true) : (line[from..at].TrimEnd('.', ',', ';', ':', '!', '?', '*', '_', '~', '\''), false);
    }

    /// <summary>The same address leading to <paramref name="target"/>, a path with its vault, in the vault of this id; its host and fragment unchanged.</summary>
    public string WithPath(VaultPath target)
    {
        var mark = Mark(VaultId);
        return Raw[..(Raw.IndexOf(mark, StringComparison.Ordinal) + mark.Length)] + Encode(target.Segments.Skip(1)) + Subpath;
    }

    /// <summary>A path from the vault's root as an address holds it, each segment escaped on its own.</summary>
    public static string Encode(IEnumerable<string> segments) => string.Join('/', segments.Select(Uri.EscapeDataString));

    /// <summary>The path and what follows it; null for one that names no file: a folder, or a segment that would climb or
    /// hold a slash once decoded.</summary>
    private static (VaultPath Path, string Subpath)? Decode(string text)
    {
        var end = text.IndexOfAny(['?', '#']);
        var (path, subpath) = end < 0 ? (text, "") : (text[..end], text[end..]);
        var segments = path.Split('/').Select(Uri.UnescapeDataString).ToList();
        if (segments.Any(s => s.Length == 0 || s is "." or ".." || s.Contains('/') || s.Any(char.IsControl))) return null;
        return VaultPath.TryParse("/" + string.Join('/', segments), out var parsed) ? (parsed, subpath) : null;
    }

    // Not after a letter, as GFM has it: Chinese and Japanese put no space before an address.
    [GeneratedRegex(@"(?<![A-Za-z])https?://[^\s/()<>\[\]""`|\\]+/n/(?<id>[0-9a-f]{32})/")]
    private static partial Regex AddressRegex();

    [GeneratedRegex(@"\\([!-/:-@\[-`{-~])")]
    private static partial Regex EscapeRegex();
}
