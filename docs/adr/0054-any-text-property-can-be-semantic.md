# 0054. Any text property can be semantic, flagged in Kumbu²'s own configuration

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** Chris (the UX session of 2026-11-29, 5.8 "Semantic text"); Claude (its storage beside ADR 0035)
- **Spec:** [Queries in the web app: UX decisions](../superpowers/specs/2026-11-29-queries-ui-design.md), 5.8 and §0 item 2

This supersedes decision 1 of [0035](0035-summary-and-description-are-embedded-in-every-vault.md) (which properties are embedded); the rest of 0035 holds.

## Context

ADR 0035 embeds exactly `summary` and `description`, in every vault, and left a per-vault list "for the query UI, if people want other names". The UX session made "Semantic text" a property type people choose in the type menu. Obsidian's `types.json` must keep reading such a property as text, and has no place for a marker of ours.

## Decision

A vault's semantic properties are a list in Kumbu²'s own vault configuration, sealed as the rest of it; `summary` and `description` are on it by default and can be taken off. `types.json` keeps `text` for each. Every property on the list is embedded as 0035 embeds the two (title and value, one vector per property, in the note's sealed embeddings), `meaning.property` accepts any of them, and the server reports per property how many values are embedded of how many.

## Why

- People name "what this is about" in their own words (`abstract`, `gist`, `pitch`); a fixed pair would leave the type menu's choice a lie.
- Obsidian keeps working: it reads text, and an unknown key in `types.json` would be a format of ours in its file.
- One embedding path, the same seal and lifetime as 0035's, no second store.

Lost: a key of our own in `types.json` (Obsidian's file, not ours); a marker in each note's frontmatter (one choice would have to be written into every note).

## Consequences

- Adding a property to the list embeds its values in the background (the existing queue), with progress the UI shows ("118 of 120 understood"); taking it off drops its vectors on the next write of each note, or in one sweep.
- Every semantic value goes to the vault's embedding provider, by the same rule as the notes' text (`docs/security-architecture.md` §5.5 names the list, not two names).
- `query check` and `meaning:` validation read the list instead of the two names.
