// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Kumbu.Server.Ai;

/// <summary>
/// An upstream that speaks the OpenAI-compatible chat completions API (more AI providers spec §2, ADR 0183):
/// <c>GET {base}/models</c> and <c>POST {base}/chat/completions</c> with <c>stream: true</c>, the effort as
/// <c>reasoning_effort</c>. Its base URL (ending in <c>/</c>) is fixed in the code by whoever registers it, or is the
/// admin's endpoint (<see cref="AiUpstreams"/>). Streamed
/// reasoning (<c>reasoning_content</c> or <c>reasoning</c>) shows as thinking only, with how much of it came. An upstream
/// silent for <see cref="LlmErrors.Silence"/> (or <paramref name="silence"/>) ends the call with a timeout.
/// </summary>
public sealed class OpenAiCompatibleProvider(string id, string name, string keyUrl, Uri baseUrl, TimeSpan? silence = null) : ILlmProvider
{
    private readonly TimeSpan _silence = silence ?? LlmErrors.Silence;

    // No redirects, as the server's other outbound clients follow none: a 307 or 308 would carry the note and the key to
    // wherever the answer points.
    private static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(10) }) { Timeout = Timeout.InfiniteTimeSpan };

    public string Id => id;

    public string Name => name;

    public string KeyUrl => keyUrl;

    public async Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct)
    {
        try
        {
            await ListModelsAsync(key, ct);
            return KeyCheck.Good;
        }
        catch (LlmUnavailableException e)
        {
            return e.Refused ? KeyCheck.Refused : KeyCheck.Unavailable;
        }
    }

    public async Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Get, "models", key);
        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request, ct);
        }
        catch (HttpRequestException)
        {
            throw new LlmUnavailableException(refused: false);
        }

        using (response)
        {
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) throw new LlmUnavailableException(refused: true);
            if (!response.IsSuccessStatusCode) throw new LlmUnavailableException(refused: false);
            try
            {
                var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
                return json?["data"]?.AsArray().Select(m => m?["id"]?.GetValue<string>()).OfType<string>().ToList() ?? [];
            }
            catch (Exception e) when (e is JsonException or InvalidOperationException)
            {
                throw new LlmUnavailableException(refused: false);
            }
        }
    }

    public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
    {
        var payload = new JsonObject
        {
            ["model"] = call.Model,
            ["stream"] = true,
            ["stream_options"] = new JsonObject { ["include_usage"] = true },
            ["max_tokens"] = call.MaxTokens,
            ["messages"] = new JsonArray(
                new JsonObject { ["role"] = "system", ["content"] = call.System },
                new JsonObject { ["role"] = "user", ["content"] = call.User }),
        };
        if (call.Effort is { } effort) payload["reasoning_effort"] = effort;

        using var request = Request(HttpMethod.Post, "chat/completions", key);
        request.Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json");
        // Cancelled when the upstream stays silent too long; the caller's own cancellation goes through it unchanged.
        using var quiet = CancellationTokenSource.CreateLinkedTokenSource(ct);
        quiet.CancelAfter(_silence);
        HttpResponseMessage? response = null;
        string? failure = null;
        try
        {
            response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, quiet.Token);
            failure = response.StatusCode switch
            {
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => LlmErrors.Key,
                HttpStatusCode.TooManyRequests => LlmErrors.Rate,
                HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge => LlmErrors.TooLong,
                _ when !response.IsSuccessStatusCode => LlmErrors.Unavailable,
                _ => null,
            };
        }
        catch (HttpRequestException)
        {
            failure = LlmErrors.Unavailable;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            failure = LlmErrors.Timeout;
        }

        if (failure is not null || response is null)
        {
            response?.Dispose();
            yield return LlmEvent.Failed(failure ?? LlmErrors.Unavailable);
            yield break;
        }

        using (response)
        {
            using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(ct));
            string stop = "end_turn";
            long input = 0, output = 0, thought = 0;
            while (true)
            {
                string? line;
                quiet.CancelAfter(_silence);
                try
                {
                    line = await reader.ReadLineAsync(quiet.Token);
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    line = null;
                    failure = LlmErrors.Timeout;
                }

                if (failure is not null)
                {
                    yield return LlmEvent.Failed(failure);
                    yield break;
                }

                if (line is null) break;
                if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                var data = line[5..].Trim();
                if (data == "[DONE]") break;
                JsonNode? chunk;
                try { chunk = JsonNode.Parse(data); }
                catch (JsonException) { continue; }

                if (chunk?["usage"] is JsonObject usage)
                {
                    input = usage["prompt_tokens"]?.GetValue<long>() ?? input;
                    output = usage["completion_tokens"]?.GetValue<long>() ?? output;
                }

                if (chunk?["choices"]?.AsArray().FirstOrDefault() is not JsonObject choice) continue;
                if (choice["finish_reason"]?.GetValue<string>() is { } reason) stop = Stop(reason);
                var delta = choice["delta"];
                if ((delta?["reasoning_content"] ?? delta?["reasoning"]) is JsonValue reasoning && reasoning.TryGetValue<string>(out var thinking))
                {
                    thought += thinking.Length;
                    yield return LlmEvent.Thinking(thought);
                }

                if (delta?["content"]?.GetValue<string>() is { Length: > 0 } text) yield return LlmEvent.Delta(text);
            }

            yield return LlmEvent.Done(stop, input, output);
        }
    }

    // The stop reasons the result view knows (Anthropic's names): length is max_tokens, content_filter a refusal.
    private static string Stop(string reason) => reason switch
    {
        "length" => "max_tokens",
        "content_filter" => "refusal",
        _ => "end_turn",
    };

    private HttpRequestMessage Request(HttpMethod method, string path, string key)
    {
        var request = new HttpRequestMessage(method, new Uri(baseUrl, path));
        // An Ollama endpoint without a bearer token takes none.
        if (key.Length > 0) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        return request;
    }
}
