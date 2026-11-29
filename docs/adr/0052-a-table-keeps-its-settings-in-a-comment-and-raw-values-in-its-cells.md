# 0052. A table keeps its settings in a comment above it, and raw values in its cells

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [block editors §4.7](../superpowers/specs/2026-11-29-block-editor-overlays-design.md)

## Context

Tables in notes hold records: amounts, prices, percentages, dates. Shown as written, `1234.5` is hard to read; written as `1.234,50 €`, the value depends on a locale and can't be computed with. Formulas, summaries, viewing a table as data and charts are planned or under way. A note must stay plain Markdown that GitHub, Obsidian and Pandoc read (ADR 0050).

## Decision

A table is one kind of thing, a row one record, a column one field; a format belongs to a column. A table's settings live in one HTML comment that ends directly above its header row: `<!-- kumbu:table`, YAML, `-->`. Its `formats` map names columns by their header and gives each a format (`number:2`, `currency:EUR`, `percent:1`, `date`); formulas and summaries join it under the keys Obsidian's bases use (ADR 0053). The cells hold raw values: numbers with a dot and no grouping, percentages as fractions, dates in ISO 8601. Kumbu² shows them formatted in the browser's language. The editor rewrites the comment only when a setting changes and keeps keys it doesn't know.

## Why

- **A comment** is hidden by every CommonMark renderer, travels with the table when it is copied, and is plain Markdown. Front matter separates the settings from their table and can't tell two tables apart; Obsidian's `%% … %%` shows as text elsewhere; Pandoc's attributes aren't GFM.
- **YAML** carries formulas, with their quotes and colons, without escapes, and reads like a base. A one-line attribute list lost for that reason.
- **By name**, as formulas refer to columns by name; one way of naming a column for formats, formulas and summaries. By position lost: formulas would still need names, and two ways of addressing a column is one too many.
- **Raw values** read the same everywhere and are what data views, charts and formulas compute with; formatted text would have to be parsed back by guessing its locale. Outside Kumbu² the raw value is shown, which is the cost.

## Consequences

- Read mode, the presentation and the table editor format cells; `blockAt` takes the comment into the table's block.
- Renaming a column in the editor renames its keys and the references to it; a hand edit elsewhere has to do that itself.
- The comment is the table's settings: later features add keys to it, and every editor keeps keys it doesn't know.
- To CSV writes raw values, with a decimal comma when the delimiter is the semicolon, as Excel reads it in this region.
