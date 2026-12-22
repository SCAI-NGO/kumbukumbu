// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Kumbu.Core.Ai;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Providers;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Ai;

/// <summary>An upstream this server offers the person; <c>shared</c>: a server key serves them on it (the providers admin
/// design §2.5); <c>ownKey</c>: they may add a key of their own for it.</summary>
public sealed record AiUpstreamView(string Id, string Name, string KeyUrl, bool Shared, bool OwnKey);

/// <summary>A connected upstream in the person's order: switched on or not, their own key's last four characters (null
/// where only the operator's shared key serves it), and why its models couldn't be listed, if they couldn't (<c>key</c>
/// or <c>unavailable</c>).</summary>
public sealed record AiConnectedView(string Id, bool On, string? Last4, string? Problem);

/// <summary>A model the person can use, from the first upstream in their order that offers it.</summary>
public sealed record AiModelView(string Id, string Name, string Creator, string Upstream, IReadOnlyList<string> Efforts, IReadOnlyDictionary<string, int> Scores);

/// <summary>What a level resolves to: the model, its upstream and effort, whether pinned; or why there is none.</summary>
public sealed record AiResolvedView(string? Model, string? Name, string? Upstream, string? UpstreamName, string? Effort, bool Pinned, string? Reason);

/// <summary>What the web app needs of AI actions (the API note of the AI actions plan): the upstreams this server offers,
/// the person's connected ones in their order, the models they can use, their pins and what each level resolves to, the
/// level last used per action, the Translate targets, the personal glossary, the prompts run last; <c>budget</c>: this
/// month's tokens on the server's keys, null where none serves them; <c>maxGroup</c>: the price group those keys reach.</summary>
public sealed record AiView(
    IReadOnlyList<AiUpstreamView> Upstreams, IReadOnlyList<AiConnectedView> Connected, IReadOnlyList<AiModelView> Models,
    IReadOnlyDictionary<string, LevelPin> Pins, IReadOnlyDictionary<string, AiResolvedView> Resolved, bool AdultMode,
    IReadOnlyDictionary<string, string> Remembered, IReadOnlyList<string> Targets, IReadOnlyList<AiGlossaryRow> Glossary,
    IReadOnlyList<string> RecentPrompts, UsageView? Budget, string? MaxGroup);

/// <summary>A vault's AI setup for the caller: whether it is adult and whether they may change that and the policy (its owner),
/// their personal overrides, and what each level resolves to there; <c>policy</c>: what its owner allows, null for no
/// limit, with every provider and maker there is to choose from.</summary>
public sealed record AiVaultView(
    bool Adult, bool CanMarkAdult, IReadOnlyDictionary<string, LevelOverride> Overrides, IReadOnlyDictionary<string, AiResolvedView> Resolved,
    AiPolicy? Policy, IReadOnlyList<AiChoiceView> Providers, IReadOnlyList<AiChoiceView> Makers);

public sealed record AiChoiceView(string Id, string Name);

/// <summary>The owner's policy, replaced whole: both lists null lift it. <c>was</c>: the one it replaces, null for none,
/// refused (409) if another is stored by now, so that a page read earlier never lifts a limit set since. A field it
/// doesn't know is refused, as a mistyped list would lift one.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SetAiPolicyRequest(IReadOnlyList<string>? Providers = null, IReadOnlyList<string>? Makers = null, AiPolicy? Was = null);

/// <summary><c>adult</c>: the owner's mark; <c>overrides</c>: the caller's own, per level, replaced whole (a level left out
/// inherits); <c>policy</c>: the owner's; what is left out stays as it is.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SetAiVaultRequest(bool? Adult = null, Dictionary<string, LevelOverride>? Overrides = null, SetAiPolicyRequest? Policy = null);

/// <summary>A custom prompt as the bee menu and the prompt sheet list it: where it is, its name, text, mode and level, and
/// why it can't run, if it can't. <c>shared</c>: its vault is shared with the caller; <c>acceptance</c>: null where only
/// she could ever change it, else <c>accepted</c>, <c>new</c> or <c>changed</c> (ADR 0213), and until it is accepted its
/// text stays out; <c>changedBy</c>: who last changed it, for one that has to be accepted; <c>resolved</c>: what each level
/// resolves to for it on a note of the vault asked for, where its own vault's rules (ADR 0214) hold as well, else null.</summary>
public sealed record AiPromptView(
    string Path, string Name, string Text, string Mode, string Level, string Version, string? Problem, bool Shared, string? Acceptance, string? ChangedBy,
    IReadOnlyDictionary<string, AiResolvedView>? Resolved);

/// <summary>What the caller accepts (ADR 0213): the prompt's note as it is stored, properties included; <c>before</c>: the text
/// she accepted last, if another is stored now and it was kept.</summary>
public sealed record AiPromptAcceptanceView(string Path, string Text, string? Before, string Acceptance, string ChangedBy);

/// <summary><c>text</c>: the note's text as she was shown it; accepted only while it is the one stored.</summary>
public sealed record AcceptPromptRequest(string Path, string Text);

/// <summary>A custom prompt to run: a saved one by its <c>path</c>, or an unsaved one by its <c>text</c> and <c>mode</c>,
/// run once as it stands; with a <c>path</c> beside it, the saved prompt it was edited from, whose rules hold for it.</summary>
public sealed record AiPromptRef(string? Path = null, string? Text = null, string? Mode = null);

public sealed record AiGlossaryRow(string Term, string Note);

/// <summary>A note a vault's glossary (<c>kind</c> <c>glossary</c>) or fixed translations (<c>translations</c>) come from:
/// how many terms or rows it gave, and why it gave none, if it didn't; then what it gave, for the studio's tables:
/// <c>targets</c> the translation columns (none for a glossary), <c>rows</c> each the term and then the note or one
/// entry per target (null where empty).</summary>
public sealed record AiGlossarySourceView(
    string Path, string Kind, int Count, string? Problem, IReadOnlyList<string> Targets, IReadOnlyList<IReadOnlyList<string?>> Rows);

public sealed record SetAiKeyRequest(string Key);

public sealed record AiUpstreamSetting(string Id, bool On);

/// <summary>Each part optional and replaced whole: <c>pins</c> per level (a level left out is Auto), <c>upstreams</c> the
/// connected ones in their new order with their switches, <c>glossary</c>; <c>forget</c>: actions whose remembered level
/// goes (a prompt saved with a new level).</summary>
public sealed record SetAiSettingsRequest(
    Dictionary<string, LevelPin>? Pins = null, List<AiUpstreamSetting>? Upstreams = null, List<AiGlossaryRow>? Glossary = null, List<string>? Forget = null);

public sealed record AiRunRequest(string Vault, string Path, string Version, string Action, string Level, string? Target = null, AiPromptRef? Prompt = null, AiSelection? Selection = null,
    IReadOnlyList<AiLinkRef>? Links = null);

/// <summary>The part of the note a run works on: UTF-16 offsets into its text at the version the run names, never the text
/// itself, so what goes out is always the stored note's (deepened AI actions spec §1).</summary>
public sealed record AiSelection(int From, int To);

/// <summary>
/// AI actions (AI actions spec, more AI providers spec, ADRs 0178 and 0183 to 0186): a person runs an action on a note, the
/// server resolves the level to a model of one of their upstreams, sends the note's body there with their own key and
/// streams the answer back as NDJSON. Session only: an agent has its own model. Every endpoint answers 404 while the server
/// doesn't offer AI actions. Note content, prompts and keys are never logged.
/// </summary>
public static class AiApi
{
    public const string NotOfferedSentence = "This server doesn't offer AI actions.";
    public const string MalformedSentence = "A key is 8 to 512 characters, letters, digits and punctuation, without spaces.";
    public const string RefusedSentence = "The provider refused this key.";
    public const string ChangedSentence = "The note changed meanwhile.";
    public const string BudgetCode = "ai-budget";
    public const string BudgetPersonSentence = "Your AI budget on this server is used up";
    public const string BudgetEveryoneSentence = "The AI budget for everyone on this server is used up";
    public const string NotForAiSentence = "This note is Not for AI.";
    public const string NotForAiSourceSentence = "This note is Not for AI, so it isn't used.";
    public const string NotForAiPromptSentence = "This prompt is Not for AI.";
    public const string UnacceptedCode = "ai-prompt-unaccepted";
    public const string UnacceptedSentence = "Others can change this prompt. Read it and accept it before it runs.";
    public const string UnusablePromptSentence = "Its properties name a mode or level that doesn't exist, or it has no text.";
    public const string PromptChangedSentence = "The prompt changed meanwhile. Read it as it is now.";
    public const string NoPromptSentence = "A saved prompt is a note in Prompts/ of one of your vaults, or of one shared with you.";
    public const string VaultChangedSentence = "The vault was read again meanwhile. Run it again.";
    public const string PolicyChangedSentence = "The limits of this vault changed meanwhile. Look at them as they are now.";
    public const string AdultOffSentence = "This server has adult mode off, so adult vaults have no AI actions.";

    public const string TooLongSystemSentence = "Your prompt and your personal glossary are too long for an AI action together; shorten one of them.";

    public const int MaxBody = 400_000;

    /// <summary>The longest system text: the prompt, the rules, the glossary and the fixed translations together.</summary>
    public const int MaxSystem = 50_000;

    /// <summary>The longest note of a prompt that has to be accepted (the prompt and its properties), and how many of them one
    /// vault lists: other people fill that folder.</summary>
    public const int MaxAcceptable = 22_000;
    public const int MaxListed = 200;

    public const int MaxTargets = 8;
    public const int MaxGlossary = 300;

    private static readonly TimeSpan ModelsKept = TimeSpan.FromDays(1);

    internal static readonly string[] LevelNames = ["quick", "balanced", "thorough"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void MapAiApi(this IEndpointRouteBuilder app)
    {
        var ai = app.MapGroup("/api/ai").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Offered).WithMetadata(SessionOnlyMetadata.Instance);
        ai.MapGet("", InfoAsync).Errors(401, 403, 404);
        ai.MapPut("/keys/{provider}", SetKeyAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 429, 502);
        ai.MapDelete("/keys/{provider}", RemoveKeyAsync).Errors(401, 403, 404);
        ai.MapPut("/settings", SetSettingsAsync).Errors(400, 401, 403, 404);
        ai.MapGet("/vaults/{vault}", VaultAsync).Errors(401, 403, 404);
        ai.MapPut("/vaults/{vault}", SetVaultAsync).Errors(400, 401, 403, 404, 409);
        ai.MapGet("/prompts", PromptsAsync).Errors(401, 403, 404);
        ai.MapGet("/prompts/acceptance", AcceptanceAsync).Errors(400, 401, 403, 404);
        ai.MapPost("/prompts/accept", AcceptAsync).Errors(400, 401, 403, 404, 409);
        ai.MapGet("/glossary", GlossarySourcesAsync).Errors(400, 401, 403, 404);
        ai.MapGet("/links", LinksAsync).Errors(400, 401, 403, 404, 409);
        ai.MapPost("/run", RunAsync).Produces(StatusCodes.Status200OK, contentType: "application/x-ndjson").Errors(400, 401, 403, 404, 409, 413, 429);
    }

    private static async ValueTask<object?> Offered(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var options = context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.AiActions;
        if (!options.Enabled) return TypedResults.Json(new ApiError(NotOfferedSentence), statusCode: StatusCodes.Status404NotFound);
        return await next(context);
    }

    /// <summary>
    /// Every model of the person's switched-on upstreams, in their order, matched to the registry; an upstream whose models
    /// can't be listed adds none and says why. Lists are kept a day per upstream and key (by a hash, never the key).
    /// </summary>
    internal static async Task<(List<Offer> Offers, Dictionary<string, string> Problems)> OffersAsync(
        User user, AiState state, AiUpstreams upstreams, ModelRegistry registry, IMemoryCache cache, CancellationToken ct)
    {
        var offers = new List<Offer>();
        var problems = new Dictionary<string, string>();
        var offered = await upstreams.OfferedAsync(user, ct);
        foreach (var u in (await upstreams.OrderAsync(user, state, ct)).Where(u => u.On))
        {
            if (offered.FirstOrDefault(p => p.Id == u.Id) is not { } provider || await upstreams.KeyForAsync(user, state, u.Id, ct) is not { Key: var key, Server: var server }) continue;
            var name = $"ai-models:{u.Id}:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(key)))}";
            if (!cache.TryGetValue(name, out IReadOnlyList<string>? names) || names is null)
            {
                try
                {
                    names = await provider.ListModelsAsync(key, ct);
                    cache.Set(name, names, ModelsKept);
                }
                catch (LlmUnavailableException e)
                {
                    problems[u.Id] = e.Refused ? LlmErrors.Key : LlmErrors.Unavailable;
                    continue;
                }
            }

            foreach (var n in names)
            {
                var model = registry.Match(u.Id, n);
                // Only the curated models (the registry's), but every model of the admin's own server, which no registry lists.
                if (model.Kind == "chat" && (registry.Find(model.Id) is not null || AiUpstreams.IsEndpoint(u.Id))) offers.Add(new Offer(u.Id, provider.Name, model, n, server, AiUpstreams.IsEndpoint(u.Id)));
            }
        }

        return (offers, problems);
    }

    private static AiResolvedView ViewOf(Resolved r) => r.Offer is { } o
        ? new AiResolvedView(o.Model.Id, o.Model.Name, o.Upstream, o.UpstreamName, r.Effort, r.Pinned, null)
        : new AiResolvedView(null, null, null, null, null, false, r.Reason);

    private static Dictionary<string, AiResolvedView> ResolveAll(List<Offer> offers, ModelRegistry registry, AiState state, VaultRules rules, string? vaultId, string? maxGroup) =>
        LevelNames.ToDictionary(l => l, l => ViewOf(LevelResolver.Resolve(
            offers, registry, rules, l, state.Levels.GetValueOrDefault(l), vaultId is null ? null : state.VaultLevels.GetValueOrDefault(vaultId)?.GetValueOrDefault(l), maxGroup)));

    private static async Task<Ok<AiView>> InfoAsync(
        RequestCaller caller, EncryptedNoteStore notes, AiStore store, AiUpstreams upstreams, ModelRegistry registry, IMemoryCache cache,
        IOptions<KumbuOptions> options, ProviderUsage usage, CancellationToken ct)
    {
        var state = await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct);
        // Prompts are named by their path: only those in vaults the caller sees now, so a hidden discreet vault's name
        // isn't in the answer.
        var vaults = (await notes.UnlockedVaultsAsync(ct)).Select(v => v.Name).ToHashSet(StringComparer.Ordinal);
        bool Seen(string path) => vaults.Contains(path.TrimStart('/').Split('/')[0]);
        var (offers, problems) = await OffersAsync(caller.User, state, upstreams, registry, cache, ct);
        var views = new List<AiUpstreamView>();
        foreach (var p in await upstreams.OfferedAsync(caller.User, ct))
        {
            views.Add(new AiUpstreamView(p.Id, p.Name, p.KeyUrl, await upstreams.KeyForAsync(caller.User, AiState.Empty(), p.Id, ct) is not null,
                await upstreams.OwnKeysAsync(p.Id, ct)));
        }

        var maxGroup = await upstreams.MaxGroupAsync(ct);

        // A key of her own that the type no longer allows is not used, so its last four characters aren't shown either.
        var ownAllowed = views.Where(v => v.OwnKey).Select(v => v.Id).ToHashSet();
        return TypedResults.Ok(new AiView(
            views,
            [.. (await upstreams.OrderAsync(caller.User, state, ct)).Select(u => new AiConnectedView(
                u.Id, u.On, ownAllowed.Contains(u.Id) ? state.Keys.GetValueOrDefault(u.Id)?[^4..] : null, problems.GetValueOrDefault(u.Id)))],
            [.. offers.GroupBy(o => o.Model.Id).Select(g => g.First()).Select(o => new AiModelView(o.Model.Id, o.Model.Name, o.Model.Creator, o.Upstream, o.Model.Efforts, o.Model.Scores))],
            state.Levels.ToDictionary(),
            ResolveAll(offers, registry, state, VaultRules.None, vaultId: null, maxGroup),
            options.Value.AiActions.AdultMode,
            state.Remembered.Where(r => !r.Key.StartsWith("prompt:", StringComparison.Ordinal) || Seen(r.Key["prompt:".Length..])).ToDictionary(),
            state.Targets,
            [.. state.Glossary.Select(g => new AiGlossaryRow(g.Term, g.Note))],
            [.. state.RecentPrompts.Where(Seen)],
            views.Any(v => v.Shared && !AiUpstreams.IsEndpoint(v.Id)) ? await usage.ViewAsync(caller.User, Capabilities.Llm, ct) : null,
            maxGroup));
    }

    private static async Task<VaultAccess> AccessAsync(string vault, EncryptedNoteStore notes, CancellationToken ct) =>
        (await notes.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == vault) ?? throw ApiErrors.NotFound($"There is no vault '{vault}'.");

    private static async Task<Ok<AiVaultView>> VaultAsync(
        string vault, RequestCaller caller, EncryptedNoteStore notes, AiStore store, AiUpstreams upstreams, ModelRegistry registry,
        IMemoryCache cache, CancellationToken ct)
    {
        var access = await AccessAsync(vault, notes, ct);
        var state = await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct);
        var (offers, _) = await OffersAsync(caller.User, state, upstreams, registry, cache, ct);
        return TypedResults.Ok(new AiVaultView(
            access.Vault.Adult, access.IsOwner && access.Membership is null,
            state.VaultLevels.GetValueOrDefault(access.Id) ?? [],
            ResolveAll(offers, registry, state, VaultRules.Of(access), access.Id, await upstreams.MaxGroupAsync(ct)),
            access.Vault.AiPolicy,
            [.. AiPolicy.AllProviders.Select(p => new AiChoiceView(p.Id, p.Name))],
            [.. registry.Makers.Select(m => new AiChoiceView(m.Id, m.Name))]));
    }

    private static void CheckAllowed(IReadOnlyList<string>? given, IEnumerable<string> known, IReadOnlyList<string>? stored)
    {
        if (given is null) return;
        if (given.Count == 0) throw ApiErrors.BadRequest("Allow at least one. To keep AI away from a vault, mark it Not for AI.");
        // One stored before may have left the registry since; it can stay.
        if (given.Except(known.Concat(stored ?? []), StringComparer.Ordinal).Any() || given.Distinct(StringComparer.Ordinal).Count() != given.Count)
        {
            throw ApiErrors.BadRequest("A policy names providers and makers this server knows, each once.");
        }
    }

    /// <summary>The owner's adult mark (ADR 0186) and policy (ADR 0214), for everyone; the caller's own overrides, for them alone.</summary>
    private static async Task<NoContent> SetVaultAsync(
        string vault, SetAiVaultRequest body, RequestCaller caller, EncryptedNoteStore notes, VaultCatalog catalog, AiStore store, ModelRegistry registry,
        IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var access = await AccessAsync(vault, notes, ct);
        if (body.Overrides is { } overrides)
        {
            foreach (var (level, o) in overrides)
            {
                if (!LevelNames.Contains(level)) throw ApiErrors.BadRequest("A level is quick, balanced or thorough.");
                if (o is null || (o.Auto == (o.Pin is not null))) throw ApiErrors.BadRequest("An override is Auto or a pinned model.");
                if (o.Pin is { } pin) CheckPin(pin, registry);
            }
        }

        if (body.Adult is { } adult)
        {
            if (!access.IsOwner || access.Membership is not null) throw new ApiException(StatusCodes.Status403Forbidden, "Only the vault's owner marks it adult.");
            if (adult && !options.Value.AiActions.AdultMode) throw new ApiException(StatusCodes.Status403Forbidden, AdultOffSentence);
        }

        if (body.Policy is { } policy)
        {
            if (!IsHers(access)) throw new ApiException(StatusCodes.Status403Forbidden, "Only the vault's owner limits its AI providers and models.");
            CheckAllowed(policy.Providers, AiPolicy.AllProviders.Select(p => p.Id), access.Vault.AiPolicy?.Providers);
            CheckAllowed(policy.Makers, registry.Makers.Select(m => m.Id), access.Vault.AiPolicy?.Makers);
            var next = policy is { Providers: null, Makers: null } ? null : new AiPolicy(policy.Providers, policy.Makers);
            await catalog.SetAiPolicyAsync(access.Vault, now => AiPolicy.Same(now, policy.Was) ? next : throw new ApiException(StatusCodes.Status409Conflict, PolicyChangedSentence), ct);
        }

        if (body.Adult is { } mark) await catalog.SetAdultAsync(access.Vault, mark, ct);

        if (body.Overrides is { } given)
        {
            await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s =>
            {
                if (given.Count == 0) s.VaultLevels.Remove(access.Id);
                else s.VaultLevels[access.Id] = new Dictionary<string, LevelOverride>(given);
            }, ct);
        }

        return TypedResults.NoContent();
    }

    /// <summary>A pin names a model the registry knows, or one of the admin's own server (no registry lists those), and an
    /// effort the model takes. Uncurated models of the providers are never offered, so never pinned either.</summary>
    private static void CheckPin(LevelPin pin, ModelRegistry registry)
    {
        if (pin.Model is not { Length: >= 3 and <= 200 } || !pin.Model.Contains('/')) throw ApiErrors.BadRequest("A pinned model is a model's id.");
        if (registry.Find(pin.Model) is null && !AiUpstreams.IsEndpoint(pin.Model)) throw ApiErrors.BadRequest("Only the curated models can be pinned.");
        if (registry.Find(pin.Model) is { } known && pin.Effort is { } e && !known.Efforts.Contains(e))
        {
            throw ApiErrors.BadRequest($"{known.Name} takes the efforts {string.Join(", ", known.Efforts)}.");
        }
    }

    private static async Task<NoContent> SetKeyAsync(
        string provider, SetAiKeyRequest body, RequestCaller caller, AiStore store, AiUpstreams upstreams, AccountLimits limits,
        CancellationToken ct)
    {
        var p = upstreams.Find(provider) ?? throw ApiErrors.NotFound($"This server offers no provider '{provider}'.");
        if (!await upstreams.OwnKeysAsync(p.Id, ct)) throw ApiErrors.NotFound($"This server doesn't let people add their own key for '{provider}'.");
        if (body.Key is not { Length: >= 8 and <= 512 } key || !key.All(c => c is > ' ' and <= '~')) throw ApiErrors.BadRequest(MalformedSentence);
        if (limits.AiKeyCheck(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many keys checked; try again in a minute.");
        switch (await p.CheckKeyAsync(key, ct))
        {
            case KeyCheck.Refused: throw ApiErrors.BadRequest(RefusedSentence);
            case KeyCheck.Unavailable: throw new ApiException(StatusCodes.Status502BadGateway, $"{p.Name} can't be reached; try again in a moment.");
        }

        await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s =>
        {
            s.Keys[p.Id] = key;
            if (s.Upstreams.All(u => u.Id != p.Id)) s.Upstreams.Add(new AiUpstreamSetting(p.Id, true));
        }, ct);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> RemoveKeyAsync(string provider, RequestCaller caller, AiStore store, AiUpstreams upstreams, CancellationToken ct)
    {
        var served = await upstreams.KeyForAsync(caller.User!, AiState.Empty(), provider, ct) is not null;
        await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s =>
        {
            s.Keys.Remove(provider);
            if (!served) s.Upstreams.RemoveAll(u => u.Id == provider);
        }, ct);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> SetSettingsAsync(
        SetAiSettingsRequest body, RequestCaller caller, AiStore store, AiUpstreams upstreams, ModelRegistry registry, CancellationToken ct)
    {
        foreach (var (level, pin) in body.Pins ?? [])
        {
            if (!LevelNames.Contains(level)) throw ApiErrors.BadRequest("A level is quick, balanced or thorough.");
            if (pin is null) throw ApiErrors.BadRequest("Leave a level out to set it to Auto.");
            CheckPin(pin, registry);
        }

        if (body.Glossary is { } glossary)
        {
            if (glossary.Count > MaxGlossary) throw ApiErrors.BadRequest($"A glossary holds at most {MaxGlossary} terms.");
            if (glossary.Any(g => g is null || g.Term?.Trim() is not { Length: >= 1 and <= Glossary.MaxTerm } || (g.Note?.Length ?? 0) > Glossary.MaxNote))
            {
                throw ApiErrors.BadRequest("A term is 1 to 100 characters, what it is at most 200.");
            }
        }

        // The connected upstreams as they are now: the order handed in names each once.
        var connected = body.Upstreams is null ? null
            : (await upstreams.OrderAsync(caller.User!, await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct), ct)).Select(u => u.Id).Order().ToList();
        await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s =>
        {
            if (body.Pins is { } pins) { s.Levels.Clear(); foreach (var (k, v) in pins) s.Levels[k] = v; }
            if (body.Upstreams is { } order)
            {
                if (order.Select(u => u.Id).Order().SequenceEqual(connected!) is false)
                {
                    throw ApiErrors.BadRequest("upstreams lists every connected provider once, in the new order.");
                }

                s.Upstreams.Clear();
                s.Upstreams.AddRange(order);
            }

            if (body.Glossary is { } g) { s.Glossary.Clear(); s.Glossary.AddRange(g.Select(t => new GlossaryTerm(t.Term.Trim(), t.Note?.Trim() ?? ""))); }
            foreach (var action in body.Forget ?? []) s.Remembered.Remove(action);
        }, ct);
        return TypedResults.NoContent();
    }

    /// <summary>
    /// Runs an action on a note (spec §10.1): refused before streaming when the note is gone, changed since the browser
    /// read it, Not for AI, too long, or the caller has no key or too many runs; then NDJSON frames until done, an error,
    /// or the browser going away, which cancels the call.
    /// </summary>
    private static async Task RunAsync(
        AiRunRequest body, HttpContext http, RequestCaller caller, EncryptedNoteStore notes, VaultCatalog catalog, AiStore store, AiRuns runs,
        AiUpstreams upstreams, ProviderUsage usage, ModelRegistry registry, IMemoryCache cache, IOptions<KumbuOptions> options, ILoggerFactory logs, CancellationToken ct)
    {
        var userId = caller.User!.Id;
        var state = await store.ReadAsync(userId, caller.UserKey!, ct);
        var custom = body.Action == "prompt" ? await PromptAsync(body.Prompt, notes, catalog, state, ct) : null;
        var action = custom is not null
            ? new AiAction(custom.Value.Key, custom.Value.Prompt.Text, custom.Value.Prompt.Mode, custom.Value.Prompt.Level, 64_000)
            : ActionPrompts.Find(body.Action ?? "") ?? throw ApiErrors.BadRequest("action is proofread, fair-copy, summary, translate or prompt.");
        if (!LevelNames.Contains(body.Level)) throw ApiErrors.BadRequest("level is quick, balanced or thorough.");
        var target = body.Target?.Trim();
        if (action.Id == "translate" && target is not { Length: >= 1 and <= 100 }) throw ApiErrors.BadRequest("target is 1 to 100 characters.");
        if (action.Id != "translate") target = null;

        var path = ApiPaths.Parse(body.Vault ?? "", body.Path, note: true);
        var note = await notes.GetAsync(path, ct) ?? throw ApiErrors.NotFound($"There is no note {path.Value}.");
        if (note.Version != body.Version) throw new ApiException(StatusCodes.Status409Conflict, ChangedSentence);
        if (await VaultNotForAiAsync(notes, path.Segments[0], ct) || note.NotForAi.Mine || note.NotForAi.Owner)
        {
            throw new ApiException(StatusCodes.Status403Forbidden, NotForAiSentence);
        }

        var passage = body.Selection is not null;
        var body0 = body.Selection is { } range
            ? ActionPrompts.Passage(note.Content, range.From, range.To) ?? throw ApiErrors.BadRequest("selection is a range of the note's text below its properties, and not blank.")
            : ActionPrompts.Split(note.Content).Body;
        // A result on a selection replaces it, whatever the action's or the prompt's own mode; "show" stays Copy only.
        if (passage && action.Mode != AiMode.Show) action = action with { Mode = AiMode.Replace };
        if (body0.Length > MaxBody) throw new ApiException(StatusCodes.Status413PayloadTooLarge, "This note is too long for an AI action.");

        var access = await AccessAsync(path.Segments[0], notes, ct);
        IReadOnlyList<LinkedNote> linked = [];
        if (body.Links is { Count: > 0 } links)
        {
            if (passage) throw ApiErrors.BadRequest(LinkedNotes.WithSelectionSentence);
            if (custom?.Others == true) throw ApiErrors.BadRequest(LinkedNotes.WithSharedPromptSentence);
            if (access.Vault.Kind == VaultKinds.WebDav) throw ApiErrors.BadRequest(LinkedNotes.OnDriveSentence);
            linked = await LinkedNotes.ReadAsync(notes, note, links, ct);
            if (body0.Length + linked.Sum(l => l.Body.Length) > MaxBody) throw new ApiException(StatusCodes.Status413PayloadTooLarge, LinkedNotes.TooLongSentence);
        }

        var (offers, _) = await OffersAsync(caller.User, state, upstreams, registry, cache, ct);
        var maxGroup = await upstreams.MaxGroupAsync(ct);
        // Listing the models can take a while: a vault read again meanwhile may have other rules by now, unknown to the object
        // this run holds; a change made through that object shows in it.
        if (new[] { access, custom?.Vault }.OfType<VaultAccess>().Any(v => !ReferenceEquals(catalog.Current(v.Id), v.Vault)))
        {
            throw new ApiException(StatusCodes.Status409Conflict, VaultChangedSentence);
        }

        // A prompt's text goes to the provider too, so its vault's rules hold beside the note's.
        var rules = VaultRules.Of(access, custom?.Vault);
        if (rules.Adult && !options.Value.AiActions.AdultMode) throw new ApiException(StatusCodes.Status403Forbidden, AdultOffSentence);

        var resolved = LevelResolver.Resolve(offers, registry, rules, body.Level, state.Levels.GetValueOrDefault(body.Level), state.VaultLevels.GetValueOrDefault(access.Id)?.GetValueOrDefault(body.Level), maxGroup);
        if (resolved.Offer is not { } offer) throw new ApiException(StatusCodes.Status409Conflict, resolved.Reason!);
        var provider = (await upstreams.OfferedAsync(caller.User, ct)).FirstOrDefault(p => p.Id == offer.Upstream);
        if (provider is null || await upstreams.KeyForAsync(caller.User, state, offer.Upstream, ct) is not { Key: var key, Server: var onServerKey })
        {
            throw new ApiException(StatusCodes.Status409Conflict, LevelResolver.NoUpstream);
        }

        // Only the server's keys are budgeted: the operator pays for them, never a person's own. The admin's own endpoints
        // run on their hardware and are not (spec §7).
        var budgeted = onServerKey && !AiUpstreams.IsEndpoint(offer.Upstream);
        if (budgeted)
        {
            try
            {
                await usage.CheckAsync(caller.User, Capabilities.Llm, ct);
            }
            catch (ProviderBudgetSpentException e)
            {
                throw new ApiException(
                    StatusCodes.Status429TooManyRequests,
                    $"{(e.Everyone ? BudgetEveryoneSentence : BudgetPersonSentence)} until {e.Renews.ToString("d MMMM", CultureInfo.InvariantCulture)}. You can add your own key in Settings › Services.",
                    code: BudgetCode);
            }
        }

        var model = offer.Model;

        var log = logs.CreateLogger("Kumbu.Server.Ai.AiApi");
        var (glossary, translations) = await GlossaryAsync(notes, path.Segments[0], action.Id == "translate", ct);
        var tag = ActionPrompts.NewTag();
        var system = FitSystem(
            (terms, table) => Preambles.Wrap(
                custom is not null
                    ? ActionPrompts.Custom(action.Prompt, Glossary.Merge(terms, state.Glossary, Glossary.MaxTerms), tag, passage, linked.Count > 0)
                    : ActionPrompts.System(action, target, Glossary.Merge(terms, state.Glossary, Glossary.MaxTerms), table, tag, passage, linked.Count > 0),
                model.Quirks, rules.Adult),
            glossary, translations, out var dropped)
            ?? throw new ApiException(StatusCodes.Status413PayloadTooLarge, TooLongSystemSentence);
        if (dropped > 0) log.LogWarning("An AI action left out {Dropped} of the vault's glossary terms and fixed translations to fit its system text", dropped);

        using var slot = runs.Enter(userId, options.Value.AiActions)
            ?? throw new ApiException(StatusCodes.Status429TooManyRequests, "Too many AI actions running at once; wait for one to finish.");

        await store.ChangeAsync(userId, caller.UserKey!, s =>
        {
            if (action.Id.Length > 0) s.Remembered[action.Id] = body.Level;
            if (custom?.Path is { } promptPath)
            {
                s.RecentPrompts.Remove(promptPath);
                s.RecentPrompts.Insert(0, promptPath);
                if (s.RecentPrompts.Count > MaxTargets) s.RecentPrompts.RemoveRange(MaxTargets, s.RecentPrompts.Count - MaxTargets);
            }

            if (target is null) return;
            s.Targets.RemoveAll(t => string.Equals(t, target, StringComparison.OrdinalIgnoreCase));
            s.Targets.Insert(0, target);
            if (s.Targets.Count > MaxTargets) s.Targets.RemoveRange(MaxTargets, s.Targets.Count - MaxTargets);
        }, ct);

        http.Response.StatusCode = StatusCodes.Status200OK;
        http.Response.ContentType = "application/x-ndjson";
        http.Response.Headers.CacheControl = "no-store";
        await WriteAsync(http, new { t = "start", level = body.Level, model = model.Name, upstream = offer.UpstreamName, effort = resolved.Effort, mode = action.Mode.ToString().ToLowerInvariant(), name = custom?.Name }, ct);

        var watch = Stopwatch.StartNew();
        LlmEvent? last = null;
        var call = new LlmCall(offer.Alias, resolved.Effort, system, ActionPrompts.User(body0, tag, linked), action.MaxTokens);
        var strip = model.Quirks?.StripThink == true ? new ThinkStripper() : null;
        // Reasoning comes in thousands of pieces: the browser hears of it at once, then at most once a second, so a long think
        // shows that it goes on without flooding the line.
        TimeSpan? thoughtAt = null;
        // What the run used, for a charge without the provider's count: the input it reported early, else the characters
        // sent; the characters streamed, reasoning included.
        long reportedIn = 0, thought = 0, streamed = 0;
        try
        {
            await foreach (var e in provider.StreamAsync(call, key, ct))
            {
                if (e.Type == "usage")
                {
                    reportedIn = e.In;
                    continue;
                }

                if (e.Type == "thinking")
                {
                    thought = Math.Max(thought, e.In);
                    if (thoughtAt is { } at && watch.Elapsed - at < TimeSpan.FromSeconds(1)) continue;
                    thoughtAt = watch.Elapsed;
                }

                if (e.Type == "text") streamed += e.Text!.Length;

                if (e.Type is "done" or "error") last = e;
                if (strip is not null && e.Type is "done" or "error" && strip.Flush() is { Length: > 0 } rest) await WriteAsync(http, new { t = "text", d = rest }, ct);
                var text = e.Type == "text" && strip is not null ? strip.Push(e.Text!) : e.Text;
                if (e.Type == "text" && text is not { Length: > 0 }) continue;
                object frame = e.Type switch
                {
                    "thinking" => new { t = "thinking", n = e.In },
                    "text" => new { t = "text", d = text },
                    "done" => new { t = "done", stop = e.Stop, @in = e.In, @out = e.Out },
                    _ => new { t = "error", kind = e.Error },
                };
                await WriteAsync(http, frame, ct);
            }
        }
        finally
        {
            // A run on the server's keys is charged what it used however it ends, as the provider bills it: what the provider
            // reported, else an estimate of a token per four characters sent and streamed (a run stopped, failed, or on an
            // upstream that reports no usage). A call is free only when the upstream answered with an error and nothing had
            // arrived before it (no usage, reasoning or text); one stopped before anything arrived is charged the estimate of
            // its input. A failing charge is logged and never replaces the exception already on its way.
            var refused = last is { Type: "error" } && reportedIn == 0 && thought + streamed == 0;
            if (budgeted && !refused)
            {
                var input = last is { Type: "done", In: > 0 } ? last.In : reportedIn > 0 ? reportedIn : Quarter(call.System.Length + call.User.Length);
                var output = last is { Type: "done", Out: > 0 } ? last.Out : Quarter(thought + streamed);
                try
                {
                    await usage.AddAsync(userId, Capabilities.Llm, input + output, CancellationToken.None);
                }
                catch (Exception e)
                {
                    log.LogError(e, "Charging AI action use to user {UserId} failed", userId);
                }
            }

            log.LogInformation(
                "AI action {Action} by user {UserId}: {Provider} {Model} {Effort}, {In} in, {Out} out, {Ms} ms, {Outcome}",
                custom is null ? action.Id : "prompt", userId, provider.Id, model.Id, resolved.Effort, last?.In ?? 0, last?.Out ?? 0, watch.ElapsedMilliseconds,
                last?.Error ?? last?.Stop ?? "cancelled");
        }
    }

    private static long Quarter(long chars) => (chars + 3) / 4;

    private static async Task WriteAsync(HttpContext http, object frame, CancellationToken ct)
    {
        await JsonSerializer.SerializeAsync(http.Response.Body, frame, Json, ct);
        await http.Response.Body.WriteAsync("\n"u8.ToArray(), ct);
        await http.Response.Body.FlushAsync(ct);
    }

    /// <summary>The saved prompts in <c>Prompts/</c> of the caller's own vaults (spec §6.2), the vault named first when it is
    /// one of hers, then by vault and name; after them those of the vaults shared with her (ADR 0213). A drive holds none.</summary>
    private static async Task<Ok<List<AiPromptView>>> PromptsAsync(
        string? vault, RequestCaller caller, EncryptedNoteStore notes, VaultCatalog catalog, AiStore store, WriterLabels labels,
        AiUpstreams upstreams, ModelRegistry registry, IMemoryCache cache, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        var state = await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct);
        // Without a vault that is being re-encrypted: its owner may be someone else, and the other prompts don't wait for it.
        var all = await notes.UnlockedVaultsAsync(ct);
        var vaults = all.Where(v => v.Vault.Kind != VaultKinds.WebDav && !v.Vault.Pending).ToList();
        var never = await catalog.NeverSharedAsync(vaults.Where(IsHers).Select(v => v.Id), ct);
        var on = all.FirstOrDefault(v => v.Name == vault);
        List<Offer>? offers = null;
        var maxGroup = await upstreams.MaxGroupAsync(ct);
        var list = new List<AiPromptView>();
        foreach (var v in vaults.OrderBy(v => !IsHers(v)).ThenBy(v => v.Name != vault).ThenBy(v => v.Name, StringComparer.Ordinal))
        {
            var others = !never.Contains(v.Id);
            var vaultNotForAi = await VaultNotForAiAsync(notes, v.Name, ct);
            IReadOnlyDictionary<string, AiResolvedView>? resolved = null;
            if (v.Id != on?.Id && (v.Vault.Adult || v.Vault.AiPolicy is not null))
            {
                offers ??= (await OffersAsync(caller.User, state, upstreams, registry, cache, ct)).Offers;
                resolved = ResolveAll(offers, registry, state, VaultRules.Of(on, v), on?.Id, maxGroup);
            }

            var paths = (await notes.ListNotesUnderAsync(VaultPath.Root.Child(v.Name).Child(PromptsFolder), ct)).OrderBy(p => p.Value, StringComparer.Ordinal);
            // The ones she accepted stay listed however many notes others put beside them.
            foreach (var path in others ? paths.OrderBy(p => state.AcceptanceOf(v.Id, InVault(p)) is null).Take(MaxListed) : paths)
            {
                // Gone in between, or an article: its text is its source's, not a person's instruction.
                if (await notes.GetAsync(path, ct) is not { Source: null } n) continue;
                var p = CustomPrompt.Parse(n.Content);
                var acceptance = others ? AcceptanceOf(state, v, n) : null;
                var problem = vaultNotForAi || n.NotForAi.Mine || n.NotForAi.Owner ? NotForAiPromptSentence
                    : v.Vault.Adult && !options.Value.AiActions.AdultMode ? AdultOffSentence
                    : others && n.Content.Length > MaxAcceptable ? TooLongToAccept
                    // Its own words stay out as well until it is accepted.
                    : acceptance is null or Accepted || p.Problem is null ? p.Problem : UnusablePromptSentence;
                list.Add(new AiPromptView(
                    path.Value, path.Segments[^1][..^3], acceptance is null or Accepted ? p.Text : "", p.Mode.ToString().ToLowerInvariant(), p.Level, n.Version, problem,
                    !IsHers(v), acceptance, others ? await ChangedByAsync(labels, n, ct) : null, resolved));
            }
        }

        return TypedResults.Ok(list);
    }

    private const string Accepted = "accepted";

    private static readonly string TooLongToAccept = $"A prompt others can change is at most {MaxAcceptable} characters long, its properties included.";

    private static bool IsHers(VaultAccess vault) => vault.IsOwner && vault.Membership is null;

    /// <summary>Whether the note's text is the one she accepted there: by its full hash, as a version token is short enough to
    /// find a second text for (ADR 0213).</summary>
    private static string AcceptanceOf(AiState state, VaultAccess vault, StoredNote note) => state.AcceptanceOf(vault.Id, InVault(note.Path)) switch
    {
        null => "new",
        { Hash: var hash } => hash == VersionToken.Hash(note.Content) ? Accepted : "changed",
    };

    private static string InVault(VaultPath path) => string.Join('/', path.Segments.Skip(1));

    private static async Task<string> ChangedByAsync(WriterLabels labels, StoredNote note, CancellationToken ct) =>
        (await labels.RenderAsync(note.Path.Segments[0], Writers.Identity(note.LastWriter), note.Ref, ct)).Display;

    /// <summary>The prompt's note at <paramref name="given"/> (<c>/Work/Prompts/Minutes.md</c>), and whether anyone but the
    /// caller can change it, or ever could.</summary>
    private static async Task<(VaultAccess Vault, StoredNote Note, bool Others)> SavedPromptAsync(string given, EncryptedNoteStore notes, VaultCatalog catalog, CancellationToken ct)
    {
        var parts = given.TrimStart('/').Split('/', 2);
        var path = ApiPaths.Parse(parts[0], parts.Length > 1 ? parts[1] : null, note: true);
        var vault = (await notes.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == path.Segments[0] && v.Vault.Kind != VaultKinds.WebDav);
        if (vault is null || path.Segments.Count < 3 || path.Segments[1] != PromptsFolder) throw ApiErrors.BadRequest(NoPromptSentence);
        // Asked before the text is read: a share that begins in between is then the next run's.
        var others = !IsHers(vault) || !(await catalog.NeverSharedAsync([vault.Id], ct)).Contains(vault.Id);
        var note = await notes.GetAsync(path, ct) ?? throw ApiErrors.NotFound($"There is no prompt {path.Value}.");
        if (note.Source is not null) throw ApiErrors.BadRequest(NoPromptSentence);
        if (note.NotForAi.Mine || note.NotForAi.Owner || await VaultNotForAiAsync(notes, path.Segments[0], ct))
        {
            throw new ApiException(StatusCodes.Status403Forbidden, NotForAiPromptSentence);
        }

        if (others && note.Content.Length > MaxAcceptable) throw ApiErrors.BadRequest(TooLongToAccept);
        return (vault, note, others);
    }

    private static async Task<Ok<AiPromptAcceptanceView>> AcceptanceAsync(
        string path, RequestCaller caller, EncryptedNoteStore notes, VaultCatalog catalog, AiStore store, WriterLabels labels, CancellationToken ct)
    {
        var (vault, note, others) = await SavedPromptAsync(path, notes, catalog, ct);
        var state = await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct);
        var acceptance = others ? AcceptanceOf(state, vault, note) : Accepted;
        return TypedResults.Ok(new AiPromptAcceptanceView(
            note.Path.Value, note.Content, acceptance == "changed" ? state.AcceptanceOf(vault.Id, InVault(note.Path))!.Text : null, acceptance, await ChangedByAsync(labels, note, ct)));
    }

    /// <summary>The caller accepts a prompt others can change, as she was shown it (ADR 0213): for herself, from her own session
    /// alone, and only that text.</summary>
    private static async Task<NoContent> AcceptAsync(
        AcceptPromptRequest body, RequestCaller caller, EncryptedNoteStore notes, VaultCatalog catalog, AiStore store, CancellationToken ct)
    {
        var (vault, note, others) = await SavedPromptAsync(body.Path ?? "", notes, catalog, ct);
        if (!string.Equals(note.Content, body.Text, StringComparison.Ordinal)) throw new ApiException(StatusCodes.Status409Conflict, PromptChangedSentence);
        if (others) await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s => s.Accept(vault.Id, InVault(note.Path), note.Content), ct);
        return TypedResults.NoContent();
    }

    public const string PromptsFolder = "Prompts";

    /// <summary>
    /// The system text with as many of the vault's glossary terms and then fixed translations as fit into
    /// <see cref="MaxSystem"/>, the last ones left out first, and how many were; null when the person's own parts (the
    /// prompt and the personal glossary) alone don't fit. <i>Why:</i> anyone who writes in a shared vault writes its
    /// glossary, and that must not block every member's actions.
    /// </summary>
    internal static string? FitSystem(
        Func<IReadOnlyList<GlossaryTerm>, TranslationTable?, string> build, IReadOnlyList<GlossaryTerm> terms, TranslationTable? translations, out int dropped)
    {
        var rows = translations?.Rows ?? [];
        string Kept(int n) => build(terms.Take(n).ToList(), translations is null ? null : translations with { Rows = rows.Take(Math.Max(0, n - terms.Count)).ToList() });

        var all = terms.Count + rows.Count;
        dropped = 0;
        if (Kept(all) is { Length: <= MaxSystem } whole) return whole;
        if (Kept(0) is not { Length: <= MaxSystem } own) return null;

        // The longest that fits, by halving: each one kept makes the text longer.
        var (fits, text, over) = (0, own, all);
        while (over - fits > 1)
        {
            var mid = (fits + over) / 2;
            if (Kept(mid) is { Length: <= MaxSystem } t) (fits, text) = (mid, t);
            else over = mid;
        }

        dropped = all - fits;
        return text;
    }

    /// <summary>The notes a vault's glossary and fixed translations come from, with how many terms or rows each gave and why
    /// one gave none or left some out (the studio's Glossary tab, spec §7).</summary>
    private static async Task<Ok<List<AiGlossarySourceView>>> GlossarySourcesAsync(string? vault, EncryptedNoteStore notes, CancellationToken ct)
    {
        if ((await notes.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == vault) is not { } access) throw ApiErrors.NotFound($"There is no vault '{vault}'.");
        var sources = new List<AiGlossarySourceView>();
        await GlossaryAsync(notes, access.Name, translations: true, ct, sources);
        return TypedResults.Ok(sources.OrderBy(x => x.Path, StringComparer.Ordinal).ToList());
    }

    /// <summary>The notes the note at that version links to, to choose from before a run sends any (deepened AI actions spec §3).</summary>
    private static async Task<Ok<AiLinksView>> LinksAsync(string vault, string path, string version, EncryptedNoteStore notes, CancellationToken ct)
    {
        var at = ApiPaths.Parse(vault, path, note: true);
        var note = await notes.GetAsync(at, ct) ?? throw ApiErrors.NotFound($"There is no note {at.Value}.");
        if (note.Version != version) throw new ApiException(StatusCodes.Status409Conflict, ChangedSentence);
        if ((await AccessAsync(vault, notes, ct)).Vault.Kind == VaultKinds.WebDav) throw ApiErrors.BadRequest(LinkedNotes.OnDriveSentence);
        return TypedResults.Ok(await LinkedNotes.ListAsync(notes, note, ct));
    }

    /// <summary>
    /// The prompt a run names (spec §8): a saved one from <c>Prompts/</c> of a vault of hers or shared with her, accepted
    /// where others can change it, or an unsaved one as the editor holds it. Its key is the action id its level is remembered
    /// under; an unsaved prompt has none. <c>Others</c>: others can change it, or the one it was edited from; <c>Vault</c>: the
    /// vault of either.
    /// </summary>
    private static async Task<(string Key, CustomPrompt Prompt, string? Path, string Name, bool Others, VaultAccess? Vault)?> PromptAsync(
        AiPromptRef? reference, EncryptedNoteStore notes, VaultCatalog catalog, AiState state, CancellationToken ct)
    {
        StoredNote? stored = null;
        var others = false;
        VaultAccess? vault = null;
        if (reference is { Path: { } given })
        {
            (vault, stored, others) = await SavedPromptAsync(given, notes, catalog, ct);
            // On the very text that runs, not on a version or an earlier read.
            if (others && AcceptanceOf(state, vault, stored) != Accepted) throw new ApiException(StatusCodes.Status409Conflict, UnacceptedSentence, code: UnacceptedCode);
        }

        if (reference is { Text: { } text })
        {
            var unsaved = CustomPrompt.Make(text.Trim(), reference.Mode ?? "new", "balanced");
            if (unsaved.Problem is { } problem) throw ApiErrors.BadRequest(problem);
            return ("", unsaved, null, "Custom prompt", others, vault);
        }

        if (stored is not null)
        {
            var saved = CustomPrompt.Parse(stored.Content);
            if (saved.Problem is { } problem) throw ApiErrors.BadRequest(problem);
            return ("prompt:" + stored.Path.Value, saved, stored.Path.Value, stored.Path.Segments[^1][..^3], others, vault);
        }

        throw ApiErrors.BadRequest("prompt names a saved prompt's path, or gives a prompt's text and mode.");
    }

    /// <summary>
    /// The vault's glossary and fixed translations (spec §5.1): <c>Glossary.md</c> and <c>Translations.md</c> at its root,
    /// and every note with <c>glossary: true</c> or <c>translations: true</c> in its frontmatter. One that doesn't parse
    /// adds nothing.
    /// </summary>
    internal static async Task<(IReadOnlyList<GlossaryTerm> Terms, TranslationTable? Translations)> GlossaryAsync(
        INoteReader notes, string vault, bool translations, CancellationToken ct, List<AiGlossarySourceView>? sources = null)
    {
        var root = VaultPath.Root.Child(vault);
        var terms = new List<GlossaryTerm>();
        var table = TranslationTable.Empty;
        var notForAi = await NotForAiAsync(notes, root, ct);
        foreach (var n in await notes.ReadNotesUnderAsync(root, ct))
        {
            var atRoot = n.Path.Segments.Count == 2;
            var name = n.Path.Segments[^1];
            // Only a note that could carry a marker has its frontmatter read.
            var marked = n.Content.StartsWith("---", StringComparison.Ordinal)
                && (n.Content.Contains("glossary:", StringComparison.Ordinal) || n.Content.Contains("translations:", StringComparison.Ordinal));
            var flags = marked ? Frontmatter.Read(n.Content).Values : null;
            var glossaryNote = (atRoot && name.Equals("Glossary.md", StringComparison.OrdinalIgnoreCase)) || Flag(flags, "glossary");
            var translationsNote = translations && ((atRoot && name.Equals("Translations.md", StringComparison.OrdinalIgnoreCase)) || Flag(flags, "translations"));
            // A note marked Not for AI never reaches a model, not even as a glossary (ADR 0144): the studio lists it as unused.
            if (notForAi.Contains(n.Path))
            {
                if (glossaryNote) sources?.Add(new AiGlossarySourceView(n.Path.Value, "glossary", 0, NotForAiSourceSentence, [], []));
                if (translationsNote) sources?.Add(new AiGlossarySourceView(n.Path.Value, "translations", 0, NotForAiSourceSentence, [], []));
                continue;
            }

            if (glossaryNote)
            {
                var parsed = Glossary.ParseTerms(n.Content, out var problem);
                terms.AddRange(parsed);
                sources?.Add(new AiGlossarySourceView(n.Path.Value, "glossary", parsed.Count, problem, [], [.. parsed.Select(g => (IReadOnlyList<string?>)[g.Term, g.Note])]));
            }

            if (translationsNote)
            {
                var parsed = Glossary.ParseTranslations(n.Content, out var problem);
                table = table.Concat(parsed);
                sources?.Add(new AiGlossarySourceView(n.Path.Value, "translations", parsed.Rows.Count, problem, parsed.Targets, [.. parsed.Rows.Select(r => (IReadOnlyList<string?>)[r.Term, .. r.Entries])]));
            }
        }

        return (terms, translations ? table : null);
    }

    /// <summary>The notes below <paramref name="root"/> that are Not for AI for the caller: by her own mark or the owner's.</summary>
    private static async Task<HashSet<VaultPath>> NotForAiAsync(INoteReader notes, VaultPath root, CancellationToken ct) =>
        [.. (await notes.ListNoteStampsAsync(root, ct)).Where(s => s.NotForAi.Mine || s.NotForAi.Owner).Select(s => s.Path)];

    /// <summary>Whether a vault is Not for AI for the caller: by her own mark or the owner's.</summary>
    private static async Task<bool> VaultNotForAiAsync(EncryptedNoteStore notes, string vault, CancellationToken ct) =>
        await notes.VaultRightsAsync(vault, ct) is { NotForAi: { Mine: true } or { Owner: true } };

    private static bool Flag(IReadOnlyDictionary<string, object?>? values, string key) =>
        values?.GetValueOrDefault(key) is true or "true";
}

/// <summary>The running actions (spec §10.1): at most <see cref="AiActionsOptions.PerUser"/> per person and
/// <see cref="AiActionsOptions.Server"/> on the server. A slot is left when its run ends, however it ends.</summary>
public sealed class AiRuns
{
    private readonly ConcurrentDictionary<string, int> _byUser = new(StringComparer.Ordinal);
    private readonly Lock _gate = new();
    private int _all;

    public IDisposable? Enter(string userId, AiActionsOptions options)
    {
        lock (_gate)
        {
            var mine = _byUser.GetValueOrDefault(userId);
            if (mine >= options.PerUser || _all >= options.Server) return null;
            _byUser[userId] = mine + 1;
            _all++;
        }

        return new Slot(this, userId);
    }

    private void Leave(string userId)
    {
        lock (_gate)
        {
            _all--;
            if (_byUser.GetValueOrDefault(userId) <= 1) _byUser.TryRemove(userId, out _);
            else _byUser[userId]--;
        }
    }

    private sealed class Slot(AiRuns runs, string userId) : IDisposable
    {
        private int _left;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _left, 1) == 0) runs.Leave(userId);
        }
    }
}
