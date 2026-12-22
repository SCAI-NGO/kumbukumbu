// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Search;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Search;

/// <summary>
/// Keeps the model of the operator's Ollama loaded (<see cref="OllamaOptions.KeepAlive"/>): Ollama unloads an idle model
/// after five minutes, loading it again takes longer than a search waits, and a search that fails pauses searches for
/// a minute. After a quiet interval it embeds one fixed text, never note text, and discards the vectors. The interval
/// counts from the last request to Ollama, its own included, so it only fills quiet stretches.
/// <para>
/// While <c>.env</c> locks semantic search, that is the Ollama mode's one provider, as before the page. Otherwise it is
/// each Ollama connection of the page whose driver is kept (<see cref="PageEmbeddingDrivers.KeptAlive"/>), at the
/// connection's own interval: the loop looks every <see cref="Every"/>.
/// </para>
/// </summary>
public sealed class OllamaKeepAlive(
    EmbeddingProviders providers, IOptions<KumbuOptions> options, TimeProvider time, ILogger<OllamaKeepAlive> log, PageEmbeddingDrivers? page = null)
    : BackgroundService
{
    /// <summary>How often the page's loop looks at its drivers.</summary>
    public static readonly TimeSpan Every = TimeSpan.FromSeconds(30);

    /// <summary>When the loop next looks; null while it isn't waiting (tests wait for it).</summary>
    internal DateTimeOffset? WaitingUntil { get; private set; }

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        ProvidersAdminApi.Locked(options.Value)[Capabilities.Embeddings] is not null ? LockedAsync(stoppingToken)
        : page is not null ? PageAsync(page, stoppingToken)
        : Task.CompletedTask;

    private async Task LockedAsync(CancellationToken stoppingToken)
    {
        var ollama = options.Value.Embeddings.Ollama;
        if (!ollama.On || ollama.KeepAlive <= TimeSpan.Zero) return;
        if (providers.Get(OllamaOptions.Name)?.Driver is not Driver driver) return;
        driver.Time = time;
        driver.Touch();
        while (true)
        {
            var due = driver.LastRequest + ollama.KeepAlive;
            WaitingUntil = due;
            var wait = due - time.GetUtcNow();
            if (wait > TimeSpan.Zero) await Task.Delay(wait, time, stoppingToken);
            WaitingUntil = null;
            // A request in between moved the time on: wait for the rest.
            if (driver.LastRequest + ollama.KeepAlive > time.GetUtcNow()) continue;
            await KeepAliveAsync(driver, ollama.KeepAlive, stoppingToken);
        }
    }

    private async Task PageAsync(PageEmbeddingDrivers drivers, CancellationToken stoppingToken)
    {
        while (true)
        {
            WaitingUntil = time.GetUtcNow() + Every;
            await Task.Delay(Every, time, stoppingToken);
            WaitingUntil = null;
            // All at once: one Ollama that doesn't answer, retried with back-off, doesn't hold up the others.
            var now = time.GetUtcNow();
            await Task.WhenAll(drivers.KeptAlive.Where(k => k.Driver.LastRequest + k.Every <= now).Select(k => KeepAliveAsync(k.Driver, k.Every, stoppingToken)));
        }
    }

    private async Task KeepAliveAsync(Driver driver, TimeSpan every, CancellationToken stoppingToken)
    {
        try
        {
            // Through the decorator, so this request counts as the last one too, failed or not.
            await driver.EmbedAsync(["keep-alive"], query: false, stoppingToken);
        }
        // Every failure, not only EmbeddingUnavailableException: the driver lets others through (an answer it can't
        // read), and one escaping here would stop the host. The message names no note text: the request has none.
        catch (Exception e) when (e is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
        {
            log.LogWarning("The keep-alive request to Ollama failed ({Error}); the next one follows in {Interval}", e.Message, every);
        }
    }

    /// <summary>An Ollama driver, as <see cref="EmbeddingProviders.FromOptions"/> wraps it in the Ollama mode and
    /// <see cref="PageEmbeddingDrivers"/> each Ollama connection's: records when it last sent a request, search and index
    /// alike, and forwards everything.</summary>
    /// <param name="time">The clock its requests are recorded by; without one (the Ollama mode) the keep-alive sets it
    /// once it runs, and no request is recorded before.</param>
    public sealed class Driver(IEmbeddingDriver inner, TimeProvider? time = null) : IEmbeddingDriver
    {
        private long _last = time?.GetUtcNow().UtcTicks ?? 0;

        internal TimeProvider? Time { get; set; } = time;

        /// <summary>When it last sent a request; with a clock from the start, when it was made before the first.</summary>
        internal DateTimeOffset LastRequest => new(Interlocked.Read(ref _last), TimeSpan.Zero);

        internal void Touch()
        {
            if (Time is { } clock) Interlocked.Exchange(ref _last, clock.GetUtcNow().UtcTicks);
        }

        public SemanticState State => inner.State;

        public SemanticState IndexState => inner.IndexState;

        public string ModelKey => inner.ModelKey;

        public int Dimensions => inner.Dimensions;

        public int MaxBatch => inner.MaxBatch;

        public string? Reason => inner.Reason;

        public Task WhenReadyAsync(CancellationToken ct) => inner.WhenReadyAsync(ct);

        public Task<float[][]> EmbedAsync(IReadOnlyList<string> texts, bool query, CancellationToken ct)
        {
            Touch();
            return inner.EmbedAsync(texts, query, ct);
        }

        public Task<Embedded> EmbedCountedAsync(IReadOnlyList<string> texts, bool query, CancellationToken ct)
        {
            Touch();
            return inner.EmbedCountedAsync(texts, query, ct);
        }
    }
}
