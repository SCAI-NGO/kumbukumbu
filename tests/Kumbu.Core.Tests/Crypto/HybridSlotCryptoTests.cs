// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;

namespace Kumbu.Core.Tests.Crypto;

/// <summary>Algorithm 2 of a member slot: P-256 and ML-KEM-768 together (ADR 0149).</summary>
public class HybridSlotCryptoTests
{
    private const string Aad = "slot:v1:member:m1";
    private const string Info = "kumbu/v1/member-slot";

    private static readonly byte[] VaultKey = VaultCrypto.NewKey();

    private sealed class Member : IDisposable
    {
        public ECDiffieHellman Ec { get; } = MemberSlotCrypto.NewKeyPair();
        public MLKem Kem { get; init; } = MemberSlotCrypto.NewKemKeyPair();
        public byte[] Public => MemberSlotCrypto.HybridPublicOf(Ec, Kem);

        public void Dispose()
        {
            Ec.Dispose();
            Kem.Dispose();
        }
    }

    [Fact]
    public void A_hybrid_slot_unwraps_with_both_private_keys()
    {
        using var bob = new Member();
        var slot = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);

        Assert.Equal(MemberSlotCrypto.HybridPublicKeySize, bob.Public.Length);
        Assert.Equal(MemberSlotCrypto.Hybrid, slot[0]);
        Assert.Equal(0x04, slot[1]);
        Assert.Equal(1 + 65 + 1088 + 1 + 12 + 32 + 16, slot.Length);
        Assert.Equal(VaultKey, MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, slot, Aad));
        // A fresh ephemeral key and a fresh encapsulation every time.
        var again = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);
        Assert.NotEqual(slot.AsSpan(1, 65).ToArray(), again.AsSpan(1, 65).ToArray());
        Assert.NotEqual(slot.AsSpan(66, 1088).ToArray(), again.AsSpan(66, 1088).ToArray());
    }

    [Fact]
    public void A_p256_slot_still_opens_where_both_keys_are_given()
    {
        using var bob = new Member();
        var slot = MemberSlotCrypto.WrapP256Pending(MemberSlotCrypto.PublicOf(bob.Ec), VaultKey, Aad);

        Assert.Equal(VaultKey, MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, slot, Aad));
        Assert.Equal(VaultKey, MemberSlotCrypto.Unwrap(bob.Ec, null, slot, Aad));
    }

    [Fact]
    public void A_hybrid_slot_needs_the_kem_key_and_never_opens_as_p256()
    {
        using var bob = new Member();
        var slot = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);

        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, null, slot, Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, slot, Aad));
    }

    [Fact]
    public void Another_recipient_or_either_half_swapped_opens_nothing()
    {
        using var bob = new Member();
        using var carol = new Member();
        var slot = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);

        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(carol.Ec, carol.Kem, slot, Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, carol.Kem, slot, Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(carol.Ec, bob.Kem, slot, Aad));
    }

    [Fact]
    public void Every_changed_part_of_a_slot_opens_nothing()
    {
        using var bob = new Member();
        var slot = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);

        // The algorithm byte, a bit of the ephemeral key's x (off the curve or another point), the KEM ciphertext, the sealed part.
        foreach (var (index, flip) in new[] { (0, 0x03), (5, 0x01), (66, 0x01), (66 + 1087, 0x80), (1 + 65 + 1088 + 20, 0x01), (slot.Length - 1, 0x01) })
        {
            var changed = (byte[])slot.Clone();
            changed[index] ^= (byte)flip;
            Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, changed, Aad));
        }

        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, slot[..^1], Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, slot[..100], Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, slot, "slot:v2:member:m1"));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.UnwrapFor("kumbu/v1/fetch-slot", bob.Ec, bob.Kem, slot, Aad));
    }

    [Fact]
    public void A_public_only_kem_key_or_an_empty_sealed_part_opens_nothing()
    {
        using var bob = new Member();
        using var publicOnly = MLKem.ImportEncapsulationKey(MLKemAlgorithm.MLKem768, bob.Kem.ExportEncapsulationKey());
        var slot = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);

        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, publicOnly, slot, Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(bob.Ec, bob.Kem, slot[..(1 + 65 + 1088)], Aad));
    }

    [Fact]
    public void A_slot_of_another_kind_opens_only_as_that_kind()
    {
        using var app = new Member();
        var slot = MemberSlotCrypto.WrapHybridFor("kumbu/v1/fetch-slot", app.Public, VaultKey, Aad);

        Assert.Equal(VaultKey, MemberSlotCrypto.UnwrapFor("kumbu/v1/fetch-slot", app.Ec, app.Kem, slot, Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(app.Ec, app.Kem, slot, Aad));
    }

    [Fact]
    public void The_kek_takes_both_secrets_and_the_whole_transcript()
    {
        using var bob = new Member();
        var slot = MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad);

        Assert.Equal(VaultKey, OpenByHand(bob, slot));
        Assert.ThrowsAny<CryptographicException>(() => OpenByHand(bob, slot, ikmOrder: false));
        Assert.ThrowsAny<CryptographicException>(() => OpenByHand(bob, slot, withKem: false));
        Assert.ThrowsAny<CryptographicException>(() => OpenByHand(bob, slot, withCiphertext: false));
        Assert.ThrowsAny<CryptographicException>(() => OpenByHand(bob, slot, withKemPublic: false));
        Assert.ThrowsAny<CryptographicException>(() => OpenByHand(bob, slot, info: Info + "\u0001"));
        Assert.ThrowsAny<CryptographicException>(() => OpenByHand(bob, slot, aad: Aad + "\u0001"));
    }

    [Fact]
    public void A_hybrid_public_key_is_checked_in_both_halves()
    {
        using var bob = new Member();
        var good = bob.Public;
        MemberSlotCrypto.RequireHybrid(good);

        var offCurve = (byte[])good.Clone();
        offCurve[64] ^= 0x01;
        // An encapsulation key whose first coefficient is 4095, not below q = 3329 (FIPS 203 §7.2's modulus check).
        var badKem = (byte[])good.Clone();
        badKem[65] = 0xff;
        badKem[66] |= 0x0f;

        foreach (var key in new[] { offCurve, badKem, good[..^1], good[..65], [.. good, 0] })
        {
            Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.RequireHybrid(key));
            Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.WrapHybrid(key, VaultKey, Aad));
        }
    }

    [Fact]
    public void A_kem_seed_kept_away_is_the_same_key_pair_again()
    {
        using var bob = new Member();
        var seed = MemberSlotCrypto.KemSeedOf(bob.Kem);
        using var again = MemberSlotCrypto.KemFromSeed(seed);

        Assert.Equal(MemberSlotCrypto.KemSeedSize, seed.Length);
        Assert.Equal(bob.Kem.ExportEncapsulationKey(), again.ExportEncapsulationKey());
        Assert.Equal(VaultKey, MemberSlotCrypto.Unwrap(bob.Ec, again, MemberSlotCrypto.WrapHybrid(bob.Public, VaultKey, Aad), Aad));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.KemFromSeed(seed[..32]));
    }

    [Fact]
    public void A_fixed_test_vector_unwraps()
    {
        // Computed once with this construction; any change to it (IKM, info, salt, AAD, layout) breaks this.
        using var ec = MemberSlotCrypto.FromPrivate(Convert.FromHexString(VectorEcPrivate));
        using var kem = MemberSlotCrypto.KemFromSeed(Convert.FromHexString(VectorKemSeed));

        Assert.Equal(VectorVaultKey, Convert.ToHexStringLower(MemberSlotCrypto.Unwrap(ec, kem, Convert.FromHexString(VectorSlot), Aad)));
    }

    /// <summary>The slot opened step by step as ADR 0149 describes it, independently of <see cref="MemberSlotCrypto"/>.</summary>
    private static byte[] OpenByHand(Member recipient, byte[] slot, string info = Info + "\u0002", string aad = Aad + "\u0002",
        bool ikmOrder = true, bool withKem = true, bool withCiphertext = true, bool withKemPublic = true)
    {
        var ephemeralPublic = slot.AsSpan(1, 65).ToArray();
        var ciphertext = slot.AsSpan(66, 1088).ToArray();
        using var ephemeral = ECDiffieHellman.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = new ECPoint { X = ephemeralPublic[1..33], Y = ephemeralPublic[33..] },
        });
        var ecSecret = recipient.Ec.DeriveRawSecretAgreement(ephemeral.PublicKey);
        var kemSecret = recipient.Kem.Decapsulate(ciphertext);
        byte[] ikm = !withKem ? ecSecret : ikmOrder ? [.. kemSecret, .. ecSecret] : [.. ecSecret, .. kemSecret];
        var publicKey = recipient.Public;
        byte[] salt = [.. ephemeralPublic, .. publicKey[..65], .. (withCiphertext ? ciphertext : []), .. (withKemPublic ? publicKey[65..] : [])];
        var kek = new byte[32];
        HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, kek, salt, Encoding.UTF8.GetBytes(info));
        return VaultCrypto.Open(kek, slot.AsSpan(1 + 65 + 1088), aad);
    }

    private const string VectorEcPrivate = "c3cae9d935bbf207b3ef611408806a7aecf2563371610684eb1f2a12d48facb5";
    private const string VectorKemSeed = 
        "04b47dea46167f6ea61128b7ae60e822f017bcbff3e7938dcc08677050d7785d61b31643af79506d60d8e4c5fec4d41d6b76012be2ebfbc3a705f04e2cb8e1d5";
    private const string VectorSlot = 
        "020469354d02f53baa8919e03759d25ad078c4e13aa8c1a4f3d87aa0bf898fd91011218463e6b0ff693c2d7c87312bf5d15e9b3159b743904f66cb07292b74e8" +
        "2ed83ff6c6af4f8d55f213c666b8774a439166a17142972cd63ab13d94670fd572d36da53c83218013b97d9171ab0392169c5fddbba890261e84a076f8f498f6" +
        "fa880cee4b542fd700b9edc947a62288e74f0ce95f47c1e90f2f7f7522181407f0f5b246703ae9a9b914163ba1b381b0c57e0d10b31c81e9ff8c2ccf8c77a67d" +
        "44bd8594f4cca69407573ba346188ccf0d89999d7b3817c06e851c413177031a9ba33892e5a94cef4619b66114a2614b14aaeb92d319eed5c0812a6b3e8f95ed" +
        "d3193389a7a1b31bbc83b7e322edd37bd00738251f0dc71684345f5abbbaa9a476d2431264e86bf04d70d709bf0eab14cb8c50ae8ff94626c9cf4199c84b31c5" +
        "a6bd205f15ac13ef0a83c60ecda255cd2e189055cffbe6a5a34d09db0e019f911207e9f7e5caa60fa0106e2d4c3b8edb6dd63e79a937c04da94c045ae20ab138" +
        "b0951457d4017e8c1831ca32485f746a64229ff519b3d1303c4a825a6aee914d68ae1280c36e8918eabf3fc593867911143325689362c0355d3bb9ded4ee7287" +
        "a87f7f80744d6c2d8a9af0abbc4b77a8443a9a952a88bf1e6e3e8cb5ecc9e15afded2e16c16770332cbee77f930a67189976eb872c3d797165bc9ab62fe537c3" +
        "5ffdc59988e7829d59d37a8d5c0e05ddf3263c0314b0d3a04172dc7a73ca552bcedb711b91b4fc35b80f63b6cf75f710232540e479c7bbda399d1f0c8c1bba06" +
        "41bfb1184d55936ccf859142e14be19cfddb94636fbb720c13f8d5870e724159713fa67a3ffb50388bee80e6d9a62e61c3d6c4758790a77e32cc689d187a0972" +
        "6d96f029ef710f6cf80a281326529ddc0f6c711d3a0ee0681465e4b161e41194d52b99de9d7cfdc6a8352f38675fdc4d978b8d0d4449caa1488499a1c4496ab0" +
        "0d316aa3a381b52c7349b2ff580e7fab86327c8f913132d9ca614254e4e9f53bf861e33c45224373aa840c6cdc7363b8d9923c9a649a0eb736f6402ce5af61b4" +
        "81e9df8b50b3b2f47ee714bcb9d78318e022c7477fe43da623b1ad0a200ebb97b2df6ffda5a75e448f2f6f8c95f6529fe8e1b4a0f8750d660cba08ffede8745d" +
        "dd5212dd4bb1cd0fe4d3b82cf75cc29dd2e31ead94f1ab3eaeb674e415487142623e35de1642b3e4a3c8807b3823888b34c0136541d450be5dd8bdbcbd87734e" +
        "d99cb9f75a93fe76754f3fd75eda9e9332880d8e7deae5adf5dd8b14e5e45592b77aec712e6b727ebf9019830243948fdfafb4e0b71472b27a7a192f714b12aa" +
        "7b9b3609910e64ca6ada46a8e938f3bdf67a1198fa18a108c9bc7212683a2c6ae6bf3d5391a756eb2b1264097f31900a3edc05d0a65156375dfd42fccadb2d86" +
        "f623b6ee113b8d44f20b7e9f0dd57aa6254d0ab2c5c335374c0e3f26cb04e4b8acca27b5899c9976c720305d35259d002ddf2f67a27ef0310e4bf010e8817a45" +
        "70066cce831f907ebe2becacd0df405d0cb3ade9e7075ba22e6751231c0b4e528b90a49a291e7997690459e42ad652b333cdebb9b31cba6cab9e325207bc22f9" +
        "f7f301d5a956989cd1b8ea7c3735b0c0e9b9f46f4f3123e3de9f2023b92cfe12ee39f207bb11960c2b8504207dd97235e94b01816068206474752b50fb85d0";
    private const string VectorVaultKey = "e27a0e5ed223327ef69de11cd0cd534cea46e9220e4c304ccb556ca63d22b993";
}
