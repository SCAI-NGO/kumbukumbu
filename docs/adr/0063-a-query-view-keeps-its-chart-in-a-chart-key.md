# 0063. A query view keeps its chart in a `chart` key of the view

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [chart preview](../superpowers/specs/2026-11-29-chart-preview-design.md), §9

## Context

The chart preview (ADR 0056) draws a note's table as a bar, line, XY or pie chart. A query's result is a table too, and often the more interesting one: every measurement from forty notes, as a line, without writing Python. The result is worked out by the engine, in the tab or on the server (ADR 0053), and shown by the base block in Read mode, in a note, a query note and an embed. Obsidian must still read the block.

## Decision

A view of a base may have a `chart` key, Kumbu²'s own, in the shape of a table's `chart` section: `type`, an optional `title`, `x`, and `series`, a map of columns to colours, every column named as the view's `order` names it:

```yaml
views:
  - type: table
    name: Weight
    order: [file.name, when, kg]
    chart:
      type: xy
      x: when
      series:
        kg: "#257de0"
```

The base block has a Table / Chart switch; a view with a chart opens as its chart. The app reads the key from the block's YAML and draws the rows the block has worked out with the chart preview's own view and SVG; a change stays on the screen until Save to query writes the key, through the same surgical YAML edit and note save as the "Edit query" dialog. The engines run the view as before and only know the key, so it warns of nothing.

## Why

- **A key of the view**, because a chart shows one view's columns, and the view is where Obsidian keeps a view's options: Obsidian shows the view as its table and leaves a key it doesn't know alone, as it does a plugin view's options. A view of its own type (`type: chart`) would be a view Obsidian can't show at all.
- **Read by the app, not passed through the result**, because the chart is a way of showing rows the result already has. Carrying it in the run would change the result contract of both engines and every conformance case, for nothing the engines use. No new endpoint, write path or network path: Save is a note save.
- **The shape of a table's chart**, so one view, one renderer and one export serve both, and what someone learnt on a table holds for a query.
- **Saved only on Save**, as a header's sort is (R2): trying a chart out in Read mode shouldn't rewrite the note, and someone who may only read it can try charts too.

## Consequences

- A chart draws the rows the block shows: the first 50, or all after Show all; the count above it says which.
- A date column is placed in time on an XY chart, a date with a time included; a first chart over a result with a column of dates is an XY chart over it, for tables too.
- An embedded query shows the charts of its note's first base block; it can't save one.
- The key is in the preview's scope: several charts per view and live charts in Obsidian's own reader are for 1.0.0, after the feedback.
