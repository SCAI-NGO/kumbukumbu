// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;

namespace Kumbu.Core.Curl;

/// <summary>A path segment as a server behind a site may read it (named sources spec §3.1, §4): one that decodes
/// <c>%2F</c>, <c>%5C</c>, <c>%2E</c> and <c>%3B</c> before it resolves dot segments, or drops a <c>;parameter</c> as
/// Tomcat does, reads <c>..%2f</c>, <c>%2E%2E%2F</c>, <c>..%5c</c>, <c>..;</c> and <c>a;x%2F..</c> as a step up. Only
/// those four escapes are decoded, so <c>group%2Fproject</c> stays one segment that steps nowhere. A value escaped twice
/// or more (<c>%252e</c>) is read as a host that decodes again would read it (audit 0.8.0, D4): <c>%25</c> is decoded to a
/// fixed point first, for the test only; the URL is sent as written. Other spellings (<c>..%09</c>, overlong UTF-8,
/// fullwidth dots) are left to the host, which stays the boundary.</summary>
public static partial class PathSegment
{
    /// <summary><paramref name="segment"/> with <c>%2F</c>, <c>%5C</c>, <c>%2E</c> and <c>%3B</c> decoded, in either case.</summary>
    public static string Decoded(string segment) =>
        Escape().Replace(segment, m => m.Value.ToUpperInvariant() switch { "%2F" => "/", "%5C" => "\\", "%3B" => ";", _ => "." });

    /// <summary>Whether <paramref name="segment"/>, its <c>%25</c> decoded until none is left, then decoded and split on its
    /// slashes, holds a piece that is <c>.</c> or <c>..</c>, whole or cut at its first <c>;</c>.</summary>
    public static bool StepsAside(string segment) =>
        Decoded(Unescaped(segment)).Split('/', '\\').Any(piece => piece.Split(';')[0] is "." or "..");

    /// <summary><c>%25</c> decoded to <c>%</c> until none is left; each round shortens the text, so it ends.</summary>
    private static string Unescaped(string segment)
    {
        while (segment.Contains("%25", StringComparison.Ordinal)) segment = segment.Replace("%25", "%", StringComparison.Ordinal);
        return segment;
    }

    [GeneratedRegex("%(2[fFeE]|5[cC]|3[bB])")]
    private static partial Regex Escape();
}
