// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using Kumbu.Core.Ai;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Ai;

public sealed record AiModelView(string Id, string Name, IReadOnlyList<string> Efforts);

public sealed record AiProviderView(string Id, string Name, string KeyUrl, IReadOnlyList<AiModelView> Models);

public sealed record AiKeyView(string Provider, string Last4);

/// <summary>What the web app needs of AI actions (the API note of the AI actions plan): the providers with their curated
/// models, the person's keys by their last four characters, the levels in force and their defaults, the level last used
/// per action, the Translate targets, the personal glossary.</summary>
public sealed record AiView(
    IReadOnlyList<AiProviderView> Providers, IReadOnlyList<AiKeyView> Keys, IReadOnlyDictionary<string, LevelChoice> Levels,
    IReadOnlyDictionary<string, LevelChoice> Defaults, IReadOnlyDictionary<string, string> Remembered, IReadOnlyList<string> Targets,
    IReadOnlyList<AiGlossaryRow> Glossary, IReadOnlyList<string> RecentPrompts);

/// <summary>A custom prompt as the bee menu and the prompt sheet list it: where it is, its name, text, mode and level, and
/// why it can't run, if it can't.</summary>
public sealed record AiPromptView(string Path, string Name, string Text, string Mode, string Level, string Version, string? Problem);

/// <summary>A custom prompt to run: a saved one by its <c>path</c>, or an unsaved one by its <c>text</c>, <c>mode</c> and
/// <c>level</c>, run once as it stands.</summary>
public sealed record AiPromptRef(string? Path = null, string? Text = null, string? Mode = null);

public sealed record AiGlossaryRow(string Term, string Note);

/// <summary>A note a vault's glossary (<c>kind</c> <c>glossary</c>) or fixed translations (<c>translations</c>) come from:
/// the terms or rows it gave, and why it gave none, if it didn't.</summary>
public sealed record AiGlossarySourceView(string Path, string Kind, int Count, string? Problem);

public sealed record SetAiKeyRequest(string Key);

/// <summary><c>forget</c>: actions whose remembered level goes, so they start from their default again (a prompt saved
/// with a new level).</summary>
public sealed record SetAiSettingsRequest(Dictionary<string, LevelChoice>? Levels = null, List<AiGlossaryRow>? Glossary = null, List<string>? Forget = null);

public sealed record AiRunRequest(string Vault, string Path, string Version, string Action, string Level, string? Target = null, AiPromptRef? Prompt = null);

/// <summary>
/// AI actions (AI actions spec, ADR 0178): a person runs an action on a note, the server sends the note's body to the
/// provider with the person's own key and streams the answer back as NDJSON. Session only: an agent has its own model.
/// Every endpoint answers 404 while the server doesn't offer AI actions. Note content, prompts and keys are never logged.
/// </summary>
public static class AiApi
{
    public const string NotOfferedSentence = "This server doesn't offer AI actions.";
    public const string NoKeySentence = "Add your Claude key in Settings › External › LLM first.";
    public const string MalformedSentence = "A key is 8 to 512 characters, letters, digits and punctuation, without spaces.";
    public const string RefusedSentence = "The provider refused this key.";
    public const string ChangedSentence = "The note changed meanwhile.";
    public const string NotForAiSentence = "This note is Not for AI.";

    public const int MaxBody = 400_000;
    public const int MaxTargets = 8;
    public const int MaxGlossary = 300;

    private static readonly string[] LevelNames = ["quick", "balanced", "thorough"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void MapAiApi(this IEndpointRouteBuilder app)
    {
        var ai = app.MapGroup("/api/ai").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Offered).WithMetadata(SessionOnlyMetadata.Instance);
        ai.MapGet("", InfoAsync).Errors(401, 403, 404);
        ai.MapPut("/keys/{provider}", SetKeyAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 429, 502);
        ai.MapDelete("/keys/{provider}", RemoveKeyAsync).Errors(401, 403, 404);
        ai.MapPut("/settings", SetSettingsAsync).Errors(400, 401, 403, 404);
        ai.MapGet("/prompts", PromptsAsync).Errors(401, 403, 404);
        ai.MapGet("/glossary", GlossarySourcesAsync).Errors(400, 401, 403, 404);
        ai.MapPost("/run", RunAsync).Produces(StatusCodes.Status200OK, contentType: "application/x-ndjson").Errors(400, 401, 403, 404, 409, 413, 429);
    }

    private static async ValueTask<object?> Offered(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var options = context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.AiActions;
        if (!options.Enabled) return TypedResults.Json(new ApiError(NotOfferedSentence), statusCode: StatusCodes.Status404NotFound);
        return await next(context);
    }

    private static async Task<Ok<AiView>> InfoAsync(RequestCaller caller, AiStore store, IEnumerable<ILlmProvider> providers, IOptions<KumbuOptions> options, CancellationToken ct) =>
        TypedResults.Ok(View(await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct), providers.ToList(), options.Value.AiActions));

    private static AiView View(AiState state, IReadOnlyList<ILlmProvider> providers, AiActionsOptions options)
    {
        var defaults = Defaults(options);
        return new AiView(
            [.. providers.Select(p => new AiProviderView(p.Id, p.Name, p.KeyUrl, [.. p.Models.Select(m => new AiModelView(m.Id, m.Name, m.Efforts))]))],
            [.. state.Keys.Where(k => providers.Any(p => p.Id == k.Key)).Select(k => new AiKeyView(k.Key, k.Value[^4..]))],
            LevelNames.ToDictionary(l => l, l => Choice(state, providers, defaults, l).Choice),
            defaults,
            state.Remembered,
            state.Targets,
            [.. state.Glossary.Select(g => new AiGlossaryRow(g.Term, g.Note))],
            state.RecentPrompts);
    }

    private static Dictionary<string, LevelChoice> Defaults(AiActionsOptions options) =>
        options.Levels.ToDictionary(l => l.Key, l => AiActionsOptions.Parse(l.Value)!);

    /// <summary>The level's choice in force: the person's, while its model is still a curated one, else the default.</summary>
    private static (LevelChoice Choice, ILlmProvider Provider, LlmModel Model) Choice(
        AiState state, IReadOnlyList<ILlmProvider> providers, IReadOnlyDictionary<string, LevelChoice> defaults, string level)
    {
        foreach (var choice in new[] { state.Levels.GetValueOrDefault(level), defaults[level] })
        {
            if (choice is null) continue;
            foreach (var p in providers)
            {
                if (p.Models.FirstOrDefault(m => m.Id == choice.Model) is { } m && m.Efforts.Contains(choice.Effort)) return (choice, p, m);
            }
        }

        throw new InvalidOperationException($"No provider offers the default model of the level {level}");
    }

    private static async Task<NoContent> SetKeyAsync(
        string provider, SetAiKeyRequest body, RequestCaller caller, AiStore store, IEnumerable<ILlmProvider> providers, AccountLimits limits,
        CancellationToken ct)
    {
        var p = providers.FirstOrDefault(x => x.Id == provider) ?? throw ApiErrors.NotFound($"This server offers no provider '{provider}'.");
        if (body.Key is not { Length: >= 8 and <= 512 } key || !key.All(c => c is > ' ' and <= '~')) throw ApiErrors.BadRequest(MalformedSentence);
        if (limits.AiKeyCheck(caller.User!.Id) is { } retryAfter) throw ApiErrors.TooMany(retryAfter, "Too many keys checked; try again in a minute.");
        switch (await p.CheckKeyAsync(key, ct))
        {
            case KeyCheck.Refused: throw ApiErrors.BadRequest(RefusedSentence);
            case KeyCheck.Unavailable: throw new ApiException(StatusCodes.Status502BadGateway, $"{p.Name} can't be reached; try again in a moment.");
        }

        await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s => s.Keys[p.Id] = key, ct);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> RemoveKeyAsync(string provider, RequestCaller caller, AiStore store, CancellationToken ct)
    {
        await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s => s.Keys.Remove(provider), ct);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> SetSettingsAsync(
        SetAiSettingsRequest body, RequestCaller caller, AiStore store, IEnumerable<ILlmProvider> providers, CancellationToken ct)
    {
        var all = providers.SelectMany(p => p.Models).ToList();
        if (body.Levels is { } levels)
        {
            foreach (var (level, choice) in levels)
            {
                if (!LevelNames.Contains(level)) throw ApiErrors.BadRequest("A level is quick, balanced or thorough.");
                if (choice is null || all.FirstOrDefault(m => m.Id == choice.Model) is not { } model) throw ApiErrors.BadRequest($"{choice?.Model} is no model Kumbu² offers.");
                if (!model.Efforts.Contains(choice.Effort)) throw ApiErrors.BadRequest($"{model.Name} takes the efforts {string.Join(", ", model.Efforts)}.");
            }
        }

        if (body.Glossary is { } glossary)
        {
            if (glossary.Count > MaxGlossary) throw ApiErrors.BadRequest($"A glossary holds at most {MaxGlossary} terms.");
            if (glossary.Any(g => g is null || g.Term?.Trim() is not { Length: >= 1 and <= 100 } || (g.Note?.Length ?? 0) > 200))
            {
                throw ApiErrors.BadRequest("A term is 1 to 100 characters, what it is at most 200.");
            }
        }

        await store.ChangeAsync(caller.User!.Id, caller.UserKey!, s =>
        {
            if (body.Levels is { } l) { s.Levels.Clear(); foreach (var (k, v) in l) s.Levels[k] = v; }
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
        AiRunRequest body, HttpContext http, RequestCaller caller, EncryptedNoteStore notes, AiStore store, AiRuns runs,
        IEnumerable<ILlmProvider> providers, IOptions<KumbuOptions> options, ILoggerFactory logs, CancellationToken ct)
    {
        var custom = body.Action == "prompt" ? await PromptAsync(body.Prompt, notes, ct) : null;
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
        var rights = await notes.VaultRightsAsync(path.Segments[0], ct);
        if (rights is { NotForAi: { Mine: true } or { Owner: true } } || note.NotForAi.Mine || note.NotForAi.Owner)
        {
            throw new ApiException(StatusCodes.Status403Forbidden, NotForAiSentence);
        }

        var body0 = ActionPrompts.Split(note.Content).Body;
        if (body0.Length > MaxBody) throw new ApiException(StatusCodes.Status413PayloadTooLarge, "This note is too long for an AI action.");

        var userId = caller.User!.Id;
        var all = providers.ToList();
        var state = await store.ReadAsync(userId, caller.UserKey!, ct);
        var (choice, provider, model) = Choice(state, all, Defaults(options.Value.AiActions), body.Level);
        if (!state.Keys.TryGetValue(provider.Id, out var key)) throw new ApiException(StatusCodes.Status409Conflict, NoKeySentence);

        var (glossary, translations) = await GlossaryAsync(notes, path.Segments[0], action.Id == "translate", ct);
        var merged = Glossary.Merge(glossary, state.Glossary, Glossary.MaxTerms);
        var system = custom is not null ? ActionPrompts.Custom(action.Prompt, merged) : ActionPrompts.System(action, target, merged, translations);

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
        await WriteAsync(http, new { t = "start", level = body.Level, model = model.Name, effort = choice.Effort, mode = action.Mode.ToString().ToLowerInvariant(), name = custom?.Name }, ct);

        var log = logs.CreateLogger("Kumbu.Server.Ai.AiApi");
        var watch = Stopwatch.StartNew();
        LlmEvent? last = null;
        var call = new LlmCall(model.ProviderModel, choice.Effort, system, ActionPrompts.User(body0), action.MaxTokens);
        try
        {
            await foreach (var e in provider.StreamAsync(call, key, ct))
            {
                if (e.Type is "done" or "error") last = e;
                object frame = e.Type switch
                {
                    "thinking" => new { t = "thinking" },
                    "text" => new { t = "text", d = e.Text },
                    "done" => new { t = "done", stop = e.Stop, @in = e.In, @out = e.Out },
                    _ => new { t = "error", kind = e.Error },
                };
                await WriteAsync(http, frame, ct);
            }
        }
        finally
        {
            log.LogInformation(
                "AI action {Action} by user {UserId}: {Provider} {Model} {Effort}, {In} in, {Out} out, {Ms} ms, {Outcome}",
                custom is null ? action.Id : "prompt", userId, provider.Id, model.Id, choice.Effort, last?.In ?? 0, last?.Out ?? 0, watch.ElapsedMilliseconds,
                last?.Error ?? last?.Stop ?? "cancelled");
        }
    }

    private static async Task WriteAsync(HttpContext http, object frame, CancellationToken ct)
    {
        await JsonSerializer.SerializeAsync(http.Response.Body, frame, Json, ct);
        await http.Response.Body.WriteAsync("\n"u8.ToArray(), ct);
        await http.Response.Body.FlushAsync(ct);
    }

    /// <summary>The saved prompts in <c>Prompts/</c> of the caller's own vaults (spec §6.2), the vault named first when it is
    /// one of hers, then by vault and name.</summary>
    private static async Task<Ok<List<AiPromptView>>> PromptsAsync(string? vault, EncryptedNoteStore notes, CancellationToken ct)
    {
        var list = new List<AiPromptView>();
        foreach (var own in (await notes.UnlockedVaultsAsync(ct)).Where(v => v.IsOwner && v.Membership is null).OrderBy(v => v.Name != vault).ThenBy(v => v.Name, StringComparer.Ordinal))
        {
            var folder = VaultPath.Root.Child(own.Name).Child(PromptsFolder);
            foreach (var n in (await notes.ReadNotesUnderAsync(folder, ct)).OrderBy(n => n.Path.Value, StringComparer.Ordinal))
            {
                var p = CustomPrompt.Parse(n.Content);
                list.Add(new AiPromptView(n.Path.Value, n.Path.Segments[^1][..^3], p.Text, p.Mode.ToString().ToLowerInvariant(), p.Level, VersionToken.Of(n.Content), p.Problem));
            }
        }

        return TypedResults.Ok(list);
    }

    public const string PromptsFolder = "Prompts";

    /// <summary>The notes a vault's glossary and fixed translations come from, with how many terms or rows each gave and why
    /// one gave none (the studio's Glossary tab, spec §7).</summary>
    private static async Task<Ok<List<AiGlossarySourceView>>> GlossarySourcesAsync(string? vault, EncryptedNoteStore notes, CancellationToken ct)
    {
        if ((await notes.UnlockedVaultsAsync(ct)).FirstOrDefault(v => v.Name == vault) is not { } access) throw ApiErrors.NotFound($"There is no vault '{vault}'.");
        var sources = new List<AiGlossarySourceView>();
        await GlossaryAsync(notes, access.Name, translations: true, ct, sources);
        return TypedResults.Ok(sources.OrderBy(x => x.Path, StringComparer.Ordinal).ToList());
    }

    /// <summary>
    /// The prompt a run names (spec §8): a saved one only from <c>Prompts/</c> of the caller's own vaults (no trust check for
    /// others' prompts in 1.1.0), or an unsaved one as the editor holds it. Its key is the action id its level is remembered
    /// under; an unsaved prompt has none.
    /// </summary>
    private static async Task<(string Key, CustomPrompt Prompt, string? Path, string Name)?> PromptAsync(AiPromptRef? reference, EncryptedNoteStore notes, CancellationToken ct)
    {
        if (reference is { Path: { } given })
        {
            var parts = given.TrimStart('/').Split('/', 2);
            var path = ApiPaths.Parse(parts[0], parts.Length > 1 ? parts[1] : null, note: true);
            var owned = (await notes.UnlockedVaultsAsync(ct)).Any(v => v.Name == path.Segments[0] && v.IsOwner && v.Membership is null);
            if (!owned || path.Segments.Count < 3 || path.Segments[1] != PromptsFolder) throw ApiErrors.BadRequest("A saved prompt is a note in Prompts/ of one of your own vaults.");
            var content = await notes.ReadAsync(path, ct) ?? throw ApiErrors.NotFound($"There is no prompt {path.Value}.");
            var saved = CustomPrompt.Parse(content);
            if (saved.Problem is { } problem) throw ApiErrors.BadRequest(problem);
            return ("prompt:" + path.Value, saved, path.Value, path.Segments[^1][..^3]);
        }

        if (reference is { Text: { } text })
        {
            var unsaved = CustomPrompt.Make(text.Trim(), reference.Mode ?? "new", "balanced");
            if (unsaved.Problem is { } problem) throw ApiErrors.BadRequest(problem);
            return ("", unsaved, null, "Custom prompt");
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
        foreach (var n in await notes.ReadNotesUnderAsync(root, ct))
        {
            var atRoot = n.Path.Segments.Count == 2;
            var name = n.Path.Segments[^1];
            // Only a note that could carry a marker has its frontmatter read.
            var marked = n.Content.StartsWith("---", StringComparison.Ordinal)
                && (n.Content.Contains("glossary:", StringComparison.Ordinal) || n.Content.Contains("translations:", StringComparison.Ordinal));
            var flags = marked ? Frontmatter.Read(n.Content).Values : null;
            if ((atRoot && name.Equals("Glossary.md", StringComparison.OrdinalIgnoreCase)) || Flag(flags, "glossary"))
            {
                var parsed = Glossary.ParseTerms(n.Content, out var problem);
                terms.AddRange(parsed);
                sources?.Add(new AiGlossarySourceView(n.Path.Value, "glossary", parsed.Count, problem));
            }

            if (translations && ((atRoot && name.Equals("Translations.md", StringComparison.OrdinalIgnoreCase)) || Flag(flags, "translations")))
            {
                var parsed = Glossary.ParseTranslations(n.Content, out var problem);
                table = table.Concat(parsed);
                sources?.Add(new AiGlossarySourceView(n.Path.Value, "translations", parsed.Rows.Count, problem));
            }
        }

        return (terms, translations ? table : null);
    }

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
