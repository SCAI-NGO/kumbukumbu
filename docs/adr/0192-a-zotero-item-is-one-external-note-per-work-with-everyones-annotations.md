# 0192. A Zotero item is one external note per work, with everyone's annotations

- **Date:** 2026-12-13
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Zotero items](../superpowers/specs/2026-12-13-zotero-items-design.md) §3, §4
- **Supersedes:** §10.2 of the [mount vaults](../superpowers/specs/2026-12-12-mount-vaults-design.md) design (Zotero as a
  vault kind)

## Context

External notes (ADR 0188) made Wikipedia articles a note kind in any vault, and named Zotero as the next source. A Zotero
item is one work with metadata, a PDF, the person's notes and her annotations; in a shared vault, several members may
hold the same work in their own libraries, each with her own annotations.

## Decision

A Zotero item is an **external note** in any vault, written by the source. It holds the item's metadata as frontmatter
(collections and Zotero tags as tags), its abstract, its attachments, and **one block per contributor** with her
annotations and Zotero notes. The item's PDF is stored beside it as a read-only attachment of the source, shown in the
tree as the note's child, and indexed as any PDF. A work is identified by its DOI, else its ISBN, else its library and
item key, and lies once per vault: a member who adds the same work from her library joins the note with her block.
Libraries, collections and "annotated" are filters for adding, nothing more.

## Why

- Chris's own sketch: abstract and metadata on top, then "Annotations von Anna, von Bob, …". A shared vault becomes a
  reading circle, and LBD sees what each reader found important.
- One note per work keeps search and the graph free of duplicates (mount vaults §10.2); "first come only" would throw
  the others' annotations away.
- The stored PDF costs no new design: Kumbu² indexes PDF pages already.

## Consequences

- The source's note payload grows a Zotero part: the work's identity, its home contributor and each contributor's item.
- A PDF attachment is bound to its note: it moves, copies, trashes and restores with it.
- Kumbu² never writes to Zotero; following a collection automatically is left out.
