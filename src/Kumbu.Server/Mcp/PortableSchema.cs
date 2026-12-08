// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Kumbu.Server.Mcp;

/// <summary>
/// The tools' input schemas in the subset every common MCP client takes (ADR 0130). The SDK writes an optional
/// parameter as <c>"type": ["string", "null"]</c> with <c>"default": null</c>; Gemini CLI and GitHub Copilot refuse a
/// whole server for one such type, and some clients read a null default as required. An optional parameter is one left
/// out of <c>required</c>, so it keeps its one type and loses the null default; nothing else changes.
/// </summary>
public static class PortableSchema
{
    /// <summary>Keywords outside the subset: Gemini's function declarations know none of them.</summary>
    private static readonly string[] Refused = ["anyOf", "oneOf", "allOf", "not", "$ref", "$defs", "definitions", "additionalProperties", "patternProperties", "const"];

    /// <summary>The schema with each nullable type narrowed to its other type and each null default dropped.</summary>
    public static JsonElement Of(JsonElement schema)
    {
        var node = JsonNode.Parse(schema.GetRawText())!;
        Narrow(node);
        return JsonDocument.Parse(node.ToJsonString()).RootElement.Clone();
    }

    private static void Narrow(JsonNode? node)
    {
        if (node is not JsonObject schema) return;
        if (schema["type"] is JsonArray types && types.Select(t => (string?)t).Where(t => t != "null").ToList() is [{ } single])
        {
            schema["type"] = single;
        }

        if (schema.TryGetPropertyValue("default", out var value) && value is null) schema.Remove("default");
        if (schema["properties"] is JsonObject properties)
        {
            foreach (var (_, property) in properties) Narrow(property);
        }

        Narrow(schema["items"]);
    }

    /// <summary>What a strict client would refuse in <paramref name="schema"/>, each with where it is; empty if nothing.</summary>
    public static IReadOnlyList<string> Problems(JsonElement schema)
    {
        var problems = new List<string>();
        Check(schema, "", problems);
        return problems;
    }

    private static void Check(JsonElement schema, string at, List<string> problems)
    {
        if (schema.ValueKind != JsonValueKind.Object) return;
        var where = at.Length == 0 ? "the schema" : at;
        if (schema.TryGetProperty("type", out var type) && type.ValueKind != JsonValueKind.String) problems.Add($"{where}: type is not a single type");
        if (schema.TryGetProperty("default", out var value) && value.ValueKind == JsonValueKind.Null) problems.Add($"{where}: default is null");
        foreach (var keyword in Refused)
        {
            if (schema.TryGetProperty(keyword, out _)) problems.Add($"{where}: {keyword}");
        }

        if (schema.TryGetProperty("properties", out var properties) && properties.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in properties.EnumerateObject()) Check(property.Value, $"{at}/{property.Name}", problems);
        }

        if (schema.TryGetProperty("items", out var items)) Check(items, $"{at}[]", problems);
    }
}
