// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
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
