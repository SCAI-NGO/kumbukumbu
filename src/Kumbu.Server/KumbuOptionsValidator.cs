// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Search;
using Microsoft.Extensions.Options;

namespace Kumbu.Server;

/// <summary>Startup checks for <see cref="KumbuOptions"/>; with ValidateOnStart the server refuses to start on failure.
/// <paramref name="environment"/> is the host's, for the checks that depend on it (none without one);
/// <paramref name="mlKemSupported"/> stands in for the platform's answer in a test.</summary>
public sealed partial class KumbuOptionsValidator(IHostEnvironment? environment = null, bool? mlKemSupported = null) : IValidateOptions<KumbuOptions>
{
    public const string MlKemMessage =
        "ML-KEM is not available on this system (it needs OpenSSL 3.5 or newer): Kumbu² wraps the keys of shared vaults and of apps with P-256 and ML-KEM-768 together, and refuses to start rather than fall back to P-256 alone (ADR 0149)";

    public const string MongoMessage = "Kumbu:Mongo:ConnectionString must be set";
    public const string AccessTokenMinutesMessage = "Kumbu:OAuth:AccessTokenMinutes must be between 5 and 1440";

    public const string LoopbackClientsMessage =
        "Kumbu:OAuth:AllowLoopbackClients is for tests and development only: it lets client metadata documents come from this machine's own addresses, so it is refused in Production";

    public const string CheckpointLimitMessage = "Kumbu:Vaults:CheckpointLimit must be 0 or more";

    public const string ConcurrentFileReadsMessage = "Kumbu:Vaults:ConcurrentFileReads must be 1 or more";

    public const string ConcurrentFileWritesMessage = "Kumbu:Vaults:ConcurrentFileWrites must be 1 or more";

    public const string MaxFileBytesMessage = "Kumbu:Vaults:MaxFileBytes must be at least 15 MiB (15728640 bytes)";

    public const string PublicUrlMessage =
        "Kumbu:PublicUrl (KUMBU_PUBLIC_URL) must be an absolute http or https URL without a path, e.g. https://kumbu.example.org";

    public const string ProxyNeedsPublicUrlMessage =
        "Kumbu:Proxy:Trusted (KUMBU_TRUSTED_PROXY) needs Kumbu:PublicUrl (KUMBU_PUBLIC_URL): behind a proxy that terminates TLS, the web app's requests are checked against it";

    public const string MetricsUrlMessage =
        "Kumbu:Metrics:Url must be an http URL with a host and a port and no path, e.g. http://127.0.0.1:9464";

    public const string PdfUrlMessage =
        "Kumbu:Pdf:Url must be empty or an absolute http or https URL without credentials, e.g. http://pdf:8090";

    public const string QuotaDefaultMessage =
        "Kumbu:Quota:Default (KUMBU_QUOTA_DEFAULT) must be empty, 0 (no limit) or a size such as 2GB or 500MB (B, KB, MB, GB, TB; binary prefixes)";

    public const string CurlKeyMessage =
        "Kumbu:Curl:Key (KUMBU_CURL_KEY) or the file Kumbu:Curl:KeyFile (KUMBU_CURL_KEY_FILE) must hold 32 random bytes in base64 (generate them with: openssl rand -base64 32)";

    public const string CurlKeyBothMessage = "Kumbu:Curl: set only one of Key and KeyFile";

    public const string ProvidersKeyMessage =
        "Kumbu:Providers:SealingKey (KUMBU_PROVIDERS_SEALING_KEY) or the file Kumbu:Providers:SealingKeyFile (KUMBU_PROVIDERS_SEALING_KEY_FILE) must hold 32 random bytes in base64 (generate them with: openssl rand -base64 32)";

    public const string ProvidersKeyBothMessage = "Kumbu:Providers: set only one of SealingKey and SealingKeyFile";

    public const string CurlKeyPathMessage = "Kumbu:Curl:KeyPath must be an absolute path";

    public const string ActivityDaysMessage = "Kumbu:Activity:Days (KUMBU_ACTIVITY_DAYS) must be between 1 and 3650";
    public const string VoiceRegionMessage = "Kumbu:Voice:Region (KUMBU_VOICE_REGION) must be one of default, us, eu, in, sg";
    public const string VoiceSecondsMessage = "Kumbu:Voice:MaxDictationSeconds (KUMBU_VOICE_MAX_DICTATION_SECONDS) must be between 10 and 3600";
    public const string VoiceNameMessage = "Kumbu:Voice: TtsModel, SttModel and DefaultVoice are ElevenLabs ids: letters, digits, '_' and '-', at most 64";

    /// <summary>An ElevenLabs model or voice id: it goes into a socket's URL in the browser, so nothing that could leave its place.</summary>
    internal static bool IsVoiceName(string? s) => s is { Length: > 0 and <= 64 } && s.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    public const string AccessRequestDaysMessage = "Kumbu:AccessRequests:Days (KUMBU_ACCESS_REQUEST_DAYS) must be between 1 and 365";

    public const string CurlLimitMessage = "Kumbu:Curl:PerHour, PerUser and Server must be 1 or more";

    public const string FiltersLimitMessage = "Kumbu:Filters:Seconds, MemoryMb and Server must be 1 or more";

    public const string FiltersPathMessage = "Kumbu:Filters:Deno and Pyodide must be absolute paths";

    /// <summary>Loopback and link-local (the cloud metadata addresses among them): no drive reaches them, whatever the list says.</summary>
    private static readonly System.Net.IPNetwork[] NeverReachable =
        [System.Net.IPNetwork.Parse("127.0.0.0/8"), System.Net.IPNetwork.Parse("::1/128"), System.Net.IPNetwork.Parse("169.254.0.0/16"), System.Net.IPNetwork.Parse("fe80::/10")];

    public ValidateOptionsResult Validate(string? name, KumbuOptions options)
    {
        var failures = new List<string>();
        if (!(mlKemSupported ?? System.Security.Cryptography.MLKem.IsSupported))
        {
            failures.Add(MlKemMessage);
        }

        if (options.HasDevToken && !KumbuOptions.IsUsableDevToken(options.DevToken!))
        {
            failures.Add(KumbuOptions.DevTokenMessage);
        }

        if (string.IsNullOrWhiteSpace(options.Mongo.ConnectionString))
        {
            failures.Add(MongoMessage);
        }

        if (!string.IsNullOrEmpty(options.Mongo.PasswordFile))
        {
            if (!string.IsNullOrEmpty(options.Mongo.Password))
            {
                failures.Add("Kumbu:Mongo: set only one of Password and PasswordFile");
            }
            else if (FileProblem(() => options.Mongo.EffectivePassword()) is { } problem)
            {
                // The path is the admin's own setting; what the file holds is never repeated.
                failures.Add($"Kumbu:Mongo:PasswordFile {options.Mongo.PasswordFile} {problem}");
            }
        }

        if (!string.IsNullOrEmpty(options.Skills.GitHubTokenFile))
        {
            if (!string.IsNullOrEmpty(options.Skills.GitHubToken))
            {
                failures.Add("Kumbu:Skills: set only one of GitHubToken and GitHubTokenFile");
            }
            else if (FileProblem(options.Skills.ReadGitHubToken) is { } problem)
            {
                // The path is the admin's own setting; what the file holds is never repeated.
                failures.Add($"Kumbu:Skills:GitHubTokenFile {options.Skills.GitHubTokenFile} {problem}");
            }
        }

        var voice = options.Voice;
        if (!VoiceOptions.Hosts.ContainsKey(voice.Region)) failures.Add(VoiceRegionMessage);
        if (voice.MaxDictationSeconds is < 10 or > 3600) failures.Add(VoiceSecondsMessage);
        if (voice.TtsCharacters < 0 || voice.SttMinutes < 0) failures.Add("Kumbu:Voice: TtsCharacters and SttMinutes are 0 (no limit) or more");
        if (!IsVoiceName(voice.TtsModel) || !IsVoiceName(voice.SttModel) || (voice.DefaultVoice is { Length: > 0 } v && !IsVoiceName(v)))
        {
            failures.Add(VoiceNameMessage);
        }
        if (!string.IsNullOrEmpty(voice.ElevenLabsKeyFile))
        {
            if (!string.IsNullOrEmpty(voice.ElevenLabsKey)) failures.Add("Kumbu:Voice: set only one of ElevenLabsKey and ElevenLabsKeyFile");
            else if (FileProblem(voice.ReadKey) is { } problem) failures.Add($"Kumbu:Voice:ElevenLabsKeyFile {voice.ElevenLabsKeyFile} {problem}");
        }

        var ai = options.AiActions;
        if (ai.PerUser < 1 || ai.Server < 1) failures.Add("Kumbu:AiActions: PerUser and Server are 1 or more");

        var filters = options.Filters;
        if (filters.Seconds < 1 || filters.MemoryMb < 1 || filters.Server < 1) failures.Add(FiltersLimitMessage);
        if (filters.Enabled && (!Path.IsPathRooted(filters.Deno) || !Path.IsPathRooted(filters.Pyodide))) failures.Add(FiltersPathMessage);

        var curl = options.Curl;
        if (curl.PerHour < 1 || curl.PerUser < 1 || curl.Server < 1) failures.Add(CurlLimitMessage);
        if (options.Activity.Days is < 1 or > 3650) failures.Add(ActivityDaysMessage);
        if (options.AccessRequests.Days is < 1 or > 365) failures.Add(AccessRequestDaysMessage);
        if (curl.Enabled && !Path.IsPathRooted(curl.KeyPath)) failures.Add(CurlKeyPathMessage);
        if (!string.IsNullOrEmpty(curl.Key) && !string.IsNullOrEmpty(curl.KeyFile))
        {
            failures.Add(CurlKeyBothMessage);
        }
        else if (!string.IsNullOrEmpty(curl.Key) || !string.IsNullOrEmpty(curl.KeyFile))
        {
            try
            {
                curl.ReadKey();
            }
            catch (Exception e) when (e is FormatException or IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                // Never what the key or the file held.
                failures.Add(CurlKeyMessage);
            }
        }

        var providers = options.Providers;
        if (!string.IsNullOrEmpty(providers.SealingKey) && !string.IsNullOrEmpty(providers.SealingKeyFile))
        {
            failures.Add(ProvidersKeyBothMessage);
        }
        else if (!string.IsNullOrEmpty(providers.SealingKey) || !string.IsNullOrEmpty(providers.SealingKeyFile))
        {
            try
            {
                providers.ReadKey();
            }
            catch (Exception e) when (e is FormatException or IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                // Never what the key or the file held.
                failures.Add(ProvidersKeyMessage);
            }
        }

        if (!string.IsNullOrEmpty(options.PublicUrl) && !KumbuOptions.IsUsablePublicUrl(options.PublicUrl))
        {
            failures.Add(PublicUrlMessage);
        }

        if (options.Proxy.Trusted && string.IsNullOrEmpty(options.PublicUrl))
        {
            failures.Add(ProxyNeedsPublicUrlMessage);
        }

        try
        {
            Accounts.QuotaSize.Parse(options.Quota.Default);
        }
        catch (FormatException)
        {
            failures.Add(QuotaDefaultMessage);
        }

        foreach (var entry in options.Drives.Entries)
        {
            if (!System.Net.IPNetwork.TryParse(entry, out var network))
            {
                failures.Add($"Kumbu:Drives:PrivateNetworks (KUMBU_DRIVES_PRIVATE_NETWORKS): '{entry}' is not a CIDR range such as 192.168.1.0/24");
            }
            else if (NeverReachable.Any(never => never.Contains(network.BaseAddress) || network.Contains(never.BaseAddress)))
            {
                failures.Add($"Kumbu:Drives:PrivateNetworks (KUMBU_DRIVES_PRIVATE_NETWORKS): '{entry}' reaches loopback or link-local addresses, which drives never may");
            }
        }

        if (options.Vaults.CheckpointLimit < 0)
        {
            failures.Add(CheckpointLimitMessage);
        }

        if (options.Vaults.ConcurrentFileReads < 1)
        {
            failures.Add(ConcurrentFileReadsMessage);
        }

        if (options.Vaults.ConcurrentFileWrites < 1)
        {
            failures.Add(ConcurrentFileWritesMessage);
        }

        // Below 15 MiB the bound would refuse files that one document holds today.
        if (options.Vaults.MaxFileBytes < Kumbu.Core.Attachments.AttachmentFormat.MaxBytes)
        {
            failures.Add(MaxFileBytesMessage);
        }

        if (options.OAuth.AccessTokenMinutes is < 5 or > 1440)
        {
            failures.Add(AccessTokenMinutesMessage);
        }

        // An SSRF guard switched off: never on a real instance, which runs as Production unless told otherwise.
        if (options.OAuth.AllowLoopbackClients && environment?.IsProduction() == true)
        {
            failures.Add(LoopbackClientsMessage);
        }

        if (!ModelFiles.Catalogue.ContainsKey(options.Search.Model))
        {
            failures.Add($"Kumbu:Search:Model must be one of: {string.Join(", ", ModelFiles.Catalogue.Keys.Order())}");
        }

        // Configured providers are checked even while the Ollama mode sets them aside, so that a mistake surfaces now
        // and not when Ollama is switched off.
        foreach (var (providerName, provider) in options.Embeddings.Providers) failures.AddRange(ProviderFailures(providerName, provider));

        var embeddings = options.Embeddings;
        if (embeddings.Ollama.On)
        {
            failures.AddRange(OllamaFailures(embeddings.Ollama));
            if (embeddings.Providers.ContainsKey(OllamaOptions.Name))
            {
                failures.Add($"Kumbu:Embeddings:Providers:{OllamaOptions.Name}: '{OllamaOptions.Name}' is the name of the Ollama provider (KUMBU_OLLAMA_URL)");
            }
        }

        if (embeddings.Default != EmbeddingProviders.Internal && !(embeddings.Ollama.On && embeddings.Default == OllamaOptions.Name)
            && !embeddings.Providers.ContainsKey(embeddings.Default))
        {
            var names = embeddings.Providers.Count == 0 ? "there are none" : string.Join(", ", embeddings.Providers.Keys.Order(StringComparer.Ordinal));
            failures.Add($"Kumbu:Embeddings:Default (KUMBU_EMBEDDINGS_DEFAULT) must be '{EmbeddingProviders.Internal}' or the name of a provider under Kumbu:Embeddings:Providers ({names})");
        }

        if (options.Metrics.Enabled && !IsUsableMetricsUrl(options.Metrics.Url))
        {
            failures.Add(MetricsUrlMessage);
        }

        if (options.Pdf.Url != ""
            && !(Uri.TryCreate(options.Pdf.Url, UriKind.Absolute, out var pdf) && pdf.Scheme is "http" or "https" && pdf.Host != "" && pdf.UserInfo == ""))
        {
            failures.Add(PdfUrlMessage);
        }

        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }

    // The port must be written out (0 is allowed, for tests): Uri.Port would fill in 80 for a bare http URL.
    private static bool IsUsableMetricsUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == "http" && uri.Host != ""
        && !uri.IsDefaultPort && uri.AbsolutePath == "/" && uri.Query == "" && uri.Fragment == "" && uri.UserInfo == "";

    /// <summary>
    /// What is wrong with an external embedding provider's settings. Fails closed: a provider that would send notes
    /// over plain HTTP to another machine, or without its key, keeps the server from starting rather than being
    /// skipped quietly, so the admin learns of it before an owner picks it.
    /// </summary>
    public static IEnumerable<string> ProviderFailures(string name, EmbeddingProviderOptions provider)
    {
        var key = $"Kumbu:Embeddings:Providers:{name}";
        if (!ProviderName().IsMatch(name))
        {
            yield return $"{key}: a provider's name has 1 to 32 lowercase letters, digits and '-'";
            yield break;
        }

        if (name == EmbeddingProviders.Internal) yield return $"{key}: '{EmbeddingProviders.Internal}' is the internal model's name (Kumbu:Search:Model)";
        if (name == Byok.Provider) yield return $"{key}: '{Byok.Provider}' is the name of the provider for people's own keys (Kumbu:Embeddings:Byok)";

        if (provider.Driver == EmbeddingDrivers.Onnx)
        {
            yield return $"{key}:Driver: the onnx driver runs the internal model only (Kumbu:Search:Model)";
        }
        else if (!EmbeddingDrivers.External.Contains(provider.Driver))
        {
            yield return $"{key}:Driver must be one of: {string.Join(", ", EmbeddingDrivers.External.Order())}";
        }

        var loopback = false;
        if (!Uri.TryCreate(provider.BaseUrl, UriKind.Absolute, out var url) || url.Scheme is not ("https" or "http")
            || url.UserInfo != "" || url.Query != "" || url.Fragment != "")
        {
            yield return $"{key}:BaseUrl must be an absolute https URL without query or credentials, e.g. https://api.example.org/v1";
        }
        else
        {
            loopback = url.IsLoopback;
            if (url.Scheme == "http" && !loopback)
            {
                yield return $"{key}:BaseUrl must use https: notes would cross the network in plain text (http only for a provider on this machine)";
            }
        }

        if (string.IsNullOrWhiteSpace(provider.Model)) yield return $"{key}:Model must be set";

        if (provider.ApiKeyFile is null)
        {
            if (!loopback) yield return $"{key}:ApiKeyFile must name a file holding the API key";
        }
        else if (FileProblem(() => EmbeddingProviderOptions.ReadKey(provider.ApiKeyFile)) is { } problem)
        {
            // The path is the admin's own setting; what the file holds is never repeated.
            yield return $"{key}:ApiKeyFile {provider.ApiKeyFile} {problem}";
        }

        if (provider.Dimensions is <= 0) yield return $"{key}:Dimensions must be more than 0";
        if (provider.MaxBatch is < 1 or > 2048) yield return $"{key}:MaxBatch must be 1 to 2048";
        if (provider.TimeoutSeconds is < 1 or > 600) yield return $"{key}:TimeoutSeconds must be 1 to 600";
    }

    /// <summary>What is wrong with the Ollama settings. Plain http to another machine is the operator's choice (Program.cs
    /// warns of it), but a token never goes that way.</summary>
    public static IEnumerable<string> OllamaFailures(OllamaOptions ollama)
    {
        var key = "Kumbu:Embeddings:Ollama";
        if (!IsUsableOllamaUrl(ollama.Url.Trim()))
        {
            yield return $"{key}:Url (KUMBU_OLLAMA_URL) must be an absolute http or https URL without credentials, query or path, e.g. http://ollama:11434";
        }

        if (!OllamaOptions.Models.Contains(ollama.Model))
        {
            yield return $"{key}:Model (KUMBU_OLLAMA_MODEL) must be one of: {string.Join(", ", OllamaOptions.Models)}";
        }

        if (ollama.KeepAlive < TimeSpan.Zero) yield return $"{key}:KeepAlive (KUMBU_OLLAMA_KEEP_ALIVE) must be 00:00:00 or more";

        if (ollama.Token is { } tokenFile)
        {
            if (!ollama.Encrypted)
            {
                yield return $"{key}:TokenFile (KUMBU_OLLAMA_TOKEN_FILE) needs an https URL: the token would cross the network in plain text";
            }
            else if (FileProblem(() => EmbeddingProviderOptions.ReadKey(tokenFile)) is { } problem)
            {
                yield return $"{key}:TokenFile {tokenFile} {problem}";
            }
        }
    }

    private static bool IsUsableOllamaUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" && uri.Host != ""
        && uri.UserInfo == "" && uri.Query == "" && uri.Fragment == "" && uri.AbsolutePath is "/" or "/v1" or "/v1/";

    /// <summary>What is wrong with a file holding a secret, as <paramref name="read"/> reads it: null if it holds one.</summary>
    private static string? FileProblem(Func<string?> read)
    {
        try
        {
            return read() is null ? "is empty" : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return "can't be read";
        }
    }

    [System.Text.RegularExpressions.GeneratedRegex("^[a-z0-9][a-z0-9-]{0,31}$")]
    private static partial System.Text.RegularExpressions.Regex ProviderName();
}
