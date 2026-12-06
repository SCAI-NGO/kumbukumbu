# 0077. Write mode keeps the table formulas' values current

- **Date:** 2026-12-06
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [Table formulas §5a](../superpowers/specs/2026-11-30-table-formulas-design.md)

## Context

Formula columns store their computed values in the cells (ADR 0058), so agents read results, not formulas. Only the table editor's Done wrote them: a table edited in Write mode, the textarea, kept stale values in the note until it was opened in the table editor again.

## Decision

Write mode writes every formula cell's computed value into the note once the caret leaves a table cell it was typed in, and again before the last save when Write mode ends, where the text was changed in that session.

## Why

The note in storage is what agents, Obsidian and GitHub read; its values should be current whichever editor changed it. Recalculating on every keystroke would move the text under the caret and compute half-typed numbers; a Recalculate button would be a step to forget. Leaving a cell is the moment a value is complete, and computing a note's tables is cheap.

## Consequences

Leaving a cell can change other lines of the note (other formula cells, tables that read this one), as one step of Undo. A change outside the tables that a formula reads (a property for `this`) is recalculated when Write mode ends, not before.
