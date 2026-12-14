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
    /// <summary>Mistral's embeddings API (<c>POST /v1/embeddings</c>, <c>encoding_format</c> <c>float</c>): <c>mistral-embed</c>,
    /// 1024 values, no query instruction. 16 texts a call: Mistral limits a request by its tokens, so its batches stay small.
    /// No description: Mistral's terms name no data location and keep API data for abuse monitoring unless zero data
    /// retention has been activated, so there is no one sentence to quote.</summary>
    private static readonly EmbeddingProviderOptions Mistral = new()
    {
        Driver = EmbeddingDrivers.OpenAiCompatible,
        BaseUrl = "https://api.mistral.ai/v1",
        Model = "mistral-embed",
        MaxBatch = 16,
    };

    private static readonly Dictionary<string, (string Model, int? Dimensions)> Models = new(StringComparer.Ordinal)
    {
        ["tensorx"] = (Byok.Preset.Model, Byok.Preset.Dimensions),
        ["mistral"] = ("mistral-embed", null),
    };

    /// <summary>What <paramref name="c"/> embeds with: its type's preset under the connection's label; for Ollama, the
    /// connection's address and Qwen3-Embedding size (8b unless set). The key is the driver's, never a file here.</summary>
    public static EmbeddingProviderOptions For(EmbeddingConnection c) => c.Type.Id switch
    {
        "tensorx" => Copy(Byok.Preset, c.Connection.Label),
        "mistral" => Copy(Mistral, c.Connection.Label),
        "ollama" => Copy(new OllamaOptions { Url = c.Connection.Endpoint ?? "", Model = c.Connection.OllamaModel ?? "8b" }.ToProvider(), c.Connection.Label),
        _ => throw new ArgumentException($"{c.Type.Name} doesn't embed", nameof(c)),
    };

    private static EmbeddingProviderOptions Copy(EmbeddingProviderOptions o, string label) => new()
    {
        Driver = o.Driver,
        BaseUrl = o.BaseUrl,
        Model = o.Model,
        ApiKeyFile = o.ApiKeyFile,
        Dimensions = o.Dimensions,
        QueryPrompt = o.QueryPrompt,
        Label = label,
        Description = o.Description,
        MaxBatch = o.MaxBatch,
        TimeoutSeconds = o.TimeoutSeconds,
    };

    /// <summary>Whether <paramref name="o"/> is <paramref name="type"/>'s preset: the host of the type's base URL, the same
    /// model and dimensions. Never for an endpoint type (Ollama), whose address is the admin's.</summary>
    public static bool Matches(string type, EmbeddingProviderOptions o) =>
        Models.TryGetValue(type, out var preset) && ProviderTypes.Find(type)?.BaseUrl is { } baseUrl
        && Uri.TryCreate(o.BaseUrl.Trim(), UriKind.Absolute, out var url)
        && string.Equals(url.Host, baseUrl.Host, StringComparison.OrdinalIgnoreCase)
        && o.Model == preset.Model && o.Dimensions == preset.Dimensions;
}
