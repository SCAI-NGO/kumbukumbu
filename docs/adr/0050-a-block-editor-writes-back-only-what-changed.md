# 0050. A block editor writes back only what changed, as plain Markdown

- **Date:** 2026-11-29
- **Status:** Proposed
- **Decided by:** Chris, from his brief for the table and formula editors
- **Spec:** [Block editors](../superpowers/specs/2026-11-29-block-editor-overlays-design.md)

## Context

The table and formula editors open one block of a note (a GFM table, a `$…$` or `$$…$$` formula) in an overlay and write it back. A visual editor has its own model of the block, and serialising that model back is the easy way to write: the whole table re-padded, the formula as MathLive spells it. Notes are copied and compared everywhere: the history, the activity, the Obsidian sync, Git and Nextcloud copies.

## Decision

A block editor writes plain Markdown and nothing else into the note, and only what the user changed: opened and closed without a change, the note keeps every byte; changed, a table keeps the lines of the rows nobody touched and a formula keeps its fences and the text around its LaTeX.

## Why

A rewrite that only reformats is a change nobody made: a phantom diff in Git and Nextcloud, a version in the history, an activity entry, a sync round to every device. Keeping the source per row and treating the formula's LaTeX text (not the editor's model) as the value costs a little bookkeeping in the editors and settles the round trip without comparing two spellings. Weighed against it: a canonical rewrite on every Done (simplest, but every edit reformats the block), and storing editor state in the note (ids, comments), which breaks plain Markdown and Obsidian parity.

## Consequences

The editors keep each row's source line and a dirty flag, and never pad columns to align them, since padding makes one cell's growth change every row. A table or formula an editor can't read exactly is not offered to it, rather than repaired. Every later block editor (a diagram, a code block) follows the same rule.
