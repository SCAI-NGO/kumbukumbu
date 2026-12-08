// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Crypto;
using Kumbu.Server.Vaults;
using MongoDB.Driver;

namespace Kumbu.Server.Sharing;

/// <summary>The move of a member's slots to the hybrid algorithm at her visit (ADR 0149).</summary>
public sealed partial class Memberships
{
    /// <summary>For tests: called in each membership's transaction once its slot is opened, before the writes.</summary>
    internal Func<Task>? BeforeUpgradeWrite { get; set; }

    /// <summary>
    /// Moves the member slots of <paramref name="userId"/> that are P-256 alone to the hybrid algorithm, at her sign-in or
    /// her session's load (ADR 0149): she gets an ML-KEM key if she has none; then, per active membership whose slot is
    /// algorithm 1 and whose pin names her P-256 key, in one transaction checked against the membership's revision, the
    /// slot is opened for the vault key, the pin sealed again for her hybrid key (derived from her private keys, never
    /// read from her user document) and the slot wrapped to it. A vault in a re-keying waits for its finish; a concurrent
    /// re-key or revocation conflicts, and the next visit tries again. Returns how many moved; never fails its caller, a
    /// failure is logged by its type.
    /// </summary>
    public async Task<int> UpgradeSlotsAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        try
        {
            if (await Keys.EnsureAsync(userId, userKey, ct) is not { PublicKey: not null } user) return 0;
            var f = Builders<SlotDocument>.Filter;
            var slots = (await catalog.Slots.Find(f.Eq(s => s.Kind, SlotDocument.Member) & f.Eq(s => s.Lookup, VaultCatalog.UserSlotLookup(userKey, userId))).ToListAsync(ct))
                .Where(s => MemberSlotCrypto.AlgorithmOf(s.Wrapped) == MemberSlotCrypto.P256 && s.Membership is not null)
                .ToList();
            // Every session load comes here: with nothing left to move, her private keys stay closed.
            if (slots.Count == 0) return 0;
            using var keys = MemberKeys.OpenPrivate(user, userKey);
            if (keys.Kem is null) return 0;
            var moved = 0;
            foreach (var slot in slots)
            {
                try
                {
                    if (await UpgradeSlotAsync(userId, keys, slot, ct)) moved++;
                }
                catch (Exception e) when (e is MongoException or CryptographicException or MembershipsChangedException)
                {
                    log.LogInformation("A member slot of vault {VaultId} of user {UserId} stays P-256 for now: {Exception}", slot.Vault, userId, e.GetType().Name);
                }
            }

            if (moved > 0) log.LogInformation("{Count} member slots of user {UserId} moved to P-256 with ML-KEM-768", moved, userId);
            return moved;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning("The member slots of user {UserId} weren't moved to ML-KEM: {Exception}", userId, e.GetType().Name);
            return 0;
        }
    }

    private async Task<bool> UpgradeSlotAsync(string userId, SlotKeyPair keys, SlotDocument slot, CancellationToken ct)
    {
        var ecPublic = MemberSlotCrypto.PublicOf(keys.Ec);
        var hybridPublic = keys.PublicKey;
        using var session = await catalog.StartSessionAsync(ct);
        return await session.WithTransactionAsync(
            async (s, token) =>
            {
                var m = Builders<MembershipDocument>.Filter;
                var membership = await Docs.Find(s, m.Eq(d => d.Id, slot.Membership) & m.Eq(d => d.Vault, slot.Vault) & m.Eq(d => d.Member, userId) & m.Eq(d => d.Status, MembershipStatus.Active))
                    .FirstOrDefaultAsync(token);
                if (membership is null) return false;
                if (await catalog.Vaults.Find(s, v => v.Id == slot.Vault && v.RekeyStartedAt == null).AnyAsync(token) is false) return false;
                var current = await catalog.Slots.Find(s, d => d.Id == slot.Id && d.Wrapped == slot.Wrapped).AnyAsync(token);
                if (!current) return false;

                var vaultKey = VaultCatalog.OpenMemberSlot(keys, slot);
                try
                {
                    // Only a pin that names her own P-256 key, as her session derives it: anything else is no slot of hers to move.
                    if (PinnedKey(membership, vaultKey) is not { } pinned || !CryptographicOperations.FixedTimeEquals(pinned, ecPublic)) return false;
                    if (BeforeUpgradeWrite is { } hook) await hook();

                    var pin = await Docs.UpdateOneAsync(
                        s,
                        m.Eq(d => d.Id, membership.Id) & m.Eq(d => d.Revision, membership.Revision) & m.Eq(d => d.Pin, membership.Pin),
                        Builders<MembershipDocument>.Update.Set(d => d.Pin, SealPin(vaultKey, membership.Vault, membership.Id, userId, hybridPublic)).Inc(d => d.Revision, 1),
                        cancellationToken: token);
                    var wrapped = await catalog.Slots.UpdateOneAsync(
                        s,
                        d => d.Id == slot.Id && d.Wrapped == slot.Wrapped,
                        Builders<SlotDocument>.Update.Set(d => d.Wrapped, MemberSlotCrypto.WrapHybrid(hybridPublic, vaultKey, VaultCatalog.MemberSlotContext(membership.Vault, membership.Id))),
                        cancellationToken: token);
                    // Changed since it was read in this transaction: leave it as it is; the next visit tries again.
                    if (pin.ModifiedCount != 1 || wrapped.ModifiedCount != 1) throw new MembershipsChangedException();
                    return true;
                }
                finally
                {
                    CryptographicOperations.ZeroMemory(vaultKey);
                }
            },
            cancellationToken: ct);
    }
}
