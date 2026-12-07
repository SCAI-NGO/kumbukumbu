# 0089. Sorting and filtering a table in Read mode is a view, kept on the device

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** `docs/superpowers/specs/2026-12-07-table-sort-filter-design.md`

## Context

Tables in notes grow: measurements, hours, lists of things. Readers want them sorted by another column or narrowed to some rows. Markdown has no place for a sort or a filter, and Read mode had none.

## Decision

Read mode sorts and filters a table as a view: the note is never written. The sort and the filters are kept in the browser per note and table, the table known by its header names, as other Read mode choices are (`useDeviceState`). Formulas compute on the table as written, and under a filter the summary row sums up the rows that show, as a spreadsheet's total row; values sort and compare by the raw value a formatted cell holds. The table editor sorts only by an explicit action that writes the note.

## Why

A sort is a question a reader asks, not an edit: writing it would put every reader's curiosity into the note's history and change the note for its other readers and agents. Keeping it in the note's settings comment was weighed and lost for the same reason. Keeping it on the device follows the other Read mode choices. Header names instead of line numbers survive edits above the table and moved columns.

## Consequences

A view can hide rows, so it says so (a count and Clear filters below the table). Two tables of one note with the same header share one view. The editor's permanent sort changes what `prev` reads in formulas.
