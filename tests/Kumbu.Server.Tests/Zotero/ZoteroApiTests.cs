// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Zotero;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>The web app's routes to Zotero items (Zotero items design §4, §5, §7): search, collections, add, update, state
/// and removing a block, against a fake Zotero; sessions only, input bounded at the boundary, each refusal its status and
/// code, and what reads the stored note standing while Zotero is switched off.</summary>
[Collection("app")]
public sealed class ZoteroApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string ApiKey = "AnnaKeyAnnaKeyAnnaKey001";

    private const string Note = "/Papers/Attention Is All You Need.md";

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private FakeZoteroWorld World { get; } = new();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api(bool enabled = true)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Zotero:Enabled", enabled ? "true" : "false");
            b.ConfigureTestServices(services => services.AddSingleton<IZotero>(World));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static async Task<JsonNode> JsonAsync(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.Equal(status, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    /// <summary>Anna with her library, connected through Settings › Data sources › Zotero, and her vault "Papers".</summary>
    private async Task<RestClient> AnnaAsync()
    {
        var library = World.Account(ApiKey, 101, "anna");
        library.Collections.Add(new ZoteroCollection("COLLRL01", "Reading list", null));
        library.Add("ANNAITM1", "Attention Is All You Need", doi: "10.48550/arXiv.1706.03762", date: "2017");
        library.AddPdf("ANNAITM1", "ANNAPDF1", PdfJobTests.Pdf("Anna's copy"));
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN1", "Scaled dot-product attention");
        var anna = await RestClient.NewAsync(Api(), "Papers");
        using var put = await anna.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ApiKey });
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        return anna;
    }

    [Fact]
    public async Task Search_add_state_update_and_remove()
    {
        var anna = await AnnaAsync();

        var hits = await JsonAsync(await anna.GetAsync("/api/zotero/search?q=Attention&folder=/Papers"), HttpStatusCode.OK);
        var hit = Assert.Single(hits.AsArray())!;
        Assert.Equal(("users/101", "ANNAITM1", false), (hit["library"]!.GetValue<string>(), hit["key"]!.GetValue<string>(), hit["joins"]!.GetValue<bool>()));
        Assert.Null(hit["alreadyIn"]);
        var collections = await JsonAsync(await anna.GetAsync("/api/zotero/collections?library=users/101"), HttpStatusCode.OK);
        Assert.Equal("Reading list", Assert.Single(collections.AsArray())!["name"]!.GetValue<string>());

        using (var add = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" }))
        {
            var outcome = Assert.Single((await JsonAsync(add, HttpStatusCode.OK)).AsArray())!;
            Assert.Equal((Note, "added: PDF stored, your annotations 1"), (outcome["path"]!.GetValue<string>(), outcome["line"]!.GetValue<string>()));
        }

        var state = await JsonAsync(await anna.GetAsync("/api/zotero/state?path=" + Uri.EscapeDataString(Note)), HttpStatusCode.OK);
        Assert.Equal(anna.User.Display, state["home"]!.GetValue<string>());
        Assert.True(state["mayUpdateHome"]!.GetValue<bool>());
        Assert.Equal("/Papers/.zotero/Attention Is All You Need/Attention Is All You Need.pdf", state["pdf"]!.GetValue<string>());
        Assert.Equal("https://www.zotero.org/anna/items/ANNAITM1", state["url"]!.GetValue<string>());

        // The tree and the note say which source wrote it, so the web app shows a Z, not a W, and the item's bar.
        var tree = await JsonAsync(await anna.GetAsync("/api/vaults/Papers/tree"), HttpStatusCode.OK);
        var entry = tree["root"]!["notes"]!.AsArray().Single(n => n!["path"]!.GetValue<string>() == Note)!;
        Assert.Equal((true, "zotero"), (entry["source"]!.GetValue<bool>(), entry["external"]!.GetValue<string>()));
        var read = await JsonAsync(await anna.GetAsync("/api/notes/Papers/" + Uri.EscapeDataString("Attention Is All You Need.md")), HttpStatusCode.OK);
        Assert.Equal("zotero", read["external"]!.GetValue<string>());
        var block = Assert.Single(state["blocks"]!.AsArray())!;
        Assert.Equal((true, false, true), (block["mine"]!.GetValue<bool>(), block["frozen"]!.GetValue<bool>(), block["mayUpdate"]!.GetValue<bool>()));

        using (var update = await anna.SendAsync(HttpMethod.Post, "/api/zotero/update", new { path = Note }))
        {
            var outcome = Assert.Single((await JsonAsync(update, HttpStatusCode.OK)).AsArray())!;
            Assert.True(outcome["unchanged"]!.GetValue<bool>());
        }

        using (var again = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "10.48550/ARXIV.1706.03762" }, folder = "/Papers" }))
        {
            var outcome = Assert.Single((await JsonAsync(again, HttpStatusCode.OK)).AsArray())!;
            Assert.Equal("already-here", outcome["code"]!.GetValue<string>());
        }

        using (var remove = await anna.SendAsync(HttpMethod.Delete, "/api/zotero/items/blocks?library=users/101&key=ANNAITM1&path=" + Uri.EscapeDataString(Note)))
        {
            Assert.Equal(HttpStatusCode.NoContent, remove.StatusCode);
        }

        var frozen = await JsonAsync(await anna.GetAsync("/api/zotero/state?path=" + Uri.EscapeDataString(Note)), HttpStatusCode.OK);
        Assert.Null(frozen["home"]);
        Assert.Empty(frozen["blocks"]!.AsArray());
    }

    [Fact]
    public async Task Refusals_have_their_status_and_code()
    {
        var anna = await AnnaAsync();
        using (var add = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" })) Assert.Equal(HttpStatusCode.OK, add.StatusCode);

        using (var none = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = Array.Empty<string>(), folder = "/Papers" })) Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        using (var folder = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Nowhere" }))
        {
            Assert.Equal("not-a-folder", (await JsonAsync(folder, HttpStatusCode.BadRequest))["code"]!.GetValue<string>());
        }

        using (var library = await anna.GetAsync("/api/zotero/search?q=x&library=users/../keys")) Assert.Equal(HttpStatusCode.BadRequest, library.StatusCode);
        using (var other = await anna.GetAsync("/api/zotero/search?q=x&library=groups/7"))
        {
            Assert.Equal("not-in-library", (await JsonAsync(other, HttpStatusCode.NotFound))["code"]!.GetValue<string>());
        }

        using (var block = await anna.SendAsync(HttpMethod.Delete, "/api/zotero/items/blocks?library=users/101&key=NOSUCHK1&path=" + Uri.EscapeDataString(Note)))
        {
            Assert.Equal(HttpStatusCode.NotFound, block.StatusCode);
        }

        using (var shape = await anna.SendAsync(HttpMethod.Delete, "/api/zotero/items/blocks?library=users/101&key=../x&path=" + Uri.EscapeDataString(Note)))
        {
            Assert.Equal(HttpStatusCode.BadRequest, shape.StatusCode);
        }

        using (var notItem = await anna.GetAsync("/api/zotero/state?path=/Papers/Nothing.md")) Assert.Equal(HttpStatusCode.NotFound, notItem.StatusCode);

        // Disconnected: she is told to connect.
        using (var delete = await anna.SendAsync(HttpMethod.Delete, "/api/account/zotero")) Assert.Equal(HttpStatusCode.NoContent, delete.StatusCode);
        using var update = await anna.SendAsync(HttpMethod.Post, "/api/zotero/update", new { path = Note });
        var error = await JsonAsync(update, HttpStatusCode.Forbidden);
        Assert.Equal(("not-connected", "Connect your Zotero library first: Settings › Data sources › Zotero."), (error["code"]!.GetValue<string>(), error["error"]!.GetValue<string>()));

        // Zotero away: 502; asking to wait: 429 with Retry-After.
        using (var put = await anna.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ApiKey })) Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        World.Down = true;
        using (var down = await anna.SendAsync(HttpMethod.Post, "/api/zotero/update", new { path = Note })) Assert.Equal(HttpStatusCode.BadGateway, down.StatusCode);
        World.Down = false;
        World.Busy = TimeSpan.FromSeconds(20);
        using var busy = await anna.SendAsync(HttpMethod.Post, "/api/zotero/update", new { path = Note });
        Assert.Equal(HttpStatusCode.TooManyRequests, busy.StatusCode);
        Assert.Equal(TimeSpan.FromSeconds(20), busy.Headers.RetryAfter?.Delta);
    }

    [Fact]
    public async Task Another_persons_vault_is_refused()
    {
        var anna = await AnnaAsync();
        using (var add = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" })) Assert.Equal(HttpStatusCode.OK, add.StatusCode);
        // Mallory, connected to a library of her own, names Anna's note: her vaults are the only ones looked in.
        World.Account("MalloryKeyMalloryKey0004", 404, "mallory").Add("ANNAITM1", "Attention Is All You Need");
        var mallory = await RestClient.NewAsync(Api(), "Own");
        using (var put = await mallory.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = "MalloryKeyMalloryKey0004" })) Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        World.Calls.Clear();

        foreach (var refused in new[]
                 {
                     await mallory.GetAsync("/api/zotero/state?path=" + Uri.EscapeDataString(Note)),
                     await mallory.SendAsync(HttpMethod.Post, "/api/zotero/update", new { path = Note }),
                     await mallory.SendAsync(HttpMethod.Delete, "/api/zotero/items/blocks?library=users/101&key=ANNAITM1&path=" + Uri.EscapeDataString(Note)),
                 })
        {
            using (refused) Assert.Equal("not-an-item", (await JsonAsync(refused, HttpStatusCode.NotFound))["code"]!.GetValue<string>());
        }

        using (var into = await mallory.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" }))
        {
            Assert.Equal("not-a-folder", (await JsonAsync(into, HttpStatusCode.BadRequest))["code"]!.GetValue<string>());
        }

        Assert.Empty(World.Calls);
        var state = await JsonAsync(await anna.GetAsync("/api/zotero/state?path=" + Uri.EscapeDataString(Note)), HttpStatusCode.OK);
        Assert.Single(state["blocks"]!.AsArray());
    }

    [Fact]
    public async Task Switched_off_refuses_and_state_stays()
    {
        var anna = await AnnaAsync();
        using (var add = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" })) Assert.Equal(HttpStatusCode.OK, add.StatusCode);
        var off = anna.On(Api(enabled: false));
        World.Calls.Clear();

        foreach (var refused in new[]
                 {
                     await off.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" }),
                     await off.SendAsync(HttpMethod.Post, "/api/zotero/update", new { path = Note }),
                     await off.SendAsync(HttpMethod.Delete, "/api/zotero/items/blocks?library=users/101&key=ANNAITM1&path=" + Uri.EscapeDataString(Note)),
                     await off.GetAsync("/api/zotero/search?q=Attention"),
                 })
        {
            using (refused)
            {
                var error = await JsonAsync(refused, HttpStatusCode.Forbidden);
                Assert.Equal("switched-off", error["code"]!.GetValue<string>());
                Assert.Equal("Zotero is switched off on this server; its items stay readable but can't be added or updated.", error["error"]!.GetValue<string>());
            }
        }

        var state = await JsonAsync(await off.GetAsync("/api/zotero/state?path=" + Uri.EscapeDataString(Note)), HttpStatusCode.OK);
        Assert.False(state["mayUpdateHome"]!.GetValue<bool>());
        Assert.Empty(World.Calls);
    }

    [Fact]
    public async Task Agents_cant_reach_the_routes()
    {
        var anna = await AnnaAsync();
        using var created = await anna.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [anna.Vault] = "write" } });
        var key = (await JsonAsync(created, HttpStatusCode.Created))["key"]!.GetValue<string>();
        World.Calls.Clear();

        using (var search = await anna.GetAsync("/api/zotero/search?q=Attention", bearer: key)) Assert.Equal(HttpStatusCode.Forbidden, search.StatusCode);
        using (var add = await anna.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { "ANNAITM1" }, folder = "/Papers" }, bearer: key))
        {
            Assert.Equal(HttpStatusCode.Forbidden, add.StatusCode);
        }

        Assert.Empty(World.Calls);
    }
}
