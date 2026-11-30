// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Kumbu.Core.Queries;

/// <summary>The types a property can be declared with, as Obsidian names them in <c>.obsidian/types.json</c>.</summary>
public enum PropertyType
{
    Text,
    Multitext,
    Number,
    Checkbox,
    Date,
    Datetime,
}

/// <summary>Reads a vault's declared property types. Obsidian declares them for the whole vault, not per note,
/// so a note's <c>birthday</c> is a date because the vault says so, not because of how it is written.</summary>
public static class PropertyTypes
{
    public static readonly IReadOnlyDictionary<string, PropertyType> None = new Dictionary<string, PropertyType>(StringComparer.OrdinalIgnoreCase);

    // Obsidian writes "aliases" and "tags" as types of their own; both are lists of text.
    private static readonly Dictionary<string, PropertyType> Names = new(StringComparer.Ordinal)
    {
        ["text"] = PropertyType.Text,
        ["multitext"] = PropertyType.Multitext,
        ["aliases"] = PropertyType.Multitext,
        ["tags"] = PropertyType.Multitext,
        ["number"] = PropertyType.Number,
        ["checkbox"] = PropertyType.Checkbox,
        ["date"] = PropertyType.Date,
        ["datetime"] = PropertyType.Datetime,
    };

    // Lists of text in every vault, declared or not.
    private static readonly Dictionary<string, PropertyType> BuiltIn = new(StringComparer.OrdinalIgnoreCase)
    {
        ["tags"] = PropertyType.Multitext,
        ["aliases"] = PropertyType.Multitext,
        ["cssclasses"] = PropertyType.Multitext,
    };

    /// <summary>The type a property has in a vault with these declarations: its own, else tags, aliases and cssclasses
    /// as lists; null for one that is typed by how its values are written.</summary>
    public static PropertyType? Of(string name, IReadOnlyDictionary<string, PropertyType> types) =>
        types.TryGetValue(name, out var declared) || BuiltIn.TryGetValue(name, out declared) ? declared : null;

    /// <summary>The type of an Obsidian type name ("date"), matched exactly as types.json writes it; null for another name.</summary>
    public static PropertyType? Named(string name) => Names.TryGetValue(name, out var type) ? type : null;

    // The declarations by the SHA-256 of the text they were read from, so each query of an unchanged file gets the same
    // dictionary and a note's typed properties are found by reference, not by comparing every declaration. Bounded: a
    // full cache starts over, and each text is at most MaxFileBytes.
    private const int Remembered = 64;
    private static readonly ConcurrentDictionary<string, IReadOnlyDictionary<string, PropertyType>> ByText = new(StringComparer.Ordinal);

    /// <summary>The <c>types</c> of a <c>types.json</c>; a file that isn't one, or is larger than <see cref="MaxFileBytes"/>, or a
    /// type name Obsidian doesn't have, declares nothing.</summary>
    public static IReadOnlyDictionary<string, PropertyType> Read(string json)
    {
        if (Encoding.UTF8.GetByteCount(json) > MaxFileBytes) return None;
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json)));
        if (ByText.TryGetValue(key, out var known)) return known;
        if (ByText.Count >= Remembered) ByText.Clear();
        return ByText.GetOrAdd(key, Parse(json));
    }

    private static IReadOnlyDictionary<string, PropertyType> Parse(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("types", out var types)
                || types.ValueKind != JsonValueKind.Object) return None;

            var declared = new Dictionary<string, PropertyType>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in types.EnumerateObject())
            {
                if (property.Value.ValueKind == JsonValueKind.String && Names.TryGetValue(property.Value.GetString()!, out var type))
                    declared[property.Name] = type;
            }

            return declared;
        }
        catch (JsonException)
        {
            return None;
        }
    }

    /// <summary>The largest <c>types.json</c> written: some thousands of declarations, far more than a vault has
    /// properties, and small enough that reading it for every query costs nothing (security audit 0.8.0, L8-24).</summary>
    public const int MaxFileBytes = 256 * 1024;

    /// <summary>The <see cref="Problem"/> of a file over <see cref="MaxFileBytes"/>.</summary>
    public const string TooLarge = "is larger than 256 KB, the limit for the vault's property types";

    /// <summary>Why <paramref name="bytes"/> can't be the vault's <c>types.json</c>, or null: it is written as Obsidian
    /// reads it, a JSON object whose <c>types</c> (if any) maps names to Obsidian's type names, so a write can't leave
    /// the vault's queries reading nothing by accident, nor something no query understands.</summary>
    public static string? Problem(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length > MaxFileBytes) return TooLarge;
        try
        {
            using var document = JsonDocument.Parse(bytes.ToArray());
            if (document.RootElement.ValueKind != JsonValueKind.Object) return "isn't a JSON object; Obsidian's file is {\"types\": {\"due\": \"date\"}}";
            if (!document.RootElement.TryGetProperty("types", out var types)) return null;
            if (types.ValueKind != JsonValueKind.Object) return "has types that aren't a JSON object of names and types";
            foreach (var property in types.EnumerateObject())
            {
                if (property.Value.ValueKind != JsonValueKind.String || !Names.ContainsKey(property.Value.GetString()!))
                    return $"declares {property.Name} as {property.Value.GetRawText()}, not a type: {string.Join(", ", TypeNames.SkipLast(1))} or {TypeNames[^1]}";
            }

            return null;
        }
        catch (JsonException e)
        {
            return $"isn't JSON: {e.Message}";
        }
    }

    /// <summary>The names Obsidian writes in types.json.</summary>
    public static IReadOnlyList<string> TypeNames { get; } = ["text", "multitext", "number", "checkbox", "date", "datetime", "aliases", "tags"];

    private static readonly JsonSerializerOptions Written = new() { WriteIndented = true, NewLine = "\n", Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>A <c>types.json</c> (null: none yet) that declares <paramref name="property"/> as <paramref name="type"/>,
    /// an Obsidian type name: every other key kept, in its place, and a property already declared under another case
    /// keeps its name as written, as the declarations ignore case. Written as Obsidian writes the file, indented by two.
    /// Throws <see cref="FormatException"/> for a file that isn't a map with a map of <c>types</c>, that has a key twice,
    /// or that is or would grow larger than <see cref="MaxFileBytes"/>: none is Obsidian's to overwrite.</summary>
    public static string Declare(string? json, string property, string type)
    {
        if (json is not null && Encoding.UTF8.GetByteCount(json) > MaxFileBytes) throw new FormatException($"types.json is larger than {MaxFileBytes / 1024} KB.");
        string written;
        try
        {
            var root = string.IsNullOrWhiteSpace(json) ? [] : JsonNode.Parse(json) as JsonObject ?? throw new FormatException("types.json isn't a JSON object.");
            if (root["types"] is null) root["types"] = new JsonObject();
            if (root["types"] is not JsonObject types) throw new FormatException("types.json's types isn't a JSON object.");
            var name = types.Select(t => t.Key).FirstOrDefault(k => string.Equals(k, property, StringComparison.OrdinalIgnoreCase)) ?? property;
            types[name] = type;
            written = root.ToJsonString(Written);
        }
        catch (JsonException e)
        {
            throw new FormatException($"types.json isn't JSON: {e.Message}", e);
        }
        // System.Text.Json's nodes refuse a key written twice in one object, as Obsidian would never write it.
        catch (ArgumentException e)
        {
            throw new FormatException("types.json has a key twice.", e);
        }

        return Encoding.UTF8.GetByteCount(written) <= MaxFileBytes ? written : throw new FormatException($"types.json would grow larger than {MaxFileBytes / 1024} KB.");
    }
}
