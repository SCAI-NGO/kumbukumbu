# Two-factor sign-in with an authenticator app (S1)

- **Date:** 2026-12-08
- **Gap report item:** S1
- **Decisions:** [ADR 0135](../../adr/0135-a-second-factor-is-a-totp-code-sealed-under-the-user-key.md), [ADR 0136](../../adr/0136-sensitive-actions-take-the-code-instead-of-the-password.md)

## 1. What it is

A person may add a second factor to their account: codes from an authenticator app (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password). With it on, signing in and recovering with the recovery key ask for a current code too, and the actions that ask for the password again inside a session (§5) take a current code instead, like GitHub's sudo mode. Ten recovery codes stand in for the phone when it is lost. An admin may require a second factor of everyone.

Sealing doesn't change: the vault keys still come from the password. Signing in without a password is X9 (passkeys with PRF), after 1.0.0.

## 2. Codes

- RFC 6238 with HMAC-SHA-1, 6 digits and 30-second steps, one step either side accepted. *Why:* this is what every common app takes by default; SHA-256 or 8 digits are poorly supported, and a mismatch shows a wrong code without a warning.
- A 20-byte random secret (RFC 4226's recommended length), shown as Base32.
- **Replay:** a code once accepted is refused for the rest of its window. The last accepted step is kept, and only a later step is accepted; the write is conditional on the step kept, so two requests with one code can't both pass.
- **Throttle:** 5 wrong codes per account per 15 minutes, counted on the user document (so it holds across processes and restarts), on top of the sign-in and password-check limiters. Past it, every code is refused with 429 until the oldest wrong one is 15 minutes old, the right one too. *Why:* 6 digits are 10^6 codes and 3 are valid at a time; 5 guesses per 15 minutes give a 1-in-66,000 chance a day.

## 3. Setup and recovery codes

- Settings › Security, the row beside the passkeys placeholder: **Set up** opens a dialog with a QR code of `otpauth://totp/Kumbu%C2%B2:<username>?secret=…&issuer=Kumbu%C2%B2&algorithm=SHA1&digits=6&period=30` and the secret written out in groups of four, to copy.
- Setup finishes only when a first code is confirmed, and that step takes the password itself; making the secret needs the password window. *Why the password and not the window:* a non-remembered session's window is always open, and a factor a stolen session enrolled would then pass every step-up and lock the person out of sign-in and recovery (found in the security review). The server makes the secret (`POST /api/account/two-factor/setup`), the browser holds it and sends it back with the first code (`POST /api/account/two-factor`): nothing half-made is stored. *Why:* no pending state to expire or clean up; the secret is checked to be exactly 20 bytes, so a client can't choose a weak one, and a session that could choose its own could as well take the server's.
- Confirming shows **10 recovery codes** once: 10 characters each from a 32-letter alphabet without 0/O/1/I (50 bits), written `XXXXX-XXXXX`. Stored as SHA-256 hashes; each works once. *Why SHA-256 and no Argon2:* 50 random bits are out of reach of a guess against the hash, and the check costs nothing.
- Settings shows how many are left, and **New recovery codes** (the password or a current code, never the window alone, for the same reason) replaces all ten.
- **Turn off** takes the code or the password (§5).

## 4. Where the secret lives

On the user document, sealed under a key derived from the user key, as the voice and embeddings keys are, and sealed again when the user key is rotated (recovery, Re-encrypt my vaults). *Why, against the spec's default of the server's key:* the server checks the code only after the password (or the recovery key) has opened the user key, so it can open the secret at that moment; a database dump then gives nothing, where under a server key kept in the same database it would give the secret. Inside a session the user key is at hand, so the step-up check opens it too. See ADR 0135.

## 5. Where it is asked

- **Sign-in** (`POST /api/session`) stays one endpoint with two rounds. The first, with username and password, answers 401 of type `two-factor-required` once the password is right and a second factor is on, and starts no session. The browser keeps the password in memory and sends it again with `code`. A wrong code is 401 of type `two-factor-wrong`. A recovery code is accepted in the same field. *Why stateless:* no half-signed-in state on the server; the cost is a second Argon2 run, which the sign-in limiter already bounds. `lastSignInAt` moves only when both are right.
- **Recovery** (`POST /api/recover`) asks the same way, before anything is written. Otherwise the recovery key alone would get past the second factor.
- **Step-up** (ADR 0136): every confirmation of a sensitive action that takes the password today also takes `code`, a current TOTP code, in its place: the password window (`POST /api/session/confirm`), deleting a vault, one's own account or a user, repeating deletions, re-keying one vault, making or inviting an admin, maintain-role invitations and changes, emptying the trash, the discreet PIN, turning off the password for downloads, export tickets, removing another device's offline copy, publishing with the password, turning the second factor off and an admin's removal of someone's. Recovery codes are not taken there: the password is one click away.
- **Password only**, as the password itself is used for the keys: changing the password, Re-encrypt my vaults, a new recovery key.
- The field has `autocomplete="one-time-code"` and `inputmode="numeric"`, so Bitwarden fills it. "Use password instead" is one click away.

## 6. What stays unaffected

API keys, WebDAV shares and pairing codes are credentials of their own. MCP clients' OAuth passes through consent in a signed-in browser, so it is behind the second factor already. A session that exists when the second factor is turned on stays.

The browser's offline copy opens offline with the password alone (ADR 0161, from the 2026-12-10 security review). *Why:* no server is there to check a code, and a check in the browser would need the TOTP secret on the device beside the copy; it would stop no one who has the device. Said in the README and the security architecture; the protection for a device that may be lost is to remove its copy. A device-held second secret or a passkey's PRF wrapping the copy is a design for after 1.0.0.

## 7. Admin

- `KUMBU_REQUIRE_TWO_FACTOR=true` (`Kumbu:TwoFactor:Required`, default false): a session of someone without a second factor gets 403 of type `two-factor-setup-required` from every endpoint but its own session, the password window and the second factor's setup. The web app shows the setup until it is done. Enforced by the server, not only shown.
- The users list shows who has a second factor.
- **Lost phone, no codes left:** an admin removes a member's second factor (their own code or password). It is logged on the server with both ids, and the member is told at their next sign-in. *Why not in access history:* access history is the vaults' (who came into which vault); this is about an account. Never the primary admin's (L10-03): nobody acts on the primary admin but herself, as for her state, role and storage; *why:* another admin who also had her password could otherwise strip her code and sign in as her. The row shows the action disabled, with why.

## 8. Not done

- No "remember this device": sessions last long already, and every trusted device is another cookie to steal.
- No passkeys (X9), no SMS, no e-mail codes.

## 9. Manual verification

1. Settings › Security › Two-factor sign-in › Set up. Scan the QR code with Bitwarden (or Aegis). Enter the code. Ten recovery codes show; copy them.
2. Sign out, sign in: after the password, the code field shows and Bitwarden fills it. A wrong code says so; the sixth wrong code within 15 minutes is refused with a wait.
3. Sign in with a recovery code instead; Settings shows 9 left.
4. With a remembered session after its window closed, create an API key: the prompt asks for the code, "Use password instead" switches to the password.
5. Delete a test vault: the code is enough. Change the password: the password is asked.
6. Forgot password with the recovery key: the code is asked before the new password is set.
7. As admin: the users list marks who has it; Remove two-factor on a test user; that user signs in with the password alone and is told.
8. With `KUMBU_REQUIRE_TWO_FACTOR=true`: a user without it lands on the setup after signing in and can't leave it.
