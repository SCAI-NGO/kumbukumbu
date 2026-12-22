// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Ai;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Ai.Documents;

/// <summary>
/// Saves a draft (understanding documents spec §3.4) in the person's own request, so rights, quota and history are as for any
/// edit of hers. It only creates: the pictures first, into <c>images/</c> beside the notes, then the notes. The place and the
/// name are settled before the first write and kept with the job, so saving again goes on where it stopped.
/// </summary>
public sealed class DocumentSaver(DocumentJobs jobs, EncryptedNoteStore store, NoteWriter writer, IAttachmentPixels pixels)
{
    /// <summary>The first line of every note: where it comes from.</summary>
    internal static string Source(DocumentJob job)
    {
        var name = job.Details.Path[(job.Details.Path.LastIndexOf('/') + 1)..];
        var (first, last) = (job.Document.First, job.Document.Last);
        return $"Source: [{name.Replace("[", "\\[").Replace("]", "\\]")}]({Link(job.Details.Path)}), {(first == last ? $"page {first}" : $"pages {first}–{last}")}";
    }

    internal static string Title(DocumentJob job) => DocumentAssembly.FileName(System.IO.Path.GetFileNameWithoutExtension(job.Details.Path));

    /// <summary>The notes of the draft in one of its forms, null where it has none (<see cref="DocumentAssembly"/>); with the names
    /// they have in <paramref name="folder"/> (the vault's own path). <paramref name="written"/>: where those already written are.</summary>
    internal static IReadOnlyList<DraftNote>? Notes(DocumentJob job, string text, bool chapters, string folder, string name, Func<string, string?> figure, IReadOnlyDictionary<string, string>? written = null) =>
        chapters
            ? DocumentAssembly.Folder(text, name, Source(job), n => Link(written?.GetValueOrDefault(n) ?? Join(folder, name, $"{n}.md")), figure)
            : DocumentAssembly.Note(text, Source(job), figure) is { } note ? [new DraftNote(name, note)] : null;

    /// <summary>Settles where the draft goes; one whose saving had begun keeps its place.</summary>
    internal async Task<DocumentSaving> PlaceAsync(DocumentJob job, VaultAccess access, string text, bool chapters, string folder, CancellationToken ct)
    {
        if (job.Details.Saving is { } begun) return begun;
        var title = Title(job);
        for (var n = 1; n <= 99; n++)
        {
            var name = n == 1 ? title : $"{title} {n}";
            if (!await FreeAsync(access, chapters, folder, name, ct)) continue;
            var notes = Notes(job, text, chapters, folder, name, id => FigureLine(id, $"{PictureStem(chapters, folder, name, id)}.png"))
                ?? throw ApiErrors.BadRequest(chapters ? "This PDF has no chapters to make notes of." : "This is too long for one note; save it as a folder.");
            foreach (var note in notes)
            {
                if (Encoding.UTF8.GetByteCount(note.Text) > NoteWriter.MaxBytes - 64 * 1024)
                {
                    throw new ApiException(StatusCodes.Status413PayloadTooLarge, chapters ? "A paragraph is too long for a note." : "This is too long for one note; save it as a folder.");
                }

                if (NoteNames.Problem(DocumentReader.InVault(access, NotePath(chapters, folder, name, note.Name))) is { } problem) throw ApiErrors.BadRequest(problem);
            }

            var saving = new DocumentSaving(chapters, folder, name);
            await jobs.SetSavingAsync(job, saving, ct);
            return saving;
        }

        throw new ApiException(StatusCodes.Status409Conflict, $"{title} exists there many times already; choose another folder.");
    }

    /// <summary>Writes what isn't there yet; <paramref name="progress"/> gets how many of how many files are. Answers the note to
    /// open and how many pictures couldn't be had.</summary>
    internal async Task<(string Path, int Missing)> WriteAsync(
        DocumentJob job, VaultAccess access, string text, DocumentSaving saving, Func<int, int, Task> progress, CancellationToken ct)
    {
        var (chapters, folder, name, _) = saving;
        var figures = DocumentAssembly.FiguresIn(text).Select(id => job.Details.Figures.FirstOrDefault(f => f.Id == id)).OfType<DocumentFigure>().ToList();
        var count = Notes(job, text, chapters, folder, name, _ => null)!.Count;
        var (done, total) = (0, figures.Count + count);
        await progress(done, total);

        var pdf = await store.GetAttachmentAsync(DocumentReader.InVault(access, job.Details.Path), ct);
        var pictures = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var figure in figures)
        {
            if (await PictureAsync(figure, pdf?.Version == job.Details.Version ? pdf : null, access, PictureStem(chapters, folder, name, figure.Id), ct) is { } path) pictures[figure.Id] = path;
            await progress(++done, total);
        }

        string? Figure(string id) => pictures.TryGetValue(id, out var p) ? FigureLine(id, p) : null;
        // The overview last, as it links the others by the names they got.
        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var note in Notes(job, text, chapters, folder, name, Figure)!.Skip(1))
        {
            names[note.Name] = await NoteAsync(access, NotePath(chapters, folder, name, note.Name), note.Text, ct);
            await progress(++done, total);
        }

        var opened = Notes(job, text, chapters, folder, name, Figure, names)![0];
        var result = await NoteAsync(access, NotePath(chapters, folder, name, opened.Name), opened.Text, ct);
        await progress(++done, total);

        await jobs.SetSavingAsync(job, saving with { Result = result }, CancellationToken.None);
        await jobs.MoveAsync(job.Id, [DocumentStates.Done], DocumentStates.Saved, null, null, CancellationToken.None);
        return (result, figures.Count - pictures.Count);
    }

    private async Task<bool> FreeAsync(VaultAccess access, bool chapters, string folder, string name, CancellationToken ct)
    {
        if (chapters)
        {
            var root = DocumentReader.InVault(access, Join(folder, name));
            return (await store.ListNoteStampsAsync(root, ct)).Count == 0 && (await store.ListAttachmentsUnderAsync(root, ct)).Count == 0;
        }

        return await store.GetAsync(DocumentReader.InVault(access, Join(folder, $"{name}.md")), ct) is null
            && !(await store.ListAttachmentsUnderAsync(DocumentReader.InVault(access, Join(folder, "images")), ct))
                .Any(a => a.Path.Name.StartsWith($"{name} p", StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>A figure cut from its page, at <paramref name="stem"/> with the ending its format has; null if it can't be had.</summary>
    private async Task<string?> PictureAsync(DocumentFigure figure, StoredAttachment? pdf, VaultAccess access, string stem, CancellationToken ct)
    {
        foreach (var ending in (string[])[".png", ".jpg"])
        {
            if (await store.GetAttachmentAsync(DocumentReader.InVault(access, stem + ending), ct) is not null) return stem + ending;
        }

        if (pdf is null) return null;
        Picture? picture = null;
        foreach (var jpeg in (bool[])[false, true])
        {
            try
            {
                picture = await pixels.PdfRegionAsync(pdf.Path, pdf.Current, figure.Page, new Crop(figure.X, figure.Y, figure.Width, figure.Height), 0, jpeg, ct);
                break;
            }
            catch (PixelsUnavailableException e) when (e.Problem is PixelsProblem.Unavailable or PixelsProblem.Busy)
            {
                throw new ApiException(StatusCodes.Status503ServiceUnavailable, "The pictures can't be cut from the PDF right now. Save again in a moment; it goes on where it stopped.");
            }
            catch (PixelsUnavailableException e)
            {
                if (e.Problem != PixelsProblem.TooLarge) return null;
            }
        }

        if (picture is null) return null;
        var path = stem + (picture.MediaType == "image/jpeg" ? ".jpg" : ".png");
        var written = await writer.ForAttachments()!.WriteAsync(DocumentReader.InVault(access, path).Value, picture.Data, (picture.Width, picture.Height), null, ct);
        if (written.Result.IsError) throw new ApiException(StatusCodes.Status409Conflict, written.Result.Output);
        return path;
    }

    /// <summary>Creates the note. One already there with this text is what an earlier attempt wrote; another text stays, and the
    /// note gets a number.</summary>
    private async Task<string> NoteAsync(VaultAccess access, string path, string content, CancellationToken ct)
    {
        for (var n = 1; ; n++)
        {
            var candidate = n == 1 ? path : $"{path[..^3]} {n}.md";
            var target = DocumentReader.InVault(access, candidate);
            if (await store.GetAsync(target, ct) is { } there)
            {
                if (there.Content == content) return candidate;
                if (n < 99) continue;
            }

            var written = await writer.WriteAsync(target.Value, content, null, ct);
            if (!written.IsError) return candidate;
            if (n < 99 && await store.GetAsync(target, ct) is not null) continue;
            throw new ApiException(StatusCodes.Status409Conflict, written.Output);
        }
    }

    private static string PictureStem(bool chapters, string folder, string name, string id) => Join(folder, chapters ? name : "", "images", $"{name} {id}");

    private static string FigureLine(string id, string path) => $"![Figure {id}]({Link(path)})";

    private static string NotePath(bool chapters, string folder, string name, string note) => Join(folder, chapters ? name : "", $"{note}.md");

    private static string Join(params string[] parts) => string.Join('/', parts.Where(p => p.Length > 0));

    /// <summary>A link from the vault's root.</summary>
    private static string Link(string path) => string.Concat(path.Split('/').Select(s => $"/{Uri.EscapeDataString(s)}"));
}
