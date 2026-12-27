// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Security.Cryptography;
using System.Text.Json;
using Kumbu.Core.Paths;
using Kumbu.Server.Vaults;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Drives;

/// <summary>
/// What Kumbu² keeps of a drive (the WebDAV drives design §4.1, ADR 0201), each under a key of its own from the vault key:
/// its settings (<c>drives</c>, one document, the password inside), its listing (<c>drive_listings</c>, in parts of at
/// most <see cref="PartBytes"/> of JSON, as <see cref="Attachments.PdfAnalyses"/> keeps a PDF's text) and the link targets
/// of its indexed Markdown files (<c>drive_links</c>, one document per file under its path id). No name, address or
/// credential is in the clear; all three go with the vault's deletion and re-keying (<see cref="VaultCatalog.ContentCollections"/>,
/// <see cref="VaultCatalog"/>'s re-keying passes) and count towards its owner's storage (§4.4). Writes go under the
/// vault's gate, and the drive in the working set (<see cref="UnlockedVault.Drive"/>) follows each.
/// </summary>
public sealed class DriveStore(VaultCatalog catalog)
{
    internal const string SettingsPurpose = "kumbu/v1/drive-settings";
    internal const string ListingPurpose = "kumbu/v1/drive-listing";
    internal const string LinksPurpose = "kumbu/v1/drive-links";

    /// <summary>JSON per part of the listing, at most (but for one file whose entry is larger, which a path never is):
    /// a listing of 100,000 files stays far from MongoDB's 16 MB a document.</summary>
    internal const int PartBytes = 1024 * 1024;

    /// <summary>Parts inserted at once: a few, so no write carries tens of MB.</summary>
    private const int BatchBytes = 4 * 1024 * 1024;

    private static FilterDefinitionBuilder<SealedDocument> F => Builders<SealedDocument>.Filter;

    /// <summary>Settings were saved with folders picked that weren't before (all of them for a new drive), for the
    /// indexer's first index of each (the WebDAV drives design §5). On the saving thread; a handler must not block.</summary>
    public event Action<UnlockedVault, IReadOnlyList<string>>? PicksAdded;

    /// <inheritdoc cref="VaultCatalog.KeepOpen"/>
    public IDisposable KeepOpen(UnlockedVault v) => catalog.KeepOpen(v);

    public async Task SaveSettingsAsync(UnlockedVault v, DriveSettings s, CancellationToken ct)
    {
        IReadOnlyList<string> added = [];
        await UnderGateAsync(v, async drive => added = await WriteSettingsAsync(v, drive, s, ct), ct);
        if (added.Count > 0) PicksAdded?.Invoke(v, added);
    }

    /// <summary>Changes the settings by <paramref name="change"/>, given them as stored under the vault's gate (null: nothing to change), and
    /// returns them as they are then. Picks say where Kumbu² may write: settings read before a wait and saved whole after it would put
    /// back a folder unpicked meanwhile.</summary>
    public async Task<DriveSettings> ChangeSettingsAsync(UnlockedVault v, Func<DriveSettings, DriveSettings?> change, CancellationToken ct)
    {
        IReadOnlyList<string> added = [];
        await UnderGateAsync(v, async drive =>
        {
            if (change(await SettingsAsync(v, ct)) is { } changed) added = await WriteSettingsAsync(v, drive, changed, ct);
        }, ct);
        if (added.Count > 0) PicksAdded?.Invoke(v, added);
        return await SettingsAsync(v, ct);
    }

    /// <summary>Throws if the drive is removed, being removed or getting a new key.</summary>
    public void CheckWritable(UnlockedVault v) => catalog.CheckWritable(v);

    /// <summary>Changes whether the drive takes writes, given what is stored under the vault's gate; the rest of the settings stays.
    /// Refused if <paramref name="foundWith"/>, the credentials the change rests on, aren't the drive's any more.</summary>
    public Task ChangeWritingAsync(UnlockedVault v, Func<DriveWriting, DriveWriting> change, CancellationToken ct, DriveCredentials? foundWith = null) => UnderGateAsync(v, async _ =>
    {
        var doc = await StoredAsync(v, ct);
        var payload = v.OpenDriveSettings(doc);
        if (foundWith is not null && foundWith != new DriveCredentials(payload.Username, payload.Password))
        {
            throw new DriveException(DriveException.NotWritten, "The password of this drive was changed meanwhile. Try again.");
        }

        var writing = change(payload.Writing ?? DriveWriting.Off);
        await ReplaceAsync(v, doc, payload with { Writing = writing }, ct);
    }, ct);

    /// <summary>Whether the owner's agents may read the drive (ADR 0227); the rest of the settings stays.</summary>
    public Task ChangeAgentsReadAsync(UnlockedVault v, bool allowed, CancellationToken ct) => UnderGateAsync(v, async drive =>
    {
        var doc = await StoredAsync(v, ct);
        await ReplaceAsync(v, doc, v.OpenDriveSettings(doc) with { AgentsRead = allowed }, ct);
        v.Drive = drive with { AgentsRead = allowed };
    }, ct);

    private async Task<SealedDocument> StoredAsync(UnlockedVault v, CancellationToken ct) =>
        await catalog.Drives.Find(F.Eq(d => d.Vault, v.Id) & F.Eq(d => d.PathId, v.DriveSettingsId())).FirstOrDefaultAsync(ct)
        ?? throw new InvalidDataException($"Drive {v.Id} has no settings");

    private async Task ReplaceAsync(UnlockedVault v, SealedDocument doc, DriveSettingsPayload payload, CancellationToken ct)
    {
        var next = doc.Revision + 1;
        var updated = await catalog.Drives.UpdateOneAsync(
            F.Eq(d => d.Id, doc.Id) & F.Eq(d => d.Revision, doc.Revision),
            Builders<SealedDocument>.Update.Set(d => d.Revision, next).Set(d => d.Blob, v.SealDriveSettings(doc.Id, next, payload)),
            cancellationToken: ct);
        if (updated.MatchedCount == 0) throw VaultBusyException.Being();
    }

    /// <summary>Writes the settings; returns the picks that are new, below none of the stored settings' picks.</summary>
    private async Task<IReadOnlyList<string>> WriteSettingsAsync(UnlockedVault v, DriveState drive, DriveSettings s, CancellationToken ct)
    {
        var payload = new DriveSettingsPayload(
            s.Address.ToString(), s.Username, s.Password, [.. s.Picks], s.SyncToken, s.Status, s.SignedInWithNextcloud, s.Missing is { Count: > 0 } m ? [.. m] : null);
        var pid = v.DriveSettingsId();
        var doc = await catalog.Drives.Find(F.Eq(d => d.Vault, v.Id) & F.Eq(d => d.PathId, pid)).FirstOrDefaultAsync(ct);
        var stored = doc is null ? null : Open(() => v.OpenDriveSettings(doc));
        var before = stored?.Picks ?? [];
        // What was found with other credentials says nothing of these: the next write checks again.
        var writing = stored?.Writing ?? DriveWriting.Off;
        if (stored is not null && (stored.Username != s.Username || stored.Password != s.Password)) writing = writing with { Check = null };
        payload = payload with { Writing = writing, AgentsRead = stored?.AgentsRead ?? false };
        if (doc is null)
        {
            var id = ObjectId.GenerateNewId();
            await catalog.Drives.InsertOneAsync(new SealedDocument { Id = id, Vault = v.Id, PathId = pid, Revision = 1, Blob = v.SealDriveSettings(id, 1, payload) }, cancellationToken: ct);
        }
        else
        {
            await ReplaceAsync(v, doc, payload, ct);
        }

        v.Drive = drive with { Status = s.Status, Host = s.Address.Authority, Picks = s.Picks };
        return [.. s.Picks.Where(p => !before.Any(o => DriveSync.IsBelow(p, o)))];
    }

    /// <summary>The settings; <see cref="InvalidDataException"/> if the drive has none, or they don't open.</summary>
    public async Task<DriveSettings> SettingsAsync(UnlockedVault v, CancellationToken ct)
    {
        var doc = await StoredAsync(v, ct);
        var p = v.OpenDriveSettings(doc);
        return new DriveSettings(new Uri(p.Address), p.Username, p.Password, p.Picks, p.SyncToken, p.Status, p.SignedInWithNextcloud, p.Missing) { Writing = p.Writing ?? DriveWriting.Off, AgentsRead = p.AgentsRead };
    }

    /// <summary>Replaces the listing with <paramref name="l"/>, whatever it is now.</summary>
    public Task SaveListingAsync(UnlockedVault v, DriveListing l, CancellationToken ct) => SaveListingAsync(v, _ => l, ct);

    /// <summary>
    /// Changes the listing by <paramref name="change"/>, given the listing as it is under the vault's gate: every change
    /// of the listing is a read-modify-write there, so a read's change and a check's new listing never overwrite each other
    /// (a lost entry would stay lost on a server that answers <c>sync-collection</c>, as only changes follow). The new one
    /// goes in as the next generation, in parts, and only then the older ones go, so that a crash in between leaves the
    /// older one whole (<see cref="LoadAsync"/> reads the newest whole generation). Nothing is written where
    /// <paramref name="change"/> returns the listing it was given.
    /// </summary>
    public Task SaveListingAsync(UnlockedVault v, Func<DriveListing, DriveListing> change, CancellationToken ct) => UnderGateAsync(v, async drive =>
    {
        var l = change(drive.Listing);
        if (ReferenceEquals(l, drive.Listing)) return;
        var latest = await catalog.DriveListings.Find(F.Eq(d => d.Vault, v.Id)).SortByDescending(d => d.Revision).Project(d => d.Revision).FirstOrDefaultAsync(ct);
        var generation = latest + 1;
        var parts = Parts(l);
        var (batch, bytes) = (new List<SealedDocument>(), 0L);
        foreach (var part in parts)
        {
            var pid = v.DriveListingId(generation, part.Part);
            var doc = new SealedDocument { Id = ObjectId.GenerateNewId(), Vault = v.Id, PathId = pid, Revision = generation, Blob = v.SealDriveListing(pid, part) };
            if (batch.Count > 0 && bytes + doc.Blob.Length > BatchBytes)
            {
                await catalog.DriveListings.InsertManyAsync(batch, cancellationToken: ct);
                (batch, bytes) = ([], 0);
            }

            batch.Add(doc);
            bytes += doc.Blob.Length;
        }

        if (batch.Count > 0) await catalog.DriveListings.InsertManyAsync(batch, cancellationToken: ct);
        await catalog.DriveListings.DeleteManyAsync(F.Eq(d => d.Vault, v.Id) & F.Ne(d => d.Revision, generation), ct);
        v.Drive = drive with { Listing = l };
    }, ct);

    /// <summary>Keeps <paramref name="links"/> for the file at <paramref name="p"/>; null removes them.</summary>
    public Task SaveLinksAsync(UnlockedVault v, VaultPath p, DriveLinks? links, CancellationToken ct) => UnderGateAsync(v, async drive =>
    {
        var mine = F.Eq(d => d.Vault, v.Id) & F.Eq(d => d.PathId, v.PathId(p));
        if (links is null)
        {
            await catalog.DriveLinks.DeleteOneAsync(mine, ct);
            v.Drive = drive with { Links = drive.Links.Remove(p) };
            return;
        }

        await catalog.DriveLinks.UpdateOneAsync(
            mine,
            Builders<SealedDocument>.Update.Set(d => d.Blob, v.SealDriveLinks(p, new DriveLinksPayload(p.Value, [.. links.Targets], [.. links.Aliases]))).SetOnInsert(d => d.Revision, 0),
            new UpdateOptions { IsUpsert = true },
            ct);
        v.Drive = drive with { Links = drive.Links.SetItem(p, links) };
    }, ct);

    /// <summary>
    /// The drive's working set, for the vault's load: its status, the newest generation of the listing whose parts are
    /// all there and open, and the link targets that open. What doesn't open counts as missing: the next check lists the
    /// drive again, the indexer finds the links again.
    /// </summary>
    internal static async Task<DriveState> LoadAsync(VaultCatalog catalog, UnlockedVault v, CancellationToken ct)
    {
        var status = DriveStatus.Ok;
        DriveSettingsPayload? opened = null;
        if (await catalog.Drives.Find(F.Eq(d => d.Vault, v.Id) & F.Eq(d => d.PathId, v.DriveSettingsId())).FirstOrDefaultAsync(ct) is { } settings)
        {
            opened = Open(() => v.OpenDriveSettings(settings));
            status = opened?.Status ?? DriveStatus.Ok;
        }

        var listing = DriveListing.Empty;
        var docs = await catalog.DriveListings.Find(F.Eq(d => d.Vault, v.Id)).ToListAsync(ct);
        foreach (var generation in docs.GroupBy(d => d.Revision).OrderByDescending(g => g.Key))
        {
            var parts = generation.Select(d => Open(() => v.OpenDriveListing(d))).ToList();
            if (parts.Any(p => p is null) || parts.Count != parts[0]!.Parts || parts.Select(p => p!.Part).Distinct().Count() != parts.Count) continue;
            listing = new DriveListing(
                parts.SelectMany(p => p!.Files).ToImmutableDictionary(f => Payload.Path(f.V), f => new DriveFile(f.Path, f.Size, f.Modified, f.ETag, f.Indexable)),
                [.. parts.SelectMany(p => p!.Folders).Select(Payload.Path)]);
            break;
        }

        var links = ImmutableDictionary.CreateBuilder<VaultPath, DriveLinks>();
        foreach (var doc in await catalog.DriveLinks.Find(F.Eq(d => d.Vault, v.Id)).ToListAsync(ct))
        {
            if (Open(() => v.OpenDriveLinks(doc)) is { } l) links[Payload.Path(l.Path)] = new DriveLinks(l.Targets, l.Aliases);
        }

        var host = opened is not null && Uri.TryCreate(opened.Address, UriKind.Absolute, out var address) ? address.Authority : null;
        return new DriveState(listing, links.ToImmutable(), status, host, opened?.Picks, opened?.AgentsRead ?? false);
    }

    /// <summary>The listing in parts of at most <see cref="PartBytes"/> of JSON, its folders in part 0; never none, so
    /// that an empty listing is stored too.</summary>
    private static List<DriveListingPayload> Parts(DriveListing l)
    {
        var chunks = new List<List<DriveFilePayload>> { new() };
        var bytes = l.Folders.Sum(f => (long)f.Value.Length * 3 + 4);
        foreach (var (path, file) in l.Files)
        {
            var entry = new DriveFilePayload(path.Value, file.Path, file.Size, file.Modified, file.ETag, file.Indexable);
            var size = JsonSerializer.SerializeToUtf8Bytes(entry).Length + 1;
            if (chunks[^1].Count > 0 && bytes + size > PartBytes)
            {
                chunks.Add([]);
                bytes = 0;
            }

            chunks[^1].Add(entry);
            bytes += size;
        }

        return [.. chunks.Select((files, i) => new DriveListingPayload(i, chunks.Count, files, i == 0 ? [.. l.Folders.Select(f => f.Value)] : []))];
    }

    private static T? Open<T>(Func<T> open) where T : class
    {
        try
        {
            return open();
        }
        catch (Exception e) when (e is CryptographicException or JsonException or InvalidDataException)
        {
            return null;
        }
    }

    /// <summary>
    /// Runs <paramref name="work"/> on the drive as it is in the working set, under the vault's gate and only while the
    /// vault may be written (<see cref="VaultCatalog.CheckWritable"/>): nothing is sealed under a key a re-keying
    /// replaced, nor written for a vault deleted.
    /// </summary>
    private async Task UnderGateAsync(UnlockedVault v, Func<DriveState, Task> work, CancellationToken ct)
    {
        catalog.CheckWritable(v);
        if (v.Drive is null) throw new InvalidOperationException($"Vault {v.Id} is no drive");
        await v.Gate.WaitAsync(ct);
        try
        {
            catalog.CheckWritable(v);
            await work(v.Drive);
        }
        finally
        {
            v.Gate.Release();
        }
    }
}
