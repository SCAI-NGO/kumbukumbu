// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Ai;
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Ai.Documents;

/// <summary>A job can't go on now (<see cref="DocumentStates.Paused"/>) or at all (<see cref="DocumentStates.Failed"/>).</summary>
internal sealed class DocumentStoppedException(string state, string reason, DateTime? until = null) : Exception(reason)
{
    public string State { get; } = state;

    public string Reason { get; } = reason;

    public DateTime? Until { get; } = until;

    public static DocumentStoppedException Paused(string reason, DateTime? until = null) => new(DocumentStates.Paused, reason, until);

    public static DocumentStoppedException Failed(string reason) => new(DocumentStates.Failed, reason);
}

/// <summary>
/// Reads the pages of a job, a few a call (understanding documents spec §3.2), each call with the person's access as it is
/// then. An answer that is cut off, refused or empty is asked for again with half the pages; a page nobody reads is marked
/// in the text. Logs name ids only.
/// </summary>
public sealed class DocumentReader(DocumentJobs jobs, SessionScope scope, AiStore store, AiCalls calls, TimeProvider time)
{
    /// <summary>What fits the models that take eight pictures at most, and keeps an answer far from their output limits.</summary>
    internal const int PagesPerCall = 4;

    private const int MaxTokens = 32_000;

    /// <summary>The waits before a call that found the provider or the renderer busy or away is tried again.</summary>
    internal TimeSpan[] Waits { get; set; } = [TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(60)];

    /// <summary>What is left of the job's pages, until all are written.</summary>
    internal async Task ReadAsync(DocumentJob job, SessionAccess access, CancellationToken ct)
    {
        var parts = (await jobs.PartsAsync(job, ct)).ToList();
        var written = new DocumentText();
        foreach (var part in parts) written.Add(part.Text);
        for (var next = parts.Count == 0 ? job.Document.First : parts[^1].Last + 1; next <= job.Document.Last; next = parts[^1].Last + 1)
        {
            await PagesAsync(job, access, parts, written, next, Math.Min(next + PagesPerCall - 1, job.Document.Last), ct);
        }

        // Nothing but pages that are missing: no draft.
        if (parts.All(p => p.Unread)) throw DocumentStoppedException.Failed(DocumentReasons.Unreadable);
    }

    private async Task PagesAsync(DocumentJob job, SessionAccess access, List<DocumentPart> parts, DocumentText written, int first, int last, CancellationToken ct)
    {
        var headings = written.OpenHeadings;
        var (text, picturesRefused) = await AskAsync(job, access, first, last, headings, written.Tail, ct);
        if (text is null && first < last)
        {
            var middle = (first + last) / 2;
            await PagesAsync(job, access, parts, written, first, middle, ct);
            await PagesAsync(job, access, parts, written, middle + 1, last, ct);
            return;
        }

        // Before anything was read, a refusal of the pictures is about the model, not about this page.
        if (text is null && picturesRefused && parts.All(p => p.Unread)) throw DocumentStoppedException.Paused(DocumentReasons.Model);
        var part = text is null
            ? new DocumentPart(first, last, $"> [!warning] Page {first} is missing\n> The model couldn't read it; see the PDF.", Unread: true)
            : new DocumentPart(first, last, DocumentAssembly.Clean(text, headings), Unread: false);
        // Deleted with its vault or account.
        if (!await jobs.AddPartAsync(job, part, ct)) throw DocumentStoppedException.Failed(DocumentReasons.Gone);
        parts.Add(part);
        written.Add(part.Text);
    }

    /// <summary>The pages' text; null for an answer that is of no use.</summary>
    private async Task<(string? Text, bool PicturesRefused)> AskAsync(
        DocumentJob job, SessionAccess access, int first, int last, IReadOnlyList<string> headings, string tail, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            var (text, problem) = ((string?)null, (string?)null);
            try
            {
                (text, problem) = await scope.RunAsync(access, (services, caller) => CallAsync(services, caller, job, access.UserKey, first, last, headings, tail, ct), ct);
            }
            catch (VaultBusyException) when (attempt < Waits.Length)
            {
                // Being re-encrypted: it opens again.
                problem = LlmErrors.Unavailable;
            }

            switch (problem)
            {
                case null: return (text, false);
                case LlmErrors.TooLong: return (null, false);
                case LlmErrors.NoPictures: return (null, true);
                case LlmErrors.Key: throw DocumentStoppedException.Paused(DocumentReasons.Provider);
            }

            if (attempt == Waits.Length) throw DocumentStoppedException.Paused(DocumentReasons.Provider);
            await Task.Delay(Waits[attempt], time, ct);
        }
    }

    private async Task<(string? Text, string? Problem)> CallAsync(
        IServiceProvider services, RequestCaller caller, DocumentJob job, byte[] userKey, int first, int last, IReadOnlyList<string> headings, string tail, CancellationToken ct)
    {
        var (access, file) = await OpenAsync(services, caller, job, ct);
        AiRoute route;
        try
        {
            // The route before the pictures, which cost the sidecar seconds: a spent budget needs none.
            route = await calls.RouteAsync(caller.User!, await store.ReadAsync(caller.User!.Id, userKey, ct), access, null, job.Details.Level, vision: true, ct);
        }
        catch (ApiException e)
        {
            // Momentary: the vault was read again just now.
            if (e.Message == AiApi.VaultChangedSentence) return (null, LlmErrors.Unavailable);
            throw e switch
            {
                { Code: AiApi.BudgetCode } => DocumentStoppedException.Paused(DocumentReasons.Budget, NextMonth()),
                { Message: LevelResolver.NoUpstream or LevelResolver.NoModel or LevelResolver.NoVision or LevelResolver.NotOnServerKeys } =>
                    DocumentStoppedException.Paused(DocumentReasons.Model),
                _ => DocumentStoppedException.Failed(DocumentReasons.Refused),
            };
        }

        var pixels = services.GetRequiredService<IAttachmentPixels>();
        var tag = ActionPrompts.NewTag();
        var parts = new List<LlmPart>();
        try
        {
            var texts = await pixels.PageTextAsync(file.Path, file.Current, first, last, ct);
            for (var page = first; page <= last; page++)
            {
                var picture = await pixels.PageAsync(file.Path, file.Current, page, SizeStep.Medium, null, 0, ct);
                var figures = job.Details.Figures.Where(f => f.Page == page).ToList();
                parts.Add(new LlmPart(PdfPrompt.Page(tag, page, picture.OriginalWidth, picture.OriginalHeight, figures, texts?.ElementAtOrDefault(page - first) ?? "")));
                parts.Add(new LlmPart(Picture: picture.Data, MediaType: picture.MediaType));
            }
        }
        catch (PixelsUnavailableException e)
        {
            return e.Problem is PixelsProblem.Unavailable or PixelsProblem.Busy ? (null, LlmErrors.Unavailable) : (null, null);
        }

        var system = Preambles.Wrap(PdfPrompt.System(tag, headings, tail), route.Offer.Model.Quirks, route.Adult);
        var text = new StringBuilder();
        LlmEvent? end = null;
        await foreach (var e in calls.StreamAsync(route, new LlmCall(route.Offer.Alias, route.Effort, system, "", MaxTokens, parts), caller.User!.Id, "pdf-notes", ct))
        {
            if (e.Type == "text") text.Append(e.Text);
            if (e.Type is "done" or "error") end = e;
        }

        if (end is not { Type: "done" }) return (null, end?.Error ?? LlmErrors.Unavailable);
        return (end.Stop is "max_tokens" or "refusal" || string.IsNullOrWhiteSpace(text.ToString()) ? null : text.ToString(), null);
    }

    /// <summary>The PDF with the access the person has now, or why the job ends.</summary>
    private static async Task<(VaultAccess Access, StoredAttachment File)> OpenAsync(IServiceProvider services, RequestCaller caller, DocumentJob job, CancellationToken ct)
    {
        var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(v => v.Id == job.Document.Vault) ?? throw DocumentStoppedException.Failed(DocumentReasons.Gone);
        if (!caller.CanWrite(access.Name)) throw DocumentStoppedException.Failed(DocumentReasons.Refused);
        var notes = services.GetRequiredService<EncryptedNoteStore>();
        var file = await notes.GetAttachmentAsync(InVault(access, job.Details.Path), ct);
        if (file is null || file.Version != job.Details.Version) throw DocumentStoppedException.Failed(DocumentReasons.Gone);
        if (await AiApi.VaultNotForAiAsync(notes, access.Name, ct) || file.NotForAi.Mine || file.NotForAi.Owner) throw DocumentStoppedException.Failed(DocumentReasons.NotForAi);
        return (access, file);
    }

    internal static VaultPath InVault(VaultAccess access, string path) =>
        path.Split('/', StringSplitOptions.RemoveEmptyEntries).Aggregate(VaultPath.Root.Child(access.Name), (p, s) => p.Child(s));

    private DateTime NextMonth()
    {
        var now = time.GetUtcNow();
        return new DateTime(now.Year, now.Month, 1, 0, 0, 0, DateTimeKind.Utc).AddMonths(1);
    }
}
