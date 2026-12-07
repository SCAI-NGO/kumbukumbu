# 0113. DataFrames become tables and live charts of the note

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer (Run 1 defaults, 2026-12-07), on Claude's proposal
- **Spec:** [charts for engineering data](../superpowers/specs/2026-12-07-engineering-charts-design.md)

## Context

A block's DataFrame was a static table, and its charts flat matplotlib PNGs (gap report D3, D4). Engineers want to sort and filter a result, keep it as a table that formulas and charts work on, and draw it with the chart the rest of the note uses, live and readable to agents.

## Decision

- A table in a block's output sorts and filters as a table's Read view (ADR 0089, not kept), pages by 100 rows, and offers **Insert as table** (the rows as shown, inert, numbers and midnight dates in their formats, written right below the block past its kept output, one version) and **Chart…** (the table editor's chart view over it, with **Insert as table with chart**).
- `kumbu.chart(data, x, y, kind, title, right, align, lines, events, y_min, y_max)` sends up to 100,000 rows and settings to the page, which draws them with the tables' renderer. Several frames are series named `T_hot (xc001)`; `align="start"` shifts each to start at 0 (dates to seconds, the x named `[s]`).
- **Keep output** keeps such a chart as its data in a table (at most 1,000 rows, thinned with LTTB per series, a row kept whole, the output saying so), a fresh block id under it and a `kumbu:chart` block naming it in this note, all inside the kept output.

## Why

- **One renderer:** the same chart as a table's, with units, limits, events, tooltips and export, instead of a picture.
- **Live and readable:** a kept chart is a table and a chart block, so it redraws from data an agent can read; a PNG is neither.
- **Inert as Keep output** (audit 0.8.0 D6): names and cells are escaped as kept tables are, and titles and labels from Python lose what opens or closes an HTML comment, so a block can't break out of the chart block.

## Consequences

- A kept chart puts a table of up to 1,000 rows into the note; more thinning would lose what the chart shows.
- A kept table's header carries Markdown escapes (`T\_hot`), which charts read as the characters they stand for.
- Matplotlib stays for what the chart renderer doesn't draw.
