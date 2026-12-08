// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using MongoDB.Driver;

namespace Kumbu.Server.Sharing;

/// <summary>
/// Every user's key pairs (collab design §5.1, ADR 0149), to which the member slots of the vaults shared with them are
/// wrapped: a P-256 pair and an ML-KEM-768 pair beside it. The public keys in plain on the user document; the P-256
/// private key (PKCS#8) and the ML-KEM seed sealed under a key from the user key, with their public keys' hash in the
/// AAD, so a public key swapped in the database opens nothing. Created lazily wherever the user key is at hand, once;
/// an account from before 1.0.0 gets its ML-KEM pair the same way.
/// </summary>
public sealed class MemberKeys(IMongoDatabase db)
{
    private const string PrivateKeyLabel = "kumbu/v1/user-private-key";

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>For tests: called after the user document was read without a keypair, before the keypair is written.</summary>
    internal Func<Task>? BeforeCreate { get; set; }

    /// <summary>For tests: called when this call's keypair was the one written.</summary>
    internal Action<string>? Created { get; set; }

    /// <summary>
    /// The user's document, with both key pairs: the ones they have, or new ones, written only if they still have none and
    /// <paramref name="userKey"/> is still their user key (the key id): of two sign-ins at once one writes, and a
    /// rotation of the user key in between makes it write nothing. Null if the user is gone; a document without a
    /// keypair if the user key isn't current (nothing is sealed under a key that no longer opens anything).
    /// </summary>
    public Task<UserDocument?> EnsureAsync(string userId, byte[] userKey, CancellationToken ct) => EnsureAsync(null, userId, userKey, ct);

    /// <summary>As <see cref="EnsureAsync(string, byte[], CancellationToken)"/>, inside <paramref name="session"/>'s
    /// transaction if given: a grant's keypair commits with the grant, or not at all.</summary>
    public async Task<UserDocument?> EnsureAsync(IClientSessionHandle? session, string userId, byte[] userKey, CancellationToken ct)
    {
        var user = await FindAsync(session, userId, ct);
        if (user is null || (user.PublicKey is not null && user.KemPublicKey is not null)) return user;
        if (BeforeCreate is { } hook) await hook();

        var keyId = UserCatalog.KeyId(userKey, userId);
        var f = Builders<UserDocument>.Filter;
        var filter = f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, keyId);
        UpdateDefinition<UserDocument> update;
        if (user.PublicKey is null)
        {
            var made = NewKeyPair(userId, userKey);
            filter &= f.Exists(u => u.PublicKey, false);
            update = Builders<UserDocument>.Update.Set(u => u.PublicKey, made.PublicKey).Set(u => u.PrivateKey, made.SealedPrivateKey)
                .Set(u => u.KemPublicKey, made.KemPublicKey).Set(u => u.KemPrivateKey, made.SealedKemSeed);
        }
        else
        {
            // An account from before 1.0.0: an ML-KEM pair beside the P-256 one it has, bound to that one's public key.
            filter &= f.Eq(u => u.PublicKey, user.PublicKey) & f.Exists(u => u.KemPublicKey, false);
            using var kem = MemberSlotCrypto.NewKemKeyPair();
            var kemPublic = kem.ExportEncapsulationKey();
            update = Builders<UserDocument>.Update.Set(u => u.KemPublicKey, kemPublic).Set(u => u.KemPrivateKey, SealKem(userId, userKey, user.PublicKey, kem));
        }

        var created = session is null
            ? await Users.UpdateOneAsync(filter, update, cancellationToken: ct)
            : await Users.UpdateOneAsync(session, filter, update, cancellationToken: ct);
        if (created.ModifiedCount == 1) Created?.Invoke(userId);
        return await FindAsync(session, userId, ct);
    }

    private Task<UserDocument?> FindAsync(IClientSessionHandle? session, string userId, CancellationToken ct) =>
        (session is null ? Users.Find(u => u.Id == userId) : Users.Find(session, u => u.Id == userId)).FirstOrDefaultAsync(ct)!;

    /// <summary>New key pairs for <paramref name="userId"/>: the public keys, and the private keys sealed under <paramref name="userKey"/>.</summary>
    internal static NewKeys NewKeyPair(string userId, byte[] userKey)
    {
        using var keys = new SlotKeyPair(MemberSlotCrypto.NewKeyPair(), MemberSlotCrypto.NewKemKeyPair());
        var (sealedPrivate, sealedKem) = SealPrivate(userId, userKey, keys);
        return new(MemberSlotCrypto.PublicOf(keys.Ec), sealedPrivate, keys.Kem!.ExportEncapsulationKey(), sealedKem);
    }

    /// <summary>Both private keys of <paramref name="keys"/> sealed under <paramref name="userKey"/>, each bound to the user and its public keys.</summary>
    internal static (byte[] SealedPrivateKey, byte[] SealedKemSeed) SealPrivate(string userId, byte[] userKey, SlotKeyPair keys)
    {
        var publicKey = MemberSlotCrypto.PublicOf(keys.Ec);
        var pkcs8 = keys.Ec.ExportPkcs8PrivateKey();
        try
        {
            return (VaultCrypto.Seal(Kek(userKey), pkcs8, PrivateKeyContext(userId, publicKey)), SealKem(userId, userKey, publicKey, keys.Kem ?? throw new CryptographicException("No ML-KEM key.")));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pkcs8);
        }
    }

    /// <summary>The ML-KEM seed of <paramref name="kem"/> sealed under <paramref name="userKey"/>, bound to the user and both public keys.</summary>
    private static byte[] SealKem(string userId, byte[] userKey, byte[] publicKey, MLKem kem)
    {
        var seed = MemberSlotCrypto.KemSeedOf(kem);
        try
        {
            return VaultCrypto.Seal(Kek(userKey), seed, KemPrivateKeyContext(userId, publicKey, kem.ExportEncapsulationKey()));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(seed);
        }
    }

    /// <summary>
    /// The user's private keys, opened with <paramref name="userKey"/>; the ML-KEM half null for an account that has none yet.
    /// <see cref="CryptographicException"/> if they have no keypair, one doesn't open (another user key, or a public key
    /// changed in the database), or one isn't the private key of the public key beside it. The caller disposes it.
    /// </summary>
    public static SlotKeyPair OpenPrivate(UserDocument user, byte[] userKey)
    {
        if (user.PublicKey is not { } publicKey || user.PrivateKey is not { } sealedKey) throw new CryptographicException("The user has no keypair.");
        MemberSlotCrypto.RequireOnCurve(publicKey);
        var pkcs8 = VaultCrypto.Open(Kek(userKey), sealedKey, PrivateKeyContext(user.Id, publicKey));
        var ec = ECDiffieHellman.Create();
        MLKem? kem = null;
        try
        {
            ec.ImportPkcs8PrivateKey(pkcs8, out _);
            if (!CryptographicOperations.FixedTimeEquals(MemberSlotCrypto.PublicOf(ec), publicKey)) throw new CryptographicException("The private key is not the public key's.");
            if (user.KemPublicKey is { } kemPublic)
            {
                if (user.KemPrivateKey is not { } sealedKem) throw new CryptographicException("The user's ML-KEM key is incomplete.");
                var seed = VaultCrypto.Open(Kek(userKey), sealedKem, KemPrivateKeyContext(user.Id, publicKey, kemPublic));
                try
                {
                    kem = MemberSlotCrypto.KemFromSeed(seed);
                }
                finally
                {
                    CryptographicOperations.ZeroMemory(seed);
                }

                if (!CryptographicOperations.FixedTimeEquals(kem.ExportEncapsulationKey(), kemPublic)) throw new CryptographicException("The ML-KEM key is not the public key's.");
            }

            return new SlotKeyPair(ec, kem);
        }
        catch
        {
            ec.Dispose();
            kem?.Dispose();
            throw;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pkcs8);
        }
    }

    /// <summary>The public key of a user's private keys: the only source of the key a member slot is wrapped to at a grant
    /// (collab design §5.4), never the user document's plain public keys. Hybrid once the user has an ML-KEM key.</summary>
    public static byte[] PublicFromPrivate(SlotKeyPair privateKey) => privateKey.PublicKey;

    private static byte[] Kek(byte[] userKey) => VaultCrypto.Derive(userKey, PrivateKeyLabel, []);

    internal static string PrivateKeyContext(string userId, byte[] publicKey) => $"user-private:{userId}:{Convert.ToHexStringLower(SHA256.HashData(publicKey))}";

    internal static string KemPrivateKeyContext(string userId, byte[] publicKey, byte[] kemPublicKey) =>
        $"user-kem-private:{userId}:{Convert.ToHexStringLower(SHA256.HashData([.. publicKey, .. kemPublicKey]))}";
}

/// <summary>A user's new key pairs: the public keys, and the private ones sealed (<see cref="MemberKeys.NewKeyPair"/>).</summary>
internal sealed record NewKeys(byte[] PublicKey, byte[] SealedPrivateKey, byte[] KemPublicKey, byte[] SealedKemSeed);
