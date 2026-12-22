// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Search;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Search;

/// <summary>
/// One way of turning text into vectors whose dot product measures closeness of meaning: a protocol (the ONNX model
/// in process, an OpenAI-compatible HTTP API) bound to one model. Adding a provider that speaks a known protocol is
/// configuration (<see cref="EmbeddingProviders"/>); adding a protocol is a driver class (<see cref="EmbeddingDrivers"/>).
/// </summary>
public interface IEmbeddingDriver
{
    /// <summary>Whether a search query can be embedded now; the index asks <see cref="WhenReadyAsync"/> instead.</summary>
    SemanticState State { get; }

    /// <summary>Whether the index can embed now: a search that failed doesn't hold it up.</summary>
    SemanticState IndexState => State;

    /// <summary>
    /// Stable key of the model, stored with every sealed embedding it made (<c>arctic-m</c>, <c>tensorx:qwen/qwen3-embedding-8b@1024</c>).
    /// Vectors of different keys don't compare: a vault whose embeddings carry another key is embedded again.
    /// </summary>
    string ModelKey { get; }

    /// <summary>The length of its vectors; 0 while a remote model hasn't answered yet and none was configured.</summary>
    int Dimensions { get; }

    /// <summary>The most texts one <see cref="EmbedAsync"/> may be given.</summary>
    int MaxBatch { get; }

    /// <summary>Why <see cref="State"/> isn't Ready, as a sentence for the user.</summary>
    string? Reason { get; }

    /// <summary>Completes when the driver can embed (the model is loaded, a provider's pause after a failure is
    /// over); never, if it is off.</summary>
    Task WhenReadyAsync(CancellationToken ct);

    /// <summary>Unit vectors, one per text. <paramref name="query"/> marks a search query, which a model may embed with
    /// its query prompt; notes are embedded as they are. Throws <see cref="EmbeddingUnavailableException"/> when the
    /// texts can't be embedded now.</summary>
    Task<float[][]> EmbedAsync(IReadOnlyList<string> texts, bool query, CancellationToken ct);

    /// <summary>As <see cref="EmbedAsync"/>, with the tokens the call cost; 0 for a driver that pays none (the internal
    /// model).</summary>
    async Task<Embedded> EmbedCountedAsync(IReadOnlyList<string> texts, bool query, CancellationToken ct) =>
        new(await EmbedAsync(texts, query, ct), 0);
}

/// <summary>The vectors of one call and the tokens the provider reported for it (or an estimate where it reported none).</summary>
public sealed record Embedded(float[][] Vectors, long Tokens);

/// <summary>
/// Embedding failed. The message is safe to show and to log: it names the provider and what went wrong, never a
/// text. <paramref name="ProviderDown"/>: the provider itself failed (unreachable, overloaded, the key refused), so
/// the texts are tried again once it is back; false when it refused these texts only.
/// </summary>
public sealed class EmbeddingUnavailableException(string message, bool providerDown) : Exception(message)
{
    public bool ProviderDown { get; } = providerDown;

    /// <summary>The provider didn't answer in time: a query with meaning tries once more (embeddable properties design §4).</summary>
    public bool TimedOut { get; init; }
}

/// <summary>An embedding provider of this instance, as the admin configured it and the vault owner picks it.</summary>
/// <param name="Name">How vaults refer to it: <see cref="EmbeddingProviders.Internal"/> or the configured name.</param>
/// <param name="Description">What the owner should know before sending notes there (e.g. "EU, zero data retention").</param>
/// <param name="Encrypted">Whether the text of notes travels encrypted, or not at all: false only for the operator's
/// Ollama over plain http to another machine (<see cref="OllamaOptions.Encrypted"/>).</param>
/// <param name="Charged">A server key of the page, not the admin's Ollama: the tokens it spends are counted.</param>
public sealed record EmbeddingProvider(string Name, string Label, string? Description, IEmbeddingDriver Driver, bool Encrypted = true, bool Charged = false)
{
    public bool External => Name != EmbeddingProviders.Internal;
}

/// <summary>
/// The embedding providers of this instance: the internal model (<c>Kumbu:Search:Model</c>, always there, the default of
/// every vault unless the admin sets <c>Kumbu:Embeddings:Default</c>) and the external ones under
/// <c>Kumbu:Embeddings:Providers</c>, or, in the Ollama mode, the operator's Ollama alone. Per instance, so the admin
/// decides where notes may go; each vault's owner then chooses one of them (accounts are per instance too).
/// </summary>
public sealed class EmbeddingProviders
{
    public const string Internal = "internal";

    private readonly Dictionary<string, EmbeddingProvider> _byName;

    private readonly ByokDrivers? _byok;

    // Unlocked only (FromPage): the page's settings and the drivers of its connections; null while .env locks them.
    private EmbeddingsAccess? _page;
    private PageEmbeddingDrivers? _pageDrivers;

    public EmbeddingProviders(IEnumerable<EmbeddingProvider> providers, ByokDrivers? byok = null)
    {
        _byok = byok;
        All = [.. providers];
        _byName = All.ToDictionary(p => p.Name, StringComparer.Ordinal);
        if (!_byName.ContainsKey(Internal)) throw new ArgumentException("The internal provider is missing", nameof(providers));
    }

    /// <summary>The internal driver alone, or with external ones (tests).</summary>
    public static EmbeddingProviders Of(IEmbeddingDriver internalDriver, params EmbeddingProvider[] external) => Of(internalDriver, null, external);

    /// <summary>As above, with the drivers of people's own keys when the instance offers BYOK.</summary>
    public static EmbeddingProviders Of(IEmbeddingDriver internalDriver, ByokDrivers? byok, params EmbeddingProvider[] external) =>
        new([new EmbeddingProvider(Internal, "On this server", null, internalDriver), .. external], byok);

    /// <summary>The internal driver and a driver for each offered provider (<see cref="EmbeddingsOptions.Offered"/>), so
    /// none for a provider the Ollama mode sets aside; the options were validated at startup. In the Ollama mode, its
    /// driver tells <see cref="OllamaKeepAlive"/> of every request.</summary>
    public static EmbeddingProviders FromOptions(IEmbeddingDriver internalDriver, KumbuOptions options, IHttpClientFactory http, ILoggerFactory logs, ByokDrivers? byok = null)
    {
        var ollama = options.Embeddings.Ollama.On;
        return Of(internalDriver, options.Embeddings.ByokOffered ? byok : null, [.. options.Embeddings.Offered
            .OrderBy(p => p.Key, StringComparer.Ordinal)
            .Select(p =>
            {
                var driver = EmbeddingDrivers.Create(p.Key, p.Value, http, logs);
                var isOllama = ollama && p.Key == OllamaOptions.Name;
                return new EmbeddingProvider(
                    p.Key, p.Value.Label ?? p.Key, p.Value.Description, isOllama ? new OllamaKeepAlive.Driver(driver) : driver,
                    !isOllama || options.Embeddings.Ollama.Encrypted);
            })]);
    }

    /// <summary>
    /// Unlocked (no embeddings variable in <c>.env</c>): the internal model, and the page's connections as its snapshot
    /// has them (<see cref="EmbeddingsAccess.Current"/>, the providers admin design §2.5). <see cref="All"/> is the
    /// internal provider alone; people's own TensorX keys run on <paramref name="byok"/> while a TensorX row allows them.
    /// </summary>
    public static EmbeddingProviders FromPage(IEmbeddingDriver internalDriver, EmbeddingsAccess page, PageEmbeddingDrivers drivers, ByokDrivers byok)
    {
        var providers = Of(internalDriver, byok);
        (providers._page, providers._pageDrivers) = (page, drivers);
        return providers;
    }

    /// <summary>The page's search-by-meaning settings while they decide (<see cref="FromPage"/>); null while <c>.env</c>
    /// locks them, when every endpoint behaves as before the page.</summary>
    public EmbeddingsAccess? Page => _page;

    /// <summary>The drivers of people's own keys; null when the instance doesn't offer BYOK: locked, without
    /// <c>KUMBU_EMBEDDINGS_BYOK</c>; unlocked, while no TensorX row allows own keys (as last read).</summary>
    public ByokDrivers? Byok => _page is null || _page.Current.OwnKeys ? _byok : null;

    /// <summary>Unlocked, as <see cref="Byok"/> by <paramref name="page"/>, read for the request.</summary>
    public ByokDrivers? ByokOn(EmbeddingsPage page) => page.OwnKeys ? _byok : null;

    /// <summary>
    /// The provider that embeds <paramref name="vault"/> now: the one its meta names, or, for a vault on
    /// <see cref="Search.Byok.Provider"/>, one named by its route (<see cref="ByokDrivers.Route"/>) with the driver of the
    /// owner's key; the internal one for a vault known to be discreet, whose text stays on this server whatever its meta
    /// says: on her own key, and while the page decides, on any provider or a default of the admin's (the operator's
    /// Ollama of <c>.env</c> stays open to it, ADR 0076). Null for a provider that isn't configured (any more), or a BYOK vault the instance can't embed.
    /// <para>
    /// Unlocked, a vault named by a provider type runs on the connection that serves its owner
    /// (<see cref="EmbeddingsPage.For"/>), with the driver of the name it stored (<see cref="UnlockedVault.EmbeddingAlias"/>),
    /// so its vectors keep their model key; null while none serves her: it is found by words, its vectors kept, and never
    /// put on the internal model for it. Null too for a vault whose settings couldn't be read at its unlock.
    /// </para>
    /// </summary>
    public EmbeddingProvider? Resolve(UnlockedVault vault)
    {
        if (vault.Discreet && (_page is not null || vault.EmbeddingProvider == Search.Byok.Provider)) return InternalProvider;
        if (_page is not null && vault.EmbeddingsUnread) return null;
        if (vault.EmbeddingProvider != Search.Byok.Provider)
        {
            if (_page is null || vault.EmbeddingProvider == Internal) return Get(vault.EmbeddingProvider);
            return OnPage(_page.Current, vault);
        }

        if (Byok is not { } byok || vault.EmbeddingKey is not { } key) return null;
        return new EmbeddingProvider(ByokDrivers.Route(key), Search.Byok.Preset.Label!, Search.Byok.Preset.Description, byok.For(key));
    }

    private EmbeddingProvider? OnPage(EmbeddingsPage page, UnlockedVault vault) =>
        page.For(vault.EmbeddingProvider, vault.Owner) is { } c ? OnPage(c, PageEmbeddingDrivers.Route(c, vault.EmbeddingAlias), vault.EmbeddingAlias) : null;

    private EmbeddingProvider? OnPage(EmbeddingConnection c, string name, string? alias)
    {
        // Null for a connection the page stopped serving with since the snapshot was taken.
        if (_pageDrivers!.For(c, alias) is not { } driver) return null;
        var preset = EmbeddingPresets.For(c);
        // Only the admin's Ollama address can be plain http to another machine; the types' own addresses are https.
        var encrypted = !c.Type.Endpoint || new OllamaOptions { Url = c.Connection.Endpoint ?? "" }.Encrypted;
        // The admin's own Ollama costs no tokens: only TensorX's and Mistral's server keys count, as for AI actions.
        return new EmbeddingProvider(name, c.Connection.Label, preset.Description, driver, encrypted, Charged: !c.Type.Endpoint);
    }

    /// <summary>Unlocked: what <paramref name="owner"/> may put a vault on besides the internal model, one provider per type
    /// that serves her on <paramref name="page"/> (<see cref="EmbeddingsPage.ServingFor"/>), named by its type as a vault
    /// names it, with the label of the connection that would embed it. Empty while <c>.env</c> locks semantic search.</summary>
    public IReadOnlyList<EmbeddingProvider> OfferedOn(EmbeddingsPage page, string? owner) =>
        _pageDrivers is null ? [] : [.. page.ServingFor(owner).Select(c => OnPage(c, c.Type.Id, null)).OfType<EmbeddingProvider>()];

    /// <summary>Whether a vault may name <paramref name="name"/> now: locked, a configured provider or offered own keys;
    /// unlocked, what <paramref name="page"/> (read for the request), else the page as last read, offers
    /// (<see cref="EmbeddingsPage.Offers"/>).</summary>
    public bool Known(string name, EmbeddingsPage? page = null) =>
        _page is null ? Get(name) is not null || (name == Search.Byok.Provider && Byok is not null) : (page ?? _page.Current).Offers(name);

    /// <summary>What the index queues and the search groups <paramref name="vault"/> by: one queue and one query per
    /// provider, and per key for BYOK. A vault whose settings weren't read at its unlock goes apart, with its own reason,
    /// never beside the vaults its name would otherwise group it with.</summary>
    public string RouteOf(UnlockedVault vault) =>
        Resolve(vault)?.Name ?? (vault.EmbeddingsUnread && _page is not null ? "unread#" + vault.EmbeddingProvider : vault.EmbeddingProvider);

    /// <summary>Internal first, then the external ones by name.</summary>
    public IReadOnlyList<EmbeddingProvider> All { get; }

    public EmbeddingProvider InternalProvider => _byName[Internal];

    /// <summary>Null for a name that isn't configured (any more).</summary>
    public EmbeddingProvider? Get(string name) => _byName.GetValueOrDefault(name);
}

/// <summary>The protocols an external provider can speak, by the name its <c>Driver</c> setting gives.</summary>
public static class EmbeddingDrivers
{
    /// <summary>The internal model's driver; not available for <c>Kumbu:Embeddings:Providers</c>.</summary>
    /// <remarks>
    /// Not in <see cref="Factories"/> on purpose: there is exactly one <see cref="OnnxEmbedder"/>, a hosted service that
    /// downloads, checks and loads the model at startup, configured by <c>Kumbu:Search</c> and registered in Program.cs.
    /// A second onnx provider would load a second model of 0.6 to 1.1 GB into the same process; until there is a reason
    /// for that, the validator refuses <c>onnx</c> as an external provider's driver.
    /// </remarks>
    public const string Onnx = "onnx";

    public const string OpenAiCompatible = "openai-compatible";

    private static readonly Dictionary<string, Func<string, EmbeddingProviderOptions, IHttpClientFactory, ILoggerFactory, IEmbeddingDriver>> Factories =
        new(StringComparer.Ordinal)
        {
            [OpenAiCompatible] = (name, o, http, logs) => new OpenAiCompatibleDriver(
                name, o, EmbeddingProviderOptions.ReadKey(o.ApiKeyFile),
                () => http.CreateClient(HttpClientName(name)), logs.CreateLogger<OpenAiCompatibleDriver>()),
        };

    public static IReadOnlyCollection<string> External => Factories.Keys;

    /// <summary>Each provider has an HTTP client of its own (tests give it a fake handler under this name).</summary>
    public static string HttpClientName(string provider) => $"embeddings:{provider}";

    public static IEmbeddingDriver Create(string name, EmbeddingProviderOptions options, IHttpClientFactory http, ILoggerFactory logs) =>
        Factories[options.Driver](name, options, http, logs);
}
