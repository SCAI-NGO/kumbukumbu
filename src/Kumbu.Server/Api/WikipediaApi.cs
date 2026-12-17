// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Auth;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Api;

/// <summary><c>inputs</c>: 1 to <see cref="WikipediaApi.MaxInputs"/> links, titles or Wikidata ids, as typed; <c>folder</c>:
/// the folder, or the top of a vault, they are filed in, where she may write.</summary>
public sealed record AddArticlesRequest(IReadOnlyList<string?>? Inputs, string? Folder);

/// <summary>The article to update, or the folder (or vault) whose articles are all updated; one of them.</summary>
public sealed record UpdateArticlesRequest(string? Path = null, string? Folder = null);

/// <summary>The article whose main language is to be <c>language</c>, one of its stored languages.</summary>
public sealed record SetMainLanguageRequest(string? Path, string? Language);

/// <summary>An article's text in one stored language, relinked to her notes.</summary>
public sealed record ArticleTextView(string Markdown);

/// <summary>Her Wikipedia languages in her order (null until she chooses), every one there is to choose from, and whether
/// the server offers Wikipedia (<c>KUMBU_WIKIPEDIA</c>): the choice is hidden where it doesn't.</summary>
public sealed record WikipediaLanguagesView(string[]? Languages, IReadOnlyList<string> All, bool Offered);

public sealed record SetWikipediaLanguagesRequest(IReadOnlyList<string?>? Languages);

/// <summary>
/// The web app's way to Wikipedia articles in any vault (the mount vaults design, §7; external notes design §4 and §5):
/// search, meanings, add, update, the main language, state and text, and her languages. Sessions only: agents have
/// <c>sh external</c> (§7). With Wikipedia switched off on the server, what asks Wikipedia is refused (403, <c>switched-off</c>) and
/// what reads the articles stays.
/// </summary>
public static class WikipediaApi
{
    public const int MaxQuery = 300, MaxInputs = 50, MaxInput = 2000, MaxPath = 1024;

    public static void MapWikipediaApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Refusals).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapGet("/wikipedia/search", SearchAsync).Errors(400, 401, 403, 429, 502);
        api.MapGet("/wikipedia/meanings", MeaningsAsync).Errors(400, 401, 403, 429, 502);
        api.MapPost("/wikipedia/articles", AddAsync).Errors(400, 401, 403, 409, 429, 502);
        api.MapPost("/wikipedia/update", UpdateAsync).Errors(400, 401, 403, 404, 409, 429, 502);
        api.MapPost("/wikipedia/main", SetMainAsync).Errors(400, 401, 403, 404, 409);
        api.MapGet("/wikipedia/state", StateAsync).Errors(400, 401, 403, 404, 409, 429, 502);
        api.MapGet("/wikipedia/text", TextAsync).Errors(400, 401, 404, 409);
        api.MapGet("/account/wikipedia", LanguagesAsync).Errors(401, 403);
        api.MapPut("/account/wikipedia", SetLanguagesAsync).Errors(400, 401, 403);
    }

    /// <summary>Wikipedia's refusals and its waiting as the statuses of this API: no folder of hers (400), a language the
    /// article has no text in or a main language that would make it too long or too large (400, with its code), no article (404), a vault she may not write or a main language she may
    /// not set (403, with its code, as every refused write), Wikipedia switched off (403, with its code), her articles
    /// changed meanwhile (409), her limits reached (429, <c>rate_limited</c>), Wikipedia asking us to wait (429 with
    /// <c>Retry-After</c>) or not answering (502).</summary>
    private static async ValueTask<object?> Refusals(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (WikipediaRefusedException e)
        {
            throw new ApiException(
                e.Code switch
                {
                    WikipediaRefusedException.Changed => StatusCodes.Status409Conflict,
                    WikipediaRefusedException.NotFolder or WikipediaRefusedException.NotStored or WikipediaRefusedException.TooLarge => StatusCodes.Status400BadRequest,
                    WikipediaRefusedException.NotArticle => StatusCodes.Status404NotFound,
                    WikipediaRefusedException.RateLimited => StatusCodes.Status429TooManyRequests,
                    _ => StatusCodes.Status403Forbidden,
                },
                e.Message, code: e.Code is WikipediaRefusedException.ReadOnly or WikipediaRefusedException.Changed or WikipediaRefusedException.SwitchedOff or WikipediaRefusedException.NotStored
                    or WikipediaRefusedException.TooLarge or WikipediaRefusedException.NotForSkills or WikipediaRefusedException.RateLimited
                    ? e.Code
                    : null);
        }
        catch (WikipediaBusyException e)
        {
            throw new ApiException(StatusCodes.Status429TooManyRequests, e.Message, e.RetryAfter);
        }
        catch (WikipediaUnavailableException e)
        {
            throw new ApiException(StatusCodes.Status502BadGateway, e.Message);
        }
    }

    /// <summary>What asks Wikipedia needs it switched on for the server; articles stored stay readable while it is off.</summary>
    private static void RequireOffered(IOptions<KumbuOptions> options)
    {
        if (!options.Value.Wikipedia.Enabled) throw WikipediaRefusedException.Off();
    }

    private static string Required(string? value, string name, int max)
    {
        if (string.IsNullOrEmpty(value)) throw ApiErrors.BadRequest($"Give '{name}'.");
        if (value.Length > max) throw ApiErrors.BadRequest($"'{name}' is at most {max} characters.");
        return value;
    }

    private static string? Optional(string? value, string name, int max) => value is null ? null : Required(value, name, max);

    private static string Language(string? lang) =>
        lang is not null && WikipediaLanguages.IsKnown(lang) ? lang : throw ApiErrors.BadRequest("'lang' is the code of a Wikipedia language, such as 'en'.");

    /// <summary><c>folder</c>, if given, decides where a row's item is "already in": that folder's vault.</summary>
    private static async Task<Ok<IReadOnlyList<SearchRow>>> SearchAsync(string? q, string? folder, IOptions<KumbuOptions> options, WikipediaArticles articles, CancellationToken ct)
    {
        if (q is null) throw ApiErrors.BadRequest("Give 'q'.");
        if (q.Length > MaxQuery) throw ApiErrors.BadRequest($"'q' is at most {MaxQuery} characters.");
        var at = Optional(folder, "folder", MaxPath);
        RequireOffered(options);
        return TypedResults.Ok(await articles.SearchAsync(q, at, ct));
    }

    private static async Task<Ok<IReadOnlyList<SearchRow>>> MeaningsAsync(
        string? lang, string? title, string? folder, IOptions<KumbuOptions> options, WikipediaArticles articles, CancellationToken ct)
    {
        var language = Language(lang);
        var page = Required(title, "title", MaxQuery);
        var at = Optional(folder, "folder", MaxPath);
        RequireOffered(options);
        return TypedResults.Ok(await articles.MeaningsAsync(language, page, at, ct));
    }

    private static async Task<Ok<IReadOnlyList<AddOutcome>>> AddAsync(AddArticlesRequest body, IOptions<KumbuOptions> options, WikipediaArticles articles, CancellationToken ct)
    {
        if (body.Inputs is not { Count: > 0 and <= MaxInputs } inputs) throw ApiErrors.BadRequest($"Give 1 to {MaxInputs} 'inputs'.");
        var typed = inputs.Select(i => Required(i, "inputs", MaxInput)).ToList();
        var folder = Required(body.Folder, "folder", MaxPath);
        RequireOffered(options);
        return TypedResults.Ok(await articles.AddAsync(typed, folder, ct));
    }

    private static async Task<Ok<IReadOnlyList<AddOutcome>>> UpdateAsync(UpdateArticlesRequest? body, IOptions<KumbuOptions> options, WikipediaArticles articles, CancellationToken ct)
    {
        var path = Optional(body?.Path, "path", MaxPath);
        var folder = Optional(body?.Folder, "folder", MaxPath);
        if (path is null && folder is null) throw ApiErrors.BadRequest("Name an article or a folder to update.");
        RequireOffered(options);
        return TypedResults.Ok(await articles.UpdateAsync(path, folder, ct));
    }

    /// <summary>A maintainer's: no fetch, so it stands while Wikipedia is switched off.</summary>
    private static async Task<NoContent> SetMainAsync(SetMainLanguageRequest body, WikipediaArticles articles, CancellationToken ct)
    {
        var path = Required(body.Path, "path", MaxPath);
        var language = body.Language is not null && WikipediaLanguages.IsKnown(body.Language)
            ? body.Language
            : throw ApiErrors.BadRequest("'language' is the code of a Wikipedia language, such as 'en'.");
        await articles.SetMainAsync(path, language, ct);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<ArticleState>> StateAsync(string? path, IOptions<KumbuOptions> options, WikipediaArticles articles, CancellationToken ct)
    {
        var given = Required(path, "path", MaxPath);
        // Switched off, the state answers from the stored article, asking nothing.
        return TypedResults.Ok(await articles.CheckAsync(given, ct, ask: options.Value.Wikipedia.Enabled));
    }

    private static async Task<Ok<ArticleTextView>> TextAsync(string? path, string? lang, WikipediaArticles articles, CancellationToken ct)
    {
        var given = Required(path, "path", MaxPath);
        return TypedResults.Ok(new ArticleTextView(await articles.TextAsync(given, Language(lang), ct)));
    }

    private static async Task<Ok<WikipediaLanguagesView>> LanguagesAsync(RequestCaller caller, WikipediaLanguagesSetting setting, IOptions<KumbuOptions> options, CancellationToken ct) =>
        TypedResults.Ok(await ViewAsync(caller, setting, options, ct));

    /// <summary>Saves her languages: her view of every article, and the languages the vaults she is in store at their next
    /// update. Nothing is written to an article (external notes design §4).</summary>
    private static async Task<Ok<WikipediaLanguagesView>> SetLanguagesAsync(
        SetWikipediaLanguagesRequest body, RequestCaller caller, WikipediaLanguagesSetting setting, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (body.Languages is not { Count: > 0 and <= WikipediaLanguagesSetting.MaxLanguages } codes || codes.Any(c => c is null)
            || codes.Distinct(StringComparer.Ordinal).Count() != codes.Count || !codes.All(c => WikipediaLanguages.IsKnown(c!)))
        {
            throw ApiErrors.BadRequest($"Give 1 to {WikipediaLanguagesSetting.MaxLanguages} Wikipedia languages, each once, by their codes.");
        }

        await setting.SetAsync(caller.User!.Id, [.. codes.Select(c => c!)], ct);
        return TypedResults.Ok(await ViewAsync(caller, setting, options, ct));
    }

    private static async Task<WikipediaLanguagesView> ViewAsync(RequestCaller caller, WikipediaLanguagesSetting setting, IOptions<KumbuOptions> options, CancellationToken ct) =>
        new((await setting.ReadAsync(caller.User!.Id, ct))?.ToArray(), WikipediaLanguages.All, options.Value.Wikipedia.Enabled);
}
