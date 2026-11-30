// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Server.Auth;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A parameter of a listed query: its name, its type as Obsidian names it, and whether a run needs it.</summary>
public sealed record ListedParamView(string Name, string Type, bool Required);

/// <summary>A query of the vault (queries UI spec 5.7): its path in the vault, its title, the first sentence of its
/// prose (null when it has none, and for a <c>.base</c> file) and its parameters.</summary>
public sealed record ListedQueryView(string Path, string Title, string? Sentence, IReadOnlyList<ListedParamView> Params);

/// <summary>
/// A run the app asks for (queries UI plan §1): the query note, base block's note or <c>.base</c> file by its path in
/// the vault, the view (the first when left out), the arguments by parameter (a text, or a list for a list parameter),
/// <c>rows</c>, how many rows the screen wants worked out, which replaces the view's own <c>limit</c> for this run, and
/// <c>source</c>, the text being edited, run as the query at <c>path</c> without being saved (the editor's preview): it
/// opens nothing <c>path</c> doesn't, as the note there must exist and be the caller's to read. <c>block</c>: the one base
/// block of the note whose views run (<see cref="Query.Block"/>), counted from 0. <c>sort</c>: a column of the view and
/// ASC or DESC, in place of the view's own sort for this run. <c>meaning: false</c>: a query that ranks by meaning is
/// refused, as a Python block's runs are (audit 0.8.0 D7).
/// </summary>
public sealed record QueryRequest(string Path, string? View = null, Dictionary<string, JsonElement>? Args = null, int? Rows = null, string? Source = null, int? Block = null, RunSort? Sort = null, bool? Meaning = null);

/// <summary>Runs queries for the web app where the server holds the data (ADR 0053): vaults not kept on the device, and
/// every query with <c>meaning:</c>. The same engine and reading as <c>query execute</c>.</summary>
public static class QueryApi
{
    public static void MapQueryApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/vaults/{vault}").AddEndpointFilter(ApiErrors.Filter);
        api.MapPost("/query", RunAsync).Produces<RunFailure>(StatusCodes.Status400BadRequest).Errors(401, 404, 503);
        api.MapGet("/queries", ListAsync).Errors(400, 401, 404, 503);
    }

    /// <summary>
    /// The run as a <see cref="QueryRun"/>; a call that can't run (a syntax error, a missing or wrong argument, an
    /// unknown view, too much work, meaning not available) a 400 with its <see cref="RunFailure"/>; a path that is no
    /// note or <c>.base</c> file the caller can read a 404. The run stops at the next row once the request is aborted
    /// (Stop in the app), and takes one of the places of the calls that cost seconds of CPU (<see cref="HeavyCallGate"/>).
    /// </summary>
    private static async Task<Results<Ok<QueryRun>, BadRequest<RunFailure>>> RunAsync(
        string vault, QueryRequest body, INoteStore store, ISearchIndex index, ICallerZone zone, TimeProvider time,
        HeavyCallGate gate, RequestCaller caller, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(body.Path) || body.Path.StartsWith('/')) throw ApiErrors.BadRequest("Give the query's path in the vault (path), e.g. Queries/Due.md.");
        if (body.Rows is < 0) throw ApiErrors.BadRequest("rows is how many rows to work out: 0 or more.");
        if (body.Sort is { } sort && (string.IsNullOrEmpty(sort.Column) || sort.Direction is not ("ASC" or "DESC")))
            throw ApiErrors.BadRequest("sort is a column of the view and its direction, ASC or DESC.");
        if (body.Source is { } source && System.Text.Encoding.UTF8.GetByteCount(source) > NoteWriter.MaxBytes)
            throw ApiErrors.BadRequest($"source is larger than a note may be ({NoteWriter.MaxBytes} bytes).");
        var path = ApiPaths.Parse(vault, body.Path, PathKind.NoteOrAttachment);
        var arguments = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        foreach (var (name, value) in body.Args ?? [])
        {
            arguments[name] = value.ValueKind switch
            {
                JsonValueKind.String => [value.GetString()!],
                JsonValueKind.Array when value.EnumerateArray().All(v => v.ValueKind == JsonValueKind.String) => [.. value.EnumerateArray().Select(v => v.GetString()!)],
                _ => throw ApiErrors.BadRequest($"The argument '{name}' is a text, or a list of texts for a list parameter."),
            };
        }

        var command = new QueryCommand(store, () => time.GetUtcNow().UtcDateTime, zone, index);
        using var place = await gate.StartAsync(caller.User?.Id ?? "", ct);
        try
        {
            var run = await command.RunAsync(path, body.View, arguments, body.Rows, ct, body.Source, body.Block, body.Sort, body.Meaning != false)
                ?? throw await NoteApi.MissingAsync(store, path, ct);
            return TypedResults.Ok(run);
        }
        catch (QueryError e)
        {
            return TypedResults.BadRequest(new RunFailure(e.Code, e.Message, e.Code is "syntax" ? e.Position : null, e.Param));
        }
    }

    /// <summary>The vault's queries as <c>query ls</c> lists them, in path order: notes with <c>type: query</c> and
    /// <c>.base</c> files the caller may read, the archive left out.</summary>
    private static async Task<Ok<ListedQueryView[]>> ListAsync(string vault, INoteStore store, ISearchIndex index, ICallerZone zone, TimeProvider time, CancellationToken ct)
    {
        var root = ApiPaths.Parse(vault, null, note: false);
        await NoteApi.RequireVaultAsync(store, root, ct);
        var command = new QueryCommand(store, () => time.GetUtcNow().UtcDateTime, zone, index);
        return TypedResults.Ok((await command.ListAsync(root, ct))
            .Select(q => new ListedQueryView(
                string.Join('/', q.Path.Segments.Skip(1)), q.Title, q.Sentence,
                [.. q.Params.Select(p => new ListedParamView(p.Name, Query.Name(p.Type), p.Required))]))
            .ToArray());
    }
}
