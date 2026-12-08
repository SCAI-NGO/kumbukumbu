// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Sharing;

/// <summary>
/// The memberships of shared vaults (collab design §2): who may reach which vault of whom, with which role. Plain
/// fields, read on every request that touches a shared vault (<see cref="VaultCatalog.OpenForUserAsync"/>).
/// </summary>
public sealed partial class Memberships(
    IMongoDatabase db, VaultCatalog catalog, ServerSecret secret, IOptions<KumbuOptions> options, TimeProvider time, ILogger<Memberships> log)
{
    internal const string CollectionName = "memberships";

    private volatile bool _ready;

    internal ILogger Log => log;

    /// <summary>The users' keypairs; internal, for the tests' hooks.</summary>
    internal MemberKeys Keys { get; } = new(db);

    /// <summary>For tests: called with <c>"inside-grant"</c> once the grant's writes are done, before the commit, and in
    /// an acceptance with <c>"accept-before-user"</c> before the user document is written and <c>"inside-accept"</c>
    /// before the commit; an exception thrown there is a crash at that point.</summary>
    internal Func<string, Task>? FaultAt { get; set; }

    internal IMongoCollection<MembershipDocument> Docs { get; } = db.GetCollection<MembershipDocument>(CollectionName);

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    internal const string LabelPurpose = "kumbu/v1/membership-label";
    internal const string WritersPurpose = "kumbu/v1/membership-writers";
    internal const string WriterIdsPurpose = "kumbu/v1/membership-writer-ids";
    internal const string PinPurpose = "kumbu/v1/membership-pin";

    /// <summary>What the member's sessions are in <c>writerIds</c>, in place of a credential id: all her sessions on the
    /// vault write under one writer id of the membership (collab design §8.1).</summary>
    internal const string SessionWriter = "session";

    /// <summary>At most this many pending memberships per vault (concept §10.6), redeemed but unconfirmed ones included.</summary>
    public const int PendingLimit = 10;

    /// <summary>The statuses that count towards the member limit: tombstones don't.</summary>
    private static readonly string[] Live = [MembershipStatus.Pending, MembershipStatus.Active];

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    private int MemberLimit => options.Value.Vaults.MemberLimit;

    /// <summary>
    /// Makes <paramref name="memberId"/> an active member of <paramref name="vaultId"/>, which <paramref name="ownerId"/>
    /// owns, under <paramref name="alias"/> (the member's name for it) and <paramref name="label"/> (the owner's for
    /// the member). One transaction: the member's keypair if she has none yet, the membership, with its label and its
    /// empty writers sealed under the vault key, the member slot (<see cref="VaultCatalog.MemberSlot"/>) and a write to
    /// the vault document, which makes two grants at once conflict, so the member limit, counted inside, holds, and to the
    /// member's user document, conditioned on her user key (<see cref="CredentialsChangedException"/> if it isn't hers
    /// any more). The core of an acceptance; returns the
    /// membership's id. <see cref="NotPermittedException"/> for the owner as member, <see cref="MemberLimitException"/>
    /// at the limit, <see cref="AlreadyMemberException"/>, <see cref="VaultNameTakenException"/> if the member has a
    /// vault or an alias of that name; nothing is written then.
    /// </summary>
    public async Task<string> GrantAsync(
        string ownerId, byte[] ownerKey, string vaultId, string memberId, byte[] memberKey, string alias, string label, MemberRole role, CancellationToken ct)
    {
        if (string.Equals(ownerId, memberId, StringComparison.Ordinal)) throw new NotPermittedException("You can't be a member of your own vault.");
        await EnsureReadyAsync(ct);
        var vaultKey = await catalog.OwnerVaultKeyAsync(ownerId, ownerKey, vaultId, ct);
        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        using var session = await catalog.StartSessionAsync(ct);
        // Retried on a write conflict: another grant on the vault, or a re-keying's start or finish.
        await session.RunTransactionAsync(
            async (s, token) =>
            {
                // Her user document first, conditioned on her user key (§13 M8): a rotation of it or her account's deletion
                // at the same time conflicts, so no slot commits wrapped to her old public key under her old lookup.
                await CountAcceptedAsync(s, memberId, memberKey, token);
                // Her keypair, if she has none, in this transaction (collab design §5.1): an invitation never waits for one,
                // and a crash leaves neither a keypair without the grant nor a slot without a keypair.
                var memberPublic = await MemberPublicKeyAsync(s, memberId, memberKey, token);
                var doc = NewMembership(vaultId, ownerId, memberId, memberPublic, vaultKey, id, label, role);
                // The provider she is taken to have seen, as an acceptance records it (collab design §8.5).
                doc.ProviderSeen = (await catalog.InviteMetaAsync(s, vaultId, vaultKey, token))?.EmbeddingProvider;
                var slot = catalog.MemberSlot(vaultId, id, memberId, memberKey, memberPublic, vaultKey, alias);
                await GrantInAsync(s, ownerId, ownerKey, vaultKey, doc, slot, alias, token);
                if (FaultAt is { } fault) await fault("inside-grant");
                return true;
            },
            cancellationToken: ct);
        log.LogInformation("Vault {VaultId} is shared with user {UserId} as membership {MembershipId}", vaultId, memberId, id);
        return id;
    }

    /// <summary>A grant's membership, not stored here.</summary>
    private MembershipDocument NewMembership(string vaultId, string ownerId, string memberId, byte[] memberPublic, byte[] vaultKey, string id, string label, MemberRole role)
    {
        var now = Now;
        return new MembershipDocument
        {
            Id = id,
            Vault = vaultId,
            Owner = ownerId,
            Member = memberId,
            Role = MemberRoles.ToText(role),
            Status = MembershipStatus.Active,
            Label = VaultCatalog.SealForVault(vaultKey, vaultId, LabelPurpose, Encoding.UTF8.GetBytes(label), $"membership-label:{vaultId}:{id}"),
            Writers = VaultCatalog.SealForVault(vaultKey, vaultId, WritersPurpose, JsonSerializer.SerializeToUtf8Bytes(new Dictionary<string, string>()), $"membership-writers:{vaultId}:{id}"),
            WriterIds = VaultCatalog.SealForVault(
                vaultKey, vaultId, WriterIdsPurpose, JsonSerializer.SerializeToUtf8Bytes(new Dictionary<string, string> { [NewWriterId()] = SessionWriter }), $"membership-writer-ids:{vaultId}:{id}"),
            // The key the slot is wrapped to, pinned under the vault key: the only key a re-key or a rotation wraps to (§5.4).
            Pin = SealPin(vaultKey, vaultId, id, memberId, memberPublic),
            CreatedAt = now,
            AcceptedAt = now,
            Revision = 0,
        };
    }

    /// <summary>
    /// The public key a member slot for <paramref name="memberId"/> is wrapped to (collab design §5.4): derived from
    /// her private key, opened with her user key, never read from her user document, where a database-level attacker
    /// could have put his own. She gets a keypair here if she has none yet. <see cref="CryptographicException"/> if
    /// her private key doesn't open: then no slot is made. Inside <paramref name="session"/>'s transaction.
    /// </summary>
    private async Task<byte[]> MemberPublicKeyAsync(IClientSessionHandle session, string memberId, byte[] memberKey, CancellationToken ct)
    {
        var user = await Keys.EnsureAsync(session, memberId, memberKey, ct) ?? throw new ArgumentException("There is no such user.", nameof(memberId));
        try
        {
            using var privateKey = MemberKeys.OpenPrivate(user, memberKey);
            // EnsureAsync gave her an ML-KEM key: a grant's slot is always hybrid (ADR 0149).
            if (privateKey.Kem is null) throw new CryptographicException("The user has no ML-KEM key.");
            return MemberKeys.PublicFromPrivate(privateKey);
        }
        catch (CryptographicException)
        {
            log.LogWarning("The private key of user {UserId} does not open; nothing is shared with them", memberId);
            throw;
        }
    }

    /// <summary>
    /// A membership's <c>pin</c> (collab design §2.1, §5.4): the member's public key with what it is the key of, sealed
    /// under <paramref name="vaultKey"/>, bound to the vault and the membership. Written at acceptance from the keypair
    /// the member's session just unwrapped, never from her user document. Its algorithm follows the key: 2 for a hybrid
    /// key, 1 for a P-256 key alone (a pin from before the member's first sign-in after 1.0.0, kept at a re-key).
    /// </summary>
    internal static byte[] SealPin(byte[] vaultKey, string vaultId, string membershipId, string memberId, byte[] publicKey) =>
        VaultCatalog.SealForVault(
            vaultKey, vaultId, PinPurpose,
            JsonSerializer.SerializeToUtf8Bytes(new MembershipPin(membershipId, vaultId, memberId, publicKey.Length == MemberSlotCrypto.HybridPublicKeySize ? MemberSlotCrypto.Hybrid : MemberSlotCrypto.P256, publicKey)),
            PinContext(vaultId, membershipId));

    private static string PinContext(string vaultId, string membershipId) => $"membership-pin:{vaultId}:{membershipId}";

    /// <summary>
    /// The public key pinned in <paramref name="membership"/>: the only source of a key to wrap a member slot to after
    /// the grant (HARD RULE 3, collab design §5.4). Null unless the pin opens under <paramref name="vaultKey"/> and names
    /// this membership, its vault and its member, with a known algorithm and a valid key of it (a hybrid key for 2, a point
    /// on the curve for 1); never a key the database names in plain (the user document's <c>publicKey</c>).
    /// </summary>
    internal static byte[]? PinnedKey(MembershipDocument membership, byte[] vaultKey)
    {
        if (membership.Pin is not { } sealedPin || membership.Member is not { } member) return null;
        try
        {
            var pin = JsonSerializer.Deserialize<MembershipPin>(VaultCatalog.OpenForVault(vaultKey, membership.Vault, PinPurpose, sealedPin, PinContext(membership.Vault, membership.Id)));
            if (pin is null || pin.MembershipId != membership.Id || pin.Vault != membership.Vault || pin.Member != member) return null;
            switch (pin.Alg)
            {
                case MemberSlotCrypto.Hybrid:
                    MemberSlotCrypto.RequireHybrid(pin.PublicKey);
                    return pin.PublicKey;
                case MemberSlotCrypto.P256:
                    MemberSlotCrypto.RequireOnCurve(pin.PublicKey);
                    return pin.PublicKey;
                default:
                    return null;
            }
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Wraps the vault key again to the key pinned in <paramref name="membership"/> (<see cref="PinnedKey"/>, opened
    /// under <paramref name="vaultKey"/>), inside <paramref name="session"/>'s transaction: <paramref name="newVaultKey"/>
    /// for a re-key's finish, else <paramref name="vaultKey"/>. The shared seam of the member's rotation and the re-key
    /// finish; nothing else wraps a member slot after the grant. Only the membership's existing member slot is
    /// rewritten, never one created. Without a valid pin, the membership's member slots are deleted and logged as
    /// damaged. Returns the pinned key, or null if there was none (or no member slot to rewrap).
    /// </summary>
    internal Task<byte[]?> WrapToPinAsync(IClientSessionHandle session, MembershipDocument membership, byte[] vaultKey, byte[]? newVaultKey, CancellationToken ct) =>
        WrapToPinAsync(db, log, session, membership, vaultKey, newVaultKey, null, ct);

    /// <summary>
    /// As the instance method, on the collections, for <see cref="UserKeyRotation"/>, which can't depend on this class.
    /// With <paramref name="rotation"/>, the member's own rotation (collab design §5.1): the pin must name her old public
    /// key, or it counts as damaged; the slot is wrapped to her new public key instead, and only where it still holds
    /// what her old private key opened. The caller then seals the pin again for the new key.
    /// </summary>
    internal static async Task<byte[]?> WrapToPinAsync(
        IMongoDatabase db, ILogger log, IClientSessionHandle session, MembershipDocument membership, byte[] vaultKey, byte[]? newVaultKey, PinRotation? rotation,
        CancellationToken ct)
    {
        var slotDocs = db.GetCollection<SlotDocument>("slots");
        var f = Builders<SlotDocument>.Filter;
        var slots = f.Eq(s => s.Kind, SlotDocument.Member) & f.Eq(s => s.Membership, membership.Id);
        if (PinnedKey(membership, vaultKey) is not { } pinned || (rotation is not null && !CryptographicOperations.FixedTimeEquals(pinned, rotation.OldPublicKey)))
        {
            var deleted = await slotDocs.DeleteManyAsync(session, slots, cancellationToken: ct);
            log.LogWarning(
                "Membership {MembershipId} of vault {VaultId} has no valid pin: damaged; its {Count} member slots were deleted", membership.Id, membership.Vault, deleted.DeletedCount);
            return null;
        }

        // Every member slot of the membership on its vault: a second one written to the database gets the pinned key too.
        var target = slots & f.Eq(s => s.Vault, membership.Vault);
        if (rotation is not null) target &= f.Eq(s => s.Wrapped, rotation.OldWrapped);
        var updated = await slotDocs.UpdateManyAsync(
            session,
            target,
            Builders<SlotDocument>.Update.Set(s => s.Wrapped, WrapTo(rotation?.NewPublicKey ?? pinned, newVaultKey ?? vaultKey, VaultCatalog.MemberSlotContext(membership.Vault, membership.Id))),
            cancellationToken: ct);
        return updated.MatchedCount > 0 ? pinned : null;
    }

    /// <summary>
    /// A member slot wrapped to the key a pin names, with the pin's algorithm (ADR 0149): hybrid for a hybrid key; P-256
    /// alone only for a pin from before the member's first sign-in after 1.0.0, the one case a slot is still written so,
    /// because her ML-KEM key may come from nowhere but her own session (§5.4). Her next sign-in moves it to hybrid
    /// (<see cref="MemberSlotUpgrade"/>).
    /// </summary>
    private static byte[] WrapTo(byte[] pinned, byte[] vaultKey, string aad) =>
        pinned.Length == MemberSlotCrypto.HybridPublicKeySize
            ? MemberSlotCrypto.WrapHybrid(pinned, vaultKey, aad)
            : MemberSlotCrypto.WrapP256Pending(pinned, vaultKey, aad);

    /// <summary>
    /// The memberships' part of a re-keying's start (collab design §7.1), inside its transaction: the invitations nobody
    /// redeemed are withdrawn (an outstanding link can't be wrapped again) and those redeemed but not confirmed are
    /// declined (the redeemer of a link the owner hasn't vouched for gets no new key), each <c>revoked</c> without lookup,
    /// expiry and pin, with its event for the owner; their invite and member slots go, and so does every member slot
    /// of the vault without an active membership. Every membership of the vault gets <c>revision</c> raised, so a write
    /// that read one before the start conflicts. Returns the active memberships' revisions as they are now, for the
    /// finish (<see cref="FinishRekeyAsync"/>), and the ids withdrawn and declined. Idempotent: a resumed run finds
    /// nothing to end.
    /// </summary>
    internal static async Task<StartedRekey> StartRekeyAsync(IMongoDatabase db, IClientSessionHandle s, string vaultId, DateTime now, CancellationToken ct)
    {
        var docs = db.GetCollection<MembershipDocument>(CollectionName);
        var f = Builders<MembershipDocument>.Filter;
        var pending = await docs.Find(s, f.Eq(m => m.Vault, vaultId) & f.Eq(m => m.Status, MembershipStatus.Pending)).Project(m => new { m.Id, m.Member }).ToListAsync(ct);
        var withdrawn = pending.Where(m => m.Member is null).Select(m => m.Id).ToList();
        var declined = pending.Where(m => m.Member is not null).Select(m => m.Id).ToList();
        if (pending.Count > 0)
        {
            await docs.UpdateManyAsync(
                s,
                f.Eq(m => m.Vault, vaultId) & f.Eq(m => m.Status, MembershipStatus.Pending),
                Builders<MembershipDocument>.Update
                    .Set(m => m.Status, MembershipStatus.Revoked).Set(m => m.RevokedAt, now)
                    .Unset(m => m.InviteLookup).Unset(m => m.ExpiresAt).Unset(m => m.Pin)
                    // Their only ways in go below, in this transaction: nothing is left for the cleanup.
                    .Set(m => m.CleanedAt, now),
                cancellationToken: ct);
            foreach (var id in withdrawn) await VaultEvents.RecordAsync(db, s, vaultId, VaultEvents.InvitationWithdrawn, id, now, null, ct);
            foreach (var id in declined) await VaultEvents.RecordAsync(db, s, vaultId, VaultEvents.InvitationDeclined, id, now, null, ct);
        }

        await docs.UpdateManyAsync(s, f.Eq(m => m.Vault, vaultId), Builders<MembershipDocument>.Update.Inc(m => m.Revision, 1), cancellationToken: ct);
        var active = (await docs.Find(s, f.Eq(m => m.Vault, vaultId) & f.Eq(m => m.Status, MembershipStatus.Active)).Project(m => new { m.Id, m.Revision }).ToListAsync(ct))
            .ToDictionary(m => m.Id, m => m.Revision, StringComparer.Ordinal);

        // Invite slots, and member slots of anything but an active membership: a declined redeemer's, and one a
        // revocation's cleanup hasn't reached yet. Only the active members' slots stay, wrapped again by the finish.
        var sl = Builders<SlotDocument>.Filter;
        await db.GetCollection<SlotDocument>("slots").DeleteManyAsync(
            s,
            sl.Eq(x => x.Vault, vaultId) & (sl.Eq(x => x.Kind, SlotDocument.Invite) | (sl.Eq(x => x.Kind, SlotDocument.Member) & sl.Nin(x => x.Membership, active.Keys))),
            cancellationToken: ct);
        return new StartedRekey(active, withdrawn, declined);
    }

    /// <summary>
    /// The memberships' part of a re-keying's finish (collab design §7.1, §5.4, §13 C1 and L1), inside the transaction
    /// that wraps the owner's slot to <paramref name="newKey"/>. Every active membership, re-read and written with a
    /// filter on its status and the revision in <paramref name="expected"/>: its member slot is wrapped to the key its
    /// pin holds under <paramref name="oldKey"/> (<see cref="WrapToPinAsync"/>; one without a valid pin loses its slot,
    /// logged as damaged), and its pin, label, writers and writer ids are sealed again under the new key, with
    /// <c>revision</c> raised. A tombstone keeps its label and writers, sealed again, so the owner still reads
    /// "Bob (left) · Claude". No member slot is ever created; one left without an active membership goes.
    /// <see cref="MembershipsChangedException"/> if an active membership isn't as expected (a revocation, departure,
    /// role change or rotation committed during the run), or another is active: the transaction aborts.
    /// </summary>
    internal static async Task FinishRekeyAsync(
        IMongoDatabase db, ILogger log, IClientSessionHandle s, string vaultId, byte[] oldKey, byte[] newKey, IReadOnlyDictionary<string, int> expected,
        CancellationToken ct)
    {
        var docs = db.GetCollection<MembershipDocument>(CollectionName);
        var f = Builders<MembershipDocument>.Filter;
        var all = await docs.Find(s, f.Eq(m => m.Vault, vaultId)).ToListAsync(ct);
        var active = all.Where(m => m.Status == MembershipStatus.Active).ToList();
        if (!active.Select(m => m.Id).ToHashSet(StringComparer.Ordinal).SetEquals(expected.Keys)) throw new MembershipsChangedException();

        foreach (var read in active)
        {
            var bound = f.Eq(m => m.Id, read.Id) & f.Eq(m => m.Vault, vaultId) & f.Eq(m => m.Status, MembershipStatus.Active) & f.Eq(m => m.Revision, expected[read.Id]);
            var doc = await docs.Find(s, bound).FirstOrDefaultAsync(ct) ?? throw new MembershipsChangedException();
            var update = Resealed(log, doc, oldKey, newKey).Inc(m => m.Revision, 1);
            var pinned = PinnedKey(doc, oldKey);
            await WrapToPinAsync(db, log, s, doc, oldKey, newKey, null, ct);
            update = pinned is null ? update.Unset(m => m.Pin) : update.Set(m => m.Pin, SealPin(newKey, vaultId, doc.Id, doc.Member!, pinned));
            if ((await docs.UpdateOneAsync(s, bound, update, cancellationToken: ct)).MatchedCount != 1) throw new MembershipsChangedException();
        }

        foreach (var doc in all.Where(m => m.Status != MembershipStatus.Active))
        {
            // Nothing writes a tombstone but its cleanup, which leaves these fields alone; the filter keeps it so.
            await docs.UpdateOneAsync(
                s, f.Eq(m => m.Id, doc.Id) & f.Eq(m => m.Status, doc.Status) & f.Eq(m => m.Revision, doc.Revision),
                Resealed(log, doc, oldKey, newKey).Unset(m => m.Pin).Inc(m => m.Revision, 1), cancellationToken: ct);
        }

        // A revocation whose cleanup hasn't run yet: its member slot would hold the old key, and goes now.
        var sl = Builders<SlotDocument>.Filter;
        var stray = await db.GetCollection<SlotDocument>("slots").DeleteManyAsync(
            s, sl.Eq(x => x.Vault, vaultId) & sl.Eq(x => x.Kind, SlotDocument.Member) & sl.Nin(x => x.Membership, expected.Keys), cancellationToken: ct);
        if (stray.DeletedCount > 0) log.LogInformation("Vault {VaultId} had {Count} member slots without an active membership; they were deleted with its re-keying", vaultId, stray.DeletedCount);
    }

    /// <summary>A membership's label, writers and writer ids, opened under <paramref name="oldKey"/> and sealed under
    /// <paramref name="newKey"/>; one that doesn't open is left as it is (it opened nothing before either), logged.</summary>
    private static UpdateDefinition<MembershipDocument> Resealed(ILogger log, MembershipDocument doc, byte[] oldKey, byte[] newKey)
    {
        var update = Builders<MembershipDocument>.Update;
        var fields = new List<UpdateDefinition<MembershipDocument>>();
        if (Reseal(LabelPurpose, doc.Label, "membership-label") is { } label) fields.Add(update.Set(m => m.Label, label));
        if (Reseal(WritersPurpose, doc.Writers, "membership-writers") is { } writers) fields.Add(update.Set(m => m.Writers, writers));
        if (Reseal(WriterIdsPurpose, doc.WriterIds, "membership-writer-ids") is { } writerIds) fields.Add(update.Set(m => m.WriterIds, writerIds));
        return fields.Count == 0 ? update.Set(m => m.Vault, doc.Vault) : update.Combine(fields);

        byte[]? Reseal(string purpose, byte[] sealedBlob, string context)
        {
            var aad = $"{context}:{doc.Vault}:{doc.Id}";
            try
            {
                return VaultCatalog.SealForVault(newKey, doc.Vault, purpose, VaultCatalog.OpenForVault(oldKey, doc.Vault, purpose, sealedBlob, aad), aad);
            }
            catch (CryptographicException)
            {
                log.LogWarning("The {Field} of membership {MembershipId} of vault {VaultId} does not open; it is left as it is", context, doc.Id, doc.Vault);
                return null;
            }
        }
    }

    /// <summary>The grant's writes, inside the caller's transaction.</summary>
    private async Task GrantInAsync(
        IClientSessionHandle s, string ownerId, byte[] ownerKey, byte[] vaultKey, MembershipDocument doc, SlotDocument slot, string alias, CancellationToken ct)
    {
        await MembershipsChangedAsync(s, doc.Vault, ct);
        // The key the slot wraps is still the vault's: no re-keying started or finished since it was opened.
        await catalog.RequireSameVaultKeysAsync(s, ownerId, ownerKey, new Dictionary<string, byte[]> { [doc.Vault] = vaultKey }, ct);
        await RequireUnderLimitsAsync(s, doc.Vault, pending: false, ct);

        try
        {
            await Docs.InsertOneAsync(s, doc, cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            throw new AlreadyMemberException();
        }

        await InsertMemberSlotAsync(s, slot, alias, ct);
    }

    /// <summary>The write to the vault document of every transaction that creates or activates a membership (collab
    /// design §13 M8): two at once conflict, so the limits counted after it hold. <see cref="VaultDeletedException"/>
    /// if the vault is gone.</summary>
    private async Task MembershipsChangedAsync(IClientSessionHandle s, string vaultId, CancellationToken ct)
    {
        var vault = await catalog.Vaults.UpdateOneAsync(
            s, v => v.Id == vaultId, Builders<VaultDocument>.Update.Inc(v => v.MembershipsChanged, 1), cancellationToken: ct);
        if (vault.MatchedCount == 0) throw new VaultDeletedException();
    }

    /// <summary>
    /// Inside the transaction, after <see cref="MembershipsChangedAsync"/>: room for one more membership of the vault
    /// (<see cref="MemberLimit"/> pending and active ones), and with <paramref name="pending"/> for one more pending one
    /// (<see cref="PendingLimit"/>, redeemed but unconfirmed ones included).
    /// </summary>
    private async Task RequireUnderLimitsAsync(IClientSessionHandle s, string vaultId, bool pending, CancellationToken ct)
    {
        var f = Builders<MembershipDocument>.Filter;
        var live = await Docs.CountDocumentsAsync(s, f.Eq(m => m.Vault, vaultId) & f.In(m => m.Status, Live), cancellationToken: ct);
        if (live >= MemberLimit) throw new MemberLimitException(MemberLimit);
        if (!pending) return;
        var open = await Docs.CountDocumentsAsync(s, f.Eq(m => m.Vault, vaultId) & f.Eq(m => m.Status, MembershipStatus.Pending), cancellationToken: ct);
        if (open >= PendingLimit) throw new PendingLimitException(PendingLimit);
    }

    /// <summary>The member slot, inside the transaction: the name index refuses an alias the member already has as a
    /// vault name or another alias (<see cref="VaultNameTakenException"/>), which aborts the whole transaction.</summary>
    private async Task InsertMemberSlotAsync(IClientSessionHandle s, SlotDocument slot, string alias, CancellationToken ct)
    {
        try
        {
            await catalog.Slots.InsertOneAsync(s, slot, cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            throw new VaultNameTakenException(alias);
        }
    }

    /// <summary>
    /// Inside the transaction that stores a member's new credential slot derived through <paramref name="membershipId"/>
    /// (collab design §3.4): the membership, if it is still active and on <paramref name="vaultId"/>, gets the
    /// credential's display name in its sealed <c>writers</c> and a fresh writer id for it in <c>writerIds</c>, with
    /// <c>revision</c> raised; the update's filter on <c>status == active</c> is the check, so a revocation that
    /// committed first refuses the credential (<see cref="ArgumentException"/>, starting with <paramref name="noun"/>),
    /// and one that commits later conflicts with this write. The vault document is written too, so a deletion of the
    /// vault under way conflicts as well. <paramref name="displayName"/> is only the agent's or device's part of the
    /// name ("Claude", "Laptop"), never a device key's full name, which holds the member's alias.
    /// </summary>
    internal static async Task RecordCredentialAsync(
        IMongoDatabase db, IClientSessionHandle s, string membershipId, string vaultId, string credentialId, string displayName, byte[] vaultKey, string noun,
        CancellationToken ct)
    {
        var docs = db.GetCollection<MembershipDocument>(CollectionName);
        var f = Builders<MembershipDocument>.Filter;
        var refused = new ArgumentException($"{noun} can only be given vaults of your own or shared with you.", "vaults");
        // Read whatever its status: the update below decides.
        var doc = await docs.Find(s, f.Eq(m => m.Id, membershipId) & f.Eq(m => m.Vault, vaultId)).FirstOrDefaultAsync(ct) ?? throw refused;
        var writers = JsonSerializer.Deserialize<Dictionary<string, string>>(
            VaultCatalog.OpenForVault(vaultKey, vaultId, WritersPurpose, doc.Writers, $"membership-writers:{vaultId}:{membershipId}"))!;
        var writerIds = JsonSerializer.Deserialize<Dictionary<string, string>>(
            VaultCatalog.OpenForVault(vaultKey, vaultId, WriterIdsPurpose, doc.WriterIds, $"membership-writer-ids:{vaultId}:{membershipId}"))!;
        writers[credentialId] = displayName;
        // One writer id per credential: a connection consented to again keeps its own.
        if (!writerIds.ContainsValue(credentialId)) writerIds[NewWriterId()] = credentialId;

        var updated = await docs.UpdateOneAsync(
            s,
            f.Eq(m => m.Id, membershipId) & f.Eq(m => m.Status, MembershipStatus.Active) & f.Eq(m => m.Revision, doc.Revision),
            Builders<MembershipDocument>.Update
                .Set(m => m.Writers, VaultCatalog.SealForVault(vaultKey, vaultId, WritersPurpose, JsonSerializer.SerializeToUtf8Bytes(writers), $"membership-writers:{vaultId}:{membershipId}"))
                .Set(m => m.WriterIds, VaultCatalog.SealForVault(vaultKey, vaultId, WriterIdsPurpose, JsonSerializer.SerializeToUtf8Bytes(writerIds), $"membership-writer-ids:{vaultId}:{membershipId}"))
                .Inc(m => m.Revision, 1),
            cancellationToken: ct);
        if (updated.MatchedCount == 0) throw refused;

        var vault = await db.GetCollection<VaultDocument>("vaults").UpdateOneAsync(
            s, v => v.Id == vaultId, Builders<VaultDocument>.Update.Inc(v => v.MembershipsChanged, 1), cancellationToken: ct);
        if (vault.MatchedCount == 0) throw refused;
    }

    /// <summary>
    /// Inside the transaction of <paramref name="userId"/>'s account deletion (collab design §7.2): every membership
    /// with that user as member goes, tombstones included, with its member slot and the slots derived through it
    /// (<c>grantedVia</c>). Nothing that names the member stays with the vault; their writes resolve to "a former member".
    /// Only <c>member == userId</c>: the vaults the user owns, and their memberships, go with those vaults. The number of
    /// those that were live (active or pending), which the deletion ends; tombstones had ended before.
    /// </summary>
    internal static async Task<int> DeleteOfMemberAsync(IMongoDatabase db, IClientSessionHandle s, string userId, CancellationToken ct)
    {
        var docs = db.GetCollection<MembershipDocument>(CollectionName);
        var found = await docs.Find(s, m => m.Member == userId).Project(m => new { m.Id, m.Status }).ToListAsync(ct);
        if (found.Count == 0) return 0;
        var ids = found.Select(m => m.Id).ToList();
        await VaultEvents.DeleteAsync(db, s, null, ids, ct);
        var f = Builders<SlotDocument>.Filter;
        await db.GetCollection<SlotDocument>("slots").DeleteManyAsync(
            s, (f.Eq(sl => sl.Kind, SlotDocument.Member) & f.In(sl => sl.Membership, ids)) | f.In(sl => sl.GrantedVia, ids), cancellationToken: ct);
        await docs.DeleteManyAsync(s, Builders<MembershipDocument>.Filter.In(m => m.Id, ids), cancellationToken: ct);
        return found.Count(m => m.Status is MembershipStatus.Active or MembershipStatus.Pending);
    }

    /// <summary>
    /// The owner revokes an active membership of <paramref name="vaultId"/> (collab design §6.1): the atomic step, one
    /// update to <c>revoked</c> with <c>revokedAt</c> and <c>revision</c> raised, and the pin destroyed, so a tombstone
    /// flipped back to active in the database gets no slot wrapped to it at a later re-key. From its commit every opening
    /// method skips the vault for the member and each of her credentials. <see cref="MembershipNotFoundException"/>
    /// unless it is an active membership of that vault. The caller then tells the sync hub and runs <see cref="CleanupAsync"/>.
    /// </summary>
    public Task<EndedMembership> RevokeAsync(string vaultId, string membershipId, CancellationToken ct) =>
        EndAsync(BoundFilter(membershipId, MembershipScope.OfVault(vaultId), MembershipStatus.Active, MembershipStatus.Revoked), MembershipStatus.Revoked, ct);

    /// <summary>The member leaves (collab design §6.1): as <see cref="RevokeAsync"/>, bound to her as the member instead
    /// of to the vault, to <c>left</c>.</summary>
    public Task<EndedMembership> LeaveAsync(string memberId, string membershipId, CancellationToken ct) =>
        EndAsync(BoundFilter(membershipId, MembershipScope.OfMember(memberId), MembershipStatus.Active, MembershipStatus.Left), MembershipStatus.Left, ct);

    /// <summary>
    /// The member acknowledges <paramref name="provider"/> as the embedding provider of the vault of her active membership
    /// <paramref name="membershipId"/> (collab design §8.5): her searches go to it again once it is the vault's. Bound
    /// to her as the member (HARD RULE 2); <see cref="MembershipNotFoundException"/> for anyone else's membership, and
    /// <see cref="Vaults.VaultBusyException"/> while the vault is re-keyed.
    /// </summary>
    public async Task ProviderSeenAsync(string memberId, string membershipId, string provider, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var bound = BoundFilter(membershipId, MembershipScope.OfMember(memberId), MembershipStatus.Active, MembershipStatus.Active);
        // Her membership is what a run's finish writes: refused before the write during a run (spec §1.3), as a rename is.
        var doc = await Docs.Find(bound).FirstOrDefaultAsync(ct) ?? throw new MembershipNotFoundException();
        await catalog.RequireNoneRekeyingAsync([doc.Vault], ct);
        var updated = await Docs.UpdateOneAsync(bound, Builders<MembershipDocument>.Update.Set(m => m.ProviderSeen, provider), cancellationToken: ct);
        if (updated.MatchedCount == 0) throw new MembershipNotFoundException();
    }

    /// <summary>
    /// The owner changes the role of an active membership of <paramref name="vaultId"/> (collab design §6.3): one update
    /// of <c>role</c>, <c>roleChangedAt</c> and <c>revision</c>, conditioned on the role it had, with an event for the
    /// member in the same transaction. Raising it calls <paramref name="raising"/> first, which throws unless the
    /// password window is open (§13 M7), or for <c>maintain</c> unless the password was given; lowering never does, so the owner can always reduce access at once. Effective
    /// on the member's next request; no slot changes. <see cref="MembershipNotFoundException"/> unless it is an active
    /// membership of that vault. Returns the membership, with the role it has now.
    /// </summary>
    public async Task<OwnersMembership> ChangeRoleAsync(
        string ownerId, byte[] ownerKey, string vaultId, string membershipId, MemberRole role, Action raising, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var vaultKey = await catalog.OwnerVaultKeyAsync(ownerId, ownerKey, vaultId, ct);
        var f = Builders<MembershipDocument>.Filter;
        var bound = BoundFilter(membershipId, MembershipScope.OfVault(vaultId), MembershipStatus.Active, MembershipStatus.Active);
        var text = MemberRoles.ToText(role);
        using var session = await catalog.StartSessionAsync(ct);
        var raised = await session.WithTransactionAsync<bool?>(
            async (s, token) =>
            {
                var doc = await Docs.Find(s, bound).FirstOrDefaultAsync(token) ?? throw new MembershipNotFoundException();
                if (doc.Role == text) return null;
                var up = role > (MemberRoles.Parse(doc.Role) ?? MemberRole.Read);
                if (up) raising();
                var now = Now;
                // On the role it had: a change in between conflicts, and is decided afresh on the retry.
                var changed = await Docs.UpdateOneAsync(
                    s, bound & f.Eq(m => m.Role, doc.Role),
                    Builders<MembershipDocument>.Update.Set(m => m.Role, text).Set(m => m.RoleChangedAt, now).Inc(m => m.Revision, 1),
                    cancellationToken: token);
                if (changed.MatchedCount == 0) throw new MembershipNotFoundException();
                await VaultEvents.RecordAsync(db, s, vaultId, VaultEvents.RoleChanged, membershipId, now, text, token);
                return up;
            },
            cancellationToken: ct);
        log.LogInformation("Membership {MembershipId} of vault {VaultId} has the role {Role} now", membershipId, vaultId, text);
        if (raised is { } r) Metrics.KumbuMetrics.MembershipChanged(r ? Metrics.KumbuMetrics.MembershipChange.RoleRaised : Metrics.KumbuMetrics.MembershipChange.RoleLowered);
        return await OwnersViewAsync(await Docs.Find(m => m.Id == membershipId).FirstAsync(ct), vaultKey, ct);
    }

    private async Task<EndedMembership> EndAsync(FilterDefinition<MembershipDocument> bound, string to, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        MembershipDocument? ended = null;
        using var session = await catalog.StartSessionAsync(ct);
        // The atomic step is the one update; its event commits with it.
        await session.RunTransactionAsync(
            async (s, token) =>
            {
                var now = Now;
                ended = await Docs.FindOneAndUpdateAsync(
                    s,
                    bound,
                    Builders<MembershipDocument>.Update.Set(m => m.Status, to).Set(m => m.RevokedAt, now).Unset(m => m.Pin).Inc(m => m.Revision, 1),
                    new FindOneAndUpdateOptions<MembershipDocument> { ReturnDocument = ReturnDocument.After },
                    token) ?? throw new MembershipNotFoundException();
                await VaultEvents.RecordAsync(
                    db, s, ended.Vault, to == MembershipStatus.Left ? VaultEvents.MembershipLeft : VaultEvents.MembershipRevoked, ended.Id, now, null, token);
                return true;
            },
            cancellationToken: ct);
        log.LogInformation("Membership {MembershipId} of vault {VaultId} is {Status}", ended!.Id, ended.Vault, to);
        Metrics.KumbuMetrics.MembershipChanged(to == MembershipStatus.Left ? Metrics.KumbuMetrics.MembershipChange.Left : Metrics.KumbuMetrics.MembershipChange.Revoked);
        return new EndedMembership(ended.Id, ended.Vault, ended.Member!);
    }

    /// <summary>
    /// The cleanup after a revocation or departure (collab design §6.2), one transaction, idempotent, retried by the
    /// sweep until it commits: the member slot and every slot derived through the membership (<c>grantedVia</c>) go,
    /// the member's API keys and WebDAV shares left with no vault are revoked, and her connections lose the vault
    /// (revoked if it was their last). The tombstone stays, with its label and writers, for the owner's history ("Bob (left) · Claude");
    /// it is marked <c>cleanedAt</c>. Nothing for a membership that isn't a tombstone, or was cleaned up already.
    /// </summary>
    internal async Task CleanupAsync(string membershipId, CancellationToken ct)
    {
        var f = Builders<MembershipDocument>.Filter;
        var ended = f.Eq(m => m.Id, membershipId) & f.In(m => m.Status, Ended) & f.Eq(m => m.CleanedAt, null);
        IReadOnlyList<string> keys = [];
        IReadOnlyList<string> shares = [];
        IReadOnlyList<string> connections = [];
        using var session = await catalog.StartSessionAsync(ct);
        var done = await session.RunTransactionAsync(
            async (s, token) =>
            {
                var doc = await Docs.Find(s, ended).FirstOrDefaultAsync(token);
                if (doc is null) return false;
                var sl = Builders<SlotDocument>.Filter;
                var derived = sl.Eq(x => x.GrantedVia, membershipId);
                var keyIds = await (await catalog.Slots.DistinctAsync(s, x => x.KeyId, derived & sl.Eq(x => x.Kind, SlotDocument.ApiKey) & sl.Exists(x => x.KeyId), cancellationToken: token))
                    .ToListAsync(token);
                var shareIds = await catalog.ShareIdsAsync(s, derived, token);
                // Only the connections this membership granted the vault: the same person may hold a later membership
                // of it, whose connections a retried cleanup of this one must leave alone.
                var connectionIds = await (await catalog.Slots.DistinctAsync(
                    s, x => x.ConnectionId, derived & sl.Eq(x => x.Kind, SlotDocument.Connection) & sl.Exists(x => x.ConnectionId), cancellationToken: token)).ToListAsync(token);
                await catalog.Slots.DeleteManyAsync(s, (sl.Eq(x => x.Kind, SlotDocument.Member) & sl.Eq(x => x.Membership, membershipId)) | derived, cancellationToken: token);
                // A withdrawn invitation has no member, and no credential of anyone's to touch.
                if (doc.Member is { } member)
                {
                    keys = await catalog.RevokeKeysWithoutVaultsAsync(s, keyIds, token);
                    shares = await catalog.RevokeSharesWithoutVaultsAsync(s, shareIds, token);
                    connections = await ConnectionRevocation.RemoveVaultsAsync(
                        db, s, [doc.Vault], Now, token, user: member, reason: ConnectionReasons.SharingEnded, only: [.. connectionIds.OfType<string>()]);
                }

                await Docs.UpdateOneAsync(s, ended, Builders<MembershipDocument>.Update.Set(m => m.CleanedAt, Now).Unset(m => m.Pin), cancellationToken: token);
                if (FaultAt is { } fault) await fault("inside-cleanup");
                return true;
            },
            cancellationToken: ct);
        if (!done) return;
        foreach (var keyId in keys) log.LogInformation("API key {KeyId} has no vault left and is revoked", keyId);
        foreach (var shareId in shares) log.LogInformation("WebDAV share {ShareId} has no vault left and is revoked", shareId);
        foreach (var connectionId in connections) log.LogInformation("Connection {ConnectionId} has no vault left and is revoked", connectionId);
        log.LogInformation("Membership {MembershipId} was cleaned up", membershipId);
    }

    /// <summary>
    /// Who left <paramref name="vaultId"/> since it was last re-encrypted (the latest <see cref="VaultEvents.RekeyFinished"/>),
    /// oldest first, by the owner's label, for the access list's offer of a re-encryption (collab design §6.4): a
    /// person who is back as a member or invitee isn't among them.
    /// </summary>
    internal async Task<IReadOnlyList<Departure>> DeparturesAsync(string vaultId, byte[] vaultKey, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var docs = await Docs.Find(m => m.Vault == vaultId).ToListAsync(ct);
        var left = docs.Where(m => m.Status == MembershipStatus.Left && m.RevokedAt is not null).ToList();
        if (left.Count == 0) return [];
        var e = Builders<VaultEventDocument>.Filter;
        var rekeyed = await VaultEvents.Docs(db).Find(e.Eq(x => x.Vault, vaultId) & e.Eq(x => x.Kind, VaultEvents.RekeyFinished))
            .SortByDescending(x => x.At).Project(x => (DateTime?)x.At).FirstOrDefaultAsync(ct);
        var back = docs.Where(m => Live.Contains(m.Status) && m.Member is not null).Select(m => m.Member!).ToHashSet(StringComparer.Ordinal);
        var result = new List<Departure>();
        foreach (var doc in left.Where(m => !(m.RevokedAt <= rekeyed) && !back.Contains(m.Member ?? "")).OrderBy(m => m.RevokedAt))
        {
            try
            {
                result.Add(new Departure(Encoding.UTF8.GetString(VaultCatalog.OpenForVault(vaultKey, vaultId, LabelPurpose, doc.Label, $"membership-label:{vaultId}:{doc.Id}")), doc.RevokedAt!.Value));
            }
            catch (CryptographicException)
            {
                log.LogWarning("Membership {MembershipId} of vault {VaultId} does not open", doc.Id, vaultId);
            }
        }

        return result;
    }

    /// <summary>
    /// The memberships of <paramref name="vaultId"/> that give or wait to give access, for its owner's access list
    /// (collab design §8.6): pending and active, each with her label for the person and the member's credentials on
    /// the vault, by the name and the kind <c>writers</c> holds (sealed under the vault key, which the owner holds; the
    /// member's own key meta she can't open), with the last use <b>on this vault</b>: the derived slots' <c>usedAt</c>,
    /// never the credential's own last use, which would tell her of the member's use of his own vaults (§13 L5).
    /// Credentials without a live slot on the vault (revoked, expired, removed) have no access and aren't listed.
    /// </summary>
    internal async Task<IReadOnlyList<MemberAccess>> AccessListAsync(string vaultId, byte[] vaultKey, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var docs = await Docs.Find(m => m.Vault == vaultId && Live.Contains(m.Status)).SortBy(m => m.CreatedAt).ToListAsync(ct);
        if (docs.Count == 0) return [];
        var now = Now;
        var sl = Builders<SlotDocument>.Filter;
        var slots = await catalog.Slots.Find(sl.Eq(x => x.Vault, vaultId) & sl.In(x => x.GrantedVia, docs.Select(d => d.Id)))
            .Project<SlotDocument>(Builders<SlotDocument>.Projection.Include(x => x.Kind).Include(x => x.KeyId).Include(x => x.ConnectionId).Include(x => x.ShareId)
                .Include(x => x.GrantedVia).Include(x => x.UsedAt).Include(x => x.ExpiresAt))
            .ToListAsync(ct);
        var result = new List<MemberAccess>();
        foreach (var doc in docs)
        {
            string label;
            IReadOnlyDictionary<string, string> writers;
            try
            {
                label = Encoding.UTF8.GetString(VaultCatalog.OpenForVault(vaultKey, vaultId, LabelPurpose, doc.Label, $"membership-label:{vaultId}:{doc.Id}"));
                writers = OpenWriters(doc, vaultKey);
            }
            catch (Exception e) when (e is CryptographicException or JsonException)
            {
                log.LogWarning("Membership {MembershipId} of vault {VaultId} does not open", doc.Id, vaultId);
                continue;
            }

            var credentials = slots
                .Where(x => x.GrantedVia == doc.Id && !(now >= x.ExpiresAt) && CredentialOf(x) is not null)
                .GroupBy(x => CredentialOf(x)!.Value)
                .Select(g => new MemberCredential(writers.GetValueOrDefault(g.Key.Id) ?? Kumbu.Core.Notes.PlainWriterLabels.UnknownWriter, g.Key.Kind, g.Max(x => x.UsedAt)))
                .OrderBy(c => c.Name, StringComparer.Ordinal).ThenBy(c => c.Kind, StringComparer.Ordinal)
                .ToList();
            result.Add(new MemberAccess(doc.Id, label, MemberRoles.Parse(doc.Role) ?? MemberRole.Read, doc.Status, doc.Confirm, doc.AcceptedAt, doc.RedeemedAt, doc.ExpiresAt, credentials));
        }

        return result;
    }

    /// <summary>A member's derived slot as the credential it belongs to: its id in the membership's <c>writers</c> and
    /// its kind; null for a slot of no credential.</summary>
    private static (string Id, string Kind)? CredentialOf(SlotDocument slot) => slot switch
    {
        { Kind: SlotDocument.ApiKey, KeyId: { } key } => (key, MemberCredentialKinds.Key),
        { Kind: SlotDocument.Dav, ShareId: { } share } => (DavShares.CredentialId(share), MemberCredentialKinds.Share),
        { ConnectionId: { } connection } => (connection, MemberCredentialKinds.Connection),
        _ => null,
    };

    /// <summary>The tombstones' statuses.</summary>
    private static readonly string[] Ended = [MembershipStatus.Revoked, MembershipStatus.Left];

    /// <summary>The writers a membership's sealed <c>writers</c> holds (credential id → display name), opened with the vault key.</summary>
    internal static IReadOnlyDictionary<string, string> OpenWriters(MembershipDocument doc, byte[] vaultKey) =>
        JsonSerializer.Deserialize<Dictionary<string, string>>(
            VaultCatalog.OpenForVault(vaultKey, doc.Vault, WritersPurpose, doc.Writers, $"membership-writers:{doc.Vault}:{doc.Id}"))!;

    /// <summary>A writer id: random, of the membership alone, so it says nothing about the person or the credential.</summary>
    private static string NewWriterId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));

    /// <summary>The writer id of <paramref name="credentialId"/> (or <see cref="SessionWriter"/>) in the membership's
    /// sealed <c>writerIds</c>; null if it has none, or they don't open.</summary>
    internal static string? WriterIdOf(MembershipDocument doc, byte[] vaultKey, string credentialId)
    {
        try
        {
            return OpenWriterIds(doc, vaultKey).FirstOrDefault(w => w.Value == credentialId).Key;
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            return null;
        }
    }

    /// <summary>The writer ids a membership's sealed <c>writerIds</c> holds (writer id → credential id).</summary>
    internal static IReadOnlyDictionary<string, string> OpenWriterIds(MembershipDocument doc, byte[] vaultKey) =>
        JsonSerializer.Deserialize<Dictionary<string, string>>(
            VaultCatalog.OpenForVault(vaultKey, doc.Vault, WriterIdsPurpose, doc.WriterIds, $"membership-writer-ids:{doc.Vault}:{doc.Id}"))!;

    /// <summary>
    /// What names the members of <paramref name="vault"/> (collab design §8.2), opened with the vault: every membership
    /// with a member, tombstones included, or only <paramref name="membershipId"/>. Read afresh on every call; one that
    /// doesn't open is left out (its writers show as a former member's).
    /// </summary>
    internal async Task<IReadOnlyList<MembershipNames>> NamesAsync(UnlockedVault vault, string? membershipId, CancellationToken ct)
    {
        var f = Builders<MembershipDocument>.Filter;
        var filter = f.Eq(m => m.Vault, vault.Id) & f.Ne(m => m.Member, null);
        if (membershipId is not null) filter &= f.Eq(m => m.Id, membershipId);
        var result = new List<MembershipNames>();
        foreach (var doc in await Docs.Find(filter).ToListAsync(ct))
        {
            try
            {
                result.Add(new MembershipNames(
                    doc.Id, doc.Owner, doc.Status,
                    Encoding.UTF8.GetString(vault.OpenForMembership(LabelPurpose, doc.Label, $"membership-label:{doc.Vault}:{doc.Id}")),
                    JsonSerializer.Deserialize<Dictionary<string, string>>(vault.OpenForMembership(WritersPurpose, doc.Writers, $"membership-writers:{doc.Vault}:{doc.Id}"))!,
                    JsonSerializer.Deserialize<Dictionary<string, string>>(vault.OpenForMembership(WriterIdsPurpose, doc.WriterIds, $"membership-writer-ids:{doc.Vault}:{doc.Id}"))!));
            }
            catch (Exception e) when (e is CryptographicException or JsonException)
            {
                log.LogWarning("Membership {MembershipId} of vault {VaultId} does not open", doc.Id, vault.Id);
            }
        }

        return result;
    }

    /// <summary>The display name of the user <paramref name="userId"/> (the username as typed), or null.</summary>
    internal async Task<string?> DisplayNameAsync(string userId, CancellationToken ct) =>
        (await db.GetCollection<UserDocument>("users").Find(u => u.Id == userId).Project(u => u.Display).FirstOrDefaultAsync(ct));

    /// <summary>The username and display name of the user <paramref name="userId"/>, or null once her account is gone.</summary>
    internal async Task<(string Username, string Display)?> UserNamesAsync(string userId, CancellationToken ct) =>
        await db.GetCollection<UserDocument>("users").Find(u => u.Id == userId).FirstOrDefaultAsync(ct) is { } user ? (user.Username, user.Display) : null;

    /// <summary>
    /// The filter that moves a membership from <paramref name="from"/> to <paramref name="to"/>, or null if statuses
    /// can't move that way: only <c>pending → active → revoked | left</c> and <c>pending → revoked</c>. A tombstone
    /// never comes back.
    /// </summary>
    internal static FilterDefinition<MembershipDocument>? TransitionFilter(string from, string to) =>
        (from, to) switch
        {
            (MembershipStatus.Pending, MembershipStatus.Active)
                or (MembershipStatus.Pending, MembershipStatus.Revoked)
                or (MembershipStatus.Active, MembershipStatus.Revoked)
                or (MembershipStatus.Active, MembershipStatus.Left) => Builders<MembershipDocument>.Filter.Eq(m => m.Status, from),
            _ => null,
        };

    /// <summary>
    /// The filter of every write a route makes to a membership (HARD RULE 2, collab design §6.0): its id, the scope the
    /// caller may write in, which is the vault resolved from the owner's own slot (<see cref="MembershipScope.OfVault"/>)
    /// or the caller as the member (<see cref="MembershipScope.OfMember"/>), and the status it may move from towards
    /// <paramref name="to"/> (<paramref name="to"/> equal to <paramref name="from"/>: a change within it, as of a role,
    /// which only an active membership has).
    /// An id of another vault's or another member's membership matches nothing, and the route answers 404.
    /// </summary>
    internal static FilterDefinition<MembershipDocument> BoundFilter(string membershipId, MembershipScope scope, string from, string to)
    {
        var f = Builders<MembershipDocument>.Filter;
        var bound = (scope.VaultId, scope.MemberId) switch
        {
            ({ Length: > 0 } vault, null) => f.Eq(m => m.Vault, vault),
            (null, { Length: > 0 } member) => f.Eq(m => m.Member, member),
            _ => throw new ArgumentException("A membership write is bound to one vault or one member.", nameof(scope)),
        };
        var status = from == to && from == MembershipStatus.Active
            ? f.Eq(m => m.Status, from)
            : TransitionFilter(from, to) ?? throw new InvalidOperationException($"A membership doesn't move from {from} to {to}.");
        return f.Eq(m => m.Id, membershipId) & bound & status;
    }

    /// <summary>
    /// The sweep's part for closing periods (collab design §7.3): every vault whose <c>closingAt</c> has come is deleted
    /// for good, with everything in it, its memberships and the slots its members reached it by. Idempotent: a vault
    /// gone already is found no more, and a restored one whose time had passed goes on the next round. Returns how many.
    /// </summary>
    internal async Task<IReadOnlyList<string>> DeleteClosedVaultsAsync(CancellationToken ct)
    {
        var due = await catalog.Vaults.Find(v => v.ClosingAt != null && v.ClosingAt <= Now).Project(v => v.Id).ToListAsync(ct);
        if (due.Count == 0) return [];
        var documents = await catalog.DeleteVaultsAsync(due, (_, _) => Task.CompletedTask, ct);
        foreach (var id in due) log.LogInformation("Vault {VaultId} reached the end of its closing period and was deleted", id);
        log.LogInformation("{Count} closed vaults deleted ({Documents} documents)", due.Count, documents);
        return due;
    }

    /// <summary>The database's name: hosts on one database count its memberships once (<see cref="Metrics.KumbuMetrics"/>).</summary>
    internal string DatabaseName => db.DatabaseNamespace.DatabaseName;

    /// <summary>For the metrics, read at each scrape: the vaults with an active member, the memberships by status, and
    /// the member and fetch slots by algorithm (ADR 0149), to see the P-256 ones go. Counts only; a slot's algorithm is
    /// told by its size (a hybrid one is over 1,100 bytes, a P-256 one under 200), so no field has to be kept beside it.</summary>
    internal async Task<SharingCounts> CountsAsync(CancellationToken ct)
    {
        var shared = await Docs.Aggregate().Match(m => m.Status == MembershipStatus.Active).Group(m => m.Vault, g => new { g.Key }).Count().FirstOrDefaultAsync(ct);
        var byStatus = await Docs.Aggregate().Group(m => m.Status, g => new { Status = g.Key, Count = g.LongCount() }).ToListAsync(ct);
        var slots = new Dictionary<(string Kind, byte Alg), long>();
        async Task CountAsync(string collection, string kind, string field, BsonDocument match)
        {
            var size = new BsonDocument("$binarySize", "$" + field);
            var groups = await db.GetCollection<BsonDocument>(collection).Aggregate()
                .Match(match)
                .Group(new BsonDocument { { "_id", new BsonDocument("$cond", new BsonArray { new BsonDocument("$gt", new BsonArray { size, 600 }), 2, 1 }) }, { "n", new BsonDocument("$sum", 1) } })
                .ToListAsync(ct);
            foreach (var g in groups) slots[(kind, (byte)g["_id"].ToInt32())] = g["n"].ToInt64();
        }

        await CountAsync("slots", "member", "wrapped", new BsonDocument("kind", SlotDocument.Member));
        await CountAsync(Accounts.ApiKeys.CollectionName, "api_key", "fetchSlot", new BsonDocument { { "fetchSlot", new BsonDocument("$exists", true) }, { "revokedAt", BsonNull.Value } });
        await CountAsync(Accounts.Connections.CollectionName, "connection", "fetchSlot", new BsonDocument { { "fetchSlot", new BsonDocument("$exists", true) }, { "revokedAt", BsonNull.Value } });
        return new(shared?.Count ?? 0, byStatus.ToDictionary(x => x.Status, x => x.Count, StringComparer.Ordinal), slots);
    }

    internal const string LiveMemberIndex = "vault_1_member_1_live";

    /// <summary>Creates the indexes once per process; lazy, so the server starts before MongoDB is reachable.</summary>
    internal async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        var keys = Builders<MembershipDocument>.IndexKeys;
        // The index of the same keys before it was limited to live memberships, which kept a declined, revoked or left
        // person from ever being invited again; gone wherever it was made.
        try
        {
            await Docs.Indexes.DropOneAsync("vault_1_member_1", ct);
        }
        catch (MongoCommandException e) when (e.Code is 26 or 27)
        {
            // No such collection or index (any more).
        }

        await Docs.Indexes.CreateManyAsync(
            [
                // One live membership per vault and member; a pending invitation nobody redeemed has no member (null),
                // and any number of those may wait side by side: $type, since $exists would count a null. Tombstones
                // stay out, so a person declined, revoked or gone can be invited again.
                new CreateIndexModel<MembershipDocument>(
                    keys.Ascending(m => m.Vault).Ascending(m => m.Member),
                    new CreateIndexOptions<MembershipDocument>
                    {
                        Name = LiveMemberIndex,
                        Unique = true,
                        PartialFilterExpression = new BsonDocument
                        {
                            ["member"] = new BsonDocument("$type", "string"),
                            ["status"] = new BsonDocument("$in", new BsonArray(Live)),
                        },
                    }),
                // A member's vaults, and a vault's members, each by status.
                new CreateIndexModel<MembershipDocument>(keys.Ascending(m => m.Member).Ascending(m => m.Status)),
                new CreateIndexModel<MembershipDocument>(keys.Ascending(m => m.Vault).Ascending(m => m.Status)),
                // The sweep's unfinished cleanups.
                new CreateIndexModel<MembershipDocument>(keys.Ascending(m => m.Status).Ascending(m => m.CleanedAt)),
                // An invite secret finds its membership; redemption unsets it.
                new CreateIndexModel<MembershipDocument>(
                    keys.Ascending(m => m.InviteLookup),
                    new CreateIndexOptions<MembershipDocument>
                    {
                        Unique = true,
                        PartialFilterExpression = new BsonDocument("inviteLookup", new BsonDocument("$type", "binData")),
                    }),
            ],
            ct);
        await VaultEvents.EnsureIndexAsync(db, ct);
        await MemberNotices.EnsureIndexAsync(db, ct);
        _ready = true;
    }
}

/// <summary>
/// A member's rotation of her keypair, for the rotation's <c>Memberships.WrapToPinAsync</c>:
/// <c>OldPublicKey</c> and <c>NewPublicKey</c> both derived from private keys in hand (the old one opened with her old
/// user key, the new one just made), never read from her user document; <c>OldWrapped</c> the member slot her old
/// private key opened.
/// </summary>
internal sealed record PinRotation(byte[] OldPublicKey, byte[] NewPublicKey, byte[] OldWrapped);

/// <summary>What a re-keying's start did to the vault's memberships: the active ones by id with the revision the finish
/// expects of each, and the invitations withdrawn and the redemptions declined.</summary>
internal sealed record StartedRekey(IReadOnlyDictionary<string, int> Active, IReadOnlyList<string> Withdrawn, IReadOnlyList<string> Declined);

/// <summary>The sharing counts of one database for the metrics (<see cref="Memberships.CountsAsync"/>).</summary>
internal sealed record SharingCounts(long SharedVaults, IReadOnlyDictionary<string, long> ByStatus, IReadOnlyDictionary<(string Kind, byte Alg), long> Slots);

/// <summary>What a membership's <c>pin</c> holds, sealed under the vault key (collab design §2.1).</summary>
internal sealed record MembershipPin(
    [property: JsonPropertyName("membershipId")] string MembershipId,
    [property: JsonPropertyName("vault")] string Vault,
    [property: JsonPropertyName("member")] string Member,
    [property: JsonPropertyName("alg")] byte Alg,
    [property: JsonPropertyName("publicKey")] byte[] PublicKey);

/// <summary>Whom a membership write is bound to (<see cref="Memberships.BoundFilter"/>): one vault, the owner's, or one
/// member, the caller.</summary>
internal readonly record struct MembershipScope(string? VaultId, string? MemberId)
{
    public static MembershipScope OfVault(string vaultId) => new(vaultId, null);

    public static MembershipScope OfMember(string memberId) => new(null, memberId);
}

/// <summary>A membership just revoked or left: its vault and its member, for the sync hub and the cleanup.</summary>
public sealed record EndedMembership(string Id, string Vault, string Member);

/// <summary>The vault is shared with as many people as it may be.</summary>
public sealed class MemberLimitException(int limit) : Exception($"A vault can be shared with at most {limit} people.");

/// <summary>The vault has as many pending invitations as it may.</summary>
public sealed class PendingLimitException(int limit) : Exception($"A vault can have at most {limit} open invitations; withdraw one first.");

/// <summary>A re-keying's finish found the vault's active memberships other than it expected: one was revoked, left,
/// changed or wrapped again during the run. The finish reads them again and retries.</summary>
internal sealed class MembershipsChangedException() : Exception("The memberships of the vault changed during its re-keying.");

/// <summary>The person already has a membership of the vault.</summary>
public sealed class AlreadyMemberException() : Exception("This person is already a member of the vault.");

/// <summary>A membership's names, opened with its vault: the owner's <c>Label</c> for the member, the member's
/// <c>Writers</c> (credential id → display name) and <c>WriterIds</c> (writer id → credential id, or
/// <see cref="Memberships.SessionWriter"/>).</summary>
internal sealed record MembershipNames(
    string Id, string Owner, string Status, string Label, IReadOnlyDictionary<string, string> Writers, IReadOnlyDictionary<string, string> WriterIds);

/// <summary>A membership on its owner's access list: her label, the role, the status, and the member's credentials on the vault.</summary>
/// <summary>A member who left the vault: the owner's label for her, and when.</summary>
internal sealed record Departure(string Label, DateTime LeftAt);

internal sealed record MemberAccess(
    string Id, string Label, MemberRole Role, string Status, bool Confirm, DateTime? AcceptedAt, DateTime? RedeemedAt, DateTime? ExpiresAt,
    IReadOnlyList<MemberCredential> Credentials);

/// <summary>A member's credential on a shared vault: the name it has in the membership's <c>writers</c>, its kind
/// (<see cref="MemberCredentialKinds"/>) and its last use on this vault.</summary>
internal sealed record MemberCredential(string Name, string Kind, DateTime? LastUsedAt);

public static class MemberCredentialKinds
{
    /// <summary>An API key, an agent's or a device's.</summary>
    public const string Key = "key";

    /// <summary>A connected app (OAuth).</summary>
    public const string Connection = "connection";

    /// <summary>A WebDAV share.</summary>
    public const string Share = "share";
}
