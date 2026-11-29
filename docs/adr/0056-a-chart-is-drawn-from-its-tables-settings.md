# 0056. A chart is drawn from its table's settings, by Kumbu²'s own SVG

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [chart preview](../superpowers/specs/2026-11-29-chart-preview-design.md)

## Context

Tables in notes hold records with typed columns (ADR 0052). People want to see them as charts: sums by month as bars, a measurement series taken at uneven times as points over time. 0.8.0 brings this as a preview, to show what we have in mind and ask for feedback: 2D only, bar, line, XY and pie, no 3D and no dragging of marks. A note must stay plain Markdown (ADR 0050).

## Decision

A table's chart is a `chart` section in its settings comment: `type`, an optional `title`, the `x` column and `series`, a map of column names to colours, all by the columns' header names as `formats` does. One chart per table. The table editor's Chart view draws it from the cells' raw values with Kumbu²'s own SVG renderer, and the same SVG is what is downloaded or saved next to the note, as SVG or as PNG drawn from it. The chart always draws on its own white surface with fixed inks, in the app as in the file.

## Why

- **In the settings comment**, because ADR 0052 made it the table's settings and every editor keeps sections it doesn't know: the chart travels with the table when it is copied, a renamed column takes its references along, and no other file has to be kept in step. A chart file of its own, or front matter, would separate the chart from its table.
- **By name**, as formats and formulas address columns: one way to name a column.
- **Our own SVG, no chart library:** four 2D types are a few hundred lines; the output is a string that can be tested without a browser, exported byte for byte as shown, and every text in it escaped by us. A library would bring its own DOM, theming and export path, and far more than the preview needs.
- **A white surface**, because an exported file is looked at anywhere, in light and dark readers alike, and what is exported should be what was seen. The palette is validated for that one surface.

## Consequences

- The chart is a view of the table editor only; Read mode doesn't draw it in 0.8.0. A saved SVG or PNG is a snapshot, not updated when the table changes.
- A text alternative is part of the view: the chart's data as a table, and a one-sentence description on the picture.
- Series are drawn in column order; a pie takes the first series. Several charts per table, styles beyond colour, and live charts in notes are for 1.0.0, after the feedback.
