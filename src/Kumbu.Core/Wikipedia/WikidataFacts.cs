// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;

namespace Kumbu.Core.Wikipedia;

/// <summary>The facts an article takes from its Wikidata item (Wikidata properties design §3, ADR 0217): a fixed list of
/// statements as properties with English names, whatever the article's language, each name of one type. People write
/// queries against the names: renaming one breaks them.</summary>
public static partial class WikidataFacts
{
    /// <summary>The most values one property keeps, and the most names (<see cref="Ids"/>) one item's facts need, so that one
    /// request brings them all.</summary>
    public const int MaxValues = 10, MaxNames = 50;

    private const int MaxNameLength = 200;

    private const string YearSuffix = "_year";

    private enum FactType
    {
        /// <summary>Other items, by their English names: always a list.</summary>
        Names,

        /// <summary>A date, written only when the day is known, and its year beside it.</summary>
        Date,

        /// <summary>A whole number, the most recent one.</summary>
        Count,

        /// <summary>Latitude and longitude, as one text.</summary>
        Place,
    }

    // In the order they are written; of two with one name the first the item has. Gender, religion, ethnicity, orientation,
    // health and political affiliation are left out on purpose.
    private static readonly (string Property, string Name, FactType Type)[] Known =
    [
        ("P31", "is_a", FactType.Names),
        ("P569", "born", FactType.Date),
        ("P570", "died", FactType.Date),
        ("P19", "birthplace", FactType.Names),
        ("P20", "deathplace", FactType.Names),
        ("P27", "citizenship", FactType.Names),
        ("P106", "occupation", FactType.Names),
        ("P17", "country", FactType.Names),
        ("P1082", "population", FactType.Count),
        ("P625", "coordinates", FactType.Place),
        ("P571", "inception", FactType.Date),
        ("P576", "dissolved", FactType.Date),
        ("P580", "start", FactType.Date),
        ("P585", "start", FactType.Date),
        ("P582", "end", FactType.Date),
        ("P50", "author", FactType.Names),
        ("P170", "creator", FactType.Names),
        ("P57", "director", FactType.Names),
        ("P175", "performer", FactType.Names),
        ("P577", "published", FactType.Date),
        ("P136", "genre", FactType.Names),
    ];

    private static readonly HashSet<string> Lists = [.. Known.Where(k => k.Type == FactType.Names).Select(k => k.Name)];

    private static readonly HashSet<string> Numbers =
        [.. Known.Where(k => k.Type == FactType.Date).Select(k => k.Name + YearSuffix), .. Known.Where(k => k.Type == FactType.Count).Select(k => k.Name)];

    /// <summary>Every name a fact can have.</summary>
    internal static IReadOnlyCollection<string> Names { get; } =
        [.. Known.Select(k => k.Name).Distinct(), .. Known.Where(k => k.Type == FactType.Date).Select(k => k.Name + YearSuffix).Distinct()];

    /// <summary>The facts in an item's <paramref name="claims"/>, as <c>wbgetentities</c> answers them; those that are items
    /// hold ids (<see cref="Ids"/>) until <see cref="Named"/>. Of each property only the best statements count: the preferred
    /// ones, else the normal ones.</summary>
    public static IReadOnlyList<SourceFact> Read(JsonElement claims)
    {
        var facts = new List<SourceFact>();
        // An item without statements answers an empty array.
        if (claims.ValueKind != JsonValueKind.Object) return facts;
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (property, name, type) in Known)
        {
            if (facts.Any(f => f.Name == name || f.Name == name + YearSuffix)) continue;
            if (!claims.TryGetProperty(property, out var all) || all.ValueKind != JsonValueKind.Array) continue;
            var best = Best(all);
            switch (type)
            {
                case FactType.Names:
                    var found = best.Select(Item).OfType<string>().Distinct(StringComparer.Ordinal).Take(MaxValues)
                        .Where(id => ids.Contains(id) || (ids.Count < MaxNames && ids.Add(id))).ToList();
                    if (found.Count > 0) facts.Add(new SourceFact(name, found));
                    break;
                case FactType.Date:
                    if (best.Select(s => Time(Value(s, "mainsnak"))).FirstOrDefault(t => t is not null) is not { } time) break;
                    if (time.Day is { } day) facts.Add(new SourceFact(name, [day]));
                    facts.Add(new SourceFact(name + YearSuffix, [time.Year.ToString(CultureInfo.InvariantCulture)]));
                    break;
                case FactType.Count:
                    if (best.OrderByDescending(At, StringComparer.Ordinal).Select(Count).FirstOrDefault(c => c is not null) is { } count) facts.Add(new SourceFact(name, [count]));
                    break;
                case FactType.Place:
                    if (best.Select(Place).FirstOrDefault(p => p is not null) is { } place) facts.Add(new SourceFact(name, [place]));
                    break;
            }
        }

        return facts;
    }

    /// <summary>The items whose names the facts of <see cref="Read"/> still need, each once.</summary>
    public static IReadOnlyList<string> Ids(IReadOnlyList<SourceFact> facts) =>
        [.. facts.Where(f => Lists.Contains(f.Name)).SelectMany(f => f.Values).Distinct(StringComparer.Ordinal)];

    /// <summary>The facts with each item's id as its name in <paramref name="names"/>; one without a name is left out.</summary>
    public static IReadOnlyList<SourceFact> Named(IReadOnlyList<SourceFact> facts, IReadOnlyDictionary<string, string> names) =>
    [
        .. facts.Select(f => !Lists.Contains(f.Name) ? f : f with
            {
                Values = [.. f.Values.Select(id => names.TryGetValue(id, out var name) ? Clean(name) : "").Where(n => n.Length > 0).Distinct(StringComparer.Ordinal)],
            }).Where(f => f.Values.Count > 0),
    ];

    /// <summary>The facts as frontmatter: names as a list, numbers and dates plain, a place as text.</summary>
    internal static IEnumerable<(string Key, string Yaml)> Properties(IReadOnlyList<SourceFact> facts) =>
        facts.Where(f => Names.Contains(f.Name) && f.Values.Count > 0).Select(f => (f.Name,
            Lists.Contains(f.Name) ? FrontmatterWrites.List(f.Values)
            : Numbers.Contains(f.Name) ? f.Values[0]
            : FrontmatterWrites.Scalar(f.Values[0])));

    /// <summary>Whether two articles' facts say the same, whatever revision of the item they were read at. None read isn't
    /// none found: only the latter drops the infobox's labels of the same names.</summary>
    public static bool Same(SourceFacts? a, SourceFacts? b)
    {
        var (left, right) = (a?.Items ?? [], b?.Items ?? []);
        return a is null == b is null && left.Count == right.Count && left.Zip(right).All(p => p.First.Name == p.Second.Name && p.First.Values.SequenceEqual(p.Second.Values, StringComparer.Ordinal));
    }

    private static List<JsonElement> Best(JsonElement statements)
    {
        var ranked = statements.EnumerateArray().Where(s => s.ValueKind == JsonValueKind.Object).ToLookup(s => Text(s, "rank"));
        return [.. ranked["preferred"].Any() ? ranked["preferred"] : ranked["normal"]];
    }

    /// <summary>What a statement says (its <c>mainsnak</c>), null when that is "unknown" or "none".</summary>
    private static JsonElement? Value(JsonElement statement, string snak) =>
        statement.TryGetProperty(snak, out var main) ? SnakValue(main) : null;

    private static JsonElement? SnakValue(JsonElement snak) =>
        snak.ValueKind == JsonValueKind.Object && Text(snak, "snaktype") == "value" && snak.TryGetProperty("datavalue", out var data)
            && data.ValueKind == JsonValueKind.Object && data.TryGetProperty("value", out var value) && value.ValueKind == JsonValueKind.Object ? value : null;

    private static string? Item(JsonElement statement) =>
        Value(statement, "mainsnak") is { } value && Text(value, "id") is { } id && ItemId().IsMatch(id) ? id : null;

    /// <summary>A time's year (negative: BC, none is 0) and, when Wikidata knows it and the calendar has it, its day. One known
    /// only to the decade or less is none: a year would claim more.</summary>
    private static (int Year, string? Day)? Time(JsonElement? value)
    {
        if (value is not { } time || !time.TryGetProperty("precision", out var p) || p.ValueKind != JsonValueKind.Number || !p.TryGetInt32(out var precision) || precision < 9) return null;
        if (TimePattern().Match(Text(time, "time") ?? "") is not { Success: true } match) return null;
        if (!int.TryParse(match.Groups["year"].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var year) || year == 0) return null;
        if (match.Groups["sign"].Value == "-") return (-year, null);
        var day = $"{year:0000}-{match.Groups["day"].Value}";
        return (year, precision >= 11 && DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) ? day : null);
    }

    /// <summary>A statement's point in time (P585) as Wikidata writes it, which sorts by time; "" without one, or BC.</summary>
    private static string At(JsonElement statement) =>
        statement.TryGetProperty("qualifiers", out var qualifiers) && qualifiers.ValueKind == JsonValueKind.Object
            && qualifiers.TryGetProperty("P585", out var times) && times.ValueKind == JsonValueKind.Array
            && times.EnumerateArray().Select(SnakValue).FirstOrDefault(v => v is not null) is { } value && Text(value, "time") is ['+', ..] time ? time : "";

    private static string? Count(JsonElement statement) =>
        Value(statement, "mainsnak") is { } value && Text(value, "unit") == "1"
            && long.TryParse(Text(value, "amount"), NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var count)
            ? count.ToString(CultureInfo.InvariantCulture) : null;

    private static string? Place(JsonElement statement) =>
        Value(statement, "mainsnak") is { } value && Text(value, "globe")?.EndsWith("/Q2", StringComparison.Ordinal) == true
            && Degrees(value, "latitude", 90) is { } latitude && Degrees(value, "longitude", 180) is { } longitude ? $"{latitude}, {longitude}" : null;

    private static string? Degrees(JsonElement value, string name, double most) =>
        value.TryGetProperty(name, out var n) && n.ValueKind == JsonValueKind.Number && n.TryGetDouble(out var degrees) && Math.Abs(degrees) <= most
            ? degrees.ToString("0.#####", CultureInfo.InvariantCulture) : null;

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    /// <summary>A name on one line, without control or format characters, at most <see cref="MaxNameLength"/> characters.</summary>
    private static string Clean(string name)
    {
        var kept = new StringBuilder();
        foreach (var rune in name.EnumerateRunes())
        {
            if (kept.Length + rune.Utf16SequenceLength > MaxNameLength) break;
            if (Rune.IsWhiteSpace(rune) || Rune.IsControl(rune)) kept.Append(' ');
            else if (Rune.GetUnicodeCategory(rune) != UnicodeCategory.Format) kept.Append(rune.ToString());
        }

        return Spaces().Replace(kept.ToString(), " ").Trim();
    }

    [GeneratedRegex(" {2,}")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"^Q[1-9][0-9]{0,15}\z")]
    private static partial Regex ItemId();

    [GeneratedRegex(@"^(?<sign>[+-])0*(?<year>[0-9]{1,4})-(?<day>[0-9]{2}-[0-9]{2})T")]
    private static partial Regex TimePattern();
}
