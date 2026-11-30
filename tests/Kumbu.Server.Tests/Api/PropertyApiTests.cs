// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;

namespace Kumbu.Server.Tests.Api;

/// <summary><c>GET /api/vaults/{vault}/properties</c>: the properties of a vault's notes, for the type menu and its overview.</summary>
[Collection("app")]
public sealed class PropertyApiTests(KumbuAppFactory app)
{
    private static JsonNode Property(JsonNode list, string name) => list.AsArray().Single(p => p!["name"]!.GetValue<string>() == name)!;

    [Fact]
    public async Task Lists_each_property_with_its_types_misfits_and_guess()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("a.md", "---\ndue: 2026-12-01\nrating: 4\nsummary: A plan.\n---\n# A\n");
        await user.CreateAsync("b.md", "---\ndue: soon\nrating: 5\n---\n# B\n");
        await user.CreateAsync("_archive/c.md", "---\nrating: lots\n---\n# C\n");

        using var response = await user.GetAsync("/api/vaults/Work/properties");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var list = await RestClient.JsonAsync(response);
        Assert.Equal(["due", "rating", "summary"], list.AsArray().Select(p => p!["name"]!.GetValue<string>()));
        // The declared type is read as query execute reads it (QueryCommandTests); this vault declares none.
        var due = Property(list, "due");
        Assert.Null(due["declared"]);
        Assert.Equal("text", due["guess"]!.GetValue<string>());
        Assert.Null(due["semantic"]);
        Assert.Equal(2, due["notes"]!.GetValue<int>());
        Assert.Equal(1, due["kinds"]!["date"]!.GetValue<int>());
        Assert.Equal(1, due["misfits"]!["date"]!["count"]!.GetValue<int>());
        Assert.Equal("b.md", due["misfits"]!["date"]!["notes"]![0]!["path"]!.GetValue<string>());
        Assert.Equal("soon", due["misfits"]!["date"]!["notes"]![0]!["value"]!.GetValue<string>());
        // The archive is out of it, as out of a query.
        var rating = Property(list, "rating");
        Assert.Null(rating["declared"]);
        Assert.Equal("number", rating["guess"]!.GetValue<string>());
        Assert.Equal(0, rating["misfits"]!["number"]!["count"]!.GetValue<int>());
        Assert.Equal(["text", "multitext", "number", "checkbox", "date", "datetime"], rating["misfits"]!.AsObject().Select(m => m.Key));
        // A semantic property says how far it is embedded; this server has no search by meaning.
        Assert.Equal(1, Property(list, "summary")["semantic"]!["total"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_vault_the_caller_cant_open_is_not_found()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");

        using var response = await user.GetAsync("/api/vaults/Elsewhere/properties");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task A_reader_of_a_shared_vault_sees_its_properties_under_her_name_for_it()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        await owner.CreateAsync("a.md", "---\nowner: Ada\n---\n# A\n");
        var reader = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(reader, "Team", MemberRole.Read);

        var list = await RestClient.JsonAsync(await reader.GetAsync("/api/vaults/Team/properties"));

        Assert.Equal(["owner"], list.AsArray().Select(p => p!["name"]!.GetValue<string>()));
    }

    private static IEnumerable<string?> Names(JsonNode list) => list.AsArray().Select(p => p!["name"]!.GetValue<string>());

    [Fact]
    public async Task The_semantic_list_is_summary_and_description_until_the_owner_changes_it()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("a.md", "---\nsummary: A plan.\nabstract: Hens at night.\n---\n# A\n");

        var before = await RestClient.JsonAsync(await user.GetAsync("/api/vaults/Work/properties/semantic"));
        Assert.Equal(["summary", "description"], Names(before));
        Assert.Equal(1, Property(before, "summary")["total"]!.GetValue<int>());
        Assert.Equal(0, Property(before, "description")["total"]!.GetValue<int>());

        using var changed = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/semantic", new { properties = new[] { "abstract", "summary" } });

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal(["abstract", "summary"], Names(await RestClient.JsonAsync(changed)));
        Assert.Equal(["abstract", "summary"], Names(await RestClient.JsonAsync(await user.GetAsync("/api/vaults/Work/properties/semantic"))));
        var properties = await RestClient.JsonAsync(await user.GetAsync("/api/vaults/Work/properties"));
        Assert.Equal(1, Property(properties, "abstract")["semantic"]!["total"]!.GetValue<int>());
        Assert.NotNull(Property(properties, "summary")["semantic"]);
    }

    [Theory]
    [InlineData(MemberRole.Read)]
    [InlineData(MemberRole.Write)]
    public async Task Only_the_owner_changes_the_semantic_list_and_a_member_reads_it(MemberRole role)
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", role);

        using var refused = await member.SendAsync(HttpMethod.Put, "/api/vaults/Team/properties/semantic", new { properties = new[] { "abstract" } });

        Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
        Assert.Equal(["summary", "description"], Names(await RestClient.JsonAsync(await member.GetAsync("/api/vaults/Team/properties/semantic"))));
    }

    /// <summary>Her sessions only, as the vault's provider: no key of hers, whatever its right or kind, widens what the
    /// provider receives (security audit 0.8.0, L8-18).</summary>
    [Theory]
    [InlineData(KeyRight.Read, ApiKeyKind.Agent)]
    [InlineData(KeyRight.Write, ApiKeyKind.Agent)]
    [InlineData(KeyRight.Maintain, ApiKeyKind.Device)]
    public async Task A_key_doesnt_change_the_semantic_list(KeyRight right, ApiKeyKind kind)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        var key = await user.KeyAsync("agent", right, kind);

        using var changed = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/semantic", new { properties = new[] { "diagnosis" } }, bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, changed.StatusCode);
        Assert.Equal(["summary", "description"], Names(await RestClient.JsonAsync(await user.GetAsync("/api/vaults/Work/properties/semantic"))));
    }

    [Theory]
    [InlineData("tags")]
    [InlineData("")]
    [InlineData("a\nb")]
    public async Task A_semantic_list_refuses_a_name_that_cant_hold_a_text(string name)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");

        using var response = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/semantic", new { properties = new[] { "summary", name } });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_semantic_list_refuses_a_name_twice_and_more_than_twenty()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");

        using var twice = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/semantic", new { properties = new[] { "summary", "summary" } });
        using var many = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/semantic", new { properties = Enumerable.Range(0, 21).Select(i => $"p{i}").ToArray() });

        Assert.Equal(HttpStatusCode.BadRequest, twice.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, many.StatusCode);
    }

    [Fact]
    public async Task Setting_a_type_declares_it_in_types_json()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");
        await user.CreateAsync("a.md", "---\nrating: 4\n---\n# A\n");

        using var set = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/rating/type", new { type = "number" });

        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        Assert.Equal("number", Property(await RestClient.JsonAsync(await user.GetAsync("/api/vaults/Work/properties")), "rating")["declared"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("semantic")]
    [InlineData("colour")]
    public async Task A_type_obsidian_hasnt_is_refused(string type)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Work");

        using var response = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/properties/rating/type", new { type });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Theory]
    [InlineData(MemberRole.Read, "read-only")]
    [InlineData(MemberRole.Write, "structural")]
    public async Task Only_those_who_may_maintain_the_vault_set_a_type(MemberRole role, string code)
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", role);
        var maintainer = await RestClient.NewAsync(app.PublicApi, "Mine");
        await owner.ShareWithAsync(maintainer, "Team", MemberRole.Maintain);

        using var refused = await member.SendAsync(HttpMethod.Put, "/api/vaults/Team/properties/rating/type", new { type = "number" });
        using var set = await maintainer.SendAsync(HttpMethod.Put, "/api/vaults/Team/properties/rating/type", new { type = "number" });

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal(code, (await RestClient.JsonAsync(refused))["code"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
    }
}
