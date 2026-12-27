// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Providers;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Voice;

/// <summary>
/// What the web app needs to know of voice: <c>host</c>, the one host its dictation socket opens (the region's); the
/// models; <c>defaultVoice</c>, null when the account's first premade voice is the default; <c>byok</c>, whether people
/// bring their own key; <c>ready</c>, whether this person has a key to use (the server's, or their own); <c>last4</c>,
/// the last four characters of their own key, the only part ever shown again; <c>zeroRetention</c>, whether ElevenLabs is
/// asked to keep nothing; <c>usage</c>, this month's use and allowances under <c>KUMBU_VOICE</c>, null without a quota;
/// <c>read</c>, <c>dictate</c>, whether a key is usable for each (under <c>KUMBU_VOICE</c> both are <c>ready</c>);
/// <c>page</c>, what the admin's connections offer this person, null under <c>KUMBU_VOICE</c>; <c>askRead</c>,
/// <c>askDictate</c>, whether she is to be told of ElevenLabs before the first use, as the key is the server's (ADR 0228).
/// </summary>
public sealed record VoiceInfo(
    string Host, string TtsModel, string SttModel, string? DefaultVoice, bool Byok, bool Ready, string? Last4, bool ZeroRetention, string Region,
    VoiceUsageView? Usage, bool Read, bool Dictate, VoicePageView? Page, bool AskRead, bool AskDictate);

/// <summary>What the admin's connections offer a person for reading aloud and for dictation.</summary>
public sealed record VoicePageView(VoiceCapabilityView Read, VoiceCapabilityView Dictate);

/// <summary><c>server</c>, a server key serves them, with this month's <c>used</c> and <c>allowed</c> in characters (reading)
/// or minutes (dictation), <c>allowed</c> null for no limit; <c>own</c>, they may bring a key of their own.</summary>
public sealed record VoiceCapabilityView(bool Server, bool Own, long? Used, long? Allowed);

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
    public const string NoKeySentence = "Save your ElevenLabs key in Settings › Services › Voice first.";
    public const string MalformedSentence = "An ElevenLabs key is 8 to 512 characters, letters, digits and punctuation, without spaces.";
    public const string RefusedSentence = "ElevenLabs refused this key.";
    public const string OwnKeyRefusedSentence = "ElevenLabs refused your key; check it in Settings › Services › Voice.";
    public const string OperatorKeyRefusedSentence = "ElevenLabs refused this server's key; tell its operator.";
    public const string PageKeyRefusedSentence = "ElevenLabs refused this server's key; ask its admin.";
    public const string VoiceRefusedSentence = "This voice can't be used; choose another in Settings › Services › Voice.";
    public const string ReadNotOfferedSentence = "Your server doesn't offer reading aloud to you; ask its admin.";
    public const string DictateNotOfferedSentence = "Your server doesn't offer dictation to you; ask its admin.";

    /// <summary>The 409 of a token or a block on the server's key before she was told of ElevenLabs (ADR 0228), as
    /// <see cref="Ai.AiApi.UntoldCode"/> for AI actions.</summary>
    public const string UntoldCode = "voice-provider-untold";
    public const string UntoldSentence = "Text or speech would go to ElevenLabs for the first time: Kumbu² asks you in the web app before that.";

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

        // The legacy allowances exist only under KUMBU_VOICE; the page's budgets are set on Admin › External providers.
        var admin = app.MapGroup("/api/admin/voice").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(LockedOffered).WithMetadata(SessionOnlyMetadata.Instance);
        admin.MapGet("", AdminListAsync).Errors(401, 403, 404);
        admin.MapPut("/users/{id}", AdminSetAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404);
    }

    private static async ValueTask<object?> Offered(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var access = context.HttpContext.RequestServices.GetRequiredService<VoiceAccess>();
        if (access.Locked)
        {
            if (!await access.OfferedAsync(context.HttpContext.RequestAborted)) return NotOffered();
        }
        else
        {
            var page = await context.HttpContext.RequestServices.GetRequiredService<ProviderStore>().ReadAsync(context.HttpContext.RequestAborted);
            if (!access.OfferedOn(page)) return NotOffered();
            context.HttpContext.Items[typeof(ProvidersView)] = page;
        }

        return await next(context);
    }

    /// <summary>The page as the filter read it: one state of it for the whole request.</summary>
    private static ProvidersView Page(HttpContext http) => (ProvidersView)http.Items[typeof(ProvidersView)]!;

    private static async ValueTask<object?> LockedOffered(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var options = context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.Voice;
        if (!options.Offered) return NotOffered();
        return await next(context);
    }

    private static JsonHttpResult<ApiError> NotOffered() => TypedResults.Json(new ApiError(NotOfferedSentence), statusCode: StatusCodes.Status404NotFound);

    private static async Task<Ok<VoiceInfo>> InfoAsync(
        HttpContext http, RequestCaller caller, VoiceAccess access, VoiceKeys keys, VoiceUsage usage, ProviderUsage budgets, AccountSettings settings,
        IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var user = caller.User!;
        var told = await ToldAsync(caller, settings, ct);
        if (access.Locked)
        {
            var setup = await access.SetupAsync(ct);
            var byok = await access.OwnKeysAsync(ct);
            var own = byok ? await keys.GetAsync(user.Id, caller.UserKey!, ct) : null;
            var operated = options.Value.Voice.HasOperatorKey;
            var ready = operated || own is not null;
            return TypedResults.Ok(new VoiceInfo(
                setup.Host, setup.TtsModel, setup.SttModel, setup.DefaultVoice, byok, ready, own?[^4..], setup.ZeroRetention, setup.Region,
                await usage.ViewAsync(user.Id, ct), ready, ready, null, operated && !told, operated && !told));
        }

        // Every answer below comes from one read of the page, so it never mixes two states of it.
        var page = Page(http);
        var pageSetup = access.SetupOn(page);
        var pageByok = access.OwnKeysOn(page);
        var pageOwn = pageByok ? await keys.GetAsync(user.Id, caller.UserKey!, ct) : null;
        var read = await access.KeyOnAsync(page, user, caller.UserKey!, Capabilities.Read, ct);
        var dictate = await access.KeyOnAsync(page, user, caller.UserKey!, Capabilities.Dictate, ct);
        var offered = new VoicePageView(await CapabilityAsync(Capabilities.Read), await CapabilityAsync(Capabilities.Dictate));
        return TypedResults.Ok(new VoiceInfo(
            pageSetup.Host, pageSetup.TtsModel, pageSetup.SttModel, pageSetup.DefaultVoice, pageByok, (read ?? dictate) is not null, pageOwn?[^4..], pageSetup.ZeroRetention,
            pageSetup.Region, null, read is not null, dictate is not null, offered, read is { Own: false } && !told, dictate is { Own: false } && !told));

        // In whole units: dictation's seconds as whole minutes used.
        async Task<VoiceCapabilityView> CapabilityAsync(string capability)
        {
            var offer = access.OfferOn(page, user, capability);
            if (!offer.Server) return new VoiceCapabilityView(false, offer.Own, null, null);
            var view = await budgets.ViewAsync(user, capability, page, ct);
            var unit = ProviderUsage.PerUnit(capability);
            return new VoiceCapabilityView(true, offer.Own, view.Used / unit, view.Allowed / unit);
        }
    }

    private static async Task<Ok<VoiceToken>> TokenAsync(
        VoiceTokenRequest body, RequestCaller caller, VoiceAccess access, VoiceMeter meter, ElevenLabs elevenLabs, AccountLimits limits, AccountSettings settings,
        CancellationToken ct)
    {
        if (body.Kind != "dictation") throw ApiErrors.BadRequest("kind is dictation.");
        var key = await KeyAsync(caller, access, Capabilities.Dictate, ct);
        if (!key.Own && !await ToldAsync(caller, settings, ct)) throw Untold();
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many dictations started; try again in a minute.");
        var setup = await access.SetupAsync(ct);
        var seconds = await Charged(() => meter.GrantDictationAsync(caller.User!, key, ct));
        return TypedResults.Ok(new VoiceToken(await CallAsync(() => elevenLabs.MintAsync(key.Key, setup, seconds, ct), key), seconds));
    }

    /// <summary>Reads one block: the voice must be on the key's filtered list, the month's characters not spent. The cost
    /// is charged once ElevenLabs says it, before its audio streams on.</summary>
    private static async Task SpeechAsync(
        SpeechRequest body, HttpContext http, RequestCaller caller, VoiceAccess access, VoiceMeter meter, ElevenLabs elevenLabs, IMemoryCache cache,
        AccountLimits limits, AccountSettings settings, CancellationToken ct)
    {
        var text = body.Text?.Trim() ?? "";
        if (text.Length is 0 or > MaxBlock) throw ApiErrors.BadRequest($"text is 1 to {MaxBlock} characters.");
        if (!KumbuOptionsValidator.IsVoiceName(body.Voice)) throw ApiErrors.BadRequest("voice is a voice's id.");
        if (body.Language is { } lang && !(lang.Length is 2 or 3 && lang.All(char.IsAsciiLetterLower))) throw ApiErrors.BadRequest("language is a language's code, such as en.");
        var key = await KeyAsync(caller, access, Capabilities.Read, ct);
        if (!key.Own && !await ToldAsync(caller, settings, ct)) throw Untold();
        if ((limits.VoiceBlock(caller.User!.Id) ?? limits.VoiceCharacters(caller.User!.Id, text.Length)) is { } retryAfter)
            throw ApiErrors.TooMany(retryAfter, "Too much read aloud at once; try again in a minute.");
        var setup = await access.SetupAsync(ct);
        // The juvenile-voice rule holds for reading too: only a voice of the filtered list, and none while it can't be loaded.
        var voices = await CallAsync(() => VoiceListAsync(key.Key, setup, elevenLabs, cache, ct), key);
        if (voices.Voices.All(v => v.Id != body.Voice)) throw ApiErrors.BadRequest(VoiceRefusedSentence);
        await Charged(async () => { await meter.CheckReadAsync(caller.User!, key, ct); return 0; });

        var (response, cost) = await CallAsync(() => elevenLabs.SpeakAsync(key.Key, setup, body.Voice, text, body.Language, ct), key);
        using (response)
        {
            // Charged even when the browser went away meanwhile: ElevenLabs bills the block once it answered.
            await meter.AddReadAsync(caller.User!, key, cost, CancellationToken.None);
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
        SampleRequest body, HttpContext http, RequestCaller caller, VoiceAccess access, VoiceMeter meter, ElevenLabs elevenLabs, IMemoryCache cache,
        AccountLimits limits, CancellationToken ct)
    {
        if (!KumbuOptionsValidator.IsVoiceName(body.Voice)) throw ApiErrors.BadRequest("voice is a voice's id.");
        if (!Samples.TryGetValue(body.Language ?? "", out var text)) throw ApiErrors.BadRequest("language is one of the interface's languages.");
        var key = await KeyAsync(caller, access, Capabilities.Read, ct);
        var setup = await access.SetupAsync(ct);
        var name = $"voice-sample:{KeyHash(key.Key)}:{setup.TtsModel}:{body.Voice}:{body.Language}";
        if (!cache.TryGetValue(name, out byte[]? audio) || audio is null)
        {
            if ((limits.VoiceBlock(caller.User!.Id) ?? limits.VoiceCharacters(caller.User!.Id, text.Length)) is { } retryAfter)
            throw ApiErrors.TooMany(retryAfter, "Too much read aloud at once; try again in a minute.");
            var voices = await CallAsync(() => VoiceListAsync(key.Key, setup, elevenLabs, cache, ct), key);
            if (voices.Voices.All(v => v.Id != body.Voice)) throw ApiErrors.BadRequest(VoiceRefusedSentence);
            await Charged(async () => { await meter.CheckReadAsync(caller.User!, key, ct); return 0; });
            var (response, cost) = await CallAsync(() => elevenLabs.SpeakAsync(key.Key, setup, body.Voice, text, body.Language, ct), key);
            // Charged once the provider answered, before its body is read, so a read cut short is charged too.
            await meter.AddReadAsync(caller.User!, key, cost, CancellationToken.None);
            using (response) audio = await response.Content.ReadAsByteArrayAsync(ct);
            cache.Set(name, audio, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = SamplesKept, Size = null });
        }

        http.Response.StatusCode = StatusCodes.Status200OK;
        http.Response.ContentType = "application/x-ndjson";
        await http.Response.Body.WriteAsync(audio, ct);
    }

    private static async Task<Ok<VoicesView>> VoicesAsync(
        RequestCaller caller, VoiceAccess access, ElevenLabs elevenLabs, IMemoryCache cache, CancellationToken ct)
    {
        // The list serves reading aloud: it is the voices a block can be read in.
        var key = await KeyAsync(caller, access, Capabilities.Read, ct);
        var setup = await access.SetupAsync(ct);
        var list = await CallAsync(() => VoiceListAsync(key.Key, setup, elevenLabs, cache, ct), key);
        return TypedResults.Ok(new VoicesView(list.Voices, list.Hidden));
    }

    /// <summary>The key's filtered voices, kept for ten minutes per key (by a hash, never the key itself) and region: the
    /// admin may move the region, and the list comes from the region's host.</summary>
    private static async Task<VoiceList> VoiceListAsync(string key, VoiceSetup setup, ElevenLabs elevenLabs, IMemoryCache cache, CancellationToken ct)
    {
        var name = $"voice-voices:{KeyHash(key)}:{setup.Region}";
        if (cache.TryGetValue(name, out VoiceList? kept) && kept is not null) return kept;
        var list = await elevenLabs.VoicesAsync(key, setup, ct);
        cache.Set(name, list, VoicesKept);
        return list;
    }

    private static async Task<Ok<VoiceInfo>> SetKeyAsync(
        SetVoiceKeyRequest body, HttpContext http, RequestCaller caller, VoiceAccess access, VoiceKeys keys, VoiceUsage usage, ProviderUsage budgets, ElevenLabs elevenLabs,
        AccountLimits limits, AccountSettings settings, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!await access.OwnKeysAsync(ct)) throw ApiErrors.BadRequest("This server doesn't take keys of your own for voice.");
        if (!IsKey(body.Key)) throw ApiErrors.BadRequest(MalformedSentence);
        if (limits.VoiceToken(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many keys checked; try again in a minute.");
        // The check is a dictation token minted and never used: free, and something the key has to be able to do.
        try
        {
            await elevenLabs.MintAsync(body.Key, await access.SetupAsync(ct), 10, ct);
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
        return await InfoAsync(http, caller, access, keys, usage, budgets, settings, options, ct);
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

    /// <summary>The key in force for the caller and <paramref name="capability"/>, as <see cref="VoiceAccess"/> resolves it; 409
    /// without one: asking for their own key where they may bring one, else saying the server doesn't offer it to them.</summary>
    private static async Task<VoiceKey> KeyAsync(RequestCaller caller, VoiceAccess access, string capability, CancellationToken ct)
    {
        if (await access.KeyForAsync(caller.User!, caller.UserKey!, capability, ct) is { } key) return key;
        if (access.Locked || (await access.OfferAsync(caller.User!, capability, ct)).Own) throw new ApiException(StatusCodes.Status409Conflict, NoKeySentence);
        throw new ApiException(StatusCodes.Status409Conflict, capability == Capabilities.Read ? ReadNotOfferedSentence : DictateNotOfferedSentence);
    }

    /// <summary>Whether she was told that what is read aloud or dictated goes to ElevenLabs on the server's key.</summary>
    private static async Task<bool> ToldAsync(RequestCaller caller, AccountSettings settings, CancellationToken ct) =>
        (await settings.ReadAsync(caller.User!.Id, caller.UserKey!, ct)).ProvidersTold.Contains(VoiceAccess.Type);

    private static ApiException Untold() => new(StatusCodes.Status409Conflict, UntoldSentence, type: VoiceAccess.Type, code: UntoldCode);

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

    /// <summary>ElevenLabs' refusal of the key in force says whose it was, and of a server key, who to tell: the operator
    /// under <c>KUMBU_VOICE</c>, the admin who set the connection otherwise; one it couldn't be reached for, 503.</summary>
    private static async Task<T> CallAsync<T>(Func<Task<T>> call, VoiceKey key)
    {
        try
        {
            return await call();
        }
        catch (VoiceKeyRefusedException)
        {
            throw new ApiException(StatusCodes.Status502BadGateway, key.Own ? OwnKeyRefusedSentence : key.Page ? PageKeyRefusedSentence : OperatorKeyRefusedSentence);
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
