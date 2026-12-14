// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Providers;

/// <summary>What a connection can serve: the capability ids of the providers page.</summary>
public static class Capabilities
{
    public const string Embeddings = "embeddings";
    public const string Read = "read";
    public const string Dictate = "dictate";
    public const string Llm = "llm";
}

/// <summary>
/// A kind of provider the page can connect. <see cref="BaseUrl"/> is fixed here, never typed in, so that a key only
/// ever goes to the provider it belongs to; an <see cref="Endpoint"/> type (Ollama) is the one whose address the admin
/// gives instead. <see cref="OwnKeys"/> are the capabilities people may bring a key of their own for: search by meaning
/// only on TensorX, the one provider today's own-key store and drivers know; none on the admin's Ollama endpoint.
/// </summary>
public sealed record ProviderType(
    string Id, string Name, string KeyUrl, Uri? BaseUrl, IReadOnlyList<string> Capabilities, IReadOnlyList<string> OwnKeys, bool Endpoint = false);

public static class ProviderTypes
{
    public static IReadOnlyList<ProviderType> All { get; } =
    [
        new("anthropic", "Anthropic", "https://platform.claude.com/settings/keys", null, [Capabilities.Llm], [Capabilities.Llm]),
        new("tensorx", "TensorX", "https://docs.tensorx.ai/api-keys", new("https://api.tensorx.ai/v1"), [Capabilities.Embeddings, Capabilities.Llm], [Capabilities.Embeddings, Capabilities.Llm]),
        new("ollama-cloud", "Ollama Cloud", "https://ollama.com/settings/keys", new("https://ollama.com/v1"), [Capabilities.Llm], [Capabilities.Llm]),
        new("mistral", "Mistral", "https://console.mistral.ai/api-keys", new("https://api.mistral.ai/v1"), [Capabilities.Embeddings, Capabilities.Llm], [Capabilities.Llm]),
        new("nano-gpt", "NanoGPT", "https://nano-gpt.com/api", new("https://api.nano-gpt.com/v1"), [Capabilities.Llm], [Capabilities.Llm]),
        new("openrouter", "OpenRouter", "https://openrouter.ai/settings/keys", new("https://openrouter.ai/api/v1"), [Capabilities.Llm], [Capabilities.Llm]),
        new("elevenlabs", "ElevenLabs", "https://elevenlabs.io/app/settings/api-keys", null, [Capabilities.Read, Capabilities.Dictate], [Capabilities.Read, Capabilities.Dictate]),
        new("ollama", "Ollama", "", null, [Capabilities.Embeddings, Capabilities.Llm], [], Endpoint: true),
    ];

    public static ProviderType? Find(string id) => All.FirstOrDefault(t => t.Id == id);
}
