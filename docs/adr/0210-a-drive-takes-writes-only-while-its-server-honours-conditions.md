# 0210. A drive takes writes only while its server honours conditions

- **Date:** 2026-12-22
- **Status:** Proposed
- **Decided by:** Chris (the check and its steps), Claude (when it is repeated)
- **Spec:** [Writing to drives](../superpowers/specs/2026-12-22-writing-to-drives-design.md) §6

## Context

The write path (ADR 0209) rests on `If-Match` and `If-None-Match`. Some servers send ETags and ignore the conditions.

## Decision

Writing is off by default, for the server (`KUMBU_DRIVES_WRITING`) and for each drive. When its owner turns it on, Kumbu²
tries the conditions with a small randomly named file of its own: wrong conditions must be refused with 412 and must
change nothing. Any failure leaves the drive read-only and says why. The check runs again before a write when the last one
is older than 24 hours or the server's version changed.

## Why

- Trusting the server's name or its `DAV` header lost: neither says what a proxy or a plugin in between does.
- Checking on a timer lost: it would put test files into folders nobody writes to.

## Consequences

- A test file appears for a moment in one picked folder; she is told before.
- The check can't show whether a server compares and writes in one step. Nextcloud does on its
  own storage; elsewhere, and on external storage, a window of milliseconds remains.
