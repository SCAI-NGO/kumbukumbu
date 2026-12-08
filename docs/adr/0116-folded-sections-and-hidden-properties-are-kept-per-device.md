# 0116. Folded sections and hidden properties are kept per device

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (W15 asked for a toggle kept per device; W7 by the same rule), with Claude
- **Spec:** [Read mode polish](../superpowers/specs/2026-12-07-read-mode-polish-design.md)

## Context

Read mode gains two ways to show less: a caret folds a heading's section (W7), and a Properties toggle hides the properties box above every note (W15). Either choice could live in the note's Markdown, in the account, or on the device.

## Decision

Both are kept on the device, in the browser's storage: the folds per note, by each heading's level and text (its occurrence where both repeat), under `kumbu.query.fold:<path>`; the properties as one flag for all notes, `kumbu.propertiesHidden`. A discreet vault's folds last as long as the page, and the session's end clears them, as other per-device choices of a vault. Print shows every section; the properties box prints as the screen shows it.

## Why

- A fold is a reader's view, not the author's text: written into the Markdown it would make a version of the note per fold, for every reader of a shared vault. Python blocks' fold and embedded images already follow this rule (2026-12-06).
- Keyed by heading text, a fold holds while lines above it change; a line number would move to another heading.
- The folds name headings, which are content, so they follow the discreet rules the query choices follow.

## Consequences

- A fold or the hidden box doesn't travel to another device or browser.
- Renaming a heading opens its section again.
