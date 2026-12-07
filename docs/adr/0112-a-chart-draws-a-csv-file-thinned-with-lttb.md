# 0112. A chart draws a CSV file, thinned with LTTB

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer (Run 1 defaults, 2026-12-07), on Claude's proposal
- **Spec:** [charts for engineering data](../superpowers/specs/2026-12-07-engineering-charts-design.md)

## Context

Sensor exports are files: a curl download of 100,000 rows needs no Markdown table, but charts drew only tables and query results (gap report D6). 100,000 points as SVG paths and markers are megabytes of DOM per chart, and a screen shows about two points a pixel.

## Decision

A `kumbu:chart` comment above an embed of a `.csv` or `.tsv` file draws the file as above a table's embed (ADR 0091): every record (files up to 20 MB), the delimiter as the CSV preview detects it, decimal commas of a semicolon file read, numbers with exponents and ISO date-times with a space or a zone read; without keys, a first guess that takes rising numbers in the first column as an xy chart's x. Every line and xy series longer than about two points a pixel of the plot is thinned with LTTB (each unbroken run of a line chart on its own), and drawn without markers past 200 points; the data table lists the first 1,000.

## Why

- **The same block as for a table,** so a CSV chart is copied, read and moved as any other; the embed stays a real link.
- **LTTB** keeps the curve's look, peaks and drops among it, where every-nth sampling would lose a spike; it is the import filters' Python LTTB's twin.
- **Static, per chart, now;** zoom with thinning per visible window is D5's, later. 20 MB bounds the browser's work; past it a filter should reduce the file.

## Consequences

- Thinning applies to every chart, a table's and a query's too; a table of a few hundred rows is drawn as before but without markers past 200 points.
- The file is read when the note is opened, not polled: a file has no version poll as a note has.
