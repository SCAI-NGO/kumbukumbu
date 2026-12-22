// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;
using Kumbu.Server.Ai;
using Kumbu.Server.Auth;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Kumbu.Server.Voice;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Providers;

/// <summary><c>sh ai providers</c> on the server: what the environment decided is told as done, and the internal model, the
/// default, is the server's own doing too (providers admin design §9).</summary>
[Collection("app")]
public sealed class ShellAiProvidersTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string ElevenLabsSeed = "c_seed_elevenlabs";
    private const string TensorXSeed = "c_seed_tensorx";

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)8, 32).ToArray());

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>A host on a database of its own, with a sealing key.</summary>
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

    private static async Task<IReadOnlyList<CapabilityLine>> LinesAsync(WebApplicationFactory<Program> api)
    {
        var services = api.Services;
        var person = await RestClient.NewAsync(api);
        var caller = RequestCaller.ForSession(person.User, person.UserKey, DateTime.UtcNow, windowOpen: false, services.GetRequiredService<VaultCatalog>());
        var providers = Providers(services, caller);
        await services.GetRequiredService<ProviderUsage>().AddAsync(person.User.Id, Capabilities.Read, 41_200, Ct);
        await services.GetRequiredService<ProviderUsage>().AddAsync(person.User.Id, Capabilities.Dictate, 120, Ct);
        await services.GetRequiredService<ProviderUsage>().AddAsync(person.User.Id, Capabilities.Embeddings, 12_345, Ct);
        return await providers.ListAsync(Ct);
    }

    private static ShellAiProviders Providers(IServiceProvider services, RequestCaller caller) => new(
        caller, services.GetRequiredService<AiUpstreams>(), services.GetRequiredService<ProviderUsage>(), services.GetRequiredService<VoiceAccess>(),
        services.GetRequiredService<EmbeddingsAccess>(), services.GetRequiredService<IOptions<KumbuOptions>>());

    [Fact]
    public async Task Embeddings_on_the_internal_model_are_served_by_the_server()
    {
        var services = app.PublicApi.Services;
        var caller = RequestCaller.ForDevToken(KumbuAppFactory.Token, services.GetRequiredService<VaultCatalog>());
        var options = services.GetRequiredService<IOptions<KumbuOptions>>();
        Assert.Null(ProvidersAdminApi.Locked(options.Value)[Capabilities.Embeddings]);
        var providers = Providers(services, caller);

        var lines = await providers.ListAsync(Ct);

        Assert.Equal("the internal model", lines.Single(l => l.Capability == Capabilities.Embeddings).LockedBy);
    }

    [Fact]
    public async Task Read_and_dictate_on_the_page_show_server_use_and_own_keys()
    {
        var api = Api();
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        await store.SetKeyAsync(ElevenLabsSeed, null, "sk_eleven_server_key", Ct);
        await store.ChangeAsync(ElevenLabsSeed, c =>
        {
            c.Rows[Capabilities.Read].Serves = "all";
            c.Rows[Capabilities.Read].Own = true;
            c.Rows[Capabilities.Dictate].Serves = "all";
        }, Ct);
        await store.SetCapabilityAsync(Capabilities.Read, c => c.PersonBudget = 90_000, Ct);
        await store.SetCapabilityAsync(Capabilities.Dictate, c => c.PersonBudget = 60, Ct);

        var lines = await LinesAsync(api);

        var read = lines.Single(l => l.Capability == Capabilities.Read);
        Assert.Null(read.LockedBy);
        Assert.Equal(["ElevenLabs"], read.ServerNames);
        Assert.Equal(41_200, read.Used);
        Assert.Equal(90_000, read.Allowed);
        Assert.Equal("characters", read.Unit);
        Assert.Equal(["ElevenLabs"], read.OwnKeyTypes);
        var dictate = lines.Single(l => l.Capability == Capabilities.Dictate);
        Assert.Equal(["ElevenLabs"], dictate.ServerNames);
        Assert.Equal(2, dictate.Used);
        Assert.Equal(60, dictate.Allowed);
        Assert.Equal("minutes", dictate.Unit);
        Assert.Empty(dictate.OwnKeyTypes);
    }

    [Fact]
    public async Task Locked_voice_is_by_the_server()
    {
        var lines = await LinesAsync(Api(("Kumbu:Voice:Enabled", "true"), ("Kumbu:Voice:ElevenLabsKey", "sk_operator_key_0001")));

        foreach (var cap in new[] { Capabilities.Read, Capabilities.Dictate })
        {
            var line = lines.Single(l => l.Capability == cap);
            Assert.Equal("ElevenLabs", line.LockedBy);
            Assert.Empty(line.ServerNames);
            Assert.Null(line.Used);
            Assert.Empty(line.OwnKeyTypes);
        }
    }

    [Fact]
    public async Task Voice_in_the_starting_state_is_not_offered()
    {
        var lines = await LinesAsync(Api(("Kumbu:Voice:ElevenLabsKey", "sk_operator_key_0001"), ("Kumbu:Voice:Byok", "true")));

        foreach (var (cap, unit) in new[] { (Capabilities.Read, "characters"), (Capabilities.Dictate, "minutes") })
        {
            var line = lines.Single(l => l.Capability == cap);
            Assert.Null(line.LockedBy);
            Assert.Empty(line.ServerNames);
            Assert.Null(line.Used);
            Assert.Null(line.Allowed);
            Assert.Equal(unit, line.Unit);
            Assert.Empty(line.OwnKeyTypes);
        }
    }

    [Fact]
    public async Task Embeddings_on_the_page_show_the_server_and_no_limit()
    {
        var api = Api();
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        await store.SetKeyAsync(TensorXSeed, null, "sk-tensorx-server-0009", Ct);
        await store.ChangeAsync(TensorXSeed, c => c.Rows[Capabilities.Embeddings].Serves = "all", Ct);
        // A threshold only warns the admin: the person and her agent see no limit.
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => c.PersonBudget = 10, Ct);

        var lines = await LinesAsync(api);
        var person = await RestClient.NewAsync(api);
        var caller = RequestCaller.ForSession(person.User, person.UserKey, DateTime.UtcNow, windowOpen: false, api.Services.GetRequiredService<VaultCatalog>());
        var shown = await new Kumbu.Core.Sh.Commands.AiCommand(Providers(api.Services, caller)).RunAsync(["providers"], null, Ct);

        var line = lines.Single(l => l.Capability == Capabilities.Embeddings);
        Assert.Null(line.LockedBy);
        Assert.Equal(["TensorX"], line.ServerNames);
        Assert.Equal(12_345, line.Used);
        Assert.Null(line.Allowed);
        Assert.Equal("tokens", line.Unit);
        Assert.Empty(line.OwnKeyTypes);
        Assert.Contains("embeddings  server: TensorX, no limit", shown.Output);

        // A budget that pauses indexing is the person's limit.
        await store.SetCapabilityAsync(Capabilities.Embeddings, c => (c.PersonBudget, c.PauseOverBudget) = (20_000, true), Ct);
        line = (await LinesAsync(api)).Single(l => l.Capability == Capabilities.Embeddings);
        Assert.Equal((12_345, 20_000), (line.Used, line.Allowed));
    }

    [Fact]
    public async Task Own_tensorx_keys_are_named()
    {
        var api = Api();
        var store = api.Services.GetRequiredService<ProviderStore>();
        await store.ReadAsync(Ct);
        await store.ChangeAsync(TensorXSeed, c => c.Rows[Capabilities.Embeddings].Own = true, Ct);

        var lines = await LinesAsync(api);

        var line = lines.Single(l => l.Capability == Capabilities.Embeddings);
        Assert.Null(line.LockedBy);
        Assert.Empty(line.ServerNames);
        Assert.Equal(["TensorX"], line.OwnKeyTypes);
    }
}
