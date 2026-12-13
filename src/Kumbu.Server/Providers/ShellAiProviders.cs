// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;
using Kumbu.Server.Ai;
using Kumbu.Server.Auth;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Providers;

/// <summary>
/// <c>sh ai providers</c> for the request's caller (providers admin design §9): per capability what the environment set
/// up, or which connections serve them on a server key with their month's use, and for which types they may add a key
/// of their own. Embeddings, reading and dictation are on <c>.env</c> in this version; AI actions come from the page.
/// An agent can't read a person's own keys, which are sealed under their user key, so it is only told they may add one.
/// </summary>
public sealed class ShellAiProviders(RequestCaller caller, AiUpstreams upstreams, ProviderUsage usage, IOptions<KumbuOptions> options) : IAiProviders
{
    public async Task<IReadOnlyList<CapabilityLine>> ListAsync(CancellationToken ct)
    {
        var locked = ProvidersAdminApi.Locked(options.Value);
        // Embeddings not set up on .env run on the internal model, which needs nothing from the person.
        CapabilityLine Env(string capability, string unit) =>
            new(capability, locked[capability] ?? (capability == Capabilities.Embeddings ? "the internal model" : null), [], null, null, unit, null, []);
        return [Env(Capabilities.Embeddings, "requests"), Env(Capabilities.Read, "characters"), Env(Capabilities.Dictate, "minutes"), await LlmAsync(ct)];
    }

    private async Task<CapabilityLine> LlmAsync(CancellationToken ct)
    {
        if (caller.User is not { } user || !options.Value.AiActions.Enabled) return new(Capabilities.Llm, null, [], null, null, "tokens", null, []);
        var names = new List<string>();
        foreach (var p in await upstreams.OfferedAsync(user, ct))
        {
            if (await upstreams.KeyForAsync(user, AiState.Empty(), p.Id, ct) is { Server: true }) names.Add(p.Name);
        }

        var own = new List<string>();
        foreach (var type in ProviderTypes.All.Where(t => !t.Endpoint && t.Capabilities.Contains(Capabilities.Llm)))
        {
            if (await upstreams.OwnKeysAsync(type.Id, ct)) own.Add(type.Name);
        }

        if (names.Count == 0) return new(Capabilities.Llm, null, [], null, null, "tokens", null, own);
        var view = await usage.ViewAsync(user, Capabilities.Llm, ct);
        return new(Capabilities.Llm, null, names, view.Used, view.Allowed, "tokens", await upstreams.MaxGroupAsync(ct), own);
    }
}
