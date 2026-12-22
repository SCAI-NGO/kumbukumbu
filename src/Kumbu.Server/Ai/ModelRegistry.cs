// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Kumbu.Server.Ai;

/// <summary>A model's oddities as data (more AI providers spec §7): text before the action's prompt, <c>&lt;think&gt;</c>
/// blocks to strip from its answer, a line asking for the note's language.</summary>
public sealed record ModelQuirks(string? Preamble = null, bool StripThink = false, bool LanguageGuard = false);

/// <summary>
/// A model as the registry knows it (ADR 0184): <see cref="Id"/> canonical with its maker (<c>anthropic/claude-sonnet-5-5</c>),
/// the same at every upstream; its name at each upstream in <see cref="Aliases"/>; a score per level, 0 to 10, 0 never
/// picked automatically; the efforts it takes (none: it takes none) and its default per level; <see cref="Vision"/>: it
/// reads pictures.
/// </summary>
public sealed record RegistryModel(
    string Id,
    string Name,
    string Creator,
    string Kind,
    Dictionary<string, string> Aliases,
    Dictionary<string, int> Scores,
    List<string> Efforts,
    Dictionary<string, string> DefaultEffort,
    ModelQuirks? Quirks = null,
    bool OpenWeights = false,
    string? PriceGroup = null,
    bool Vision = false)
{
    public int Score(string level) => Scores.GetValueOrDefault(level);

    public string? EffortFor(string level) => Efforts.Count == 0 ? null : DefaultEffort.GetValueOrDefault(level) ?? Efforts[0];
}

/// <summary>The price groups, cheapest first (providers admin spec §7): hand-assigned, no prices stored.</summary>
public static class PriceGroups
{
    public static IReadOnlyList<string> All { get; } = ["almost-free", "cheap", "low", "medium", "high", "frontier"];

    /// <summary>The group's place, cheapest 0; -1 for none or an unknown name.</summary>
    public static int Rank(string? group) => group is null ? -1 : All.ToList().IndexOf(group);

    /// <summary>Whether the offer may run: a server key reaches only models with a group up to <paramref name="maxGroup"/>
    /// (null: no cap); an own key or an endpoint reaches every model.</summary>
    internal static bool Reaches(Offer offer, string? maxGroup) =>
        !offer.Server || offer.Endpoint || (offer.Model.PriceGroup is { } g && (maxGroup is null || (Rank(g) >= 0 && Rank(g) <= Rank(maxGroup))));
}

/// <summary>
/// The shipped model registry (<c>models.json</c>, ADR 0184): the models Kumbu² knows, and the makers never used in an
/// adult vault (ADR 0186). An upstream's model names are matched to it by alias, then mechanically; a name that matches
/// nothing becomes a model of its own, by an unknown maker, with score 0.
/// </summary>
public sealed class ModelRegistry
{
    public const string Unknown = "unknown";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { ReadCommentHandling = JsonCommentHandling.Skip };

    private sealed record File(List<string> RestrictedInAdult, Dictionary<string, string> Makers, List<RegistryModel> Models);

    public ModelRegistry(IReadOnlyList<RegistryModel> models, IReadOnlyList<string> restrictedInAdult, IReadOnlyDictionary<string, string>? makers = null)
    {
        Models = models;
        RestrictedInAdult = restrictedInAdult;
        Makers = [.. models.Where(m => m.Kind == "chat").Select(m => m.Creator).Distinct().Select(c => (c, makers?.GetValueOrDefault(c) ?? c))];
    }

    public IReadOnlyList<RegistryModel> Models { get; }

    public IReadOnlyList<string> RestrictedInAdult { get; }

    /// <summary>The makers of the chat models, by id and name: what a vault's policy can name (ADR 0214).</summary>
    public IReadOnlyList<(string Id, string Name)> Makers { get; }

    /// <summary>The registry shipped with this build.</summary>
    public static ModelRegistry Shipped { get; } = Load(typeof(ModelRegistry).Assembly.GetManifestResourceStream("Kumbu.Server.Ai.models.json")
        ?? throw new InvalidOperationException("models.json is not embedded"));

    public static ModelRegistry Load(Stream json)
    {
        var file = JsonSerializer.Deserialize<File>(json, Json) ?? throw new InvalidOperationException("models.json is empty");
        return new ModelRegistry(file.Models, file.RestrictedInAdult, file.Makers);
    }

    public RegistryModel? Find(string id) => Models.FirstOrDefault(m => m.Id == id);

    /// <summary>Whether <paramref name="model"/> stays out of adult vaults: a restricted maker's, or one by an unknown maker,
    /// which may well be a restricted maker's newer model the registry doesn't list yet (fails closed, ADR 0186).</summary>
    public bool Restricted(RegistryModel model) =>
        model.Creator == Unknown || RestrictedInAdult.Contains(model.Creator, StringComparer.OrdinalIgnoreCase);

    /// <summary>The registry's model behind <paramref name="name"/> at <paramref name="upstream"/>: by alias, then
    /// mechanically (dots as dashes, lowercase, without the maker's prefix), else a model of its own with score 0. A name that
    /// doesn't say it is the maker's (<c>someone/ergo</c>, or a bare one where names have a prefix) stays unknown, but what
    /// the admin's own endpoint calls a model is the admin's word.</summary>
    public RegistryModel Match(string upstream, string name)
    {
        if (Models.FirstOrDefault(m => m.Aliases.GetValueOrDefault(upstream) == name) is { } aliased) return aliased;
        var plain = Plain(name);
        var prefix = Prefix(name);
        bool ByItsMaker(RegistryModel m) =>
            upstream.StartsWith(AiUpstreams.EndpointPrefix, StringComparison.Ordinal) ||
            (prefix is null ? m.Aliases.GetValueOrDefault(upstream) is { } own && Prefix(own) is null : prefix == m.Creator || m.Aliases.Values.Any(a => Prefix(a) == prefix));
        if (Models.FirstOrDefault(m => ByItsMaker(m) && (Plain(m.Id) == plain || m.Aliases.Values.Any(a => Plain(a) == plain))) is { } matched) return matched;
        return new RegistryModel($"{upstream}/{name}", name, Unknown, "chat", new() { [upstream] = name }, [], [], []);
    }

    private static string? Prefix(string name) => name.LastIndexOf('/') is >= 0 and var end ? name[..end].ToLowerInvariant() : null;

    private static string Plain(string name) => name[(name.LastIndexOf('/') + 1)..].Replace('.', '-').Replace('_', '-').ToLowerInvariant();
}
