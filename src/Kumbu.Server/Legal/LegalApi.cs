// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Legal;

/// <summary>
/// <c>GET /api/legal?lang=de</c>: the imprint and the privacy statement, without signing in, for the sign-in page as for
/// the app (ADR 0092). 404 while the operator hasn't switched them on (<c>KUMBU_LEGAL</c>): then the web app shows no link.
/// </summary>
public static class LegalApi
{
    public static void MapLegalApi(this IEndpointRouteBuilder app)
    {
        app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).AllowAnonymous()
            .MapGet("/legal", ReadAsync).Errors(404);
    }

    private static async Task<Results<Ok<LegalView>, JsonHttpResult<ApiError>>> ReadAsync(string? lang, LegalTexts texts, IOptions<KumbuOptions> options, CancellationToken ct) =>
        options.Value.Legal.Enabled
            ? TypedResults.Ok(await texts.ReadAsync(texts.Language(lang), ct))
            : TypedResults.Json(new ApiError("This server shows no imprint or privacy statement."), statusCode: StatusCodes.Status404NotFound);
}
