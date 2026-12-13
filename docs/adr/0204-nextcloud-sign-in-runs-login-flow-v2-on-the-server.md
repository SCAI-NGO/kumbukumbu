# 0204. Nextcloud sign-in runs Login Flow v2 on the server

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris (Login Flow v2, and in 1.1.0); Claude (that the server runs it)
- **Spec:** [WebDAV drives](../superpowers/specs/2026-12-13-webdav-drives-design.md) §3.4

## Context

Typing an app password works for any WebDAV server but asks a Nextcloud user to find Settings › Security, make a
password and copy it. Nextcloud offers two ways for a client to get one itself: OAuth2, which needs a client registered
by each instance's admin, and Login Flow v2, which needs nothing on the instance. The flow hands back a poll endpoint
and a login URL, both from the server's answer, and finally an app password.

## Decision

Drives sign in to Nextcloud with **Login Flow v2**, run **by Kumbu²'s server**: it starts the flow and polls through the
drive client (ADR 0202's checks), holds the poll token and the app password in the session's pending connection, and
gives the browser only the login URL to open. The login URL, the poll endpoint and the returned `server` must be on the
origin of the address the person typed. The password is sealed like any drive password. A grant that never becomes a
drive, and the grant of a removed drive, is revoked on the instance.

## Why

- Login Flow v2 works on every instance without its admin; OAuth2 would leave most people's instances out.
- The browser never needs the token or the password; what it never holds, no script on the page can leak.
- The origin checks keep the answer from choosing what the server fetches or what the browser opens.
- Revoking what Kumbu² made, and only that, leaves no unused credential behind and never breaks a password the person
  typed and may use elsewhere.

## Consequences

- Pending sign-ins live in the server's memory, as unlocked vaults do: a restart cancels them (her retry is one click),
  and a grant made during a restart is not revoked; it shows in her Nextcloud's "Devices & sessions".
- Deleting her own account revokes her signed-in drives' passwords. An admin deleting her account can't: only her
  unlock opens a drive's settings; the passwords stay valid on her Nextcloud until she revokes them there.
- Nextcloud's "Devices & sessions" lists Kumbu² by its User-Agent, "Kumbu² (drive)".
- Writing (1.2.0) will use the same credential; no second sign-in.
