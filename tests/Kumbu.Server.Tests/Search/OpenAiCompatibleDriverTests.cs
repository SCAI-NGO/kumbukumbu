// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Search;
using Kumbu.Server.Search;
using Microsoft.Extensions.Logging;

namespace Kumbu.Server.Tests.Search;

/// <summary>The openai-compatible driver against a fake HTTP handler: the request, retries, pauses, and what must never
/// reach a log or an error message (the key, the texts).</summary>
public sealed class OpenAiCompatibleDriverTests
{
    private const string Key = "sk-test-0123456789-secret";
    private const string Secret = "Geheimprojekt Übernahme Acme";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>Answers each request with the next of <paramref name="answers"/>, the last one again when they run out.</summary>
    private sealed class FakeHandler(params Func<HttpRequestMessage, Task<HttpResponseMessage>>[] answers) : HttpMessageHandler
    {
        public List<(HttpRequestMessage Request, JsonNode Body)> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!;
            int n;
            lock (Requests)
            {
                Requests.Add((request, body));
                n = Requests.Count;
            }

            return await answers[Math.Min(n - 1, answers.Length - 1)](request);
        }
    }

    private sealed class HangingOnceHandler : HttpMessageHandler
    {
        public int Requests { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (++Requests == 1) await Task.Delay(Timeout.Infinite, ct);
            return await Vectors()(request);
        }
    }

    private static Func<HttpRequestMessage, Task<HttpResponseMessage>> Vectors(int dimensions = 3) => async request =>
    {
        var body = JsonNode.Parse(await request.Content!.ReadAsStringAsync())!;
        var count = body["input"]!.AsArray().Count;
        // In reverse order, as a provider may: the driver must sort by index.
        var data = Enumerable.Range(0, count).Reverse()
            .Select(i => new JsonObject { ["index"] = i, ["embedding"] = new JsonArray([.. Enumerable.Range(0, dimensions).Select(d => (JsonNode)(d == i % dimensions ? 2.0 : 0.0))]) });
        return Json(HttpStatusCode.OK, new JsonObject { ["data"] = new JsonArray([.. data]), ["model"] = "m" }.ToJsonString());
    };

    private static Func<HttpRequestMessage, Task<HttpResponseMessage>> Status(HttpStatusCode status, TimeSpan? retryAfter = null) => _ =>
    {
        // The body quotes the input, as some providers' errors do: it must not get anywhere.
        var response = Json(status, $"{{\"error\":\"bad input: {Secret}\"}}");
        if (retryAfter is { } wait) response.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(wait);
        return Task.FromResult(response);
    };

    private static HttpResponseMessage Json(HttpStatusCode status, string json) =>
        new(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 10, 25, 22, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed record Rig(OpenAiCompatibleDriver Driver, FakeHandler Handler, List<TimeSpan> Delays, CapturedLog Log, Clock Clock);

    private static Rig Make(FakeHandler handler, Action<EmbeddingProviderOptions>? configure = null, string? key = Key)
    {
        var options = new EmbeddingProviderOptions
        {
            Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.example.org/v1/", Model = "qwen/qwen3-embedding-8b", Label = "Example",
        };
        configure?.Invoke(options);
        var delays = new List<TimeSpan>();
        var log = new CapturedLog();
        var clock = new Clock();
        var driver = new OpenAiCompatibleDriver(
            "example", options, key, () => new HttpClient(handler, disposeHandler: false), log.CreateLogger("driver"), clock,
            (delay, _) =>
            {
                delays.Add(delay);
                clock.Now += delay;
                return Task.CompletedTask;
            });
        return new Rig(driver, handler, delays, log, clock);
    }

    [Fact]
    public async Task Sends_the_model_the_texts_and_the_key_and_returns_unit_vectors_in_order()
    {
        var rig = Make(new FakeHandler(Vectors()), o => o.Dimensions = 3);

        var vectors = await rig.Driver.EmbedAsync(["a", "b", "c"], query: false, Ct);

        var (request, body) = Assert.Single(rig.Handler.Requests);
        Assert.Equal((HttpMethod.Post, "https://api.example.org/v1/embeddings"), (request.Method, request.RequestUri!.ToString()));
        Assert.Equal(("Bearer", Key), (request.Headers.Authorization!.Scheme, request.Headers.Authorization.Parameter));
        Assert.Equal("qwen/qwen3-embedding-8b", body["model"]!.GetValue<string>());
        Assert.Equal(["a", "b", "c"], body["input"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Equal(3, body["dimensions"]!.GetValue<int>());
        Assert.Equal([[1f, 0, 0], [0, 1f, 0], [0, 0, 1f]], vectors);
        Assert.Equal(("example:qwen/qwen3-embedding-8b@3", 3), (rig.Driver.ModelKey, rig.Driver.Dimensions));
    }

    [Fact]
    public async Task Without_dimensions_none_are_asked_for_and_the_first_answer_sets_them()
    {
        var rig = Make(new FakeHandler(Vectors(4)), key: null);
        Assert.Equal(0, rig.Driver.Dimensions);

        await rig.Driver.EmbedAsync(["a"], query: false, Ct);

        var (request, body) = Assert.Single(rig.Handler.Requests);
        Assert.Null(body["dimensions"]);
        Assert.Null(request.Headers.Authorization);
        Assert.Equal(("example:qwen/qwen3-embedding-8b", 4), (rig.Driver.ModelKey, rig.Driver.Dimensions));
    }

    [Fact]
    public async Task A_query_gets_the_query_prompt_and_a_note_does_not()
    {
        var rig = Make(new FakeHandler(Vectors()), o => o.QueryPrompt = "Instruct: find notes\nQuery: ");

        await rig.Driver.EmbedAsync(["cats"], query: true, Ct);
        await rig.Driver.EmbedAsync(["cats"], query: false, Ct);

        Assert.Equal(["Instruct: find notes\nQuery: cats", "cats"], rig.Handler.Requests.Select(r => r.Body["input"]![0]!.GetValue<string>()));
    }

    [Fact]
    public async Task Rate_limits_and_server_errors_are_retried_with_backoff_honouring_retry_after()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.TooManyRequests, TimeSpan.FromSeconds(7)), Status(HttpStatusCode.ServiceUnavailable), Vectors()));

        var vectors = await rig.Driver.EmbedAsync(["a"], query: false, Ct);

        Assert.Single(vectors);
        Assert.Equal(3, rig.Handler.Requests.Count);
        Assert.Equal(TimeSpan.FromSeconds(7), rig.Delays[0]);
        // The second wait is the backoff of attempt 2: 2 s ± 25 %.
        Assert.InRange(rig.Delays[1].TotalSeconds, 1.5, 2.5);
        Assert.Equal(SemanticState.Ready, rig.Driver.State);
    }

    [Fact]
    public async Task A_provider_that_keeps_failing_pauses_and_says_why()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.BadGateway)));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: false, Ct));

        Assert.True(e.ProviderDown);
        Assert.Equal(OpenAiCompatibleDriver.Retries + 1, rig.Handler.Requests.Count);
        Assert.All(rig.Delays, d => Assert.True(d <= TimeSpan.FromSeconds(16)));
        Assert.Equal(SemanticState.Off, rig.Driver.State);
        Assert.Contains("the embedding provider Example answered 502 Bad Gateway", rig.Driver.Reason);

        // Paused: a search says so at once, without asking the provider; after the pause it is asked again.
        await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: true, Ct));
        Assert.Equal(OpenAiCompatibleDriver.Retries + 1, rig.Handler.Requests.Count);
        await rig.Driver.WhenReadyAsync(Ct);
        Assert.Equal(SemanticState.Ready, rig.Driver.State);
    }

    [Fact]
    public async Task Failures_from_many_calls_at_once_leave_one_consistent_pause()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.Unauthorized)));

        var calls = Enumerable.Range(0, 32).Select(i => Task.Run(async () =>
        {
            try
            {
                await rig.Driver.EmbedAsync(["a"], query: false, Ct);
            }
            catch (EmbeddingUnavailableException)
            {
            }

            // State and reason are read together, while other calls write them.
            _ = (rig.Driver.State, rig.Driver.Reason);
        }));
        await Task.WhenAll(calls);

        Assert.Equal(SemanticState.Off, rig.Driver.State);
        Assert.StartsWith("the embedding provider Example answered 401 Unauthorized", rig.Driver.Reason);
    }

    [Fact]
    public async Task A_query_is_retried_once_only_so_a_search_does_not_hang()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.ServiceUnavailable)));

        await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: true, Ct));

        Assert.Equal(OpenAiCompatibleDriver.QueryRetries + 1, rig.Handler.Requests.Count);
        Assert.Equal([OpenAiCompatibleDriver.QueryRetryDelay], rig.Delays);
    }

    [Fact]
    public async Task A_failed_query_pauses_the_searches_but_not_the_indexing()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.ServiceUnavailable), Status(HttpStatusCode.ServiceUnavailable), Vectors()));

        await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["q"], query: true, Ct));
        var delays = rig.Delays.Count;

        // Searches answer "unavailable" at once for a minute; the index neither waits nor is refused.
        Assert.Equal(SemanticState.Off, rig.Driver.State);
        Assert.Equal(SemanticState.Ready, ((IEmbeddingDriver)rig.Driver).IndexState);
        await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["q"], query: true, Ct));
        await rig.Driver.WhenReadyAsync(Ct);
        Assert.Equal(delays, rig.Delays.Count);
        Assert.Single(await rig.Driver.EmbedAsync(["a note"], query: false, Ct));
        Assert.Equal(3, rig.Handler.Requests.Count);
    }

    [Fact]
    public async Task A_query_does_not_wait_out_a_long_retry_after_but_fails_at_once()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.TooManyRequests, TimeSpan.FromSeconds(7)), Vectors()));

        await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: true, Ct));

        Assert.Single(rig.Handler.Requests);
        Assert.Empty(rig.Delays);
    }

    [Fact]
    public async Task A_query_has_a_short_timeout_of_its_own_and_is_not_retried_after_it()
    {
        var hanging = new HangingOnceHandler();
        var rig = Make(new FakeHandler(Vectors()));
        var options = new EmbeddingProviderOptions { Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.example.org/v1", Model = "m", TimeoutSeconds = 30 };
        var driver = new OpenAiCompatibleDriver("example", options, Key, () => new HttpClient(hanging, disposeHandler: false), rig.Log.CreateLogger("driver"), rig.Clock, (_, _) => Task.CompletedTask);
        var watch = System.Diagnostics.Stopwatch.StartNew();

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => driver.EmbedAsync(["a"], query: true, Ct));

        Assert.Contains($"didn't answer within {OpenAiCompatibleDriver.QueryTimeout.TotalSeconds:0} s", e.Message);
        Assert.True(e.TimedOut);
        Assert.Equal(1, hanging.Requests);
        Assert.InRange(watch.Elapsed.TotalSeconds, 4, 15);
    }

    [Fact]
    public async Task A_refused_key_is_not_retried_and_pauses_the_provider()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.Unauthorized)));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: false, Ct));

        Assert.True(e.ProviderDown);
        Assert.Single(rig.Handler.Requests);
        Assert.Equal(SemanticState.Off, rig.Driver.State);
    }

    [Fact]
    public async Task Texts_the_provider_refuses_fail_alone_without_pausing_it()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.BadRequest), Vectors()));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: false, Ct));

        Assert.False(e.ProviderDown);
        Assert.Equal(SemanticState.Ready, rig.Driver.State);
        Assert.Single(await rig.Driver.EmbedAsync(["b"], query: false, Ct));
    }

    [Fact]
    public async Task No_answer_in_time_counts_as_a_failure_and_is_retried()
    {
        // The first attempt hangs until its own timeout (1 s) cancels it.
        var hanging = new HangingOnceHandler();
        var rig = Make(new FakeHandler(Vectors()), o => o.TimeoutSeconds = 1);
        rig = rig with { Driver = new OpenAiCompatibleDriver("example", new EmbeddingProviderOptions { Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.example.org/v1", Model = "m", TimeoutSeconds = 1 }, Key, () => new HttpClient(hanging, disposeHandler: false), rig.Log.CreateLogger("driver"), rig.Clock, (_, _) => Task.CompletedTask) };

        var vectors = await rig.Driver.EmbedAsync(["a"], query: false, Ct);

        Assert.Single(vectors);
        Assert.Equal(2, hanging.Requests);
        Assert.Contains(rig.Log.Lines, l => l.Contains("didn't answer within 1 s"));
    }

    [Theory]
    [InlineData("{\"data\":[]}")]
    [InlineData("{\"data\":[{\"index\":0,\"embedding\":[1,0]},{\"index\":0,\"embedding\":[1,0]}]}")]
    [InlineData("{\"data\":[{\"index\":0,\"embedding\":[1,0]},{\"index\":5,\"embedding\":[1,0]}]}")]
    [InlineData("{\"data\":[{\"index\":0,\"embedding\":[1,0]},{\"index\":1,\"embedding\":[1,0,0]}]}")]
    [InlineData("not json")]
    public async Task An_answer_that_does_not_fit_the_texts_is_a_failure(string answer)
    {
        var rig = Make(new FakeHandler(_ => Task.FromResult(Json(HttpStatusCode.OK, answer))));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a", "b"], query: false, Ct));

        Assert.True(e.ProviderDown);
    }

    [Fact]
    public async Task Vectors_of_another_length_than_configured_are_refused()
    {
        var rig = Make(new FakeHandler(Vectors(4)), o => o.Dimensions = 3);

        await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: false, Ct));
    }

    [Fact]
    public async Task Without_configured_dimensions_a_model_may_change_its_length_and_the_driver_says_so()
    {
        var rig = Make(new FakeHandler(Vectors(4), Vectors(3)));

        await rig.Driver.EmbedAsync(["a"], query: false, Ct);
        Assert.Equal(4, rig.Driver.Dimensions);
        Assert.Equal(3, (await rig.Driver.EmbedAsync(["a"], query: false, Ct))[0].Length);

        // The index compares stored vectors with this, and embeds those of the old length again.
        Assert.Equal(3, rig.Driver.Dimensions);
    }

    [Fact]
    public async Task More_texts_than_a_batch_holds_are_refused_before_anything_is_sent()
    {
        var rig = Make(new FakeHandler(Vectors()), o => o.MaxBatch = 2);

        await Assert.ThrowsAsync<ArgumentException>(() => rig.Driver.EmbedAsync(["a", "b", "c"], query: false, Ct));
        Assert.Empty(rig.Handler.Requests);
    }

    /// <summary>The real TensorX API, where a key file is given (KUMBU_TEST_TENSORX_KEY_FILE): meaning across languages,
    /// with the settings the README suggests. The key is read from the file and goes nowhere but the request.</summary>
    [Fact]
    public async Task TensorX_ranks_by_meaning()
    {
        var keyFile = Environment.GetEnvironmentVariable("KUMBU_TEST_TENSORX_KEY_FILE");
        Assert.SkipUnless(keyFile is not null && File.Exists(keyFile), "KUMBU_TEST_TENSORX_KEY_FILE not set");

        var options = new EmbeddingProviderOptions
        {
            Driver = EmbeddingDrivers.OpenAiCompatible, BaseUrl = "https://api.tensorx.ai/v1", Model = "qwen/qwen3-embedding-8b", ApiKeyFile = keyFile,
            Dimensions = 1024, QueryPrompt = "Instruct: Given a search query, retrieve the note sections that answer it\nQuery: ",
        };
        Assert.Empty(KumbuOptionsValidator.ProviderFailures("tensorx", options));
        var log = new CapturedLog();
        using var handler = new HttpClientHandler();
        var driver = new OpenAiCompatibleDriver("tensorx", options, EmbeddingProviderOptions.ReadKey(keyFile), () => new HttpClient(handler, disposeHandler: false), log.CreateLogger("driver"));

        var docs = await driver.EmbedAsync(["Katzen, Hunde, Hühner und Enten leben auf dem Hof.", "The gate service checks the rules at the entrance."], query: false, Ct);
        var query = (await driver.EmbedAsync(["animals on a farm"], query: true, Ct))[0];

        Assert.Equal(1024, driver.Dimensions);
        Assert.True(Kumbu.Server.Search.Vectors.Dot(query, docs[0]) > Kumbu.Server.Search.Vectors.Dot(query, docs[1]) + 0.1);
        Assert.Equal(1.0, Kumbu.Server.Search.Vectors.Dot(docs[0], docs[0]), 3);
        Assert.DoesNotContain(EmbeddingProviderOptions.ReadKey(keyFile)!, string.Join("\n", log.Lines));
    }

    [Fact]
    public async Task Neither_the_key_nor_a_text_reaches_the_log_or_an_error()
    {
        var rig = Make(new FakeHandler(Status(HttpStatusCode.TooManyRequests), Status(HttpStatusCode.BadRequest)));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync([Secret], query: true, Ct));

        var everything = string.Join("\n", rig.Log.Lines) + e.Message + rig.Driver.Reason;
        Assert.NotEmpty(rig.Log.Lines);
        Assert.DoesNotContain(Key, everything);
        Assert.DoesNotContain("Geheimprojekt", everything);
        Assert.DoesNotContain("secret", everything, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task An_error_is_told_by_its_status_never_by_the_providers_reason_phrase()
    {
        var rig = Make(new FakeHandler(_ => Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadRequest) { ReasonPhrase = "Rejected: Geheimprojekt" })));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: false, Ct));

        Assert.Contains("answered 400 Bad Request", e.Message);
        Assert.DoesNotContain("Geheimprojekt", e.Message + string.Join('\n', rig.Log.Lines));
    }

    [Fact]
    public async Task An_answer_larger_than_any_embeddings_answer_fails_without_being_read_whole()
    {
        var huge = new string('1', (int)OpenAiCompatibleDriver.MaxAnswerBytes + 1);
        var rig = Make(new FakeHandler(_ => Task.FromResult(Json(HttpStatusCode.OK, huge))));

        var e = await Assert.ThrowsAsync<EmbeddingUnavailableException>(() => rig.Driver.EmbedAsync(["a"], query: false, Ct));

        Assert.Contains("larger than", e.Message);
        Assert.Single(rig.Handler.Requests);
    }

    /// <summary>Vectors with <paramref name="usage"/> beside them, as a provider reports what the request cost.</summary>
    private static Func<HttpRequestMessage, Task<HttpResponseMessage>> VectorsWith(JsonObject? usage) => async request =>
    {
        var answer = JsonNode.Parse(await (await Vectors()(request)).Content.ReadAsStringAsync())!.AsObject();
        if (usage is not null) answer["usage"] = usage;
        return Json(HttpStatusCode.OK, answer.ToJsonString());
    };

    [Fact]
    public async Task The_tokens_come_from_usage_total_tokens()
    {
        var rig = Make(new FakeHandler(VectorsWith(new JsonObject { ["prompt_tokens"] = 7, ["total_tokens"] = 9 })));

        var embedded = await rig.Driver.EmbedCountedAsync(["a", "b"], query: false, Ct);

        Assert.Equal(2, embedded.Vectors.Length);
        Assert.Equal(9, embedded.Tokens);
    }

    [Fact]
    public async Task Prompt_tokens_count_without_a_total()
    {
        var rig = Make(new FakeHandler(VectorsWith(new JsonObject { ["prompt_tokens"] = 7 })));

        var embedded = await rig.Driver.EmbedCountedAsync(["a", "b"], query: false, Ct);

        Assert.Equal(7, embedded.Tokens);
    }

    [Fact]
    public async Task Without_usage_the_tokens_are_estimated_from_the_characters()
    {
        var rig = Make(new FakeHandler(VectorsWith(null)), o => o.QueryPrompt = "Query: ");

        // Seven characters and four: ceil(11 / 4) = 3.
        Assert.Equal(3, (await rig.Driver.EmbedCountedAsync(["chicken", "duck"], query: false, Ct)).Tokens);
        // The query prompt was sent too: "Query: " and "hens", eleven characters, ceil(11 / 4) = 3 (without it, 1).
        Assert.Equal(3, (await rig.Driver.EmbedCountedAsync(["hens"], query: true, Ct)).Tokens);
        // And EmbedAsync gives the same vectors without the count.
        Assert.Single(await rig.Driver.EmbedAsync(["hens"], query: false, Ct));
    }

    [Fact]
    public async Task Usage_of_an_odd_shape_falls_back_to_the_estimate()
    {
        // A provider of .env that embedded fine in 1.0.x must still: odd counts are estimated, never a failure.
        foreach (var usage in new JsonNode[] { new JsonObject { ["total_tokens"] = 12.5 }, new JsonObject { ["prompt_tokens"] = "7" }, JsonValue.Create("odd"), new JsonArray(1, 2) })
        {
            var rig = Make(new FakeHandler(async request =>
            {
                var answer = JsonNode.Parse(await (await Vectors()(request)).Content.ReadAsStringAsync())!.AsObject();
                answer["usage"] = usage.DeepClone();
                return Json(HttpStatusCode.OK, answer.ToJsonString());
            }));

            var embedded = await rig.Driver.EmbedCountedAsync(["chicken", "duck"], query: false, Ct);

            Assert.Equal((2, 3L), (embedded.Vectors.Length, embedded.Tokens));
        }
    }
}
