// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json.Serialization;
using Kumbu.Server.Providers;

namespace Kumbu.Server.Ai;

/// <summary>
/// What a vault's owner allows AI actions to use there (ADR 0214), sealed in the vault's meta: the providers, by type id,
/// and the models' makers, as the registry names them; null is no limit, and neither list is ever empty. It only narrows
/// what the server, adult mode and the person allow.
/// </summary>
public sealed record AiPolicy(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? Providers = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? Makers = null)
{
    /// <summary>The admin's own endpoints, all as one provider: "This server's own models".</summary>
    public const string Endpoints = "ollama";

    /// <summary>The providers a policy can name: every type that serves AI actions, whether this server offers it now or not.</summary>
    public static IReadOnlyList<ProviderType> AllProviders { get; } = [.. ProviderTypes.All.Where(t => t.Capabilities.Contains(Capabilities.Llm))];

    public static bool Same(AiPolicy? a, AiPolicy? b)
    {
        static bool Equal(IReadOnlyList<string>? x, IReadOnlyList<string>? y) => x is null || y is null ? x is null && y is null : x.ToHashSet(StringComparer.Ordinal).SetEquals(y);
        return Equal(a?.Providers, b?.Providers) && Equal(a?.Makers, b?.Makers);
    }

    /// <summary>Whether the offer may run: a model by a maker the registry doesn't know never once makers are limited.</summary>
    public bool Allows(Offer offer) =>
        (Providers is null || Providers.Contains(offer.Endpoint ? Endpoints : offer.Upstream, StringComparer.Ordinal))
        && (Makers is null || (offer.Model.Creator != ModelRegistry.Unknown && Makers.Contains(offer.Model.Creator, StringComparer.Ordinal)));
}

/// <summary>What the vaults a run draws on ask for together: the note's, and a saved prompt's, whose text goes out as well.
/// Adult if either is; every policy holds, each with the name of its vault.</summary>
public sealed record VaultRules(bool Adult, IReadOnlyList<(string Vault, AiPolicy Policy)> Policies)
{
    public static VaultRules None { get; } = new(false, []);

    internal static VaultRules Of(params IEnumerable<Vaults.VaultAccess?> vaults)
    {
        var all = vaults.OfType<Vaults.VaultAccess>().DistinctBy(v => v.Id).ToList();
        return new VaultRules(all.Any(v => v.Vault.Adult), [.. all.Where(v => v.Vault.AiPolicy is not null).Select(v => (v.Name, v.Vault.AiPolicy!))]);
    }

    /// <summary>Why a level runs with nothing because of a policy: whose, where one alone rules out all of
    /// <paramref name="usable"/>, else everyone's; <paramref name="pinnable"/>: what is allowed is only models Auto never
    /// picks, such as those of the admin's own server.</summary>
    public string Sentence(IReadOnlyList<Offer> usable, bool pinnable)
    {
        var alone = Policies.Where(p => !usable.Any(p.Policy.Allows)).Select(p => p.Vault).ToList();
        var vaults = alone.Count > 0 ? alone : [.. Policies.Select(p => p.Vault)];
        var who = vaults.Count == 1 ? $"The owner of the vault {vaults[0]} limits" : $"The owners of the vaults {string.Join(" and ", vaults)} limit";
        return $"{who} which AI providers and models may be used there. "
            + (pinnable ? "Auto picks none of those you can use; pin one for this level in the settings of the note's vault." : "None of those you can use is allowed; only the owner can change that.");
    }
}
