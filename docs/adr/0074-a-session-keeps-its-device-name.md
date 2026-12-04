# 0074. A session keeps its device's name, and each can be signed out

- **Date:** 2026-12-04
- **Status:** Proposed
- **Decided by:** Claude, in the build of step 19, for Chris to confirm in its review
- **Spec:** [UX package: menus, dialogs, History hub](../superpowers/specs/2026-12-04-ux-package-design.md), §11.9, "Decisions in the build (PR 19)"

## Context

Settings › Account › Sign-in lists the sessions as rows: the device, "active now" or "last active …", "This device" for this one, and "Sign out" per row. A session's slot knew when it was made and last used, but not what it was, and the only way to end one was "Sign out other sessions", all at once.

## Decision

At sign-in (and at a join) the server works out a name from the request's User-Agent, browser and system such as "Firefox on Linux" by the rules the web app already uses for a device's offline copy, and keeps that name on the session's slot; the header itself is not kept. `GET /api/sessions` lists her live sessions with their id, name, last use and whether it is the caller's own; `POST /api/sessions/{id}/end` signs out one other session of hers. `GET /api/account/credentials` gives the dates of her password and recovery key slots, and a re-encryption keeps the password's date, as the password stays the same.

## Why

- Rows need a name a person recognises; the coarse name says which session is which and nothing more about the device, so the full User-Agent (version numbers, build strings) stays out of the database.
- Worked out on the server, not sent by the browser: sign-in takes no new field, a join and every client get it alike, and nothing the client claims is stored.
- Lost: no names (rows of "A browser" that can't be told apart); the whole User-Agent (more than the list needs, kept for 30 days); a name typed by the person (one more step at every sign-in).

## Consequences

- Sessions from before 0.9.0 have no name and show as "A browser" until they end.
- The session id in the list signs out that session and opens nothing; this session's own id is refused there, as it signs out with `DELETE /api/session`, which asks about the offline copy.
- Two lists of User-Agent marks now exist, `web/src/offline/deviceLabel.ts` and `Sessions.DeviceOf`; a browser added to one belongs in the other.
