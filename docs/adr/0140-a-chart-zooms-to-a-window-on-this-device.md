# 0140. A chart zooms to a window, kept on this device

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** the maintainer (Run 2 defaults, 2026-12-08), on Claude's proposal
- **Spec:** [chart zoom and parameters](../superpowers/specs/2026-12-08-chart-zoom-and-parameters-design.md)

## Context

Since ADR 0112 a chart of 100,000 points is thinned with LTTB to about two points a pixel, once, for the whole range: the detail between is drawn nowhere (gap report D5). Engineers read a run by zooming into the second the pump failed.

## Decision

Line and xy charts zoom: a drag across the plot (a pinch on the phone) zooms to that x range, a double-click (a double tap) or "Reset zoom" shows the whole chart. The plot is cut to the window before it is drawn, so the value axis rescales to the window and LTTB thins the window anew; limit lines still count toward their axis. The zoom is kept per device and per chart and never written to the note; print and exports draw the whole chart. Bar and pie charts don't zoom.

## Why

- **Cutting the plot, not the picture:** scaling the SVG would magnify the thinned line; cutting first gives the window its own thinning and its own axis, with no second renderer.
- **Per device, not in the note:** a zoom is a way of looking, like a table's sort (ADR 0089); written into the note it would sync to Obsidian and change the chart for every reader.
- **The whole chart in print and exports:** a printed chart can't be zoomed back, and an export is the chart as the note says it.
- A zoom toolbar (buttons, a range slider under the chart) lost: room in every chart for a feature most charts never need.

## Consequences

- `renderChart` marks the plot's box and the x values at its ends (`data-plot`), which the picture turns a drag into a window by.
- A zoom stays when the data changes; one that no longer fits is kept within the chart's range.
