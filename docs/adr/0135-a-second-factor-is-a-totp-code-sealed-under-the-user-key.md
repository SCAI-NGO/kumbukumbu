# 0135. A second factor is a TOTP code, its secret sealed under the user key

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Two-factor sign-in](../superpowers/specs/2026-12-08-two-factor-design.md)

## Context

A stolen password signed in to everything (gap report S1). People asked for codes from an authenticator app such as Bitwarden as a second factor. The vault keys come from the password, and that stays: a second factor guards the way in, it doesn't seal anything.

## Decision

- An account may add a second factor: RFC 6238 codes (HMAC-SHA-1, 6 digits, 30 s, one step either side), from a 20-byte secret confirmed with a first code before it counts.
- The secret is kept on the user document, **sealed under a key derived from the user key**, and sealed again when the user key rotates.
- Signing in and recovering with the recovery key ask for a code after the password or recovery key is right, in a second round of the same request (`two-factor-required`); no state is kept between the rounds.
- Ten single-use recovery codes (50 bits each, SHA-256 hashes) stand in for the app at sign-in and recovery.
- A code once accepted is refused for the rest of its window; 5 wrong codes per account per 15 minutes, counted on the user document.
- `KUMBU_REQUIRE_TWO_FACTOR=true` makes every session without one set it up first, enforced by the server; an admin may remove a member's second factor, which is logged and shown to the member at their next sign-in.
- No "remember this device".

## Why

- **Sealed under the user key, not a server key:** the code is checked only once the password or recovery key has opened the user key, and in a session the key is at hand, so the server can always open it when it needs it. The spec's default was the server's key; this instance's only server secret lives in the same database, so a dump would have given the secret. Now a dump gives nothing, and a dump plus the password still lacks the phone. The cost is one more field that the key rotation seals again.
- **SHA-1, 6 digits, 30 s:** every common app's default; other parameters show wrong codes without a warning in apps that ignore them.
- **Stateless rounds:** nothing half-signed-in to expire or steal; a second Argon2 run, bounded by the sign-in limiter.
- **The throttle on the document:** it holds across processes and restarts; 5 guesses per 15 minutes against 3 valid codes in 10^6 give about 1 in 66,000 a day.
- **No trusted devices:** sessions last 30 days already; every trusted device is another cookie to steal.

## Consequences

- Someone who loses both the phone and the recovery codes needs an admin.
- The key rotation (recovery, Re-encrypt my vaults) carries the secret over; a secret that doesn't open is left as it is, and the recovery codes still work.
- The password's sign-in answer tells whether the password was right before the code is asked, as every two-step sign-in does.
- API keys, WebDAV shares and pairing codes stay credentials of their own; OAuth consent happens in a signed-in browser.
