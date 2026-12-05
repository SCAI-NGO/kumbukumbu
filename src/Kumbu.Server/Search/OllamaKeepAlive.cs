// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Search;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Search;

/// <summary>
/// Keeps the model of the operator's Ollama loaded (<see cref="OllamaOptions.KeepAlive"/>): Ollama unloads an idle model
/// after five minutes, loading it again takes longer than a search waits, and a search that fails pauses searches for
/// a minute. After a quiet interval it embeds one fixed text, never note text, and discards the vectors. The interval
/// counts from the last request to Ollama, its own included, so it only fills quiet stretches.
/// </summary>
public sealed class OllamaKeepAlive(EmbeddingProviders providers, IOptions<KumbuOptions> options, TimeProvider time, ILogger<OllamaKeepAlive> log)
    : BackgroundService
{
    private long _last;

    /// <summary>When the loop next looks; null while it isn't waiting (tests wait for it).</summary>
    internal DateTimeOffset? WaitingUntil { get; private set; }

    /// <summary>Records a request to Ollama, which postpones the keep-alive.</summary>
    internal void Touched() => Interlocked.Exchange(ref _last, time.GetUtcNow().UtcTicks);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var ollama = options.Value.Embeddings.Ollama;
        if (!ollama.On || ollama.KeepAlive <= TimeSpan.Zero) return;
        if (providers.Get(OllamaOptions.Name)?.Driver is not Driver driver) return;
        driver.OnEmbed = Touched;
        Touched();
        while (true)
        {
            var due = new DateTimeOffset(Interlocked.Read(ref _last), TimeSpan.Zero) + ollama.KeepAlive;
            WaitingUntil = due;
            var wait = due - time.GetUtcNow();
            if (wait > TimeSpan.Zero) await Task.Delay(wait, time, stoppingToken);
            WaitingUntil = null;
            // A request in between moved the time on: wait for the rest.
            if (new DateTimeOffset(Interlocked.Read(ref _last), TimeSpan.Zero) + ollama.KeepAlive > time.GetUtcNow()) continue;
            try
            {
                // Through the decorator, so this request counts as the last one too, failed or not.
                await driver.EmbedAsync(["keep-alive"], query: false, stoppingToken);
            }
            // Every failure, not only EmbeddingUnavailableException: the driver lets others through (an answer it can't
            // read), and one escaping here would stop the host. The message names no note text: the request has none.
            catch (Exception e) when (e is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
            {
                log.LogWarning("The keep-alive request to Ollama failed ({Error}); the next one follows in {Interval}", e.Message, ollama.KeepAlive);
            }
        }
    }

    /// <summary>The Ollama provider's driver, as <see cref="EmbeddingProviders.FromOptions"/> wraps it in the Ollama mode:
    /// tells the keep-alive of every request, search and index alike, and forwards everything.</summary>
    public sealed class Driver(IEmbeddingDriver inner) : IEmbeddingDriver
    {
        /// <summary>Set by the keep-alive once it runs.</summary>
        internal Action? OnEmbed { get; set; }

        public SemanticState State => inner.State;

        public string ModelKey => inner.ModelKey;

        public int Dimensions => inner.Dimensions;

        public int MaxBatch => inner.MaxBatch;

        public string? Reason => inner.Reason;

        public Task WhenReadyAsync(CancellationToken ct) => inner.WhenReadyAsync(ct);

        public Task<float[][]> EmbedAsync(IReadOnlyList<string> texts, bool query, CancellationToken ct)
        {
            OnEmbed?.Invoke();
            return inner.EmbedAsync(texts, query, ct);
        }
    }
}
