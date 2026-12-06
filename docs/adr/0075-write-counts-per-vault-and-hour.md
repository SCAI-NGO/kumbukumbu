# 0075. Count writes per vault and hour, without content

- **Date:** 2026-12-04
- **Status:** Superseded by [0077](0077-write-counts-sealed-under-the-vault-key.md)
- **Decided by:** the maintainer
- **Spec:** [Activity chart](../superpowers/specs/2026-12-04-activity-chart-design.md)

## Context

The activity chart shows how much was written per day. Nothing kept today answers that: the history keeps ten versions per
note, the fetch log only fetches, and reads and MCP calls aren't recorded.

## Decision

The server counts each committed write into `write_activity`: one document per vault and UTC day, with counts per hour,
an agents' count and one per person (`o` for the owner, a hash of a member's writer id for her). The documents hold no
content, path or name, are in the clear, and expire `KUMBU_ACTIVITY_DAYS` (default 90) after their day through a TTL index.
A file counts once per changeset of its writer, not once per save.

## Why

Counters with `$inc` cost one small upsert per write and need no key to read, so the chart can add up every vault cheaply.
Sealing the counts would need a read-modify-write under the vault's gate for every write. Hours rather than days let the
chart show the viewer's local days. A hash of the writer id rather than a MAC under the vault key survives re-keying and
says no more than "one member". Counting saves instead of changesets would make the editor's autosave dwarf everything else.

## Consequences

A database reader learns, per vault and hour, how many files were written by agents, by the owner and by each (unnamed)
member, as it already learns sizes and times; `docs/security-architecture.md` says so. The chart starts empty at the
deploy. Reads and other kinds of activity need a decision of their own.
