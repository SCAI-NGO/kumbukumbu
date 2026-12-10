// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Curl;
using Kumbu.Core.Filters;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Api;

/// <summary>A header as shown: <c>id</c>, to keep its value on an edit; <c>name</c>, <c>prefix</c>, and <c>lastFour</c>, the
/// value's last four characters (empty for a value under eight). The value itself is never answered.</summary>
public sealed record FetchHeaderView(string Id, string Name, string Prefix, string LastFour);

/// <summary>A site: <c>hosts</c> as kept (lower case, punycode, <c>*.</c> for subdomains, <c>:port</c> when not 443),
/// <c>prefixes</c> (none for the whole host), <c>label</c>, <c>createdAt</c>, <c>headers</c> masked, and her own fetches
/// with it, over every vault (design §6.1, §7): <c>uses</c> in the fetch log's 90 days, <c>recentUses</c> in the last 7,
/// and the last one's <c>lastApp</c> and <c>lastVault</c> (her name for it; none for no vault, or one she no longer has).</summary>
public sealed record FetchSiteView(
    string Id, IReadOnlyList<string> Hosts, IReadOnlyList<string> Prefixes, string? Label, DateTimeOffset CreatedAt, IReadOnlyList<FetchHeaderView> Headers,
    int Uses, int RecentUses, string? LastApp, string? LastVault);

/// <summary>Her sites. <c>unopenable</c>: she has sites this server can no longer open (its curl key changed), so none are
/// listed and none used until she adds them again. <c>anyHostOffered</c>: whether this server lets her allow any public
/// site; <c>anyHost</c>: whether she did.</summary>
public sealed record FetchSitesView(IReadOnlyList<FetchSiteView> Sites, bool Unopenable, bool AnyHostOffered, bool AnyHost);

/// <summary><c>hosts</c>: one or more; <c>prefixes</c>: optional; <c>headers</c>: at most 8, each name, prefix and value,
/// where on an edit a header with the <c>id</c> of a saved one and no <c>value</c> keeps its value.</summary>
public sealed record FetchSiteRequest(IReadOnlyList<string> Hosts, IReadOnlyList<string>? Prefixes = null, string? Label = null, IReadOnlyList<FetchHeaderRequest>? Headers = null);

public sealed record FetchHeaderRequest(string Name, string? Prefix = null, string? Value = null, string? Id = null)
{
    /// <summary>Without the value, so that nothing that prints the request shows it.</summary>
    public override string ToString() => $"FetchHeaderRequest {{ Id = {Id}, Name = {Name}, Prefix = {Prefix} }}";
}

public sealed record FetchAnyHostRequest(bool On);

/// <summary>A site a source's URL matches for her, as the confirmation shows it: <c>anyHost</c> when none does but she
/// lets her agents fetch from any public site (sent without a key).</summary>
public sealed record SourceSiteView(string? Label, IReadOnlyList<string> Hosts, IReadOnlyList<string> Prefixes, IReadOnlyList<FetchHeaderView> Headers, bool AnyHost);

/// <summary>
/// A named source as the person confirms it (audit 0.8.0, D5): its <c>path</c>, <c>url</c> with placeholders,
/// <c>target</c>; <c>changedBy</c>, who last wrote it as she is shown writers, and <c>byOther</c>, whether that is another
/// user; <c>site</c>, the site of hers it fetches from with its keys (none: none matches); <c>problems</c>;
/// <c>version</c> names what she sees, and <c>confirmed</c> whether she already confirmed it. <c>host</c> is the host the
/// server would connect to, read as the fetch reads the URL (none: not an https URL it would fetch), so that the page never
/// shows a host of its own reading.
/// </summary>
/// <remarks><c>bound</c>: the URL with the request's parameters bound, as a fetch of it would fetch it (update tables from
/// source design §4); null where they don't bind, the reason then among <c>problems</c>.</remarks>
public sealed record SourceConfirmationView(
    string Path, string? Url, string? Host, string? Target, string ChangedBy, bool ByOther, SourceSiteView? Site, IReadOnlyList<string> Problems, string Version,
    bool Confirmed, string? Bound = null);

/// <summary>A named source as the table's picker lists it, as <c>curl ls</c> does: its <c>path</c>, the <c>host</c> it
/// fetches from (none without a URL the server would fetch), its <c>format</c> hint, its <c>problems</c>,
/// and the <c>filter</c> it runs as its note names it (import filters spec §5.4).</summary>
public sealed record FetchSourceListed(string Path, string? Host, string? Format, IReadOnlyList<string> Problems, string? Filter = null);

/// <summary>A parameter of a filter, for the source dialog's fields (import filters spec §5.4): its <c>type</c> as the
/// queries' schema names it, its <c>default</c> as text, and the <c>options</c>, <c>min</c> and <c>max</c> it allows.</summary>
public sealed record FilterParamView(
    string Name, string Type, bool Required, string? Default, string? Description, IReadOnlyList<string> Options, double? Min, double? Max);

/// <summary>A filter the source dialog offers: a built-in's <c>name</c>, or a vault filter's path as <c>name</c> with
/// <c>builtin</c> false; what its header says, and its <c>problems</c> (empty when it can run).</summary>
public sealed record FilterListedView(string Name, bool Builtin, string? Description, IReadOnlyList<FilterParamView> Params, IReadOnlyList<string> Problems);

/// <summary>A fetch of a source for a table (update tables from source design §4): the source's <c>path</c>, the
/// <c>version</c> the person saw, and the table's parameter values as <c>name=value</c>.</summary>
public sealed record SourceFetchRequest(string Path, string Version, IReadOnlyList<string>? Params = null);

/// <summary>The version of the source she saw (<see cref="SourceConfirmationView.Version"/>).</summary>
public sealed record SourceConfirmRequest(string Path, string Version);

/// <summary>
/// The sites a person lets her agents fetch from (named sources and curl design §3, §6.1), for her session only: who may
/// fetch where is set by a person by hand, never by an agent. Header values are write-only. Without curl on the server,
/// none of it is there (404).
/// </summary>
public static class FetchSitesApi
{
    public const string NoSuchSiteSentence = "You have no such site.";
    public const string AnyHostNotOfferedSentence = "This server doesn't let people fetch from any public site.";

    public static void MapFetchSitesApi(this IEndpointRouteBuilder app)
    {
        var sites = app.MapGroup("/api/account").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(Switched)
            .WithMetadata(SessionOnlyMetadata.Instance);
        sites.MapGet("/fetch-sites", ListAsync).Errors(401, 403, 404);
        // A site is where agents may send what they read: a stolen remembered session must not add its own.
        sites.MapPost("/fetch-sites", AddAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409);
        sites.MapPut("/fetch-sites/any-host", SetAnyHostAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(401, 403, 404);
        sites.MapPut("/fetch-sites/{id}", EditAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409);
        sites.MapDelete("/fetch-sites/{id}", RemoveAsync).Errors(401, 403, 404, 409);
        sites.MapGet("/fetch-sources", SourceAsync).Errors(400, 401, 403, 404);
        // A confirmation spends her keys on another member's URL: as a site, it wants the password window.
        sites.MapPost("/fetch-sources/confirm", ConfirmAsync).WithMetadata(PasswordWindowMetadata.Instance).Errors(400, 401, 403, 404, 409);
        sites.MapGet("/fetch-sources/list", ListSourcesAsync).Errors(400, 401, 403, 404);
        sites.MapGet("/filters", ListFiltersAsync).Errors(400, 401, 403, 404);
        sites.MapPost("/fetch-sources/fetch", FetchSourceAsync)
            .Produces(StatusCodes.Status200OK, typeof(byte[]), "application/octet-stream")
            .Errors(400, 401, 403, 404, 409, 429, 502);
    }

    /// <summary>The header that carries the content type the site declared, on a source's body.</summary>
    public const string ContentTypeHeader = "Kumbu-Content-Type";

    /// <summary>The ids of her keys and connections that cover only vaults her session hides (discreet design, Decision 9):
    /// what they fetched without a vault isn't shown or counted while hidden.</summary>
    internal static async Task<IReadOnlySet<string>> HiddenAppsAsync(RequestCaller caller, ApiKeys keys, Connections connections, CancellationToken ct)
    {
        if ((await caller.HiddenIdsAsync(ct)).Count == 0) return new HashSet<string>(StringComparer.Ordinal);
        var onlyHidden = await AccountApi.OnlyHiddenAsync(caller, ct);
        var ids = (await keys.ListAsync(caller.User!, caller.UserKey!, ct)).Where(k => onlyHidden(k.Vaults.Keys)).Select(k => k.Id)
            .Concat((await connections.ListAsync(caller.User!, caller.UserKey!, ct)).Where(c => onlyHidden(c.Vaults.Keys)).Select(c => c.Id));
        return ids.ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>The source at <c>path</c> as she would confirm it, read as her session reads notes.</summary>
    private static async Task<Ok<SourceConfirmationView>> SourceAsync(
        string path, INoteStore notes, IWriterLabels labels, [Microsoft.AspNetCore.Mvc.FromServices] IFetcher fetcher, RequestCaller caller, SourceConfirmations confirmations,
        CancellationToken ct, [Microsoft.AspNetCore.Mvc.FromQuery] string[]? param = null)
    {
        var (source, note) = await FindAsync(path, notes, ct);
        var byOther = (await new WriterMarks(notes, labels).ByOthersAsync([source.Path], ct)).Count > 0;
        var (changedBy, _) = await labels.RenderAsync(source.Path.Vault!, note.LastWriter, note.Ref, ct);
        var shape = CurlCommand.Shape(source.Source);
        var host = shape is { Scheme: "https", UserInfo: "" } ? shape.IsDefaultPort ? shape.IdnHost : $"{shape.IdnHost}:{shape.Port}" : null;
        // Without a host the server fetches nothing, so the card names no site and no key that would be sent.
        var site = host is null ? null : await fetcher.SiteAsync(shape!, ct);
        var (bound, bindProblem) = source.Source.Problems.Count > 0 ? (null, null) : Bind(source, param ?? []);
        return TypedResults.Ok(new SourceConfirmationView(
            source.Path.Value, source.Source.Url, host, source.Source.Target, changedBy, byOther,
            site is null ? null : new SourceSiteView(site.Label, site.Hosts, site.Prefixes, [.. site.Headers.Select(h => new FetchHeaderView("", h.Name, h.Prefix, h.LastFour))], site.AnyHost),
            [.. source.Source.Problems, .. bindProblem is null ? [] : new[] { bindProblem }], source.Digest,
            await confirmations.IsConfirmedAsync(caller.User!.Id, source.Digest, ct), bound?.AbsoluteUri));
    }

    /// <summary>Confirms the version she saw; 409 when the source changed since, so she looks again.</summary>
    private static async Task<NoContent> ConfirmAsync(SourceConfirmRequest body, INoteStore notes, RequestCaller caller, SourceConfirmations confirmations, CancellationToken ct)
    {
        var (source, _) = await FindAsync(body.Path, notes, ct);
        if (source.Digest != body.Version) throw new ApiException(StatusCodes.Status409Conflict, "This source changed while you looked at it; look at it again.");
        await confirmations.ConfirmAsync(caller.User!.Id, source.Digest, ct);
        return TypedResults.NoContent();
    }

    /// <summary>The named sources of a vault, for the picker of a table's source.</summary>
    private static async Task<Ok<IReadOnlyList<FetchSourceListed>>> ListSourcesAsync(string vault, INoteStore notes, CancellationToken ct)
    {
        if (!VaultPath.TryParse("/" + vault, out var scope) || scope.Vault is null || scope.Vault != vault) throw ApiErrors.BadRequest("Give the vault's name.");
        var listed = await new Sources(notes).ListAsync(scope, ct);
        return TypedResults.Ok<IReadOnlyList<FetchSourceListed>>([.. listed.Select(s => new FetchSourceListed(
            s.Path.Value, CurlCommand.Shape(s.Source) is { Scheme: "https", UserInfo: "" } u ? u.Authority : null, s.Source.Format, s.Source.Problems, s.Source.Filter))]);
    }

    /// <summary>
    /// The filters a source of the vault may name (import filters spec §5.4): the built-ins, then the vault's own. 404 where
    /// the server runs no filters, so the dialog offers none.
    /// </summary>
    private static async Task<Ok<IReadOnlyList<FilterListedView>>> ListFiltersAsync(string vault, INoteStore notes, HttpContext http, CancellationToken ct)
    {
        if (http.RequestServices.GetService<IFilterRunner>() is null) throw ApiErrors.NotFound("Filters are switched off on this server.");
        if (!VaultPath.TryParse("/" + vault, out var scope) || scope.Vault is null || scope.Vault != vault) throw ApiErrors.BadRequest("Give the vault's name.");
        var listed = await new Kumbu.Core.Filters.Filters(notes, "filter").ListAsync(scope, ct);
        return TypedResults.Ok<IReadOnlyList<FilterListedView>>([.. listed.Select(f => new FilterListedView(
            f.Name, f.IsBuiltin, f.Script.Description,
            [.. f.Script.Params.Select(p => new FilterParamView(
                p.Name, Kumbu.Core.Queries.Query.Name(p.Type), p.Required, p.Default is null ? null : Kumbu.Core.Queries.Evaluator.Display(p.Default),
                p.Description, p.Options, p.Min, p.Max))],
            f.Script.Problems))]);
    }

    /// <summary>
    /// A source's body for a table (update tables from source design §4): the version she saw, confirmed where another
    /// user last wrote it (D5, now for her session too), its parameters bound, then fetched as <c>curl</c> fetches it, logged
    /// in the source's vault with no target. The source's import filter, if it names one, runs on the bytes before they go to
    /// her browser (import filters spec §5.3); otherwise they go untouched.
    /// </summary>
    private static async Task<IResult> FetchSourceAsync(
        SourceFetchRequest body, INoteStore notes, IWriterLabels labels, [Microsoft.AspNetCore.Mvc.FromServices] IFetcher? fetcher, RequestCaller caller,
        SourceConfirmations confirmations, HttpContext http, CancellationToken ct)
    {
        var (source, _) = await FindAsync(body.Path, notes, ct);
        // Registered only where the operator switched filters on (KUMBU_FILTERS).
        var filterRunner = http.RequestServices.GetService<IFilterRunner>();
        if (source.Digest != body.Version) throw new ApiException(StatusCodes.Status409Conflict, "This source changed since you looked at it; look at it again.");
        var byOther = (await new WriterMarks(notes, labels).ByOthersAsync([source.Path], ct)).Count > 0;
        if (byOther && !await confirmations.IsConfirmedAsync(caller.User!.Id, source.Digest, ct))
        {
            throw new ApiException(StatusCodes.Status409Conflict, $"{source.Path.Value} was last changed by another user; look at it and confirm it before it runs with your sites and keys.", code: "unconfirmed");
        }

        if (source.Source.Problems.Count > 0) throw ApiErrors.BadRequest($"{source.Path.Value} can't run: {string.Join(" ", source.Source.Problems)}");
        var (url, problem) = Bind(source, body.Params ?? []);
        if (url is null) throw ApiErrors.BadRequest(problem!);
        if (url.OriginalString.Length > FetchRequest.MaxUrl) throw ApiErrors.BadRequest($"A URL is at most {FetchRequest.MaxUrl} characters long.");

        // The source's import filter (import filters spec §5.3), found and its arguments checked before anything is fetched.
        ListedFilter? filter = null;
        if (source.Source.Filter is { } filterName && filterName != "none")
        {
            if (filterRunner is null) throw ApiErrors.BadRequest($"{source.Path.Value} names the filter {filterName}, and filters are switched off on this server.");
            var (found, error) = await new Kumbu.Core.Filters.Filters(notes, "filter").FindAsync(filterName, ct);
            if (found is null) throw ApiErrors.BadRequest(Sentence(error!.Output));
            try
            {
                found.Script.Bind(source.Source.FilterArgs);
            }
            catch (Kumbu.Core.Queries.QueryError e)
            {
                throw ApiErrors.BadRequest($"{source.Path.Value}: its filter {found.Name} can't run: {e.Message}");
            }

            filter = found;
        }

        // Without curl on the server there is no fetcher, and the switch's filter has answered 404 before this runs.
        var fetched = await fetcher!.FetchAsync(new FetchRequest(url, source.Path, null, byOther ? source.Digest : null), ct);
        if (fetched.Refusal is { } refusal)
        {
            throw new ApiException(refusal switch
            {
                FetchRefusals.NotAllowed or FetchRefusals.NotPermitted or FetchRefusals.NotConfirmed => StatusCodes.Status403Forbidden,
                FetchRefusals.RateLimited => StatusCodes.Status429TooManyRequests,
                FetchRefusals.SwitchedOff => StatusCodes.Status404NotFound,
                _ => StatusCodes.Status502BadGateway,
            }, Sentence(fetched.Message ?? refusal), code: refusal);
        }

        // Never the body: a key an API echoes back in its error stays out of the page.
        if (!fetched.IsSuccess) throw new ApiException(StatusCodes.Status502BadGateway, $"{url.Host} answered {fetched.Status}{(fetched.Reason is { Length: > 0 } r ? " " + r : "")}.");
        if (filter is not null)
        {
            // The page sees the data anyway, so a failure may quote it; only its first line, the sentence.
            var (output, failure) = await FilterRun.RunAsync("filter", filterRunner!, filter, source.Source.FilterArgs, fetched.Body, quote: true, deadline: null, ct);
            if (failure is not null)
            {
                var sentence = Sentence(failure.Output.Split('\n')[0]);
                throw failure.Kind == ShellErrorKind.Unavailable ? new ApiException(StatusCodes.Status503ServiceUnavailable, sentence) : new ApiException(StatusCodes.Status422UnprocessableEntity, sentence);
            }

            // The filter's output hint says what it made; without one, the site's type stays.
            var made = filter.Script.Output?.Trim().ToLowerInvariant() switch
            {
                "csv" => "text/csv",
                "tsv" => "text/tab-separated-values",
                "json" => "application/json",
                "text" => "text/plain",
                _ => fetched.ContentType,
            };
            if (made is not null && IsPrintable(made)) http.Response.Headers[ContentTypeHeader] = made;
            return TypedResults.Bytes(output!, "application/octet-stream");
        }

        if (fetched.ContentType is { } type && IsPrintable(type)) http.Response.Headers[ContentTypeHeader] = type;
        return TypedResults.Bytes(fetched.Body.ToArray(), "application/octet-stream");
    }

    /// <summary>The fetcher's or a filter's sentence for the page: without <c>curl:</c> or <c>filter:</c>, which name the command an agent typed.</summary>
    private static string Sentence(string message)
    {
        var text = message.StartsWith("curl: ", StringComparison.Ordinal) ? message["curl: ".Length..]
            : message.StartsWith("filter: ", StringComparison.Ordinal) ? message["filter: ".Length..] : message;
        return text.Length == 0 ? text : char.ToUpperInvariant(text[0]) + text[1..];
    }

    private static bool IsPrintable(string value) => value.Length <= 256 && value.All(c => c is >= ' ' and <= '~');

    /// <summary>A source's URL with <c>name=value</c> parameters bound, as <c>curl --param</c> binds them; else why not.</summary>
    private static (Uri? Url, string? Problem) Bind(ListedSource source, IReadOnlyList<string> pairs)
    {
        var arguments = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        foreach (var pair in pairs)
        {
            var eq = pair.IndexOf('=');
            if (eq <= 0) return (null, $"Give a parameter as name=value, not '{pair}'.");
            arguments[pair[..eq]] = [.. arguments.GetValueOrDefault(pair[..eq]) ?? [], pair[(eq + 1)..]];
        }

        try
        {
            return (source.Source.Bind(arguments), null);
        }
        catch (Kumbu.Core.Queries.QueryError e)
        {
            return (null, e.Message);
        }
    }

    private static async Task<(ListedSource Source, StoredNote Note)> FindAsync(string path, INoteStore notes, CancellationToken ct)
    {
        if (!VaultPath.TryParse(path, out var parsed) || parsed.Vault is null) throw ApiErrors.BadRequest("Give the source's path, such as /Work/Sources/heating.md.");
        var note = await notes.GetAsync(parsed, ct) ?? throw ApiErrors.NotFound($"You have no note {parsed.Value}.");
        var source = ListedSource.Of(parsed, note.Content);
        if (!SourceNote.IsSource(note.Content)) throw ApiErrors.BadRequest($"{parsed.Value} isn't a named source.");
        return (source, note);
    }

    public const string CurlOffSentence = "This server doesn't fetch from the web.";

    /// <summary>Whether the server fetches at all (<c>KUMBU_CURL</c>).</summary>
    internal static bool CurlOn(HttpContext http) => http.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.Curl.Enabled;

    internal static async ValueTask<object?> Switched(EndpointFilterInvocationContext context, EndpointFilterDelegate next) =>
        context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.Curl.Enabled
            ? await next(context)
            : ApiErrors.Result(StatusCodes.Status404NotFound, "Not found.");

    /// <summary>Opening her sites settles her fetch keys (fetch keys at rest design §2 #5, #6): the preview's sites move, and
    /// her apps that may fetch get the slots they lack, so the link of an app's refusal is all it takes.</summary>
    private static async Task<Ok<FetchSitesView>> ListAsync(
        RequestCaller caller, FetchSites sites, FetchKeys fetchKeys, FetchLog log, ApiKeys keys, Connections connections, IOptions<KumbuOptions> options, CancellationToken ct) =>
        TypedResults.Ok(View(await ReadAsync(caller, sites, fetchKeys, ct), await log.UsageAsync(caller, await HiddenAppsAsync(caller, keys, connections, ct), ct), options.Value));

    /// <summary>A change is sealed under her fetch key, made for her first site; then her apps that may fetch get their slots of it.</summary>
    private static async Task<Created<FetchSiteView>> AddAsync(FetchSiteRequest body, RequestCaller caller, FetchSites sites, FetchKeys fetchKeys, CancellationToken ct)
    {
        var site = await sites.AddAsync(caller.User!.Id, await fetchKeys.EnsureAsync(caller.User!.Id, caller.UserKey!, ct), Input(body), ct);
        await fetchKeys.SettleAsync(caller.User!.Id, caller.UserKey!, ct);
        return TypedResults.Created($"/api/account/fetch-sites/{site.Id}", View(site, SiteUsage.None));
    }

    private static async Task<Ok<FetchSiteView>> EditAsync(
        string id, FetchSiteRequest body, RequestCaller caller, FetchSites sites, FetchKeys fetchKeys, FetchLog log, ApiKeys keys, Connections connections, CancellationToken ct)
    {
        var site = await sites.EditAsync(caller.User!.Id, await fetchKeys.EnsureAsync(caller.User!.Id, caller.UserKey!, ct), id, Input(body), ct)
            ?? throw ApiErrors.NotFound(NoSuchSiteSentence);
        await fetchKeys.SettleAsync(caller.User!.Id, caller.UserKey!, ct);
        return TypedResults.Ok(View(site, (await log.UsageAsync(caller, await HiddenAppsAsync(caller, keys, connections, ct), ct)).GetValueOrDefault(site.Id, SiteUsage.None)));
    }

    private static async Task<NoContent> RemoveAsync(string id, RequestCaller caller, FetchSites sites, FetchKeys fetchKeys, CancellationToken ct) =>
        await sites.RemoveAsync(caller.User!.Id, await fetchKeys.EnsureAsync(caller.User!.Id, caller.UserKey!, ct), id, ct)
            ? TypedResults.NoContent()
            : throw ApiErrors.NotFound(NoSuchSiteSentence);

    private static async Task<Ok<FetchSitesView>> SetAnyHostAsync(
        FetchAnyHostRequest body, RequestCaller caller, FetchSites sites, FetchKeys fetchKeys, FetchLog log, ApiKeys keys, Connections connections, IOptions<KumbuOptions> options,
        CancellationToken ct)
    {
        if (!options.Value.Curl.AnyHost) throw ApiErrors.NotFound(AnyHostNotOfferedSentence);
        await sites.SetAnyHostAsync(caller.User!.Id, body.On, ct);
        return TypedResults.Ok(View(await ReadAsync(caller, sites, fetchKeys, ct), await log.UsageAsync(caller, await HiddenAppsAsync(caller, keys, connections, ct), ct), options.Value));
    }

    /// <summary>Her sites as her session opens them, settled first; sealed under a fetch key that doesn't open, as none that open.</summary>
    private static async Task<FetchSitesState> ReadAsync(RequestCaller caller, FetchSites sites, FetchKeys fetchKeys, CancellationToken ct)
    {
        var state = await sites.ReadAsync(caller.User!.Id, await fetchKeys.SettleAsync(caller.User!.Id, caller.UserKey!, ct), ct);
        return state.Locked ? state with { Locked = false, Unopenable = true } : state;
    }

    private static SiteInput Input(FetchSiteRequest body) =>
        new(body.Hosts, body.Prefixes ?? [], body.Label, [.. (body.Headers ?? []).Select(h => new HeaderInput(h.Id, h.Name, h.Prefix ?? "", h.Value))]);

    private static FetchSitesView View(FetchSitesState state, IReadOnlyDictionary<string, SiteUsage> usage, KumbuOptions options) =>
        new([.. state.Sites.Select(s => View(s, usage.GetValueOrDefault(s.Id, SiteUsage.None)))], state.Unopenable, options.Curl.AnyHost, state.AnyHost);

    private static FetchSiteView View(Site site, SiteUsage usage) =>
        new(site.Id, site.Hosts, site.Prefixes, site.Label, new DateTimeOffset(site.CreatedAt, TimeSpan.Zero),
            [.. site.Headers.Select(h => new FetchHeaderView(h.Id, h.Name, h.Prefix, h.Masked.LastFour))], usage.Uses, usage.Recent, usage.LastApp, usage.LastVault);
}
