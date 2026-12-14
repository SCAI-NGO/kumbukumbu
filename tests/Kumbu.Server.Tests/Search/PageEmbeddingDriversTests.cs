// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Frozen;
using System.Text.Json.Nodes;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Server.Tests.Search;

/// <summary>The drivers of the page's connections (the providers admin design §2.2): today's model keys, one driver per
/// connection, key and model, and the clients of the embedding providers.</summary>
public sealed class PageEmbeddingDriversTests
{
    private const string Key = "sk-server-key-0001";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    internal static EmbeddingConnection Connection(string type, string? key, string id = "c_one", Action<ConnectionDocument>? configure = null)
    {
        var doc = new ConnectionDocument
        {
            Id = id, Type = type, Label = $"{type} at work", Rows = { [Capabilities.Embeddings] = new RowDocument { Serves = "all", Own = false } },
        };
        if (type == "ollama") doc.Endpoint = "http://ollama:11434";
        configure?.Invoke(doc);
        return new EmbeddingConnection(doc, ProviderTypes.Find(type)!, "all", key);
    }

    private static (PageEmbeddingDrivers Drivers, ByokDriversTests.TensorX Handler) Make()
    {
        var handler = new ByokDriversTests.TensorX();
        return (new PageEmbeddingDrivers(new ByokDriversTests.Factory(handler), NullLoggerFactory.Instance, TimeProvider.System), handler);
    }

    [Fact]
    public void The_model_keys_match_todays_drivers()
    {
        var (drivers, _) = Make();

        Assert.Equal("tensorx:qwen/qwen3-embedding-8b@1024", drivers.For(Connection("tensorx", Key))!.ModelKey);
        Assert.Equal("ollama:qwen3-embedding:4b@1024", drivers.For(Connection("ollama", null, configure: c => c.OllamaModel = "4b"))!.ModelKey);
        Assert.Equal("ollama:qwen3-embedding:8b@1024", drivers.For(Connection("ollama", null, id: "c_two"))!.ModelKey);
        Assert.Equal("mistral:mistral-embed", drivers.For(Connection("mistral", Key))!.ModelKey);
    }

    [Fact]
    public void One_driver_per_route_and_a_new_key_makes_a_new_one()
    {
        var (drivers, _) = Make();
        var first = Connection("tensorx", Key);
        var replaced = Connection("tensorx", "sk-server-key-0002");

        Assert.Same(drivers.For(first), drivers.For(Connection("tensorx", Key)));
        Assert.NotSame(drivers.For(first), drivers.For(replaced));
        // A renamed connection gets a driver whose reasons name it by its new label.
        Assert.NotEqual(PageEmbeddingDrivers.Route(first), PageEmbeddingDrivers.Route(Connection("tensorx", Key, configure: c => c.Label = "Renamed")));
        Assert.NotSame(drivers.For(first), drivers.For(Connection("tensorx", Key, id: "c_two")));
        Assert.NotEqual(PageEmbeddingDrivers.Route(first), PageEmbeddingDrivers.Route(replaced));
        Assert.StartsWith("tensorx#c_one#", PageEmbeddingDrivers.Route(first), StringComparison.Ordinal);
        Assert.DoesNotContain(Key, PageEmbeddingDrivers.Route(first), StringComparison.Ordinal);

        // Another model or address of an Ollama connection is another route too.
        var ollama = Connection("ollama", null);
        Assert.NotEqual(PageEmbeddingDrivers.Route(ollama), PageEmbeddingDrivers.Route(Connection("ollama", null, configure: c => c.OllamaModel = "4b")));
        Assert.NotEqual(PageEmbeddingDrivers.Route(ollama), PageEmbeddingDrivers.Route(Connection("ollama", null, configure: c => c.Endpoint = "http://gpu:11434")));
    }

    [Fact]
    public async Task Each_driver_sends_its_connections_key()
    {
        var (drivers, handler) = Make();

        await drivers.For(Connection("tensorx", Key))!.EmbedAsync(["hens"], query: false, Ct);

        Assert.Equal([Key], handler.Keys);
    }

    [Fact]
    public async Task The_client_follows_no_redirect()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        await using var app = builder.Build();
        var paths = new List<string>();
        app.Run(async context =>
        {
            lock (paths) paths.Add(context.Request.Path);
            if (context.Request.Path == "/v1/embeddings")
            {
                context.Response.StatusCode = StatusCodes.Status302Found;
                context.Response.Headers.Location = "/v1/elsewhere";
                return;
            }

            // Wherever the redirect points answers as a provider would: a call that followed it would succeed.
            context.Response.ContentType = "application/json";
            var vector = new JsonArray([.. Enumerable.Range(0, 1024).Select(d => (JsonNode)(d == 0 ? 1.0 : 0.0))]);
            await context.Response.WriteAsync(new JsonObject { ["data"] = new JsonArray(new JsonObject { ["index"] = 0, ["embedding"] = vector }) }.ToJsonString());
        });
        await app.StartAsync(Ct);
        var origin = app.Urls.Single().TrimEnd('/');
        using var services = new ServiceCollection()
            .AddHttpClient()
            .AddSingleton<IConfigureOptions<HttpClientFactoryOptions>, EmbeddingClients>()
            .BuildServiceProvider();
        var drivers = new PageEmbeddingDrivers(services.GetRequiredService<IHttpClientFactory>(), NullLoggerFactory.Instance, TimeProvider.System);

        var driver = drivers.For(Connection("ollama", null, configure: c => c.Endpoint = origin))!;
        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => driver.EmbedAsync(["hens"], query: false, Ct));

        Assert.Contains("302", e.Message);
        Assert.Equal(["/v1/embeddings"], paths);
    }

    [Fact]
    public async Task A_refused_key_checks_refused_and_an_unreachable_host_unreachable()
    {
        var (drivers, handler) = Make();
        var connection = Connection("tensorx", Key);
        handler.Refused.Add("sk-refused-0003");

        Assert.Equal(KeyCheck.Refused, await drivers.CheckAsync(connection, "sk-refused-0003", Ct));
        Assert.Equal(KeyCheck.Accepted, await drivers.CheckAsync(connection, "sk-accepted-0004", Ct));
        handler.Down = true;
        Assert.Equal(KeyCheck.Unreachable, await drivers.CheckAsync(connection, "sk-accepted-0004", Ct));

        // The check used throwaway drivers: the connection's own driver isn't paused by them.
        handler.Down = false;
        Assert.Single(await drivers.For(connection)!.EmbedAsync(["hens"], query: true, Ct));
    }

    [Fact]
    public void Presets_match_the_readmes_tensorx_and_not_another_host()
    {
        var readme = new EmbeddingProviderOptions
        {
            Driver = EmbeddingDrivers.OpenAiCompatible,
            BaseUrl = "https://api.tensorx.ai/v1",
            Model = "qwen/qwen3-embedding-8b",
            Dimensions = 1024,
            QueryPrompt = "Instruct: Given a search query, retrieve the note sections that answer it\nQuery: ",
            Label = "TensorX",
        };

        Assert.True(EmbeddingPresets.Matches("tensorx", readme));
        readme.BaseUrl = "https://embeddings.example.org/v1";
        Assert.False(EmbeddingPresets.Matches("tensorx", readme));

        var tensorx = EmbeddingPresets.For(Connection("tensorx", Key));
        Assert.True(EmbeddingPresets.Matches("tensorx", tensorx));
        Assert.Equal(("tensorx at work", Byok.Preset.Description), (tensorx.Label, tensorx.Description));
        Assert.Equal(Byok.Preset.QueryPrompt, tensorx.QueryPrompt);
        // The preset itself is never changed by a connection's label.
        Assert.Equal("TensorX (your own key)", Byok.Preset.Label);

        var mistral = EmbeddingPresets.For(Connection("mistral", Key));
        Assert.True(EmbeddingPresets.Matches("mistral", mistral));
        Assert.Equal(("https://api.mistral.ai/v1", "mistral-embed", (int?)null, (string?)null, 16), (mistral.BaseUrl, mistral.Model, mistral.Dimensions, mistral.QueryPrompt, mistral.MaxBatch));

        var ollama = EmbeddingPresets.For(Connection("ollama", null, configure: c => c.OllamaModel = "0.6b"));
        Assert.False(EmbeddingPresets.Matches("ollama", ollama));
        Assert.Equal(("http://ollama:11434/v1", "qwen3-embedding:0.6b", "ollama at work", (string?)null), (ollama.BaseUrl, ollama.Model, ollama.Label, ollama.ApiKeyFile));
    }

    internal static EmbeddingsPage Page(params EmbeddingConnection[] serving) =>
        new(serving, null, null, false, FrozenSet<string>.Empty, FrozenDictionary<string, string>.Empty);

    [Fact]
    public void Retain_drops_the_drivers_of_connections_gone_off_or_changed_and_keeps_the_current_ones()
    {
        var (drivers, _) = Make();
        var rotated = Connection("tensorx", "sk-server-key-0002");
        var old = drivers.For(Connection("tensorx", Key));
        var current = drivers.For(rotated);
        var mistral = drivers.For(Connection("mistral", Key, id: "c_mistral"));

        // The key was rotated and Mistral's connection deleted or switched off: neither is on the page's serving list.
        drivers.Retain(Page(rotated));

        Assert.Same(current, drivers.For(rotated));
        Assert.NotSame(old, drivers.For(Connection("tensorx", Key)));
        Assert.NotSame(mistral, drivers.For(Connection("mistral", Key, id: "c_mistral")));
    }

    [Fact]
    public void Retain_takes_the_pages_keep_alive_interval()
    {
        var (drivers, _) = Make();
        var ollama = Connection("ollama", null, configure: c => c.KeepAliveMinutes = 4);
        drivers.For(ollama);

        drivers.Retain(Page(Connection("ollama", null, configure: c => c.KeepAliveMinutes = 10)));
        Assert.Equal(TimeSpan.FromMinutes(10), Assert.Single(drivers.KeptAlive).Every);

        drivers.Retain(Page(Connection("ollama", null, configure: c => c.KeepAliveMinutes = 0)));
        Assert.Empty(drivers.KeptAlive);
    }

    [Fact]
    public void A_stored_name_keeps_its_model_key_and_lives_as_long_as_its_connection()
    {
        // A vault on the .env provider my-tx, set up as TensorX's preset, has its vectors under my-tx:…
        var (drivers, _) = Make();
        var tensorx = Connection("tensorx", Key);

        var aliased = drivers.For(tensorx, "my-tx")!;
        Assert.Equal("my-tx:qwen/qwen3-embedding-8b@1024", aliased.ModelKey);
        Assert.NotSame(drivers.For(tensorx), aliased);
        Assert.Same(drivers.For(tensorx), drivers.For(tensorx, "tensorx"));
        Assert.StartsWith("my-tx#c_one#", PageEmbeddingDrivers.Route(tensorx, "my-tx"), StringComparison.Ordinal);

        drivers.Retain(Page(tensorx));
        Assert.Same(aliased, drivers.For(tensorx, "my-tx"));
        drivers.Retain(Page());
        Assert.NotSame(aliased, drivers.For(tensorx, "my-tx"));
    }

    [Fact]
    public void A_request_holding_an_older_page_makes_no_driver_for_a_connection_the_page_let_go()
    {
        // Keep is all this test needs of the access: no store, database or sealing key is touched.
        var access = new EmbeddingsAccess(null!, null!, null!, Options.Create(new KumbuOptions()), TimeProvider.System, NullLogger<EmbeddingsAccess>.Instance);
        var drivers = new PageEmbeddingDrivers(new ByokDriversTests.Factory(new ByokDriversTests.TensorX()), NullLoggerFactory.Instance, TimeProvider.System, access);
        var older = Page(Connection("ollama", "ollama-token", configure: c => c.KeepAliveMinutes = 2));
        var ollama = older.Serving[0];

        access.Keep(1, DateTimeOffset.UtcNow, older);
        Assert.NotNull(drivers.For(ollama));
        Assert.Single(drivers.KeptAlive);

        // The connection is deleted: the page changes, and its driver goes.
        access.Keep(2, DateTimeOffset.UtcNow, Page());
        Assert.Empty(drivers.KeptAlive);

        // A request or an index run that still holds the older page asks again: no driver, so the removed address isn't
        // kept alive with its token.
        Assert.Null(drivers.For(ollama));
        Assert.Null(drivers.For(ollama, "my-ollama"));
        Assert.Empty(drivers.KeptAlive);
    }

    [Fact]
    public async Task The_ollama_driver_touches_and_forwards_the_tokens()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2037, 3, 2, 9, 0, 0, TimeSpan.Zero));
        var handler = new ByokDriversTests.TensorX();
        var drivers = new PageEmbeddingDrivers(new ByokDriversTests.Factory(handler), NullLoggerFactory.Instance, time);
        var driver = Assert.IsType<OllamaKeepAlive.Driver>(drivers.For(Connection("ollama", "ollama-token")));
        time.Advance(TimeSpan.FromMinutes(3));

        // No usage in the answer: "chicken" and "duck", 11 characters, estimated at 3.
        var embedded = await driver.EmbedCountedAsync(["chicken", "duck"], query: false, Ct);

        Assert.Equal(3, embedded.Tokens);
        Assert.Equal(time.GetUtcNow(), driver.LastRequest);
    }

    [Fact]
    public void A_change_of_the_page_prunes_the_drivers()
    {
        // Keep is all this test needs of the access: no store, database or sealing key is touched.
        var access = new EmbeddingsAccess(null!, null!, null!, Options.Create(new KumbuOptions()), TimeProvider.System, NullLogger<EmbeddingsAccess>.Instance);
        var handler = new ByokDriversTests.TensorX();
        var drivers = new PageEmbeddingDrivers(new ByokDriversTests.Factory(handler), NullLoggerFactory.Instance, TimeProvider.System, access);
        var ollama = Connection("ollama", "ollama-token");
        access.Keep(1, DateTimeOffset.UtcNow, Page(ollama));
        drivers.For(ollama);
        Assert.Single(drivers.KeptAlive);

        access.Keep(2, DateTimeOffset.UtcNow, Page());

        Assert.Empty(drivers.KeptAlive);
    }
}
