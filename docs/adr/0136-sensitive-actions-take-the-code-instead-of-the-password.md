# 0136. Sensitive actions take the code instead of the password

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Two-factor sign-in](../superpowers/specs/2026-12-08-two-factor-design.md)

## Context

Inside a session, Kumbu² asks for the password again before actions a stolen session alone must not take: the password window of a remembered session, deleting vaults and accounts, making admins, export tickets and more. With a password manager that fills codes, typing the password each time is the slower and riskier way. GitHub's sudo mode asks for the code instead.

## Decision

With a second factor on, every one of these confirmations also takes a current TOTP code in place of the password (`code` beside `password` in the request), checked with the same replay rule and throttle as at sign-in, and counted like a wrong password against the session. "Use password instead" stays one click away. Recovery codes are not taken there.

Three actions keep the password alone, because the password itself is used: changing it (the old password opens the slot), Re-encrypt my vaults (the new user key is wrapped under it) and a new recovery key (the password must open the very user key the new slot wraps). Signing in always needs the password, which derives the user key. Turning the second factor on takes the password itself, not the window: otherwise a stolen session could enrol a factor of its own and pass every step-up with it. New recovery codes take the password or a code.

Deleting one's own account or a vault takes the code too; typing the name to confirm stays.

## Why

- The code proves the person at the keyboard holds the second factor, which a stolen session doesn't; it is as strong a check for these actions as the password, and quicker.
- Recovery codes are for a lost phone, not for daily use; the password is there for that.
- Deleting with the code, as GitHub does: the typed name is the brake against a slip, the code against a thief.

## Consequences

- Each of these endpoints accepts `code`; a wrong one answers as a wrong password does.
- A thief who has the session and the phone, but not the password, can take these actions; one who has the session and the password, but not the phone, can too, as before.
