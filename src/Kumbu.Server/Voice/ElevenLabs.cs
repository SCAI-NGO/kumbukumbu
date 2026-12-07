// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Voice;

/// <summary>What a token is for: <c>dictation</c>, realtime transcription; <c>reading</c>, text-to-speech.</summary>
public enum VoiceKind
{
    Dictation,
    Reading,
}

/// <summary>A voice of the key's account, as the settings list it.</summary>
public sealed record VoiceView(string Id, string Name, string? Language, string Category);

/// <summary>ElevenLabs refused the key: wrong, revoked, or of another region.</summary>
public sealed class VoiceKeyRefusedException() : Exception("ElevenLabs refused the key.");

/// <summary>ElevenLabs couldn't be reached, or answered with something else than it should.</summary>
public sealed class VoiceUnavailableException(string message) : Exception(message);

/// <summary>
/// The server's few requests to ElevenLabs (voice spec, decision 1): mint a single-use token, list the voices of a key's
/// account. Only to the configured region's host, with a key only the operator or the person typed; no address any
/// person chooses. Audio and text never come this way.
/// </summary>
public sealed class ElevenLabs(IHttpClientFactory http, IOptions<KumbuOptions> options, ILogger<ElevenLabs> log)
{
    public const string HttpClientName = "elevenlabs";

    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

    private VoiceOptions Voice => options.Value.Voice;

    /// <summary>A token that opens one socket of <paramref name="kind"/> within 15 minutes; a dictation's session closes
    /// after <see cref="VoiceOptions.MaxDictationSeconds"/>.</summary>
    public async Task<string> MintAsync(string key, VoiceKind kind, CancellationToken ct)
    {
        var path = kind == VoiceKind.Dictation
            ? $"/v1/single-use-token/realtime_scribe?max_session_duration_seconds={Voice.MaxDictationSeconds}"
            : "/v1/single-use-token/tts_websocket";
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        var answer = await SendAsync<TokenAnswer>(request, key, ct);
        return answer.Token is { Length: > 0 and <= 512 } token ? token : throw new VoiceUnavailableException("ElevenLabs answered without a token.");
    }

    /// <summary>The voices of the key's account, its own (cloned, designed) before the premade ones.</summary>
    public async Task<IReadOnlyList<VoiceView>> VoicesAsync(string key, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/v1/voices");
        var answer = await SendAsync<VoicesAnswer>(request, key, ct);
        return (answer.Voices ?? [])
            .Where(v => KumbuOptionsValidator.IsVoiceName(v.VoiceId) && !string.IsNullOrWhiteSpace(v.Name))
            .Select(v => new VoiceView(v.VoiceId!, v.Name!.Trim(), v.Labels?.Language, v.Category ?? "other"))
            .OrderBy(v => v.Category == "premade" ? 1 : 0)
            .ToList();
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

    /// <summary>The named client: the region's host only, no redirects, no proxy beyond the system's.</summary>
    public static void Register(IServiceCollection services) =>
        services.AddHttpClient(HttpClientName, (sp, c) => c.BaseAddress = new Uri($"https://{sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Voice.Host}"))
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });

    private sealed record TokenAnswer([property: JsonPropertyName("token")] string? Token);

    private sealed record VoicesAnswer([property: JsonPropertyName("voices")] List<VoiceEntry>? Voices);

    private sealed record VoiceEntry(
        [property: JsonPropertyName("voice_id")] string? VoiceId,
        [property: JsonPropertyName("name")] string? Name,
        [property: JsonPropertyName("category")] string? Category,
        [property: JsonPropertyName("labels")] VoiceLabels? Labels);

    private sealed record VoiceLabels([property: JsonPropertyName("language")] string? Language);
}
