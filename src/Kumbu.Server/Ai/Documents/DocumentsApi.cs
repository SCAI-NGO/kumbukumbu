// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Ai;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Ai.Documents;

/// <summary>The PDF at its <c>version</c>, the pages <c>first</c> to <c>last</c>, and the level to read them with.</summary>
public sealed record StartDocumentRequest(string Vault, string Path, string Version, int First, int Last, string Level);

public sealed record DocumentStartedView(string Id);

/// <summary><c>form</c>: <c>note</c> or <c>folder</c>, a note per chapter; <c>folder</c>: where to, a path in the PDF's vault,
/// empty for the vault's own level.</summary>
public sealed record AcceptDocumentRequest(string Form, string Folder);

public sealed record DraftNoteView(string Name, string Text);

/// <summary>A draft in both forms: as one note, null where it is too long for one, and as a folder with one per chapter, null without two chapters; the pages that
/// couldn't be read, and how many pictures come with saving; <c>begun</c>: the form and folder of a saving that stopped
/// halfway, which it goes on with; <c>saving</c>: it is being saved right now.</summary>
public sealed record DocumentDraftView(DraftNoteView? Note, IReadOnlyList<DraftNoteView>? Folder, IReadOnlyList<int> Unread, int Pictures, AcceptDocumentRequest? Begun, bool Saving);

/// <summary>A job: its state (<see cref="DocumentStates"/>) with the reason of a pause or failure and, for a spent budget, until
/// when; the PDF; the pages asked for and how many are read; the <c>draft</c> once it is done, the note to open once it is
/// saved.</summary>
public sealed record DocumentJobView(
    string Id, string State, string? Reason, DateTime? Until, string Vault, string Path, int First, int Last, int Read, string Level, DateTime At, DateTime ExpiresAt,
    DocumentDraftView? Draft, string? Result);

/// <summary>
/// Notes from a PDF (understanding documents spec §3, ADR 0219): starting a job, looking at it, going on with it, saving its
/// draft and discarding it. Session only, as all AI actions. A job of another person, or of a vault the caller can't open
/// now, answers 404.
/// </summary>
public static class DocumentsApi
{
    public const int MaxPages = 300;

    /// <summary>The jobs a person can have that aren't over, drafts to save included.</summary>
    internal const int MaxOpen = 20;

    public const string NoJobSentence = "There is no such job.";
    public const string NotForAiSentence = "This file is Not for AI.";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void Map(RouteGroupBuilder ai)
    {
        ai.MapPost("/documents", StartAsync).Errors(400, 401, 403, 404, 409, 413, 429, 503);
        ai.MapGet("/documents/{id}", GetAsync).Errors(401, 403, 404);
        ai.MapPost("/documents/{id}/resume", ResumeAsync).Errors(401, 403, 404, 409);
        ai.MapPost("/documents/{id}/accept", AcceptAsync).Produces(StatusCodes.Status200OK, contentType: "application/x-ndjson").Errors(400, 401, 403, 404, 409, 413);
        ai.MapDelete("/documents/{id}", DeleteAsync).Errors(401, 403, 404, 409);
    }

    private static async Task<Ok<DocumentStartedView>> StartAsync(
        StartDocumentRequest body, HttpContext http, RequestCaller caller, EncryptedNoteStore notes, IAttachmentPixels pixels, AiStore store, AiCalls calls, DocumentJobs jobs,
        DocumentJobRunner runner, CancellationToken ct)
    {
        if (!AiApi.LevelNames.Contains(body.Level)) throw ApiErrors.BadRequest("level is quick, balanced or thorough.");
        var path = ApiPaths.Parse(body.Vault ?? "", body.Path, PathKind.Attachment);
        var file = await notes.GetAttachmentAsync(path, ct) ?? throw ApiErrors.NotFound($"There is no file {path.Value}.");
        if (file.Current.MediaType != "application/pdf") throw ApiErrors.BadRequest($"{path.Value} is no PDF.");
        if (file.Version != body.Version) throw new ApiException(StatusCodes.Status409Conflict, "The file changed meanwhile.");
        var access = (await caller.OpenVaultsAsync(ct)).First(v => v.Name == path.Segments[0]);
        if (access.Vault.Kind == VaultKinds.WebDav) throw ApiErrors.BadRequest("Notes are made from PDFs in a vault, not on a drive.");
        if (await notes.VaultNotForAiAsync(access.Name, ct) || file.NotForAi.Mine || file.NotForAi.Owner) throw new ApiException(StatusCodes.Status403Forbidden, NotForAiSentence);
        RequireWrite(caller, access);

        PdfAnalysis analysis;
        try
        {
            analysis = await pixels.AnalysisAsync(path, file.Current, runIfPending: true, ct) ?? throw ApiErrors.Busy();
        }
        catch (PixelsUnavailableException e)
        {
            throw e.Problem is PixelsProblem.AnalysisUnavailable or PixelsProblem.Unavailable or PixelsProblem.Busy ? ApiErrors.Busy()
                : new ApiException(e.Problem == PixelsProblem.TooLarge ? StatusCodes.Status413PayloadTooLarge : StatusCodes.Status400BadRequest, e.Message);
        }

        if (body.First < 1 || body.Last < body.First || body.Last > analysis.PageCount) throw ApiErrors.BadRequest($"The pages are 1 to {analysis.PageCount}.");
        if (body.Last - body.First >= MaxPages) throw ApiErrors.BadRequest($"At most {MaxPages} pages at once; make notes of the rest afterwards.");

        // What would stop the job at its first call is said now.
        var state = await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct);
        await calls.RouteAsync(caller.User, caller.UserKey!, state, access, null, body.Level, vision: true, ct);

        var figures = analysis.Pages.Where(p => p.Number >= body.First && p.Number <= body.Last)
            .SelectMany(p => p.Regions.Select((r, i) => new DocumentFigure($"p{p.Number}-{i + 1}", p.Number, r.X, r.Y, r.Width, r.Height))).ToList();
        var details = new DocumentDetails(string.Join('/', path.Segments.Skip(1)), file.Version, body.Level, figures);

        await jobs.Starting.WaitAsync(ct);
        try
        {
            // Those of a vault she can't open now answer 404: she could do nothing about them.
            var vaults = (await caller.OpenVaultsAsync(ct)).Select(v => v.Id).ToHashSet(StringComparer.Ordinal);
            var open = (await jobs.ListAsync(caller.User.Id, caller.UserKey!, runner.Holds, null, ct))
                .Where(j => j.State is not (DocumentStates.Saved or DocumentStates.Failed) && vaults.Contains(j.Document.Vault)).ToList();
            if (open.FirstOrDefault(j => j.State != DocumentStates.Done && j.Document.Vault == access.Id && j.Details.Path == details.Path && j.Details.Version == details.Version
                && j.Details.Level == body.Level && (j.Document.First, j.Document.Last) == (body.First, body.Last)) is { } same)
            {
                return TypedResults.Ok(new DocumentStartedView(same.Id));
            }

            if (open.Count >= MaxOpen) throw new ApiException(StatusCodes.Status429TooManyRequests, $"You have {MaxOpen} PDFs being read or waiting for you to save them; save or discard some first.");
            await store.ChangeAsync(caller.User.Id, caller.UserKey!, s => s.Remembered["pdf-notes"] = body.Level, ct);
            var id = DocumentJobs.NewId();
            await runner.EnterAsync(id, AccessOf(caller), Session(http), async () =>
            {
                await jobs.AddAsync(id, caller.User.Id, caller.UserKey!, access.Id, body.First, body.Last, details, ct);
                return true;
            }, ct);
            return TypedResults.Ok(new DocumentStartedView(id));
        }
        finally
        {
            jobs.Starting.Release();
        }
    }

    private static async Task<Ok<DocumentJobView>> GetAsync(string id, RequestCaller caller, DocumentJobs jobs, DocumentJobRunner runner, CancellationToken ct)
    {
        var (job, access) = await FindAsync(id, caller, jobs, runner, ct);
        DocumentDraftView? draft = null;
        if (job.State == DocumentStates.Done)
        {
            var parts = await jobs.PartsAsync(job, ct);
            var text = DocumentAssembly.Join(parts.Select(p => p.Text));
            var title = DocumentSaver.Title(job);
            IReadOnlyList<DraftNoteView>? Form(bool chapters) => DocumentSaver.Notes(job, text, chapters, "", title, _ => null)?.Select(n => new DraftNoteView(n.Name, n.Text)).ToList();
            draft = new DocumentDraftView(
                Form(false)?[0], Form(true), [.. parts.Where(p => p.Unread).Select(p => p.First)],
                DocumentAssembly.FiguresIn(text).Count(f => job.Details.Figures.Any(d => d.Id == f)),
                job.Details.Saving is { } begun ? new AcceptDocumentRequest(begun.Chapters ? "folder" : "note", begun.Folder) : null,
                jobs.Saving.ContainsKey(id));
        }

        return TypedResults.Ok(View(job, access, draft));
    }

    private static async Task<NoContent> ResumeAsync(
        string id, HttpContext http, RequestCaller caller, DocumentJobs jobs, DocumentJobRunner runner, AiStore store, AiCalls calls, CancellationToken ct)
    {
        var (job, access) = await FindAsync(id, caller, jobs, runner, ct);
        // Asked now which provider it is, so that the web app can tell her: the job itself has nobody to ask.
        if (job is { State: DocumentStates.Paused, Reason: DocumentReasons.Untold })
        {
            await calls.RouteAsync(caller.User!, caller.UserKey!, await store.ReadAsync(caller.User!.Id, caller.UserKey!, ct), access, null, job.Details.Level, vision: true, ct);
        }

        // A job cut off by a restart is still stored as waiting or running; one that a runner holds isn't let in twice.
        if (job.State != DocumentStates.Paused
            || !await runner.EnterAsync(id, AccessOf(caller), Session(http), () => jobs.MoveAsync(id, [DocumentStates.Paused, .. DocumentStates.Active], DocumentStates.Waiting, null, null, ct), ct))
        {
            throw new ApiException(StatusCodes.Status409Conflict, "This job isn't paused.");
        }

        return TypedResults.NoContent();
    }

    /// <summary>NDJSON: <c>{ t: "progress", done, total }</c>, then <c>{ t: "done", path, missing }</c> with the note to open and how many
    /// pictures couldn't be had, or <c>{ t: "error", error }</c>, after which saving again goes on.</summary>
    private static async Task AcceptAsync(
        string id, AcceptDocumentRequest body, HttpContext http, RequestCaller caller, DocumentJobs jobs, DocumentJobRunner runner, DocumentSaver saver, CancellationToken ct)
    {
        if (body.Form is not ("note" or "folder")) throw ApiErrors.BadRequest("form is note or folder.");
        var (job, access) = await FindAsync(id, caller, jobs, runner, ct);
        if (job.State != DocumentStates.Done) throw new ApiException(StatusCodes.Status409Conflict, "There is no draft to save.");
        RequireWrite(caller, access);
        var folder = string.Join('/', ApiPaths.Parse(access.Name, body.Folder, PathKind.Folder).Segments.Skip(1));
        if (!jobs.Saving.TryAdd(id, 0)) throw new ApiException(StatusCodes.Status409Conflict, "This draft is being saved already.");
        try
        {
            // Read again now that nobody else saves it: another request may just have.
            (job, access) = await FindAsync(id, caller, jobs, runner, ct);
            if (job.State != DocumentStates.Done) throw new ApiException(StatusCodes.Status409Conflict, "There is no draft to save.");
            var text = DocumentAssembly.Join((await jobs.PartsAsync(job, ct)).Select(p => p.Text));
            var saving = await saver.PlaceAsync(job, access, text, body.Form == "folder", folder, ct);

            http.Response.ContentType = "application/x-ndjson";
            http.Response.Headers.CacheControl = "no-store";
            try
            {
                var (path, missing) = await saver.WriteAsync(job, access, text, saving, (done, total) => WriteAsync(http, new { t = "progress", done, total }, ct), ct);
                await WriteAsync(http, new { t = "done", path = DocumentReader.InVault(access, path).Value, missing }, ct);
            }
            catch (Exception e) when (e is not OperationCanceledException && http.Response.HasStarted)
            {
                if (SentenceOf(e) is not { } sentence) throw;
                await WriteAsync(http, new { t = "error", error = sentence }, ct);
            }
        }
        finally
        {
            jobs.Saving.TryRemove(id, out _);
        }
    }

    private static async Task<NoContent> DeleteAsync(string id, RequestCaller caller, DocumentJobs jobs, DocumentJobRunner runner, CancellationToken ct)
    {
        await FindAsync(id, caller, jobs, runner, ct);
        if (jobs.Saving.ContainsKey(id)) throw new ApiException(StatusCodes.Status409Conflict, "This draft is being saved.");
        await runner.LeaveAsync(id);
        await jobs.DeleteAsync(id, ct);
        return TypedResults.NoContent();
    }

    /// <summary>What a failure says once the answer has begun; null for a fault.</summary>
    private static string? SentenceOf(Exception e) =>
        e is ApiException or QuotaExceededException or VaultReadOnlyException or VaultBusyException or VaultDeletedException ? e.Message : null;

    private static DocumentJobView View(DocumentJob job, VaultAccess access, DocumentDraftView? draft) => new(
        job.Id, job.State, job.Reason, job.Document.Until, access.Name, DocumentReader.InVault(access, job.Details.Path).Value, job.Document.First, job.Document.Last, job.Document.Read,
        job.Details.Level, job.Document.At, job.Document.ExpiresAt, draft,
        job.State == DocumentStates.Saved && job.Details.Saving?.Result is { } result ? DocumentReader.InVault(access, result).Value : null);

    private static async Task<(DocumentJob Job, VaultAccess Access)> FindAsync(string id, RequestCaller caller, DocumentJobs jobs, DocumentJobRunner runner, CancellationToken ct)
    {
        var job = (await jobs.ListAsync(caller.User!.Id, caller.UserKey!, runner.Holds, id, ct)).FirstOrDefault() ?? throw ApiErrors.NotFound(NoJobSentence);
        // A hidden discreet vault is none of the caller's open ones.
        var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(v => v.Id == job.Document.Vault) ?? throw ApiErrors.NotFound(NoJobSentence);
        return (job, access);
    }

    private static void RequireWrite(RequestCaller caller, VaultAccess access)
    {
        if (!caller.CanWrite(access.Name)) throw new ApiException(StatusCodes.Status403Forbidden, caller.ReadOnlySentence(access.Name));
    }

    private static SessionAccess AccessOf(RequestCaller caller) => new(caller.User!.Id, caller.UserKey!, caller.CredentialReadAt!.Value);

    private static string Session(HttpContext http) => Sessions.SubjectOf(http.Request.Cookies[CallerMiddleware.SessionCookie]!)!;

    private static async Task WriteAsync(HttpContext http, object frame, CancellationToken ct)
    {
        await JsonSerializer.SerializeAsync(http.Response.Body, frame, Json, ct);
        await http.Response.Body.WriteAsync("\n"u8.ToArray(), ct);
        await http.Response.Body.FlushAsync(ct);
    }
}
