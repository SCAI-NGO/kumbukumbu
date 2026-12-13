// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;

namespace Kumbu.Core.Zotero;

/// <summary>The two identifiers a Zotero item can be recognised by across libraries, in their one spelling each.</summary>
public static partial class ZoteroIdentity
{
    /// <summary>The DOI lower-cased, without its resolver prefix; null when it is empty or isn't one (a DOI starts <c>10.</c>).</summary>
    public static string? Doi(string? text)
    {
        var doi = (text ?? "").Trim().ToLowerInvariant();
        foreach (var prefix in new[] { "https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/", "doi:" })
            if (doi.StartsWith(prefix, StringComparison.Ordinal)) { doi = doi[prefix.Length..].TrimStart(); break; }
        return doi.StartsWith("10.", StringComparison.Ordinal) && !doi.Any(char.IsWhiteSpace) ? doi : null;
    }

    /// <summary>The first ISBN in the text (Zotero keeps several in one field), as an ISBN-13 of digits; an ISBN-10 is
    /// converted. Null when there is none. The check digit isn't verified: books carry typos, and the identity only has to be stable.</summary>
    public static string? Isbn13(string? text)
    {
        foreach (var token in (text ?? "").Split([' ', ',', ';', '\n', '\t'], StringSplitOptions.RemoveEmptyEntries))
        {
            var plain = token.Replace("-", "");
            if (Isbn13Pattern().IsMatch(plain)) return plain;
            if (Isbn10Pattern().IsMatch(plain))
            {
                var body = "978" + plain[..9];
                var sum = 0;
                for (var i = 0; i < 12; i++) sum += (body[i] - '0') * (i % 2 == 0 ? 1 : 3);
                return body + ((10 - sum % 10) % 10);
            }
        }
        return null;
    }

    [GeneratedRegex(@"^97[89][0-9]{10}\z")]
    private static partial Regex Isbn13Pattern();

    [GeneratedRegex(@"^[0-9]{9}[0-9Xx]\z")]
    private static partial Regex Isbn10Pattern();
}
