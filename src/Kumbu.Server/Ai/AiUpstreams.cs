// SPDX-License-Identifier: AGPL-3.0-or-later
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Ai;

/// <summary>
/// The upstreams this server offers for AI actions and whose key a call uses (more AI providers spec §2.1, ADR 0187). Each
/// has a mode of its own, apart from the embeddings: <see cref="AiUpstreamMode.Off"/> is not offered at all,
/// <see cref="AiUpstreamMode.Own"/> takes each person's key, <see cref="AiUpstreamMode.Shared"/> serves everyone on the
/// operator's AI key, a person's own key still winning. An operator key for embeddings is never one for AI actions.
/// </summary>
public sealed class AiUpstreams(IEnumerable<ILlmProvider> providers, IOptions<KumbuOptions> options)
{
    private AiActionsOptions Options => options.Value.AiActions;

    public AiUpstreamMode Mode(string id) => Options.Upstreams.GetValueOrDefault(id)?.Mode ?? AiUpstreamMode.Own;

    /// <summary>The upstreams not switched off, in the code's order.</summary>
    public IReadOnlyList<ILlmProvider> Offered => [.. providers.Where(p => Mode(p.Id) != AiUpstreamMode.Off)];

    public ILlmProvider? Find(string id) => Offered.FirstOrDefault(p => p.Id == id);

    public bool Shared(string id) => Mode(id) == AiUpstreamMode.Shared;

    /// <summary>The key a call to <paramref name="id"/> uses: the person's own, else the operator's where shared; null for none.</summary>
    public string? KeyFor(AiState state, string id) =>
        Mode(id) == AiUpstreamMode.Off ? null
        : state.Keys.GetValueOrDefault(id) ?? (Shared(id) ? Options.Upstreams[id].ReadKey() : null);

    /// <summary>The person's usable upstreams in their order: those with a key of theirs or shared ones; any without a place
    /// yet come last, switched on.</summary>
    public List<AiUpstreamSetting> Order(AiState state)
    {
        var usable = Offered.Where(p => KeyFor(state, p.Id) is not null).Select(p => p.Id).ToList();
        return
        [
            .. state.Upstreams.Where(u => usable.Contains(u.Id)),
            .. usable.Where(id => state.Upstreams.All(u => u.Id != id)).Select(id => new AiUpstreamSetting(id, true)),
        ];
    }
}
