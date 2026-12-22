// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Ai;

/// <summary>A model as an upstream offers it: the registry's model and its name there. <see cref="Server"/>: the
/// upstream's key for this person is a server key; <see cref="Endpoint"/>: the upstream is one of the admin's own endpoints
/// (price groups limit server keys, never endpoints).</summary>
public sealed record Offer(string Upstream, string UpstreamName, RegistryModel Model, string Alias, bool Server = false, bool Endpoint = false);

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
/// first upstream in the person's order that offers it; in an adult vault no restricted maker's, and nothing a vault's
/// policy doesn't allow (ADR 0214); a pin (the vault's
/// override, else the base configuration) where it survived; otherwise the highest score above 0, ties by upstream order.
/// </summary>
public static class LevelResolver
{
    public const string NoModel = "No allowed model for this level in this vault.";
    public const string NoVision = "None of your models for this level can read pictures.";
    public const string NotOnServerKeys = "Your server's keys don't reach this model; add your own key for it in Settings › Services.";
    public const string NoUpstream = "Connect an AI provider in Settings › Services › AI actions first.";

    /// <param name="offers">Every switched-on upstream's models, in the person's upstream order.</param>
    /// <param name="maxGroup">The highest price group the server's keys reach; null sets no cap (a model without a group
    /// still never runs on a server key). Own keys and endpoints reach every group.</param>
    /// <param name="vision">For a call with pictures: only models that read them, or an endpoint's, which no registry knows and
    /// only a pin picks. A pinned model that doesn't read them gives way to Auto (understanding documents spec §1).</param>
    public static Resolved Resolve(
        IReadOnlyList<Offer> offers, ModelRegistry registry, VaultRules rules, string level, LevelPin? basePin, LevelOverride? vaultOverride, string? maxGroup, bool vision = false)
    {
        if (offers.Count == 0) return Resolved.None(NoUpstream);
        bool Sees(Offer o) => !vision || o.Model.Vision || o.Endpoint;
        var allowed = offers.Where(o => !rules.Adult || !registry.Restricted(o.Model)).ToList();
        var reached = allowed.Where(o => PriceGroups.Reaches(o, maxGroup)).ToList();
        allowed = [.. allowed.Where(Sees)];
        // Before a model is taken from the first upstream that offers it: the next one may be allowed.
        allowed = [.. allowed.Where(o => rules.Policies.All(p => p.Policy.Allows(o)))];
        var candidates = allowed
            .Where(o => PriceGroups.Reaches(o, maxGroup))
            .GroupBy(o => o.Model.Id)
            .Select(g => g.First())
            .ToList();

        var pin = vaultOverride is { Auto: true } ? null : vaultOverride?.Pin ?? basePin;
        if (pin is not null && candidates.FirstOrDefault(o => o.Model.Id == pin.Model) is { } pinned)
        {
            var effort = pinned.Model.Efforts.Count == 0 ? null : pin.Effort is { } e && pinned.Model.Efforts.Contains(e) ? e : pinned.Model.EffortFor(level);
            return new Resolved(pinned, effort, true, null);
        }

        if (pin is not null && allowed.Any(o => o.Model.Id == pin.Model)) return Resolved.None(NotOnServerKeys);

        var order = offers.Select(o => o.Upstream).Distinct().ToList();
        var best = candidates
            .Where(o => o.Model.Score(level) > 0)
            .OrderByDescending(o => o.Model.Score(level))
            .ThenBy(o => order.IndexOf(o.Upstream))
            .FirstOrDefault();
        if (best is null)
        {
            // The policy is the reason where a model would run without it.
            var runnable = reached.Where(o => o.Model.Score(level) > 0 || o.Model.Id == pin?.Model).ToList();
            var usable = runnable.Where(Sees).ToList();
            return Resolved.None(
                rules.Policies.Count > 0 && usable.Count > 0 ? rules.Sentence(usable, pinnable: candidates.Count > 0)
                : runnable.Count > usable.Count ? NoVision
                : NoModel);
        }

        return new Resolved(best, best.Model.EffortFor(level), false, null);
    }
}
