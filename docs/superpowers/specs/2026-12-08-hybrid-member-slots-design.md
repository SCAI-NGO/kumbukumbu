# Hybrid member slots and fetch slots (1.0.0)

- **Date:** 2026-12-08
- **Decision record:** [ADR 0149](../../adr/0149-member-and-fetch-slots-wrap-with-p-256-and-ml-kem-768.md)
- **Source:** the maintainer's spec "Hybrid member slots spec 2026-12-08" (Ideas), settled in the project thread of the same day

This is the as-built design: what the source spec asked for, what was built, and where and why it differs.

## Goal

Member slots (a vault key wrapped to a member) and fetch slots (a person's fetch key wrapped to an API key or an app connection) are the only places the system relies on classical public-key cryptography (`docs/security-architecture.md` §2). A dump harvested today must not open them once a quantum computer can break P-256. From 1.0.0 every new slot of either kind is hybrid, and old ones move at their holder's next visit.

## The primitive (algorithm byte 2)

`MemberSlotCrypto` (`src/Kumbu.Core/Crypto/MemberSlotCrypto.cs`):

```
slot  = 0x02 | ephemeral P-256 point (65) | ML-KEM-768 ciphertext (1088) | AES-256-GCM(nonce | ct | tag)
KEK   = HKDF-SHA256(IKM  = ss_kem ‖ ss_ec,
                    salt = ephemeral ‖ recipient P-256 ‖ ct_kem ‖ recipient ML-KEM ek,
                    info = <info> ‖ 0x02)
AAD   = <aad> ‖ 0x02
```

A hybrid public key is the uncompressed P-256 point followed by the ML-KEM-768 encapsulation key: 65 + 1,184 = 1,249 bytes. ML-KEM private keys are stored as their 64-byte seed. Every secret is zeroed in `finally`.

- **Why the whole transcript in the salt:** binds the KEK to both public keys and both ciphertexts, so neither half can be swapped or replayed into another slot (the X-Wing/TLS combiner argument).
- **Why the algorithm byte in `info` and the AAD:** a byte-2 slot cut down to look like byte 1 derives another key and fails the tag.
- **Why the seed and not the expanded key:** 64 bytes instead of 2,400, and the expanded key is derived the same way every time.

`Unwrap` dispatches on the first byte and opens byte 1 and byte 2. Byte-1 wrapping is renamed `WrapP256Pending` and is called only where the recipient's pin still names a P-256 key (below); a test (`PinTests`) holds every wrap call site to that list.

## Keys

- **Users** get `kemPublicKey` and `kemPrivateKey` (the seed, sealed under the user key, context `user-kem-private:{userId}:{sha256(publicKey ‖ kemPublicKey)}`) beside the P-256 pair. New accounts get both at creation; old accounts get the ML-KEM pair at their next sign-in or session load (`MemberKeys.EnsureAsync`, conditional on the P-256 key being unchanged). Key rotation (`UserKeyRotation`) makes both pairs anew.
- **API keys:** the ML-KEM seed comes from the key's secret like the P-256 scalar does (HKDF label `kumbu/v1/api-key-fetch-kem`), so nothing new is stored.
- **App connections:** the fetch private key grows from 32 to 96 bytes (scalar ‖ ML-KEM seed). It travels sealed in the refresh token as before; 32-byte keys still open.
- **Pins** (`MembershipPin`, sealed under the vault key) carry `Alg` 1 or 2 and the matching public key; `PinnedKey` checks the length and the curve point (and the encapsulation key's coefficients through `MLKem.ImportEncapsulationKey`) and refuses anything else.

## Migration at the holder's visit

The server holds no credential that opens a slot, so it can't move one by itself; each holder's own credential does it.

- **Members:** at sign-in **and at session load** (`AccountApi`, after `FetchKeys.SettleAsync`), `Memberships.UpgradeSlotsAsync` opens her private keys and moves each of her byte-1 member slots, one transaction per membership: the membership must be active and hers, the vault not mid re-key, the slot unchanged since read, the pin equal to her P-256 key. It writes the hybrid pin with `Revision + 1` and the byte-2 slot. A conflict leaves the slot for the next visit. It never fails its caller.
- **API keys:** at the next fetch (`FetchKeys.ForCallerAsync`), the slot is opened and rewrapped hybrid, conditional on the public key and slot being unchanged.
- **App connections:** at the next token refresh (`OAuthTokens`), the ML-KEM seed is appended to the fetch private key in the new refresh token and the slot rewrapped in the same write; fetching keeps working throughout.

The one remaining writer of byte 1 is `WrapTo` for a member whose pin still names a P-256 key, at a re-key or someone else's rotation: she hasn't visited since 1.0.0, so her ML-KEM key isn't known. Her slot moves at her next visit.

## Counting

`Memberships.CountsAsync` counts slots by kind (`member`, `api_key`, `connection`) and algorithm, by the slot's binary size (`$binarySize > 600` is hybrid). Exposed as:

- the gauge `kumbu_key_slots{kind, alg}` (fixed label sets, no ids);
- a row "Post-quantum key wrapping" in the admin's Server health (`keySlotsP256`, `keySlotsHybrid` on `AdminServerView`), OK at zero pending, otherwise "n of m still wrapped with P-256 alone", in all 12 UI languages.

## Platform

.NET 10's `MLKem` needs OpenSSL 3.5. The default `mcr.microsoft.com/dotnet/*:10.0` tags are Ubuntu 24.04 with OpenSSL 3.0.13, where `MLKem.IsSupported` is false. The image is built on `10.0-resolute` (Ubuntu 26.04, OpenSSL 3.5.5), pinned by digest; the CI jobs that run the server use `ubuntu-26.04`. `KumbuOptionsValidator` refuses to start without ML-KEM and says why. Shipped in PR 609 ahead of the rest.

## Where this differs from the source spec, and why

| Source spec | Built | Why |
|---|---|---|
| Base image `aspnet:10.0` (assumed Debian 13, OpenSSL 3.5) | `10.0-resolute` (Ubuntu 26.04) | The assumption was wrong: the default tags are Ubuntu 24.04 with OpenSSL 3.0, and there is no `-trixie` tag. Checked with Docker. Chris chose resolute and the CI pin. |
| A second field for an API key's or connection's hybrid fetch public key | The existing `fetchPublicKey` holds the hybrid key | Its length says which it is; one field can't disagree with the slot. |
| An `alg` field kept on each slot for counting | Counted by the slot's size | Can't drift from the data; no write path to forget it. |
| Members move at sign-in | At sign-in and at session load | Sessions last weeks; waiting for the next password would leave most slots on byte 1 for a long time. |
| — | The move skips a vault mid re-key and raises the membership's revision | A re-key rewrites every slot; racing it could leave a slot under the old key. The revision makes concurrent membership edits notice. |
| No UI | A row in the admin's Server health | Chris asked for the count in the admin in 1.0.0. |

## Left for 1.1.0

- A vault-level mark that refuses byte 1 once every pin names byte 2.
- Retiring byte 1 altogether, once `kumbu_key_slots{alg="p256"}` stays at zero on the instances we know.

## Not covered

- **Old backups:** a dump made before a slot moved still holds its P-256 slot. Only deleting it helps; the README and the release notes say so.
- **A rolled-back pin** (security review, low): pins carry no generation, so whoever can write the database can put a membership's earlier P-256 pin back (it still opens under the same vault key), and the next re-key or rotation wraps the new vault key with P-256 alone, to her real key. Classical security stands; the post-quantum protection of that one slot is lost until her next visit moves it again. A real fix needs state the attacker can't roll back; with the vault-level mark of 1.1.0 it goes.
