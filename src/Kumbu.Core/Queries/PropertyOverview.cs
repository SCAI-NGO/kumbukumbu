// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;

namespace Kumbu.Core.Queries;

/// <summary>A note whose value of a property a type would leave as it is, written as it is in the note.</summary>
public sealed record PropertyMisfit(string Path, string Value);

/// <summary>The values of a property that don't fit a type: how many notes, and the first <see cref="PropertyOverview.Listed"/> in path order.</summary>
public sealed record PropertyMisfits(int Count, IReadOnlyList<PropertyMisfit> Notes);

/// <summary>
/// One property of a vault's notes. <c>Declared</c>: its type in the vault's types.json. <c>Kinds</c>: how its values
/// are written (text, number, checkbox, date, list, object), empty values not counted. <c>Misfits</c>: for every type,
/// the values a run would leave as they are if the property were declared it. <c>Guess</c>: for an undeclared property,
/// the narrowest type all its values fit, null when none does or it has no values.
/// </summary>
public sealed record PropertySummary(
    string Name, PropertyType? Declared, int Notes, IReadOnlyDictionary<string, int> Kinds,
    IReadOnlyDictionary<PropertyType, PropertyMisfits> Misfits, PropertyType? Guess);

/// <summary>The properties of a vault's notes as the property types screen shows them (queries UI spec 5.8, T2–T6).</summary>
public static class PropertyOverview
{
    /// <summary>How many misfits each type names.</summary>
    public const int Listed = 20;

    // Narrowest first: a checkbox or a number is also text, and any text is a list of one, but not the other way round.
    private static readonly PropertyType[] Narrowest =
        [PropertyType.Checkbox, PropertyType.Number, PropertyType.Date, PropertyType.Datetime, PropertyType.Text, PropertyType.Multitext];

    /// <summary>Most notes first, then by name, as <c>query properties</c> lists them. Each note's text is read once
    /// as it is written and once per type, every property declared that type, so a misfit is what the engine's own
    /// conversion leaves unconverted.</summary>
    public static IReadOnlyList<PropertySummary> Of(IEnumerable<(string Path, string Content)> notes, IReadOnlyDictionary<string, PropertyType> declared)
    {
        var sorted = notes.OrderBy(n => n.Path, TextOrder.Default).ToList();
        var written = sorted.Select(n => (n.Path, n.Content, Values: Properties.Read(n.Content).Values)).ToList();
        // Each name's values, gathered in one pass: looked up per name, a vault of many names would be read once for each.
        var valuesOf = new Dictionary<string, List<Value>>(StringComparer.Ordinal);
        foreach (var (_, _, values) in written)
        {
            foreach (var (name, value) in values)
            {
                if (!valuesOf.TryGetValue(name, out var list)) valuesOf[name] = list = [];
                list.Add(value);
            }
        }

        var names = valuesOf.Keys.ToList();

        var misfits = new Dictionary<(string Name, PropertyType Type), List<PropertyMisfit>>();
        foreach (var type in Enum.GetValues<PropertyType>())
        {
            // A name written in two cases (Born, born) is one declaration, as types.json ignores case.
            var asType = names.Distinct(StringComparer.OrdinalIgnoreCase).ToDictionary(n => n, _ => type, StringComparer.OrdinalIgnoreCase);
            foreach (var (path, content, values) in written)
            {
                foreach (var (name, value) in Properties.Read(content, asType).Values)
                {
                    if (Properties.Fits(value, type)) continue;
                    var key = (name, type);
                    if (!misfits.TryGetValue(key, out var list)) misfits[key] = list = [];
                    list.Add(new PropertyMisfit(path, values.TryGetValue(name, out var raw) ? Evaluator.Display(raw) : Evaluator.Display(value)));
                }
            }
        }

        return [.. names
            .Select(name =>
            {
                var values = valuesOf[name];
                var kinds = values.Where(v => v is not NullValue).GroupBy(Kind).ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
                var byType = Enum.GetValues<PropertyType>().ToDictionary(t => t, t => misfits.TryGetValue((name, t), out var list)
                    ? new PropertyMisfits(list.Count, [.. list.Take(Listed)]) : new PropertyMisfits(0, []));
                PropertyType? own = declared.TryGetValue(name, out var d) ? d : null;
                return new PropertySummary(name, own, values.Count, kinds, byType, own is null ? Guess(values, byType) : null);
            })
            .OrderByDescending(p => p.Notes).ThenBy(p => p.Name, TextOrder.Default)];
    }

    /// <summary>How a value is written, as <c>query properties</c> names it.</summary>
    public static string Kind(Value value) => value switch
    {
        TextValue => "text",
        NumberValue => "number",
        BooleanValue => "checkbox",
        DateValue => "date",
        ListValue => "list",
        _ => "object",
    };

    // A date with a time anywhere makes it a datetime: a date alone would drop that time.
    private static PropertyType? Guess(List<Value> values, Dictionary<PropertyType, PropertyMisfits> misfits)
    {
        if (values.All(v => v is NullValue)) return null;
        foreach (var type in Narrowest)
        {
            if (misfits[type].Count > 0) continue;
            if (type == PropertyType.Date && values.Any(v => v is DateValue { HasTime: true })) continue;
            return type;
        }

        return null;
    }
}
