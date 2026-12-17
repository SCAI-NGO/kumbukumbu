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
    /// the bytes put for those new or changed (<see cref="Put"/>), how many of its files are known to be pictures (Commons
    /// said so, or the note stores them), and whether some didn't fit the vault owner's storage.</summary>
    private sealed record Pictures(IReadOnlyDictionary<string, SourceImage> Images, IReadOnlyDictionary<string, AttachmentState> Put, int Known, bool OutOfSpace)
    {
        /// <summary>As <see cref="NoteSource.Images"/> keeps them: null for none.</summary>
        public IReadOnlyDictionary<string, SourceImage>? Stored => Images.Count > 0 ? Images : null;

        /// <summary>Without what is new or changed, which didn't fit: what was <paramref name="stored"/> stays as it was.</summary>
        public Pictures Kept(IReadOnlyDictionary<string, SourceImage> stored) => new(
            Images.Where(i => !Put.ContainsKey(i.Key) || stored.ContainsKey(i.Key))
                .ToDictionary(i => i.Key, i => Put.ContainsKey(i.Key) ? stored[i.Key] : i.Value, StringComparer.Ordinal),
            new Dictionary<string, AttachmentState>(), Known, true);

        /// <summary>What a proposal tells its person of the pictures that come with it (external note images design §6).</summary>
        public string? Message => Images.Count switch
        {
            0 => null,
            1 => "1 image from Wikimedia Commons",
            var n => $"{n} images from Wikimedia Commons",
        };

        public AddOutcome Told(AddOutcome outcome) => outcome with { Images = Images.Count, ImagesLeft = Known - Images.Count, OutOfSpace = OutOfSpace };
    }

    /// <summary>The article as its proposal shows it: a picture embedded only where the note stores it already as it
    /// will be, every other one a link until the proposal is applied and the picture fetched. Its source keeps them all.</summary>
    private static NoteSource Previewed(NoteSource source, IReadOnlyDictionary<string, SourceImage> stored) =>
        source with { Images = source.Images?.Where(i => stored.GetValueOrDefault(i.Key) is { } old && (old.Stored, old.Sha1) == (i.Value.Stored, i.Value.Sha1)).ToDictionary() is { Count: > 0 } shown ? shown : null };

    /// <summary>The pictures the note at <paramref name="note"/> records (<paramref name="images"/>) that its folder still
    /// holds: one gone since counts as not stored, so it is fetched again.</summary>
    private async Task<IReadOnlyDictionary<string, SourceImage>> StoredAsync(VaultPath note, IReadOnlyDictionary<string, SourceImage>? images, CancellationToken ct)
    {
        if (images is null) return NoImages;
        var folder = SourceFolders.For(note, NoteSources.Wikipedia);
        var held = new Dictionary<string, SourceImage>(StringComparer.Ordinal);
        foreach (var (file, image) in images)
        {
            if (await notes.GetAttachmentAsync(folder.Child(image.Stored), ct) is not null) held[file] = image;
        }

        return held;
    }

    /// <summary>
    /// The pictures of <paramref name="source"/>, the article as it is to be written: its files asked of Commons
    /// (<see cref="ArticleImages.Candidates"/>), the first of them Commons says are pictures selected
    /// (<see cref="ArticleImages.Select"/>), and each new or changed one fetched, checked and put into the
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
        List<string> candidates = [.. ArticleImages.Candidates(byLanguage, source.Main).Where(f => sha1s is null || sha1s.ContainsKey(f))];
        Pictures Unasked()
        {
            var kept = candidates.Where(stored.ContainsKey).Take(WikipediaClient.MaxImages).ToDictionary(f => f, f => stored[f], StringComparer.Ordinal);
            return new(kept, new Dictionary<string, AttachmentState>(), kept.Count, false);
        }

        if (candidates.Count == 0 || !client.Enabled) return Unasked();

        Dictionary<string, CommonsImage> commons;
        try
        {
            commons = (await LimitedAsync(() => client.ImagesAsync(candidates, ct), Batches(candidates))).ToDictionary(i => i.File, StringComparer.Ordinal);
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException or WikipediaRefusedException { Code: WikipediaRefusedException.RateLimited })
        {
            return Unasked();
        }

        var selected = ArticleImages.Select(candidates, commons.ContainsKey);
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
            if (busy || room <= 0 || !WikipediaClient.IsThumbnail(image.Thumb)) continue;
            byte[]? bytes = null;
            try
            {
                bytes = await LimitedAsync(() => client.ThumbnailAsync(image.Thumb, ct));
            }
            catch (Exception e) when (e is WikipediaBusyException or WikipediaRefusedException { Code: WikipediaRefusedException.RateLimited })
            {
                // The client holds every request back now, or the caller's limit is reached: the rest stay as they are.
                busy = true;
            }
            catch (WikipediaUnavailableException)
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

        return new Pictures(images, put, commons.Count, full);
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
