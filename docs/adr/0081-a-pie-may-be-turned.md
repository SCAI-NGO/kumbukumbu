# 0081. A pie chart may be turned by whole degrees

- **Date:** 2026-12-06
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [chart preview §3b](../superpowers/specs/2026-11-29-chart-preview-design.md)

## Context

A pie's first slice always started at twelve o'clock (ADR 0056). Which slices sit side by side, and which the eye meets first, follows from that alone; people arranging a chart wanted to choose it.

## Decision

The `chart` section (and a query view's `chart` key, ADR 0063) gains an optional `rotation`: whole degrees from 1 to 359 by which the first slice starts clockwise from twelve o'clock. Anything else reads as no turn, which isn't written. Only pies draw it; the key stays with the chart when its type changes.

## Why

- **Degrees, clockwise from twelve**, as a clock is read and as the slices already run; whole degrees, since a finer turn shows nothing.
- **One key beside `type` and `title`**, not a per-slice order: the slices keep the table's row order, which the person already controls.

## Consequences

- Readers that don't know the key keep it and draw the pie unturned.
