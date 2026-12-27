// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Collections.Immutable;
using System.Linq.Expressions;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Core.Graph;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Metrics;
using Kumbu.Server.Publishing;
using Microsoft.Extensions.Options;
using Kumbu.Server.Sharing;
using MongoDB.Driver;

namespace Kumbu.Server.Vaults;

/// <summary>
/// Vaults and their key slots (concept §7). Unlocks the vaults a secret has a slot for, keeps them as an
/// in-memory working set with an idle timeout and a memory cap, and creates new vaults. Vault keys exist
/// only here, in memory; MongoDB holds them only wrapped.
/// </summary>
/// <param name="embeddings">The page's search-by-meaning settings; null, or locked by <c>.env</c>, for the rules of <c>.env</c>.</param>
public sealed partial class VaultCatalog(
    IMongoDatabase db, IOptions<KumbuOptions> options, TimeProvider time, ILogger<VaultCatalog> log, Search.EmbeddingsAccess? embeddings = null)
{
    private const string LookupLabel = "kumbu/v1/key-lookup";
    private const string KeyKekLabel = "kumbu/v1/key-kek";
    private const string RecoveryKekLabel = "kumbu/v1/recovery-kek";
    private const string UserLookupLabel = "kumbu/v1/user-slot";
    private const string UserKekLabel = "kumbu/v1/user-slot-kek";
    private const string VaultNameLabel = "kumbu/v1/vault-name-id";
    private const string ApiKeyKekLabel = "kumbu/v1/api-key-kek";
    private const string DavKekLabel = "kumbu/v1/dav-slot-kek";
    private const string ConnectionKekLabel = "kumbu/v1/oauth-kek";

    private readonly ConcurrentDictionary<string, UnlockedVault> _open = new();
    private readonly SemaphoreSlim _loading = new(1, 1);

    /// <summary>The attachments' blobs read and decrypted at once, server-wide (<see cref="VaultOptions.ConcurrentFileReads"/>):
    /// a slot from before a blob is read until its bytes are open.</summary>
    internal SemaphoreSlim FileReads { get; } = new(Math.Max(1, options.Value.Vaults.ConcurrentFileReads));

    /// <summary>The files larger than 15 MB written at once, server-wide (<see cref="VaultOptions.ConcurrentFileWrites"/>):
    /// a slot from when an upload is known to be one until its head is in or it gave up.</summary>
    internal SemaphoreSlim FileWrites { get; } = new(Math.Max(1, options.Value.Vaults.ConcurrentFileWrites));

    /// <summary>The large uploads one account streams at once, of the server's <see cref="FileWrites"/>: each holds its
    /// slot for as long as its body takes: one large upload per account at a time.</summary>
    internal const int LargeWritesPerAccount = 1;

    /// <summary>How long a large upload waits for its slots before it is refused (<see cref="TooManyUploadsException"/>):
    /// a waiter holds its head (up to 15 MB and a byte) and its connection, so it may not wait without end; half a minute
    /// covers an upload ahead of it finishing, and a client told to come back retries rather than hangs. Settable for tests.</summary>
    internal TimeSpan FileWriteWait { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>How long a large upload may send nothing before it is ended (400, nothing stored), its slot given back.
    /// Settable for tests.</summary>
    internal TimeSpan LargeBodySilence { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>Per account (the caller's user id; "" for the dev token), its share of <see cref="FileWrites"/>. One per
    /// account that has uploaded a large file, for the life of the process.</summary>
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _accountWrites = new(StringComparer.Ordinal);

    /// <summary>
    /// The slots of a large upload of <paramref name="account"/>'s: its one of <see cref="LargeWritesPerAccount"/>,
    /// then one of the server's <see cref="FileWrites"/>, waited for together no longer than <see cref="FileWriteWait"/>
    /// (else <see cref="TooManyUploadsException"/>). Disposing the result gives both back.
    /// </summary>
    internal async Task<IDisposable> TakeFileWriteAsync(string account, CancellationToken ct)
    {
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        var own = _accountWrites.GetOrAdd(account, _ => new SemaphoreSlim(LargeWritesPerAccount));
        if (!await own.WaitAsync(FileWriteWait, ct)) throw new TooManyUploadsException();
        try
        {
            var left = FileWriteWait - System.Diagnostics.Stopwatch.GetElapsedTime(started);
            if (!await FileWrites.WaitAsync(left > TimeSpan.Zero ? left : TimeSpan.Zero, ct)) throw new TooManyUploadsException();
        }
        catch
        {
            own.Release();
            throw;
        }

        return new FileWriteSlots(this, own);
    }

    private sealed class FileWriteSlots(VaultCatalog catalog, SemaphoreSlim own) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) != 0) return;
            catalog.FileWrites.Release();
            own.Release();
        }
    }

    /// <summary>Tombstones: the ids of vaults deleted in this process (<see cref="DeleteVaultsAsync"/>). Random ids,
    /// one entry per deleted vault, kept for the life of the process.</summary>
    private readonly ConcurrentDictionary<string, byte> _deleted = new();

    /// <summary>Per vault, what cancels its embedding calls when it is deleted or re-keyed (<see cref="InterruptToken"/>).</summary>
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _interrupts = new();
    private volatile bool _ready;

    internal IMongoCollection<VaultDocument> Vaults { get; } = db.GetCollection<VaultDocument>("vaults");

    private IMongoCollection<Accounts.UserDocument> Users { get; } = db.GetCollection<Accounts.UserDocument>("users");

    internal IMongoCollection<SlotDocument> Slots { get; } = db.GetCollection<SlotDocument>("slots");

    /// <summary>The database, for the questions a write asks of other collections (whether a vault is shared).</summary>
    internal IMongoDatabase Database => db;

    internal IMongoCollection<SealedDocument> Notes { get; } = db.GetCollection<SealedDocument>("notes");

    internal IMongoCollection<SealedDocument> Trash { get; } = db.GetCollection<SealedDocument>("trash");

    internal IMongoCollection<SealedDocument> Moves { get; } = db.GetCollection<SealedDocument>("moves");

    /// <summary>The embeddings of each note, one document per note under its path id.</summary>
    internal IMongoCollection<SealedDocument> Embeddings { get; } = db.GetCollection<SealedDocument>("embeddings");

    /// <summary>The link extract of each note, one document per note under its path id: a cache of the graph (graph
    /// backend spec §4.1).</summary>
    internal IMongoCollection<SealedDocument> Links { get; } = db.GetCollection<SealedDocument>("links");

    /// <summary>Raised when a vault is unlocked (or created), so the search index can catch up with it.</summary>
    public event Action<UnlockedVault>? Unlocked;

    /// <summary>The vaults unlocked now, for the search index to catch up with once its bound has settled.</summary>
    internal IReadOnlyList<UnlockedVault> OpenVaults => [.. _open.Values];

    /// <summary>Whether this very object of the vault is unlocked now, also while a run holds the vault up.</summary>
    internal bool IsOpen(UnlockedVault vault) => ReferenceEquals(Loaded(vault.Id), vault);

    /// <summary>The object of the vault in the working set, also while a run or a deletion waits for it, which may yet give up and
    /// leave it as it is: what a change has to tell, where <see cref="Current"/> is what may be used.</summary>
    internal UnlockedVault? Loaded(string vaultId) => _open.GetValueOrDefault(vaultId);

    /// <summary>
    /// Raised with a vault's id after every committed change to its notes or trash, and when it is deleted: what the
    /// sync hints are made of. Handlers run on the writer's thread, under the vault's gate: they must only enqueue.
    /// </summary>
    public event Action<string>? NotesChanged;

    /// <summary>A handler that throws is logged; the write it reports has committed and stands.</summary>
    internal void RaiseNotesChanged(string vaultId)
    {
        if (NotesChanged is not { } handlers) return;
        foreach (var handler in handlers.GetInvocationList().Cast<Action<string>>())
        {
            try
            {
                handler(vaultId);
            }
            catch (Exception e)
            {
                log.LogError(e, "A handler of NotesChanged failed for vault {VaultId}", vaultId);
            }
        }
    }

    /// <summary>
    /// Raised with the paths of every committed write of notes and files, as the vault stores them, after the commit and
    /// under the vault's gate: handlers must only enqueue (what follows publications listens, ADR 0101).
    /// </summary>
    internal event Action<UnlockedVault, IReadOnlyList<VaultPath>>? Written;

    /// <summary>A handler that throws is logged; the write it reports has committed and stands.</summary>
    internal void RaiseWritten(UnlockedVault vault, IReadOnlyList<VaultPath> paths)
    {
        if (Written is not { } handlers || paths.Count == 0) return;
        foreach (var handler in handlers.GetInvocationList().Cast<Action<UnlockedVault, IReadOnlyList<VaultPath>>>())
        {
            try
            {
                handler(vault, paths);
            }
            catch (Exception e)
            {
                log.LogError(e, "A handler of Written failed for vault {VaultId}", vault.Id);
            }
        }
    }

    /// <summary>Named checkpoints: one document each, the name as a keyed hash in "pid".</summary>
    internal IMongoCollection<SealedDocument> Checkpoints { get; } = db.GetCollection<SealedDocument>("checkpoints");

    /// <summary>The content checkpoints hold, once per vault and text, the keyed hash of the content in "pid".</summary>
    internal IMongoCollection<SealedDocument> CheckpointTexts { get; } = db.GetCollection<SealedDocument>("checkpoint_texts");

    /// <summary>The vault's publishing record (<see cref="PublishingRecord"/>), one per vault under <see cref="UnlockedVault.PublishingId"/>.</summary>
    internal IMongoCollection<SealedDocument> Publishing { get; } = db.GetCollection<SealedDocument>(PublicationStore.RecordCollection);

    /// <summary>The published copies, found by their lookup id alone (<see cref="PublicationStore"/>).</summary>
    internal IMongoCollection<PublicationDocument> Publications { get; } = db.GetCollection<PublicationDocument>("publications");

    /// <summary>The copies' files, sealed under their publication's key; no vault blobs, so <see cref="BlobSweep"/> never sees them.</summary>
    internal IMongoCollection<PublicationFileDocument> PublicationFiles { get; } = db.GetCollection<PublicationFileDocument>("publication_files");

    /// <summary>
    /// The AI links of the copies (<see cref="AiLinkToken"/>), found by their lookup id alone. Left out of
    /// <see cref="ContentCollections"/> on purpose: anonymous readers make them, so they never count towards the owner's
    /// storage; <see cref="DeleteVaultsAsync"/> deletes them by vault beside it.
    /// </summary>
    internal IMongoCollection<AiLinkDocument> AiLinks { get; } = db.GetCollection<AiLinkDocument>("ai_links");

    /// <summary><see cref="Publications"/> and <see cref="PublicationFiles"/> for what reads only the <c>vault</c> field (<see cref="ContentCollections"/>).</summary>
    private IMongoCollection<SealedDocument> PublicationsByVault { get; } = db.GetCollection<SealedDocument>("publications");

    private IMongoCollection<SealedDocument> PublicationFilesByVault { get; } = db.GetCollection<SealedDocument>("publication_files");

    /// <summary>The attachments' records, one per path, as notes are: loaded with the vault.</summary>
    internal IMongoCollection<SealedDocument> Attachments { get; } = db.GetCollection<SealedDocument>("attachments");

    /// <summary>Trashed attachments. No TTL index: <see cref="BlobSweep"/> expires them, so it can release their blobs.</summary>
    internal IMongoCollection<SealedDocument> AttachmentTrash { get; } = db.GetCollection<SealedDocument>("attachment_trash");

    /// <summary>The attachments' bytes, once per vault and content; never loaded with the vault, read on demand only.</summary>
    internal IMongoCollection<BlobDocument> Blobs { get; } = db.GetCollection<BlobDocument>("blobs");

    /// <summary><see cref="Blobs"/> for what reads only the <c>vault</c> field (<see cref="ContentCollections"/>).</summary>
    private IMongoCollection<SealedDocument> BlobsByVault { get; } = db.GetCollection<SealedDocument>("blobs");

    /// <summary>The chunks of files larger than 15 MB, under their head in <see cref="Blobs"/> (files spec, decision 9).</summary>
    internal IMongoCollection<BlobChunkDocument> BlobChunks { get; } = db.GetCollection<BlobChunkDocument>("blob_chunks");

    /// <summary><see cref="BlobChunks"/> for what reads only the <c>vault</c> field (<see cref="ContentCollections"/>).</summary>
    private IMongoCollection<SealedDocument> BlobChunksByVault { get; } = db.GetCollection<SealedDocument>("blob_chunks");

    /// <summary>The largest file a vault keeps (<see cref="VaultOptions.MaxFileBytes"/>).</summary>
    internal long MaxFileBytes => options.Value.Vaults.MaxFileBytes;

    /// <summary>The analyses of PDFs, in parts under their blob's id (<see cref="Attachments.PdfAnalyses"/>); they go with the blob.</summary>
    internal IMongoCollection<PdfAnalysisDocument> PdfParts { get; } = db.GetCollection<PdfAnalysisDocument>("pdf_analyses");

    /// <summary>The PDFs' blobs waiting for an analysis (<see cref="Attachments.PdfAnalysisRunner"/>).</summary>
    internal IMongoCollection<PdfJobDocument> PdfJobs { get; } = db.GetCollection<PdfJobDocument>("pdf_jobs");

    /// <summary><see cref="PdfParts"/> and <see cref="PdfJobs"/> for what reads only the <c>vault</c> field (<see cref="ContentCollections"/>).</summary>
    private IMongoCollection<SealedDocument> PdfPartsByVault { get; } = db.GetCollection<SealedDocument>("pdf_analyses");

    private IMongoCollection<SealedDocument> PdfJobsByVault { get; } = db.GetCollection<SealedDocument>("pdf_jobs");

    /// <summary>A drive's settings, one per vault under <see cref="UnlockedVault.DriveSettingsId"/> (<see cref="Drives.DriveStore"/>).</summary>
    internal IMongoCollection<SealedDocument> Drives { get; } = db.GetCollection<SealedDocument>("drives");

    /// <summary>A drive's listing, in parts of one generation (<c>rev</c>) at a time, loaded with the vault.</summary>
    internal IMongoCollection<SealedDocument> DriveListings { get; } = db.GetCollection<SealedDocument>("drive_listings");

    /// <summary>A drive's link targets, one document per indexed Markdown file under its path id, loaded with the vault.</summary>
    internal IMongoCollection<SealedDocument> DriveLinks { get; } = db.GetCollection<SealedDocument>("drive_links");

    internal DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>The write counts of the activity chart, which every committed write adds to (<see cref="Vaults.WriteActivity"/>).</summary>
    internal WriteActivity Activity => field ??= new WriteActivity(db, options.Value.Activity.Days, log);

    /// <summary>A session for one transaction over several documents.</summary>
    internal Task<IClientSessionHandle> StartSessionAsync(CancellationToken ct) => db.Client.StartSessionAsync(cancellationToken: ct);

    /// <summary>The owner's event of an emptying of the trash, in the transaction that deleted the entries.</summary>
    internal Task RecordTrashEmptiedAsync(IClientSessionHandle session, string vaultId, int count, CancellationToken ct) =>
        VaultEvents.RecordAsync(db, session, vaultId, VaultEvents.TrashEmptied, null, Now, null, ct, count: count);

    /// <summary>A session whose reads all see one point in time (snapshot read concern), for reads of several collections
    /// that must agree with each other.</summary>
    internal Task<IClientSessionHandle> StartSnapshotSessionAsync(CancellationToken ct) =>
        db.Client.StartSessionAsync(new ClientSessionOptions { Snapshot = true }, ct);

    /// <summary>The vaults <paramref name="secret"/> has a slot for, unlocked. A vault in the cache is used only
    /// for a secret whose slot was found here, so the cache saves work but never replaces authorization.</summary>
    public async Task<IReadOnlyList<VaultAccess>> OpenAsync(string secret, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var lookup = VaultCrypto.Derive(secret, LookupLabel, []);
        var slots = await Slots.Find(Builders<SlotDocument>.Filter.Eq(s => s.Kind, SlotDocument.ApiKey)
            & Builders<SlotDocument>.Filter.Eq(s => s.Lookup, lookup) & Builders<SlotDocument>.Filter.Exists(s => s.KeyId, false)).ToListAsync(ct);

        var result = new List<VaultAccess>();
        foreach (var slot in slots)
        {
            // Always open the slot, also for a vault already in memory: a slot that matches the lookup but
            // doesn't unwrap to that vault's key (inserted by someone with write access to the database) gets nothing.
            byte[] vaultKey;
            try
            {
                vaultKey = VaultCrypto.Open(KeyKek(secret, slot.Vault), slot.Wrapped, SlotContext(slot.Vault, slot.Kind));
            }
            catch (CryptographicException)
            {
                log.LogWarning("A key slot of vault {VaultId} matched the credential but did not open", slot.Vault);
                continue;
            }

            if (await LoadAsync(slot.Vault, vaultKey, ct) is { } vault) result.Add(VaultAccess.Owned(vault));
        }

        return result;
    }

    /// <summary>
    /// Creates a vault with a slot for <paramref name="secret"/>. With <paramref name="saveRecoveryKey"/> it also
    /// gets a recovery key, handed to that callback (vault id, key) <em>before</em> anything is stored: if saving
    /// fails, no vault exists, rather than a vault whose recovery key is lost.
    /// </summary>
    public async Task<UnlockedVault> CreateAsync(
        string name, string secret, Func<string, string, Task>? saveRecoveryKey, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var (provider, alias, unread, reads) = await NewVaultProviderAsync(null, ct);
        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var vaultKey = VaultCrypto.NewKey();
        var recoveryKey = saveRecoveryKey is null ? null : RecoveryKey.New();
        if (recoveryKey is not null) await saveRecoveryKey!(id, RecoveryKey.Format(recoveryKey));

        var meta = VaultCrypto.Seal(VaultCrypto.Derive(vaultKey, "kumbu/v1/content", []), JsonSerializer.SerializeToUtf8Bytes(new VaultMeta(name)), $"vault:{id}");
        await Vaults.InsertOneAsync(new VaultDocument { Id = id, Meta = meta, CreatedAt = Now }, cancellationToken: ct);
        await AddKeySlotAsync(id, vaultKey, secret, ct);
        if (recoveryKey is not null)
        {
            await Slots.InsertOneAsync(new SlotDocument
            {
                Vault = id,
                Kind = SlotDocument.Recovery,
                Wrapped = VaultCrypto.Seal(RecoveryKek(recoveryKey, id), vaultKey, SlotContext(id, SlotDocument.Recovery)),
                CreatedAt = Now,
            }, cancellationToken: ct);
        }

        var vault = new UnlockedVault(id, name, vaultKey, Now, LocksFor(id)) { EmbeddingProvider = provider, EmbeddingAlias = alias, EmbeddingsUnread = unread, EmbeddingsTriedAt = reads };
        RecordKey(vault);
        _open[id] = vault;
        KumbuMetrics.VaultUnlocked();
        Unlocked?.Invoke(vault);
        return vault;
    }

    /// <summary>
    /// The vaults of a user, unlocked with their user key: their own, and those shared with them whose membership is
    /// active now. Opens slots as <see cref="OpenAsync"/> does. The memberships behind the member slots are read in one
    /// query on every call, before any vault is loaded or taken from memory (collab design §3.1): a vault the member
    /// unlocked a minute ago is out of reach on the next request once the membership is revoked. A shared vault comes
    /// under the member's alias, opened from her slot, at her role. With <paramref name="openOnly"/>, a vault that is locked now
    /// stays so and is left out (one in its two-key period comes as always): for what is asked again and again beside her work,
    /// which must neither unlock nor keep a vault open.
    /// </summary>
    public async Task<IReadOnlyList<VaultAccess>> OpenForUserAsync(string userId, byte[] userKey, CancellationToken ct, bool openOnly = false)
    {
        await EnsureReadyAsync(ct);
        var lookup = UserLookup(userKey, userId);
        var f = Builders<SlotDocument>.Filter;
        var slots = await Slots.Find(f.In(s => s.Kind, [SlotDocument.User, SlotDocument.Member]) & f.Eq(s => s.Lookup, lookup)).ToListAsync(ct);
        if (openOnly && slots.Where(s => !_open.ContainsKey(s.Vault)).Select(s => s.Vault).ToList() is { Count: > 0 } locked)
        {
            var pending = await Vaults.Find(Builders<VaultDocument>.Filter.In(v => v.Id, locked) & Builders<VaultDocument>.Filter.Ne(v => v.RekeyStartedAt, null))
                .Project(v => v.Id).ToListAsync(ct);
            slots.RemoveAll(s => locked.Contains(s.Vault) && !pending.Contains(s.Vault));
        }

        var members = slots.Where(s => s.Kind == SlotDocument.Member).ToList();
        // Owners without shared vaults pay nothing.
        var active = members.Count == 0 ? null : await ActiveMembershipsAsync(members.Select(s => s.Membership ?? ""), ct);
        // The private key once per request, and only for a member slot whose membership is active (collab design §5.3).
        using var memberPrivate = members.Any(s => IsActiveMembership(active, s, userId)) ? await MemberPrivateKeyAsync(null, userId, userKey, ct) : null;

        var result = new List<VaultAccess>();
        foreach (var slot in slots)
        {
            // Skipped as if absent: a member slot without a membership that is active, of this member, on this vault.
            if (slot.Kind == SlotDocument.Member && !IsActiveMembership(active, slot, userId)) continue;
            string? alias = null;
            if (slot.Kind == SlotDocument.Member && (alias = OpenAliasOf(slot)) is null) continue;
            if (OpenUserSlot(slot) is not { } vaultKey) continue;
            UnlockedVault? vault;
            try
            {
                vault = await LoadAsync(slot.Vault, vaultKey, ct, openOnly);
            }
            catch (VaultBusyException)
            {
                // A finish committed between the slot read and the load: the slot read gave the old key, the vault is
                // now under the new one. Its slot, read again, wraps the new key. Once only: a second failure is real.
                var again = await Slots.Find(f.Eq(s => s.Kind, slot.Kind) & f.Eq(s => s.Lookup, lookup) & f.Eq(s => s.Vault, slot.Vault)
                    & f.Eq(s => s.Membership, slot.Membership)).FirstOrDefaultAsync(ct);
                if (again is null || OpenUserSlot(again) is not { } newKey) continue;
                vault = await LoadAsync(slot.Vault, vaultKey = newKey, ct, openOnly);
            }

            if (vault is null) continue;
            result.Add(alias is null ? VaultAccess.Owned(vault) with { MayPublish = true } : MemberAccess(vault, vaultKey, alias, active![slot.Membership!]));
            // The owner's own session: she is active, so a mark left from her deactivation goes (collab design §7.4).
            if (alias is null) OwnerActive(vault.Id, true);
            // Only a session meets a placeholder: the start of a run deleted every API key and connection slot. Only the
            // owner's resumes the run.
            if (vault.Pending && slot.Kind == SlotDocument.User) RekeyPendingFound?.Invoke(vault.Id, userId, userKey);
        }

        return result;

        byte[]? OpenUserSlot(SlotDocument slot)
        {
            try
            {
                if (slot.Kind != SlotDocument.Member) return VaultCrypto.Open(UserKek(userKey, slot.Vault), slot.Wrapped, SlotContext(slot.Vault, slot.Kind));
                if (memberPrivate is null) return null;
                return OpenMemberSlot(memberPrivate, slot);
            }
            catch (CryptographicException)
            {
                log.LogWarning("A {Kind} slot of vault {VaultId} matched the user key but did not open", slot.Kind, slot.Vault);
                return null;
            }
        }

        string? OpenAliasOf(SlotDocument slot)
        {
            try
            {
                return OpenAlias(userKey, slot);
            }
            catch (CryptographicException)
            {
                log.LogWarning("The alias of a member slot of vault {VaultId} did not open", slot.Vault);
                return null;
            }
        }
    }

    /// <summary>
    /// Creates a vault owned by a user: its key wrapped by <paramref name="userKey"/> and nothing else, so the
    /// user's recovery key reaches it through the user key. Throws <see cref="VaultNameTakenException"/> if the
    /// user has a vault of that name (compared case-insensitively), also when another create won a race, and
    /// <see cref="Accounts.CredentialsChangedException"/> if the user no longer exists or is inactive, or, with
    /// <paramref name="credentialReadAt"/> (when the session's password was read), if the user's credentials changed at
    /// or after it: a rotation of the user key (<see cref="Accounts.UserKeyRotation"/>) may have made
    /// <paramref name="userKey"/> one that no slot uses any more, and a vault under it would be lost.
    /// </summary>
    public async Task<UnlockedVault> CreateForUserAsync(string name, string userId, byte[] userKey, CancellationToken ct, DateTime? credentialReadAt = null, string? kind = null)
    {
        await EnsureReadyAsync(ct);
        var (provider, alias, unread, reads) = await NewVaultProviderAsync(userId, ct);
        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var vaultKey = VaultCrypto.NewKey();

        // The slot goes first: its unique index is the arbiter of the name.
        var slot = new SlotDocument
        {
            Vault = id,
            Kind = SlotDocument.User,
            Lookup = UserLookup(userKey, userId),
            Owner = userId,
            NameId = VaultCrypto.Mac(VaultCrypto.Derive(userKey, VaultNameLabel, []), NormaliseVaultName(name)),
            Wrapped = VaultCrypto.Seal(UserKek(userKey, id), vaultKey, SlotContext(id, SlotDocument.User)),
            CreatedAt = Now,
        };
        try
        {
            await Slots.InsertOneAsync(slot, cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            // A slot whose vault document doesn't exist is an orphan of a create that failed half way: replace it.
            // Only an old one: a young one may belong to a create that is still between its two inserts.
            var holder = await Slots.Find(Builders<SlotDocument>.Filter.Eq(s => s.Kind, SlotDocument.User)
                & Builders<SlotDocument>.Filter.Eq(s => s.Lookup, slot.Lookup) & Builders<SlotDocument>.Filter.Eq(s => s.NameId, slot.NameId)).FirstOrDefaultAsync(ct);
            if (holder is null || Now - holder.CreatedAt < OrphanGrace || await Vaults.Find(v => v.Id == holder.Vault).AnyAsync(ct)) throw new VaultNameTakenException(name);

            await Slots.DeleteOneAsync(s => s.Id == holder.Id, ct);
            try
            {
                await Slots.InsertOneAsync(slot, cancellationToken: ct);
            }
            catch (MongoWriteException e2) when (e2.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                throw new VaultNameTakenException(name);
            }
        }

        try
        {
            var meta = VaultCrypto.Seal(VaultCrypto.Derive(vaultKey, "kumbu/v1/content", []), JsonSerializer.SerializeToUtf8Bytes(new VaultMeta(name)), $"vault:{id}");
            var doc = new VaultDocument { Id = id, Meta = meta, CreatedAt = Now, Kind = kind };
            using var session = await StartSessionAsync(ct);
            await session.RunTransactionAsync(
                async (s, token) =>
                {
                    // A real write to the owner's document, in the vault's transaction: it conflicts with a deletion of
                    // the account running at the same time (retried, then refused), so no vault outlives its owner, and
                    // with a rotation of the user key, whose slot check then sees this vault's slot, or whose stamp
                    // refuses it here.
                    var owner = await Users.UpdateOneAsync(
                        s, OwnerFilter(userId, userKey, credentialReadAt), Builders<Accounts.UserDocument>.Update.Inc(u => u.VaultsCreated, 1), cancellationToken: token);
                    if (owner.MatchedCount == 0) throw new Accounts.CredentialsChangedException();
                    await Vaults.InsertOneAsync(s, doc, cancellationToken: token);
                    return true;
                },
                cancellationToken: ct);
        }
        catch
        {
            // Don't leave a slot that blocks the name for a vault that doesn't exist.
            await Slots.DeleteOneAsync(s => s.Id == slot.Id, CancellationToken.None);
            throw;
        }

        var vault = new UnlockedVault(id, name, vaultKey, Now, LocksFor(id))
        {
            Owner = userId, EmbeddingProvider = provider, EmbeddingAlias = alias, EmbeddingsUnread = unread, EmbeddingsTriedAt = reads, Kind = kind, Drive = kind == VaultKinds.WebDav ? global::Kumbu.Server.Drives.DriveState.Empty : null,
        };
        AskOwner(vault, chosen: false);
        RecordKey(vault);
        _open[id] = vault;
        KumbuMetrics.VaultUnlocked();
        Unlocked?.Invoke(vault);
        return vault;
    }

    /// <summary>
    /// The id of the user's vault named exactly <paramref name="name"/>, or null. Finds its slot by the keyed name hash
    /// and opens only that one vault's name, without unlocking it or any other vault of the user.
    /// </summary>
    internal async Task<string?> FindForUserAsync(string userId, byte[] userKey, string name, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<SlotDocument>.Filter;
        // The slot and the meta are read apart, and a re-key's finish can commit between the two: the old key then
        // doesn't open the new meta. A second read sees both from after the finish.
        for (var attempt = 0; ; attempt++)
        {
            var slot = await Slots.Find(f.Eq(s => s.Kind, SlotDocument.User) & f.Eq(s => s.Lookup, UserLookup(userKey, userId))
                & f.Eq(s => s.NameId, VaultCrypto.Mac(VaultCrypto.Derive(userKey, VaultNameLabel, []), NormaliseVaultName(name)))).FirstOrDefaultAsync(ct);
            if (slot is null) return null;
            if (FindBetweenReads is { } between) await between();
            if (await Vaults.Find(v => v.Id == slot.Vault).FirstOrDefaultAsync(ct) is not { } doc) return null;
            try
            {
                var vaultKey = VaultCrypto.Open(UserKek(userKey, slot.Vault), slot.Wrapped, SlotContext(slot.Vault, slot.Kind));
                var meta = JsonSerializer.Deserialize<VaultMeta>(VaultCrypto.Open(VaultCrypto.Derive(vaultKey, "kumbu/v1/content", []), doc.Meta, $"vault:{doc.Id}"))!;
                // The name hash is case-insensitive; the name asked for must match exactly, as the owner sees it.
                return string.Equals(meta.Shown, name, StringComparison.Ordinal) ? doc.Id : null;
            }
            catch (Exception e) when (attempt == 0 && e is CryptographicException or JsonException)
            {
                // Read again, below.
            }
            catch (Exception e) when (e is CryptographicException or JsonException)
            {
                log.LogWarning("A user slot of vault {VaultId} matched the user key but did not open", slot.Vault);
                return null;
            }
        }
    }

    /// <summary>For tests, as <see cref="RekeyFaultAt"/>: a point between reading a slot and its vault's meta when a vault is found by name.</summary>
    internal Func<Task>? FindBetweenReads { get; set; }

    /// <summary>
    /// The vault keys of <paramref name="vaultIds"/>, opened from the user's own slots or, for a vault shared with the
    /// user, from her member slot while its membership is active (collab design §3.3): <see cref="ArgumentException"/>
    /// (its message starting with <paramref name="noun"/>, "An API key", "A connection") if a vault is neither, or no
    /// longer exists. What an API key or a connection is given must be the user's own or shared with her; a key from a
    /// member slot carries its membership, which the credential's slot then names (<c>GrantedVia</c>).
    /// <see cref="VaultBusyException"/> for a vault in its two-key period: its user slot still wraps the old key, which
    /// must not go into a new slot.
    /// </summary>
    internal async Task<IReadOnlyDictionary<string, VaultKeyGrant>> UserVaultKeysAsync(
        string userId, byte[] userKey, IReadOnlyCollection<string> vaultIds, string noun, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var ids = vaultIds.ToList();
        var f = Builders<SlotDocument>.Filter;
        var userSlots = await Slots.Find(f.In(s => s.Kind, [SlotDocument.User, SlotDocument.Member])
            & f.Eq(s => s.Lookup, UserLookup(userKey, userId)) & f.In(s => s.Vault, ids)).ToListAsync(ct);
        var members = userSlots.Where(s => s.Kind == SlotDocument.Member).ToList();
        var active = members.Count == 0 ? null : await ActiveMembershipsAsync(members.Select(s => s.Membership ?? ""), ct);
        using var memberPrivate = members.Any(s => IsActiveMembership(active, s, userId)) ? await MemberPrivateKeyAsync(null, userId, userKey, ct) : null;
        var existing = (await Vaults.Find(Builders<VaultDocument>.Filter.In(v => v.Id, ids)).Project(v => new { v.Id, v.RekeyStartedAt }).ToListAsync(ct))
            .ToDictionary(v => v.Id, v => v.RekeyStartedAt is not null, StringComparer.Ordinal);

        var result = new Dictionary<string, VaultKeyGrant>(StringComparer.Ordinal);
        foreach (var vaultId in ids)
        {
            VaultKeyGrant? grant = null;
            // The user's own slot first: an owner's credential is never derived through a membership.
            foreach (var slot in userSlots.Where(s => s.Vault == vaultId).OrderBy(s => s.Kind == SlotDocument.User ? 0 : 1))
            {
                if (slot.Kind == SlotDocument.Member && (!IsActiveMembership(active, slot, userId) || memberPrivate is null)) continue;
                try
                {
                    grant = slot.Kind == SlotDocument.Member
                        ? new VaultKeyGrant(OpenMemberSlot(memberPrivate!, slot), slot.Membership) { AliasKey = OpenAliasKey(userKey, slot) }
                        : new VaultKeyGrant(VaultCrypto.Open(UserKek(userKey, vaultId), slot.Wrapped, SlotContext(vaultId, slot.Kind)), null);
                    break;
                }
                catch (CryptographicException)
                {
                }
            }

            if (grant is null || !existing.TryGetValue(vaultId, out var pending)) throw new ArgumentException($"{noun} can only be given vaults of your own or shared with you.", nameof(vaultIds));
            if (pending) throw VaultBusyException.Being();
            result[vaultId] = grant;
        }

        return result;
    }

    /// <summary>A vault key opened for a new credential; <c>Membership</c> and the member slot's <c>AliasKey</c> are set when
    /// it came through a member slot. The credential's slot seals both: it has no user key to open the alias with, and
    /// reads the alias from the member slot with the alias key on every opening, so it follows a rename.</summary>
    internal sealed record VaultKeyGrant(byte[] Key, string? Membership)
    {
        public byte[]? AliasKey { get; init; }
    }

    /// <summary>
    /// The slots a new API key gets: one per vault in <paramref name="vaults"/> (vault id → right), sealing the vault
    /// key and the right together, under a key derived from the API key and bound to the vault and the key's id, and
    /// "May publish" on the vaults in <paramref name="publish"/>. The vault keys come from the user's own slots, so
    /// <see cref="ArgumentException"/> if a vault isn't the user's, or one in <paramref name="publish"/> isn't one of
    /// <paramref name="vaults"/> she owns (<see cref="RequirePublishable"/>).
    /// Not stored here: <see cref="Accounts.ApiKeys"/> inserts them with the key, in one transaction, after checking
    /// the returned vault keys again there (<see cref="RequireSameVaultKeysAsync"/>).
    /// </summary>
    internal Task<(IReadOnlyList<SlotDocument> Slots, IReadOnlyDictionary<string, VaultKeyGrant> VaultKeys)> ApiKeySlotsAsync(
        string userId, byte[] userKey, string keyId, string apiKey, IReadOnlyDictionary<string, Accounts.KeyRight> vaults, IReadOnlySet<string> publish,
        CancellationToken ct) =>
        RightSlotsAsync(ApiKeySlots, userId, userKey, keyId, apiKey, vaults, publish, ct);

    /// <summary>
    /// The slots a new WebDAV share gets (WebDAV design §4): one per vault in <paramref name="vaults"/> (vault id → right),
    /// sealed as an API key's are (<see cref="ApiKeySlotsAsync"/>), but under <c>HKDF(token, "kumbu/v1/dav-slot-kek",
    /// vault id)</c>, bound to the vault and the share's id, and never with "May publish". <see cref="ArgumentException"/>
    /// if a vault isn't the user's. Not stored here: the caller inserts them with the share, in one transaction, after
    /// checking the returned vault keys again there (<see cref="RequireSameVaultKeysAsync"/>).
    /// </summary>
    internal Task<(IReadOnlyList<SlotDocument> Slots, IReadOnlyDictionary<string, VaultKeyGrant> VaultKeys)> DavSlotsAsync(
        string userId, byte[] userKey, string shareId, string token, IReadOnlyDictionary<string, Accounts.KeyRight> vaults, CancellationToken ct) =>
        RightSlotsAsync(DavSlots, userId, userKey, shareId, token, vaults, new HashSet<string>(), ct);

    /// <summary>The slots of a credential of <paramref name="kind"/> (an API key or a WebDAV share), as
    /// <see cref="ApiKeySlotsAsync"/> describes them.</summary>
    private async Task<(IReadOnlyList<SlotDocument> Slots, IReadOnlyDictionary<string, VaultKeyGrant> VaultKeys)> RightSlotsAsync(
        RightSlotKind kind, string userId, byte[] userKey, string id, string secret, IReadOnlyDictionary<string, Accounts.KeyRight> vaults,
        IReadOnlySet<string> publish, CancellationToken ct)
    {
        // An early exit, before the database is asked for anything; the vaults' owners are checked once their keys are open.
        RequirePublishable(vaults, publish, null);
        var vaultKeys = await UserVaultKeysAsync(userId, userKey, [.. vaults.Keys], kind.Noun, ct);
        RequirePublishable(vaults, publish, vaultKeys);
        IReadOnlyList<SlotDocument> slots = [.. vaults.Select(v => kind.WithId(new SlotDocument
        {
            Vault = v.Key,
            Kind = kind.Kind,
            GrantedVia = vaultKeys[v.Key].Membership,
            Wrapped = VaultCrypto.Seal(
                kind.Kek(secret, v.Key), JsonSerializer.SerializeToUtf8Bytes(
                    new ApiKeySlotPayload(
                        vaultKeys[v.Key].Key, Accounts.KeyRights.ToText(v.Value), Accounts.KeyRights.SealedVersion, vaultKeys[v.Key].Membership, vaultKeys[v.Key].AliasKey,
                        PublishField(publish.Contains(v.Key)))),
                kind.Context(v.Key, id)),
            CreatedAt = Now,
        }, id))];
        await IssueFaultAsync("after-wrap");
        return (slots, vaultKeys);
    }

    /// <summary>
    /// The slots one token of a connection gets when the user consents (the code): one per vault in
    /// <paramref name="vaults"/> (vault id → right), sealing the vault key and the right together as an API key's slot
    /// does, and "May publish" on the vaults in <paramref name="publish"/> that are her own, under
    /// <c>HKDF(token, "kumbu/v1/oauth-kek", vault id)</c> and bound to the vault, the connection and the token's id, so a
    /// slot can't be moved to another token or connection, nor read as an API key's. With
    /// <paramref name="expiresAt"/> the slot carries it for the TTL index. The vault keys come from the user's own
    /// slots, so <see cref="ArgumentException"/> if a vault isn't the user's. Not stored here: the caller inserts them
    /// with the token's record, in one transaction, after checking the returned vault keys again there
    /// (<see cref="RequireSameVaultKeysAsync"/>).
    /// </summary>
    internal async Task<(IReadOnlyList<SlotDocument> Slots, IReadOnlyDictionary<string, VaultKeyGrant> VaultKeys)> ConnectionSlotsFromUserAsync(
        string userId, byte[] userKey, string connectionId, string tokenId, string token, IReadOnlyDictionary<string, Accounts.KeyRight> vaults,
        IReadOnlySet<string> publish, DateTime? expiresAt, CancellationToken ct)
    {
        var vaultKeys = await UserVaultKeysAsync(userId, userKey, [.. vaults.Keys], "A connection", ct);
        // From the connection's meta, checked when it was set; a slot derived through a membership never carries it.
        var slots = WrapConnectionSlots(
            [.. vaults.Select(v => new ConnectionVaultKey(v.Key, vaultKeys[v.Key].Key, v.Value, publish.Contains(v.Key) && vaultKeys[v.Key].Membership is null)
            {
                GrantedVia = vaultKeys[v.Key].Membership, AliasKey = vaultKeys[v.Key].AliasKey,
            })],
            connectionId, tokenId, token, expiresAt);
        await IssueFaultAsync("after-wrap");
        return (slots, vaultKeys);
    }

    /// <summary>A vault key opened from a token's slot, with the right sealed into it, and the membership the slot was
    /// derived through, if any: the tokens issued from it carry it on. <c>Membership</c> is that membership as read on
    /// this request (active), for the level; its role caps the right only when the vault is opened, never in a new slot.
    /// <c>Publish</c> is "May publish" as sealed into the slot, carried on to the tokens issued from it.</summary>
    internal sealed record ConnectionVaultKey(string Vault, byte[] VaultKey, Accounts.KeyRight Right, bool Publish)
    {
        public string? GrantedVia { get; init; }

        /// <summary>The member slot's alias key, sealed with the key (derived slots only).</summary>
        public byte[]? AliasKey { get; init; }

        /// <summary>The member's alias as her member slot holds it now, opened with <see cref="AliasKey"/>; null if it
        /// didn't open (the vault then opens nothing for the credential).</summary>
        public string? Alias { get; init; }

        public Sharing.MembershipDocument? Membership { get; init; }

        /// <summary>The token's slot, for a derived one: where a request that uses the vault records it.</summary>
        public SlotDocument? Slot { get; init; }
    }

    /// <summary>
    /// The vault keys a connection's token has slots for, each with its right. Every slot is opened, and one past its
    /// <c>expiresAt</c> is refused here (MongoDB's TTL index only tidies up, once a minute); a slot that doesn't open
    /// (changed or moved in the database) gives nothing. A slot derived through a membership gives its key only while
    /// the membership is active, read in one query on every call (collab design §3.1): what the exchange and the
    /// refresh wrap again, and what a request opens, are both behind it.
    /// </summary>
    internal async Task<IReadOnlyList<ConnectionVaultKey>> OpenConnectionSlotsAsync(string connectionId, string tokenId, string token, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var f = Builders<SlotDocument>.Filter;
        var slots = await Slots.Find(f.Eq(s => s.Kind, SlotDocument.Connection) & f.Eq(s => s.TokenId, tokenId) & f.Eq(s => s.ConnectionId, connectionId)).ToListAsync(ct);
        var now = Now;
        var opened = new List<(SlotDocument Slot, ApiKeySlotPayload Payload, Accounts.KeyRight Right)>();
        foreach (var slot in slots)
        {
            if (now >= slot.ExpiresAt) continue;
            try
            {
                var payload = JsonSerializer.Deserialize<ApiKeySlotPayload>(
                    VaultCrypto.Open(ConnectionKek(token, slot.Vault), slot.Wrapped, ConnectionSlotContext(slot.Vault, connectionId, tokenId)))!;
                if (!SameGrant(slot, payload)) throw new JsonException("membership changed");
                opened.Add((slot, payload, RightOf(payload)));
            }
            catch (Exception e) when (e is CryptographicException or JsonException)
            {
                log.LogWarning("A slot of connection {ConnectionId} on vault {VaultId} did not open", connectionId, slot.Vault);
            }
        }

        var active = await ActiveGrantsAsync(opened.Select(o => o.Slot), ct);
        var aliases = await MemberAliasesAsync(active, ct);
        var result = new List<ConnectionVaultKey>();
        foreach (var (slot, payload, right) in opened)
        {
            MembershipDocument? membership = null;
            string? alias = null;
            if (slot.GrantedVia is not null)
            {
                // Skipped as if absent: its membership isn't active (any more).
                if ((membership = ActiveGrant(active, slot)) is null) continue;
                alias = AliasOf(aliases, slot, payload.AliasKey);
            }

            result.Add(new ConnectionVaultKey(slot.Vault, payload.VaultKey, right, payload.Publish == true)
            {
                GrantedVia = slot.GrantedVia, AliasKey = payload.AliasKey, Alias = alias, Membership = membership, Slot = slot.GrantedVia is null ? null : slot,
            });
        }

        return result;
    }

    /// <summary>Wraps opened vault keys for a token of the connection, under <c>HKDF(token, "kumbu/v1/oauth-kek", vault id)</c>
    /// and bound to the vault, the connection and the token's id, so a slot can't be moved to another token or
    /// connection, nor read as an API key's.</summary>
    internal IReadOnlyList<SlotDocument> WrapConnectionSlots(
        IReadOnlyList<ConnectionVaultKey> keys, string connectionId, string tokenId, string token, DateTime? expiresAt) =>
        [.. keys.Select(k => new SlotDocument
        {
            Vault = k.Vault,
            Kind = SlotDocument.Connection,
            ConnectionId = connectionId,
            TokenId = tokenId,
            ExpiresAt = expiresAt,
            GrantedVia = k.GrantedVia,
            Wrapped = VaultCrypto.Seal(
                ConnectionKek(token, k.Vault),
                JsonSerializer.SerializeToUtf8Bytes(
                    new ApiKeySlotPayload(k.VaultKey, Accounts.KeyRights.ToText(k.Right), Accounts.KeyRights.SealedVersion, k.GrantedVia, k.AliasKey, PublishField(k.Publish))),
                ConnectionSlotContext(k.Vault, connectionId, tokenId)),
            CreatedAt = Now,
        })];

    /// <summary>
    /// The vaults an access token of a connection has slots for, unlocked, each with its right: opened afresh on every
    /// request, as <see cref="OpenForApiKeyAsync"/>, so a revoked or expired token (whose slots are gone or past their
    /// expiry) opens nothing, whatever is in memory.
    /// </summary>
    internal async Task<IReadOnlyList<VaultAccess>> OpenForConnectionAsync(
        string connectionId, string tokenId, string token, CancellationToken ct)
    {
        var result = new List<VaultAccess>();
        // Every key here passed the membership check of this call, before anything is loaded.
        foreach (var key in await OpenConnectionSlotsAsync(connectionId, tokenId, token, ct))
        {
            if (key.Membership is not null && key.Alias is null) continue;
            if (await LoadAsync(key.Vault, key.VaultKey, ct) is { } vault)
            {
                result.Add(CredentialAccess(vault, key.VaultKey, key.Right, key.Membership, key.Alias, connectionId, key.Publish) with { DerivedSlot = key.Slot });
                if (key.Membership is null) OwnerActive(vault.Id, true);
            }
        }

        return result;
    }

    /// <summary>Deletes the slots of these tokens of connections, inside the caller's transaction.</summary>
    internal Task DeleteTokenSlotsAsync(IClientSessionHandle session, IReadOnlyCollection<string> tokenIds, CancellationToken ct) =>
        Slots.DeleteManyAsync(
            session, Builders<SlotDocument>.Filter.Eq(s => s.Kind, SlotDocument.Connection) & Builders<SlotDocument>.Filter.In(s => s.TokenId, tokenIds), cancellationToken: ct);

    /// <summary>
    /// The vaults an API key has slots for, unlocked, each with the right sealed into its slot. As in
    /// <see cref="OpenAsync"/>, every slot is opened, also for a vault in memory: a revoked key has no slots left,
    /// and a slot that was changed in the database (its right, say) doesn't open and gives nothing. A slot derived
    /// through a membership opens its vault only while the membership is active, read in one query on every call before
    /// any vault is loaded or taken from memory (collab design §3.1), and its right is capped by the role.
    /// </summary>
    internal Task<IReadOnlyList<VaultAccess>> OpenForApiKeyAsync(string keyId, string apiKey, CancellationToken ct) =>
        OpenRightSlotsAsync(ApiKeySlots, keyId, apiKey, ct);

    /// <summary>
    /// The vaults a WebDAV share has slots for, unlocked, each with the right sealed into its slot: opened afresh on every
    /// request, with the membership check and the role's cap, as <see cref="OpenForApiKeyAsync"/>. A share never
    /// publishes: "May publish" planted into a slot counts for nothing.
    /// </summary>
    internal async Task<IReadOnlyList<VaultAccess>> OpenForDavShareAsync(string shareId, string token, CancellationToken ct) =>
        [.. (await OpenRightSlotsAsync(DavSlots, shareId, token, ct)).Select(a => a with { MayPublish = false, ViaShare = true })];

    /// <summary>The vaults a credential of <paramref name="kind"/> opens, as <see cref="OpenForApiKeyAsync"/> describes.</summary>
    private async Task<IReadOnlyList<VaultAccess>> OpenRightSlotsAsync(RightSlotKind kind, string id, string secret, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var slots = await Slots.Find(kind.Of(id)).ToListAsync(ct);

        var opened = new List<(SlotDocument Slot, ApiKeySlotPayload Payload, Accounts.KeyRight Right)>();
        foreach (var slot in slots)
        {
            try
            {
                var payload = JsonSerializer.Deserialize<ApiKeySlotPayload>(VaultCrypto.Open(kind.Kek(secret, slot.Vault), slot.Wrapped, kind.Context(slot.Vault, id)))!;
                if (!SameGrant(slot, payload)) throw new JsonException("membership changed");
                opened.Add((slot, payload, RightOf(payload)));
            }
            catch (Exception e) when (e is CryptographicException or JsonException)
            {
                kind.NotOpened(log, id, slot.Vault);
            }
        }

        var active = await ActiveGrantsAsync(opened.Select(o => o.Slot), ct);
        var aliases = await MemberAliasesAsync(active, ct);
        var result = new List<VaultAccess>();
        foreach (var (slot, payload, right) in opened)
        {
            MembershipDocument? membership = null;
            string? alias = null;
            if (slot.GrantedVia is not null)
            {
                // Skipped as if absent, before the vault is loaded: its membership isn't active (any more), or the
                // alias its member slot holds now doesn't open.
                if ((membership = ActiveGrant(active, slot)) is null || (alias = AliasOf(aliases, slot, payload.AliasKey)) is null) continue;
            }

            if (await LoadAsync(slot.Vault, payload.VaultKey, ct) is { } vault)
            {
                result.Add(CredentialAccess(vault, payload.VaultKey, right, membership, alias, kind.CredentialId(id), payload.Publish == true) with { DerivedSlot = slot.GrantedVia is null ? null : slot });
                if (membership is null) OwnerActive(vault.Id, true);
            }
        }

        return result;
    }

    /// <summary>The collections that hold a vault's documents (under their <c>vault</c> field), for storage figures.</summary>
    internal IEnumerable<IMongoCollection<SealedDocument>> ContentCollections =>
        [Notes, Trash, Moves, Embeddings, Links, Checkpoints, CheckpointTexts, Attachments, AttachmentTrash, BlobsByVault, BlobChunksByVault, PdfPartsByVault, PdfJobsByVault, Publishing, PublicationsByVault, PublicationFilesByVault, Drives, DriveListings, DriveLinks];

    /// <summary>
    /// Deletes vaults for good: the vault documents, every slot on them (the owner's, API keys', WebDAV shares',
    /// the dev token's, recovery) and every document they hold (notes with their history, trash, moves, embeddings, checkpoints and
    /// their texts, attachments with their trash, blobs and the analyses and jobs of PDFs, a drive's settings, listing and
    /// link targets, the publishing record and
    /// the published copies with their files and AI links), in one transaction together with <paramref name="alsoDelete"/>, which may throw to abort it all;
    /// the chunks of large files right after it.
    /// <para>
    /// Nothing may bring a deleted vault back or write for it afterwards. The ids are tombstoned first
    /// (<see cref="IsDeleted"/>), and an embedding of the vault under way is cancelled (<see cref="InterruptToken"/>):
    /// from then on the vault isn't loaded, written or indexed, whatever <see cref="UnlockedVault"/> object a request
    /// or the search index's queue still holds, and no more of its text goes to an external provider. Then the vault in
    /// memory is taken off writes and indexing (both its gates), which waits for a write or an embedding call already
    /// under way. Loading is held off (<c>_loading</c>) only after that, for the transaction, so a request that read
    /// the slot and the vault document just before the commit can't put the vault back into the working set; taking
    /// it last keeps a slow provider from stalling every other vault's requests. After the commit the vault in memory
    /// is marked deleted and dropped, and the content collections are swept once more for a write of an older object
    /// that was already past its tombstone check.
    /// </para>
    /// Returns how many documents went, slots included.
    /// </summary>
    internal async Task<long> DeleteVaultsAsync(
        IReadOnlyCollection<string> vaultIds, Func<IClientSessionHandle, CancellationToken, Task> alsoDelete, CancellationToken ct,
        Func<IClientSessionHandle, CancellationToken, Task>? first = null)
    {
        await EnsureReadyAsync(ct);
        var ids = vaultIds.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var held = new List<VaultLocks>();
        var seen = new List<UnlockedVault>();
        var tombstoned = ids.Where(id => _deleted.TryAdd(id, 0)).ToList();
        foreach (var id in ids) Interrupt(id);

        IReadOnlyList<string> revoked = [];
        IReadOnlyList<string> revokedConnections = [];
        IReadOnlyList<string> revokedShares = [];
        var loading = false;
        try
        {
            // In id order, so two deletions can't each hold a gate the other waits for. A vault loaded after this
            // look is held by nobody, but the tombstone keeps it from writing and indexing already. A re-keying run
            // holds both gates; it sees the tombstone at its next batch and lets go of them.
            foreach (var id in ids)
            {
                var open = _open.TryGetValue(id, out var vault);
                if (!open && !IsRekeying(id)) continue;
                if (open) seen.Add(vault!);
                var locks = LocksFor(id);
                await locks.Gate.WaitAsync(ct);
                try
                {
                    await locks.IndexGate.WaitAsync(ct);
                }
                catch
                {
                    locks.Gate.Release();
                    throw;
                }

                held.Add(locks);
            }

            // After the gates: nothing that holds _loading waits for a gate, so this order can't deadlock. Plain _loading,
            // not EnterLoadingAsync: a run of these vaults holds their gates through its transitions, and one that
            // took them after the look above meets the tombstone before its start, so none is in transition here.
            await _loading.WaitAsync(ct);
            loading = true;
            long deleted;
            using (var session = await StartSessionAsync(ct))
            {
                // WithTransactionAsync retries a write conflict, e.g. with lastUsedAt written on a key or session in use.
                deleted = await session.RunTransactionAsync(
                    async (s, token) =>
                    {
                        // What must read the vaults before they go (the members' notices), in the same transaction.
                        if (first is not null) await first(s, token);
                        var slot = Builders<SlotDocument>.Filter;
                        var keyIds = await (await Slots.DistinctAsync(
                            s, sl => sl.KeyId, slot.Eq(sl => sl.Kind, SlotDocument.ApiKey) & slot.In(sl => sl.Vault, ids) & slot.Exists(sl => sl.KeyId), cancellationToken: token))
                            .ToListAsync(token);
                        var shareIds = await ShareIdsAsync(s, slot.In(sl => sl.Vault, ids), token);
                        await MarkOwnersAsync(s, ids, token);
                        long count = (await Vaults.DeleteManyAsync(s, Builders<VaultDocument>.Filter.In(v => v.Id, ids), cancellationToken: token)).DeletedCount;
                        // The connections' slots on these vaults go here too, by vault.
                        count += (await Slots.DeleteManyAsync(s, slot.In(sl => sl.Vault, ids), cancellationToken: token)).DeletedCount;
                        revoked = await RevokeKeysWithoutVaultsAsync(s, keyIds, token);
                        revokedShares = await RevokeSharesWithoutVaultsAsync(s, shareIds, token);
                        revokedConnections = await Accounts.ConnectionRevocation.RemoveVaultsAsync(db, s, ids, Now, token);
                        // The chunks of large files after the commit, below: gigabytes of them would weigh on one
                        // transaction, and without their heads, which go here, nothing reads them.
                        foreach (var collection in ContentCollections.Where(c => c != BlobChunksByVault))
                        {
                            count += (await collection.DeleteManyAsync(s, Builders<SealedDocument>.Filter.In(d => d.Vault, ids), cancellationToken: token)).DeletedCount;
                        }

                        // Not counted: a deletion's figure would otherwise tell how many AI links readers made.
                        await AiLinks.DeleteManyAsync(s, Builders<AiLinkDocument>.Filter.In(d => d.Vault, ids), cancellationToken: token);
                        // Nor are their fetch log entries: the log isn't the vault's content.
                        await Curl.FetchLog.DeleteOfVaultsInAsync(db, s, ids, token);
                        await Kumbu.Server.Notes.HistoryCursors.DeleteOfVaultsInAsync(db, s, ids, token);
                        await Accounts.Watches.DeleteOfVaultsInAsync(db, s, ids, token);
                        await WriteActivity.DeleteOfVaultsInAsync(db, s, ids, token);
                        await Proposals.Proposals.DeleteOfVaultsInAsync(db, s, ids, token);
                        await Ai.Documents.DocumentJobs.DeleteOfVaultsInAsync(db, s, ids, token);
                        await DeleteAgentTrustOfVaultsInAsync(db, s, ids, token);

                        await Sharing.VaultEvents.DeleteAsync(db, s, ids, null, token);
                        // Their memberships, tombstones included (collab design §2.1): nothing is left to reach or name.
                        await db.GetCollection<Sharing.MembershipDocument>(Sharing.Memberships.CollectionName)
                            .DeleteManyAsync(s, Builders<Sharing.MembershipDocument>.Filter.In(m => m.Vault, ids), cancellationToken: token);
                        await alsoDelete(s, token);
                        return count;
                    },
                    cancellationToken: ct);
            }

            tombstoned.Clear();
            foreach (var keyId in revoked) log.LogInformation("API key {KeyId} has no vault left and is revoked", keyId);
            foreach (var connectionId in revokedConnections) log.LogInformation("Connection {ConnectionId} has no vault left and is revoked", connectionId);
            foreach (var shareId in revokedShares) log.LogInformation("WebDAV share {ShareId} has no vault left and is revoked", shareId);
            foreach (var vault in seen) vault.Deleted = true;
            foreach (var id in ids)
            {
                if (_open.TryRemove(id, out var vault)) vault.Deleted = true;
                RaiseNotesChanged(id);
            }

            // The chunks too; any an upload writes after this, the blob sweep takes (BlobSweep.ReleaseChunksOfDeletedVaultsAsync).
            foreach (var collection in ContentCollections)
            {
                deleted += (await collection.DeleteManyAsync(Builders<SealedDocument>.Filter.In(d => d.Vault, ids), CancellationToken.None)).DeletedCount;
            }

            // As the content above, and on purpose beside the transaction's: a link made from a copy opened just before
            // the commit would otherwise stay until its hour is up.
            await AiLinks.DeleteManyAsync(Builders<AiLinkDocument>.Filter.In(d => d.Vault, ids), CancellationToken.None);

            return deleted;
        }
        finally
        {
            // A deletion that failed takes its tombstones back: the vault is still there.
            foreach (var id in tombstoned) _deleted.TryRemove(id, out _);
            foreach (var locks in held)
            {
                locks.IndexGate.Release();
                locks.Gate.Release();
            }

            if (loading) _loading.Release();
        }
    }

    /// <summary>
    /// Inside a deletion: a real write to the user document of each owner of the vaults (<c>vaultsDeleted</c>, and the
    /// vaults out of <c>rekeyPending</c>), so that an API key or connection created, or a connection given new rights,
    /// at the same time, which writes that document too, conflicts with the deletion and, retried, finds the vault gone
    /// (<see cref="RequireVaultsAsync"/>).
    /// </summary>
    private async Task MarkOwnersAsync(IClientSessionHandle session, IReadOnlyList<string> ids, CancellationToken ct)
    {
        var slot = Builders<SlotDocument>.Filter;
        var owners = await (await Slots.DistinctAsync(
            session, sl => sl.Owner, slot.Eq(sl => sl.Kind, SlotDocument.User) & slot.In(sl => sl.Vault, ids) & slot.Exists(sl => sl.Owner), cancellationToken: ct))
            .ToListAsync(ct);
        if (owners.Count == 0) return;
        await db.GetCollection<Accounts.UserDocument>("users").UpdateManyAsync(
            session,
            Builders<Accounts.UserDocument>.Filter.In(u => u.Id, owners),
            // A vault that is gone has nothing left to re-key.
            Builders<Accounts.UserDocument>.Update.Inc(u => u.VaultsDeleted, 1).PullAll(u => u.RekeyPending, ids),
            cancellationToken: ct);
    }

    /// <summary>
    /// Inside the transaction of an API key's or connection's creation or a connection's rights change, which also
    /// writes the user document: every one of <paramref name="vaultIds"/> still exists, else <see cref="ArgumentException"/>.
    /// A deletion that committed first is seen here; one under way conflicts on the user document (<see cref="MarkOwnersAsync"/>).
    /// </summary>
    internal async Task RequireVaultsAsync(IClientSessionHandle session, IReadOnlyCollection<string> vaultIds, string noun, CancellationToken ct)
    {
        var ids = vaultIds.Distinct(StringComparer.Ordinal).ToList();
        var existing = await Vaults.CountDocumentsAsync(session, Builders<VaultDocument>.Filter.In(v => v.Id, ids), cancellationToken: ct);
        if (existing != ids.Count) throw new ArgumentException($"{noun} can only be given vaults of your own.", nameof(vaultIds));
    }

    /// <summary>
    /// Inside a vault's deletion or a membership's cleanup (collab design §6.2), after the slots that went: of the API
    /// keys <paramref name="keyIds"/>, those left with no slot (they can open nothing any more) are revoked, as
    /// <see cref="Accounts.ApiKeys.RevokeAsync"/> would, name freed. Every slot counts as a vault, a member's derived
    /// one (<c>grantedVia</c>) on another shared vault as much as one on her own. Returns their ids.
    /// </summary>
    internal Task<IReadOnlyList<string>> RevokeKeysWithoutVaultsAsync(IClientSessionHandle session, IReadOnlyList<string?> keyIds, CancellationToken ct) =>
        RevokeWithoutVaultsAsync(session, KeyCredentials, keyIds, ct);

    /// <summary>
    /// As <see cref="RevokeKeysWithoutVaultsAsync"/>, for WebDAV shares: of <paramref name="shareIds"/>, those left with
    /// no slot are revoked, as <see cref="Accounts.DavShares.RevokeAsync"/> would, label freed. Returns their ids.
    /// </summary>
    internal Task<IReadOnlyList<string>> RevokeSharesWithoutVaultsAsync(IClientSessionHandle s, IReadOnlyCollection<string> shareIds, CancellationToken ct) =>
        RevokeWithoutVaultsAsync(s, ShareCredentials, [.. shareIds], ct);

    /// <summary>The ids of the WebDAV shares with a slot matching <paramref name="filter"/>, inside the caller's
    /// transaction, or outside any with no session.</summary>
    internal Task<List<string>> ShareIdsAsync(IClientSessionHandle? session, FilterDefinition<SlotDocument> filter, CancellationToken ct) =>
        CredentialIdsAsync(session, ShareCredentials, filter, ct);

    /// <summary>The ids of the credentials of <paramref name="kind"/> with a slot matching <paramref name="filter"/>.</summary>
    private async Task<List<string>> CredentialIdsAsync<TDoc>(IClientSessionHandle? session, SlotCredential<TDoc> kind, FilterDefinition<SlotDocument> filter, CancellationToken ct)
    {
        var f = Builders<SlotDocument>.Filter;
        var of = f.Eq(sl => sl.Kind, kind.SlotKind) & filter & f.Exists(new ExpressionFieldDefinition<SlotDocument>(kind.SlotId));
        var ids = session is null
            ? await Slots.DistinctAsync(kind.SlotId, of, cancellationToken: ct)
            : await Slots.DistinctAsync(session, kind.SlotId, of, cancellationToken: ct);
        return (await ids.ToListAsync(ct)).OfType<string>().ToList();
    }

    /// <summary>Of <paramref name="ids"/>, those of <paramref name="kind"/> left with no slot are revoked
    /// (<see cref="MarkRevokedAsync"/>). Every slot counts as a vault. Returns their ids.</summary>
    private async Task<IReadOnlyList<string>> RevokeWithoutVaultsAsync<TDoc>(IClientSessionHandle session, SlotCredential<TDoc> kind, IReadOnlyList<string?> ids, CancellationToken ct)
    {
        if (ids.Count == 0) return [];
        var left = (await (await Slots.DistinctAsync(session, kind.SlotId, Builders<SlotDocument>.Filter.In(kind.SlotId, ids), cancellationToken: ct)).ToListAsync(ct)).ToHashSet();
        var orphans = ids.Where(k => k is not null && !left.Contains(k)).Select(k => k!).ToList();
        if (orphans.Count == 0) return [];
        return await MarkRevokedAsync(session, kind, orphans, ct);
    }

    /// <summary>Revokes credentials of <paramref name="kind"/> whole, inside the caller's transaction: those of
    /// <paramref name="ids"/> not revoked yet are marked revoked (<see cref="MarkRevokedAsync"/>), and every slot of each
    /// of them goes, on every vault. Returns the ids it marked.</summary>
    private async Task<IReadOnlyList<string>> RevokeWholeAsync<TDoc>(IClientSessionHandle session, SlotCredential<TDoc> kind, IReadOnlyList<string> ids, CancellationToken ct)
    {
        if (ids.Count == 0) return [];
        var revoked = await MarkRevokedAsync(session, kind, ids, ct);
        var f = Builders<SlotDocument>.Filter;
        await Slots.DeleteManyAsync(session, f.Eq(sl => sl.Kind, kind.SlotKind) & f.In(kind.SlotId, ids), cancellationToken: ct);
        return revoked;
    }

    /// <summary>Those of <paramref name="ids"/> not revoked yet get <c>revokedAt</c> and lose their name's hash, so
    /// the name is free again, as the credential's own revocation does. Returns their ids.</summary>
    private async Task<IReadOnlyList<string>> MarkRevokedAsync<TDoc>(IClientSessionHandle session, SlotCredential<TDoc> kind, IReadOnlyList<string> ids, CancellationToken ct)
    {
        var docs = db.GetCollection<TDoc>(kind.Collection);
        var f = Builders<TDoc>.Filter;
        var unrevoked = await docs.Find(session, f.In(kind.Id, ids) & f.Eq(kind.RevokedAt, null)).Project(kind.Id).ToListAsync(ct);
        if (unrevoked.Count == 0) return [];
        await docs.UpdateManyAsync(
            session, f.In(kind.Id, unrevoked), Builders<TDoc>.Update.Set(kind.RevokedAt, Now).Unset(new ExpressionFieldDefinition<TDoc>(kind.NameId)), cancellationToken: ct);
        return unrevoked;
    }

    /// <summary>A credential that opens vaults through slots of its own and is revoked when they go: the slots' kind
    /// and the field holding its id, and its own collection with its id, revocation time and name hash.</summary>
    private sealed record SlotCredential<TDoc>(
        string SlotKind, Expression<Func<SlotDocument, string?>> SlotId, string Collection,
        Expression<Func<TDoc, string>> Id, Expression<Func<TDoc, DateTime?>> RevokedAt, Expression<Func<TDoc, byte[]?>> NameId);

    private static readonly SlotCredential<Accounts.ApiKeyDocument> KeyCredentials =
        new(SlotDocument.ApiKey, sl => sl.KeyId, Accounts.ApiKeys.CollectionName, k => k.Id, k => k.RevokedAt, k => k.NameId);

    private static readonly SlotCredential<Accounts.DavShareDocument> ShareCredentials =
        new(SlotDocument.Dav, sl => sl.ShareId, Accounts.DavShares.CollectionName, d => d.Id, d => d.RevokedAt, d => d.NameId);

    /// <summary>Whether the vault was deleted (or is being deleted) in this process: such a vault is never loaded,
    /// written or indexed again, whatever <see cref="UnlockedVault"/> object a caller still holds.</summary>
    public bool IsDeleted(string vaultId) => _deleted.ContainsKey(vaultId);

    /// <summary>
    /// Cancelled when the vault is deleted or a re-keying run marks it: an embedding call for it stops, rather than
    /// holding up the deletion or the run for minutes. Already cancelled while either is in force. After a run (finished
    /// or not), the next call gets a fresh token, so indexing of the vault resumes.
    /// </summary>
    internal CancellationToken InterruptToken(string vaultId)
    {
        var token = _interrupts.GetOrAdd(vaultId, _ => new CancellationTokenSource()).Token;
        // After the lookup: a deletion tombstones first and a run marks first, each cancelling second, so one of the
        // two catches it.
        return IsDeleted(vaultId) || IsRekeying(vaultId) ? new CancellationToken(canceled: true) : token;
    }

    /// <summary>Cancels the vault's interrupt token and forgets it, after the tombstone or the mark is in place.</summary>
    private void Interrupt(string vaultId)
    {
        if (_interrupts.TryRemove(vaultId, out var source)) source.Cancel();
    }

    /// <summary>Deletes an API key's slots, outside a transaction (an expired key, on its first use after expiry).</summary>
    internal Task DeleteApiKeySlotsAsync(string keyId, CancellationToken ct) => Slots.DeleteManyAsync(ApiKeySlots.Of(keyId), ct);

    /// <summary>Deletes an API key's slots, inside the caller's transaction (revoking the key).</summary>
    internal Task DeleteApiKeySlotsAsync(IClientSessionHandle session, string keyId, CancellationToken ct) =>
        Slots.DeleteManyAsync(session, ApiKeySlots.Of(keyId), cancellationToken: ct);

    /// <summary>Deletes a WebDAV share's slots, outside a transaction (an expired share, on its first use after expiry).</summary>
    internal Task DeleteDavSlotsAsync(string shareId, CancellationToken ct) => Slots.DeleteManyAsync(DavSlots.Of(shareId), ct);

    /// <summary>Deletes a WebDAV share's slots, inside the caller's transaction (revoking the share).</summary>
    internal Task DeleteDavSlotsAsync(IClientSessionHandle session, string shareId, CancellationToken ct) =>
        Slots.DeleteManyAsync(session, DavSlots.Of(shareId), cancellationToken: ct);

    /// <summary>Opens every vault <paramref name="recoveryKeyText"/> belongs to and gives <paramref name="secret"/>
    /// a slot there, if it has none. Returns those vaults' names, and whether a slot was added.</summary>
    public async Task<IReadOnlyList<(string Name, bool Added)>> RecoverAsync(string recoveryKeyText, string secret, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        if (!RecoveryKey.TryParse(recoveryKeyText, out var recoveryKey)) return [];

        var lookup = VaultCrypto.Derive(secret, LookupLabel, []);
        var names = new List<(string, bool)>();
        foreach (var slot in await Slots.Find(s => s.Kind == SlotDocument.Recovery).ToListAsync(ct))
        {
            byte[] vaultKey;
            try
            {
                vaultKey = VaultCrypto.Open(RecoveryKek(recoveryKey, slot.Vault), slot.Wrapped, SlotContext(slot.Vault, slot.Kind));
            }
            catch (CryptographicException)
            {
                continue;
            }

            var added = !await Slots.Find(Builders<SlotDocument>.Filter.Eq(s => s.Vault, slot.Vault) & Builders<SlotDocument>.Filter.Eq(s => s.Lookup, lookup)).AnyAsync(ct);
            if (added) await AddKeySlotAsync(slot.Vault, vaultKey, secret, ct);

            if (await LoadAsync(slot.Vault, vaultKey, ct) is { } vault) names.Add((vault.Shown, added));
        }

        return names;
    }

    /// <summary>
    /// Vaults without a user slot that <paramref name="secret"/> has no slot for: the dev-token vaults it can't open
    /// (after the token was changed). A user's vault was never the token's to open; counting it would make a
    /// dev-token agent think something is broken, and tell it how many vaults the users have.
    /// </summary>
    public async Task<int> CountLockedAsync(string secret, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var owned = (await Slots.Distinct(s => s.Vault, Builders<SlotDocument>.Filter.Eq(s => s.Kind, SlotDocument.User), cancellationToken: ct).ToListAsync(ct))
            .ToHashSet(StringComparer.Ordinal);
        // A closing vault (collab design §7.3) has no user slot any more either: it is its members', not the token's.
        var unowned = await Vaults.CountDocumentsAsync(Builders<VaultDocument>.Filter.Nin(v => v.Id, owned) & Builders<VaultDocument>.Filter.Eq(v => v.ClosingAt, null), cancellationToken: ct);
        var opened = (await OpenAsync(secret, ct)).Select(v => v.Id).Where(id => !owned.Contains(id)).Distinct().Count();
        return (int)(unowned - opened);
    }

    public async Task<long> CountVaultsAsync(CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        return await Vaults.CountDocumentsAsync(FilterDefinition<VaultDocument>.Empty, cancellationToken: ct);
    }

    private static readonly TimeSpan OrphanGrace = TimeSpan.FromMinutes(1);

    /// <summary>A vault used this recently is never locked: a request may still be working with it.</summary>
    public static readonly TimeSpan InUse = TimeSpan.FromMinutes(1);

    /// <summary>Per vault id, how many holds keep it from being locked (<see cref="KeepOpen"/>).</summary>
    private readonly ConcurrentDictionary<string, int> _keptOpen = new(StringComparer.Ordinal);

    /// <summary>
    /// Keeps <paramref name="vault"/> from being locked, by idle time or the memory cap, until the result is disposed:
    /// the first index of a drive's pick, which holds it as a long request would (the WebDAV drives design §5). It
    /// doesn't count as use: once let go, a vault idle meanwhile locks at the next sweep.
    /// </summary>
    public IDisposable KeepOpen(UnlockedVault vault)
    {
        _keptOpen.AddOrUpdate(vault.Id, 1, (_, n) => n + 1);
        return new OpenHold(this, vault.Id);
    }

    private sealed class OpenHold(VaultCatalog catalog, string vaultId) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) != 0) return;
            // Removed at 0 only if still 0: a hold taken meanwhile stays.
            if (catalog._keptOpen.AddOrUpdate(vaultId, 0, (_, n) => n - 1) == 0) catalog._keptOpen.TryRemove(new KeyValuePair<string, int>(vaultId, 0));
        }
    }

    private bool IsKeptOpen(string vaultId) => _keptOpen.TryGetValue(vaultId, out var n) && n > 0;

    /// <summary>
    /// Runs once a minute (<see cref="VaultSweeper"/>). Locks vaults idle for longer than the timeout, then the
    /// least recently used ones while the working sets exceed the memory cap; a vault used within
    /// <see cref="InUse"/> stays, even above the cap. Also drops trash and move records MongoDB has expired, and change
    /// times older than any cursor the version list answers, and starts <see cref="BlobSweep"/> over the vaults still
    /// unlocked (in the background; one round at a time).
    /// Keys go with the vault, not zeroed: a request still holding it must not see its key change.
    /// </summary>
    public void Sweep() => SweepUntil(CancellationToken.None);

    /// <summary><see cref="Sweep"/>, whose blob sweep stops with <paramref name="ct"/> (the server shutting down).</summary>
    public void SweepUntil(CancellationToken ct)
    {
        var o = options.Value.Vaults;
        var now = Now;
        foreach (var (id, vault) in _open)
        {
            if (now - vault.LastUsed > TimeSpan.FromMinutes(o.IdleMinutes) && now - vault.LastUsed > InUse && !IsKeptOpen(id) && _open.TryRemove(id, out _))
            {
                KumbuMetrics.VaultLocked(KumbuMetrics.LockReason.Idle);
                log.LogInformation("Locked vault {VaultId} after {Minutes} idle minutes", vault.Id, o.IdleMinutes);
            }
        }

        var cap = o.MemoryLimitMegabytes * 1024L * 1024;
        foreach (var vault in _open.Values.Where(v => now - v.LastUsed > InUse && !IsKeptOpen(v.Id)).OrderBy(v => v.LastUsed))
        {
            if (_open.Values.Sum(v => v.ApproxBytes) <= cap) break;
            if (_open.TryRemove(vault.Id, out _))
            {
                KumbuMetrics.VaultLocked(KumbuMetrics.LockReason.Memory);
                log.LogInformation("Locked vault {VaultId} to stay below the memory limit", vault.Id);
            }
        }

        foreach (var vault in _open.Values)
        {
            // Under the gate they are kept under; if a note is being indexed, next minute.
            if (vault.HasDropped && vault.IndexGate.Wait(0))
            {
                try
                {
                    vault.ForgetDropped(new DateTimeOffset(now, TimeSpan.Zero));
                }
                finally
                {
                    vault.IndexGate.Release();
                }
            }

            vault.Trash = vault.Trash.RemoveAll(t => now - t.Trashed.DeletedAt > NoteWriter.TrashRetention);
            vault.Moves = vault.Moves.RemoveAll(m => now - m.MovedAt > Kumbu.Core.Notes.Moves.Retention);
            // No cursor reaches back further than this (older ones get the full list): the change record needn't either.
            var forgotten = now - (Api.SyncApi.MaxCursorAge + Api.SyncApi.Overlap);
            // Under the gate, which writes record under, so no new time is lost; if a write holds it, next minute.
            if (vault.ChangedAt.Values.Any(t => t < forgotten) && vault.Gate.Wait(0))
            {
                try
                {
                    vault.ChangedAt = vault.ChangedAt.RemoveRange(vault.ChangedAt.Where(c => c.Value < forgotten).Select(c => c.Key));
                }
                finally
                {
                    vault.Gate.Release();
                }
            }
        }

        if (Interlocked.Exchange(ref _sweepingBlobs, 1) == 0)
        {
            var vaults = _open.Values.ToList();
            _ = Task.Run(() => SweepBlobsAsync(vaults, now, ct), CancellationToken.None);
        }
    }

    private int _sweepingBlobs;

    /// <summary>A blob sweep released blobs of the vault with this id: the storage quota counts its owner again
    /// (<see cref="Accounts.StorageQuota"/>, which the catalog can't depend on).</summary>
    internal event Action<string>? BlobsReleased;

    private async Task SweepBlobsAsync(IReadOnlyList<UnlockedVault> vaults, DateTime now, CancellationToken ct)
    {
        try
        {
            var sweep = new BlobSweep(this, log);
            foreach (var vault in vaults)
            {
                try
                {
                    if (await sweep.RunAsync(vault, now, ct) > 0) BlobsReleased?.Invoke(vault.Id);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    return;
                }
                catch (Exception e)
                {
                    log.LogError(e, "Sweeping the blobs of vault {VaultId} failed", vault.Id);
                }
            }

            try
            {
                await sweep.ReleaseChunksOfDeletedVaultsAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception e)
            {
                log.LogError(e, "Sweeping the chunks of deleted vaults failed");
            }
        }
        finally
        {
            Volatile.Write(ref _sweepingBlobs, 0);
        }
    }

    /// <summary>The instance's default embedding provider for a vault of <paramref name="owner"/> who never chose one, which an
    /// outside one only gets after her yes (<see cref="AskOwner"/>); its meta keeps no name for it. Unlocked, the page's (<see cref="Search.EmbeddingsPage.DefaultFor"/>) read as a type, read now; when the page
    /// can't be read, the one a vault unlocked then is shown under (<see cref="Unread"/>).</summary>
    public async Task<string> DefaultEmbeddingProviderAsync(string? owner, CancellationToken ct) =>
        (await NewVaultProviderAsync(owner, ct)).Provider;

    /// <summary>
    /// What a new vault of <paramref name="owner"/> runs on, as a vault that never chose (<see cref="Provider"/>), with
    /// the page's count of reads before it was read (<see cref="UnlockedVault.EmbeddingsTriedAt"/>). A page that can't be
    /// read fails no create (the seeder's runs at the start): the vault is unread, searched by words, as an unlock leaves
    /// it (<see cref="Unread"/>), and resolved once the page reads. Its meta names no provider either way, so nothing
    /// stored contradicts that later read.
    /// </summary>
    private async Task<(string Provider, string? Alias, bool Unread, long Reads)> NewVaultProviderAsync(string? owner, CancellationToken ct)
    {
        var reads = embeddings?.Reads ?? 0;
        var never = new VaultMeta("");
        try
        {
            var (provider, _, _, alias) = Provider(never, null, owner, await EmbeddingsPageAsync(ct));
            return (provider, alias, false, reads);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning("Reading the search-by-meaning settings for a new vault failed; it is searched by words until they read ({Error})", e.Message);
            var (provider, _, _, _, unread) = Unread(never, null, owner);
            return (provider, null, unread, reads);
        }
    }

    /// <summary>The page's search-by-meaning settings, read once for the caller; null while <c>.env</c> locks them (or
    /// in a catalog built without them), when <c>.env</c>'s rules apply.</summary>
    private async Task<Search.EmbeddingsPage?> EmbeddingsPageAsync(CancellationToken ct) =>
        embeddings is { Locked: false } e ? await e.PageAsync(ct) : null;

    /// <summary>
    /// The provider a vault runs on, from its meta and <paramref name="ownerKeyId"/>, the id of its owner's key now
    /// (<see cref="KeyIdOfAsync"/>); with it the key and, for a copy that is still hers, its id. A copy of a key she
    /// replaced or removed counts for nothing. A vault on BYOK while the admin no longer offers it, or without a live
    /// copy, runs on the internal model: it should never be left without semantic search because of a switch its owner
    /// didn't touch. Its meta keeps a live copy, so offering BYOK again restores it.
    /// In the Ollama mode every vault on another external provider, BYOK included, runs on Ollama: the operator provides
    /// the embeddings for everyone (ADR 0076). Its meta keeps the choice, and the copy of a key, so the vault returns to
    /// them once the mode is off.
    /// <para>
    /// Unlocked (<paramref name="page"/> not null), a vault that never chose follows the page's default for
    /// <paramref name="owner"/>, and a stored name the page reads as a provider type is that type, the stored name kept
    /// as its alias (<see cref="UnlockedVault.EmbeddingAlias"/>). Any other name is kept as it is: the providers decide
    /// whether a connection serves it, and a vault none serves is found by words, never moved to the internal model.
    /// BYOK follows the rule above with the page's own keys.
    /// </para>
    /// </summary>
    private (string Provider, string? Key, string? KeyId, string? Alias) Provider(VaultMeta meta, string? ownerKeyId, string? owner, Search.EmbeddingsPage? page)
    {
        var keyId = meta.EmbeddingsKey is not null && meta.EmbeddingsKeyId is { } id && id == ownerKeyId ? id : null;
        if (page is null)
        {
            var provider = meta.Embeddings ?? options.Value.Embeddings.EffectiveDefault;
            if (options.Value.Embeddings.Ollama.On && provider is not (Search.EmbeddingProviders.Internal or OllamaOptions.Name))
            {
                return (OllamaOptions.Name, null, keyId, null);
            }

            if (provider != Search.Byok.Provider) return (provider, null, null, null);
            return options.Value.Embeddings.ByokOffered && keyId is not null ? (provider, meta.EmbeddingsKey, keyId, null) : (Search.EmbeddingProviders.Internal, null, keyId, null);
        }

        var stored = meta.Embeddings ?? page.DefaultFor(owner);
        var name = page.Name(stored);
        if (name != Search.Byok.Provider) return (name, null, null, name == stored ? null : stored);
        return page.OwnKeys && keyId is not null ? (name, meta.EmbeddingsKey, keyId, null) : (Search.EmbeddingProviders.Internal, null, keyId, null);
    }

    /// <summary>
    /// Holds a vault whose owner never chose back from an outside default until she says yes (ADR 0228): it goes on the
    /// internal model, and <see cref="UnlockedVault.EmbeddingOffer"/> names what she is asked about. One that holds vectors of
    /// that provider was sent there before anybody asked; it stays, as moving it would embed it all anew and make nothing
    /// unsent. The admin's own Ollama is no outside provider, and a vault without an owner has nobody to ask.
    /// </summary>
    private void AskOwner(UnlockedVault vault, bool chosen)
    {
        vault.EmbeddingOffer = null;
        if (chosen || vault.Owner is null || vault.EmbeddingsUnread || !IsOutside(vault.EmbeddingProvider)) return;
        vault.EmbeddingOffer = vault.EmbeddingProvider;
        // As its driver names its model (OpenAiCompatibleDriver.ModelKey).
        var model = $"{vault.EmbeddingAlias ?? vault.EmbeddingProvider}:";
        if (vault.Embeddings.Values.Any(e => e.Model.StartsWith(model, StringComparison.Ordinal))) return;
        (vault.EmbeddingProvider, vault.EmbeddingAlias) = (Search.EmbeddingProviders.Internal, null);
    }

    private bool IsOutside(string provider) =>
        provider != Search.EmbeddingProviders.Internal
        && (embeddings is { Locked: false } ? Providers.ProviderTypes.Find(provider) is not { Endpoint: true } : !options.Value.Embeddings.Ollama.On);

    /// <summary>
    /// The page couldn't be read at an unlock (the database away): the vault is searched by words for now, its vectors
    /// kept and nothing embedded anew, rather than resolved against a page not read (which would put a vault that never
    /// chose on the internal model) or failing the unlock. Only a choice of the internal model needs no page. The copy
    /// of an own key keeps its id, so that it isn't taken for dead; the next unlock resolves the vault
    /// (<see cref="ResolveUnreadAsync"/>). A vault that never chose is shown under the default of the page last read,
    /// where one was.
    /// </summary>
    private (string Provider, string? Key, string? KeyId, string? Alias, bool Unread) Unread(VaultMeta meta, string? ownerKeyId, string? owner)
    {
        var keyId = meta.EmbeddingsKey is not null && meta.EmbeddingsKeyId is { } id && id == ownerKeyId ? id : null;
        if (meta.Embeddings == Search.EmbeddingProviders.Internal) return (Search.EmbeddingProviders.Internal, null, keyId, null, false);
        var shown = meta.Embeddings ?? (embeddings is { Reads: > 0, Current: var last } ? last.Name(last.DefaultFor(owner)) : Search.EmbeddingProviders.Internal);
        return (shown, null, keyId, null, true);
    }

    /// <summary>What a vault runs on, from its meta and the page read now; when the page can't be read, <see cref="Unread"/>.</summary>
    private async Task<(string Provider, string? Key, string? KeyId, string? Alias, bool Unread)> ProviderAtUnlockAsync(
        string vaultId, VaultMeta meta, string? owner, CancellationToken ct)
    {
        var ownerKeyId = meta.EmbeddingsKey is null ? null : await KeyIdOfAsync(owner, ct);
        Search.EmbeddingsPage? page;
        try
        {
            page = await EmbeddingsPageAsync(ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning("Reading the search-by-meaning settings for vault {VaultId} failed; it is searched by words until its next unlock ({Error})", vaultId, e.Message);
            return Unread(meta, ownerKeyId, owner);
        }

        var (provider, key, keyId, alias) = Provider(meta, ownerKeyId, owner, page);
        return (provider, key, keyId, alias, false);
    }

    /// <summary>
    /// Resolves a vault held whose settings weren't read at its unlock (<see cref="Unread"/>), once the page has been read
    /// since (<see cref="Search.EmbeddingsAccess.Reads"/>): at its next unlock, or when the page changes (the search index
    /// asks then). Its stored meta and the page are read, and the index catches it up. Nothing here fails an unlock: should
    /// the database still be away, the vault stays as it is, searched by words.
    /// </summary>
    internal async Task ResolveUnreadAsync(UnlockedVault vault, CancellationToken ct)
    {
        await EnterLoadingAsync(vault.Id, ct);
        try
        {
            if (ReferenceEquals(Current(vault.Id), vault)) await TryResolveUnreadAsync(vault, ct);
        }
        finally
        {
            _loading.Release();
        }
    }

    /// <summary>As <see cref="ResolveUnreadAsync"/>, under <c>_loading</c>.</summary>
    private async Task TryResolveUnreadAsync(UnlockedVault vault, CancellationToken ct)
    {
        if (!vault.EmbeddingsUnread || embeddings is null || embeddings.Reads == vault.EmbeddingsTriedAt) return;
        var reads = embeddings.Reads;
        try
        {
            var doc = await Vaults.Find(v => v.Id == vault.Id).FirstOrDefaultAsync(ct);
            if (doc is null || doc.RekeyStartedAt is not null) return;
            var meta = OpenStoredMeta(vault, doc.Meta);
            var (provider, key, keyId, alias, unread) = await ProviderAtUnlockAsync(vault.Id, meta, vault.Owner, ct);
            if (unread)
            {
                vault.EmbeddingsTriedAt = reads;
                return;
            }

            (vault.EmbeddingProvider, vault.EmbeddingKey, vault.EmbeddingKeyId, vault.EmbeddingAlias, vault.EmbeddingsUnread) = (provider, key, keyId, alias, false);
            AskOwner(vault, meta.Embeddings is not null);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            vault.EmbeddingsTriedAt = reads;
            log.LogWarning("Resolving the search-by-meaning settings of vault {VaultId} failed; it stays searched by words ({Error})", vault.Id, e.Message);
            return;
        }

        Unlocked?.Invoke(vault);
    }

    /// <summary>The id of the key of <paramref name="owner"/> (<see cref="Accounts.UserDocument.EmbeddingsKeyId"/>), read
    /// without her user key; null if she has none. Asked only for a meta that holds a copy.</summary>
    private async Task<string?> KeyIdOfAsync(string? owner, CancellationToken ct) =>
        owner is null ? null : await Users.Find(u => u.Id == owner).Project(u => u.EmbeddingsKeyId).FirstOrDefaultAsync(ct);

    /// <summary>The id of the vault's owner, from her slot; null for a vault without one, the dev token's.</summary>
    private async Task<string?> OwnerOfAsync(string vaultId, CancellationToken ct)
    {
        var f = Builders<SlotDocument>.Filter;
        return await Slots.Find(f.Eq(s => s.Kind, SlotDocument.User) & f.Eq(s => s.Vault, vaultId) & f.Exists(s => s.Owner)).Project(s => s.Owner).FirstOrDefaultAsync(ct);
    }

    /// <summary>
    /// Points the vault at another embedding provider: the stored meta is sealed again with the choice, conditional on
    /// the bytes read (<see cref="VaultBusyException"/> if another writer came between, or it doesn't open), then the
    /// working set follows. The search index re-embeds the vault afterwards (<see cref="Search.SearchIndex.CatchUp"/>).
    /// </summary>
    internal async Task SetEmbeddingProviderAsync(UnlockedVault vault, string provider, CancellationToken ct) =>
        await SetEmbeddingProviderAsync(vault, provider, null, null, ct);

    /// <summary>As above, with the owner's own key and its id for <see cref="Search.Byok.Provider"/>; any other provider
    /// takes none, and the copy in the meta goes.</summary>
    internal async Task SetEmbeddingProviderAsync(UnlockedVault vault, string provider, string? key, string? keyId, CancellationToken ct)
    {
        var byok = provider == Search.Byok.Provider;
        await ChangeEmbeddingsAsync(vault, meta => meta with { Embeddings = provider, EmbeddingsKey = byok ? key : null, EmbeddingsKeyId = byok ? keyId : null }, ct);
    }

    /// <summary>
    /// The owner's list of the properties searched by meaning (ADR 0054), sealed in the meta as the provider is; the
    /// default list is stored as none. The search index embeds what the list adds afterwards (<see cref="Search.SearchIndex.CatchUp"/>).
    /// </summary>
    internal Task SetSemanticAsync(UnlockedVault vault, IReadOnlyList<string> semantic, CancellationToken ct) =>
        ChangeEmbeddingsAsync(
            vault,
            meta => meta with { Semantic = semantic.SequenceEqual(Kumbu.Core.Search.PropertyTexts.Defaults, StringComparer.Ordinal) ? null : [.. semantic] },
            ct);

    /// <summary>The owner's mark Not for AI (ADR 0144), sealed in the meta as the provider is; no mark is stored as none.</summary>
    internal Task SetNotForAiAsync(UnlockedVault vault, bool notForAi, CancellationToken ct) =>
        ChangeEmbeddingsAsync(vault, meta => (meta.NotForAi == true) == notForAi ? null : meta with { NotForAi = notForAi ? true : null }, ct);

    internal Task SetAdultAsync(UnlockedVault vault, bool adult, CancellationToken ct) =>
        ChangeEmbeddingsAsync(vault, meta => (meta.Adult == true) == adult ? null : meta with { Adult = adult ? true : null }, ct);

    /// <summary>The owner's limit on AI actions (ADR 0214), sealed in the meta as the provider is; null is none.
    /// <paramref name="change"/> gets the stored one and may throw where that isn't the one she meant to replace.</summary>
    internal Task SetAiPolicyAsync(UnlockedVault vault, Func<Ai.AiPolicy?, Ai.AiPolicy?> change, CancellationToken ct) =>
        ChangeEmbeddingsAsync(vault, meta => meta with { AiPolicy = change(meta.AiPolicy) }, ct);

    /// <summary>The caller's read-only mark on the vault (ADR 0147), sealed in the meta as the provider is: the owner's
    /// (<paramref name="membership"/> null) or a member's own, by her membership id.</summary>
    internal Task SetReadOnlyAsync(UnlockedVault vault, string? membership, bool readOnly, CancellationToken ct) =>
        ChangeEmbeddingsAsync(
            vault,
            meta =>
            {
                var before = Payload.Protection(meta.ReadOnly, meta.ReadOnlyBy) ?? Kumbu.Core.Notes.Protection.None;
                if (before.SeenBy(membership).Mine == readOnly) return null;
                var after = before.With(membership, readOnly);
                return meta with { ReadOnly = Payload.ReadOnly(after), ReadOnlyBy = Payload.ReadOnlyBy(after) };
            },
            ct);

    /// <summary>
    /// Takes the vault off its owner's own key, decided from the stored meta rather than the working set, which shows
    /// internal while BYOK is switched off: a choice of TensorX and any copy of the key go, and the vault is on internal.
    /// Nothing is written for a meta that has neither.
    /// </summary>
    internal Task LeaveByokAsync(UnlockedVault vault, CancellationToken ct) =>
        ChangeEmbeddingsAsync(
            vault,
            meta => meta.Embeddings == Search.Byok.Provider || meta.EmbeddingsKey is not null
                ? meta with { Embeddings = Search.EmbeddingProviders.Internal, EmbeddingsKey = null, EmbeddingsKeyId = null }
                : null,
            ct);

    /// <summary>A vault marked discreet while the page decides, whose text stays on this server: the internal model, stored as
    /// its choice, and no copy of an own key.</summary>
    internal Task KeepOnServerAsync(UnlockedVault vault, CancellationToken ct) =>
        ChangeEmbeddingsAsync(
            vault,
            meta => meta.Embeddings == Search.EmbeddingProviders.Internal && meta.EmbeddingsKey is null
                ? null
                : meta with { Embeddings = Search.EmbeddingProviders.Internal, EmbeddingsKey = null, EmbeddingsKeyId = null },
            ct);

    /// <summary>A vault its owner's session finds discreet while the page decides: stored as on the internal model, once per
    /// unlocked vault, so that a caller who doesn't know it is discreet (an agent, a device, a member, after a restart)
    /// finds it there too. One that can't be written now is tried again at her next request.</summary>
    internal async Task KeepDiscreetOnServerAsync(UnlockedVault vault, CancellationToken ct)
    {
        if (embeddings is not { Locked: false } || vault.KeptOnServer) return;
        try
        {
            await KeepOnServerAsync(vault, ct);
            vault.KeptOnServer = true;
        }
        catch (Exception e) when (e is VaultBusyException or VaultDeletedException)
        {
            log.LogInformation("Discreet vault {VaultId} not yet stored on the internal model: {Reason}", vault.Id, e.Message);
        }
    }

    /// <summary>
    /// Follows a change of the owner's key in a vault whose copy is of her previous key (BYOK spec, Replace and Remove):
    /// the copy becomes <paramref name="key"/> under <paramref name="keyId"/>, or, with null, goes (<see cref="LeaveByokAsync"/>).
    /// A vault whose meta can't be written now (being re-encrypted, busy, gone) isn't waited for: its copy carries an id
    /// that is no longer her key's, so it is dead already and goes at the next unlock; the working set leaves TensorX
    /// at once. True if the vault ran on TensorX before and doesn't now.
    /// </summary>
    internal async Task<bool> FollowEmbeddingKeyAsync(UnlockedVault vault, string? key, string? keyId, CancellationToken ct)
    {
        var before = vault.EmbeddingProvider;
        try
        {
            if (key is null) await LeaveByokAsync(vault, ct);
            else await SetEmbeddingProviderAsync(vault, Search.Byok.Provider, key, keyId, ct);
        }
        catch (Exception e) when (e is VaultBusyException or VaultDeletedException)
        {
            (vault.EmbeddingProvider, vault.EmbeddingKey, vault.EmbeddingKeyId) = (Search.EmbeddingProviders.Internal, null, null);
        }

        return before == Search.Byok.Provider && vault.EmbeddingProvider != Search.Byok.Provider;
    }

    /// <summary>
    /// The owner's key leaves each of <paramref name="vaultIds"/> this process holds, her account being deleted: the copy
    /// and the choice go from the stored meta (a vault not held loses its copy at its next unlock, the key's owner being
    /// gone), and the keys they held are answered, for <see cref="Search.ByokDrivers.Drop"/>.
    /// </summary>
    internal async Task<IReadOnlyList<string>> LeaveOwnersKeyAsync(IEnumerable<string> vaultIds, CancellationToken ct)
    {
        var keys = new List<string>();
        foreach (var vault in vaultIds.Select(Current).OfType<UnlockedVault>())
        {
            if (vault.EmbeddingKey is { } key) keys.Add(key);
            await FollowEmbeddingKeyAsync(vault, null, null, ct);
        }

        return keys;
    }

    /// <summary>The stored meta sealed again as <paramref name="change"/> has it (null: left as it is), under the vault's
    /// gate and conditional on the bytes read; then the working set follows.</summary>
    private async Task ChangeEmbeddingsAsync(UnlockedVault vault, Func<VaultMeta, VaultMeta?> change, CancellationToken ct)
    {
        CheckWritable(vault);
        // Read before the gate, once: the provider the changed meta runs on is resolved against it.
        var page = await EmbeddingsPageAsync(ct);
        await vault.Gate.WaitAsync(ct);
        var gateHeld = true;
        try
        {
            // Deleted since the request read it (here, or in another process: then only its document is gone), or
            // re-keyed meanwhile.
            CheckWritable(vault);
            var doc = await Vaults.Find(v => v.Id == vault.Id).FirstOrDefaultAsync(ct) ?? throw new VaultDeletedException();
            // The stored meta, not this object's: it may be older than a rename, and sealing from it would lose the name.
            var meta = OpenStoredMeta(vault, doc.Meta);
            if (change(meta) is not { } changed) return;
            if (MetaFaultAt is { } fault) await fault("before-provider-write");
            var f = Builders<VaultDocument>.Filter;
            UpdateResult result;
            try
            {
                result = await Vaults.UpdateOneAsync(
                    f.Eq(v => v.Id, vault.Id) & f.Eq(v => v.Meta, doc.Meta),
                    Builders<VaultDocument>.Update.Set(v => v.Meta, vault.SealMeta(changed)),
                    cancellationToken: ct);
                if (MetaFaultAt is { } lost) await lost("after-provider-write");
            }
            catch (Exception)
            {
                // It may have landed all the same: read the vault again rather than go on by an older mark or limit, as after a rename.
                gateHeld = false;
                await UnderLoadingAsync(vault, () =>
                {
                    if (_open.TryGetValue(vault.Id, out var unknown)) Forget(unknown, new InvalidOperationException("The outcome of a change of the vault's settings isn't known."));
                });
                throw;
            }

            if (result.MatchedCount == 0) throw VaultBusyException.Just();
            // As at unlock, so that a vault the Ollama mode or a switched-off BYOK sets aside isn't put back on its
            // stored choice by a change of something else. The copy's id is taken as her key's, as before: this
            // doesn't ask her account, so a copy that died meanwhile goes at the next unlock.
            (vault.EmbeddingProvider, vault.EmbeddingKey, vault.EmbeddingKeyId, vault.EmbeddingAlias) = Provider(changed, changed.EmbeddingsKeyId, vault.Owner, page);
            vault.EmbeddingsUnread = false;
            AskOwner(vault, changed.Embeddings is not null);
            vault.DisplayName = meta.DisplayName;
            vault.Semantic = changed.Semantic ?? Kumbu.Core.Search.PropertyTexts.Defaults;
            vault.NotForAi = changed.NotForAi == true;
            vault.Adult = changed.Adult == true;
            vault.AiPolicy = changed.AiPolicy;
            vault.Protection = Payload.Protection(changed.ReadOnly, changed.ReadOnlyBy);
            // As after a rename: a request may hold an older object, and the current one, read before the write, would go
            // on by the older marks and limit. By _open, not Current(): that is null while a re-encryption or a deletion waits,
            // which may yet give up and leave the vault as it is.
            gateHeld = false;
            await UnderLoadingAsync(vault, () =>
            {
                if (_open.TryGetValue(vault.Id, out var current) && !ReferenceEquals(current, vault)) Forget(current, new InvalidOperationException("Its settings were changed through an older copy."));
            });
        }
        finally
        {
            if (gateHeld) vault.Gate.Release();
        }
    }

    /// <summary>For tests, as <see cref="RekeyFaultAt"/>: a point between reading a vault's meta and writing it.</summary>
    internal Func<string, Task>? MetaFaultAt { get; set; }

    /// <summary>
    /// The owner renames her vault (rename spec §1.4): in one transaction her user slot's <c>nameId</c>, whose unique index
    /// refuses a name she already uses (<see cref="VaultNameTakenException"/>), and the meta's <c>DisplayName</c>. The stored
    /// name stays, in every path. Back to the stored name, the display name goes. Under the vault's gate, as a provider
    /// change is. <see cref="VaultBusyException"/> while the vault is re-keyed, <see cref="ArgumentException"/> if she has
    /// no user slot on it.
    /// </summary>
    internal async Task RenameVaultAsync(string userId, byte[] userKey, UnlockedVault vault, string newName, CancellationToken ct)
    {
        if (vault.Kind == VaultKinds.Skills) throw new InvalidOperationException("The vault Skills keeps its name.");
        await EnsureReadyAsync(ct);
        await RequireNoneRekeyingAsync([vault.Id], ct);
        CheckWritable(vault);
        await vault.Gate.WaitAsync(ct);
        var gateHeld = true;
        try
        {
            CheckWritable(vault);
            var f = Builders<SlotDocument>.Filter;
            string? display = null;
            using var session = await StartSessionAsync(ct);
            try
            {
                await session.RunTransactionAsync(
                    async (s, token) =>
                    {
                        var slot = await Slots.Find(s, f.Eq(x => x.Kind, SlotDocument.User) & f.Eq(x => x.Vault, vault.Id) & f.Eq(x => x.Lookup, UserLookup(userKey, userId))).FirstOrDefaultAsync(token)
                            ?? throw new ArgumentException("You have no such vault.", nameof(vault));
                        var doc = await Vaults.Find(s, v => v.Id == vault.Id).FirstOrDefaultAsync(token) ?? throw new VaultDeletedException();
                        if (doc.RekeyStartedAt is not null) throw VaultBusyException.Being();
                        // The stored meta, not this object's idea of it: a vault that follows the admin's default provider goes on following it.
                        var meta = OpenStoredMeta(vault, doc.Meta);
                        display = string.Equals(newName, meta.Name, StringComparison.Ordinal) ? null : newName;
                        if (MetaFaultAt is { } fault) await fault("inside-rename");
                        try
                        {
                            var named = await Slots.UpdateOneAsync(
                                s, f.Eq(x => x.Id, slot.Id) & f.Eq(x => x.Wrapped, slot.Wrapped),
                                Builders<SlotDocument>.Update.Set(x => x.NameId, VaultCrypto.Mac(VaultCrypto.Derive(userKey, VaultNameLabel, []), NormaliseVaultName(newName))),
                                cancellationToken: token);
                            // A guard: a write since the snapshot is a write conflict, and the transaction is retried.
                            if (named.MatchedCount == 0) throw VaultBusyException.Just();
                        }
                        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
                        {
                            throw new VaultNameTakenException(newName);
                        }

                        var v = Builders<VaultDocument>.Filter;
                        var updated = await Vaults.UpdateOneAsync(
                            s, v.Eq(x => x.Id, vault.Id) & v.Eq(x => x.Meta, doc.Meta), Builders<VaultDocument>.Update.Set(x => x.Meta, vault.SealMeta(meta with { DisplayName = display })),
                            cancellationToken: token);
                        // A guard, as above.
                        if (updated.MatchedCount == 0) throw VaultBusyException.Just();
                        await VaultEvents.RecordAsync(db, s, vault.Id, VaultEvents.VaultRenamed, null, Now, null, token);
                        return true;
                    },
                    cancellationToken: ct);
                // An answer lost after the commit, which a fault inside the transaction can't stand for.
                if (MetaFaultAt is { } lost) await lost("after-rename-commit");
            }
            catch (Exception e) when (e is not (VaultNameTakenException or VaultBusyException or VaultDeletedException) && e.GetType() != typeof(ArgumentException))
            {
                // Failed or cancelled, the commit may have landed all the same: read the vault again rather than guess. A
                // reason of its own, as Forget logs it and this one's message could hold the name.
                gateHeld = false;
                await UnderLoadingAsync(vault, () =>
                {
                    if (Loaded(vault.Id) is { } unknown) Forget(unknown, new InvalidOperationException("The outcome of a rename isn't known."));
                });
                throw;
            }

            vault.DisplayName = display;
            vault.ForgetRebased();
            // A load that read the meta before the commit has published by the time _loading is ours. A request may hold an
            // older object: the current one must not lose the name either.
            gateHeld = false;
            await UnderLoadingAsync(vault, () =>
            {
                if (Loaded(vault.Id) is { } current)
                {
                    current.DisplayName = display;
                    current.ForgetRebased();
                }
            });
        }
        finally
        {
            if (gateHeld) vault.Gate.Release();
        }
    }

    /// <summary><paramref name="action"/> under <c>_loading</c>, after a change of the meta under the vault's gate, which goes here.</summary>
    private async Task UnderLoadingAsync(UnlockedVault vault, Action action)
    {
        // Queued before the gate goes, which keeps the changes in order; not waited for under it. A deletion holds _loading
        // across its transaction and a load across its reads, and this vault's writers, who never need it, would wait on
        // the gate meanwhile. Plain _loading, not EnterLoadingAsync: a run of this vault needs the gate, which goes only
        // once this wait is queued, and takes the object out of _open under _loading, so after the action.
        var loading = _loading.WaitAsync(CancellationToken.None);
        vault.Gate.Release();
        await loading;
        try
        {
            action();
        }
        finally
        {
            _loading.Release();
        }
    }

    /// <summary>A stored meta as <paramref name="vault"/> opens it. One that doesn't was re-keyed by another process since.</summary>
    private static VaultMeta OpenStoredMeta(UnlockedVault vault, byte[] blob)
    {
        try
        {
            return vault.OpenMeta(blob);
        }
        catch (CryptographicException)
        {
            throw VaultBusyException.Just();
        }
    }

    /// <summary>How many vaults are unlocked now.</summary>
    public int UnlockedCount => _open.Count;

    /// <summary>The unlocked vaults that may be written and indexed now (<see cref="MayIndex"/>).</summary>
    internal IReadOnlyList<UnlockedVault> UnlockedVaults => [.. _open.Values.Where(MayIndex)];

    /// <summary>
    /// A blob's bytes, read from MongoDB and opened; null if the vault doesn't hold it, <see cref="VaultUnavailableException"/>
    /// if it doesn't open (changed or damaged outside Kumbu²). The read and the decryption take one of the server's
    /// <see cref="FileReads"/> slots, waiting for one if all are taken; the slot goes back before the bytes are returned.
    /// Whole bytes are for files up to 15 MB, which is what its callers are sized for: a larger file's head is checked,
    /// then refused with <see cref="Kumbu.Core.Attachments.TooLargeToReadException"/> (files spec, decision 12).
    /// </summary>
    internal async Task<byte[]?> ReadBlobAsync(UnlockedVault vault, byte[] blobId, CancellationToken ct)
    {
        await FileReads.WaitAsync(ct);
        try
        {
            var doc = await FindBlobAsync(vault, blobId, ct);
            if (doc?.Chunks is not null)
            {
                vault.OpenLargeBlobHead(doc);
                throw new Kumbu.Core.Attachments.TooLargeToReadException();
            }

            return doc is null ? null : vault.OpenBlob(doc);
        }
        catch (Exception e) when (e is CryptographicException or InvalidDataException or JsonException)
        {
            throw Damaged();
        }
        finally
        {
            FileReads.Release();
        }
    }

    /// <summary>
    /// A blob's bytes as a stream; null if the vault doesn't hold it, <see cref="VaultUnavailableException"/> if it doesn't
    /// open. Up to 15 MB, as <see cref="ReadBlobAsync"/> reads them; a larger file's head is opened and its chunks
    /// counted here, and the chunks are read one at a time as the stream is (<see cref="LargeBlobStream"/>), each under a
    /// slot of its own: a file cut off or added to fails here, before its first byte.
    /// </summary>
    internal async Task<Stream?> OpenBlobAsync(UnlockedVault vault, byte[] blobId, CancellationToken ct)
    {
        await FileReads.WaitAsync(ct);
        try
        {
            if (await FindBlobAsync(vault, blobId, ct) is not { } doc) return null;
            if (doc.Chunks is null) return new MemoryStream(vault.OpenBlob(doc), writable: false);
            var head = vault.OpenLargeBlobHead(doc);
            var c = Builders<BlobChunkDocument>.Filter;
            if (await BlobChunks.CountDocumentsAsync(c.Eq(d => d.Vault, vault.Id) & c.Eq(d => d.Head, doc.Id), cancellationToken: ct) != head.Chunks)
            {
                throw new InvalidDataException($"Large blob {doc.Id} does not have its {head.Chunks} chunks");
            }

            return new LargeBlobStream(this, vault, doc.Id, head);
        }
        catch (Exception e) when (e is CryptographicException or InvalidDataException or JsonException)
        {
            throw Damaged();
        }
        finally
        {
            FileReads.Release();
        }
    }

    private Task<BlobDocument?> FindBlobAsync(UnlockedVault vault, byte[] blobId, CancellationToken ct) =>
        Blobs.Find(Builders<BlobDocument>.Filter.Eq(d => d.Vault, vault.Id) & Builders<BlobDocument>.Filter.Eq(d => d.BlobId, blobId)).FirstOrDefaultAsync(ct)!;

    /// <summary>What a blob, or a chunk of one, that doesn't open is.</summary>
    internal static VaultUnavailableException Damaged() =>
        new("an attachment's content doesn't open: it was changed or damaged outside Kumbu²");

    /// <summary>For tests: how many vaults are unlocked now.</summary>
    public int OpenCount => UnlockedCount;

    /// <summary>For tests: whether the working set holds this vault.</summary>
    internal bool IsInWorkingSet(string vaultId) => _open.ContainsKey(vaultId);

    /// <summary>Reads one note again after a compare-and-swap failed: someone else wrote it.</summary>
    /// <summary>Takes <paramref name="vault"/> out of the working set (if it is still the one there) after it failed to follow
    /// a committed write: the next request loads the vault again.</summary>
    internal void Forget(UnlockedVault vault, Exception reason)
    {
        if (_open.TryRemove(KeyValuePair.Create(vault.Id, vault))) log.LogWarning(reason, "Vault {VaultId} is read again: it couldn't follow a write made through an older copy", vault.Id);
    }

    /// <summary>For tests: runs at the start of <see cref="RefreshAsync"/>, to make it fail.</summary>
    internal Func<Task>? RefreshFaultAt { get; set; }

    internal async Task RefreshAsync(UnlockedVault vault, VaultPath path, CancellationToken ct)
    {
        if (RefreshFaultAt is { } fault) await fault();
        var pathId = vault.PathId(path);
        var key = Convert.ToBase64String(pathId);
        if (path.IsAttachment)
        {
            var record = await Attachments.Find(Builders<SealedDocument>.Filter.Eq(d => d.Vault, vault.Id) & Builders<SealedDocument>.Filter.Eq(d => d.PathId, pathId)).FirstOrDefaultAsync(ct);
            if (record is null)
            {
                vault.Attachments = vault.Attachments.Remove(path);
                vault.DamagedPathIds = vault.DamagedPathIds.Remove(key);
                vault.DamagedAttachmentIds = vault.DamagedAttachmentIds.Remove(key);
            }
            else if (TryOpen(vault, () => vault.OpenAttachment(record), record) is { } attachment)
            {
                vault.Attachments = vault.Attachments.SetItem(path, (record.Id, attachment));
                vault.DamagedPathIds = vault.DamagedPathIds.Remove(key);
                vault.DamagedAttachmentIds = vault.DamagedAttachmentIds.Remove(key);
            }
            else
            {
                vault.Attachments = vault.Attachments.Remove(path);
                vault.DamagedPathIds = vault.DamagedPathIds.Add(key);
                vault.DamagedAttachmentIds = vault.DamagedAttachmentIds.Add(key);
            }

            return;
        }

        var doc = await Notes.Find(Builders<SealedDocument>.Filter.Eq(d => d.Vault, vault.Id) & Builders<SealedDocument>.Filter.Eq(d => d.PathId, pathId)).FirstOrDefaultAsync(ct);
        if (doc is null)
        {
            vault.Notes = vault.Notes.Remove(path);
            vault.DamagedPathIds = vault.DamagedPathIds.Remove(key);
        }
        else if (TryOpen(vault, () => vault.OpenNote(doc), doc) is { } note)
        {
            vault.Notes = vault.Notes.SetItem(path, (doc.Id, note));
            vault.DamagedPathIds = vault.DamagedPathIds.Remove(key);
        }
        else
        {
            vault.Notes = vault.Notes.Remove(path);
            vault.DamagedPathIds = vault.DamagedPathIds.Add(key);
        }
    }

    /// <summary>
    /// Takes <c>_loading</c> once the vault isn't in transition (<see cref="_transitions"/>): waits with <c>_loading</c>
    /// free, so holders never wait for a gate, nor for a transition, whose end needs <c>_loading</c>.
    /// </summary>
    private async Task EnterLoadingAsync(string vaultId, CancellationToken ct)
    {
        while (true)
        {
            await _loading.WaitAsync(ct);
            if (!_transitions.TryGetValue(vaultId, out var transition)) return;
            _loading.Release();
            await transition.Task.WaitAsync(ct);
        }
    }

    /// <summary>For tests, as <see cref="RekeyFaultAt"/>: a point in a load between reading the vault's meta and its
    /// documents, with the vault's id.</summary>
    internal Func<string, Task>? LoadBetweenReads { get; set; }

    private async Task<UnlockedVault?> LoadAsync(string id, byte[] vaultKey, CancellationToken ct, bool openOnly = false)
    {
        await EnterLoadingAsync(id, ct);
        try
        {
            if (IsDeleted(id)) return null;
            if (_open.TryGetValue(id, out var cached))
            {
                if (CryptographicOperations.FixedTimeEquals(cached.KeyId, VaultCrypto.Derive(vaultKey, "kumbu/v1/key-id", [])))
                {
                    await TryResolveUnreadAsync(cached, ct);
                    return cached;
                }

                // A key held from before a re-keying here (a request that opened its slot just before the finish, say).
                if (WasRekeyed(id)) throw VaultBusyException.Just();
                return null;
            }

            var doc = await Vaults.Find(v => v.Id == id).FirstOrDefaultAsync(ct);
            if (doc is null || (openOnly && doc.RekeyStartedAt is null)) return null;
            VaultMeta meta;
            try
            {
                meta = JsonSerializer.Deserialize<VaultMeta>(VaultCrypto.Open(VaultCrypto.Derive(vaultKey, "kumbu/v1/content", []), doc.Meta, $"vault:{id}"))!;
            }
            catch (CryptographicException) when (WasRekeyed(id))
            {
                throw VaultBusyException.Just();
            }

            // Never chosen: the instance's default, so the vault follows it when the admin changes it.
            // The owner too: the search index serves owners in turn.
            var owner = await OwnerOfAsync(id, ct);
            // Unlocked, the page is read now, not taken from a snapshot that may not have been loaded yet: a vault that
            // never chose would otherwise go to the internal model for that alone.
            var reads = embeddings?.Reads ?? 0;
            var (provider, key, keyId, alias, unread) = await ProviderAtUnlockAsync(id, meta, owner, ct);

            // In its two-key period: named, so that it isn't reported missing or created again, and nothing else.
            // Never in the working set, never with a current key id, never announced to the search index.
            // Under its display name too: beside a new vault of the stored name, the stored one would name two vaults.
            if (doc.RekeyStartedAt is not null) return new UnlockedVault(id, meta.Name, vaultKey, Now, LocksFor(id)) { Pending = true, Owner = owner, EmbeddingProvider = provider, EmbeddingKey = key, EmbeddingKeyId = keyId, EmbeddingAlias = alias, EmbeddingsUnread = unread, EmbeddingsTriedAt = reads, DisplayName = meta.DisplayName, Kind = doc.Kind, Semantic = meta.Semantic ?? Kumbu.Core.Search.PropertyTexts.Defaults, Protection = Payload.Protection(meta.ReadOnly, meta.ReadOnlyBy), NotForAi = meta.NotForAi == true, Adult = meta.Adult == true, AiPolicy = meta.AiPolicy };

            var vault = new UnlockedVault(id, meta.Name, vaultKey, Now, LocksFor(id)) { Owner = owner, EmbeddingProvider = provider, EmbeddingKey = key, EmbeddingKeyId = keyId, EmbeddingAlias = alias, EmbeddingsUnread = unread, EmbeddingsTriedAt = reads, DisplayName = meta.DisplayName, Kind = doc.Kind, Semantic = meta.Semantic ?? Kumbu.Core.Search.PropertyTexts.Defaults, Protection = Payload.Protection(meta.ReadOnly, meta.ReadOnlyBy), NotForAi = meta.NotForAi == true, Adult = meta.Adult == true, AiPolicy = meta.AiPolicy };
            // A dead copy (of a key the owner replaced or removed meanwhile) goes now; should another writer come
            // between, the next unlock tries again. It counts for nothing either way.
            if (meta.EmbeddingsKey is not null && keyId is null)
            {
                var dead = meta.Embeddings == Search.Byok.Provider ? meta with { Embeddings = Search.EmbeddingProviders.Internal } : meta;
                await Vaults.UpdateOneAsync(
                    Builders<VaultDocument>.Filter.Eq(v => v.Id, id) & Builders<VaultDocument>.Filter.Eq(v => v.Meta, doc.Meta),
                    Builders<VaultDocument>.Update.Set(v => v.Meta, vault.SealMeta(dead with { EmbeddingsKey = null, EmbeddingsKeyId = null })),
                    cancellationToken: ct);
            }

            if (LoadBetweenReads is { } between) await between(id);
            var notes = ImmutableDictionary.CreateBuilder<VaultPath, (MongoDB.Bson.ObjectId, StoredNote)>();
            var damaged = ImmutableHashSet.CreateBuilder<string>();
            foreach (var d in await Notes.Find(n => n.Vault == id).ToListAsync(ct))
            {
                if (TryOpen(vault, () => vault.OpenNote(d), d) is { } note) notes[note.Path] = (d.Id, note);
                else damaged.Add(Convert.ToBase64String(d.PathId));
            }

            vault.Notes = notes.ToImmutable();
            var stale = await ReadExtractsAsync(vault, damaged, ct);
            vault.Trash = [.. (await Trash.Find(n => n.Vault == id).ToListAsync(ct))
                .Select(d => (d.Id, Trashed: TryOpen(vault, () => vault.OpenTrash(d), d)))
                .Where(t => t.Trashed is not null)
                .Select(t => (t.Id, t.Trashed!))];
            vault.Moves = [.. (await Moves.Find(n => n.Vault == id).ToListAsync(ct))
                .Select(d => TryOpen(vault, () => vault.OpenMove(d), d))
                .OfType<MoveRecord>()];
            vault.Embeddings = (await Embeddings.Find(n => n.Vault == id).ToListAsync(ct))
                .Select(d => TryOpen(vault, () => (object)vault.OpenEmbeddings(d), d))
                .OfType<(VaultPath Path, NoteEmbeddings Embeddings)>()
                .ToImmutableDictionary(e => e.Path, e => e.Embeddings);
            AskOwner(vault, meta.Embeddings is not null);
            vault.Checkpoints = [.. (await Checkpoints.Find(n => n.Vault == id).ToListAsync(ct))
                .Select(d => TryOpen(vault, () => vault.OpenCheckpoint(d), d))
                .OfType<StoredCheckpoint>()
                .OrderBy(c => c.Checkpoint.CreatedAt)];
            // The records only: blobs are read on demand, never held with the vault. A record that doesn't open is marked
            // damaged under its path id, as a note is.
            var attachments = ImmutableDictionary.CreateBuilder<VaultPath, (MongoDB.Bson.ObjectId, Kumbu.Core.Attachments.StoredAttachment)>();
            var damagedAttachments = ImmutableHashSet.CreateBuilder<string>();
            foreach (var d in await Attachments.Find(n => n.Vault == id).ToListAsync(ct))
            {
                if (TryOpen(vault, () => vault.OpenAttachment(d), d) is { } attachment) attachments[attachment.Path] = (d.Id, attachment);
                else damagedAttachments.Add(Convert.ToBase64String(d.PathId));
            }

            vault.Attachments = attachments.ToImmutable();
            damaged.UnionWith(damagedAttachments);
            vault.DamagedPathIds = damaged.ToImmutable();
            vault.DamagedAttachmentIds = damagedAttachments.ToImmutable();
            vault.AttachmentTrash = [.. (await AttachmentTrash.Find(n => n.Vault == id).ToListAsync(ct))
                .Select(d => (d.Id, Trashed: TryOpen(vault, () => vault.OpenAttachmentTrash(d), d)))
                .Where(t => t.Trashed is not null)
                .Select(t => (t.Id, t.Trashed!))];
            if (doc.Kind == VaultKinds.WebDav) vault.Drive = await global::Kumbu.Server.Drives.DriveStore.LoadAsync(this, vault, ct);

            RecordKey(vault);
            // Outside its period (under _loading, as every start's and finish's change of state, and with no start in
            // transition): a start whose commit went unanswered didn't commit after all, or a finish's did. Only once
            // this key is recorded, so that an object made with an older one stays refused meanwhile, also when the
            // reads above fail; and before the vault is published, which it may then be written and indexed under.
            _pending.TryRemove(id, out _);
            _open[id] = vault;
            log.LogInformation("Unlocked vault {VaultId} ({Notes})", vault.Id, vault.Notes.Count == 1 ? "1 note" : $"{vault.Notes.Count} notes");
            KumbuMetrics.VaultUnlocked();
            Unlocked?.Invoke(vault);
            if (stale.Count > 0) _ = WriteBackExtractsAsync(vault, stale);
            return vault;
        }
        finally
        {
            _loading.Release();
        }
    }

    /// <summary>
    /// Holds the stored extracts that match their note's state (its content's SHA-256, the current scheme) in the working
    /// set, so that the graph parses none of them (graph backend spec §4.2), and returns the paths whose document is to
    /// be written: notes without a current extract, and paths that are no note any more. A document that doesn't open
    /// counts as missing; a note is reported damaged by its own document only, and a damaged note's extract is kept.
    /// </summary>
    private async Task<List<VaultPath>> ReadExtractsAsync(UnlockedVault vault, ICollection<string> damagedNotes, CancellationToken ct)
    {
        var held = ImmutableDictionary.CreateBuilder<VaultPath, (string, LinkExtract)>();
        var gone = new List<VaultPath>();
        var unreadable = 0;
        foreach (var d in await Links.Find(n => n.Vault == vault.Id).ToListAsync(ct))
        {
            (VaultPath Path, string? Hash, int Scheme, LinkExtract Extract) stored;
            try
            {
                stored = vault.OpenExtract(d);
            }
            catch (Exception e) when (e is CryptographicException or JsonException or InvalidDataException)
            {
                unreadable++;
                continue;
            }

            if (vault.Notes.TryGetValue(stored.Path, out var note))
            {
                if (stored.Scheme == LinkExtract.SchemeVersion && stored.Hash == VersionToken.Hash(note.Note.Content)) held[stored.Path] = (note.Note.Content, stored.Extract);
            }
            else if (!damagedNotes.Contains(Convert.ToBase64String(d.PathId)))
            {
                gone.Add(stored.Path);
            }
        }

        if (unreadable > 0) log.LogWarning("{Count} link extracts of vault {VaultId} do not open; their notes are parsed anew", unreadable, vault.Id);
        vault.Extracts = held.ToImmutable();
        return [.. vault.Notes.Keys.Where(p => !held.ContainsKey(p)), .. gone];
    }

    /// <summary>The batches of <see cref="WriteBackExtractsAsync"/>: each holds the vault's gate this long at most.</summary>
    private const int ExtractBatch = 100;

    /// <summary>
    /// After a load, writes the extracts <see cref="ReadExtractsAsync"/> found missing or stale, in batches under the
    /// vault's gate, so that the user gets the vault without waiting for them. Stops once the object is no longer the
    /// vault's current one (locked, re-keyed, deleted): what is left is written by the next load.
    /// </summary>
    private async Task WriteBackExtractsAsync(UnlockedVault vault, List<VaultPath> paths)
    {
        await Task.Yield();
        try
        {
            // Parsed by the graph's build, outside the gate: a reader's first build waits for this one or this for it, so
            // a stale note is parsed once, and the batches below find every extract held. ExtractOf alone takes no lock,
            // so it would parse the same notes beside a build running at once.
            await vault.GraphAsync(CancellationToken.None);
            foreach (var batch in paths.Chunk(ExtractBatch))
            {
                await vault.Gate.WaitAsync();
                try
                {
                    if (!IsCurrentObject(vault)) return;
                    await WriteExtractsAsync(vault, batch);
                }
                finally
                {
                    vault.Gate.Release();
                }
            }
        }
        catch (Exception e)
        {
            log.LogWarning(e, "Writing back the link extracts of vault {VaultId} stopped; the next unlock parses what is missing", vault.Id);
        }
    }

    /// <summary>Under the vault's gate, after a commit: the content of each of <paramref name="paths"/> that is a note
    /// path, null where no note is, for <see cref="WriteExtractsAsync(UnlockedVault, IReadOnlyList{ValueTuple{VaultPath, string}})"/>.</summary>
    internal static IReadOnlyList<(VaultPath Path, string? Content)> ContentsOf(UnlockedVault vault, IReadOnlyList<VaultPath> paths) =>
        [.. paths.Where(p => !p.IsAttachment).Select(p => (p, vault.Notes.TryGetValue(p, out var note) ? note.Note.Content : null))];

    /// <summary>
    /// Under the vault's gate, after a commit: for each of <paramref name="paths"/> that is a note, stores its extract for
    /// its content now (from <see cref="UnlockedVault.Extracts"/>, parsing if needed); for each that is no note, removes
    /// the document. A failure is logged and swallowed: the extract is a cache, and the next load parses what it misses.
    /// </summary>
    internal Task WriteExtractsAsync(UnlockedVault vault, IReadOnlyList<VaultPath> paths) =>
        StoreExtractsAsync(vault, [.. ContentsOf(vault, paths).Select(w => (w.Path, w.Content, w.Content is null ? null : vault.ExtractOf(w.Path, w.Content)))]);

    /// <summary>
    /// After a write, outside the vault's gate: parses the notes <see cref="ContentsOf"/> found, then takes the gate to
    /// store them, as long as the object is the vault's current one. A note written again meanwhile is left to that write;
    /// any order the two stores land in is safe, as an extract is used only for the content it was sealed with.
    /// </summary>
    internal async Task WriteExtractsAsync(UnlockedVault vault, IReadOnlyList<(VaultPath Path, string? Content)> written)
    {
        if (written.Count == 0) return;
        List<(VaultPath, string?, LinkExtract?)> parsed;
        try
        {
            parsed = [.. written.Select(w => (w.Path, w.Content, w.Content is null ? null : vault.ExtractOf(w.Path, w.Content)))];
        }
        catch (Exception e)
        {
            log.LogWarning(e, "The link extracts of {Count} paths of vault {VaultId} were not written; the next unlock parses them", written.Count, vault.Id);
            return;
        }

        await vault.Gate.WaitAsync();
        try
        {
            if (!IsCurrentObject(vault)) return;
            await StoreExtractsAsync(vault, [.. parsed.Where(p => Same(vault, p.Item1, p.Item2))]);
        }
        finally
        {
            vault.Gate.Release();
        }

        static bool Same(UnlockedVault vault, VaultPath path, string? content) =>
            vault.Notes.TryGetValue(path, out var note) ? string.Equals(note.Note.Content, content, StringComparison.Ordinal) : content is null;
    }

    /// <summary>Under the vault's gate: each note's extract sealed and stored, a document removed where no note is.</summary>
    private async Task StoreExtractsAsync(UnlockedVault vault, IReadOnlyList<(VaultPath Path, string? Content, LinkExtract? Extract)> notes)
    {
        var f = Builders<SealedDocument>.Filter;
        var writes = new List<WriteModel<SealedDocument>>();
        try
        {
            foreach (var (path, content, extract) in notes)
            {
                var pid = vault.PathId(path);
                var filter = f.Eq(d => d.Vault, vault.Id) & f.Eq(d => d.PathId, pid);
                if (content is not null)
                {
                    writes.Add(new UpdateOneModel<SealedDocument>(filter, Builders<SealedDocument>.Update
                        .Set(d => d.Blob, vault.SealExtract(path, VersionToken.Hash(content), extract!))
                        .SetOnInsert(d => d.Vault, vault.Id)
                        .SetOnInsert(d => d.PathId, pid)) { IsUpsert = true });
                }
                else
                {
                    writes.Add(new DeleteOneModel<SealedDocument>(filter));
                }
            }

            if (writes.Count > 0) await Links.BulkWriteAsync(writes, new BulkWriteOptions { IsOrdered = false }, CancellationToken.None);
        }
        catch (Exception e)
        {
            // Whatever it was: the user's write has committed and must not be answered as failed.
            log.LogWarning(e, "The link extracts of {Count} paths of vault {VaultId} were not written; the next unlock parses them", notes.Count, vault.Id);
        }
    }

    private T? TryOpen<T>(UnlockedVault vault, Func<T> open, SealedDocument doc) where T : class
    {
        try
        {
            return open();
        }
        catch (Exception e) when (e is CryptographicException or JsonException or InvalidDataException)
        {
            log.LogError("Document {Id} of vault {VaultId} does not open; it was changed or damaged outside Kumbu²", doc.Id, vault.Id);
            return null;
        }
    }

    private async Task AddKeySlotAsync(string vaultId, byte[] vaultKey, string secret, CancellationToken ct) =>
        await Slots.InsertOneAsync(new SlotDocument
        {
            Vault = vaultId,
            Kind = SlotDocument.ApiKey,
            Lookup = VaultCrypto.Derive(secret, LookupLabel, []),
            Wrapped = VaultCrypto.Seal(KeyKek(secret, vaultId), vaultKey, SlotContext(vaultId, SlotDocument.ApiKey)),
            CreatedAt = Now,
        }, cancellationToken: ct);

    private static byte[] KeyKek(string secret, string vaultId) => VaultCrypto.Derive(secret, KeyKekLabel, Encoding.UTF8.GetBytes(vaultId));

    private static byte[] RecoveryKek(byte[] recoveryKey, string vaultId) =>
        VaultCrypto.Derive(recoveryKey, RecoveryKekLabel, Encoding.UTF8.GetBytes(vaultId));

    private static byte[] UserLookup(byte[] userKey, string userId) => VaultCrypto.Derive(userKey, UserLookupLabel, Encoding.UTF8.GetBytes(userId));

    private static byte[] UserKek(byte[] userKey, string vaultId) => VaultCrypto.Derive(userKey, UserKekLabel, Encoding.UTF8.GetBytes(vaultId));

    /// <summary>A name as the name index compares it: composed, trimmed, lower case (an own vault's and an alias's alike).</summary>
    internal static string NormaliseVaultName(string name) => name.Normalize(NormalizationForm.FormC).Trim().ToLowerInvariant();

    private static string SlotContext(string vaultId, string kind) => $"slot:{vaultId}:{kind}";

    /// <summary>
    /// A credential its user makes for vaults she chooses, each slot sealing the vault key with a right
    /// (<see cref="ApiKeySlotPayload"/>): an API key, or a WebDAV share. The key is <c>HKDF(secret, label, vault id)</c>,
    /// and the context is bound to the kind and the credential's id, so a slot can't be moved to another credential, nor
    /// read as one of another kind or as a dev-token slot. A share's id is in a field of its own (<c>share</c>), so no
    /// query for API keys ever finds a share's slot.
    /// </summary>
    private sealed record RightSlotKind(string Kind, string KekLabel, string Noun)
    {
        public byte[] Kek(string secret, string vaultId) => VaultCrypto.Derive(secret, KekLabel, Encoding.UTF8.GetBytes(vaultId));

        public string Context(string vaultId, string id) => $"slot:{vaultId}:{Kind}:{id}";

        /// <summary>Every slot of the credential <paramref name="id"/>.</summary>
        public FilterDefinition<SlotDocument> Of(string id) =>
            Builders<SlotDocument>.Filter.Eq(s => s.Kind, Kind)
            & (Kind == SlotDocument.Dav ? Builders<SlotDocument>.Filter.Eq(s => s.ShareId, id) : Builders<SlotDocument>.Filter.Eq(s => s.KeyId, id));

        /// <summary>The credential's id in a membership's <c>writers</c> and <c>writerIds</c>: a share's can't meet a key's.</summary>
        public string CredentialId(string id) => Kind == SlotDocument.Dav ? Accounts.DavShares.CredentialId(id) : id;

        public SlotDocument WithId(SlotDocument slot, string id)
        {
            if (Kind == SlotDocument.Dav) slot.ShareId = id;
            else slot.KeyId = id;
            return slot;
        }

        public void NotOpened(ILogger log, string id, string vaultId)
        {
            if (Kind == SlotDocument.Dav) log.LogWarning("A slot of WebDAV share {ShareId} on vault {VaultId} did not open", id, vaultId);
            else log.LogWarning("A slot of API key {KeyId} on vault {VaultId} did not open", id, vaultId);
        }
    }

    private static readonly RightSlotKind ApiKeySlots = new(SlotDocument.ApiKey, ApiKeyKekLabel, "An API key");

    private static readonly RightSlotKind DavSlots = new(SlotDocument.Dav, DavKekLabel, "A WebDAV share");

    private static byte[] ConnectionKek(string token, string vaultId) => VaultCrypto.Derive(token, ConnectionKekLabel, Encoding.UTF8.GetBytes(vaultId));

    /// <summary>Bound to the connection and the token's id: a slot can't be moved to another token, connection or kind.</summary>
    private static string ConnectionSlotContext(string vaultId, string connectionId, string tokenId) =>
        $"slot:{vaultId}:{SlotDocument.Connection}:{connectionId}:{tokenId}";

    /// <summary>What an API key's or a connection's slot seals: the vault key and the right on the vault, together;
    /// <c>v</c> is <see cref="Accounts.KeyRights.SealedVersion"/> from 0.3.0 on, absent before. <c>publish</c> is "May
    /// publish", written only where given: a slot without it, sealed before publishing existed or since, may not.</summary>
    private sealed record ApiKeySlotPayload(
        [property: System.Text.Json.Serialization.JsonPropertyName("vaultKey")] byte[] VaultKey,
        [property: System.Text.Json.Serialization.JsonPropertyName("rights")] string Rights,
        [property: System.Text.Json.Serialization.JsonPropertyName("v")] int? V = null,
        [property: System.Text.Json.Serialization.JsonPropertyName("via"), System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        string? Via = null,
        [property: System.Text.Json.Serialization.JsonPropertyName("aliasKey"), System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        byte[]? AliasKey = null,
        [property: System.Text.Json.Serialization.JsonPropertyName("publish"), System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        bool? Publish = null);

    /// <summary>"May publish" as a slot payload holds it: only <c>true</c> is written.</summary>
    private static bool? PublishField(bool publish) => publish ? true : null;

    internal const string MayPublishOnlyOwned = "May publish is only for vaults you own, given with a right.";

    /// <summary>
    /// "May publish" names vaults that are also in <paramref name="vaults"/> and, once their keys are opened
    /// (<paramref name="vaultKeys"/>), the user's own, not shared with her: else <see cref="ArgumentException"/>.
    /// </summary>
    internal static void RequirePublishable(
        IReadOnlyDictionary<string, Accounts.KeyRight> vaults, IReadOnlySet<string> publish, IReadOnlyDictionary<string, VaultKeyGrant>? vaultKeys)
    {
        if (publish.Any(v => !vaults.ContainsKey(v) || (vaultKeys is not null && vaultKeys[v].Membership is not null)))
            throw new ArgumentException(MayPublishOnlyOwned, nameof(publish));
    }

    /// <summary>The slot's <c>grantedVia</c> is the membership sealed into it: one changed, added or removed in the
    /// database (to dodge the membership check, or to borrow another's) makes the slot not open.</summary>
    private static bool SameGrant(SlotDocument slot, ApiKeySlotPayload payload) => string.Equals(slot.GrantedVia, payload.Via, StringComparison.Ordinal);

    /// <summary>The right a slot grants: a <c>write</c> sealed before 0.3.0 reads as <c>maintain</c> (<see cref="Accounts.KeyRights.ParseSealed"/>).</summary>
    private static Accounts.KeyRight RightOf(ApiKeySlotPayload payload) =>
        Accounts.KeyRights.ParseSealed(payload.Rights, payload.V) ?? throw new JsonException("unknown right");

    /// <summary>Creates the indexes, refuses a MongoDB without transactions and plaintext notes from before
    /// encryption, once per process. Lazy, so the server starts before MongoDB is reachable.</summary>
    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;

        // Changes to several notes (mv, replace) run as transactions, which MongoDB has only on a replica set.
        var hello = await db.Client.GetDatabase("admin").RunCommandAsync<MongoDB.Bson.BsonDocument>(new MongoDB.Bson.BsonDocument("hello", 1), cancellationToken: ct);
        if (!hello.Contains("setName"))
        {
            throw new VaultUnavailableException(
                "MongoDB runs standalone, but Kumbu² needs a replica set for transactions (a single node is enough). "
                + "Start it with '--replSet rs0' and initiate the set, as compose.yaml does.");
        }

        // Before step 5, notes and trash held a plaintext "path", with a unique index on it.
        var legacy = new MongoDB.Bson.BsonDocument("path", new MongoDB.Bson.BsonDocument("$exists", true));
        var oldIndexes = await (await db.GetCollection<MongoDB.Bson.BsonDocument>("notes").Indexes.ListAsync(ct)).ToListAsync(ct);
        if (await db.GetCollection<MongoDB.Bson.BsonDocument>("notes").Find(legacy).AnyAsync(ct)
            || await db.GetCollection<MongoDB.Bson.BsonDocument>("trash").Find(legacy).AnyAsync(ct)
            || oldIndexes.Any(i => i["key"].AsBsonDocument.Contains("path")))
        {
            throw new VaultUnavailableException(
                "The database holds plaintext notes from before encryption (step 5). Wipe it with 'docker compose down -v'; "
                + "the next start seeds the vaults again, encrypted.");
        }

        var sealedKeys = Builders<SealedDocument>.IndexKeys;
        await Notes.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await Trash.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId)),
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.DeletedAt), new CreateIndexOptions { ExpireAfter = NoteWriter.TrashRetention }),
            ],
            ct);
        await Moves.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId)),
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.At), new CreateIndexOptions { ExpireAfter = Kumbu.Core.Notes.Moves.Retention }),
            ],
            ct);
        await Embeddings.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await Links.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await Checkpoints.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await CheckpointTexts.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await Attachments.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        // No TTL on deletedAt: the blob sweep expires attachment trash, and releases the blobs only it held.
        await AttachmentTrash.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId)),
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.DeletedAt)),
            ],
            ct);
        await Blobs.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<BlobDocument>(Builders<BlobDocument>.IndexKeys.Ascending(d => d.Vault).Ascending(d => d.BlobId), new CreateIndexOptions { Unique = true }),
                // The sweep's candidates by age, without fetching them (BlobSweep.CandidateIndex).
                new CreateIndexModel<BlobDocument>(BlobSweep.CandidateIndex),
                // Whether blobs exist, and since when, without fetching them (EncryptedNoteStore.RequireBlobsAsync).
                new CreateIndexModel<BlobDocument>(EncryptedNoteStore.BlobTimeIndex),
            ],
            ct);
        await BlobChunks.Indexes.CreateManyAsync(
            [
                // A file's chunks in order, each number once; counted from the index alone.
                new CreateIndexModel<BlobChunkDocument>(
                    Builders<BlobChunkDocument>.IndexKeys.Ascending(d => d.Vault).Ascending(d => d.Head).Ascending(d => d.N), new CreateIndexOptions { Unique = true }),
                // Chunks by age, for the sweep of uploads that stopped half way.
                new CreateIndexModel<BlobChunkDocument>(Builders<BlobChunkDocument>.IndexKeys.Ascending(d => d.Vault).Ascending(d => d.At)),
            ],
            ct);
        await PdfParts.Indexes.CreateOneAsync(
            new CreateIndexModel<PdfAnalysisDocument>(
                Builders<PdfAnalysisDocument>.IndexKeys.Ascending(d => d.Vault).Ascending(d => d.BlobId).Ascending(d => d.Part), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await PdfJobs.Indexes.CreateOneAsync(
            new CreateIndexModel<PdfJobDocument>(Builders<PdfJobDocument>.IndexKeys.Ascending(d => d.Vault).Ascending(d => d.BlobId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        await Publishing.Indexes.CreateOneAsync(
            new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
            cancellationToken: ct);
        foreach (var drive in new[] { Drives, DriveListings, DriveLinks })
        {
            await drive.Indexes.CreateOneAsync(
                new CreateIndexModel<SealedDocument>(sealedKeys.Ascending(d => d.Vault).Ascending(d => d.PathId), new CreateIndexOptions { Unique = true }),
                cancellationToken: ct);
        }

        await Publications.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<PublicationDocument>(Builders<PublicationDocument>.IndexKeys.Ascending(d => d.Lookup), new CreateIndexOptions { Unique = true }),
                new CreateIndexModel<PublicationDocument>(Builders<PublicationDocument>.IndexKeys.Ascending(d => d.Vault)),
            ],
            ct);
        await PublicationFiles.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<PublicationFileDocument>(
                    Builders<PublicationFileDocument>.IndexKeys.Ascending(d => d.Publication).Ascending(d => d.Index), new CreateIndexOptions { Unique = true }),
                new CreateIndexModel<PublicationFileDocument>(Builders<PublicationFileDocument>.IndexKeys.Ascending(d => d.Vault)),
            ],
            ct);
        await AiLinks.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<AiLinkDocument>(Builders<AiLinkDocument>.IndexKeys.Ascending(d => d.Lookup), new CreateIndexOptions { Unique = true }),
                new CreateIndexModel<AiLinkDocument>(Builders<AiLinkDocument>.IndexKeys.Ascending(d => d.Vault)),
                new CreateIndexModel<AiLinkDocument>(Builders<AiLinkDocument>.IndexKeys.Ascending(d => d.Publication)),
                // Only tidies up: every request checks expiresAt itself (PublicationStore.OpenAiLinkAsync, CountAiLinkAsync).
                new CreateIndexModel<AiLinkDocument>(Builders<AiLinkDocument>.IndexKeys.Ascending(d => d.ExpiresAt), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
            ],
            ct);
        await Slots.Indexes.CreateManyAsync(
            [
                new CreateIndexModel<SlotDocument>(Builders<SlotDocument>.IndexKeys.Ascending(s => s.Lookup)),
                new CreateIndexModel<SlotDocument>(Builders<SlotDocument>.IndexKeys.Ascending(s => s.Vault)),
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.Owner),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.Owner) }),
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.KeyId),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.KeyId) }),
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.ShareId),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.ShareId) }),
                // A connection's token finds its slots by its id; revoking a connection finds them by the connection.
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.TokenId),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.TokenId) }),
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.ConnectionId),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.ConnectionId) }),
                // A membership's slots, and a member's keys and connections derived through it (collab design §2.2).
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.Membership),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.Membership) }),
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.GrantedVia),
                    new CreateIndexOptions<SlotDocument> { PartialFilterExpression = Builders<SlotDocument>.Filter.Exists(s => s.GrantedVia) }),
                // A token's slots vanish physically when it expires (spec §5); only slots with expiresAt carry one.
                new CreateIndexModel<SlotDocument>(Builders<SlotDocument>.IndexKeys.Ascending(s => s.ExpiresAt), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
                // One run at a time per vault: at most one slot with its new key.
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.Vault),
                    new CreateIndexOptions<SlotDocument>
                    {
                        Unique = true,
                        Name = "vault_user_next",
                        PartialFilterExpression = Builders<SlotDocument>.Filter.Eq(s => s.Kind, SlotDocument.UserNext),
                    }),
                // One vault name per user: only user slots carry a nameId.
                new CreateIndexModel<SlotDocument>(
                    Builders<SlotDocument>.IndexKeys.Ascending(s => s.Lookup).Ascending(s => s.NameId),
                    new CreateIndexOptions<SlotDocument>
                    {
                        Unique = true,
                        PartialFilterExpression = new MongoDB.Bson.BsonDocument("nameId", new MongoDB.Bson.BsonDocument("$type", "binData")),
                    }),
            ],
            ct);
        _ready = true;
    }

    /// <summary>
    /// The owner, active. With the session's <paramref name="credentialReadAt"/> (every request's creation passes it),
    /// also: credentials unchanged since then, and <paramref name="userKey"/> still the user key in force (its key id),
    /// so a key a rotation made dead can't create a vault under it. Without it (the seeding and tests, which give
    /// vaults to users made directly in the database) only the first two hold.
    /// </summary>
    private static FilterDefinition<Accounts.UserDocument> OwnerFilter(string userId, byte[] userKey, DateTime? credentialReadAt)
    {
        var f = Builders<Accounts.UserDocument>.Filter;
        var owner = f.Eq(u => u.Id, userId) & f.Eq(u => u.Active, true);
        return credentialReadAt is { } readAt
            ? owner & (f.Eq(u => u.CredentialsChangedAt, null) | f.Lt(u => u.CredentialsChangedAt, readAt)) & f.Eq(u => u.KeyId, Accounts.UserCatalog.KeyId(userKey, userId))
            : owner;
    }

    /// <summary>The lookup of a user's slots under <paramref name="userKey"/>.</summary>
    internal static byte[] UserSlotLookup(byte[] userKey, string userId) => UserLookup(userKey, userId);

    /// <summary>What a rotation of the user key does to the vault slots (<see cref="Accounts.UserKeyRotation"/>).</summary>
    internal sealed record PreparedUserSlots(
        IReadOnlyList<Accounts.SlotRewrap> Rewraps, IReadOnlyList<MongoDB.Bson.ObjectId> Skipped, IReadOnlyList<MongoDB.Bson.ObjectId> Orphans, IReadOnlyList<string> VaultIds);

    /// <summary>
    /// For a rotation of the user key: every slot found by the old key's lookup, whatever its kind, wrapped again under
    /// <paramref name="newUserKey"/> with the AAD of its own kind; a <c>user</c> slot also gets the vault name hash
    /// under the new key, from the vault's shown name (its display name, else its name), and a <c>member</c> slot the
    /// alias's hash, from the alias opened with the old key, and its alias key sealed under the new one (collab design
    /// §2.3); its <c>Wrapped</c> is wrapped to the member's public key and stays (the private key is sealed again with the
    /// user document). Writes nothing. A slot that doesn't open is skipped and
    /// logged (it opened nothing before either); one whose meta doesn't open is wrapped again without a name hash and
    /// logged; one without a vault document is an orphan of a creation that failed half way, to be deleted if older
    /// than <see cref="OrphanGrace"/>, else <see cref="Accounts.RotationConflictException"/>: it may belong to a
    /// creation still under way. <c>VaultIds</c> are the vaults of the user's <c>user</c> slots, for stage 2.
    /// Static, on the collections, so that the rotation needs no <see cref="VaultCatalog"/> (rekeying design §9).
    /// </summary>
    internal static async Task<PreparedUserSlots> PrepareUserSlotsAsync(
        IMongoDatabase db, string userId, byte[] oldUserKey, byte[] newUserKey, DateTime now, ILogger log, CancellationToken ct)
    {
        // The slots before the vault documents, which makes OldNameId sound: a rename between the two reads leaves the old
        // hash in OldNameId, and apply conflicts; the other way round, a new hash could go with an old meta.
        var slots = await db.GetCollection<SlotDocument>("slots").Find(Builders<SlotDocument>.Filter.Eq(s => s.Lookup, UserLookup(oldUserKey, userId))).ToListAsync(ct);
        var ids = slots.Select(s => s.Vault).Distinct().ToList();
        var vaults = (await db.GetCollection<VaultDocument>("vaults").Find(Builders<VaultDocument>.Filter.In(v => v.Id, ids)).ToListAsync(ct)).ToDictionary(v => v.Id);
        var nameKey = VaultCrypto.Derive(newUserKey, VaultNameLabel, []);
        var (rewraps, skipped, orphans, vaultIds) = (new List<Accounts.SlotRewrap>(), new List<MongoDB.Bson.ObjectId>(), new List<MongoDB.Bson.ObjectId>(), new List<string>());
        foreach (var slot in slots)
        {
            // A member slot is wrapped to the member's public key, not under the user key: its Wrapped stays here, and the
            // rotation wraps it to the new keypair's public key through its pin (UserKeyRotation.ApplyMemberSlotsAsync).
            byte[]? vaultKey = null;
            try
            {
                if (slot.Kind != SlotDocument.Member) vaultKey = VaultCrypto.Open(UserKek(oldUserKey, slot.Vault), slot.Wrapped, SlotContext(slot.Vault, slot.Kind));
            }
            catch (CryptographicException)
            {
                log.LogWarning("A slot of vault {VaultId} matched the user key of user {UserId} but did not open; it is left as it is", slot.Vault, userId);
                skipped.Add(slot.Id);
                continue;
            }

            if (!vaults.TryGetValue(slot.Vault, out var vault))
            {
                if (now - slot.CreatedAt < OrphanGrace) throw new Accounts.RotationConflictException();
                orphans.Add(slot.Id);
                continue;
            }

            byte[]? nameId = null;
            byte[]? aliasKey = null;
            if (slot.Kind == SlotDocument.Member)
            {
                // The alias (collab design §2.3): its hash and its key under the new user key; the alias itself stays
                // sealed under its alias key, which the member's keys and connections hold too.
                try
                {
                    var key = OpenAliasKey(oldUserKey, slot);
                    nameId = AliasNameId(newUserKey, OpenAliasWith(key, slot));
                    aliasKey = SealAliasKey(newUserKey, slot.Vault, slot.Membership ?? "", key);
                }
                catch (CryptographicException)
                {
                    // Left as it is, like a slot that doesn't open: rewrapped without its hash, it would leave the name
                    // index, and its alias key would stay under the old key for good.
                    log.LogWarning("The alias of a member slot of vault {VaultId} of user {UserId} does not open; the slot is left as it is", slot.Vault, userId);
                    skipped.Add(slot.Id);
                    continue;
                }
            }
            else if (slot.Kind == SlotDocument.User)
            {
                vaultIds.Add(slot.Vault);
                try
                {
                    var meta = JsonSerializer.Deserialize<VaultMeta>(VaultCrypto.Open(VaultCrypto.Derive(vaultKey!, "kumbu/v1/content", []), vault.Meta, $"vault:{vault.Id}"))!;
                    nameId = VaultCrypto.Mac(nameKey, NormaliseVaultName(meta.Shown));
                }
                catch (Exception e) when (e is CryptographicException or JsonException)
                {
                    log.LogWarning("The meta of vault {VaultId} of user {UserId} does not open; its slot is wrapped again without its name", slot.Vault, userId);
                }
            }

            var wrapped = vaultKey is null ? slot.Wrapped : VaultCrypto.Seal(UserKek(newUserKey, slot.Vault), vaultKey, SlotContext(slot.Vault, slot.Kind));
            rewraps.Add(new Accounts.SlotRewrap(slot.Id, slot.Wrapped, wrapped, nameId)
            {
                OldAlias = slot.Kind == SlotDocument.Member ? slot.Alias : null,
                OldNameId = slot.Kind == SlotDocument.User ? slot.NameId : null,
                CheckNameId = slot.Kind == SlotDocument.User,
                NewAliasKey = aliasKey,
            });
        }

        return new PreparedUserSlots(rewraps, skipped, orphans, [.. vaultIds.Distinct()]);
    }
}

/// <summary>The user already has a vault of this name.</summary>
public sealed class VaultNameTakenException(string name) : Exception($"You already have a vault named '{name}'.");
