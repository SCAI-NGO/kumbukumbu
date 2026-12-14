// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Providers;

namespace Kumbu.Server.Search;

/// <summary>
/// What each provider type embeds with on the page (the providers admin design §2.2): the type's fixed address, one model,
/// one length of vector. A <c>.env</c> provider set up the same way names the same vectors, so its vaults keep them once
/// the page takes over.
/// </summary>
public static class EmbeddingPresets
{
    private static readonly Dictionary<string, (string Model, int? Dimensions)> Models = new(StringComparer.Ordinal)
    {
        ["tensorx"] = (Byok.Preset.Model, Byok.Preset.Dimensions),
        ["mistral"] = ("mistral-embed", null),
    };

    /// <summary>Whether <paramref name="o"/> is <paramref name="type"/>'s preset: the host of the type's base URL, the same
    /// model and dimensions. Never for an endpoint type (Ollama), whose address is the admin's.</summary>
    public static bool Matches(string type, EmbeddingProviderOptions o) =>
        Models.TryGetValue(type, out var preset) && ProviderTypes.Find(type)?.BaseUrl is { } baseUrl
        && Uri.TryCreate(o.BaseUrl.Trim(), UriKind.Absolute, out var url)
        && string.Equals(url.Host, baseUrl.Host, StringComparison.OrdinalIgnoreCase)
        && o.Model == preset.Model && o.Dimensions == preset.Dimensions;
}
