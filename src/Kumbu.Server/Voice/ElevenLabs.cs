// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace Kumbu.Server.Voice;

/// <summary>A voice of the key's account, as the settings list it.</summary>
public sealed record VoiceView(string Id, string Name, string? Language, string Category, string? Gender, string? Description);

/// <summary>The voices of a key's account after the juvenile-voice rule, and how many it hid.</summary>
public sealed record VoiceList(IReadOnlyList<VoiceView> Voices, int Hidden);

/// <summary>ElevenLabs refused the key: wrong, revoked, or of another region.</summary>
public sealed class VoiceKeyRefusedException() : Exception("ElevenLabs refused the key.");

/// <summary>ElevenLabs couldn't be reached, or answered with something else than it should.</summary>
public sealed class VoiceUnavailableException(string message) : Exception(message);

/// <summary>
/// The server's requests to ElevenLabs (voice spec, decision 1): mint a dictation token, list the voices of a key's
/// account, read a block of text. Only to the setup's region's host, with a key only the operator, an admin or the person gave;
/// no address any person chooses. The microphone's audio never comes this way.
/// </summary>
public sealed class ElevenLabs(IHttpClientFactory http, ILogger<ElevenLabs> log)
{
    public const string HttpClientName = "elevenlabs";

    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

    /// <summary>A token that opens one transcription socket within 15 minutes, whose session closes after <paramref name="seconds"/>.</summary>
    public async Task<string> MintAsync(string key, VoiceSetup setup, int seconds, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, Url(setup, $"single-use-token/realtime_scribe?max_session_duration_seconds={seconds}"));
        var answer = await SendAsync<TokenAnswer>(request, key, ct);
        return answer.Token is { Length: > 0 and <= 512 } token ? token : throw new VoiceUnavailableException("ElevenLabs answered without a token.");
    }

    /// <summary>The voices of the key's account, its own (cloned, designed) before the premade ones, without those the
    /// juvenile-voice rule hides (<see cref="JuvenileVoices"/>).</summary>
    public async Task<VoiceList> VoicesAsync(string key, VoiceSetup setup, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, Url(setup, "voices"));
        var answer = await SendAsync<VoicesAnswer>(request, key, ct);
        var all = (answer.Voices ?? []).Where(v => KumbuOptionsValidator.IsVoiceName(v.VoiceId) && !string.IsNullOrWhiteSpace(v.Name)).ToList();
        var kept = all.Where(v => !JuvenileVoices.IsJuvenile(v.Name, v.Description, v.Labels?.Descriptive)).ToList();
        return new VoiceList(
            kept.Select(v => new VoiceView(v.VoiceId!, v.Name!.Trim(), v.Labels?.Language, v.Category ?? "other", v.Labels?.Gender, v.Description?.Trim()))
                .OrderBy(v => v.Category == "premade" ? 1 : 0)
                .ToList(),
            all.Count - kept.Count);
    }

    /// <summary>
    /// Asks ElevenLabs to read <paramref name="text"/> with <paramref name="voice"/>: its streaming answer with timestamps,
    /// JSON lines of 24 kHz PCM and the characters' alignment, and what it costs in characters (its <c>Character-Cost</c>,
    /// else the text's length). The caller disposes the response.
    /// </summary>
    public async Task<(HttpResponseMessage Response, long Cost)> SpeakAsync(string key, VoiceSetup setup, string voice, string text, string? language, CancellationToken ct)
    {
        var query = $"output_format=pcm_24000{(setup.ZeroRetention ? "&enable_logging=false" : "")}";
        using var request = new HttpRequestMessage(HttpMethod.Post, Url(setup, $"text-to-speech/{Uri.EscapeDataString(voice)}/stream/with-timestamps?{query}"))
        {
            Content = JsonContent.Create(new SpeechRequest(text, setup.TtsModel, language)),
        };
        request.Headers.Add("xi-api-key", key);
        HttpResponseMessage response;
        try
        {
            response = await http.CreateClient(HttpClientName).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException e)
        {
            log.LogWarning("ElevenLabs could not be reached: {Reason}", e.GetType().Name);
            throw new VoiceUnavailableException("ElevenLabs couldn't be reached; try again in a minute.");
        }

        if (response.IsSuccessStatusCode)
        {
            var cost = response.Headers.TryGetValues("Character-Cost", out var values) && long.TryParse(values.FirstOrDefault(), out var c) && c >= 0 ? c : text.Length;
            return (response, cost);
        }

        var status = response.StatusCode;
        response.Dispose();
        if (status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) throw new VoiceKeyRefusedException();
        log.LogWarning("ElevenLabs answered {Status} to a reading", (int)status);
        throw new VoiceUnavailableException("ElevenLabs couldn't read this; try again in a minute.");
    }

    private async Task<T> SendAsync<T>(HttpRequestMessage request, string key, CancellationToken ct)
    {
        request.Headers.Add("xi-api-key", key);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(Timeout);
        HttpResponseMessage response;
        try
        {
            response = await http.CreateClient(HttpClientName).SendAsync(request, timeout.Token);
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !ct.IsCancellationRequested))
        {
            log.LogWarning("ElevenLabs could not be reached: {Reason}", e.GetType().Name);
            throw new VoiceUnavailableException("ElevenLabs couldn't be reached; try again in a minute.");
        }

        using (response)
        {
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden) throw new VoiceKeyRefusedException();
            if (!response.IsSuccessStatusCode)
            {
                log.LogWarning("ElevenLabs answered {Status}", (int)response.StatusCode);
                throw new VoiceUnavailableException("ElevenLabs couldn't be reached; try again in a minute.");
            }

            try
            {
                return await response.Content.ReadFromJsonAsync<T>(timeout.Token) ?? throw new VoiceUnavailableException("ElevenLabs answered with nothing.");
            }
            catch (System.Text.Json.JsonException)
            {
                throw new VoiceUnavailableException("ElevenLabs answered with something unexpected.");
            }
        }
    }

    /// <summary>The region's host, fixed in code (<see cref="VoiceOptions.Hosts"/>): no address any person or admin names.</summary>
    private static Uri Url(VoiceSetup setup, string path) => new($"https://{setup.Host}/v1/{path}");

    /// <summary>The named client: no redirects, no proxy beyond the system's. Each request names its region's host.</summary>
    public static void Register(IServiceCollection services) =>
        services.AddHttpClient(HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });

    private sealed record SpeechRequest(
        [property: JsonPropertyName("text")] string Text,
        [property: JsonPropertyName("model_id")] string ModelId,
        [property: JsonPropertyName("language_code"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? LanguageCode);

    private sealed record TokenAnswer([property: JsonPropertyName("token")] string? Token);

    private sealed record VoicesAnswer([property: JsonPropertyName("voices")] List<VoiceEntry>? Voices);

    private sealed record VoiceEntry(
        [property: JsonPropertyName("voice_id")] string? VoiceId,
        [property: JsonPropertyName("name")] string? Name,
        [property: JsonPropertyName("category")] string? Category,
        [property: JsonPropertyName("description")] string? Description,
        [property: JsonPropertyName("labels")] VoiceLabels? Labels);

    private sealed record VoiceLabels(
        [property: JsonPropertyName("language")] string? Language,
        [property: JsonPropertyName("gender")] string? Gender,
        [property: JsonPropertyName("descriptive")] string? Descriptive);
}
