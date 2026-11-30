# 0068. A fetch without a vault is seen by its own app and the person's session

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** Chris, on the 0.8.0 security audit's recommendation (D3)
- **Spec:** [Named sources and `sh curl`](../superpowers/specs/2026-11-30-named-sources-and-curl-design.md)

## Context

`curl <url>` without `-o` writes into no vault, so its fetch-log entry belongs to no vault's Fetch log. The web app had no view of such entries, and `curl log` listed them to every key and connection of the person, whatever vaults each was bound to: one app could read the hosts and paths another fetched.

## Decision

A person's entries without a vault are shown in full to her own session, on a page of their own, "Fetches of my apps" (`/fetches`, `GET /api/account/fetches`), linked from Settings → Fetching from the web; entries of an app bound only to discreet vaults the session hides stay hidden there. A key or a connection sees only the entries without a vault that it made itself. The settings' usage line counts the same way. Such entries go with the account when it is deleted.

## Why

- An app's credential is scoped to its vaults; what it fetched outside them is the closest thing to its own vault, and no other app's business.
- The person is the one who answers for her apps, so she sees all of them, in the place where she allows sites.
- Lost: showing them to every app of the person (the leak the audit found); a vault for them (there is none to choose); dropping the log for them (an audit log with a gap).

## Consequences

- The web app has a second fetch-log view besides the vault's, with the same paging and rows.
- An app asking "what did I fetch" gets an honest but partial answer; the person's session has the whole one.
