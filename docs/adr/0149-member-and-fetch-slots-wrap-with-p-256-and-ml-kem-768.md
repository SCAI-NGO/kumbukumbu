# 0149. Member and fetch slots wrap with P-256 and ML-KEM-768 together

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** "Hybrid member slots and fetch slots (1.0.0)", in the maintainer's notes (Ideas, 2026-12-08)

## Context

Member slots (a vault key wrapped to a member) and fetch slots (a person's fetch key wrapped to an app) use ECDH over P-256, the system's one classical public-key primitive (`docs/security-architecture.md` §2, §5.1). Whoever keeps a database dump today could open them with a quantum computer later. In December 2026 the large AI and cloud companies backed the U.S. guidance to move to NIST's post-quantum standards as soon as possible, after finding weaknesses they haven't disclosed; at the same time new lattice results lowered the long-term confidence in ML-KEM, without a practical attack. The slot format has started with an algorithm byte since 0.3.0, left free for this.

## Decision

From 1.0.0, member slots and fetch slots are written with algorithm byte 2: P-256 ECDH and ML-KEM-768 encapsulation together, both shared secrets into one HKDF-SHA256 with the whole transcript (both public keys, the ephemeral key, the KEM ciphertext) as salt, the key sealed with AES-256-GCM as before. Every user and every app gets an ML-KEM-768 key pair beside its P-256 one. Slots with byte 1 still open, and move to byte 2 when their holder next comes by: a member at her sign-in, an API key at its next fetch, a connection at its next token refresh. The one place that may still write byte 1 is wrapping to the pin of a member who hasn't signed in since, at a re-key or a rotation; a count of slots by algorithm shows how many are left. The server refuses to start where ML-KEM isn't available.

## Why

- **Hybrid, not ML-KEM alone:** a slot is as strong as the stronger of the two. P-256 covers a flaw in ML-KEM or in its young implementations, ML-KEM covers the quantum computer. It is what TLS does (X25519MLKEM768).
- **ML-KEM-768, not 1024:** NIST category 3 and the TLS default; beside a 128-bit-class curve, 1024 gains nothing.
- **P-256 kept, not X25519:** .NET has no X25519, and the existing slots and pins are P-256; the hybrid adds one dependency-free primitive (.NET 10's `MLKem` on OpenSSL 3.5) and changes nothing that works.
- **Migration at the holder's visit, no background job:** the server can't re-wrap without a credential, which is the point of the design. A member's ML-KEM key comes only from her own session, never from her user document (collab design §5.4), so a pin can only be upgraded by her.
- **Refusing to start without ML-KEM** rather than falling back to P-256 alone: a silent downgrade would be a misleading state.
- **No vault-level "byte 1 refused" mark yet:** once every pin of a vault names byte 2, no code path writes byte 1 for it, and a database-level attacker can't make a slot that opens without the vault key.

## Consequences

- A slot grows from about 130 bytes to about 1,215, a hybrid public key from 65 to 1,249; negligible beside a vault.
- **Accepted risk:** memberships whose member never signs in again, API keys never used again and connections never refreshed stay on byte 1, and every backup made before the upgrade stays harvestable. Nothing fixes an old backup but deleting it; the release notes tell operators so.
- Byte 1 stays readable until a later decision retires it; the count of slots by algorithm tells when.
- The server needs OpenSSL 3.5 or newer; tests need it too, on CI and on a developer's machine. The default .NET 10 images are Ubuntu 24.04 with OpenSSL 3.0, so the image is built on the `10.0-resolute` ones (Ubuntu 26.04, OpenSSL 3.5) and the CI jobs that run the server on `ubuntu-26.04`.
- A test keeps every write path on byte 2 except the named pending case.
