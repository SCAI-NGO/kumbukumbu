// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Sockets;
using Kumbu.Server.Accounts;
using Kumbu.Server.Ai;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Voice;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Providers;

/// <summary>A provider type the admin can add: its capabilities, whether it is an endpoint (an address, no key a person
/// could bring), and the capabilities people may bring a key of their own for.</summary>
public sealed record ProviderTypeView(string Id, string Name, string KeyUrl, IReadOnlyList<string> Capabilities, bool Endpoint, IReadOnlyList<string> OwnKeys);

/// <summary>What one connection does for one capability. <c>serves</c>: <c>off</c>, <c>all</c> or <c>pick</c>, always
/// <c>off</c> without a sealing key; <c>keyLast4</c>: the row's own key's last four characters, if it has one.</summary>
public sealed record RowView(string Serves, bool Own, string? KeyLast4, bool KeyUnopenable);

/// <summary>An Ollama connection's Qwen3-Embedding size and how many minutes it keeps the model loaded (0: not kept), as it
/// embeds with them: the code's defaults where none is set.</summary>
public sealed record OllamaSettingsView(string Model, int KeepAliveMinutes);

/// <summary>A connection. <c>keyUnopenable</c>: a key is stored that the sealing key no longer opens: enter it again.
/// <c>ollama</c>: for an Ollama connection only.</summary>
public sealed record ConnectionView(
    string Id, string Type, string Label, string? Endpoint, string? KeyLast4, bool KeyUnopenable, Dictionary<string, RowView> Rows,
    OllamaSettingsView? Ollama = null);

/// <summary>The voice settings of the capability: the region and zero retention (shared by reading aloud and dictation, the
/// code's defaults where none is set), the model the admin chose or null, the default voice (reading aloud only), and the
/// code's model, which a call goes out with while none is chosen. <c>model</c> stays null until chosen, so a save of the
/// region doesn't pin the code's model of today.</summary>
public sealed record VoiceSettingsView(string Region, bool ZeroRetention, string? Model, string? DefaultVoice, string DefaultModel);

/// <summary>A capability's settings, each null without a sealing key; budgets null for no limit. <c>poolUsed</c>: this month's
/// use of everyone together, in the capability's unit (dictation in minutes). <c>groups</c>: for llm only, the curated
/// models of each price group by name. <c>voice</c>: for read and dictate only, with or without a sealing key.
/// <c>legacyDefault</c>: for embeddings only, the provider type of the default <c>.env</c> had, which vaults that never
/// chose run on until the admin names a default connection. <c>tokensPerMinute</c> and <c>pauseOverBudget</c>: for
/// embeddings only, how many tokens a person's notes may cost per minute (null: no limit), and whether a budget that is used
/// up pauses indexing rather than only warning.</summary>
public sealed record CapabilityView(
    string? DefaultConnection, long? PersonBudget, long? PoolBudget, string? MaxGroup, long PoolUsed, Dictionary<string, List<string>>? Groups,
    VoiceSettingsView? Voice = null, string? LegacyDefault = null, long? TokensPerMinute = null, bool PauseOverBudget = false);

/// <summary>Admin › External providers. <c>locked</c>: per capability, what the environment already set it up with (spec
/// §4), or null where the page decides.</summary>
public sealed record ProvidersAdminView(
    bool Sealing, bool KeysUnopenable, IReadOnlyList<ProviderTypeView> Types, IReadOnlyList<ConnectionView> Connections,
    Dictionary<string, CapabilityView> Capabilities, Dictionary<string, string?> Locked);

/// <summary><c>endpoint</c>: for an endpoint type only, an absolute http(s) address without credentials, query or path.</summary>
public sealed record CreateConnectionRequest(string? Type, string? Label, string? Endpoint = null);

public sealed record RowChange(string? Serves = null, bool? Own = null);

/// <summary>Any of them. <c>order</c>: the connection's new place in the list, from 0. <c>ollamaModel</c> (one of
/// <see cref="OllamaOptions.Models"/>) and <c>keepAliveMinutes</c> (0 to 60): an Ollama connection's semantic search.</summary>
public sealed record ChangeConnectionRequest(
    string? Label = null, int? Order = null, Dictionary<string, RowChange>? Rows = null, string? OllamaModel = null, int? KeepAliveMinutes = null);

public sealed record SetProviderKeyRequest(string? Key);

/// <summary>Replaces the capability's settings: a field left out is cleared (no default, no limit, no cap, budgets that only
/// warn). <c>tokensPerMinute</c> and <c>pauseOverBudget</c> are for embeddings only.</summary>
public sealed record SetCapabilityRequest(
    string? DefaultConnection = null, long? PersonBudget = null, long? PoolBudget = null, string? MaxGroup = null, long? TokensPerMinute = null,
    bool PauseOverBudget = false);

/// <summary>Replaces the voice settings of read or dictate, a field left out back to the code's default. <c>region</c> and
/// <c>zeroRetention</c> go to both capabilities; <c>defaultVoice</c> is for read only.</summary>
public sealed record SetVoiceSettingsRequest(string? Region = null, bool ZeroRetention = false, string? Model = null, string? DefaultVoice = null);

/// <summary>A person's settings as stored: the capabilities she is picked for, and her own budgets (−1: no limit).</summary>
public sealed record UserProvidersView(List<string> Picks, Dictionary<string, long> Budgets);

/// <summary>A person's settings (spec §10). <c>picks</c>: the capabilities she is picked for, replacing the list;
/// <c>budgets</c>: her own monthly budget per capability, −1 for no limit, null for the capability's default; a capability
/// left out stays as it was.</summary>
public sealed record SetUserProvidersRequest(List<string>? Picks = null, Dictionary<string, long?>? Budgets = null);

/// <summary>
/// Admin › External providers (the providers admin design §2–§5, §10): admins only, in their session. Keys go in and never
/// come out, but for their last four characters; they are checked with one request to the provider when saved, and need
/// a sealing key. A capability the environment set up (spec §4) refuses every write.
/// </summary>
public static class ProvidersAdminApi
{
    public const string NoSealingKeySentence = "Set a sealing key first.";
    public const string LabelSentence = "A label is 1 to 60 printable characters.";
    public const string EndpointSentence = "An address is an absolute http or https URL without credentials, query or path, e.g. http://ollama:11434.";
    public const string KeySentence = "A key is 8 to 512 characters, letters, digits and punctuation, without spaces.";
    public const string PlainTokenSentence = "A token goes only to an https address or one on this machine: it would cross the network in plain text.";
    public const string LinkLocalSentence = "An address may be any this server reaches but a link-local one or a cloud metadata service.";
    public const string AddressChangedSentence = "This connection's address changed meanwhile; check it and try again.";
    public const string NoKeySentence = "Save a key for this connection first.";
    public const string OwnEmbeddingsKeySentence = "People can bring their own key for semantic search only to TensorX in this version.";

    public const long MaxBudget = 1_000_000_000_000;

    private const string ElevenLabsType = "elevenlabs";
    private const string OllamaType = "ollama";

    private static readonly Dictionary<string, string> Names = new(StringComparer.Ordinal)
    {
        [Capabilities.Embeddings] = "Semantic search",
        [Capabilities.Read] = "Reading aloud",
        [Capabilities.Dictate] = "Dictation",
        [Capabilities.Llm] = "AI actions",
    };

    private static readonly string[] Serves = ["off", "all", "pick"];

    public static void MapProvidersAdminApi(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin/providers").AddEndpointFilter(ApiErrors.Filter).WithMetadata(SessionOnlyMetadata.Instance);
        admin.MapGet("", ViewAsync).Errors(401, 403);
        // An endpoint serves without a key: its address and who it serves decide where people's notes go, as a key does.
        admin.MapPost("/connections", CreateAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403);
        admin.MapPatch("/connections/{id}", ChangeAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409);
        admin.MapDelete("/connections/{id}", RemoveAsync).Errors(401, 403, 404);
        // A key decides whose account the provider bills and where notes go: a stolen remembered session must not set one.
        admin.MapPut("/connections/{id}/key", (string id, SetProviderKeyRequest body, [AsParameters] Deps deps, RequestCaller caller, CancellationToken ct) =>
            SetKeyAsync(id, null, body, deps, caller, ct)).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409, 429, 502);
        admin.MapPut("/connections/{id}/rows/{cap}/key", (string id, string cap, SetProviderKeyRequest body, [AsParameters] Deps deps, RequestCaller caller, CancellationToken ct) =>
            SetKeyAsync(id, cap, body, deps, caller, ct)).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409, 429, 502);
        admin.MapDelete("/connections/{id}/key", (string id, [AsParameters] Deps deps, RequestCaller caller, CancellationToken ct) =>
            RemoveKeyAsync(id, null, deps, caller, ct)).Errors(400, 401, 403, 404, 409);
        admin.MapDelete("/connections/{id}/rows/{cap}/key", (string id, string cap, [AsParameters] Deps deps, RequestCaller caller, CancellationToken ct) =>
            RemoveKeyAsync(id, cap, deps, caller, ct)).Errors(400, 401, 403, 404, 409);
        admin.MapPut("/capabilities/{cap}", SetCapabilityAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 409);
        // The region decides where people's text and voice go.
        admin.MapPut("/capabilities/{cap}/voice", SetVoiceAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 409);
        admin.MapGet("/users/{id}", UserAsync).Errors(401, 403, 404);
        admin.MapPut("/users/{id}", SetUserAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409);
    }

    /// <summary>What every handler needs, in one parameter.</summary>
    internal sealed record Deps(
        IMongoDatabase Db, ProviderStore Store, SealingKey Sealing, AiUpstreams Upstreams, VoiceAccess Voice, ElevenLabs ElevenLabs,
        Search.PageEmbeddingDrivers Embeddings, AccountLimits Limits, IOptions<KumbuOptions> Options, ILoggerFactory Logs)
    {
        public ILogger Log => Logs.CreateLogger(typeof(ProvidersAdminApi).FullName!);

        public Task<UserDocument> RequireAdminAsync(RequestCaller caller, CancellationToken ct) =>
            AdminRules.RequireAdminAsync(Db.GetCollection<UserDocument>("users"), caller.User!, ct);
    }

    /// <summary>The code's voice settings, which a call goes out with where none is set.</summary>
    private static readonly VoiceOptions VoiceDefaults = new();

    /// <summary>The code's Ollama settings, which a connection embeds with where none is set.</summary>
    private static readonly OllamaOptions OllamaDefaults = new();

    private static async Task<Ok<ProvidersAdminView>> ViewAsync(
        RequestCaller caller, [AsParameters] Deps deps, ProviderUsage usage, ModelRegistry registry, CancellationToken ct)
    {
        await deps.RequireAdminAsync(caller, ct);
        var view = await deps.Store.ReadAsync(ct);
        var sealing = view.Sealing;
        var connections = view.Connections.Select(c =>
        {
            var endpoint = ProviderTypes.Find(c.Type)?.Endpoint == true;
            return new ConnectionView(
                c.Id, c.Type, c.Label, c.Endpoint, sealing ? c.KeyLast4 : null, deps.Store.Unopenable(c, null),
                c.Rows.ToDictionary(r => r.Key, r => new RowView(
                    sealing ? r.Value.Serves : "off", r.Value.Own && !endpoint, sealing ? r.Value.KeyLast4 : null, deps.Store.Unopenable(c, r.Key))),
                Ollama(c));
        }).ToList();

        var setup = deps.Voice.Locked ? await deps.Voice.SetupAsync(ct) : deps.Voice.SetupOn(view);
        // Locked, what .env sets is the choice; otherwise what the page stored, with or without a sealing key.
        string? Chosen(string cap, string locked) => deps.Voice.Locked ? locked : view.Capabilities.GetValueOrDefault(cap)?.Model;
        var capabilities = new Dictionary<string, CapabilityView>(StringComparer.Ordinal);
        foreach (var cap in Names.Keys)
        {
            var doc = sealing ? view.Capabilities.GetValueOrDefault(cap) : null;
            var groups = sealing && cap == Capabilities.Llm
                ? PriceGroups.All.ToDictionary(g => g, g => registry.Models.Where(m => m.PriceGroup == g).Select(m => m.Name).ToList())
                : null;
            var voice = cap switch
            {
                Capabilities.Read => new VoiceSettingsView(setup.Region, setup.ZeroRetention, Chosen(cap, setup.TtsModel), setup.DefaultVoice, VoiceDefaults.TtsModel),
                Capabilities.Dictate => new VoiceSettingsView(setup.Region, setup.ZeroRetention, Chosen(cap, setup.SttModel), null, VoiceDefaults.SttModel),
                _ => null,
            };
            // Read as its type: .env may have named it otherwise (my-tx for TensorX's preset).
            var legacy = doc?.LegacyDefault is { } stored ? (await Search.EmbeddingsCarryOver.ReadNamesAsync(deps.Db, ct)).Aliases.GetValueOrDefault(stored, stored) : null;
            capabilities[cap] = new CapabilityView(
                doc?.DefaultConnection, doc?.PersonBudget, doc?.PoolBudget, doc?.MaxGroup, await usage.PoolUsedAsync(cap, ct) / ProviderUsage.PerUnit(cap), groups, voice,
                legacy, doc?.TokensPerMinute, doc?.PauseOverBudget ?? false);
        }

        return TypedResults.Ok(new ProvidersAdminView(
            sealing, connections.Any(c => c.KeyUnopenable || c.Rows.Values.Any(r => r.KeyUnopenable)),
            [.. ProviderTypes.All.Select(t => new ProviderTypeView(t.Id, t.Name, t.KeyUrl, t.Capabilities, t.Endpoint, t.OwnKeys))],
            connections, capabilities, Locked(deps.Options.Value)));
    }

    private static async Task<Created<ConnectionView>> CreateAsync(CreateConnectionRequest body, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        var type = (body.Type is null ? null : ProviderTypes.Find(body.Type)) ?? throw ApiErrors.BadRequest($"A type is one of {string.Join(", ", ProviderTypes.All.Select(t => t.Id))}.");
        CheckKeyTarget(null, Locked(deps.Options.Value), type);
        var label = Label(body.Label);
        string? endpoint = null;
        if (type.Endpoint)
        {
            // Its address is bound under the sealing key when it is added (ProviderStore.Bound): without one, it couldn't be.
            if (!deps.Sealing.Present) throw new ApiException(StatusCodes.Status409Conflict, NoSealingKeySentence);
            endpoint = Endpoint(body.Endpoint);
            await CheckNotLinkLocalAsync(endpoint, ct);
        }
        else if (body.Endpoint is not null) throw ApiErrors.BadRequest($"{type.Name} has a fixed address; only an Ollama connection takes one.");

        var c = await deps.Store.AddAsync(type.Id, label, endpoint, ct);
        deps.Log.LogInformation("admin {AdminId} changed provider connection {ConnectionId}", acting.Id, c.Id);
        return TypedResults.Created(
            $"/api/admin/providers/connections/{c.Id}",
            new ConnectionView(
                c.Id, c.Type, c.Label, c.Endpoint, null, false, c.Rows.ToDictionary(r => r.Key, r => new RowView(r.Value.Serves, r.Value.Own && !type.Endpoint, null, false)),
                Ollama(c)));
    }

    private static OllamaSettingsView? Ollama(ConnectionDocument c) => c.Type == OllamaType
        ? new OllamaSettingsView(c.OllamaModel ?? OllamaDefaults.Model, c.KeepAliveMinutes ?? (int)OllamaDefaults.KeepAlive.TotalMinutes)
        : null;

    private static async Task<NoContent> ChangeAsync(string id, ChangeConnectionRequest body, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        var view = await deps.Store.ReadAsync(ct);
        var c = Find(view, id);
        var type = ProviderTypes.Find(c.Type)!;
        var label = body.Label is null ? null : Label(body.Label);
        var locked = Locked(deps.Options.Value);
        foreach (var (cap, change) in body.Rows ?? [])
        {
            CheckCapability(cap, locked, type);
            if (change.Serves is { } serves)
            {
                if (!Serves.Contains(serves)) throw ApiErrors.BadRequest("serves is off, all or pick.");
                if (serves != "off" && !view.Sealing) throw ApiErrors.BadRequest($"{NoSealingKeySentence} Without one, no server key serves.");
            }

            if (change.Own == true && type.Endpoint) throw ApiErrors.BadRequest("People can't bring a key of their own to the admin's endpoint.");
            // Only semantic search on Mistral comes here: today's own-key store and drivers know TensorX alone.
            if (change.Own == true && !type.OwnKeys.Contains(cap)) throw ApiErrors.BadRequest(OwnEmbeddingsKeySentence);
        }

        if (body.Order is { } order && (order < 0 || order >= view.Connections.Count)) throw ApiErrors.BadRequest($"order is 0 to {view.Connections.Count - 1}.");
        if (body.OllamaModel is not null || body.KeepAliveMinutes is not null)
        {
            if (type.Id != OllamaType) throw ApiErrors.BadRequest("Only an Ollama connection has a model and a keep-alive.");
            CheckCapability(Capabilities.Embeddings, locked, type);
            if (body.OllamaModel is { } model && !OllamaOptions.Models.Contains(model)) throw ApiErrors.BadRequest($"ollamaModel is one of {string.Join(", ", OllamaOptions.Models)}.");
            if (body.KeepAliveMinutes is < 0 or > 60) throw ApiErrors.BadRequest("keepAliveMinutes is 0 to 60.");
        }

        // An endpoint whose address isn't bound (one changed in the database, or a sealing key replaced) is bound again to
        // the address the page shows once the admin switches it on: her act confirms it.
        var serving = body.Rows?.Any(r => r.Value.Serves is not (null or "off")) == true;
        var confirmed = serving && type.Endpoint && !deps.Store.Bound(c) ? await ConfirmAddressAsync(c, ct) : null;
        await deps.Store.ChangeAsync(id, doc =>
        {
            if (label is not null) doc.Label = label;
            if (body.OllamaModel is { } model) doc.OllamaModel = model;
            if (body.KeepAliveMinutes is { } minutes) doc.KeepAliveMinutes = minutes;
            // Checked on the document as written, not as read before.
            if (serving && type.Endpoint && !deps.Store.Bound(doc))
            {
                if (confirmed is null || doc.Endpoint != confirmed) throw new ApiException(StatusCodes.Status409Conflict, AddressChangedSentence);
                deps.Store.Bind(doc);
            }

            foreach (var (cap, change) in body.Rows ?? [])
            {
                if (!doc.Rows.TryGetValue(cap, out var row)) doc.Rows[cap] = row = new RowDocument();
                if (change.Serves is { } serves)
                {
                    if (serves != "off" && !type.Endpoint && deps.Store.OpenKey(doc, cap) is null) throw ApiErrors.BadRequest(NoKeySentence);
                    row.Serves = serves;
                }

                if (change.Own is { } own) row.Own = own;
            }
        }, ct);

        foreach (var (cap, change) in body.Rows ?? [])
        {
            if (change.Serves == "off") await ClearDefaultAsync(deps.Store, view, cap, id, ct);
        }

        if (body.Order is { } place)
        {
            var list = view.Connections.ToList();
            list.Remove(c);
            list.Insert(place, c);
            for (var i = 0; i < list.Count; i++)
            {
                var at = i;
                if (list[at].Order != at) await deps.Store.ChangeAsync(list[at].Id, d => d.Order = at, ct);
            }
        }

        deps.Log.LogInformation("admin {AdminId} changed provider connection {ConnectionId}", acting.Id, id);
        return TypedResults.NoContent();
    }

    /// <summary>Removes the connection, and the default of every capability that named it.</summary>
    private static async Task<NoContent> RemoveAsync(string id, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        var view = await deps.Store.ReadAsync(ct);
        Find(view, id);
        await deps.Store.RemoveAsync(id, ct);
        foreach (var cap in view.Capabilities.Where(x => x.Value.DefaultConnection == id).Select(x => x.Key))
        {
            await deps.Store.SetCapabilityAsync(cap, d => d.DefaultConnection = null, ct);
        }

        deps.Log.LogInformation("admin {AdminId} changed provider connection {ConnectionId}", acting.Id, id);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> SetKeyAsync(string id, string? cap, SetProviderKeyRequest body, [AsParameters] Deps deps, RequestCaller caller, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        var view = await deps.Store.ReadAsync(ct);
        if (!view.Sealing) throw new ApiException(StatusCodes.Status409Conflict, NoSealingKeySentence);
        var c = Find(view, id);
        var type = ProviderTypes.Find(c.Type)!;
        CheckKeyTarget(cap, Locked(deps.Options.Value), type);
        // At least 8, so that the last four characters shown never are the whole key.
        if (body.Key is not { Length: >= 8 and <= 512 } key || !key.All(ch => ch is > ' ' and <= '~')) throw ApiErrors.BadRequest(KeySentence);
        // The check sends the key to the address as stored: one that isn't bound any more is confirmed by the admin's act,
        // and bound again with the token.
        var confirmed = type.Endpoint && !deps.Store.Bound(c) ? await ConfirmAddressAsync(c, ct) : null;
        if (type.Endpoint && new Uri(c.Endpoint!) is var address && !(address.Scheme == Uri.UriSchemeHttps || address.IsLoopback)) throw ApiErrors.BadRequest(PlainTokenSentence);
        if (deps.Limits.AiKeyCheck(acting.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many keys checked; try again in a minute.");

        if (type.Id == ElevenLabsType) await CheckVoiceKeyAsync(key, deps, ct);
        else if (cap == Capabilities.Embeddings && !type.Endpoint)
        {
            // As a search query is embedded: an LLM check wouldn't show that the key may embed.
            switch (await deps.Embeddings.CheckAsync(new Search.EmbeddingConnection(c, type, "all", key), key, ct))
            {
                case Search.KeyCheck.Refused: throw ApiErrors.BadRequest($"{type.Name} refused this key.");
                case Search.KeyCheck.Unreachable: throw new ApiException(StatusCodes.Status502BadGateway, $"{type.Name} can't be reached; try again in a moment.");
            }
        }
        else
        {
            ILlmProvider provider = type.Endpoint
                ? AiUpstreams.EndpointProvider(c)
                : deps.Upstreams.Find(type.Id) ?? throw ApiErrors.BadRequest($"This server can't check a {type.Name} key.");
            switch (await provider.CheckKeyAsync(key, ct))
            {
                case KeyCheck.Refused: throw ApiErrors.BadRequest($"{type.Name} refused this key.");
                case KeyCheck.Unavailable: throw new ApiException(StatusCodes.Status502BadGateway, $"{type.Name} can't be reached; try again in a moment.");
            }
        }

        await deps.Store.ChangeAsync(id, doc =>
        {
            // The key was checked at the address read above: sealed for it, or not at all.
            if (doc.Endpoint != c.Endpoint) throw new ApiException(StatusCodes.Status409Conflict, AddressChangedSentence);
            if (confirmed is not null && !deps.Store.Bound(doc)) deps.Store.Bind(doc);
            deps.Store.SetKey(doc, cap, key);
        }, ct);
        deps.Log.LogInformation("admin {AdminId} changed provider connection {ConnectionId}", acting.Id, id);
        return TypedResults.NoContent();
    }

    /// <summary>An endpoint's address as stored, before it is bound again: still one the admin could type, and not link-local.</summary>
    private static async Task<string> ConfirmAddressAsync(ConnectionDocument c, CancellationToken ct)
    {
        if (c.Endpoint is not { } stored || Endpoint(stored) != stored) throw ApiErrors.BadRequest(EndpointSentence);
        await CheckNotLinkLocalAsync(stored, ct);
        return stored;
    }

    /// <summary>As a person's own key is checked: a dictation token minted in the page's region and never used, free and
    /// something the key has to be able to do.</summary>
    private static async Task CheckVoiceKeyAsync(string key, Deps deps, CancellationToken ct)
    {
        try
        {
            await deps.ElevenLabs.MintAsync(key, await deps.Voice.SetupAsync(ct), 10, ct);
        }
        catch (VoiceKeyRefusedException)
        {
            throw ApiErrors.BadRequest("ElevenLabs refused this key.");
        }
        catch (VoiceUnavailableException e)
        {
            throw new ApiException(StatusCodes.Status502BadGateway, e.Message);
        }
    }

    private static async Task<NoContent> RemoveKeyAsync(string id, string? cap, [AsParameters] Deps deps, RequestCaller caller, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        var view = await deps.Store.ReadAsync(ct);
        var c = Find(view, id);
        var type = ProviderTypes.Find(c.Type)!;
        CheckKeyTarget(cap, Locked(deps.Options.Value), type);
        List<string> keyless = [];
        await deps.Store.ChangeAsync(id, doc =>
        {
            deps.Store.SetKey(doc, cap, null);
            if (type.Endpoint) return;
            // A row that has no key left, its own or the connection's, can't serve: switch it off, and drop it as a default.
            keyless = [.. doc.Rows.Where(r => r.Value.Serves != "off" && r.Value.Key is null && doc.Key is null).Select(r => r.Key)];
            foreach (var k in keyless) doc.Rows[k].Serves = "off";
        }, ct);
        foreach (var k in keyless) await ClearDefaultAsync(deps.Store, view, k, id, ct);

        deps.Log.LogInformation("admin {AdminId} changed provider connection {ConnectionId}", acting.Id, id);
        return TypedResults.NoContent();
    }

    /// <summary>Clears the default connection of <paramref name="capability"/> if it names <paramref name="id"/>, which no longer serves it.</summary>
    private static async Task ClearDefaultAsync(ProviderStore store, ProvidersView view, string capability, string id, CancellationToken ct)
    {
        if (view.Capabilities.GetValueOrDefault(capability)?.DefaultConnection == id) await store.SetCapabilityAsync(capability, d => d.DefaultConnection = null, ct);
    }

    private static async Task<NoContent> SetCapabilityAsync(string cap, SetCapabilityRequest body, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        CheckCapability(cap, Locked(deps.Options.Value));
        var view = await deps.Store.ReadAsync(ct);
        if (!view.Sealing) throw new ApiException(StatusCodes.Status409Conflict, NoSealingKeySentence);
        CheckBudget(body.PersonBudget, "personBudget");
        CheckBudget(body.PoolBudget, "poolBudget");
        if ((body.TokensPerMinute is not null || body.PauseOverBudget) && cap != Capabilities.Embeddings)
        {
            throw ApiErrors.BadRequest("Only semantic search has a limit per minute, and budgets that may pause it.");
        }

        // Unlike a budget, 0 isn't offered: it would hold everything for ever, which turning the connection off says better.
        if (body.TokensPerMinute is < 1 or > MaxBudget) throw ApiErrors.BadRequest($"tokensPerMinute is 1 to {MaxBudget}, or null for no limit.");
        if (body.MaxGroup is not null && cap != Capabilities.Llm) throw ApiErrors.BadRequest("Only AI actions have a price group.");
        if (body.MaxGroup is { } group && !PriceGroups.All.Contains(group)) throw ApiErrors.BadRequest($"maxGroup is one of {string.Join(", ", PriceGroups.All)}.");
        if (body.DefaultConnection is { } chosen
            && view.Connections.FirstOrDefault(c => c.Id == chosen)?.Rows.GetValueOrDefault(cap) is not { Serves: not "off" })
        {
            throw ApiErrors.BadRequest("The default connection is one whose server key serves this capability.");
        }

        await deps.Store.SetCapabilityAsync(cap, d =>
        {
            (d.DefaultConnection, d.PersonBudget, d.PoolBudget, d.MaxGroup) = (body.DefaultConnection, body.PersonBudget, body.PoolBudget, body.MaxGroup);
            (d.TokensPerMinute, d.PauseOverBudget) = (body.TokensPerMinute, body.PauseOverBudget);
            // Only a named default connection lets the one .env had go: a save of the budgets alone would otherwise move
            // every vault that never chose to the internal model, and embed it anew, for a choice the admin never made.
            if (cap == Capabilities.Embeddings && body.DefaultConnection is not null) d.LegacyDefault = null;
        }, ct);
        deps.Log.LogInformation("admin {AdminId} changed provider capability {Capability}", acting.Id, cap);
        return TypedResults.NoContent();
    }

    /// <summary>Needs no sealing key: own keys go out with these settings too. An ElevenLabs key belongs to one region, and
    /// one connection serves both capabilities, so the region (and with it zero retention) is written to both.</summary>
    private static async Task<NoContent> SetVoiceAsync(string cap, SetVoiceSettingsRequest body, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        if (cap is not (Capabilities.Read or Capabilities.Dictate)) throw ApiErrors.BadRequest("Voice settings are for read or dictate.");
        CheckCapability(cap, Locked(deps.Options.Value));
        if (body.Region is { } region && !VoiceOptions.Hosts.ContainsKey(region)) throw ApiErrors.BadRequest($"region is one of {string.Join(", ", VoiceOptions.Hosts.Keys)}.");
        if (body.Model is { } model && !KumbuOptionsValidator.IsVoiceName(model)) throw ApiErrors.BadRequest("model is a model's id.");
        if (body.DefaultVoice is { } voice && !KumbuOptionsValidator.IsVoiceName(voice)) throw ApiErrors.BadRequest("defaultVoice is a voice's id.");
        if (body.DefaultVoice is not null && cap != Capabilities.Read) throw ApiErrors.BadRequest("Only reading aloud has a default voice.");

        foreach (var shared in new[] { Capabilities.Read, Capabilities.Dictate })
        {
            await deps.Store.SetCapabilityAsync(shared, d =>
            {
                (d.Region, d.ZeroRetention) = (body.Region, body.ZeroRetention);
                if (shared == cap) (d.Model, d.DefaultVoice) = (body.Model, body.DefaultVoice);
            }, ct);
        }

        deps.Log.LogInformation("admin {AdminId} changed provider capability {Capability}", acting.Id, cap);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<UserProvidersView>> UserAsync(string id, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        await deps.RequireAdminAsync(caller, ct);
        var target = await deps.Db.GetCollection<UserDocument>("users").Find(u => u.Id == id).FirstOrDefaultAsync(ct) ?? throw ApiErrors.NotFound("There is no such user.");
        return TypedResults.Ok(new UserProvidersView(target.ProviderPicks ?? [], target.Budgets ?? []));
    }

    private static async Task<NoContent> SetUserAsync(string id, SetUserProvidersRequest body, RequestCaller caller, [AsParameters] Deps deps, CancellationToken ct)
    {
        var acting = await deps.RequireAdminAsync(caller, ct);
        var locked = Locked(deps.Options.Value);
        foreach (var (cap, budget) in body.Budgets ?? [])
        {
            CheckCapability(cap, locked);
            if (budget != ProviderUsage.Unlimited) CheckBudget(budget, $"budgets.{cap}", "−1 for no limit, or null for the capability's default");
        }

        if (!(await deps.Store.ReadAsync(ct)).Sealing) throw new ApiException(StatusCodes.Status409Conflict, NoSealingKeySentence);
        var users = deps.Db.GetCollection<UserDocument>("users");
        var target = await users.Find(u => u.Id == id).FirstOrDefaultAsync(ct) ?? throw ApiErrors.NotFound("There is no such user.");
        if (target.Role == Roles.PrimaryAdmin && target.Id != acting.Id) throw new NotPermittedException("Only the primary admin sets the primary admin's providers.");

        // Only the picks that change are checked: a pick stored before the environment locked its capability rides along
        // untouched, dormant until the lock goes, so the person's other picks can still be changed.
        var storedPicks = target.ProviderPicks ?? [];
        foreach (var cap in (body.Picks ?? storedPicks).Except(storedPicks).Concat(storedPicks.Except(body.Picks ?? storedPicks))) CheckCapability(cap, locked);

        var update = Builders<UserDocument>.Update;
        var changes = new List<UpdateDefinition<UserDocument>>();
        if (body.Picks is { } picks) changes.Add(picks.Count == 0 ? update.Unset(u => u.ProviderPicks) : update.Set(u => u.ProviderPicks, picks.Distinct().ToList()));
        foreach (var (cap, budget) in body.Budgets ?? [])
        {
            // The capability is one of the known ids, so it is safe as a field name.
            changes.Add(budget is { } b ? update.Set("budgets." + cap, b) : update.Unset("budgets." + cap));
        }

        if (changes.Count > 0) await users.UpdateOneAsync(u => u.Id == id, update.Combine(changes), cancellationToken: ct);
        // Readers that keep the page (EmbeddingsAccess) see the new picks at once.
        if (body.Picks is not null) deps.Store.Touched();
        deps.Log.LogInformation("admin {AdminId} changed the providers of user {UserId}", acting.Id, id);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// What the environment set each capability up with (spec §4), named as the page says it; null where the page decides.
    /// Embeddings: <c>KUMBU_OLLAMA_URL</c>, a provider of <c>Kumbu:Embeddings:Providers</c>, a default other than
    /// <c>internal</c> (which names one of them, so it counts with them), or <c>KUMBU_EMBEDDINGS_BYOK</c> (TensorX); voice: <c>KUMBU_VOICE</c>.
    /// </summary>
    internal static Dictionary<string, string?> Locked(KumbuOptions options)
    {
        var embeddings = options.Embeddings;
        List<string> by = embeddings.Ollama.On
            ? ["Ollama"]
            : [.. embeddings.Providers.Select(p => string.IsNullOrWhiteSpace(p.Value.Label) ? p.Key : p.Value.Label), .. embeddings.Byok ? ["TensorX"] : Array.Empty<string>()];
        var voice = options.Voice.Enabled ? "ElevenLabs" : null;
        return new(StringComparer.Ordinal)
        {
            [Capabilities.Embeddings] = by.Count == 0 ? null : string.Join(" / ", by.Distinct()),
            [Capabilities.Read] = voice,
            [Capabilities.Dictate] = voice,
            [Capabilities.Llm] = null,
        };
    }

    /// <summary>A capability the caller may write: known, offered by <paramref name="type"/> if given, and not set up by the
    /// environment (409).</summary>
    private static void CheckCapability(string cap, Dictionary<string, string?> locked, ProviderType? type = null)
    {
        if (!Names.TryGetValue(cap, out var name)) throw ApiErrors.BadRequest("A capability is embeddings, read, dictate or llm.");
        if (type is not null && !type.Capabilities.Contains(cap)) throw ApiErrors.BadRequest($"{type.Name} doesn't offer {name.ToLowerInvariant()}.");
        if (locked[cap] is { } by) throw new ApiException(StatusCodes.Status409Conflict, $"{name} is already handled via {by} on the instance installation level.");
    }

    /// <summary>A key is set or removed for <paramref name="cap"/>, or for the whole connection if null: a connection whose
    /// every capability the environment set up is refused as that capability is (409), so the page the lock ignores stays as it was.</summary>
    private static void CheckKeyTarget(string? cap, Dictionary<string, string?> locked, ProviderType type)
    {
        if (cap is not null) CheckCapability(cap, locked, type);
        else if (type.Capabilities.All(x => locked[x] is not null)) CheckCapability(type.Capabilities[0], locked, type);
    }

    private static void CheckBudget(long? budget, string field, string orElse = "or null for no limit")
    {
        if (budget is < 0 or > MaxBudget) throw ApiErrors.BadRequest($"{field} is 0 to {MaxBudget:N0}, {orElse}.");
    }

    private static ConnectionDocument Find(ProvidersView view, string id) =>
        view.Connections.FirstOrDefault(c => c.Id == id) ?? throw ApiErrors.NotFound("There is no such connection.");

    private static string Label(string? given)
    {
        var label = given?.Trim();
        if (label is not { Length: >= 1 and <= 60 } || label.Any(ch => char.IsControl(ch) || char.GetUnicodeCategory(ch) is System.Globalization.UnicodeCategory.Format or System.Globalization.UnicodeCategory.LineSeparator or System.Globalization.UnicodeCategory.ParagraphSeparator)) throw ApiErrors.BadRequest(LabelSentence);
        return label;
    }

    /// <summary>
    /// The admin's own hardware may be on loopback or a private network, but never on a link-local address or a cloud
    /// metadata service: refused as typed and as the name resolves now. Checked when the address is saved, which binds it
    /// (<see cref="ProviderStore.Bound"/>); a name that doesn't resolve yet is taken as it is.
    /// </summary>
    private static async Task CheckNotLinkLocalAsync(string endpoint, CancellationToken ct)
    {
        var host = new Uri(endpoint).Host.Trim('[', ']');
        IPAddress[] addresses;
        if (IPAddress.TryParse(host, out var literal)) addresses = [literal];
        else
        {
            using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
            wait.CancelAfter(TimeSpan.FromSeconds(5));
            try
            {
                addresses = await Dns.GetHostAddressesAsync(host, wait.Token);
            }
            catch (Exception e) when (e is SocketException or OperationCanceledException && !ct.IsCancellationRequested)
            {
                return;
            }
        }

        if (addresses.Any(Net.PublicAddresses.IsLinkLocalOrMetadata)) throw ApiErrors.BadRequest(LinkLocalSentence);
    }

    /// <summary>As <c>KUMBU_OLLAMA_URL</c>'s rule, but without a path at all: Ollama's <c>/v1/</c> is added to it.</summary>
    private static string Endpoint(string? given)
    {
        if (given is not { Length: <= 2000 } || !Uri.TryCreate(given.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")
            || uri.Host == "" || uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "" || uri.AbsolutePath != "/")
        {
            throw ApiErrors.BadRequest(EndpointSentence);
        }

        return uri.GetLeftPart(UriPartial.Authority);
    }
}
