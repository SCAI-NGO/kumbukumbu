// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Ai;

/// <summary>A model as an upstream offers it: the registry's model and its name there.</summary>
public sealed record Offer(string Upstream, string UpstreamName, RegistryModel Model, string Alias);

/// <summary>A level's setting: Auto, or a pinned model (canonical id) and effort.</summary>
public sealed record LevelPin(string Model, string? Effort);

/// <summary>A vault's personal override of a level: <see cref="Auto"/> or a <see cref="Pin"/>; absent is Inherit.</summary>
public sealed record LevelOverride(bool Auto = false, LevelPin? Pin = null);

/// <summary>What a level resolved to: the offer and effort, or why there is none.</summary>
public sealed record Resolved(Offer? Offer, string? Effort, bool Pinned, string? Reason)
{
    public static Resolved None(string reason) => new(null, null, false, reason);
}

/// <summary>
/// How a level finds its model (more AI providers spec §4, ADR 0185): every model of the connected upstreams, each from the
/// first upstream in the person's order that offers it; in an adult vault no restricted maker's; a pin (the vault's
/// override, else the base configuration) where it survived; otherwise the highest score above 0, ties by upstream order.
/// </summary>
public static class LevelResolver
{
    public const string NoModel = "No allowed model for this level in this vault.";
    public const string NoUpstream = "Connect an AI provider in Settings › External › LLM first.";

    /// <param name="offers">Every switched-on upstream's models, in the person's upstream order.</param>
    public static Resolved Resolve(
        IReadOnlyList<Offer> offers, ModelRegistry registry, bool adult, string level, LevelPin? basePin, LevelOverride? vaultOverride)
    {
        if (offers.Count == 0) return Resolved.None(NoUpstream);
        var candidates = offers
            .GroupBy(o => o.Model.Id)
            .Select(g => g.First())
            .Where(o => !adult || !registry.Restricted(o.Model))
            .ToList();

        var pin = vaultOverride is { Auto: true } ? null : vaultOverride?.Pin ?? basePin;
        if (pin is not null && candidates.FirstOrDefault(o => o.Model.Id == pin.Model) is { } pinned)
        {
            var effort = pinned.Model.Efforts.Count == 0 ? null : pin.Effort is { } e && pinned.Model.Efforts.Contains(e) ? e : pinned.Model.EffortFor(level);
            return new Resolved(pinned, effort, true, null);
        }

        var order = offers.Select(o => o.Upstream).Distinct().ToList();
        var best = candidates
            .Where(o => o.Model.Score(level) > 0)
            .OrderByDescending(o => o.Model.Score(level))
            .ThenBy(o => order.IndexOf(o.Upstream))
            .FirstOrDefault();
        return best is null ? Resolved.None(NoModel) : new Resolved(best, best.Model.EffortFor(level), false, null);
    }
}
