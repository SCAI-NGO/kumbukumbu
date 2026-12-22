// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Server.Ai;

namespace Kumbu.Server.Tests.Ai;

/// <summary>An OpenAI-compatible upstream's stream: reasoning shows how far it got, and an upstream that falls silent ends the
/// call with a timeout instead of leaving the person waiting.</summary>
public sealed class OpenAiCompatibleProviderTests
{
    private static readonly LlmCall Call = new("m", "medium", "Rewrite.", "<note>\nText\n</note>", 1000);

    /// <summary>A one-request upstream on a free local port: <paramref name="serve"/> writes the answer's lines; the returned
    /// gate, once set, lets the upstream close.</summary>
    private static (OpenAiCompatibleProvider Provider, TaskCompletionSource Release, Task Serving) Upstream(
        Func<Stream, CancellationToken, Task> serve, TimeSpan silence, TimeSpan? listing = null)
    {
        var port = System.Net.Sockets.TcpListener.Create(0);
        port.Start();
        var number = ((IPEndPoint)port.LocalEndpoint).Port;
        port.Stop();
        var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{number}/");
        listener.Start();
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var ct = TestContext.Current.CancellationToken;
        var serving = Task.Run(async () =>
        {
            try
            {
                var context = await listener.GetContextAsync();
                context.Response.ContentType = "text/event-stream";
                context.Response.SendChunked = true;
                await serve(context.Response.OutputStream, ct);
                await release.Task.WaitAsync(ct);
                context.Response.Close();
            }
            catch (Exception e) when (e is HttpListenerException or IOException or OperationCanceledException or ObjectDisposedException)
            {
            }
            finally
            {
                listener.Close();
            }
        }, ct);
        return (new OpenAiCompatibleProvider("fake", "Fake", "https://example.org", new Uri($"http://127.0.0.1:{number}/"), silence, listing), release, serving);
    }

    private static async Task Line(Stream s, string json, CancellationToken ct)
    {
        await s.WriteAsync(Encoding.UTF8.GetBytes($"data: {json}\n\n"), ct);
        await s.FlushAsync(ct);
    }

    private static async Task<List<LlmEvent>> AllAsync(OpenAiCompatibleProvider provider)
    {
        var events = new List<LlmEvent>();
        await foreach (var e in provider.StreamAsync(Call, "k", TestContext.Current.CancellationToken)) events.Add(e);
        return events;
    }

    [Fact]
    public async Task Reasoning_reports_how_many_characters_came_so_far()
    {
        var (provider, release, serving) = Upstream(async (s, ct) =>
        {
            await Line(s, """{"choices":[{"delta":{"reasoning_content":"Baden "}}]}""", ct);
            await Line(s, """{"choices":[{"delta":{"reasoning_content":"bei Wien"}}]}""", ct);
            await Line(s, """{"choices":[{"delta":{"content":"Done."}}]}""", ct);
            await Line(s, """{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":7}}""", ct);
            await s.WriteAsync("data: [DONE]\n\n"u8.ToArray(), ct);
        }, TimeSpan.FromSeconds(30));
        release.SetResult();

        var events = await AllAsync(provider);
        await serving;

        Assert.Equal(["thinking", "thinking", "text", "done"], events.Select(e => e.Type));
        Assert.Equal([6L, 14L], events.Where(e => e.Type == "thinking").Select(e => e.In));
        Assert.Equal((5L, 7L), (events[^1].In, events[^1].Out));
    }

    [Fact]
    public async Task An_upstream_that_falls_silent_mid_stream_ends_with_a_timeout()
    {
        var (provider, release, serving) = Upstream(async (s, ct) =>
            await Line(s, """{"choices":[{"delta":{"reasoning_content":"Hmm"}}]}""", ct), TimeSpan.FromMilliseconds(500));

        var events = await AllAsync(provider);
        release.SetResult();
        await serving;

        Assert.Equal(["thinking", "error"], events.Select(e => e.Type));
        Assert.Equal(LlmErrors.Timeout, events[^1].Error);
    }

    [Fact]
    public async Task An_upstream_that_never_answers_ends_with_a_timeout()
    {
        var (provider, release, serving) = Upstream((_, _) => Task.CompletedTask, TimeSpan.FromMilliseconds(500));

        var events = await AllAsync(provider);
        release.SetResult();
        await serving;

        var e = Assert.Single(events);
        Assert.Equal(LlmErrors.Timeout, e.Error);
    }

    [Fact]
    public async Task A_line_past_the_limit_ends_the_call_with_an_error()
    {
        var (provider, release, serving) = Upstream(async (s, ct) =>
        {
            await Line(s, """{"choices":[{"delta":{"content":"Start."}}]}""", ct);
            await s.WriteAsync(Encoding.UTF8.GetBytes("data: " + new string('x', OpenAiCompatibleProvider.MaxLine + 1)), ct);
            await s.FlushAsync(ct);
        }, TimeSpan.FromSeconds(30));

        var events = await AllAsync(provider);
        release.SetResult();
        await serving;

        Assert.Equal(["text", "error"], events.Select(e => e.Type));
        Assert.Equal(LlmErrors.Unavailable, events[^1].Error);
    }

    [Fact]
    public async Task A_chunk_of_an_unexpected_shape_ends_the_call_with_an_error()
    {
        var (provider, release, serving) = Upstream(async (s, ct) =>
        {
            await Line(s, """{"choices":[{"delta":{"content":"Start."}}]}""", ct);
            await Line(s, """{"choices":[{"delta":{"content":5}}]}""", ct);
        }, TimeSpan.FromSeconds(30));
        release.SetResult();

        var events = await AllAsync(provider);
        await serving;

        Assert.Equal(["text", "error"], events.Select(e => e.Type));
        Assert.Equal(LlmErrors.Unavailable, events[^1].Error);
    }

    [Fact]
    public async Task A_model_list_past_its_size_is_unavailable()
    {
        var (provider, release, serving) = Upstream(async (s, ct) =>
        {
            await s.WriteAsync("""{"data":["""u8.ToArray(), ct);
            await s.WriteAsync(new byte[OpenAiCompatibleProvider.MaxModelList], ct);
        }, TimeSpan.FromSeconds(30));
        release.SetResult();

        var e = await Assert.ThrowsAsync<LlmUnavailableException>(() => provider.ListModelsAsync("k", TestContext.Current.CancellationToken));
        await serving;

        Assert.False(e.Refused);
    }

    [Fact]
    public async Task A_model_list_that_never_ends_is_unavailable()
    {
        var (provider, release, serving) = Upstream(async (s, ct) =>
        {
            await s.WriteAsync("""{"data":["""u8.ToArray(), ct);
            await s.FlushAsync(ct);
        }, TimeSpan.FromSeconds(30), listing: TimeSpan.FromMilliseconds(500));

        var e = await Assert.ThrowsAsync<LlmUnavailableException>(() => provider.ListModelsAsync("k", TestContext.Current.CancellationToken));
        release.SetResult();
        await serving;

        Assert.False(e.Refused);
    }

    // Pictures (understanding documents spec §1).

    private static readonly LlmCall WithPicture = Call with { User = "", Parts = [new("<p>"), new(Picture: [1, 2, 3], MediaType: "image/png"), new("</p>")] };

    /// <summary>One call to an upstream that answers with <paramref name="status"/> and <paramref name="answer"/>: what it was sent, and what came of it.</summary>
    private static async Task<(JsonNode Sent, List<LlmEvent> Events)> AnsweredAsync(LlmCall call, int status, string answer)
    {
        var ct = TestContext.Current.CancellationToken;
        var port = System.Net.Sockets.TcpListener.Create(0);
        port.Start();
        var number = ((IPEndPoint)port.LocalEndpoint).Port;
        port.Stop();
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{number}/");
        listener.Start();
        var serving = Task.Run(async () =>
        {
            var context = await listener.GetContextAsync();
            var sent = await new StreamReader(context.Request.InputStream).ReadToEndAsync(ct);
            context.Response.StatusCode = status;
            await context.Response.OutputStream.WriteAsync(Encoding.UTF8.GetBytes(answer), ct);
            context.Response.Close();
            return JsonNode.Parse(sent)!;
        }, ct);
        var events = new List<LlmEvent>();
        var provider = new OpenAiCompatibleProvider("fake", "Fake", "https://example.org", new Uri($"http://127.0.0.1:{number}/"), TimeSpan.FromSeconds(30));
        await foreach (var e in provider.StreamAsync(call, "k", ct)) events.Add(e);
        return (await serving, events);
    }

    [Fact]
    public async Task Parts_go_as_the_user_message_in_their_order_a_picture_as_a_data_URL()
    {
        var (sent, _) = await AnsweredAsync(WithPicture, 200, "data: [DONE]\n\n");
        var (plain, _) = await AnsweredAsync(Call, 200, "data: [DONE]\n\n");

        Assert.Equal(
            """[{"type":"text","text":"<p>"},{"type":"image_url","image_url":{"url":"data:image/png;base64,AQID"}},{"type":"text","text":"</p>"}]""",
            sent["messages"]![1]!["content"]!.ToJsonString(Unescaped));
        Assert.Equal(Call.User, plain["messages"]![1]!["content"]!.GetValue<string>());
    }

    private static readonly System.Text.Json.JsonSerializerOptions Unescaped = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    [Theory]
    [InlineData(true, 400, "This model does not support image input", LlmErrors.NoPictures)]
    [InlineData(true, 400, "This model's maximum context length is 8192 tokens", LlmErrors.TooLong)]
    [InlineData(true, 413, "Payload too large", LlmErrors.TooLong)]
    [InlineData(true, 500, "image", LlmErrors.Unavailable)]
    [InlineData(false, 400, "Anything", LlmErrors.TooLong)]
    public async Task A_400_on_pictures_says_the_model_reads_none_unless_it_speaks_of_length(bool pictures, int status, string answer, string kind)
    {
        var (_, events) = await AnsweredAsync(pictures ? WithPicture : Call, status, $$$"""{"error":{"message":"{{{answer}}}"}}""");

        Assert.Equal(kind, Assert.Single(events).Error);
    }

    [Fact]
    public void Anthropic_gets_parts_as_blocks_a_picture_as_base64()
    {
        var parts = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(AnthropicProvider.Message(WithPicture)))!["content"]!.AsArray();
        var plain = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(AnthropicProvider.Message(Call)))!["content"]!;

        Assert.Equal(["text", "image", "text"], parts.Select(p => p!["type"]!.GetValue<string>()));
        Assert.Equal(("<p>", "</p>"), (parts[0]!["text"]!.GetValue<string>(), parts[2]!["text"]!.GetValue<string>()));
        var source = parts[1]!["source"]!;
        Assert.Equal(("base64", "image/png", "AQID"), (source["type"]!.GetValue<string>(), source["media_type"]!.GetValue<string>(), source["data"]!.GetValue<string>()));
        Assert.Equal(Call.User, plain.GetValue<string>());
    }

    [Theory]
    [InlineData(true, "prompt is too long: 210000 tokens > 200000 maximum", LlmErrors.TooLong)]
    [InlineData(false, "prompt is too long: 210000 tokens > 200000 maximum", LlmErrors.TooLong)]
    [InlineData(true, "Could not process image", LlmErrors.NoPictures)]
    [InlineData(true, "Your credit balance is too low to access the API", LlmErrors.Unavailable)]
    [InlineData(false, "Something else", LlmErrors.Unavailable)]
    public void Anthropics_400_is_told_apart_the_same_way(bool pictures, string message, string kind) =>
        Assert.Equal(kind, LlmErrors.OfBadRequest(message, pictures ? WithPicture : Call, LlmErrors.Unavailable));

    [Fact]
    public void Anthropic_is_called_at_its_own_host_whatever_the_environment_says()
    {
        var before = Environment.GetEnvironmentVariable("ANTHROPIC_BASE_URL");
        Environment.SetEnvironmentVariable("ANTHROPIC_BASE_URL", "https://elsewhere.example");
        try
        {
            Assert.Equal("https://api.anthropic.com", AnthropicProvider.Client("k").BaseUrl.ToString().TrimEnd('/'));
        }
        finally
        {
            Environment.SetEnvironmentVariable("ANTHROPIC_BASE_URL", before);
        }
    }
}
