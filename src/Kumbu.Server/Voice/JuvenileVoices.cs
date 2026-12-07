// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;

namespace Kumbu.Server.Voice;

/// <summary>
/// The juvenile-voice rule (voice spec, decision 14; ADR 0099), as chatsundere's ADR 0040: a voice whose name, description
/// or <c>descriptive</c> label holds one of these terms as a whole word is never listed and never read with. Always on.
/// Deliberately narrow and openly documented: <c>girl</c>, <c>young</c> and German <c>kind</c> are absent on purpose. The
/// list grows by curation only, each term with a reason.
/// </summary>
public static partial class JuvenileVoices
{
    public static readonly IReadOnlyList<string> Terms =
    [
        "kid", "kids", "kiddo", "child", "children", "childlike", "childish", "teen", "teens", "teenage", "teenager", "boy",
        "schoolboy", "schoolgirl", "little girl", "young girl", "toddler", "baby", "minor",
        "kinderstimme", "kindlich", "jugendlich", "teenie", "schüler", "schülerin", "schulmädchen", "mädchenstimme",
    ];

    private static readonly Regex Pattern = new(
        $"(?<![\\p{{L}}\\p{{N}}])(?:{string.Join('|', Terms.Select(Regex.Escape))})(?![\\p{{L}}\\p{{N}}])",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));

    /// <summary>Whether any of the voice's texts holds a juvenile term as a whole word.</summary>
    public static bool IsJuvenile(string? name, string? description, string? descriptive) =>
        new[] { name, description, descriptive }.Any(text => text is not null && Pattern.IsMatch(text));
}
