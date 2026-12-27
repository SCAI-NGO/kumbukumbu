// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Discreet;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Api;

/// <summary>A person's settings (<c>/api/account/settings</c>): read whole, changed field by field, each value checked,
/// the tree orders by the names the session lists.</summary>
[Collection("app")]
public sealed class AccountSettingsApiTests(KumbuAppFactory app)
{
    private const string Url = "/api/account/settings";

    private static async Task<HttpResponseMessage> PatchAsync(RestClient user, string json) =>
        await user.SendAsync(HttpMethod.Patch, Url, JsonNode.Parse(json));

    private static async Task<JsonNode> SetAsync(RestClient user, string json)
    {
        using var response = await PatchAsync(user, json);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await JsonAsync(response);
    }

    private static async Task<JsonNode> ReadAsync(RestClient user)
    {
        using var response = await user.GetAsync(Url);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await JsonAsync(response);
    }

    private static string[] Orders(JsonNode settings) =>
        [.. settings["treeOrders"]!.AsObject().Select(t => $"{t.Key} {t.Value!.GetValue<string>()}").Order(StringComparer.Ordinal)];

    [Fact]
    public async Task Answers_defaults_first()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");

        var settings = await ReadAsync(alice);

        Assert.Equal(
            """{"language":null,"voice":null,"skinTone":null,"csvDelimiter":null,"autoRefresh":null,"treeOrders":{},"discoveriesSeen":[],"providersTold":[]}""",
            settings.ToJsonString());
    }

    [Fact]
    public async Task Changes_what_it_names_and_leaves_the_rest()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");

        await SetAsync(alice, """{"language":"de","voice":"Rachel21","skinTone":"medium-dark","csvDelimiter":"\t","autoRefresh":true,"treeOrders":{"Work":"changed"},"discoveriesSeen":["abc"]}""");
        var written = await SetAsync(alice, """{"language":null,"discoveriesSeen":["1z"]}""");
        var read = await ReadAsync(alice);

        Assert.Equal(written.ToJsonString(), read.ToJsonString());
        Assert.Null(read["language"]);
        Assert.Equal(("Rachel21", "medium-dark", "\t", true),
            (read["voice"]!.GetValue<string>(), read["skinTone"]!.GetValue<string>(), read["csvDelimiter"]!.GetValue<string>(), read["autoRefresh"]!.GetValue<bool>()));
        Assert.Equal(["Work changed"], Orders(read));
        Assert.Equal(["abc", "1z"], read["discoveriesSeen"]!.AsArray().Select(d => d!.GetValue<string>()));
    }

    [Fact]
    public async Task Adds_the_providers_she_was_told_of()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");

        await SetAsync(alice, """{"providersTold":["mistral"]}""");
        await SetAsync(alice, """{"language":"de"}""");
        await SetAsync(alice, """{"providersTold":["elevenlabs","mistral"]}""");

        Assert.Equal(["mistral", "elevenlabs"], (await ReadAsync(alice))["providersTold"]!.AsArray().Select(p => p!.GetValue<string>()));
    }

    [Fact]
    public async Task A_tree_order_goes_with_null()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await SetAsync(alice, """{"treeOrders":{"Work":"name-desc"}}""");

        Assert.Empty(Orders(await SetAsync(alice, """{"treeOrders":{"Work":null}}""")));
    }

    [Fact]
    public async Task Takes_a_vault_name_as_a_phone_sends_it()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Café");

        // Decomposed: e and a combining acute accent.
        await SetAsync(alice, """{"treeOrders":{"Café":"created"}}""");

        Assert.Equal(["Café created"], Orders(await ReadAsync(alice)));
    }

    [Theory]
    [InlineData("""{"language":"xx"}""", "'language' is system or one of the interface's languages, or null.")]
    [InlineData("""{"language":1}""", "'language' is system or one of the interface's languages, or null.")]
    [InlineData("""{"voice":"a b"}""", "'voice' is a voice id, 1 to 64 letters and digits, or null.")]
    [InlineData("""{"skinTone":"green"}""", "'skinTone' is none, light, medium-light, medium, medium-dark or dark, or null.")]
    [InlineData("""{"csvDelimiter":"|"}""", "'csvDelimiter' is a semicolon, a comma or a tab, or null.")]
    [InlineData("""{"autoRefresh":"yes"}""", "'autoRefresh' is true, false or null.")]
    [InlineData("""{"treeOrders":["Work"]}""", "'treeOrders' is an object of vault names, each with name, name-desc, changed, changed-asc, created, created-asc or null.")]
    [InlineData("""{"treeOrders":{"Work":"size"}}""", "'treeOrders' is an object of vault names, each with name, name-desc, changed, changed-asc, created, created-asc or null.")]
    [InlineData("""{"discoveriesSeen":"abc"}""", "'discoveriesSeen' is a list of at most 500 discoveries, each 1 to 7 lower-case letters and digits.")]
    [InlineData("""{"discoveriesSeen":["ABC"]}""", "'discoveriesSeen' is a list of at most 500 discoveries, each 1 to 7 lower-case letters and digits.")]
    [InlineData("""{"providersTold":"mistral"}""", "'providersTold' is a list of providers outside this server, such as mistral.")]
    [InlineData("""{"providersTold":["nobody"]}""", "'providersTold' is a list of providers outside this server, such as mistral.")]
    [InlineData("""{"providersTold":["ollama"]}""", "'providersTold' is a list of providers outside this server, such as mistral.")]
    [InlineData("""{"discoveriesSeen":null}""", "'discoveriesSeen' is a list of at most 500 discoveries, each 1 to 7 lower-case letters and digits.")]
    public async Task Refuses_what_is_not_a_setting(string json, string error)
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var before = (await SetAsync(alice, """{"language":"en"}""")).ToJsonString();

        // A field that doesn't read refuses the whole request, a good one beside it as well.
        var body = JsonNode.Parse(json)!.AsObject();
        if (body.ContainsKey("voice")) body["autoRefresh"] = true;
        else body["voice"] = "Rachel21";
        using var refused = await alice.SendAsync(HttpMethod.Patch, Url, body);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal(error, await ErrorAsync(refused));
        Assert.Equal(before, (await ReadAsync(alice)).ToJsonString());
    }

    [Fact]
    public async Task Refuses_more_than_500_discoveries_at_once()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var many = new JsonArray([.. Enumerable.Range(0, 501).Select(i => JsonValue.Create($"n{i}"))]);

        using var refused = await alice.SendAsync(HttpMethod.Patch, Url, new JsonObject { ["discoveriesSeen"] = many });

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
    }

    [Fact]
    public async Task Refuses_a_tree_order_of_no_vault()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");

        using var refused = await PatchAsync(alice, """{"treeOrders":{"Nope":"name"}}""");

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("There is no vault 'Nope'.", await ErrorAsync(refused));
    }

    [Fact]
    public async Task A_hidden_discreet_vault_leaves_no_trace_and_keeps_its_order()
    {
        var w = await HiddenWorld.NewAsync(app.PublicApi);
        await SetAsync(w.Alice, """{"treeOrders":{"Tagebuch":"created","Familie":"changed"}}""");
        await w.HideAsync();

        var hidden = (await ReadAsync(w.Alice)).ToJsonString();
        Assert.DoesNotContain("Tagebuch", hidden, StringComparison.Ordinal);
        Assert.DoesNotContain("Familie", hidden, StringComparison.Ordinal);

        // A hidden vault is no vault, and a write to another keeps the hidden ones' orders.
        using (var refused = await PatchAsync(w.Alice, """{"treeOrders":{"Tagebuch":"name"}}"""))
        {
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Equal("There is no vault 'Tagebuch'.", await ErrorAsync(refused));
        }

        await SetAsync(w.Alice, """{"treeOrders":{"Work":"name-desc"}}""");
        await w.RevealAsync();
        Assert.Equal(["Familie changed", "Tagebuch created", "Work name-desc"], Orders(await ReadAsync(w.Alice)));
    }

    [Fact]
    public async Task Are_each_persons_own()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var bob = await NewAsync(app.PublicApi, vault: "Work");

        await SetAsync(alice, """{"language":"sw"}""");

        Assert.Null((await ReadAsync(bob))["language"]);
    }

    [Fact]
    public async Task Do_not_survive_a_key_rotation()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await SetAsync(alice, """{"language":"uk","treeOrders":{"Work":"name"}}""");

        using (var reencrypted = await alice.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        var settings = await ReadAsync(alice);
        Assert.Null(settings["language"]);
        Assert.Empty(Orders(settings));
        Assert.Equal("bg", (await SetAsync(alice, """{"language":"bg"}"""))["language"]!.GetValue<string>());
    }

    [Fact]
    public async Task Keys_get_403()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await SetAsync(alice, """{"language":"de"}""");
        var key = await alice.KeyAsync("agent" + Guid.NewGuid().ToString("N")[..6], KeyRight.Write);

        using var read = await alice.GetAsync(Url, bearer: key);
        using var write = await alice.SendAsync(HttpMethod.Patch, Url, new { language = "fr" }, bearer: key);

        Assert.Equal((HttpStatusCode.Forbidden, HttpStatusCode.Forbidden), (read.StatusCode, write.StatusCode));
        Assert.Equal("de", (await ReadAsync(alice))["language"]!.GetValue<string>());
    }
}
