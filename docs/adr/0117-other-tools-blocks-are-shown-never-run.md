# 0117. Other tools' blocks are shown, never run

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (gap report item W13), with Claude
- **Spec:** [Read mode polish](../superpowers/specs/2026-12-07-read-mode-polish-design.md)

## Context

Most Obsidian vaults carry blocks of plugins: Dataview (` ```dataview `, ` ```dataviewjs `), Tasks (` ```tasks `), Templater (`<% … %>`) and Excalidraw drawings (`*.excalidraw.md`). In Kumbu² they showed as raw code, so an imported vault looked broken.

## Decision

Kumbu² names these blocks and shows their source, folded, in a calm card; it never runs them. A Dataview `TABLE` or `LIST` points to Kumbu²'s own queries. Templater commands show as a chip; an Excalidraw note gets a card above its text.

## Why

- Running another tool's language would mean a second query engine (Dataview) or arbitrary JavaScript (DataviewJS, Templater) in the reader's page, against the security model.
- Translating Dataview into Kumbu² queries is a larger piece of work (a converter) that the pointer leaves room for.
- The source stays as written, so the vault still works in Obsidian.

## Consequences

- A vault's Dataview dashboards show no results in Kumbu² until they are rewritten as queries.
