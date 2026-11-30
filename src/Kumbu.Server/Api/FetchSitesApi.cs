// SPDX-License-Identifier: AGPL-3.0-or-later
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
    }

    internal static async ValueTask<object?> Switched(EndpointFilterInvocationContext context, EndpointFilterDelegate next) =>
        context.HttpContext.RequestServices.GetRequiredService<IOptions<KumbuOptions>>().Value.Curl.Enabled
            ? await next(context)
            : ApiErrors.Result(StatusCodes.Status404NotFound, "Not found.");

    private static async Task<Ok<FetchSitesView>> ListAsync(RequestCaller caller, FetchSites sites, FetchLog log, IOptions<KumbuOptions> options, CancellationToken ct) =>
        TypedResults.Ok(View(await sites.ReadAsync(caller.User!.Id, ct), await log.UsageAsync(caller, ct), options.Value));

    private static async Task<Created<FetchSiteView>> AddAsync(FetchSiteRequest body, RequestCaller caller, FetchSites sites, CancellationToken ct)
    {
        var site = await sites.AddAsync(caller.User!.Id, Input(body), ct);
        return TypedResults.Created($"/api/account/fetch-sites/{site.Id}", View(site, SiteUsage.None));
    }

    private static async Task<Ok<FetchSiteView>> EditAsync(string id, FetchSiteRequest body, RequestCaller caller, FetchSites sites, FetchLog log, CancellationToken ct)
    {
        var site = await sites.EditAsync(caller.User!.Id, id, Input(body), ct) ?? throw ApiErrors.NotFound(NoSuchSiteSentence);
        return TypedResults.Ok(View(site, (await log.UsageAsync(caller, ct)).GetValueOrDefault(site.Id, SiteUsage.None)));
    }

    private static async Task<NoContent> RemoveAsync(string id, RequestCaller caller, FetchSites sites, CancellationToken ct) =>
        await sites.RemoveAsync(caller.User!.Id, id, ct) ? TypedResults.NoContent() : throw ApiErrors.NotFound(NoSuchSiteSentence);

    private static async Task<Ok<FetchSitesView>> SetAnyHostAsync(
        FetchAnyHostRequest body, RequestCaller caller, FetchSites sites, FetchLog log, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!options.Value.Curl.AnyHost) throw ApiErrors.NotFound(AnyHostNotOfferedSentence);
        await sites.SetAnyHostAsync(caller.User!.Id, body.On, ct);
        return TypedResults.Ok(View(await sites.ReadAsync(caller.User!.Id, ct), await log.UsageAsync(caller, ct), options.Value));
    }

    private static SiteInput Input(FetchSiteRequest body) =>
        new(body.Hosts, body.Prefixes ?? [], body.Label, [.. (body.Headers ?? []).Select(h => new HeaderInput(h.Id, h.Name, h.Prefix ?? "", h.Value))]);

    private static FetchSitesView View(FetchSitesState state, IReadOnlyDictionary<string, SiteUsage> usage, KumbuOptions options) =>
        new([.. state.Sites.Select(s => View(s, usage.GetValueOrDefault(s.Id, SiteUsage.None)))], state.Unopenable, options.Curl.AnyHost, state.AnyHost);

    private static FetchSiteView View(Site site, SiteUsage usage) =>
        new(site.Id, site.Hosts, site.Prefixes, site.Label, new DateTimeOffset(site.CreatedAt, TimeSpan.Zero),
            [.. site.Headers.Select(h => new FetchHeaderView(h.Id, h.Name, h.Prefix, h.Masked.LastFour))], usage.Uses, usage.Recent, usage.LastApp, usage.LastVault);
}
