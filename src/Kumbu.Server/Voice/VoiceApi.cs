// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Voice;

/// <summary>
/// What the web app needs to know of voice: <c>host</c>, the one host its dictation socket opens (the region's); the
/// models; <c>defaultVoice</c>, null when the account's first premade voice is the default; <c>byok</c>, whether people
/// bring their own key; <c>ready</c>, whether this person has a key to use (the operator's, or their own); <c>last4</c>,
/// the last four characters of their own key, the only part ever shown again; <c>zeroRetention</c>, whether ElevenLabs is
/// asked to keep nothing; <c>usage</c>, this month's use and allowances, null without a quota.
/// </summary>
public sealed record VoiceInfo(
    string Host, string TtsModel, string SttModel, string? DefaultVoice, bool Byok, bool Ready, string? Last4, bool ZeroRetention, string Region,
    VoiceUsageView? Usage);

/// <summary><c>kind</c>: <c>dictation</c>, the one kind the browser opens a socket for.</summary>
public sealed record VoiceTokenRequest(string Kind);

/// <summary>A single-use token, and how long its session lasts.</summary>
public sealed record VoiceToken(string Token, int Seconds);

/// <summary>A block to read: <c>text</c>, 1 to 1,000 characters; <c>voice</c>, an id from the voice list; <c>language</c>,
/// an ISO 639-1 or 639-3 code, optional.</summary>
public sealed record SpeechRequest(string Text, string Voice, string? Language = null);

/// <summary>A voice to listen to before choosing it: <c>voice</c>, an id from the voice list; <c>language</c>, one of
/// the interface's languages.</summary>
public sealed record SampleRequest(string Voice, string Language);

/// <summary><c>key</c>: an ElevenLabs API key, printable ASCII without spaces, 8 to 512 characters.</summary>
public sealed record SetVoiceKeyRequest(string Key);

/// <summary>The voices and how many the juvenile-voice rule hid.</summary>
public sealed record VoicesView(IReadOnlyList<VoiceView> Voices, int Hidden);

/// <summary>A person's own voice allowances, each <c>"default"</c>, <c>"unlimited"</c> or a number, 0 or more:
/// <c>characters</c> of reading a month, <c>minutes</c> of dictation a month.</summary>
public sealed record SetVoiceQuotaRequest(JsonElement? Characters = null, JsonElement? Minutes = null);

/// <summary>A user's voice allowances as Admin › Users shows them: <c>characters</c> and <c>minutes</c> as set
/// (<c>"default"</c>, <c>"unlimited"</c> or a number), what applies, and this month's use.</summary>
public sealed record AdminVoiceQuotaView(string Id, string Characters, string Minutes, long? CharactersAllowed, long? MinutesAllowed, long UsedCharacters, long UsedSeconds);

/// <summary>The server's defaults and every user's allowances; only while voice runs on the operator's key.</summary>
public sealed record AdminVoiceView(long? DefaultCharacters, long? DefaultMinutes, IReadOnlyList<AdminVoiceQuotaView> Users);

/// <summary>
/// Voice (voice spec, ADR 0099): dictation through single-use tokens the server mints, reading aloud through the server,
/// with the operator's key or the person's own, under monthly quotas where the operator pays. Every endpoint answers 404
/// while voice isn't offered, and only a person's session may call them: an agent has nothing to say into a microphone.
/// </summary>
public static class VoiceApi
{
    public const string NotOfferedSentence = "This server doesn't offer voice.";
    public const string NoKeySentence = "Save your ElevenLabs key in Settings › External › Voice first.";
    public const string MalformedSentence = "An ElevenLabs key is 8 to 512 characters, letters, digits and punctuation, without spaces.";
    public const string RefusedSentence = "ElevenLabs refused this key.";
    public const string OwnKeyRefusedSentence = "ElevenLabs refused your key; check it in Settings › External › Voice.";
    public const string OperatorKeyRefusedSentence = "ElevenLabs refused this server's key; tell its operator.";
    public const string VoiceRefusedSentence = "This voice can't be used; choose another in Settings › External › Voice.";

    public const int MaxBlock = 1000;

    private static readonly TimeSpan VoicesKept = TimeSpan.FromMinutes(10);

    public static void MapVoiceApi(this IEndpointRouteBuilder app)
    {
        var voice = app.MapGroup("/api/voice").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Offered).WithMetadata(SessionOnlyMetadata.Instance);
        voice.MapGet("", InfoAsync).Errors(401, 403, 404);
        voice.MapPost("/token", TokenAsync).Errors(400, 401, 403, 404, 409, 429, 502, 503);
        voice.MapPost("/speech", SpeechAsync).Produces(StatusCodes.Status200OK, contentType: "application/x-ndjson").Errors(400, 401, 403, 404, 409, 429, 502, 503);
        voice.MapPost("/sample", SampleAsync).Produces(StatusCodes.Status200OK, contentType: "application/x-ndjson").Errors(400, 401, 403, 404, 409, 429, 502, 503);
        voice.MapGet("/voices", VoicesAsync).Errors(401, 403, 404, 409, 429, 502, 503);
        // A key decides whose ElevenLabs account the audio goes to: a stolen remembered session must not point it at its own.
        voice.MapPut("/key", SetKeyAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 429, 503);
        voice.MapDelete("/key", RemoveKeyAsync).Errors(401, 403, 404);

        var admin = app.MapGroup("/api/admin/voice").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Offered).WithMetadata(SessionOnlyMetadata.Instance);
        admin.MapGet("", AdminListAsync).Errors(401, 403, 404);
        admin.MapPut("/users/{id}", AdminSetAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404);
    }

    private static async ValueTask<object?> Offered(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var options = context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.Voice;
        if (!options.Offered) return TypedResults.Json(new ApiError(NotOfferedSentence), statusCode: StatusCodes.Status404NotFound);
        return await next(context);
    }

    private static async Task<Ok<VoiceInfo>> InfoAsync(RequestCaller caller, VoiceKeys keys, VoiceUsage usage, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var voice = options.Value.Voice;
        var own = voice.ByokOffered ? await keys.GetAsync(caller.User!.Id, caller.UserKey!, ct) : null;
        return TypedResults.Ok(new VoiceInfo(
            voice.Host, voice.TtsModel, voice.SttModel, string.IsNullOrEmpty(voice.DefaultVoice) ? null : voice.DefaultVoice, voice.ByokOffered,
            voice.HasOperatorKey || own is not null, own?[^4..], voice.ZeroRetention, voice.Region, await usage.ViewAsync(caller.User!.Id, ct)));
    }

    private static async Task<Ok<VoiceToken>> TokenAsync(
        VoiceTokenRequest body, RequestCaller caller, VoiceKeys keys, VoiceUsage usage, ElevenLabs elevenLabs, AccountLimits limits,
        IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (body.Kind != "dictation") throw ApiErrors.BadRequest("kind is dictation.");
        var (key, own) = await KeyAsync(caller, keys, options.Value.Voice, ct);
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many dictations started; try again in a minute.");
        var seconds = await Charged(() => usage.GrantSecondsAsync(caller.User!.Id, ct));
        return TypedResults.Ok(new VoiceToken(await CallAsync(() => elevenLabs.MintAsync(key, VoiceSetup.Of(options.Value.Voice), seconds, ct), own), seconds));
    }

    /// <summary>Reads one block: the voice must be on the key's filtered list, the month's characters not spent. The cost
    /// is charged once ElevenLabs says it, before its audio streams on.</summary>
    private static async Task SpeechAsync(
        SpeechRequest body, HttpContext http, RequestCaller caller, VoiceKeys keys, VoiceUsage usage, ElevenLabs elevenLabs, IMemoryCache cache,
        AccountLimits limits, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var text = body.Text?.Trim() ?? "";
        if (text.Length is 0 or > MaxBlock) throw ApiErrors.BadRequest($"text is 1 to {MaxBlock} characters.");
        if (!KumbuOptionsValidator.IsVoiceName(body.Voice)) throw ApiErrors.BadRequest("voice is a voice's id.");
        if (body.Language is { } lang && !(lang.Length is 2 or 3 && lang.All(char.IsAsciiLetterLower))) throw ApiErrors.BadRequest("language is a language's code, such as en.");
        var (key, own) = await KeyAsync(caller, keys, options.Value.Voice, ct);
        if ((limits.VoiceBlock(caller.User!.Id) ?? limits.VoiceCharacters(caller.User!.Id, text.Length)) is { } retryAfter)
            throw ApiErrors.TooMany(retryAfter, "Too much read aloud at once; try again in a minute.");
        // The juvenile-voice rule holds for reading too: only a voice of the filtered list, and none while it can't be loaded.
        var voices = await CallAsync(() => VoiceListAsync(key, VoiceSetup.Of(options.Value.Voice), elevenLabs, cache, ct), own);
        if (voices.Voices.All(v => v.Id != body.Voice)) throw ApiErrors.BadRequest(VoiceRefusedSentence);
        await Charged(async () => { await usage.CheckCharactersAsync(caller.User!.Id, ct); return 0; });

        var (response, cost) = await CallAsync(() => elevenLabs.SpeakAsync(key, VoiceSetup.Of(options.Value.Voice), body.Voice, text, body.Language, ct), own);
        using (response)
        {
            await usage.AddCharactersAsync(caller.User!.Id, cost, ct);
            http.Response.StatusCode = StatusCodes.Status200OK;
            http.Response.ContentType = "application/x-ndjson";
            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            await stream.CopyToAsync(http.Response.Body, ct);
        }
    }

    /// <summary>The sentence a voice says before it is chosen, in the interface's languages by their main tag (<c>zh</c> is
    /// the Chinese of Taiwan, <c>pt</c> the Portuguese of Brazil), as ElevenLabs names languages.</summary>
    internal static readonly IReadOnlyDictionary<string, string> Samples = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["en"] = "Hello! This is how I sound when I read your notes aloud.",
        ["de"] = "Hallo! So klinge ich, wenn ich dir deine Notizen vorlese.",
        ["fr"] = "Bonjour ! Voici ma voix quand je lis vos notes à voix haute.",
        ["es"] = "¡Hola! Así sueno cuando leo tus notas en voz alta.",
        ["it"] = "Ciao! Ecco come suono quando leggo ad alta voce le tue note.",
        ["uk"] = "Привіт! Ось як я звучу, коли читаю ваші нотатки вголос.",
        ["bg"] = "Здравейте! Така звуча, когато чета бележките Ви на глас.",
        ["ja"] = "こんにちは。ノートを読み上げるとき、私はこんな声です。",
        ["pt"] = "Oi! É assim que eu soo quando leio suas notas em voz alta.",
        ["ko"] = "안녕하세요! 노트를 소리 내어 읽어 드릴 때 제 목소리는 이래요.",
        ["zh"] = "哈囉！我念你的筆記給你聽的時候，聲音就是這樣喔。",
        ["sw"] = "Habari! Hivi ndivyo sauti yangu inavyosikika ninaposoma madokezo yako kwa sauti.",
    };

    private static readonly TimeSpan SamplesKept = TimeSpan.FromDays(1);

    /// <summary>
    /// A voice's sample sentence in the language asked, for listening before choosing (voice spec, decision 6). Kept per
    /// key, voice, model and language for a day, so each costs once: charged to whoever makes it, then free for all who
    /// share the key. The same rules as reading otherwise: the filtered list, the month's characters.
    /// </summary>
    private static async Task SampleAsync(
        SampleRequest body, HttpContext http, RequestCaller caller, VoiceKeys keys, VoiceUsage usage, ElevenLabs elevenLabs, IMemoryCache cache,
        AccountLimits limits, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!KumbuOptionsValidator.IsVoiceName(body.Voice)) throw ApiErrors.BadRequest("voice is a voice's id.");
        if (!Samples.TryGetValue(body.Language ?? "", out var text)) throw ApiErrors.BadRequest("language is one of the interface's languages.");
        var (key, own) = await KeyAsync(caller, keys, options.Value.Voice, ct);
        var name = $"voice-sample:{KeyHash(key)}:{options.Value.Voice.TtsModel}:{body.Voice}:{body.Language}";
        if (!cache.TryGetValue(name, out byte[]? audio) || audio is null)
        {
            if ((limits.VoiceBlock(caller.User!.Id) ?? limits.VoiceCharacters(caller.User!.Id, text.Length)) is { } retryAfter)
            throw ApiErrors.TooMany(retryAfter, "Too much read aloud at once; try again in a minute.");
            var voices = await CallAsync(() => VoiceListAsync(key, VoiceSetup.Of(options.Value.Voice), elevenLabs, cache, ct), own);
            if (voices.Voices.All(v => v.Id != body.Voice)) throw ApiErrors.BadRequest(VoiceRefusedSentence);
            await Charged(async () => { await usage.CheckCharactersAsync(caller.User!.Id, ct); return 0; });
            var (response, cost) = await CallAsync(() => elevenLabs.SpeakAsync(key, VoiceSetup.Of(options.Value.Voice), body.Voice, text, body.Language, ct), own);
            using (response) audio = await response.Content.ReadAsByteArrayAsync(ct);
            await usage.AddCharactersAsync(caller.User!.Id, cost, ct);
            cache.Set(name, audio, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = SamplesKept, Size = null });
        }

        http.Response.StatusCode = StatusCodes.Status200OK;
        http.Response.ContentType = "application/x-ndjson";
        await http.Response.Body.WriteAsync(audio, ct);
    }

    private static async Task<Ok<VoicesView>> VoicesAsync(
        RequestCaller caller, VoiceKeys keys, ElevenLabs elevenLabs, IMemoryCache cache, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var (key, own) = await KeyAsync(caller, keys, options.Value.Voice, ct);
        var list = await CallAsync(() => VoiceListAsync(key, VoiceSetup.Of(options.Value.Voice), elevenLabs, cache, ct), own);
        return TypedResults.Ok(new VoicesView(list.Voices, list.Hidden));
    }

    /// <summary>The key's filtered voices, kept for ten minutes per key (by a hash, never the key itself).</summary>
    private static async Task<VoiceList> VoiceListAsync(string key, VoiceSetup setup, ElevenLabs elevenLabs, IMemoryCache cache, CancellationToken ct)
    {
        var name = "voice-voices:" + KeyHash(key);
        if (cache.TryGetValue(name, out VoiceList? kept) && kept is not null) return kept;
        var list = await elevenLabs.VoicesAsync(key, setup, ct);
        cache.Set(name, list, VoicesKept);
        return list;
    }

    private static async Task<Ok<VoiceInfo>> SetKeyAsync(
        SetVoiceKeyRequest body, RequestCaller caller, VoiceKeys keys, VoiceUsage usage, ElevenLabs elevenLabs, AccountLimits limits,
        IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!options.Value.Voice.ByokOffered) throw ApiErrors.BadRequest("This server doesn't take keys of your own for voice.");
        if (!IsKey(body.Key)) throw ApiErrors.BadRequest(MalformedSentence);
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many keys checked; try again in a minute.");
        // The check is a dictation token minted and never used: free, and something the key has to be able to do.
        try
        {
            await elevenLabs.MintAsync(body.Key, VoiceSetup.Of(options.Value.Voice), 10, ct);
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
        return await InfoAsync(caller, keys, usage, options, ct);
    }

    private static async Task<NoContent> RemoveKeyAsync(RequestCaller caller, VoiceKeys keys, CancellationToken ct)
    {
        await keys.SetAsync(caller.User!.Id, caller.UserKey!, null, ct);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<AdminVoiceView>> AdminListAsync(
        RequestCaller caller, VoiceUsage usage, MongoDB.Driver.IMongoDatabase db, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        await AdminRules.RequireAdminAsync(db.GetCollection<UserDocument>("users"), caller.User!, ct);
        if (!usage.Metered) throw ApiErrors.NotFound("Voice runs on people's own keys here: there are no quotas.");
        var voice = options.Value.Voice;
        long? defaultCharacters = voice.TtsCharacters > 0 ? voice.TtsCharacters : null;
        long? defaultMinutes = voice.SttMinutes > 0 ? voice.SttMinutes : null;
        var users = (await usage.ListAsync(ct)).Select(u => new AdminVoiceQuotaView(
                u.Key, Kind(u.Value.Characters), Kind(u.Value.Minutes),
                Effective(u.Value.Characters, defaultCharacters), Effective(u.Value.Minutes, defaultMinutes), u.Value.UsedCharacters, u.Value.UsedSeconds))
            .ToList();
        return TypedResults.Ok(new AdminVoiceView(defaultCharacters, defaultMinutes, users));

        static string Kind(long? own) => own switch { null => "default", < 0 => "unlimited", { } n => n.ToString(System.Globalization.CultureInfo.InvariantCulture) };
        static long? Effective(long? own, long? fallback) => own switch { null => fallback, < 0 => null, { } n => n };
    }

    private static async Task<NoContent> AdminSetAsync(
        string id, SetVoiceQuotaRequest body, RequestCaller caller, VoiceUsage usage, MongoDB.Driver.IMongoDatabase db, CancellationToken ct)
    {
        var characters = AllowanceOf(body.Characters, "characters");
        var minutes = AllowanceOf(body.Minutes, "minutes");
        var acting = await AdminRules.RequireAdminAsync(db.GetCollection<UserDocument>("users"), caller.User!, ct);
        if (!usage.Metered) throw ApiErrors.NotFound("Voice runs on people's own keys here: there are no quotas.");
        var target = await MongoDB.Driver.IFindFluentExtensions.FirstOrDefaultAsync(
            MongoDB.Driver.IMongoCollectionExtensions.Find(db.GetCollection<UserDocument>("users"), u => u.Id == id), ct);
        if (target is null) throw ApiErrors.NotFound("There is no such user.");
        if (target.Role == Roles.PrimaryAdmin && target.Id != acting.Id) throw new NotPermittedException("Only the primary admin sets the primary admin's allowances.");
        if (!await usage.SetAsync(id, characters, minutes, ct)) throw ApiErrors.NotFound("There is no such user.");
        return TypedResults.NoContent();
    }

    private static long? AllowanceOf(JsonElement? given, string name) => given switch
    {
        { ValueKind: JsonValueKind.String } value when value.GetString() == "default" => null,
        { ValueKind: JsonValueKind.String } value when value.GetString() == "unlimited" => VoiceUsage.Unlimited,
        { ValueKind: JsonValueKind.Number } value when value.TryGetInt64(out var n) && n >= 0 => n,
        _ => throw ApiErrors.BadRequest($"'{name}' is \"default\", \"unlimited\" or a number, 0 or more."),
    };

    private static string KeyHash(string key) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)));

    /// <summary>The key in force for the caller: the operator's, else their own; 409 without one.</summary>
    private static async Task<(string Key, bool Own)> KeyAsync(RequestCaller caller, VoiceKeys keys, VoiceOptions voice, CancellationToken ct)
    {
        if (voice.ReadKey() is { } operatorKey) return (operatorKey, false);
        if (voice.ByokOffered && await keys.GetAsync(caller.User!.Id, caller.UserKey!, ct) is { } own) return (own, true);
        throw new ApiException(StatusCodes.Status409Conflict, NoKeySentence);
    }

    /// <summary>A spent allowance is 429, without a retry time: it comes back next month.</summary>
    private static async Task<T> Charged<T>(Func<Task<T>> call)
    {
        try
        {
            return await call();
        }
        catch (VoiceQuotaSpentException e)
        {
            throw new ApiException(StatusCodes.Status429TooManyRequests, e.Message, code: "voice-quota");
        }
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
