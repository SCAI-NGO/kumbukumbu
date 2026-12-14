# 0194. Zotero annotations and notes tagged private stay out of shared vaults

- **Date:** 2026-12-13
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Zotero items](../superpowers/specs/2026-12-13-zotero-items-design.md) §6

## Context

Chris wanted each person's private annotations visible to her alone. Zotero has no private annotation or note: what a
library holds, every reader of the library sees. A Kumbu² note is one text for every reader, search, agent and
publication.

## Decision

An annotation or a Zotero note **tagged `private`** in Zotero never comes into a **shared** vault; in a vault shared with
nobody everything comes. Kumbu² checks the tag itself. A person who wants her private annotations in Kumbu² too adds the
work to a vault of her own.

## Why

- Content per reader would make a note mean different things to search, agents and history; the model would bend there.
- A tag is set in Zotero, at the annotation, where the person decides what she marks; no Kumbu² switch to forget.

## Consequences

- A vault that becomes shared loses its private parts at once, and from the history: the source records which parts
  were private, so no key is needed. Publishing never carries them.
- Zotero's own tag filter can't be relied on for annotations; the server filters.
