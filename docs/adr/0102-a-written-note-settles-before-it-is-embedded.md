# 0102. A written note settles before it is embedded

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Automatic updates of a published copy, and settling writes before embedding](../superpowers/specs/2026-12-07-publish-auto-update-design.md)

## Context

Every committed write queued the note for embedding at once. The queue held a note once, but an editor saving every pause or an agent writing a note in steps found it empty again after each save, so a note was embedded many times while it was being written, also with external providers that charge per call.

## Decision

A written note (or PDF) waits 20 seconds for the writes after it, and at most 2 minutes, before it is queued. Unlocking a vault, a search that finds a note stale, and emptying the trash still queue at once.

## Why

- Writes come in bursts; the last state of a burst is the one worth embedding.
- 20 seconds is the middle of the 15 to 30 seconds Chris named: long enough for the bursts, short enough that a note is found by meaning soon after it was written. Until then it is found by words, as any note not yet embedded.
- The ceiling keeps a note written without pause from never being embedded.
- A wait in the client (its autosave) was not enough: agents, devices and WebDAV write too.

## Consequences

- A note written a moment ago ranks by words for up to 20 seconds more than before.
- A note settling counts as queued in the metrics and for `IdleAsync`, not in a vault's "notes left", which tracks catching up after a switch of model.
- Nothing settling is kept across a restart; the next unlock catches up as before.
