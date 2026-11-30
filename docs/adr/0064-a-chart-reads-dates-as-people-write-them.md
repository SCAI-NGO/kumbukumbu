# 0064. A chart reads dates as people write them

- **Date:** 2026-11-30
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [chart preview](../superpowers/specs/2026-11-29-chart-preview-design.md), §4

## Context

An XY chart placed its x in time only in a column with the `date` format, and only where the cell held the raw ISO date (ADR 0052). A table of dates as people write them, `29.11.2026` in a column without a format, drew nothing: every x was read as a number, every point fell out, and the chart said only "No numbers to draw". The maintainer met this on a first XY chart.

## Decision

A chart reads a column as dates where it has the `date` format, or where every cell it has is a date: ISO 8601 (`2026-11-29`, with a time or without) or day first with dots (`29.11.2026`, `1.12.2026`). An XY chart places such a column in time, and a first chart over a table with one is an XY chart over it. Slashed dates are not read. Where a chart still has nothing to draw, it says why, naming the column, and what to do about it: "X axis “Date” has no numbers or dates. Write dates as 2026-11-29 or 29.11.2026, or choose another X axis."

## Why

- **Reading, not storing:** the chart only reads cells. A cell's raw value stays what ADR 0052 says, so the format, To CSV and the formulas are unchanged; the chart is just lenient where leniency can't be wrong.
- **Dots, day first, but no slashes:** a dotted date is day first wherever it is written (Germany, Austria, Switzerland, much of Europe); `01/02/2026` is the 1st of February in Vienna and the 2nd of January in New York, and guessing would place points on the wrong day without a word.
- **Every cell, not most:** a column where one cell isn't a date is more likely a column of text that happens to hold a date; reading the rest as time would hide that.
- **The error is the way in:** an empty chart names the column at fault and the fix, beside the controls that make it.

## Consequences

- Tables written by hand chart as people expect, with no format to set first.
- A column that mixes dates with other text still draws nothing as time; the chart names it.
- Other written forms (month names, slashes) stay unread until someone asks for them, with a way to say which order they mean.
