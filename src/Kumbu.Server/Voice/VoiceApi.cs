// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Voice;

/// <summary>
/// What the web app needs to know of voice: <c>host</c>, the one host its sockets open (the region's); the models;
/// <c>defaultVoice</c>, null when the server picks the account's first premade voice; <c>byok</c>, whether people bring
/// their own key; <c>ready</c>, whether this person has a key to use (the operator's, or their own); <c>last4</c>, the
/// last four characters of their own key, the only part ever shown again; <c>zeroRetention</c>, whether the sockets ask
/// for ElevenLabs' zero retention mode.
/// </summary>
public sealed record VoiceInfo(
    string Host, string TtsModel, string SttModel, string? DefaultVoice, bool Byok, bool Ready, string? Last4, bool ZeroRetention, string Region);

/// <summary><c>kind</c>: <c>dictation</c> or <c>reading</c>.</summary>
public sealed record VoiceTokenRequest(string Kind);

public sealed record VoiceToken(string Token);

/// <summary><c>key</c>: an ElevenLabs API key, printable ASCII without spaces, 8 to 512 characters.</summary>
public sealed record SetVoiceKeyRequest(string Key);

/// <summary>
/// Voice (voice spec, ADR 0099): the server mints single-use tokens with the operator's key or the person's own, and the
/// browser talks to ElevenLabs with them. Every endpoint answers 404 while voice isn't offered, and only a person's
/// session may call them: an agent has nothing to say into a microphone.
/// </summary>
public static class VoiceApi
{
    public const string NotOfferedSentence = "This server doesn't offer voice.";
    public const string NoKeySentence = "Save your ElevenLabs key in Settings › External › Voice first.";
    public const string MalformedSentence = "An ElevenLabs key is 8 to 512 characters, letters, digits and punctuation, without spaces.";
    public const string RefusedSentence = "ElevenLabs refused this key.";
    public const string OwnKeyRefusedSentence = "ElevenLabs refused your key; check it in Settings › External › Voice.";
    public const string OperatorKeyRefusedSentence = "ElevenLabs refused this server's key; tell its operator.";

    private static readonly TimeSpan VoicesKept = TimeSpan.FromMinutes(10);

    public static void MapVoiceApi(this IEndpointRouteBuilder app)
    {
        var voice = app.MapGroup("/api/voice").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Offered).WithMetadata(SessionOnlyMetadata.Instance);
        voice.MapGet("", InfoAsync).Errors(401, 403, 404);
        voice.MapPost("/token", TokenAsync).Errors(400, 401, 403, 404, 409, 429, 502, 503);
        voice.MapGet("/voices", VoicesAsync).Errors(401, 403, 404, 409, 429, 502, 503);
        // A key decides whose ElevenLabs account the audio goes to: a stolen remembered session must not point it at its own.
        voice.MapPut("/key", SetKeyAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 429, 503);
        voice.MapDelete("/key", RemoveKeyAsync).Errors(401, 403, 404);
    }

    private static async ValueTask<object?> Offered(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var options = context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.Voice;
        if (!options.Offered) return TypedResults.Json(new ApiError(NotOfferedSentence), statusCode: StatusCodes.Status404NotFound);
        return await next(context);
    }

    private static async Task<Ok<VoiceInfo>> InfoAsync(RequestCaller caller, VoiceKeys keys, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var voice = options.Value.Voice;
        var own = voice.ByokOffered ? await keys.GetAsync(caller.User!.Id, caller.UserKey!, ct) : null;
        return TypedResults.Ok(new VoiceInfo(
            voice.Host, voice.TtsModel, voice.SttModel, string.IsNullOrEmpty(voice.DefaultVoice) ? null : voice.DefaultVoice, voice.ByokOffered,
            voice.HasOperatorKey || own is not null, own?[^4..], voice.ZeroRetention, voice.Region));
    }

    private static async Task<Ok<VoiceToken>> TokenAsync(
        VoiceTokenRequest body, RequestCaller caller, VoiceKeys keys, ElevenLabs elevenLabs, AccountLimits limits, IOptions<KumbuOptions> options,
        CancellationToken ct)
    {
        var kind = body.Kind switch
        {
            "dictation" => VoiceKind.Dictation,
            "reading" => VoiceKind.Reading,
            _ => throw ApiErrors.BadRequest("kind is dictation or reading."),
        };
        var (key, own) = await KeyAsync(caller, keys, options.Value.Voice, ct);
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many dictations or readings started; try again in a minute.");
        return TypedResults.Ok(new VoiceToken(await CallAsync(() => elevenLabs.MintAsync(key, kind, ct), own)));
    }

    private static async Task<Ok<IReadOnlyList<VoiceView>>> VoicesAsync(
        RequestCaller caller, VoiceKeys keys, ElevenLabs elevenLabs, IMemoryCache cache, AccountLimits limits, IOptions<KumbuOptions> options,
        CancellationToken ct)
    {
        var (key, own) = await KeyAsync(caller, keys, options.Value.Voice, ct);
        // Kept per key (by a hash, never the key itself as a name in memory dumps of the cache's keys) for ten minutes.
        var name = "voice-voices:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(key)));
        if (cache.TryGetValue(name, out IReadOnlyList<VoiceView>? kept) && kept is not null) return TypedResults.Ok(kept);
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many requests to ElevenLabs; try again in a minute.");
        var voices = await CallAsync(() => elevenLabs.VoicesAsync(key, ct), own);
        cache.Set(name, voices, VoicesKept);
        return TypedResults.Ok(voices);
    }

    private static async Task<Ok<VoiceInfo>> SetKeyAsync(
        SetVoiceKeyRequest body, RequestCaller caller, VoiceKeys keys, ElevenLabs elevenLabs, AccountLimits limits, IOptions<KumbuOptions> options,
        CancellationToken ct)
    {
        if (!options.Value.Voice.ByokOffered) throw ApiErrors.BadRequest("This server doesn't take keys of your own for voice.");
        if (!IsKey(body.Key)) throw ApiErrors.BadRequest(MalformedSentence);
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many keys checked; try again in a minute.");
        // The check is a token minted and never used: free, and exactly what the key has to be able to do.
        try
        {
            await elevenLabs.MintAsync(body.Key, VoiceKind.Reading, ct);
        }
        catch (VoiceKeyRefusedException)
        {
            throw ApiErrors.BadRequest(RefusedSentence);
        }
        catch (VoiceUnavailableException e)
        {
            throw new ApiException(StatusCodes.Status503ServiceUnavailable, e.Message);
        }

        await keys.SetAsync(caller.User!.Id, caller.UserKey!, body.Key, ct);
        return await InfoAsync(caller, keys, options, ct);
    }

    private static async Task<NoContent> RemoveKeyAsync(RequestCaller caller, VoiceKeys keys, CancellationToken ct)
    {
        await keys.SetAsync(caller.User!.Id, caller.UserKey!, null, ct);
        return TypedResults.NoContent();
    }

    /// <summary>The key in force for the caller: the operator's, else their own; 409 without one.</summary>
    private static async Task<(string Key, bool Own)> KeyAsync(RequestCaller caller, VoiceKeys keys, VoiceOptions voice, CancellationToken ct)
    {
        if (voice.ReadKey() is { } operatorKey) return (operatorKey, false);
        if (voice.ByokOffered && await keys.GetAsync(caller.User!.Id, caller.UserKey!, ct) is { } own) return (own, true);
        throw new ApiException(StatusCodes.Status409Conflict, NoKeySentence);
    }

    /// <summary>ElevenLabs' refusal of the key in force says whose it was; one it couldn't be reached for, 503.</summary>
    private static async Task<T> CallAsync<T>(Func<Task<T>> call, bool own)
    {
        try
        {
            return await call();
        }
        catch (VoiceKeyRefusedException)
        {
            throw new ApiException(StatusCodes.Status502BadGateway, own ? OwnKeyRefusedSentence : OperatorKeyRefusedSentence);
        }
        catch (VoiceUnavailableException e)
        {
            throw new ApiException(StatusCodes.Status503ServiceUnavailable, e.Message);
        }
    }

    /// <summary>Printable ASCII without spaces, 8 to 512 characters: every key ElevenLabs hands out, and nothing that could
    /// break a header.</summary>
    public static bool IsKey(string? key) => key is { Length: >= 8 and <= 512 } && key.All(c => c is >= '!' and <= '~');
}
