# 0137. Tasks are read from the notes on demand, and a tick writes only the checkbox

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris (the defaults of Run 2's WS-B), Claude (reading on demand instead of a stored index)
- **Spec:** [Tasks across vaults](../superpowers/specs/2026-12-08-tasks-across-vaults-design.md)

## Context

Gap report item U3: the `- [ ]` lines of every vault in one list, as Obsidian Tasks and Dataview users expect, for the web
app (Me › Tasks, What's on, the calendar) and for agents (`sh tasks`). The run's plan proposed "a new tasks collection"
filled by the indexer, so that both see the same list.

## Decision

Tasks are read from the unlocked notes on demand, by one reader in the core (`TaskReader`) that the API and `sh tasks`
share, as the calendar reads its entries (calendar spec §4, "Reading cost": no index, no stored copy). Nothing about a task is stored
besides the note itself.

A tick writes `[x]` in place of the task's status, nothing else (no ✅ date), and only while the line still holds the
task as it was listed; Undo writes the earlier status back.

## Why

- A stored collection would keep the task's text and dates outside the vault's sealed notes, readable in a database dump.
  Sealing them as well would add a second encrypted copy to keep in step with every write, sync and restore.
- The calendar already reads every note of every vault for What's on, and the tag reader caches by content, so a second
  pass costs little. Reading the same notes gives the web app and agents the same list without an index to rebuild.
- A tick that also adds a date would surprise people whose Obsidian Tasks setting is off, and make Undo a two-part change.
- Matching by line and text, not line alone, keeps a tick from landing on another task after the note changed.

## Consequences

- Listing tasks costs a read of every note the session shows; fine at today's vault sizes, and the first thing to cache
  per note version if it is not.
- Templates (`Templates/`, `_template.md`) and the archive hold no tasks; `TaskReader.Counts` is the one place that says so.
- Recurrence stays text: ticking a 🔁 task makes no next one.
