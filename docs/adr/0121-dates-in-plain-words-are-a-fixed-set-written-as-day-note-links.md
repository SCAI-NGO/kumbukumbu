# 0121. Dates in plain words are a fixed set, written as day-note links

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (the set of words), with Claude
- **Spec:** [Links and navigation](../superpowers/specs/2026-12-07-links-and-navigation-design.md)

## Context

Obsidian's Natural Language Dates plugin (545k downloads) turns `@next friday` into a link to the day's note. Kumbu²'s link completion knew notes, headings and blocks only (gap report U8). The interface speaks eight languages.

## Decision

Link completion offers dates for `@today`, `@tomorrow`, `@yesterday`, a weekday (its next occurrence) and `@+Nd`, typed at the start of a word or after `[[`, in the interface's language and in English, matched by prefix without case, accents or apostrophes. Picking one writes `[[YYYY-MM-DD]]`, the day note's link.

## Why

- A fixed set can be read off one file and behaves the same in every language; free phrases ("in two weeks", "übernächsten Dienstag") need a parser per language, and a wrong guess writes a wrong date into a note.
- English beside the interface's language, because notes and habits come from Obsidian, whose plugin speaks English.
- `YYYY-MM-DD` is Obsidian's default day-note name and sorts by date; the link finds the note by name wherever it sits.
- `@` at the start of a word only, so addresses (`anna@example.com`) and later `@mentions` of members (T1) stay free; the list shows only when a date word fits.

## Consequences

- More words (`@next week`, months) are each a small, explicit addition here.
- A vault that names its day notes otherwise gets links to `YYYY-MM-DD` notes; a format per vault would come with WS8's Today setting, if asked for.
- `@` completion now shares the key with mentions (T1): its list must offer dates beside members, not instead of them.
