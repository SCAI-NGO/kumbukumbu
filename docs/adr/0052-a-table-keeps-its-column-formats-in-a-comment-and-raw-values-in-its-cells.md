# 0052. A table keeps its column formats in a comment above it, and raw values in its cells

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** the maintainer, on Claude's proposal
- **Spec:** [block editors §4.7](../superpowers/specs/2026-11-29-block-editor-overlays-design.md)

## Context

Tables in notes hold records: amounts, prices, percentages, dates. Shown as written, `1234.5` is hard to read; written as `1.234,50 €`, the value depends on a locale and can't be computed with. Viewing a table as data, charts and formulas are planned. A note must stay plain Markdown that GitHub, Obsidian and Pandoc read (ADR 0050).

## Decision

A table is one kind of thing, a row one record, a column one field; a format belongs to a column. The formats live in one HTML comment on the line directly above the header row, `<!-- kumbu:table cols="text, number:2, currency:EUR, percent:1, date" -->`, by position. The cells hold raw values: numbers with a dot and no grouping, percentages as fractions, dates in ISO 8601. Kumbu² shows them formatted in the browser's language; the editor writes the comment only when a format changes and keeps attributes it doesn't know.

## Why

- **A comment** is hidden by every CommonMark renderer, travels with the table when it is copied, and is plain Markdown. Front matter separates the format from its table and can't tell two tables apart; Obsidian's `%% … %%` shows as text elsewhere; Pandoc's attributes aren't GFM.
- **Raw values** read the same everywhere and are what data views, charts and formulas compute with; formatted text would have to be parsed back by guessing its locale. Outside Kumbu² the raw value is shown, which is the cost.
- **By position** rather than by column name, so that renaming a column keeps its format; the editor moves a format with its column.

## Consequences

- Read mode, the presentation and the table editor format cells; `blockAt` takes the comment into the table's block.
- The comment is the table's metadata line: later features (formulas) add attributes to it, and every editor keeps attributes it doesn't know.
- To CSV writes raw values, with a decimal comma when the delimiter is the semicolon, as Excel reads it in this region.
- A hand edit that reorders columns elsewhere must reorder the `cols` entries too.
