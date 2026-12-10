# 0161. The offline copy opens with the password alone, also with a second factor on

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Chris, on Claude's recommendation (finding S10-08 of the 2026-12-10 security audit)
- **Spec:** [Two-factor sign-in](../superpowers/specs/2026-12-08-two-factor-design.md) §6; [Offline mode](../superpowers/specs/2026-11-22-offline-mode-design.md) §4.2

## Context

ADR 0135 asks for a code at sign-in. The browser's offline copy opens offline after a reload with the password, which unwraps its mirror key in the browser (ADR 0008). No server is asked there, so there is no one to check a code: someone who has the device and the password reads that device's copy without the second factor.

## Decision

The offline copy keeps opening with the password alone, also for someone with a second factor on. It is said where the second factor is described (README, the security architecture, the two-factor spec), so no one counts on the code for a device that keeps a copy. The way to protect such a device is to remove its copy (Settings, This device), or to turn offline off there.

## Why

- **A code can't seal anything:** a TOTP code is checked against a secret the server holds; offline, the browser would have to hold that secret beside the copy, where whoever has the device has it too. A check of it would be a door painted on the wall.
- **What the attacker must already have:** the device itself and the password. The second factor guards against a password that leaked elsewhere; this needs the device as well.
- Lost: refusing offline copies to people with a second factor (takes the feature from the people most careful about their account); a second secret kept on the device or a passkey's PRF to wrap the copy (a design of its own, for after 1.0.0, with passkeys, X9).

## Consequences

- A stolen device that keeps a copy, with a password the thief knows, gives the notes in that copy, as before; nothing on the server.
- The copy's idle lock, its removal from another device and the wipe signals (security architecture, "Offline mirror") are unchanged.
