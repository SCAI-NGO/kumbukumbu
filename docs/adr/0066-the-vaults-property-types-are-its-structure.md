# 0066. The vault's property types are part of its structure

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** Chris (maintainer), on the recommendation of the 0.8.0 security audit (D2, finding L8-24)
- **Spec:** none; this record and pull request are the design
- **Supersedes:** the point of [0061](0061-write-keeps-data-files-as-text.md) that `write` "adds no right", for this one file

## Context

`.obsidian/types.json` declares how every query of a vault reads its properties: a property declared a number, a date or a list changes which rows a filter keeps, for every member. With ADR 0061 and 0062, a member with Write, or her agent steered by a note, could create, replace, append to or remove the file with any content through `write`, `edit` and `rm`; one append of text that isn't JSON silently declared nothing. The board's definition, which shapes the vault for everyone in the same way, already needs Maintain.

## Decision

The vault's `.obsidian/types.json` is a structural file (`StructuralFiles`): creating, replacing, appending to, moving or removing it takes Maintain, on every route (`write`, `edit`, `rm`, an upload, WebDAV, `query properties set` and the web app's type menu). A write of it is held to what Obsidian reads: a JSON object whose `types`, if it has one, maps names to Obsidian's type names, at most 256 KB.

## Why

- The types decide what everyone's queries answer, as the board's columns decide what everyone's board shows; one rule for both is the simplest to keep true.
- Checking the content keeps a write from leaving the vault's queries reading nothing by accident, and the size bound keeps a file read on every run small.
- The alternative, leaving it to Write and only checking the content, would have kept a writer able to re-type every member's properties; it would have needed an exception to ADR 0061's "adds no right" that the documents would have had to explain.

## Consequences

- A member with Write, and an agent key with Write in the owner's own vault, can no longer declare a type; the refusal names who may, and the web app shows the type menu read-only below Maintain.
- A `types.json` made before this, with content the check refuses, stays readable and is used as before; the next write must be valid.
- Part of the 0.8.0 security audit's fixes.
