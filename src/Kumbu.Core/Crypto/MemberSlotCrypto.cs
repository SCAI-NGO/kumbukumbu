// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Numerics;
using System.Security.Cryptography;

namespace Kumbu.Core.Crypto;

/// <summary>
/// A vault key wrapped to a member's public key (collab design §5.2), as RFC 9180's DHKEM(P-256, HKDF-SHA256) with
/// AES-256-GCM: an ephemeral P-256 key, ECDH with the recipient's public key, the raw x-coordinate of the shared point
/// as input to <c>HKDF-SHA256(info "kumbu/v1/member-slot" ‖ alg, salt = ephemeral public ‖ recipient public)</c>, and
/// the vault key sealed under the result with the caller's AAD ‖ alg. Layout: <c>alg (1) | ephemeral public (65) |
/// sealed</c>. Public keys are uncompressed SEC1 points and are checked to lie on the curve wherever they are used.
/// <para>Algorithm 2 (ADR 0149) adds ML-KEM-768 beside P-256: both shared secrets go into one HKDF with the whole
/// transcript as salt, so a slot is as strong as the stronger of the two. Layout: <c>alg (1) | ephemeral public (65) |
/// ML-KEM ciphertext (1088) | sealed</c>. A hybrid public key is the P-256 point followed by the ML-KEM-768
/// encapsulation key.</para>
/// </summary>
public static class MemberSlotCrypto
{
    /// <summary>The algorithm byte of P-256 alone: still opened, written only for a holder whose hybrid key isn't known yet.</summary>
    public const byte P256 = 1;

    /// <summary>The algorithm byte of P-256 with ML-KEM-768 (ADR 0149).</summary>
    public const byte Hybrid = 2;

    /// <summary>An ML-KEM-768 encapsulation key (FIPS 203).</summary>
    public const int KemPublicKeySize = 1184;

    /// <summary>A hybrid public key: the P-256 point, then the ML-KEM-768 encapsulation key.</summary>
    public const int HybridPublicKeySize = PublicKeySize + KemPublicKeySize;

    /// <summary>The private seed of an ML-KEM key pair, <c>d ‖ z</c> (FIPS 203): what is kept of one that is sealed away.</summary>
    public const int KemSeedSize = 64;

    private const int KemCiphertextSize = 1088;

    /// <summary>An uncompressed SEC1 point of P-256: <c>04 | x (32) | y (32)</c>.</summary>
    public const int PublicKeySize = 65;

    private const int CoordinateSize = 32;
    private const string Info = "kumbu/v1/member-slot";

    // P-256 (SEC 2, FIPS 186-4): y² = x³ − 3x + b over the prime field p. Its cofactor is 1, so a point on the curve
    // is in the group.
    private static readonly BigInteger Prime = BigInteger.Parse("0ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", System.Globalization.NumberStyles.HexNumber);
    private static readonly BigInteger Order = BigInteger.Parse("0ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551", System.Globalization.NumberStyles.HexNumber);
    private static readonly BigInteger B = BigInteger.Parse("05ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b", System.Globalization.NumberStyles.HexNumber);

    public static ECDiffieHellman NewKeyPair() => ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);

    /// <summary>The private scalar of a P-256 key, 32 bytes big-endian: what is kept of a key pair that is sealed away.</summary>
    public static byte[] PrivateOf(ECDiffieHellman key) => key.ExportParameters(true).D ?? throw new CryptographicException("Not a private key.");

    /// <summary>The P-256 key pair of a private scalar from <see cref="PrivateOf"/>, or one derived (<see cref="IsScalar"/>);
    /// <see cref="CryptographicException"/> for one that isn't a scalar of the curve.</summary>
    public static ECDiffieHellman FromPrivate(ReadOnlySpan<byte> scalar)
    {
        if (!IsScalar(scalar)) throw new CryptographicException("Not a P-256 private key.");
        var key = ECDiffieHellman.Create();
        key.ImportParameters(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, D = scalar.ToArray() });
        return key;
    }

    /// <summary>Whether 32 bytes, read big-endian, are a private scalar of P-256: from 1 to the group's order less one.</summary>
    public static bool IsScalar(ReadOnlySpan<byte> scalar)
    {
        if (scalar.Length != CoordinateSize) return false;
        var value = new BigInteger(scalar, isUnsigned: true, isBigEndian: true);
        return value > 0 && value < Order;
    }

    /// <summary>The public key of <paramref name="key"/>, uncompressed SEC1; <see cref="CryptographicException"/> if it isn't a P-256 key.</summary>
    public static byte[] PublicOf(ECDiffieHellman key)
    {
        var p = key.ExportParameters(false);
        if (p.Curve.Oid?.Value != ECCurve.NamedCurves.nistP256.Oid.Value || p.Q.X?.Length != CoordinateSize || p.Q.Y?.Length != CoordinateSize)
        {
            throw new CryptographicException("Not a P-256 key.");
        }

        return [0x04, .. p.Q.X, .. p.Q.Y];
    }

    /// <summary><see cref="CryptographicException"/> unless <paramref name="publicKey"/> is an uncompressed SEC1 point on P-256.</summary>
    public static void RequireOnCurve(ReadOnlySpan<byte> publicKey)
    {
        if (publicKey.Length != PublicKeySize || publicKey[0] != 0x04) throw new CryptographicException("Not an uncompressed P-256 public key.");
        var x = new BigInteger(publicKey.Slice(1, CoordinateSize), isUnsigned: true, isBigEndian: true);
        var y = new BigInteger(publicKey.Slice(1 + CoordinateSize, CoordinateSize), isUnsigned: true, isBigEndian: true);
        if (x >= Prime || y >= Prime || BigInteger.ModPow(y, 2, Prime) != Mod((BigInteger.ModPow(x, 3, Prime) - (3 * x) + B), Prime))
        {
            throw new CryptographicException("The public key is not a point on P-256.");
        }
    }

    /// <summary>Wraps <paramref name="vaultKey"/> to a P-256 public key alone (algorithm 1), bound to <paramref name="aad"/>: only
    /// for a member whose hybrid key isn't known yet (ADR 0149), the one case a slot may still be written so. Everything
    /// else wraps with <see cref="WrapHybrid"/>.</summary>
    public static byte[] WrapP256Pending(ReadOnlySpan<byte> recipientPublic, byte[] vaultKey, string aad) => WrapP256PendingFor(Info, recipientPublic, vaultKey, aad);

    /// <summary>The vault key a member slot from <see cref="Wrap"/> holds (<see cref="UnwrapFor"/>).</summary>
    public static byte[] Unwrap(ECDiffieHellman recipientPrivate, byte[] slot, string aad) => UnwrapFor(Info, recipientPrivate, slot, aad);

    /// <summary>The same wrapping for a slot of another kind than a member slot (a person's fetch key to an app's key pair),
    /// under its own <paramref name="info"/>, so that one kind of slot never opens as another; as pending as <see cref="WrapP256Pending"/>.</summary>
    public static byte[] WrapP256PendingFor(string info, ReadOnlySpan<byte> recipientPublic, byte[] vaultKey, string aad)
    {
        using var recipient = ImportPublic(recipientPublic);
        using var ephemeral = NewKeyPair();
        var ephemeralPublic = PublicOf(ephemeral);
        var kek = Kek(ephemeral, recipient.PublicKey, ephemeralPublic, recipientPublic, info);
        try
        {
            return [P256, .. ephemeralPublic, .. VaultCrypto.Seal(kek, vaultKey, Aad(aad))];
        }
        finally
        {
            CryptographicOperations.ZeroMemory(kek);
        }
    }

    /// <summary>The key a slot from <see cref="WrapP256PendingFor"/> with the same <paramref name="info"/> holds; <see cref="CryptographicException"/>
    /// for another info, another private key, another AAD, an unknown algorithm, an ephemeral key off the curve or any changed bit.</summary>
    public static byte[] UnwrapFor(string info, ECDiffieHellman recipientPrivate, byte[] slot, string aad)
    {
        if (slot.Length < 1 + PublicKeySize || slot[0] != P256) throw new CryptographicException("Not a member slot of a known algorithm.");
        var ephemeralPublic = slot.AsSpan(1, PublicKeySize);
        using var ephemeral = ImportPublic(ephemeralPublic);
        var kek = Kek(recipientPrivate, ephemeral.PublicKey, ephemeralPublic, PublicOf(recipientPrivate), info);
        try
        {
            return VaultCrypto.Open(kek, slot.AsSpan(1 + PublicKeySize), Aad(aad));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(kek);
        }
    }

    /// <summary>A new ML-KEM-768 key pair.</summary>
    public static MLKem NewKemKeyPair() => MLKem.GenerateKey(MLKemAlgorithm.MLKem768);

    /// <summary>The ML-KEM-768 key pair of a 64-byte seed from <see cref="KemSeedOf"/>, or one derived: every seed is valid.</summary>
    public static MLKem KemFromSeed(ReadOnlySpan<byte> seed)
    {
        if (seed.Length != KemSeedSize) throw new CryptographicException("Not an ML-KEM-768 seed.");
        return MLKem.ImportPrivateSeed(MLKemAlgorithm.MLKem768, seed);
    }

    /// <summary>The private seed of an ML-KEM key pair, 64 bytes.</summary>
    public static byte[] KemSeedOf(MLKem key) => key.ExportPrivateSeed();

    /// <summary>The hybrid public key of a P-256 and an ML-KEM-768 key pair: <see cref="HybridPublicKeySize"/> bytes.</summary>
    public static byte[] HybridPublicOf(ECDiffieHellman ec, MLKem kem) => [.. PublicOf(ec), .. kem.ExportEncapsulationKey()];

    /// <summary><see cref="CryptographicException"/> unless <paramref name="publicKey"/> is a hybrid public key: its P-256 point
    /// on the curve and its encapsulation key one that ML-KEM-768 imports (FIPS 203's modulus check).</summary>
    public static void RequireHybrid(ReadOnlySpan<byte> publicKey)
    {
        if (publicKey.Length != HybridPublicKeySize) throw new CryptographicException("Not a hybrid public key.");
        RequireOnCurve(publicKey[..PublicKeySize]);
        using var _ = ImportKemPublic(publicKey[PublicKeySize..]);
    }

    /// <summary>Wraps <paramref name="vaultKey"/> to a member's hybrid public key (algorithm 2), bound to <paramref name="aad"/>.</summary>
    public static byte[] WrapHybrid(ReadOnlySpan<byte> recipientHybridPublic, byte[] vaultKey, string aad) => WrapHybridFor(Info, recipientHybridPublic, vaultKey, aad);

    /// <summary><see cref="WrapHybrid"/> for a slot of another kind, under its own <paramref name="info"/>.</summary>
    public static byte[] WrapHybridFor(string info, ReadOnlySpan<byte> recipientHybridPublic, byte[] vaultKey, string aad)
    {
        if (recipientHybridPublic.Length != HybridPublicKeySize) throw new CryptographicException("Not a hybrid public key.");
        var recipientEcPublic = recipientHybridPublic[..PublicKeySize];
        var recipientKemPublic = recipientHybridPublic[PublicKeySize..];
        using var recipient = ImportPublic(recipientEcPublic);
        using var recipientKem = ImportKemPublic(recipientKemPublic);
        using var ephemeral = NewKeyPair();
        var ephemeralPublic = PublicOf(ephemeral);
        byte[]? kemSecret = null, ecSecret = null, kek = null;
        try
        {
            recipientKem.Encapsulate(out var ciphertext, out kemSecret);
            ecSecret = ephemeral.DeriveRawSecretAgreement(recipient.PublicKey);
            kek = HybridKek(kemSecret, ecSecret, ephemeralPublic, recipientEcPublic, ciphertext, recipientKemPublic, info);
            return [Hybrid, .. ephemeralPublic, .. ciphertext, .. VaultCrypto.Seal(kek, vaultKey, aad + (char)Hybrid)];
        }
        finally
        {
            Zero(kemSecret, ecSecret, kek);
        }
    }

    /// <summary>The vault key a member slot of either algorithm holds; <see cref="CryptographicException"/> as <see cref="UnwrapFor(string, ECDiffieHellman, byte[], string)"/>,
    /// and for a hybrid slot when <paramref name="kem"/> is missing.</summary>
    public static byte[] Unwrap(ECDiffieHellman ec, MLKem? kem, byte[] slot, string aad) => UnwrapFor(Info, ec, kem, slot, aad);

    /// <summary>The key a slot of either algorithm from <see cref="WrapP256PendingFor"/> or <see cref="WrapHybridFor"/> with the same <paramref name="info"/>
    /// holds: the first byte says which.</summary>
    public static byte[] UnwrapFor(string info, ECDiffieHellman ec, MLKem? kem, byte[] slot, string aad)
    {
        if (slot.Length == 0 || slot[0] != Hybrid) return UnwrapFor(info, ec, slot, aad);
        if (kem is null) throw new CryptographicException("A hybrid slot needs the ML-KEM private key.");
        if (slot.Length < 1 + PublicKeySize + KemCiphertextSize) throw new CryptographicException("Not a member slot of a known algorithm.");
        var ephemeralPublic = slot.AsSpan(1, PublicKeySize);
        var ciphertext = slot.AsSpan(1 + PublicKeySize, KemCiphertextSize);
        using var ephemeral = ImportPublic(ephemeralPublic);
        // The recipient's public keys first: nothing that can throw comes between a secret and the finally that zeroes it.
        var recipientEcPublic = PublicOf(ec);
        var recipientKemPublic = kem.ExportEncapsulationKey();
        byte[]? kemSecret = null, ecSecret = null, kek = null;
        try
        {
            kemSecret = new byte[MLKemAlgorithm.MLKem768.SharedSecretSizeInBytes];
            kem.Decapsulate(ciphertext, kemSecret);
            ecSecret = ec.DeriveRawSecretAgreement(ephemeral.PublicKey);
            kek = HybridKek(kemSecret, ecSecret, ephemeralPublic, recipientEcPublic, ciphertext, recipientKemPublic, info);
            return VaultCrypto.Open(kek, slot.AsSpan(1 + PublicKeySize + KemCiphertextSize), aad + (char)Hybrid);
        }
        finally
        {
            Zero(kemSecret, ecSecret, kek);
        }
    }

    /// <summary>The vault key a member slot of either algorithm holds, opened with <paramref name="keys"/>.</summary>
    public static byte[] Unwrap(SlotKeyPair keys, byte[] slot, string aad) => UnwrapFor(Info, keys.Ec, keys.Kem, slot, aad);

    /// <summary>The key a slot of either algorithm and of the kind <paramref name="info"/> holds, opened with <paramref name="keys"/>.</summary>
    public static byte[] UnwrapFor(string info, SlotKeyPair keys, byte[] slot, string aad) => UnwrapFor(info, keys.Ec, keys.Kem, slot, aad);

    /// <summary>The algorithm a slot was written with: its first byte, 0 for an empty one.</summary>
    public static byte AlgorithmOf(ReadOnlySpan<byte> slot) => slot.IsEmpty ? (byte)0 : slot[0];

    /// <summary>HKDF over <c>ss_kem ‖ ss_ec</c>, salted with the whole transcript (in the spirit of X-Wing and TLS's hybrid):
    /// the ephemeral key, the recipient's P-256 key, the KEM ciphertext and the recipient's encapsulation key. Both secrets
    /// are zeroed by the caller.</summary>
    private static byte[] HybridKek(byte[] kemSecret, byte[] ecSecret, ReadOnlySpan<byte> ephemeralPublic, ReadOnlySpan<byte> recipientEcPublic,
        ReadOnlySpan<byte> ciphertext, ReadOnlySpan<byte> recipientKemPublic, string info)
    {
        byte[] ikm = [.. kemSecret, .. ecSecret];
        try
        {
            return VaultCrypto.Derive(ikm, info + (char)Hybrid, [.. ephemeralPublic, .. recipientEcPublic, .. ciphertext, .. recipientKemPublic]);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(ikm);
        }
    }

    private static void Zero(params byte[]?[] secrets)
    {
        foreach (var secret in secrets) CryptographicOperations.ZeroMemory(secret);
    }

    /// <summary>An ML-KEM-768 encapsulation key as a key object; OpenSSL refuses one with a coefficient not below q on import.</summary>
    private static MLKem ImportKemPublic(ReadOnlySpan<byte> kemPublic)
    {
        if (kemPublic.Length != KemPublicKeySize) throw new CryptographicException("Not an ML-KEM-768 encapsulation key.");
        return MLKem.ImportEncapsulationKey(MLKemAlgorithm.MLKem768, kemPublic);
    }

    /// <summary>A public key as a key object, after <see cref="RequireOnCurve"/> (OpenSSL checks it on import as well).</summary>
    private static ECDiffieHellman ImportPublic(ReadOnlySpan<byte> publicKey)
    {
        RequireOnCurve(publicKey);
        var parameters = new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = new ECPoint { X = publicKey.Slice(1, CoordinateSize).ToArray(), Y = publicKey.Slice(1 + CoordinateSize, CoordinateSize).ToArray() },
        };
        parameters.Validate();
        var key = ECDiffieHellman.Create();
        key.ImportParameters(parameters);
        return key;
    }

    /// <summary>HKDF over the shared point's raw x-coordinate; the algorithm byte ends the info.</summary>
    private static byte[] Kek(ECDiffieHellman own, ECDiffieHellmanPublicKey other, ReadOnlySpan<byte> ephemeralPublic, ReadOnlySpan<byte> recipientPublic, string info)
    {
        var ikm = own.DeriveRawSecretAgreement(other);
        try
        {
            return VaultCrypto.Derive(ikm, info + (char)P256, [.. ephemeralPublic, .. recipientPublic]);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(ikm);
        }
    }

    /// <summary>The AAD with the algorithm byte at its end: a char below 0x80 is that very byte in UTF-8.</summary>
    private static string Aad(string aad) => aad + (char)P256;

    private static BigInteger Mod(BigInteger value, BigInteger m) => ((value % m) + m) % m;
}

/// <summary>
/// The private keys a slot opens with: the P-256 key pair and, once its holder has one, the ML-KEM-768 key pair beside it
/// (ADR 0149). <see cref="PublicKey"/> is the key to wrap to: the hybrid one where there is an ML-KEM key, the P-256 one
/// alone otherwise. Disposes both.
/// </summary>
public sealed class SlotKeyPair(ECDiffieHellman ec, MLKem? kem) : IDisposable
{
    public ECDiffieHellman Ec { get; } = ec;

    public MLKem? Kem { get; } = kem;

    /// <summary>The algorithm a slot wrapped to <see cref="PublicKey"/> is written with.</summary>
    public byte Alg => Kem is null ? MemberSlotCrypto.P256 : MemberSlotCrypto.Hybrid;

    public byte[] PublicKey => Kem is null ? MemberSlotCrypto.PublicOf(Ec) : MemberSlotCrypto.HybridPublicOf(Ec, Kem);

    public void Dispose()
    {
        Ec.Dispose();
        Kem?.Dispose();
    }
}
