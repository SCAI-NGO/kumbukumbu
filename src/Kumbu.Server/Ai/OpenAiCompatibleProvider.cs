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
public sealed class OpenAiCompatibleProvider(string id, string name, string keyUrl, Uri baseUrl, TimeSpan? silence = null, TimeSpan? listing = null) : ILlmProvider
{
    private readonly TimeSpan _silence = silence ?? LlmErrors.Silence;
    private readonly TimeSpan _listing = listing ?? ListingTime;

    // No redirects, as the server's other outbound clients follow none: a 307 or 308 would carry the note and the key to
    // wherever the answer points.
    // No proxy either, as the others: one set in the environment for another tool would carry keys and notes through it.
    private static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false, ConnectTimeout = TimeSpan.FromSeconds(10) }) { Timeout = Timeout.InfiniteTimeSpan };

    /// <summary>The longest line of a stream, in characters.</summary>
    internal const int MaxLine = 1 << 20;

    /// <summary>The largest model list, in bytes, and how long listing may take.</summary>
    internal const int MaxModelList = 4 << 20;

    private static readonly TimeSpan ListingTime = TimeSpan.FromSeconds(30);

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
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(_listing);
        HttpResponseMessage response;
        try
        {
            response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, limit.Token);
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            throw new LlmUnavailableException(refused: false);
        }

        using (response)
        {
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) throw new LlmUnavailableException(refused: true);
            if (!response.IsSuccessStatusCode) throw new LlmUnavailableException(refused: false);
            try
            {
                await response.Content.LoadIntoBufferAsync(MaxModelList, limit.Token);
                var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(limit.Token));
                return json?["data"]?.AsArray().Select(m => m?["id"]?.GetValue<string>()).OfType<string>().ToList() ?? [];
            }
            catch (Exception e) when (e is JsonException or InvalidOperationException or HttpRequestException or IOException
                || (e is OperationCanceledException && !ct.IsCancellationRequested))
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
                new JsonObject { ["role"] = "user", ["content"] = call.Parts is { } parts ? new JsonArray([.. parts.Select(Part)]) : call.User }),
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
                HttpStatusCode.BadRequest when call.Pictures > 0 => LlmErrors.OfBadRequest(await RefusalAsync(response, quiet.Token), call, LlmErrors.TooLong),
                HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge => LlmErrors.TooLong,
                _ when !response.IsSuccessStatusCode => LlmErrors.Unavailable,
                _ => null,
            };
        }
        catch (Exception e) when (e is HttpRequestException or IOException)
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
            var reader = new Lines(await response.Content.ReadAsStreamAsync(ct));
            string stop = "end_turn";
            long input = 0, output = 0, thought = 0;
            while (true)
            {
                string? thinking = null, text = null;
                var end = false;
                quiet.CancelAfter(_silence);
                try
                {
                    var line = await reader.ReadAsync(quiet.Token);
                    if (line is null) break;
                    if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                    var data = line[5..].Trim();
                    end = data == "[DONE]";
                    var chunk = end ? null : Parse(data);
                    if (chunk?["usage"] is JsonObject usage)
                    {
                        input = usage["prompt_tokens"]?.GetValue<long>() ?? input;
                        output = usage["completion_tokens"]?.GetValue<long>() ?? output;
                    }

                    if (chunk?["choices"]?.AsArray().FirstOrDefault() is JsonObject choice)
                    {
                        if (choice["finish_reason"]?.GetValue<string>() is { } reason) stop = Stop(reason);
                        var delta = choice["delta"];
                        if ((delta?["reasoning_content"] ?? delta?["reasoning"]) is JsonValue reasoning && reasoning.TryGetValue<string>(out var t)) thinking = t;
                        text = delta?["content"]?.GetValue<string>();
                    }
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    failure = LlmErrors.Timeout;
                }
                // A connection lost mid-stream, a line past its limit or a chunk of an unexpected shape: the call ends with an
                // error the person sees, not with an answer cut off without a word.
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    failure = LlmErrors.Unavailable;
                }

                if (failure is not null)
                {
                    yield return LlmEvent.Failed(failure);
                    yield break;
                }

                if (end) break;
                if (thinking is not null)
                {
                    thought += thinking.Length;
                    yield return LlmEvent.Thinking(thought);
                }

                if (text is { Length: > 0 }) yield return LlmEvent.Delta(text);
            }

            yield return LlmEvent.Done(stop, input, output);
        }
    }

    private static JsonObject Part(LlmPart part) => part.Picture is { } picture
        ? new() { ["type"] = "image_url", ["image_url"] = new JsonObject { ["url"] = $"data:{part.MediaType};base64,{Convert.ToBase64String(picture)}" } }
        : new() { ["type"] = "text", ["text"] = part.Text };

    /// <summary>The start of a refusal's body, enough to tell what it is about.</summary>
    private static async Task<string> RefusalAsync(HttpResponseMessage response, CancellationToken ct)
    {
        var start = new byte[8192];
        await using var body = await response.Content.ReadAsStreamAsync(ct);
        return Encoding.UTF8.GetString(start, 0, await body.ReadAtLeastAsync(start, start.Length, throwOnEndOfStream: false, ct));
    }

    private static JsonNode? Parse(string data)
    {
        try { return JsonNode.Parse(data); }
        catch (JsonException) { return null; }
    }

    /// <summary>The lines of a stream, each at most <see cref="MaxLine"/> characters: a longer one throws
    /// <see cref="InvalidDataException"/>, so an upstream can't make the server hold an endless line.</summary>
    private sealed class Lines(Stream stream)
    {
        private readonly StreamReader _reader = new(stream);
        private readonly char[] _buffer = new char[8192];
        private int _at, _end;

        public async Task<string?> ReadAsync(CancellationToken ct)
        {
            var line = new StringBuilder();
            while (true)
            {
                if (_at == _end)
                {
                    (_at, _end) = (0, await _reader.ReadAsync(_buffer, ct));
                    if (_end == 0) return line.Length > 0 ? line.ToString() : null;
                }

                var stop = Array.FindIndex(_buffer, _at, _end - _at, c => c is '\n' or '\r');
                var until = stop < 0 ? _end : stop;
                if (line.Length + until - _at > MaxLine) throw new InvalidDataException("A line of the stream is too long.");
                line.Append(_buffer, _at, until - _at);
                _at = until;
                if (stop < 0) continue;
                _at++;
                return line.ToString();
            }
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
