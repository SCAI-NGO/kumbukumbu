# 0057. A table computes columns in Bases' language, and writes their values into its cells

- **Date:** 2026-11-30
- **Status:** Proposed
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [table formulas](../superpowers/specs/2026-11-30-table-formulas-design.md)

## Context

Tables in notes hold records (ADR 0052): working time, expenses, measurements. People want computed columns (a running balance), a summary row, and figures carried over from another table of the same note. Bases already has an expression language with summaries, in an engine Kumbu² runs. Agents read notes as Markdown, and a note must stay plain Markdown (ADR 0050).

## Decision

A table has at most one formula per column, in its settings comment under `formulas`, and summaries under `summaries`, keyed by column name. Formulas are written in Bases' expression language and see the row's columns by name, `prev` (the row before), `this` (the note) and `tables.<id>` (another table of the same note, by its block id). They are computed in note order, inside the note only. Their values are written into the cells as raw values, while the formulas stay in the comment. In the table editor, `=` at the start of a cell makes its column a formula column and `'=` writes a literal `=`.

## Why

- **One formula per column**, because a column of records has one meaning; formulas per cell would make the table a spreadsheet.
- **Bases' language**, so that there is one language, one parser and one set of functions for bases and tables. A spreadsheet's syntax would be a second language with its own cell addresses, which break when rows move.
- **Values in the cells**, because agents should see results without running formulas. Formulas only in the comment, with empty cells, would hide the results from every reader but Kumbu².
- **Inside the note only** in 0.8.0, because everything a formula reads is then in the text being shown, with no fetching, caching or stale results. References across notes wait for 1.0.0.

## Consequences

- Read mode computes and shows computed values, so a table changed elsewhere shows the right results at once; its cells catch up on the editor's next Done.
- The table editor rewrites a renamed column's keys and references within its table. Other tables' references to it, and renames in Write mode, are the user's to fix, and the error values show where.
- Formulas from note content run only inside the engine's budget, with no vault, so they can't read beyond the note.
- To CSV exports values by default; spreadsheet formulas are an opt-in translation, and what can't be translated goes out as a value.
