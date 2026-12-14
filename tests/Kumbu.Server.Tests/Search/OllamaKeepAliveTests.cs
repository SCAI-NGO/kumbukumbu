// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Search;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Server.Tests.Search;

public sealed class OllamaKeepAliveTests : IAsyncDisposable
{
    private static readonly DateTimeOffset Start = new(2026, 12, 5, 9, 0, 0, TimeSpan.Zero);

    private readonly FakeTimeProvider _time = new(Start);
    private readonly FakeEmbedder _ollama = new(model: "ollama:8b", dimensions: 8);
    private readonly OllamaKeepAlive.Driver _driver;
    private readonly OllamaKeepAlive _keepAlive;
    private int _calls;

    public OllamaKeepAliveTests() : this(TimeSpan.FromMinutes(4)) { }

    private OllamaKeepAliveTests(TimeSpan interval)
    {
        _ollama.BeforeEmbed = _ =>
        {
            Interlocked.Increment(ref _calls);
            return Task.CompletedTask;
        };
        _driver = new OllamaKeepAlive.Driver(_ollama);
        var options = new KumbuOptions();
        options.Embeddings.Ollama.Url = "http://ollama:11434";
        options.Embeddings.Ollama.KeepAlive = interval;
        _keepAlive = new OllamaKeepAlive(
            EmbeddingProviders.Of(new FakeEmbedder(), new EmbeddingProvider(OllamaOptions.Name, "Ollama", null, _driver)),
            Options.Create(options), _time, NullLogger<OllamaKeepAlive>.Instance);
    }

    public async ValueTask DisposeAsync()
    {
        await _keepAlive.StopAsync(CancellationToken.None);
        _keepAlive.Dispose();
    }

    [Fact]
    public async Task Sends_one_request_after_a_quiet_interval()
    {
        await _keepAlive.StartAsync(TestContext.Current.CancellationToken);
        await WaitingUntil(4);

        _time.Advance(TimeSpan.FromMinutes(4));
        await WaitingUntil(8);

        Assert.Equal(new[] { ("keep-alive", false) }, _ollama.Seen);
    }

    [Fact]
    public async Task A_request_in_between_postpones_it()
    {
        await _keepAlive.StartAsync(TestContext.Current.CancellationToken);
        await WaitingUntil(4);

        _time.Advance(TimeSpan.FromMinutes(3));
        await _driver.EmbedAsync(["a note"], query: false, TestContext.Current.CancellationToken);
        _time.Advance(TimeSpan.FromMinutes(1));
        await WaitingUntil(7);
        Assert.Equal(new[] { ("a note", false) }, _ollama.Seen);

        _time.Advance(TimeSpan.FromMinutes(3));
        await WaitingUntil(11);
        Assert.Equal(new[] { ("a note", false), ("keep-alive", false) }, _ollama.Seen);
    }

    [Fact]
    public async Task Zero_switches_it_off()
    {
        await using var test = new OllamaKeepAliveTests(TimeSpan.Zero);
        await test._keepAlive.StartAsync(TestContext.Current.CancellationToken);
        await test._keepAlive.ExecuteTask!.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);

        test._time.Advance(TimeSpan.FromHours(1));

        Assert.Empty(test._ollama.Seen);
        Assert.Equal(0, test._calls);
    }

    [Fact]
    public async Task A_failure_waits_a_full_interval()
    {
        _ollama.Failure = new EmbeddingUnavailableException("Ollama isn't reachable", providerDown: true);
        await _keepAlive.StartAsync(TestContext.Current.CancellationToken);
        await WaitingUntil(4);

        _time.Advance(TimeSpan.FromMinutes(4));
        await WaitingUntil(8);
        Assert.Equal(1, _calls);

        _time.Advance(TimeSpan.FromMinutes(4) - TimeSpan.FromSeconds(1));
        Assert.Equal(1, _calls);

        _time.Advance(TimeSpan.FromSeconds(1));
        await WaitingUntil(12);
        Assert.Equal(2, _calls);
    }

    [Fact]
    public async Task Any_failure_keeps_it_running_and_waits_a_full_interval()
    {
        // As ReadFromJsonAsync throws for a 200 whose Content-Type names an unknown charset.
        _ollama.Failure = new InvalidOperationException("The character set provided in ContentType is invalid.");
        await _keepAlive.StartAsync(TestContext.Current.CancellationToken);
        await WaitingUntil(4);

        _time.Advance(TimeSpan.FromMinutes(4));
        await WaitingUntil(8);
        Assert.Equal(1, _calls);
        Assert.False(_keepAlive.ExecuteTask!.IsCompleted);

        _time.Advance(TimeSpan.FromMinutes(4));
        await WaitingUntil(12);
        Assert.Equal(2, _calls);
    }

    [Fact]
    public async Task Sends_nothing_with_the_mode_off()
    {
        var options = new KumbuOptions();
        options.Embeddings.Ollama.KeepAlive = TimeSpan.FromMinutes(4);
        using var keepAlive = new OllamaKeepAlive(
            EmbeddingProviders.Of(new FakeEmbedder(), new EmbeddingProvider(OllamaOptions.Name, "Ollama", null, _driver)),
            Options.Create(options), _time, NullLogger<OllamaKeepAlive>.Instance);
        await keepAlive.StartAsync(TestContext.Current.CancellationToken);
        await keepAlive.ExecuteTask!.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);

        _time.Advance(TimeSpan.FromHours(1));

        Assert.Null(keepAlive.WaitingUntil);
        Assert.Empty(_ollama.Seen);
        Assert.Equal(0, _calls);
    }

    [Fact]
    public async Task A_page_ollama_driver_is_kept_alive_when_quiet()
    {
        // Unlocked (no embeddings variable): the page's Ollama connections are kept alive, each at its own interval.
        var handler = new ByokDriversTests.TensorX();
        var drivers = new PageEmbeddingDrivers(new ByokDriversTests.Factory(handler), NullLoggerFactory.Instance, _time);
        var driver = drivers.For(PageEmbeddingDriversTests.Connection("ollama", "ollama-token", configure: c => c.KeepAliveMinutes = 2))!;
        drivers.For(PageEmbeddingDriversTests.Connection("ollama", "ollama-token", id: "c_off", configure: c => c.KeepAliveMinutes = 0));
        Assert.Equal(TimeSpan.FromMinutes(2), Assert.Single(drivers.KeptAlive).Every);
        using var keepAlive = new OllamaKeepAlive(
            EmbeddingProviders.Of(new FakeEmbedder()), Options.Create(new KumbuOptions()), _time, NullLogger<OllamaKeepAlive>.Instance, drivers);
        await keepAlive.StartAsync(TestContext.Current.CancellationToken);

        // Looks every 30 seconds (the time it waits until is 30 s ahead); quiet for 90 seconds is not yet 2 minutes.
        await WaitingUntil(keepAlive, TimeSpan.FromSeconds(30));
        for (var seconds = 60; seconds <= 120; seconds += 30)
        {
            _time.Advance(TimeSpan.FromSeconds(30));
            await WaitingUntil(keepAlive, TimeSpan.FromSeconds(seconds));
        }

        Assert.Empty(handler.Keys);

        _time.Advance(TimeSpan.FromSeconds(30));
        await WaitingUntil(keepAlive, TimeSpan.FromSeconds(150));
        Assert.Single(handler.Keys);

        // The keep-alive went at 120 s. A request in between postpones the next one: at 120 s too, so none before 240 s.
        await driver.EmbedAsync(["a note"], query: false, TestContext.Current.CancellationToken);
        for (var seconds = 180; seconds <= 240; seconds += 30)
        {
            _time.Advance(TimeSpan.FromSeconds(30));
            await WaitingUntil(keepAlive, TimeSpan.FromSeconds(seconds));
        }

        Assert.Equal(2, handler.Keys.Count);

        _time.Advance(TimeSpan.FromSeconds(30));
        await WaitingUntil(keepAlive, TimeSpan.FromSeconds(270));
        Assert.Equal(3, handler.Keys.Count);

        // The connection is deleted or switched off: once the page drops it, it is no longer kept alive.
        drivers.Retain(PageEmbeddingDriversTests.Page());
        Assert.Empty(drivers.KeptAlive);
        for (var seconds = 300; seconds <= 450; seconds += 30)
        {
            _time.Advance(TimeSpan.FromSeconds(30));
            await WaitingUntil(keepAlive, TimeSpan.FromSeconds(seconds));
        }

        Assert.Equal(3, handler.Keys.Count);

        await keepAlive.StopAsync(TestContext.Current.CancellationToken);
    }

    private static async Task WaitingUntil(OllamaKeepAlive keepAlive, TimeSpan after)
    {
        var due = Start + after;
        for (var i = 0; i < 1000 && keepAlive.WaitingUntil != due; i++) await Task.Delay(10, TestContext.Current.CancellationToken);
        Assert.Equal(due, keepAlive.WaitingUntil);
    }

    /// <summary>Until the loop waits for <paramref name="minutes"/> after the start: by then it has done all it does
    /// before, so what it sent can be checked.</summary>
    private async Task WaitingUntil(int minutes)
    {
        var due = Start + TimeSpan.FromMinutes(minutes);
        for (var i = 0; i < 1000 && _keepAlive.WaitingUntil != due; i++) await Task.Delay(10, TestContext.Current.CancellationToken);
        Assert.Equal(due, _keepAlive.WaitingUntil);
    }
}
