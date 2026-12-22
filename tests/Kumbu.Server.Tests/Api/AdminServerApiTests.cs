// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Api;

/// <summary>Admin › Server's warning about semantic search (the providers admin design §6): its budgets only warn the
/// admin, here, once a person's or everyone's month has reached them. Each host has a database of its own.</summary>
[Collection("app")]
public sealed class AdminServerApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)9, 32).ToArray());

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private WebApplicationFactory<Program> Api(params (string Key, string Value)[] settings)
    {
        var database = app.NewDatabase().DatabaseNamespace.DatabaseName;
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mongo:Database", database);
            b.UseSetting("Kumbu:Providers:SealingKey", SealingKeyText);
            foreach (var (key, value) in settings) b.UseSetting(key, value);
        });
        _apis.Add(api);
        return api;
    }

    private static async Task<JsonNode> ServerAsync(RestClient admin)
    {
        using var response = await admin.GetAsync("/api/admin/server");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    [Fact]
    public async Task Past_a_threshold_the_server_view_names_the_person_and_everyone()
    {
        var api = Api();
        var admin = await RestClient.NewAsync(api, vault: "Admin", role: Roles.Admin);
        var heavy = await RestClient.NewAsync(api);
        var light = await RestClient.NewAsync(api);
        var quiet = await RestClient.NewAsync(api);
        var free = await RestClient.NewAsync(api);
        var usage = api.Services.GetRequiredService<ProviderUsage>();
        await usage.AddAsync(heavy.User.Id, Capabilities.Embeddings, 120, Ct);
        await usage.AddAsync(light.User.Id, Capabilities.Embeddings, 40, Ct);
        await usage.AddAsync(quiet.User.Id, Capabilities.Embeddings, 5, Ct);
        await usage.AddAsync(free.User.Id, Capabilities.Embeddings, 200, Ct);

        var unset = await ServerAsync(admin);
        using (var block = await admin.SendAsync(HttpMethod.Put, "/api/admin/providers/capabilities/embeddings", new { personBudget = 100, poolBudget = 150 }))
        {
            Assert.Equal(HttpStatusCode.NoContent, block.StatusCode);
        }

        // Her own threshold beats the capability's; −1 is none at all.
        using (var own = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{light.User.Id}", new { budgets = new Dictionary<string, long?> { ["embeddings"] = 30 } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, own.StatusCode);
        }

        using (var none = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{free.User.Id}", new { budgets = new Dictionary<string, long?> { ["embeddings"] = -1 } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, none.StatusCode);
        }

        // Another capability's −1 leaves her threshold for semantic search as it is.
        using (var other = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{heavy.User.Id}", new { budgets = new Dictionary<string, long?> { ["llm"] = -1 } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, other.StatusCode);
        }

        var warned = (await ServerAsync(admin))["embeddingsWarnings"]!.AsArray();

        Assert.Null(unset["embeddingsWarnings"]);
        Assert.Equal(3, warned.Count);
        var everyone = warned[0]!;
        Assert.Null(everyone["username"]);
        Assert.Null(everyone["display"]);
        Assert.Equal(365, everyone["used"]!.GetValue<long>());
        Assert.Equal(150, everyone["threshold"]!.GetValue<long>());
        var people = warned.Skip(1).ToDictionary(w => w!["username"]!.GetValue<string>(), w => w!);
        Assert.Equal(heavy.User.Display, people[heavy.Username]["display"]!.GetValue<string>());
        Assert.Equal(120, people[heavy.Username]["used"]!.GetValue<long>());
        Assert.Equal(100, people[heavy.Username]["threshold"]!.GetValue<long>());
        Assert.Equal(40, people[light.Username]["used"]!.GetValue<long>());
        Assert.Equal(30, people[light.Username]["threshold"]!.GetValue<long>());
        Assert.DoesNotContain(quiet.Username, people.Keys);
        Assert.DoesNotContain(free.Username, people.Keys);
    }

    [Fact]
    public async Task Thresholds_not_reached_warn_of_nothing()
    {
        var api = Api();
        var admin = await RestClient.NewAsync(api, vault: "Admin", role: Roles.Admin);
        var person = await RestClient.NewAsync(api);
        await api.Services.GetRequiredService<ProviderUsage>().AddAsync(person.User.Id, Capabilities.Embeddings, 99, Ct);
        using (var own = await admin.SendAsync(HttpMethod.Put, $"/api/admin/providers/users/{person.User.Id}", new { budgets = new Dictionary<string, long?> { ["embeddings"] = 100 } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, own.StatusCode);
        }

        var server = await ServerAsync(admin);
        await api.Services.GetRequiredService<ProviderStore>().SetCapabilityAsync(Capabilities.Embeddings, c => c.PauseOverBudget = true, Ct);
        var paused = await ServerAsync(admin);

        Assert.Empty(server["embeddingsWarnings"]!.AsArray());
        Assert.False(server["embeddingsPaused"]!.GetValue<bool>());
        Assert.True(paused["embeddingsPaused"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Locked_embeddings_have_no_warnings()
    {
        var api = Api(("Kumbu:Embeddings:Ollama:Url", "http://127.0.0.1:9"));
        var admin = await RestClient.NewAsync(api, vault: "Admin", role: Roles.Admin);
        var person = await RestClient.NewAsync(api);
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        // Stored before .env locked the capability: dormant while it does.
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => (c.PersonBudget, c.PoolBudget, c.PauseOverBudget) = (1, 1, true), Ct);
        await api.Services.GetRequiredService<ProviderUsage>().AddAsync(person.User.Id, Capabilities.Embeddings, 50, Ct);

        var server = await ServerAsync(admin);

        Assert.True(server.AsObject().ContainsKey("embeddingsWarnings"));
        Assert.Null(server["embeddingsWarnings"]);
        Assert.False(server["embeddingsPaused"]!.GetValue<bool>());
    }
}
