// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Wikipedia;

/// <summary>An article's pictures (external note images design §3, §5): asked of Commons after its text, fetched,
/// checked and put before the vault's lock is taken, and written with the note in its one batch.</summary>
public sealed partial class WikipediaArticles
{
    private static readonly IReadOnlyDictionary<string, SourceImage> NoImages = new Dictionary<string, SourceImage>();

    /// <summary>What the room for pictures leaves for the note itself and the pictures' records and attribution lines.</summary>
    private const long NoteRoom = 64 * 1024;

    /// <summary>An article's pictures as the source writes them: those its note keeps, by Commons file (<see cref="Images"/>),
    /// the bytes put for those new or changed (<see cref="Put"/>), how many Commons files its languages show in all, and
    /// whether some didn't fit the vault owner's storage.</summary>
    private sealed record Pictures(IReadOnlyDictionary<string, SourceImage> Images, IReadOnlyDictionary<string, AttachmentState> Put, int Listed, bool OutOfSpace)
    {
        /// <summary>As <see cref="NoteSource.Images"/> keeps them: null for none.</summary>
        public IReadOnlyDictionary<string, SourceImage>? Stored => Images.Count > 0 ? Images : null;

        /// <summary>Without what is new or changed, which didn't fit: what was <paramref name="stored"/> stays as it was.</summary>
        public Pictures Kept(IReadOnlyDictionary<string, SourceImage> stored) => new(
            Images.Where(i => !Put.ContainsKey(i.Key) || stored.ContainsKey(i.Key))
                .ToDictionary(i => i.Key, i => Put.ContainsKey(i.Key) ? stored[i.Key] : i.Value, StringComparer.Ordinal),
            new Dictionary<string, AttachmentState>(), Listed, true);

        public AddOutcome Told(AddOutcome outcome) => outcome with { Images = Images.Count, ImagesLeft = Listed - Images.Count, OutOfSpace = OutOfSpace };
    }

    /// <summary>
    /// The pictures of <paramref name="source"/>, the article as it is to be written: its files selected
    /// (<see cref="ArticleImages.Select"/>), asked of Commons, and each new or changed one fetched, checked and put into the
    /// vault while it fits its owner's storage; one <paramref name="stored"/> keeps whose file Commons has unchanged (the
    /// same sha1) isn't fetched again. Without <paramref name="fetch"/> (an agent's proposal) nothing is fetched: the
    /// pictures are recorded as Commons describes them. With <paramref name="sha1s"/> (a proposal applied) only those of
    /// its files, and only while Commons still has them as recorded. A picture that fails stays a link, or as it was;
    /// Commons busy or away, or an agent's limit reached, leaves the pictures as they were.
    /// </summary>
    private async Task<Pictures> PicturesAsync(
        NoteSource source, IReadOnlyDictionary<string, SourceImage> stored, VaultAccess vault, bool fetch, CancellationToken ct,
        IReadOnlyDictionary<string, string>? sha1s = null)
    {
        var byLanguage = source.Bodies.ToDictionary(b => b.Key, b => ArticleNote.ImageFiles(b.Value), StringComparer.Ordinal);
        var listed = byLanguage.Values.SelectMany(f => f).Distinct(StringComparer.Ordinal).Count();
        List<string> selected = [.. ArticleImages.Select(byLanguage, source.Main).Where(f => sha1s is null || sha1s.ContainsKey(f))];
        Pictures Unasked() => new(selected.Where(stored.ContainsKey).ToDictionary(f => f, f => stored[f], StringComparer.Ordinal), new Dictionary<string, AttachmentState>(), listed, false);
        if (selected.Count == 0 || !client.Enabled) return Unasked();

        Dictionary<string, CommonsImage> commons;
        try
        {
            commons = (await LimitedAsync(() => client.ImagesAsync(selected, ct), Batches(selected))).ToDictionary(i => i.File, StringComparer.Ordinal);
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException or WikipediaRefusedException { Code: WikipediaRefusedException.RateLimited })
        {
            return Unasked();
        }

        var room = fetch ? await RoomAsync(vault, source, ct) : null;
        var images = new Dictionary<string, SourceImage>(StringComparer.Ordinal);
        var put = new Dictionary<string, AttachmentState>(StringComparer.Ordinal);
        // A name freed by a picture that goes isn't taken again in the same write.
        var taken = new HashSet<string>(stored.Values.Select(s => s.Stored), StringComparer.OrdinalIgnoreCase);
        var full = false;
        var busy = false;
        foreach (var file in selected)
        {
            var old = stored.GetValueOrDefault(file);
            if (!commons.TryGetValue(file, out var image) || (sha1s is not null && sha1s[file] != image.Sha1)) continue;
            var author = ArticleImages.Author(image.ArtistHtml, image.CreditHtml);
            if (old is not null && old.Sha1 == image.Sha1)
            {
                images[file] = old with { Author = author, Licence = image.Licence };
                continue;
            }

            if (!fetch)
            {
                images[file] = new SourceImage(ArticleImages.StoredName(file, ArticleImages.Expected(image.Mime), taken), image.Sha1, author, image.Licence);
                continue;
            }

            if (old is not null) images[file] = old;
            if (busy || room <= 0) continue;
            byte[]? bytes = null;
            try
            {
                bytes = await client.ThumbnailAsync(image.Thumb, ct);
            }
            catch (WikipediaBusyException)
            {
                // The client holds every request back now: the rest stay as they are.
                busy = true;
            }
            catch (Exception e) when (e is WikipediaUnavailableException or InvalidOperationException)
            {
            }

            if (bytes is null || ArticleImages.Check(bytes, image.Mime) is not { } picture) continue;
            if (picture.Bytes.Length > room)
            {
                full = true;
                continue;
            }

            AttachmentState state;
            try
            {
                state = await StateAsync(vault, picture, ct);
            }
            catch (QuotaExceededException)
            {
                full = true;
                continue;
            }

            room -= picture.Bytes.Length;
            var name = old is not null && old.Stored.EndsWith(picture.Format.Extension, StringComparison.OrdinalIgnoreCase)
                ? old.Stored
                : ArticleImages.StoredName(file, picture.Format, taken);
            images[file] = new SourceImage(name, image.Sha1, author, image.Licence);
            put[file] = state;
        }

        return new Pictures(images, put, listed, full);
    }

    /// <summary>What the vault's owner may still store in pictures beside the article's note, by the storage quota's
    /// figure; null where no limit applies.</summary>
    private async Task<long?> RoomAsync(VaultAccess vault, NoteSource source, CancellationToken ct) =>
        quota is not null && (vault.Membership?.Owner ?? vault.Vault.Owner) is { } owner && await quota.UsageAsync(owner, ct) is { } usage
            ? usage.Limit - usage.Used - Encoding.UTF8.GetByteCount(source.Bodies[source.Main]) - NoteRoom
            : null;

    private async Task<AttachmentState> StateAsync(VaultAccess vault, ArticleImages.Checked picture, CancellationToken ct)
    {
        var (sha1, md5) = FileChecksums.Of(picture.Bytes);
        return new AttachmentState(
            picture.Format.MediaType, picture.Bytes.Length, picture.Width, picture.Height, VersionToken.Of(picture.Bytes),
            await notes.PutBlobAsync(vault.Name, picture.Bytes, ct), sha1, md5);
    }

    /// <summary>The pictures' part of the source's write of the note at <paramref name="note"/>, which kept
    /// <paramref name="stored"/>: each new one created in its folder, each changed one replaced (or, under a new name, the
    /// old one trashed and the new one created), each it no longer keeps trashed.</summary>
    private async Task AddPicturesAsync(NoteBatch batch, VaultPath note, IReadOnlyDictionary<string, SourceImage> stored, Pictures pictures, DateTime now, CancellationToken ct)
    {
        var folder = SourceFolders.For(note, NoteSources.Wikipedia);
        var replaced = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (file, old) in stored)
        {
            var image = pictures.Images.GetValueOrDefault(file);
            var changed = pictures.Put.TryGetValue(file, out var state);
            if (image?.Stored == old.Stored && !changed) continue;
            if (await notes.GetAttachmentAsync(folder.Child(old.Stored), ct) is not { } current) continue;
            if (image?.Stored != old.Stored)
            {
                batch.AttachmentTrashes.Add(current);
                continue;
            }

            batch.AttachmentReplaces.Add((current, AttachmentWriter.Next(current, state!, Writer, Source, now) with { SourceOf = note }));
            replaced.Add(file);
        }

        foreach (var (file, state) in pictures.Put.Where(p => !replaced.Contains(p.Key)))
        {
            batch.AttachmentCreates.Add(new StoredAttachment(folder.Child(pictures.Images[file].Stored), state, 1, Writer, now, [], null, Source, SourceOf: note));
        }
    }
}
