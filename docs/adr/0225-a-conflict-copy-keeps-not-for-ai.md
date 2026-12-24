# 0225. A conflict copy is Not for AI as its original is

- **Date:** 2026-12-24
- **Status:** Accepted
- **Decided by:** Claude (security review of 1.1.0), for Chris to confirm
- **Spec:** [Not for AI on files](../superpowers/specs/2026-12-08-not-for-ai-files-design.md), §3

## Context

When a file changed on two devices, the sync keeps one text in a conflict copy beside it, a new file for the server. A
copy starts unmarked (ADR 0148), as whoever copies a file does it on purpose. Nobody chose to make a conflict copy.

## Decision

A file that a person or a paired device creates under the name of a conflict copy
(`<name> (conflict <device> 2026-10-27 10-15).md`) has the marks Not for AI of the file it stands beside, the owner's and
every member's. The original may have been
moved or trashed since, and another file may have its name: the marks of all that has or had the name add up, here, where
its moves lead and in the trash. Read-only marks stay behind: the
copy is there to be merged and deleted.

## Why

- **By its name**, which only the sync gives: the plugins installed already then need no update. Rejected: the client says what it copied, exact, but only for new clients.
- **Not for an agent's file**, nor for an agent's proposal a person approved: whether it can still read its own file afterwards would tell it which files are marked.

## Consequences

- The name's form is shared between `conflictCopyPath` in the Eidolon core and `CopyNames.ConflictOriginal` on the server: a change of one needs the other.
- A copy whose original has left the trash, or moved more than 30 days ago, starts unmarked.
- A copy can be marked by a file that only had the original's name once, within the last 30 days: too much rather than too little.
- Lifting the mark of the original later doesn't lift the copy's.
