// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Frozen;
using System.Globalization;

namespace Kumbu.Core.Wikipedia;

/// <summary>
/// The language codes of the Wikipedias that are open. A host or a language a person types is only ever used when it is
/// in this list, so a crafted code (<c>../</c>, <c>xx.evil</c>) never reaches a request.
/// </summary>
public static class WikipediaLanguages
{
    // Written from knowledge of Wikimedia's site matrix (December 2026), because the matrix was not reachable when this
    // was written (HTTP 429): the language entries whose site has the code "wiki" and is not closed. Closed ones (tlh,
    // mo, ho, aa, cho, kj, ...) are left out. To regenerate, fetch
    // https://meta.wikimedia.org/w/api.php?action=sitematrix&smtype=language&format=json&smsiteprop=code|dbname&smstate=all&formatversion=2
    // with a User-Agent of ours, keep the sites with code "wiki" that are not "closed", and take each language's "code".
    private static readonly string[] Codes =
    [
        "ab", "ace", "ady", "af", "ak", "als", "alt", "am", "ami", "an", "ang", "anp", "ar", "arc", "ary", "arz", "as",
        "ast", "atj", "av", "avk", "awa", "ay", "az", "azb", "ba", "ban", "bar", "bat-smg", "bcl", "be", "be-tarask",
        "bg", "bh", "bi", "bjn", "blk", "bm", "bn", "bo", "bpy", "br", "bs", "bug", "bxr", "ca", "cbk-zam", "cdo", "ce",
        "ceb", "ch", "chr", "chy", "ckb", "co", "cr", "crh", "cs", "csb", "cu", "cv", "cy", "da", "dag", "de", "dga",
        "din", "diq", "dsb", "dty", "dv", "dz", "ee", "el", "eml", "en", "eo", "es", "et", "eu", "ext", "fa", "fat",
        "ff", "fi", "fiu-vro", "fj", "fo", "fon", "fr", "frp", "frr", "fur", "fy", "ga", "gag", "gan", "gcr", "gd", "gl",
        "glk", "gn", "gom", "gor", "got", "gpe", "gu", "guc", "gur", "guw", "gv", "ha", "hak", "haw", "he", "hi", "hif",
        "hr", "hsb", "ht", "hu", "hy", "hyw", "ia", "id", "ie", "ig", "ik", "ilo", "inh", "io", "is", "it", "iu", "ja",
        "jam", "jbo", "jv", "ka", "kaa", "kab", "kbd", "kbp", "kcg", "kg", "ki", "kk", "kl", "km", "kn", "ko", "koi",
        "krc", "ks", "ksh", "ku", "kv", "kw", "ky", "la", "lad", "lb", "lbe", "lez", "lfn", "lg", "li", "lij", "lld",
        "lmo", "ln", "lo", "lt", "ltg", "lv", "mad", "mai", "map-bms", "mdf", "mg", "mhr", "mi", "min", "mk", "ml", "mn",
        "mni", "mnw", "mr", "mrj", "ms", "mt", "mwl", "my", "myv", "mzn", "na", "nah", "nap", "nds", "nds-nl", "ne",
        "new", "nia", "nl", "nn", "no", "nov", "nqo", "nrm", "nso", "nv", "ny", "oc", "olo", "om", "or", "os", "pa",
        "pag", "pam", "pap", "pcd", "pcm", "pdc", "pfl", "pi", "pih", "pl", "pms", "pnb", "pnt", "ps", "pt", "pwn",
        "qu", "rm", "rmy", "rn", "ro", "roa-rup", "roa-tara", "ru", "rue", "rw", "sa", "sah", "sat", "sc", "scn", "sco",
        "sd", "se", "sg", "sh", "shi", "shn", "si", "simple", "sk", "skr", "sl", "sm", "smn", "sn", "so", "sq", "sr",
        "srn", "ss", "st", "stq", "su", "sv", "sw", "szl", "szy", "ta", "tay", "tcy", "te", "tet", "tg", "th", "ti",
        "tk", "tl", "tn", "to", "tpi", "tr", "trv", "ts", "tt", "tum", "tw", "ty", "tyv", "udm", "ug", "uk", "ur", "uz",
        "ve", "vec", "vep", "vi", "vls", "vo", "wa", "war", "wo", "wuu", "xal", "xh", "xmf", "yi", "yo", "yue", "za",
        "zea", "zh", "zh-classical", "zh-min-nan", "zh-yue", "zu",
    ];

    private static readonly FrozenSet<string> Known = Codes.ToFrozenSet(StringComparer.Ordinal);

    public static IReadOnlyList<string> All => Codes;

    /// <summary>Whether this is, exactly (lower case, hyphens and all), the code of an open Wikipedia.</summary>
    public static bool IsKnown(string code) => Known.Contains(code);

    /// <summary>The language's English name ("German" for <c>de</c>), as .NET knows it; the code itself where it knows none
    /// (most of Wikipedia's own codes, such as <c>bat-smg</c>, aren't cultures).</summary>
    public static string Name(string code)
    {
        if (code == "simple") return "Simple English";
        try
        {
            var name = CultureInfo.GetCultureInfo(code, predefinedOnly: true).EnglishName;
            return name.StartsWith("Unknown", StringComparison.Ordinal) ? code : name;
        }
        catch (CultureNotFoundException)
        {
            return code;
        }
    }
}
