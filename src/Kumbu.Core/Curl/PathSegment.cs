// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;

namespace Kumbu.Core.Curl;

/// <summary>A path segment as a server behind a site may read it (named sources spec §3.1, §4): one that decodes
/// <c>%2F</c>, <c>%5C</c> and <c>%2E</c> before it resolves dot segments, or drops a <c>;parameter</c> as Tomcat does,
/// reads <c>..%2f</c>, <c>%2E%2E%2F</c>, <c>..%5c</c> and <c>..;</c> as a step up. Only those three escapes are
/// decoded, so <c>group%2Fproject</c> stays one segment that steps nowhere.</summary>
public static partial class PathSegment
{
    /// <summary><paramref name="segment"/> with <c>%2F</c>, <c>%5C</c> and <c>%2E</c> decoded, in either case.</summary>
    public static string Decoded(string segment) =>
        Escape().Replace(segment, m => m.Value.ToUpperInvariant() switch { "%2F" => "/", "%5C" => "\\", _ => "." });

    /// <summary>Whether <paramref name="segment"/>, decoded and without its <c>;parameter</c>, holds a <c>.</c> or
    /// <c>..</c> between its slashes.</summary>
    public static bool StepsAside(string segment)
    {
        var decoded = Decoded(segment);
        if (decoded.IndexOf(';') is var semicolon and >= 0) decoded = decoded[..semicolon];
        return decoded.Split('/', '\\').Any(piece => piece is "." or "..");
    }

    [GeneratedRegex("%(2[fFeE]|5[cC])")]
    private static partial Regex Escape();
}
