# 0110. A column header names its unit in square brackets

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer (Run 1 defaults, 2026-12-07), on Claude's proposal
- **Spec:** [charts for engineering data](../superpowers/specs/2026-12-07-engineering-charts-design.md)

## Context

Engineering data carries units: `T_hot [°C]`, `time [s]`, `p [bar]`. A chart showed the header as written, brackets and all, in the legend, and no unit on its axis or in its tooltips (gap report D16).

## Decision

A header ending in a unit in square brackets (up to 16 characters, no bracket inside) gives its column that unit. Charts name the series without it, show a unit shared by every series of a value axis over that axis, name the x axis `time (s)`, and add the unit to tooltips and the data table. Markdown escapes in a header are read as their characters for every chart text. Settings keep naming columns by the header as written.

## Why

- **The header is where units already are.** Excel, LabVIEW and DAQ exports write them there; it travels with a CSV, and Obsidian shows the same header.
- **No second place to keep in step.** A unit setting per column would have to follow renames; a unit on each value (pint style) is out of proportion for notes.
- **One unit per axis or none:** an axis whose series disagree shows no unit, as it couldn't say whose it is; the legend and tooltips still do.

## Consequences

- Nothing changes in the Markdown; a table read back by `kumbu.table()` keeps its full header names.
- A header that ends in brackets for another reason (`note [draft]`) is read as a unit; its name loses the bracket in the chart only.
