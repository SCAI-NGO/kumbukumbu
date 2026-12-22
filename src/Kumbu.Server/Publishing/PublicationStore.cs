// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text.Json;
using Kumbu.Core.Attachments;
using Kumbu.Core.Crypto;
using Kumbu.Server.Vaults;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Publishing;

/// <summary>
/// Where publications are stored (publish spec §4). The vault's publishing record, sealed under the vault key, holds
/// each publication's key (the vault-side slot, decision 6). Each copy is a mini vault: its publication key seals the
/// copy and its files, and a reader slot holds that key, with the owner's id (decision 7), under the reader key
/// derived from the share code. Everything of a copy is bound to its lookup id (L, lower-case hex): the reader slot
/// to <c>publication:{L}:reader</c>, the copy to <c>publication:{L}:copy</c> (a skill's to <c>publication:{L}:skill</c>),
/// file n to <c>publication:{L}:file:{n}</c>.
/// Writing needs the vault unlocked; reading a copy needs only its code. The code is a secret, never logged.
/// </summary>
internal sealed class PublicationStore(VaultCatalog catalog)
{
    private static FilterDefinitionBuilder<SealedDocument> F => Builders<SealedDocument>.Filter;

    private static FilterDefinitionBuilder<PublicationDocument> P => Builders<PublicationDocument>.Filter;

    private static FilterDefinitionBuilder<PublicationFileDocument> Files => Builders<PublicationFileDocument>.Filter;

    private static FilterDefinitionBuilder<AiLinkDocument> A => Builders<AiLinkDocument>.Filter;

    /// <summary>The collection of the vaults' records (<see cref="VaultCatalog.Publishing"/>).</summary>
    internal const string RecordCollection = "publishing";

    /// <summary>The vault's record and its document; the empty record and no document if it has none yet.</summary>
    public async Task<(SealedDocument? Doc, PublishingRecord Record)> ReadAsync(IClientSessionHandle? session, UnlockedVault vault, CancellationToken ct)
    {
        var doc = await (session is null ? catalog.Publishing.Find(RecordOf(vault)) : catalog.Publishing.Find(session, RecordOf(vault))).FirstOrDefaultAsync(ct);
        return doc is null ? (null, PublishingRecord.Empty) : (doc, vault.OpenPublishing(doc));
    }

    /// <summary>The vault's record with nothing but the database, for the owner's event texts (<see cref="Sharing.VaultEvents"/>).</summary>
    internal static async Task<PublishingRecord> ReadRecordAsync(IMongoDatabase db, UnlockedVault vault, CancellationToken ct)
    {
        var doc = await db.GetCollection<SealedDocument>(RecordCollection).Find(RecordOf(vault)).FirstOrDefaultAsync(ct);
        return doc is null ? PublishingRecord.Empty : vault.OpenPublishing(doc);
    }

    private static FilterDefinition<SealedDocument> RecordOf(UnlockedVault vault) => F.Eq(d => d.Vault, vault.Id) & F.Eq(d => d.PathId, vault.PublishingId());

    /// <summary>
    /// Inserts the record at revision 1 when <paramref name="current"/> is null, or replaces <paramref name="current"/>
    /// at its revision + 1, only if it still has the revision and blob that were read; else
    /// <see cref="PublishingConflictException"/>.
    /// </summary>
    public async Task WriteAsync(IClientSessionHandle session, UnlockedVault vault, SealedDocument? current, PublishingRecord next, CancellationToken ct)
    {
        catalog.CheckWritable(vault);
        if (current is null)
        {
            var id = ObjectId.GenerateNewId();
            try
            {
                await catalog.Publishing.InsertOneAsync(
                    session, new SealedDocument { Id = id, Vault = vault.Id, PathId = vault.PublishingId(), Revision = 1, Blob = vault.SealPublishing(id, 1, next) },
                    cancellationToken: ct);
            }
            catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                throw new PublishingConflictException();
            }

            return;
        }

        var revision = current.Revision + 1;
        var replaced = await catalog.Publishing.ReplaceOneAsync(
            session,
            F.Eq(d => d.Id, current.Id) & F.Eq(d => d.Vault, vault.Id) & F.Eq(d => d.PathId, vault.PublishingId())
                & F.Eq(d => d.Revision, current.Revision) & F.Eq(d => d.Blob, current.Blob),
            new SealedDocument { Id = current.Id, Vault = vault.Id, PathId = vault.PublishingId(), Revision = revision, Blob = vault.SealPublishing(current.Id, revision, next) },
            cancellationToken: ct);
        if (replaced.MatchedCount == 0) throw new PublishingConflictException();
    }

    /// <summary>
    /// Changes the vault's record by itself, as every write of the vault is made: checked, under the vault's gate, checked
    /// again, in one transaction, so a re-keying run never seals it under the old key unseen (<see cref="VaultCatalog"/>'s
    /// re-keying). <paramref name="change"/> gets the record as read and returns the next one, or null to leave it. Read
    /// again when it changed meanwhile, up to three times; then <see cref="PublishingConflictException"/>.
    /// </summary>
    public async Task ChangeAsync(VaultAccess access, Func<PublishingRecord, PublishingRecord?> change, CancellationToken ct)
    {
        var vault = access.Vault;
        for (var attempt = 1; ; attempt++)
        {
            catalog.CheckWritable(vault, access);
            await vault.Gate.WaitAsync(ct);
            try
            {
                catalog.CheckWritable(vault, await catalog.GuardedNowAsync(access, ct));
                var (doc, record) = await ReadAsync(null, vault, ct);
                if (change(record) is not { } next) return;
                using var session = await catalog.StartSessionAsync(ct);
                session.StartTransaction();
                try
                {
                    await WriteAsync(session, vault, doc, next, ct);
                    await session.CommitTransactionAsync(CancellationToken.None);
                    return;
                }
                catch (Exception e) when (attempt < ChangeAttempts && (e is PublishingConflictException || (e is MongoException m && m.HasErrorLabel("TransientTransactionError"))))
                {
                    await AbortAsync(session);
                }
                catch
                {
                    await AbortAsync(session);
                    throw;
                }
            }
            finally
            {
                vault.Gate.Release();
            }
        }
    }

    private const int ChangeAttempts = 3;

    private static async Task AbortAsync(IClientSessionHandle session)
    {
        try
        {
            if (session.IsInTransaction) await session.AbortTransactionAsync(CancellationToken.None);
        }
        catch (MongoException)
        {
            // The server already aborted it.
        }
    }

    /// <summary>A new copy under <paramref name="code"/>, sealed under <paramref name="key"/>; file n is <paramref name="files"/>[n].
    /// With <paramref name="expiresAt"/> the link stops opening it then; with <paramref name="readerLock"/> it asks for a
    /// reader password (ADR 0128).</summary>
    public Task InsertCopyAsync(
        IClientSessionHandle session, string vaultId, string code, byte[] key, string ownerId, PublishedCopy copy, IReadOnlyList<byte[]> files, CancellationToken ct,
        DateTime? expiresAt = null, ReaderLock? readerLock = null) =>
        InsertAsync(session, vaultId, code, key, ownerId, null, l => SealCopy(key, l, copy), files, ct, expiresAt, readerLock);

    /// <summary>A skill's new copy under <paramref name="code"/>, of kind <see cref="PublicationKinds.Skill"/>, sealed under
    /// <paramref name="key"/> to <c>publication:{L}:skill</c>; file n is <paramref name="files"/>[n], as it is in the folder.</summary>
    public Task InsertSkillCopyAsync(
        IClientSessionHandle session, string vaultId, string code, byte[] key, string ownerId, PublishedSkillCopy copy, IReadOnlyList<byte[]> files, CancellationToken ct) =>
        InsertAsync(session, vaultId, code, key, ownerId, PublicationKinds.Skill, l => SealSkill(key, l, copy), files, ct);

    private async Task InsertAsync(
        IClientSessionHandle session, string vaultId, string code, byte[] key, string ownerId, string? kind, Func<string, byte[]> seal, IReadOnlyList<byte[]> files,
        CancellationToken ct, DateTime? expiresAt = null, ReaderLock? readerLock = null)
    {
        var lookup = ShareCode.Lookup(code);
        var l = Convert.ToHexStringLower(lookup);
        var reader = SealSlot(code, l, new ReaderSlot(key, ownerId, readerLock));
        var id = ObjectId.GenerateNewId();
        try
        {
            await catalog.Publications.InsertOneAsync(
                session,
                new PublicationDocument { Id = id, Vault = vaultId, Lookup = lookup, Reader = reader, Blob = seal(l), At = catalog.Now, Kind = kind, ExpiresAt = expiresAt },
                cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            // Without the driver's exception: its message names the lookup id.
            throw new PublishingConflictException();
        }

        await InsertFilesAsync(session, vaultId, id, l, key, files, ct);
    }

    /// <summary>An update (decision 15): the same document, lookup, reader slot and time, a new copy and new files.</summary>
    public Task ReplaceCopyAsync(IClientSessionHandle session, string code, byte[] key, PublishedCopy copy, IReadOnlyList<byte[]> files, CancellationToken ct) =>
        ReplaceAsync(session, code, key, null, l => SealCopy(key, l, copy), files, ct);

    /// <summary>As <see cref="ReplaceCopyAsync"/>, of a skill's copy.</summary>
    public Task ReplaceSkillCopyAsync(IClientSessionHandle session, string code, byte[] key, PublishedSkillCopy copy, IReadOnlyList<byte[]> files, CancellationToken ct) =>
        ReplaceAsync(session, code, key, PublicationKinds.Skill, l => SealSkill(key, l, copy), files, ct);

    private async Task ReplaceAsync(
        IClientSessionHandle session, string code, byte[] key, string? kind, Func<string, byte[]> seal, IReadOnlyList<byte[]> files, CancellationToken ct)
    {
        var lookup = ShareCode.Lookup(code);
        var l = Convert.ToHexStringLower(lookup);
        var doc = await catalog.Publications.Find(session, P.Eq(d => d.Lookup, lookup)).FirstOrDefaultAsync(ct) ?? throw new PublishingConflictException();
        if (doc.Kind != kind) throw new PublishingConflictException();
        // The reader slot stays, with its password: a copy under another key than the slot's would never open for a reader.
        CheckedSlot(code, l, doc, key);
        var updated = await catalog.Publications.UpdateOneAsync(
            session, P.Eq(d => d.Id, doc.Id) & P.Eq(d => d.Blob, doc.Blob), Builders<PublicationDocument>.Update.Set(d => d.Blob, seal(l)), cancellationToken: ct);
        if (updated.MatchedCount == 0) throw new PublishingConflictException();
        await catalog.PublicationFiles.DeleteManyAsync(session, Files.Eq(d => d.Publication, doc.Id), cancellationToken: ct);
        await InsertFilesAsync(session, doc.Vault, doc.Id, l, key, files, ct);
    }

    /// <summary>Moves or lifts the link's expiry (ADR 0128); nothing when the copy is gone.</summary>
    public async Task SetExpiryAsync(IClientSessionHandle session, string code, DateTime? expiresAt, CancellationToken ct) =>
        await catalog.Publications.UpdateOneAsync(
            session, P.Eq(d => d.Lookup, ShareCode.Lookup(code)),
            expiresAt is { } at ? Builders<PublicationDocument>.Update.Set(d => d.ExpiresAt, at) : Builders<PublicationDocument>.Update.Unset(d => d.ExpiresAt),
            cancellationToken: ct);

    /// <summary>Seals the reader slot again with <paramref name="readerLock"/> (null: no password), the key and the owner
    /// as they were (ADR 0128); only if the slot holds <paramref name="key"/>. Returns the copy's id.</summary>
    public async Task<ObjectId> SetLockAsync(IClientSessionHandle session, string code, byte[] key, ReaderLock? readerLock, CancellationToken ct)
    {
        var lookup = ShareCode.Lookup(code);
        var l = Convert.ToHexStringLower(lookup);
        var doc = await catalog.Publications.Find(session, P.Eq(d => d.Lookup, lookup)).FirstOrDefaultAsync(ct) ?? throw new PublishingConflictException();
        var slot = CheckedSlot(code, l, doc, key);
        var updated = await catalog.Publications.UpdateOneAsync(
            session, P.Eq(d => d.Id, doc.Id) & P.Eq(d => d.Reader, doc.Reader),
            Builders<PublicationDocument>.Update.Set(d => d.Reader, SealSlot(code, l, slot with { Lock = readerLock })), cancellationToken: ct);
        if (updated.MatchedCount == 0) throw new PublishingConflictException();
        return doc.Id;
    }

    /// <summary>The document's reader slot, if it opens with the code and holds <paramref name="key"/>; else
    /// <see cref="PublishingConflictException"/>.</summary>
    private static ReaderSlot CheckedSlot(string code, string l, PublicationDocument doc, byte[] key)
    {
        var readerKey = ShareCode.ReaderKey(code);
        try
        {
            var slot = JsonSerializer.Deserialize<ReaderSlot>(VaultCrypto.Open(readerKey, doc.Reader, ReaderContext(l)));
            if (slot?.Key is not { } slotKey || !CryptographicOperations.FixedTimeEquals(slotKey, key)) throw new PublishingConflictException();
            return slot;
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            throw new PublishingConflictException();
        }
        finally
        {
            CryptographicOperations.ZeroMemory(readerKey);
        }
    }

    private static byte[] SealSlot(string code, string l, ReaderSlot slot)
    {
        var readerKey = ShareCode.ReaderKey(code);
        try
        {
            return VaultCrypto.Seal(readerKey, JsonSerializer.SerializeToUtf8Bytes(slot), ReaderContext(l));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(readerKey);
        }
    }

    /// <summary>
    /// A bundle's copy with notes taken out (Publish 2.0 decision 3): the same document, a copy <paramref name="change"/>
    /// makes from the stored one, the files only those notes used deleted, and those it <c>Moved</c> to a new index sealed
    /// again under it, as each is bound to its index. Nothing when the copy is gone or <paramref name="change"/> leaves it
    /// as it is.
    /// </summary>
    public async Task PruneCopyAsync(
        IClientSessionHandle session, string code, byte[] key,
        Func<PublishedCopy, (PublishedCopy Copy, IReadOnlyCollection<int> Freed, IReadOnlyList<(int From, int To)> Moved)?> change, CancellationToken ct)
    {
        var lookup = ShareCode.Lookup(code);
        var l = Convert.ToHexStringLower(lookup);
        if (await catalog.Publications.Find(session, P.Eq(d => d.Lookup, lookup)).FirstOrDefaultAsync(ct) is not { Kind: null } doc) return;
        var copy = JsonSerializer.Deserialize<PublishedCopy>(VaultCrypto.Open(key, doc.Blob, CopyContext(l))) ?? throw new PublishingConflictException();
        if (change(copy) is not { } pruned) return;
        var updated = await catalog.Publications.UpdateOneAsync(
            session, P.Eq(d => d.Id, doc.Id) & P.Eq(d => d.Blob, doc.Blob), Builders<PublicationDocument>.Update.Set(d => d.Blob, SealCopy(key, l, pruned.Copy)), cancellationToken: ct);
        if (updated.MatchedCount == 0) throw new PublishingConflictException();
        if (pruned.Freed.Count > 0)
        {
            await catalog.PublicationFiles.DeleteManyAsync(session, Files.Eq(d => d.Publication, doc.Id) & Files.In(d => d.Index, pruned.Freed), cancellationToken: ct);
        }

        // Each to a lower index, in order: the one it takes is freed or moved on already, as the index is unique.
        foreach (var (from, to) in pruned.Moved.OrderBy(m => m.From))
        {
            var file = Files.Eq(d => d.Publication, doc.Id) & Files.Eq(d => d.Index, from);
            if (await catalog.PublicationFiles.Find(session, file).FirstOrDefaultAsync(ct) is not { } moved) continue;
            var bytes = VaultCrypto.Open(key, moved.Blob, FileContext(l, from));
            await catalog.PublicationFiles.UpdateOneAsync(
                session, file, Builders<PublicationFileDocument>.Update.Set(d => d.Index, to).Set(d => d.Blob, VaultCrypto.Seal(key, bytes, FileContext(l, to))), cancellationToken: ct);
        }
    }

    /// <summary>The copy and its files; returns the publication's id (null if there was none) for
    /// <see cref="DeleteAiLinksAsync"/> once the transaction is committed.</summary>
    public async Task<ObjectId?> DeleteCopyAsync(IClientSessionHandle session, string code, CancellationToken ct)
    {
        var lookup = ShareCode.Lookup(code);
        if (await catalog.Publications.Find(session, P.Eq(d => d.Lookup, lookup)).FirstOrDefaultAsync(ct) is not { } doc) return null;
        await catalog.PublicationFiles.DeleteManyAsync(session, Files.Eq(d => d.Publication, doc.Id), cancellationToken: ct);
        await catalog.Publications.DeleteOneAsync(session, P.Eq(d => d.Id, doc.Id), cancellationToken: ct);
        return doc.Id;
    }

    /// <summary>The AI links of withdrawn publications, after the withdrawal's transaction: a link that opened a copy just
    /// before the commit goes too, and the transaction carries none of them (as VaultCatalog deletes a vault's). One left
    /// behind opens nothing without its publication's document, and expires within the hour.</summary>
    public async Task DeleteAiLinksAsync(IReadOnlyCollection<ObjectId> publications, CancellationToken ct)
    {
        if (publications.Count == 0) return;
        try
        {
            await catalog.AiLinks.DeleteManyAsync(A.In(d => d.Publication, publications), ct);
        }
        catch (Exception e) when (e is MongoException or TimeoutException)
        {
            // The withdrawal is committed and stands; what is left expires.
        }
    }

    /// <summary>Every copy of the vaults with its files and AI links, without opening anything; returns how many documents
    /// went, as <see cref="VaultCatalog.DeleteVaultsAsync"/> counts them: the AI links left out, as there.</summary>
    public async Task<long> DeleteCopiesOfVaultsAsync(IClientSessionHandle session, IReadOnlyCollection<string> vaultIds, CancellationToken ct)
    {
        await catalog.AiLinks.DeleteManyAsync(session, A.In(d => d.Vault, vaultIds), cancellationToken: ct);
        var files = (await catalog.PublicationFiles.DeleteManyAsync(session, Files.In(d => d.Vault, vaultIds), cancellationToken: ct)).DeletedCount;
        return files + (await catalog.Publications.DeleteManyAsync(session, P.In(d => d.Vault, vaultIds), cancellationToken: ct)).DeletedCount;
    }

    /// <summary>The vaults' records, without opening them: with the copies gone, their entries would name dead links.</summary>
    public async Task DeleteRecordsOfVaultsAsync(IClientSessionHandle session, IReadOnlyCollection<string> vaultIds, CancellationToken ct) =>
        await catalog.Publishing.DeleteManyAsync(session, F.In(d => d.Vault, vaultIds), cancellationToken: ct);

    /// <summary>The copy under <paramref name="code"/>, with its document's id and its owner; null if no document has the
    /// code's lookup, or its reader slot or copy doesn't open.</summary>
    public async Task<(ObjectId Id, string Owner, PublishedCopy Copy)?> OpenCopyAsync(string code, CancellationToken ct) =>
        await OpenPublicationAsync(code, ct) is { } opened ? (opened.Id, opened.Owner, opened.Copy) : null;

    /// <summary>File <paramref name="index"/> of the copy under <paramref name="code"/>; null if the copy doesn't open, names
    /// no such file, or the file's document is missing or doesn't open at that index.</summary>
    public async Task<(byte[] Bytes, string MediaType)?> OpenFileAsync(string code, int index, CancellationToken ct) =>
        await OpenPublicationAsync(code, ct) is { } opened ? await OpenFileAsync(opened, index, ct) : null;

    /// <summary>As <see cref="OpenFileAsync(string, int, CancellationToken)"/>, of a copy already opened: only the file's
    /// document is read and opened. Only an image: a note's copy takes no other file (files spec, decision 6), and the
    /// reader and AI links serve what this gives inline.</summary>
    public async Task<(byte[] Bytes, string MediaType)?> OpenFileAsync(OpenedPublication opened, int index, CancellationToken ct) =>
        opened.Copy.Files.FirstOrDefault(f => f.Index == index) is { } file && ImageTypes.Contains(file.MediaType) && await OpenFileBytesAsync(opened.Id, opened.Key, opened.Lookup, index, ct) is { } bytes
            ? (bytes, file.MediaType)
            : null;

    private static readonly HashSet<string> ImageTypes = [.. AttachmentFormat.All.Where(f => f.Kind == AttachmentKind.Image).Select(f => f.MediaType)];

    /// <summary>File <paramref name="index"/> of a skill's copy already opened; null as <see cref="OpenFileAsync(OpenedPublication, int, CancellationToken)"/>.</summary>
    public async Task<(byte[] Bytes, string MediaType)?> OpenSkillFileAsync(OpenedSkill opened, int index, CancellationToken ct) =>
        opened.Copy.Files.FirstOrDefault(f => f.Index == index) is { } file && await OpenFileBytesAsync(opened.Id, opened.Key, opened.Lookup, index, ct) is { } bytes
            ? (bytes, file.MediaType)
            : null;

    private async Task<byte[]?> OpenFileBytesAsync(ObjectId publication, byte[] key, byte[] lookup, int index, CancellationToken ct)
    {
        var doc = await catalog.PublicationFiles.Find(Files.Eq(d => d.Publication, publication) & Files.Eq(d => d.Index, index)).FirstOrDefaultAsync(ct);
        if (doc is null) return null;
        try
        {
            return VaultCrypto.Open(key, doc.Blob, FileContext(Convert.ToHexStringLower(lookup), index));
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    /// <summary>The publication under <paramref name="code"/>, opened; null as <see cref="OpenCopyAsync"/>, and for a skill's
    /// copy, which only <see cref="OpenSkillAsync"/> opens.</summary>
    public async Task<OpenedPublication?> OpenPublicationAsync(string code, CancellationToken ct)
    {
        // A note's copy has no kind.
        if (await FindAsync(code, ct) is not { } doc || doc.Kind is not null) return null;
        return Open(code, doc, (key, l) => JsonSerializer.Deserialize<PublishedCopy>(VaultCrypto.Open(key, doc.Blob, CopyContext(l))),
            (slot, copy) => new OpenedPublication(doc.Id, slot.Owner, copy, slot.Key, doc.Lookup) { Lock = slot.Lock });
    }

    /// <summary>The skill's copy under <paramref name="code"/>, opened; null if no document has the code's lookup, it is a
    /// note's, or its reader slot or copy doesn't open.</summary>
    public async Task<OpenedSkill?> OpenSkillAsync(string code, CancellationToken ct)
    {
        if (await FindAsync(code, ct) is not { } doc || doc.Kind != PublicationKinds.Skill) return null;
        return Open(code, doc, (key, l) => JsonSerializer.Deserialize<PublishedSkillCopy>(VaultCrypto.Open(key, doc.Blob, SkillContext(l))),
            (slot, copy) => new OpenedSkill(doc.Id, slot.Owner, copy, slot.Key, doc.Lookup));
    }

    /// <summary>The document of the code's lookup, unless its link expired (ADR 0128): then it reads as a withdrawn one.</summary>
    private async Task<PublicationDocument?> FindAsync(string code, CancellationToken ct) =>
        await catalog.Publications.Find(P.Eq(d => d.Lookup, ShareCode.Lookup(code)) & Live).FirstOrDefaultAsync(ct);

    private FilterDefinition<PublicationDocument> Live => P.Eq(d => d.ExpiresAt, null) | P.Gt(d => d.ExpiresAt, catalog.Now);

    /// <summary>The reader slot opened with the code's reader key, then the copy with the publication key it holds.</summary>
    private static T? Open<TCopy, T>(string code, PublicationDocument doc, Func<byte[], string, TCopy?> copyOf, Func<ReaderSlot, TCopy, T> opened)
        where TCopy : class where T : class
    {
        var l = Convert.ToHexStringLower(doc.Lookup);
        var readerKey = ShareCode.ReaderKey(code);
        try
        {
            var slot = JsonSerializer.Deserialize<ReaderSlot>(VaultCrypto.Open(readerKey, doc.Reader, ReaderContext(l)));
            if (slot?.Key is not { } key || slot.Owner is null) return null;
            return copyOf(key, l) is { } copy ? opened(slot, copy) : null;
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(readerKey);
        }
    }

    /// <summary>A new AI link to the copy opened (AI link spec §3.4): its token and when it expires; null if the
    /// publication's document is gone. Its slot holds the publication key and the owner's id under the token's key,
    /// bound to <c>ai-link:{L}:{publication id}</c>, L the token's lookup id.</summary>
    public async Task<(string Token, DateTime ExpiresAt)?> CreateAiLinkAsync(OpenedPublication opened, CancellationToken ct)
    {
        var vault = await catalog.Publications.Find(P.Eq(d => d.Id, opened.Id)).Project(d => d.Vault).FirstOrDefaultAsync(ct);
        if (vault is null) return null;
        var token = AiLinkToken.New();
        var lookup = AiLinkToken.Lookup(token);
        var key = AiLinkToken.Key(token);
        var plain = JsonSerializer.SerializeToUtf8Bytes(new AiLinkSlot(opened.Key, opened.Owner));
        byte[] slot;
        try
        {
            slot = VaultCrypto.Seal(key, plain, AiLinkContext(Convert.ToHexStringLower(lookup), opened.Id));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(plain);
        }

        // In whole milliseconds, as MongoDB keeps it: the answer names the expiry the document has.
        var now = catalog.Now + AiLinkToken.Lifetime;
        var expiresAt = new DateTime(now.Ticks - now.Ticks % TimeSpan.TicksPerMillisecond, DateTimeKind.Utc);
        try
        {
            await catalog.AiLinks.InsertOneAsync(
                new AiLinkDocument { Id = ObjectId.GenerateNewId(), Vault = vault, Publication = opened.Id, Lookup = lookup, Slot = slot, ExpiresAt = expiresAt },
                cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            // Without the driver's exception: its message names the lookup id.
            throw new InvalidOperationException("An AI link's lookup id is taken.");
        }

        // The oldest give way beyond the cap (by id: made in order). Not cancelled by the reader leaving, so the cap holds.
        var of = A.Eq(d => d.Publication, opened.Id);
        if (await catalog.AiLinks.CountDocumentsAsync(of, cancellationToken: CancellationToken.None) > AiLinkToken.LivePerPublication)
        {
            var surplus = await catalog.AiLinks.Find(of).SortByDescending(d => d.Id).Skip(AiLinkToken.LivePerPublication)
                .Project(d => d.Id).ToListAsync(CancellationToken.None);
            await catalog.AiLinks.DeleteManyAsync(A.In(d => d.Id, surplus), CancellationToken.None);
        }

        return (token, expiresAt);
    }

    /// <summary>The copy the AI link <paramref name="token"/> (normalised, <see cref="AiLinkToken.Parse"/>) opens, with the link's document id; null if no unexpired document has the token's
    /// lookup, its slot doesn't open, or the publication is gone, a skill's, or its copy doesn't open. The request count
    /// is <see cref="CountAiLinkAsync"/>'s.</summary>
    public async Task<(OpenedPublication Opened, ObjectId Id)?> OpenAiLinkAsync(string token, CancellationToken ct)
    {
        var link = await catalog.AiLinks.Find(A.Eq(d => d.Lookup, AiLinkToken.Lookup(token)) & A.Gt(d => d.ExpiresAt, catalog.Now)).FirstOrDefaultAsync(ct);
        if (link is null) return null;
        AiLinkSlot? slot;
        var key = AiLinkToken.Key(token);
        try
        {
            slot = JsonSerializer.Deserialize<AiLinkSlot>(VaultCrypto.Open(key, link.Slot, AiLinkContext(Convert.ToHexStringLower(link.Lookup), link.Publication)));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }

        if (slot?.Key is not { } publicationKey || slot.Owner is not { } owner) return null;
        // A note's copy has no kind.
        var doc = await catalog.Publications.Find(P.Eq(d => d.Id, link.Publication) & Live).FirstOrDefaultAsync(ct);
        if (doc is null || doc.Kind is not null)
        {
            CryptographicOperations.ZeroMemory(publicationKey);
            return null;
        }

        try
        {
            if (JsonSerializer.Deserialize<PublishedCopy>(VaultCrypto.Open(publicationKey, doc.Blob, CopyContext(Convert.ToHexStringLower(doc.Lookup)))) is { } copy)
                return (new OpenedPublication(doc.Id, owner, copy, publicationKey, doc.Lookup), link.Id);
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
        }

        CryptographicOperations.ZeroMemory(publicationKey);
        return null;
    }

    /// <summary>Counts a request of the AI link <paramref name="id"/>, in one update, only while it is unexpired and under
    /// <paramref name="ceiling"/>; returns whether it was.</summary>
    public async Task<bool> CountAiLinkAsync(ObjectId id, int ceiling, CancellationToken ct) =>
        (await catalog.AiLinks.UpdateOneAsync(
            A.Eq(d => d.Id, id) & A.Gt(d => d.ExpiresAt, catalog.Now) & A.Lt(d => d.Count, ceiling),
            Builders<AiLinkDocument>.Update.Inc(d => d.Count, 1),
            cancellationToken: ct)).ModifiedCount == 1;

    private async Task InsertFilesAsync(IClientSessionHandle session, string vaultId, ObjectId publication, string l, byte[] key, IReadOnlyList<byte[]> files, CancellationToken ct)
    {
        if (files.Count == 0) return;
        await catalog.PublicationFiles.InsertManyAsync(
            session,
            files.Select((bytes, n) => new PublicationFileDocument { Id = ObjectId.GenerateNewId(), Vault = vaultId, Publication = publication, Index = n, Blob = VaultCrypto.Seal(key, bytes, FileContext(l, n)) }),
            cancellationToken: ct);
    }

    private static byte[] SealCopy(byte[] key, string l, PublishedCopy copy) => VaultCrypto.Seal(key, JsonSerializer.SerializeToUtf8Bytes(copy), CopyContext(l));

    private static byte[] SealSkill(byte[] key, string l, PublishedSkillCopy copy) => VaultCrypto.Seal(key, JsonSerializer.SerializeToUtf8Bytes(copy), SkillContext(l));

    private static string ReaderContext(string l) => $"publication:{l}:reader";

    private static string CopyContext(string l) => $"publication:{l}:copy";

    private static string SkillContext(string l) => $"publication:{l}:skill";

    private static string FileContext(string l, int n) => $"publication:{l}:file:{n}";

    private static string AiLinkContext(string l, ObjectId publication) => $"ai-link:{l}:{publication}";
}

/// <summary>A copy opened with its code (<see cref="PublicationStore.OpenPublicationAsync"/>): its document's id, its
/// owner and the copy, and what opens its files without opening the copy again. Holds the publication key: kept for a
/// request, never stored or logged.</summary>
internal sealed class OpenedPublication(ObjectId id, string owner, PublishedCopy copy, byte[] key, byte[] lookup)
{
    public ObjectId Id { get; } = id;

    public string Owner { get; } = owner;

    public PublishedCopy Copy { get; } = copy;

    internal byte[] Key { get; } = key;

    internal byte[] Lookup { get; } = lookup;

    /// <summary>The reader password's lock, if the link has one (ADR 0128): the reader endpoint asks for it.</summary>
    internal ReaderLock? Lock { get; init; }
}

/// <summary>A skill's copy opened with its code (<see cref="PublicationStore.OpenSkillAsync"/>), as
/// <see cref="OpenedPublication"/> is a note's. Holds the publication key: kept for a request, never stored or logged.</summary>
internal sealed class OpenedSkill(ObjectId id, string owner, PublishedSkillCopy copy, byte[] key, byte[] lookup)
{
    public ObjectId Id { get; } = id;

    public string Owner { get; } = owner;

    public PublishedSkillCopy Copy { get; } = copy;

    internal byte[] Key { get; } = key;

    internal byte[] Lookup { get; } = lookup;
}
