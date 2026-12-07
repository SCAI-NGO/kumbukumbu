# 0091. A chart is a `kumbu:chart` comment above an embed of its table

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [embeddable charts](../superpowers/specs/2026-12-07-embeddable-charts-design.md)

## Context

A table has one chart, kept in its settings comment (ADR 0056) and seen only in the table editor. People want a table's chart in Read mode, in another note or further down the same one, drawn from the table as it is now; and more than one view of one table.

## Decision

A chart in a note is an HTML comment `<!-- kumbu:chart -->` on the line right above an embed of a table by its block id, `![[Sales#^q3]]`, the embed alone on its line. Empty, the comment draws the table's own chart; with the keys of a table's `chart` section at its top level (`type`, `title`, `x`, `series`, `y`, `axis`, `y2`, `rotation`) it draws a view of its own, whatever the table's chart is. Read mode draws it live from the table: formulas computed, the reader's own sort and filter (ADR 0089) left out, read with the reader's rights. The table editor's chart view copies the chart as shown in this form ("Copy chart block"), giving a table without a block id one.

## Why

- **A real embed, not a fenced block with a link inside.** A wikilink is a link: it shows in backlinks and the graph, `mv` rewrites it when the table's note moves or is renamed, and Obsidian shows the embedded table instead. A link inside a code block is none of these.
- **A comment above, as `kumbu:table` is above its table** (ADR 0052): one pattern for Kumbu²'s own settings, invisible in every other reader.
- **By block id**, Obsidian's `^id`, which Kumbu² already finds below a table and which formulas already read tables by: it stays when the table moves within its note or its heading is renamed.
- **One mechanism for both asks.** Embedding the table's chart and a second view of it are the same block, empty or not; a view replaces the table's chart whole rather than merging with it, so what a block draws can be read off the block.
- **Sort and filter left out:** they are one reader's view on one device; an embed shows the same chart to everyone who may read the table.

## Consequences

- Several charts per table, without a new store: each view is text in the note that shows it.
- The chart is only as readable as its table: a reader who may not read the table's note sees why, never its data. A chart embeds a table of the same vault, as every embed does.
- Inside an embedded note, in a checkpoint and in a published copy, a chart stays what an embed is there: a link, or the published note. The fair copy takes the comment out with every other.
- A column renamed in the table breaks the series a view names by the old name; the view then says which column has no numbers, as the editor does.
