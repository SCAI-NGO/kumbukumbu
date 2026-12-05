// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Tests.Search;

/// <summary>The operator's Ollama (Ollama embeddings spec, "Configuration"): what it turns into and what it replaces.</summary>
public sealed class OllamaOptionsTests
{
    [Fact]
    public void Becomes_an_openai_compatible_provider_with_the_models_settings()
    {
        var provider = new OllamaOptions { Url = "http://diimitra.local:11434", Model = "4b" }.ToProvider();

        Assert.Equal("http://diimitra.local:11434/v1", provider.BaseUrl);
        Assert.Equal("qwen3-embedding:4b", provider.Model);
        Assert.Equal(1024, provider.Dimensions);
        Assert.Equal("Instruct: Given a search query, retrieve the note sections that answer it\nQuery: ", provider.QueryPrompt);
        Assert.Equal("Ollama", provider.Label);
        Assert.Null(provider.ApiKeyFile);
    }

    [Theory]
    [InlineData("http://h:11434")]
    [InlineData("http://h:11434/")]
    [InlineData("http://h:11434/v1")]
    [InlineData("http://h:11434/v1/")]
    public void Does_not_double_the_v1(string url)
    {
        Assert.Equal("http://h:11434/v1", new OllamaOptions { Url = url }.ToProvider().BaseUrl);
    }

    [Theory]
    [InlineData("")]
    [InlineData("  ")]
    public void A_blank_token_file_is_no_token(string tokenFile)
    {
        Assert.Null(new OllamaOptions { Url = "http://h:11434", TokenFile = tokenFile }.ToProvider().ApiKeyFile);
    }

    [Theory]
    [InlineData("", false)]
    [InlineData("  ", false)]
    [InlineData("http://h:11434", true)]
    public void Is_on_when_it_has_an_address(string url, bool on)
    {
        Assert.Equal(on, new OllamaOptions { Url = url }.On);
    }

    [Theory]
    [InlineData("https://relay.example.org", true)]
    [InlineData("http://127.0.0.1:11434", true)]
    [InlineData("http://diimitra.local:11434", false)]
    public void Is_encrypted_over_https_or_on_this_machine(string url, bool encrypted)
    {
        Assert.Equal(encrypted, new OllamaOptions { Url = url }.Encrypted);
    }

    [Fact]
    public void While_on_it_replaces_the_other_providers_and_the_byok_switch()
    {
        var options = new EmbeddingsOptions { Byok = true, Ollama = new OllamaOptions { Url = "http://h:11434" } };
        options.Providers["tensorx"] = new EmbeddingProviderOptions();

        Assert.Equal("ollama", options.EffectiveDefault);
        Assert.Equal(["ollama"], options.Offered.Keys);
        Assert.False(options.ByokOffered);
        Assert.Equal(["tensorx"], options.Ignored);
    }

    [Fact]
    public void While_off_the_configured_providers_count()
    {
        var options = new EmbeddingsOptions { Byok = true, Default = "tensorx" };
        options.Providers["tensorx"] = new EmbeddingProviderOptions();

        Assert.Equal("tensorx", options.EffectiveDefault);
        Assert.Equal(["tensorx"], options.Offered.Keys);
        Assert.Empty(options.Ignored);
        Assert.True(new EmbeddingsOptions { Byok = true }.ByokOffered);
    }
}
