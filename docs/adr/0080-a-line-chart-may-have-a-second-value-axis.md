# 0080. A line or XY chart may draw series against a second value axis

- **Date:** 2026-12-06
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [chart preview §3a](../superpowers/specs/2026-11-29-chart-preview-design.md)

## Context

A chart has one value axis (ADR 0056). Two measures of different size or unit over the same x, sales in thousands beside a temperature, draw one of them as a flat line along the bottom. People asked for a second, separate y axis for line charts.

## Decision

The `chart` section (and a query view's `chart` key, ADR 0063) gains two optional keys: `axis`, a map of series column names to `right`, and `y2`, the right axis's own `min` and `max` as `y` holds the left's. A series not named in `axis` is on the left. Only line and XY charts draw a right axis; bar and pie charts keep the keys and draw every series against one axis. The right axis has its own ticks and labels but no grid of its own, and a series on it is named so in the legend and in the chart's description.

## Why

- **A map by column name**, as `series` and `formats` address columns: one way to name a column, and a renamed column takes its axis along. A list of names in one value would need its own quoting; a colour value that also carries the side (`"#f47230 right"`) would break `colourOf` for every reader that doesn't know it.
- **`y2` beside `y`**, the name charting tools use for the second axis, and the same shape, so one reader and one writer serve both.
- **Not for bars:** bars measure their length from one zero; with two scales, bars of the same length stand for unrelated values.
- **One grid:** two sets of grid lines over one plot can't be read across; the left axis keeps it, the right labels its ticks at the edge.

## Consequences

- Readers that don't know the keys (an older Kumbu², another editor) keep them line for line, as every unknown entry of the settings comment, and draw every series on one axis.
- A chart has at most two value axes. A third measure needs a second chart.
