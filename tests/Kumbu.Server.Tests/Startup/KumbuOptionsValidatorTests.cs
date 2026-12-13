// SPDX-License-Identifier: AGPL-3.0-or-later
using Microsoft.Extensions.Configuration;

namespace Kumbu.Server.Tests.Startup;

public sealed class KumbuOptionsValidatorTests
{
    private const string ValidMongo = "mongodb://localhost:27017";

    private static KumbuOptions Options(string? token, string connectionString) =>
        new() { DevToken = token, Mongo = new MongoOptions { ConnectionString = connectionString } };

    private static Microsoft.Extensions.Options.ValidateOptionsResult Validate(KumbuOptions o) =>
        new KumbuOptionsValidator().Validate(null, o);

    [Theory]
    [InlineData("   ")]
    [InlineData("short-token")]
    [InlineData("0123456789abcde")]
    [InlineData("change-me")]
    public void Rejects_a_blank_short_or_placeholder_token(string token)
    {
        var result = Validate(Options(token, ValidMongo));

        Assert.True(result.Failed);
        Assert.Equal([KumbuOptions.DevTokenMessage], result.Failures);
        Assert.Equal(
            "Kumbu:DevToken must be at least 16 characters (generate one with: openssl rand -hex 32)",
            KumbuOptions.DevTokenMessage);
    }

    // ADR 0149: no silent fall back to P-256 alone where the platform has no ML-KEM.
    [Fact]
    public void Refuses_a_system_without_ml_kem_and_says_why()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);

        Assert.Equal([KumbuOptionsValidator.MlKemMessage], new KumbuOptionsValidator(mlKemSupported: false).Validate(null, options).Failures);
        Assert.Contains("OpenSSL 3.5", KumbuOptionsValidator.MlKemMessage);
        Assert.True(new KumbuOptionsValidator(mlKemSupported: true).Validate(null, options).Succeeded);
        // The platform the tests run on has it, as the image does.
        Assert.True(System.Security.Cryptography.MLKem.IsSupported);
    }

    [Fact]
    public void Rejects_a_negative_checkpoint_limit()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Vaults.CheckpointLimit = -1;

        Assert.Equal(["Kumbu:Vaults:CheckpointLimit must be 0 or more"], Validate(options).Failures);
    }

    [Fact]
    public void Rejects_no_concurrent_file_reads()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Vaults.ConcurrentFileReads = 0;

        Assert.Equal(["Kumbu:Vaults:ConcurrentFileReads must be 1 or more"], Validate(options).Failures);
    }

    [Fact]
    public void Rejects_no_concurrent_file_writes()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Vaults.ConcurrentFileWrites = 0;

        Assert.Equal(["Kumbu:Vaults:ConcurrentFileWrites must be 1 or more"], Validate(options).Failures);
        Assert.Equal(4, new VaultOptions().ConcurrentFileWrites);
    }

    [Fact]
    public void Rejects_a_file_bound_below_15_MiB()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Vaults.MaxFileBytes = 15 * 1024 * 1024 - 1;

        Assert.Equal(["Kumbu:Vaults:MaxFileBytes must be at least 15 MiB (15728640 bytes)"], Validate(options).Failures);

        options.Vaults.MaxFileBytes = 15 * 1024 * 1024;
        Assert.False(Validate(options).Failed);
        Assert.Equal(1L << 30, new VaultOptions().MaxFileBytes);
    }

    [Theory]
    [InlineData("")]
    [InlineData("  ")]
    public void Rejects_an_empty_mongo_connection_string(string connectionString)
    {
        var result = Validate(Options(KumbuAppFactory.Token, connectionString));

        Assert.True(result.Failed);
        Assert.Equal(["Kumbu:Mongo:ConnectionString must be set"], result.Failures);
    }

    [Theory]
    [InlineData(4, false)]
    [InlineData(5, true)]
    [InlineData(60, true)]
    [InlineData(1440, true)]
    [InlineData(1441, false)]
    public void Access_token_minutes_are_validated(int minutes, bool valid)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.OAuth.AccessTokenMinutes = minutes;

        var result = Validate(options);

        if (valid) Assert.False(result.Failed);
        else Assert.Equal(["Kumbu:OAuth:AccessTokenMinutes must be between 5 and 1440"], result.Failures);
    }

    [Theory]
    [InlineData("Production", false)]
    [InlineData("Development", true)]
    [InlineData("Staging", true)]
    public void Loopback_clients_are_refused_in_production(string environment, bool valid)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.OAuth.AllowLoopbackClients = true;
        var host = new Microsoft.Extensions.Hosting.Internal.HostingEnvironment { EnvironmentName = environment };

        var result = new KumbuOptionsValidator(host).Validate(null, options);

        if (valid) Assert.False(result.Failed);
        else Assert.Equal([KumbuOptionsValidator.LoopbackClientsMessage], result.Failures);
        // Off, it is fine anywhere.
        options.OAuth.AllowLoopbackClients = false;
        Assert.False(new KumbuOptionsValidator(host).Validate(null, options).Failed);
    }

    [Fact]
    public void UnknownSearchModelFails()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Search.Model = "gpt";

        var failure = Assert.Single(Validate(options).Failures!);
        Assert.Contains("arctic-m", failure);
        Assert.Contains("arctic-l", failure);
    }

    [Theory]
    [InlineData("")]
    [InlineData(null)]
    public void Accepts_no_dev_token_at_all(string? token)
    {
        Assert.True(Validate(Options(token, ValidMongo)).Succeeded);
    }

    [Fact]
    public void Reports_both_failures_together()
    {
        var result = Validate(Options("short", ""));

        Assert.Equal([KumbuOptions.DevTokenMessage, KumbuOptionsValidator.MongoMessage], result.Failures);
    }

    [Theory]
    [InlineData("0123456789abcdef")]
    [InlineData(KumbuAppFactory.Token)]
    public void Accepts_a_token_of_at_least_16_characters(string token)
    {
        Assert.True(Validate(Options(token, ValidMongo)).Succeeded);
    }

    [Theory]
    [InlineData("kumbu.example.org")]
    [InlineData("/join")]
    [InlineData("ftp://kumbu.example.org")]
    [InlineData("https://kumbu.example.org/?x=1")]
    [InlineData("https://kumbu.example.org/kumbu")]
    [InlineData("https://user@kumbu.example.org")]
    public void Rejects_a_public_url_that_isnt_an_absolute_http_url(string url)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.PublicUrl = url;

        Assert.Equal([KumbuOptionsValidator.PublicUrlMessage], Validate(options).Failures);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("https://kumbu.example.org")]
    [InlineData("http://localhost:8080/")]
    public void Accepts_no_public_url_or_an_absolute_http_url(string? url)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.PublicUrl = url;

        Assert.True(Validate(options).Succeeded);
    }

    // Behind a proxy that terminates TLS the request's own scheme is http, so without a PublicUrl the Origin
    // check would refuse every state-changing request from the web app.
    [Fact]
    public void A_trusted_proxy_needs_a_public_url()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Proxy.Trusted = true;

        Assert.Equal([KumbuOptionsValidator.ProxyNeedsPublicUrlMessage], Validate(options).Failures);

        options.PublicUrl = "https://kumbu.example.org";
        Assert.True(Validate(options).Succeeded);
    }

    [Theory]
    [InlineData("ftp://x:1")]
    [InlineData("http://127.0.0.1")]
    [InlineData("http://127.0.0.1:9464/metrics")]
    public void Rejects_a_metrics_url_that_isnt_an_http_url_with_a_port_and_no_path(string url)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Metrics.Url = url;

        Assert.Equal([KumbuOptionsValidator.MetricsUrlMessage], Validate(options).Failures);
        Assert.Equal(
            "Kumbu:Metrics:Url must be an http URL with a host and a port and no path, e.g. http://127.0.0.1:9464",
            KumbuOptionsValidator.MetricsUrlMessage);
    }

    [Theory]
    [InlineData("http://0.0.0.0:9464")]
    [InlineData("http://127.0.0.1:0")]
    [InlineData("http://127.0.0.1:9464/")]
    public void Accepts_a_metrics_url_with_a_host_and_a_port(string url)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Metrics.Url = url;

        Assert.True(Validate(options).Succeeded);
    }

    [Fact]
    public void Disabled_metrics_skip_the_url_check()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Metrics.Url = "nonsense";
        options.Metrics.Enabled = false;

        Assert.True(Validate(options).Succeeded);
    }

    [Theory]
    [InlineData("")]
    [InlineData("http://pdf:8090")]
    [InlineData("https://pdf.internal:8443/")]
    public void Accepts_no_pdf_url_or_an_absolute_http_or_https_one(string url)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Pdf.Url = url;

        Assert.True(Validate(options).Succeeded);
    }

    [Theory]
    [InlineData("pdf:8090")]
    [InlineData("ftp://pdf:21")]
    [InlineData("/pdf")]
    [InlineData("http://user:secret@pdf:8090")]
    public void Rejects_a_pdf_url_that_isnt_an_absolute_http_or_https_url(string url)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Pdf.Url = url;

        Assert.Equal([KumbuOptionsValidator.PdfUrlMessage], Validate(options).Failures);
    }

    // Both are accepted, so the message must say so.
    [Fact]
    public void The_pdf_url_message_names_http_and_https() =>
        Assert.Contains("absolute http or https URL", KumbuOptionsValidator.PdfUrlMessage);

    [Fact]
    public void Pdf_options_default_to_no_sidecar_and_its_limits()
    {
        var pdf = new KumbuOptions().Pdf;

        Assert.Equal(("", 30, 10), (pdf.Url, pdf.AnalysisSeconds, pdf.RenderSeconds));
    }

    /// <summary>A key file of its own per test; the validator reads it.</summary>
    private static string KeyFile(string content = "sk-test-key")
    {
        var path = Path.Combine(Directory.CreateTempSubdirectory("kumbu-key-").FullName, "key");
        File.WriteAllText(path, content);
        return path;
    }

    private static EmbeddingProviderOptions Provider(Action<EmbeddingProviderOptions>? change = null)
    {
        var provider = new EmbeddingProviderOptions
        {
            Driver = "openai-compatible", BaseUrl = "https://api.tensorx.ai/v1", Model = "qwen/qwen3-embedding-8b", ApiKeyFile = KeyFile(),
        };
        change?.Invoke(provider);
        return provider;
    }

    private static IReadOnlyList<string> ProviderFailures(EmbeddingProviderOptions provider, string name = "tensorx")
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Embeddings.Providers[name] = provider;
        return [.. Validate(options).Failures ?? []];
    }

    [Fact]
    public void The_default_embedding_provider_is_internal_or_a_configured_one()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Embeddings.Default = "tensorx";
        Assert.Equal(
            "Kumbu:Embeddings:Default (KUMBU_EMBEDDINGS_DEFAULT) must be 'internal' or the name of a provider under Kumbu:Embeddings:Providers (there are none)",
            Assert.Single(Validate(options).Failures!));

        options.Embeddings.Providers["tensorx"] = Provider();
        Assert.True(Validate(options).Succeeded);
        options.Embeddings.Default = "openai";
        Assert.Contains("(tensorx)", Assert.Single(Validate(options).Failures!), StringComparison.Ordinal);
    }

    [Fact]
    public void Accepts_an_external_provider_over_https_with_a_key_file()
    {
        Assert.Empty(ProviderFailures(Provider(p => p.Dimensions = 1024)));
    }

    [Theory]
    [InlineData("http://localhost:11434/v1")]
    [InlineData("http://127.0.0.1:8000/v1")]
    [InlineData("http://[::1]:8000/v1")]
    public void A_provider_on_this_machine_may_use_http_and_no_key(string url)
    {
        Assert.Empty(ProviderFailures(Provider(p => (p.BaseUrl, p.ApiKeyFile) = (url, null))));
    }

    [Theory]
    [InlineData("http://api.tensorx.ai/v1", "must use https")]
    [InlineData("http://10.0.0.5/v1", "must use https")]
    [InlineData("ftp://api.tensorx.ai/v1", "absolute https URL")]
    [InlineData("api.tensorx.ai/v1", "absolute https URL")]
    [InlineData("https://user:pass@api.tensorx.ai/v1", "absolute https URL")]
    [InlineData("https://api.tensorx.ai/v1?key=abc", "absolute https URL")]
    public void Refuses_a_base_url_that_is_not_https_to_another_machine(string url, string message)
    {
        var failure = Assert.Single(ProviderFailures(Provider(p => p.BaseUrl = url)));
        Assert.Contains("Kumbu:Embeddings:Providers:tensorx:BaseUrl", failure);
        Assert.Contains(message, failure);
    }

    [Fact]
    public void Refuses_a_missing_unreadable_or_empty_key_file_without_repeating_its_content()
    {
        Assert.Contains("must name a file", Assert.Single(ProviderFailures(Provider(p => p.ApiKeyFile = null))));
        Assert.Contains("can't be read", Assert.Single(ProviderFailures(Provider(p => p.ApiKeyFile = "/nonexistent/key"))));
        Assert.Contains("is empty", Assert.Single(ProviderFailures(Provider(p => p.ApiKeyFile = KeyFile(" \n")))));

        var directory = Directory.CreateTempSubdirectory("kumbu-key-dir-").FullName;
        Assert.Contains("can't be read", Assert.Single(ProviderFailures(Provider(p => p.ApiKeyFile = directory))));
    }

    [Theory]
    [InlineData("internal", "internal model's name")]
    [InlineData("TensorX", "lowercase letters")]
    [InlineData("a b", "lowercase letters")]
    [InlineData("-x", "lowercase letters")]
    public void Refuses_names_that_are_not_simple_or_are_taken(string name, string message)
    {
        Assert.Contains(message, Assert.Single(ProviderFailures(Provider(), name)));
    }

    [Theory]
    [InlineData("onnx", "internal model only")]
    [InlineData("", "must be one of: openai-compatible")]
    [InlineData("cohere", "must be one of: openai-compatible")]
    public void Refuses_a_driver_that_is_not_an_external_protocol(string driver, string message)
    {
        Assert.Contains(message, Assert.Single(ProviderFailures(Provider(p => p.Driver = driver))));
    }

    [Fact]
    public void Refuses_a_missing_model_and_out_of_range_numbers()
    {
        var failures = ProviderFailures(Provider(p => (p.Model, p.Dimensions, p.MaxBatch, p.TimeoutSeconds) = ("", 0, 0, 0)));

        Assert.Equal(4, failures.Count);
        Assert.Contains(failures, f => f.Contains("Model must be set"));
    }

    [Fact]
    public void Providers_bind_from_configuration_as_the_environment_gives_them()
    {
        var configuration = new Microsoft.Extensions.Configuration.ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Kumbu:Embeddings:Providers:tensorx:Driver"] = "openai-compatible",
            ["Kumbu:Embeddings:Providers:tensorx:BaseUrl"] = "https://api.tensorx.ai/v1",
            ["Kumbu:Embeddings:Providers:tensorx:Model"] = "qwen/qwen3-embedding-8b",
            ["Kumbu:Embeddings:Providers:tensorx:Dimensions"] = "1024",
            ["Kumbu:Embeddings:Providers:tensorx:Description"] = "EU, zero data retention",
        }).Build();
        var options = new KumbuOptions();
        Microsoft.Extensions.Configuration.ConfigurationBinder.Bind(configuration.GetSection("Kumbu"), options);

        var provider = Assert.Single(options.Embeddings.Providers);
        Assert.Equal(("tensorx", "qwen/qwen3-embedding-8b", 1024, "EU, zero data retention", 32), (provider.Key, provider.Value.Model, provider.Value.Dimensions, provider.Value.Description, provider.Value.MaxBatch));
    }

    private static IReadOnlyList<string> OllamaFailures(Action<OllamaOptions> change)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Embeddings.Ollama = new OllamaOptions { Url = "http://diimitra.local:11434" };
        change(options.Embeddings.Ollama);
        return [.. Validate(options).Failures ?? []];
    }

    [Fact]
    public void Ollama_over_http_to_a_lan_host_needs_no_token()
    {
        Assert.Empty(OllamaFailures(_ => { }));
    }

    [Fact]
    public void A_blank_token_file_with_an_http_lan_url_passes()
    {
        Assert.Empty(OllamaFailures(o => o.TokenFile = ""));
        Assert.Empty(OllamaFailures(o => o.TokenFile = "  "));
    }

    [Fact]
    public void Ollama_refuses_a_token_over_plain_http()
    {
        Assert.Equal(
            ["Kumbu:Embeddings:Ollama:TokenFile (KUMBU_OLLAMA_TOKEN_FILE) needs an https URL: the token would cross the network in plain text"],
            OllamaFailures(o => o.TokenFile = KeyFile()));
    }

    [Fact]
    public void Ollama_over_https_takes_a_token_file()
    {
        Assert.Empty(OllamaFailures(o => (o.Url, o.TokenFile) = ("https://relay.example.org", KeyFile())));
    }

    [Fact]
    public void Ollama_refuses_an_empty_token_file()
    {
        var path = KeyFile(" \n");
        Assert.Equal([$"Kumbu:Embeddings:Ollama:TokenFile {path} is empty"], OllamaFailures(o => (o.Url, o.TokenFile) = ("https://relay.example.org", path)));
    }

    [Fact]
    public void Ollama_knows_three_models()
    {
        Assert.Equal(
            ["Kumbu:Embeddings:Ollama:Model (KUMBU_OLLAMA_MODEL) must be one of: 0.6b, 4b, 8b"],
            OllamaFailures(o => o.Model = "1b"));
    }

    [Theory]
    [InlineData("http://h:11434/?x=1")]
    [InlineData("http://user:pass@h:11434")]
    [InlineData("http://h:11434/api")]
    [InlineData("ftp://h:11434")]
    [InlineData("h:11434")]
    public void Ollama_refuses_an_address_with_more_than_a_host(string url)
    {
        Assert.Equal(
            ["Kumbu:Embeddings:Ollama:Url (KUMBU_OLLAMA_URL) must be an absolute http or https URL without credentials, query or path, e.g. http://ollama:11434"],
            OllamaFailures(o => o.Url = url));
    }

    [Theory]
    [InlineData("http://h:11434/")]
    [InlineData("http://h:11434/v1")]
    public void Ollama_takes_a_slash_or_v1_after_the_host(string url)
    {
        Assert.Empty(OllamaFailures(o => o.Url = url));
    }

    [Fact]
    public void Ollama_refuses_a_negative_keep_alive()
    {
        Assert.Equal(
            ["Kumbu:Embeddings:Ollama:KeepAlive (KUMBU_OLLAMA_KEEP_ALIVE) must be 00:00:00 or more"],
            OllamaFailures(o => o.KeepAlive = TimeSpan.FromSeconds(-1)));
        Assert.Empty(OllamaFailures(o => o.KeepAlive = TimeSpan.Zero));
    }

    [Fact]
    public void With_ollama_on_the_default_may_still_be_a_configured_provider()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Embeddings.Ollama = new OllamaOptions { Url = "http://diimitra.local:11434" };
        options.Embeddings.Providers["tensorx"] = Provider();
        options.Embeddings.Default = "tensorx";
        Assert.True(Validate(options).Succeeded);

        options.Embeddings.Default = "ollama";
        Assert.True(Validate(options).Succeeded);

        options.Embeddings.Default = "openai";
        Assert.Single(Validate(options).Failures!);
    }

    [Fact]
    public void A_provider_may_not_take_the_name_of_the_ollama_provider_while_it_is_on()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Embeddings.Ollama = new OllamaOptions { Url = "http://diimitra.local:11434" };
        options.Embeddings.Providers["ollama"] = Provider();

        Assert.Equal(
            ["Kumbu:Embeddings:Providers:ollama: 'ollama' is the name of the Ollama provider (KUMBU_OLLAMA_URL)"],
            Validate(options).Failures);
    }

    private static string TokenFile(string content)
    {
        var path = Path.Combine(Directory.CreateTempSubdirectory("kumbu-skills-").FullName, "token");
        File.WriteAllText(path, content);
        return path;
    }

    private static IReadOnlyList<string> SkillsFailures(SkillsOptions skills)
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Skills = skills;
        return Validate(options).Failures?.ToList() ?? [];
    }

    [Fact]
    public void Marketplaces_are_on_by_default()
    {
        var options = new KumbuOptions();

        Assert.True(options.Skills.Marketplaces.Enabled);
        Assert.Null(options.Skills.ReadGitHubToken());
        Assert.Empty(SkillsFailures(new SkillsOptions()));
    }

    [Fact]
    public void Token_and_token_file_together_keep_the_server_from_starting()
    {
        var failures = SkillsFailures(new SkillsOptions { GitHubToken = "ghp_secret0000", GitHubTokenFile = TokenFile("ghp_secret0000") });

        Assert.Equal(["Kumbu:Skills: set only one of GitHubToken and GitHubTokenFile"], failures);
    }

    [Fact]
    public void An_unreadable_token_file_names_its_path()
    {
        var failures = SkillsFailures(new SkillsOptions { GitHubTokenFile = "/nonexistent/github-token" });

        Assert.Equal(["Kumbu:Skills:GitHubTokenFile /nonexistent/github-token can't be read"], failures);
    }

    [Fact]
    public void An_empty_token_file_is_refused()
    {
        var path = TokenFile("\n");

        Assert.Equal([$"Kumbu:Skills:GitHubTokenFile {path} is empty"], SkillsFailures(new SkillsOptions { GitHubTokenFile = path }));
    }

    [Fact]
    public void Empty_values_from_compose_count_as_unset()
    {
        var skills = new SkillsOptions { GitHubToken = "", GitHubTokenFile = "" };

        Assert.Empty(SkillsFailures(skills));
        Assert.Null(skills.ReadGitHubToken());
        Assert.Empty(SkillsFailures(new SkillsOptions { GitHubToken = "", GitHubTokenFile = TokenFile("ghp_secret0000") }));
        Assert.Empty(SkillsFailures(new SkillsOptions { GitHubToken = "ghp_secret0000", GitHubTokenFile = "" }));
    }

    [Fact]
    public void ReadGitHubToken_reads_the_file_trimmed()
    {
        Assert.Equal("ghp_secret0000", new SkillsOptions { GitHubTokenFile = TokenFile("  ghp_secret0000 \r\n") }.ReadGitHubToken());
        Assert.Equal("ghp_direct", new SkillsOptions { GitHubToken = "ghp_direct" }.ReadGitHubToken());
    }

    [Fact]
    public void No_failure_names_the_token()
    {
        var all = SkillsFailures(new SkillsOptions { GitHubToken = "ghp_secret0000", GitHubTokenFile = TokenFile("ghp_secret0000") })
            .Concat(SkillsFailures(new SkillsOptions { GitHubTokenFile = TokenFile("ghp_secret0000") }))
            .Concat(SkillsFailures(new SkillsOptions { GitHubTokenFile = "/nonexistent/github-token" }))
            .ToList();

        Assert.DoesNotContain(all, f => f.Contains("ghp_secret0000"));
    }

    [Fact]
    public void Both_sealing_key_and_file_fail()
    {
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Providers = new ProvidersOptions { SealingKey = Convert.ToBase64String(new byte[32]), SealingKeyFile = "/run/secrets/sealing" };

        Assert.Equal([KumbuOptionsValidator.ProvidersKeyBothMessage], new KumbuOptionsValidator(mlKemSupported: true).Validate(null, options).Failures);
    }

    [Fact]
    public void A_sealing_key_of_31_bytes_fails_without_naming_the_key()
    {
        var bad = Convert.ToBase64String(new byte[31]);
        var options = Options(KumbuAppFactory.Token, ValidMongo);
        options.Providers = new ProvidersOptions { SealingKey = bad };

        var result = new KumbuOptionsValidator(mlKemSupported: true).Validate(null, options);

        Assert.Equal([KumbuOptionsValidator.ProvidersKeyMessage], result.Failures);
        Assert.DoesNotContain(bad, result.FailureMessage);
    }
}
