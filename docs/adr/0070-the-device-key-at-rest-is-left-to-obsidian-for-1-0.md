# 0070. The device key at rest is left to Obsidian for 1.0

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decided by:** Chris (maintainer)
- **Spec:** none; `docs/security-architecture.md` §6 ("On the device") and §9, issue #49

## Context

The Obsidian plugin keeps its device key in Obsidian's `SecretStorage` (Obsidian 1.11.4 and newer). How `SecretStorage` protects a secret at rest on each platform is not documented by Obsidian and has not been checked by us (#49, open since the v0.2.0 review). On the desktop it most likely rests on Electron's `safeStorage` (Keychain, DPAPI, libsecret or KWallet), which on Linux without a keyring keeps secrets practically unprotected; a plugin can't tell. For Android and iOS nothing is documented.

## Decision

For 1.0 we accept the gap: the security document promises nothing about how a device key is protected on the device's disk, says that on Linux without a keyring it may be practically unprotected, and names revoking the key in Access as the answer to a lost device. #49 is closed. Checking each platform comes after 1.0.

## Why

- Whoever reads the device's disk already reads the synced vault there in plain text; the key adds only `maintain` on that one vault, never other vaults, the account, export or publishing.
- The key is revocable in Access, and a write after a pause of more than 14 days warns the user.
- Checking five platforms by hand is M for a gain that doesn't change what we tell people to do; an honest sentence costs nothing.

Weighed and set aside: a key of our own encrypted under a password typed in Obsidian at every start (safer at rest, but it breaks background sync and moves the secret into a prompt), and holding 1.0 for the platform check.

## Consequences

- The security document lists #49 among the decisions taken on purpose, no longer among the open questions.
- A platform check after 1.0 that finds more, or less, than this updates §6 with what each platform does.
