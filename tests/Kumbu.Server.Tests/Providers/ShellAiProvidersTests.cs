// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;
using Kumbu.Server.Ai;
using Kumbu.Server.Auth;
using Kumbu.Server.Providers;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Providers;

/// <summary><c>sh ai providers</c> on the server: what the environment decided is told as done, and the internal model, the
/// default, is the server's own doing too (providers admin design §9).</summary>
[Collection("app")]
public sealed class ShellAiProvidersTests(KumbuAppFactory app)
{
    [Fact]
    public async Task Embeddings_on_the_internal_model_are_served_by_the_server()
    {
        var services = app.PublicApi.Services;
        var caller = RequestCaller.ForDevToken(KumbuAppFactory.Token, services.GetRequiredService<VaultCatalog>());
        var options = services.GetRequiredService<IOptions<KumbuOptions>>();
        Assert.Null(ProvidersAdminApi.Locked(options.Value)[Capabilities.Embeddings]);
        var providers = new ShellAiProviders(caller, services.GetRequiredService<AiUpstreams>(), services.GetRequiredService<ProviderUsage>(), options);

        var lines = await providers.ListAsync(TestContext.Current.CancellationToken);

        Assert.Equal("the internal model", lines.Single(l => l.Capability == Capabilities.Embeddings).LockedBy);
    }
}
