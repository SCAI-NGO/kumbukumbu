# 0129. `history --since last` keeps a cursor per credential

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Agent interop and link access](../superpowers/specs/2026-12-07-agent-interop-and-link-access-design.md)

## Context

An agent coming back to a shared folder wants "what did the others change since I last looked" (gap report A1). It had to remember a time itself, which agents forget between sessions.

## Decision

`history <folder> --since last` lists the writes of others below the folder since this API key's, connected app's or WebDAV share's previous `--since last` call there, and moves the cursor to now. The server keeps one time per credential, vault and folder (`history_cursors`), nothing else: no content, no path in the clear (a folder by its vault-keyed path id). The first call starts the cursor and says so. Sessions and the dev token keep none; for one note `--since 1h` stays.

## Why

- Per credential, not per user: two agents of one person each want their own "since I last looked".
- A time, not a list of seen versions: small, enough for "since", and it tells nothing of the notes.
- Others' writes only: the agent knows its own.
- Kept a year after the last call (a TTL index), and gone with the vault or the account.

## Consequences

- A call moves the cursor even if the agent drops the answer; asking again with `--since 1h` still works.
- Two calls of one credential at once share a cursor; the second sees what came between them.
