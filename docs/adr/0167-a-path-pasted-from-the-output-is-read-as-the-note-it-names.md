# 0167. A path pasted from the output is read as the note it names

- **Date:** 2026-12-11
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** none; found in the 1.0.0 hand tests

## Context

`callouts`, `rg`, `tasks` and `backlinks` print a place in a note as `path:line`, unquoted. Pasted into `cat`, a path with spaces fell apart into words, each its own error, and `note.md:3` named nothing. A note named without its `.md` named nothing either, though people and models alike call a note by its name.

## Decision

Only after a command failed, the shell looks again at each argument that names nothing as given:

- a place (`note.md:3`, `note.md:3:`, `note.md:3:4`) and a note without `.md` (`/Work/plan`, `/Work/plan#Goals`) mean that note, if it exists;
- unquoted words that, joined by spaces, name something are one path with spaces.

A reading command (`cat`, `outline`, `rg`, `head`, `history`, …) then runs again on the note. A command that changes something, and every path with spaces that came apart, answer with the exact command that works instead (`cat: a path with spaces needs quotes: cat "/Work/My Note.md"`). `edit`, `write` and `replace` name the note in their error; `board` finds a card by such a path.

## Why

- Nothing that works changes meaning: the second look happens only after a failure and only an existing path counts, so a folder still wins over the note beside it, and a file named `plan` over `plan.md`.
- Reading is safe to repeat; a change made to a path one didn't give is not, so changing commands only suggest.
- Rejoining unquoted words silently would teach agents that quoting is optional, and would guess where a command takes words besides paths; the suggestion costs one round and leaves the line unambiguous.
- Quoting paths in the output was weighed and lost: `path:line:text` is grep's format, which agents and tools read as it is.

## Consequences

A failed command with a path argument costs a few more store lookups. The output formats stay as they are. Every new reading command joins the list in `Shell` that may run again.
