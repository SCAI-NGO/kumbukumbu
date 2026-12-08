// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Server.Mcp;

namespace Kumbu.Server.Tests.Mcp;

/// <summary>
/// Every tool's input schema in the subset the strictest MCP clients take (ADR 0130): Gemini CLI and GitHub Copilot
/// refuse a whole server for one <c>"type": [..., "null"]</c>, Gemini's function declarations know no <c>anyOf</c>,
/// <c>$ref</c> or <c>additionalProperties</c>, and some clients read <c>"default": null</c> as required.
/// </summary>
[Collection("app")]
public sealed class PortableSchemaTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_tool_schema_keeps_to_the_portable_subset()
    {
        await using var client = await app.ConnectAsync();
        var tools = await client.ListToolsAsync(cancellationToken: Ct);

        Assert.NotEmpty(tools);
        foreach (var tool in tools)
        {
            Assert.Equal([], PortableSchema.Problems(tool.ProtocolTool.InputSchema).Select(p => $"{tool.Name}: {p}"));
        }
    }

    [Fact]
    public async Task An_optional_parameter_stays_optional_with_its_one_type()
    {
        await using var client = await app.ConnectAsync();
        var tools = await client.ListToolsAsync(cancellationToken: Ct);
        var edit = JsonNode.Parse(tools.Single(t => t.Name == "edit").ProtocolTool.InputSchema.GetRawText())!;

        Assert.Equal("string", (string?)edit["properties"]!["old_text"]!["type"]);
        Assert.Null(edit["properties"]!["old_text"]!["default"]);
        Assert.Equal(false, (bool?)edit["properties"]!["replace_all"]!["default"]);
        Assert.Equal("array", (string?)edit["properties"]!["edits"]!["type"]);
        Assert.Equal("object", (string?)edit["properties"]!["edits"]!["items"]!["type"]);
        Assert.Equal("string", (string?)edit["properties"]!["edits"]!["items"]!["properties"]!["new_text"]!["type"]);
        Assert.Equal(["path", "version"], edit["required"]!.AsArray().Select(n => (string)n!));
    }

    [Theory]
    [InlineData("""{"type":["string","null"]}""", "type")]
    [InlineData("""{"type":"string","default":null}""", "default")]
    [InlineData("""{"anyOf":[{"type":"string"},{"type":"null"}]}""", "anyOf")]
    [InlineData("""{"type":"object","properties":{"a":{"$ref":"#/x"}}}""", "$ref")]
    [InlineData("""{"type":"object","additionalProperties":false}""", "additionalProperties")]
    [InlineData("""{"type":"array","items":{"type":["object","null"]}}""", "type")]
    public void Names_what_a_strict_client_refuses(string schema, string keyword)
    {
        var problems = PortableSchema.Problems(JsonDocument.Parse(schema).RootElement);

        Assert.Contains(problems, p => p.Contains(keyword, StringComparison.Ordinal));
    }

    [Fact]
    public void Narrows_a_nullable_type_and_drops_a_null_default_at_every_depth()
    {
        var schema = JsonDocument.Parse("""
            {"type":"object","properties":{"a":{"type":["string","null"],"default":null},"b":{"type":"boolean","default":false},
             "c":{"type":["array","null"],"items":{"type":["object","null"],"properties":{"d":{"type":["string","null"]}}},"default":null}},"required":["b"]}
            """).RootElement;

        var portable = PortableSchema.Of(schema);

        Assert.Empty(PortableSchema.Problems(portable));
        Assert.Equal(
            """{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"boolean","default":false},"c":{"type":"array","items":{"type":"object","properties":{"d":{"type":"string"}}}}},"required":["b"]}""",
            portable.GetRawText());
    }
}
