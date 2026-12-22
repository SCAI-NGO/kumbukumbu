// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;
using Kumbu.Server.Ai;
using Kumbu.Server.Auth;
using Kumbu.Server.Search;
using Kumbu.Server.Voice;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Providers;

/// <summary>
/// <c>sh ai providers</c> for the request's caller (providers admin design §9): per capability what the environment set
/// up, or which connections serve them on a server key with their month's use, and for which types they may add a key
/// of their own. Embeddings are on <c>.env</c> while any of its embeddings variables is set, reading and dictation under
/// <c>KUMBU_VOICE=true</c>; else each comes from the page, as AI actions do. Semantic search has a limit for the
/// person only where the admin has its budgets pause indexing; else they only warn the admin.
/// An agent can't read a person's own keys, which are sealed under their user key, so it is only told they may add one.
/// </summary>
public sealed class ShellAiProviders(
    RequestCaller caller, AiUpstreams upstreams, ProviderUsage usage, VoiceAccess voice, EmbeddingsAccess embeddings, IOptions<KumbuOptions> options) : IAiProviders
{
    public async Task<IReadOnlyList<CapabilityLine>> ListAsync(CancellationToken ct)
    {
        var locked = ProvidersAdminApi.Locked(options.Value);
        // Embeddings not set up on .env run on the internal model, which needs nothing from the person.
        CapabilityLine Env(string capability, string unit) =>
            new(capability, locked[capability] ?? (capability == Capabilities.Embeddings ? "the internal model" : null), [], null, null, unit, null, []);
        return
        [
            await EmbeddingsAsync(ct) ?? Env(Capabilities.Embeddings, "requests"),
            voice.Locked ? Env(Capabilities.Read, "characters") : await VoiceAsync(Capabilities.Read, "characters", ct),
            voice.Locked ? Env(Capabilities.Dictate, "minutes") : await VoiceAsync(Capabilities.Dictate, "minutes", ct),
            await LlmAsync(ct),
        ];
    }

    /// <summary>The types whose connection embeds the caller's vaults with a server key, and her tokens this month (what her
    /// vaults' embedding cost, charged to her as their owner); null while locked, and where neither a server key nor an own
    /// key is on offer.</summary>
    private async Task<CapabilityLine?> EmbeddingsAsync(CancellationToken ct)
    {
        if (embeddings.Locked) return null;
        var page = await embeddings.PageAsync(ct);
        List<string> names = [.. page.ServingFor(caller.User?.Id).Select(c => c.Type.Name)];
        List<string> own = page.OwnKeys ? [ProviderTypes.Find("tensorx")!.Name] : [];
        if (names.Count == 0 && own.Count == 0) return null;
        var view = names.Count > 0 && caller.User is { } user ? await usage.ViewAsync(user, Capabilities.Embeddings, ct) : null;
        return new(Capabilities.Embeddings, null, names, view?.Used, page.PauseOverBudget ? view?.Allowed : null, "tokens", null, own);
    }

    private async Task<CapabilityLine> VoiceAsync(string capability, string unit, CancellationToken ct)
    {
        if (caller.User is not { } user) return new(capability, null, [], null, null, unit, null, []);
        var offer = await voice.OfferAsync(user, capability, ct);
        List<string> own = offer.Own ? ["ElevenLabs"] : [];
        if (!offer.Server) return new(capability, null, [], null, null, unit, null, own);
        var view = await usage.ViewAsync(user, capability, ct);
        var per = ProviderUsage.PerUnit(capability);
        return new(capability, null, ["ElevenLabs"], view.Used / per, view.Allowed / per, unit, null, own);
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
