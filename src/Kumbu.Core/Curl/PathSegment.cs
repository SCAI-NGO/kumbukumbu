// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;

namespace Kumbu.Core.Curl;

/// <summary>A path segment as a server behind a site may read it (named sources spec §3.1, §4): one that decodes
/// <c>%2F</c>, <c>%5C</c>, <c>%2E</c> and <c>%3B</c> before it resolves dot segments, or drops a <c>;parameter</c> as
/// Tomcat does, reads <c>..%2f</c>, <c>%2E%2E%2F</c>, <c>..%5c</c>, <c>..;</c> and <c>a;x%2F..</c> as a step up. Only
/// those four escapes are decoded, so <c>group%2Fproject</c> stays one segment that steps nowhere; a value escaped
/// twice (<c>%252e</c>) is left to the host, which stays the boundary.</summary>
public static partial class PathSegment
{
    /// <summary><paramref name="segment"/> with <c>%2F</c>, <c>%5C</c>, <c>%2E</c> and <c>%3B</c> decoded, in either case.</summary>
    public static string Decoded(string segment) =>
        Escape().Replace(segment, m => m.Value.ToUpperInvariant() switch { "%2F" => "/", "%5C" => "\\", "%3B" => ";", _ => "." });

    /// <summary>Whether <paramref name="segment"/>, decoded and split on its slashes, holds a piece that is <c>.</c> or
    /// <c>..</c>, whole or cut at its first <c>;</c>.</summary>
    public static bool StepsAside(string segment) =>
        Decoded(segment).Split('/', '\\').Any(piece => piece.Split(';')[0] is "." or "..");

    [GeneratedRegex("%(2[fFeE]|5[cC]|3[bB])")]
    private static partial Regex Escape();
}
