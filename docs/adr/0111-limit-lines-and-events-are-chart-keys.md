# 0111. Limit lines and events are keys of a chart's section

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer (Run 1 defaults, 2026-12-07), on Claude's proposal
- **Spec:** [charts for engineering data](../superpowers/specs/2026-12-07-engineering-charts-design.md)

## Context

A chart becomes a finding when it says what happened and what was wanted: "690 °C target", "burner off", "sensor swapped" (gap report D7). Grafana annotations and Plotly's `add_vline`/`add_vrect` are the models. Tables, queries, CSV files and Python charts all draw through the same settings (ADR 0056, 0063, 0091).

## Decision

A chart section takes `lines` (label: value, `750 right` for the second axis), `events` (label: x value, or `from..until` for a span) and `events from: ^id`, a table of the same note whose rows are events by position (x, label, until). Values are read as the x axis reads its own: numbers, dates and date-times, or a category's label. What doesn't read is left out. Lines count toward their axis's range. The chart view edits them; every chart kind but pie draws them, in a muted ink, spans as a light wash.

## Why

- **In the chart, beside its other settings:** the finding travels with the chart, readable as text by Obsidian users and agents, in every place a chart section is (table, view block, base view, `kumbu.chart()`).
- **Labels as keys** read as a list of findings; repeated labels are rare and a second key with the same label still reads.
- **A table by block id** for a run log people keep anyway, by position because headers are in the writer's language.
- **Lines widen the axis** so a limit the data doesn't reach is in sight: a missed target is the point.

## Consequences

- `events from` reads only the chart's own note (for a CSV chart, the note with the comment); a base's chart has no table to read and ignores it.
- An event on a date axis written without a zone is read as UTC, as the axis's dates are.
