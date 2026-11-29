# 0049. The editor toolbar writes only Markdown

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [Tree toolbar and editor toolbar](../superpowers/specs/2026-11-29-toolbars-design.md)

## Context

Kumbu² gets a formatting toolbar modelled on the one Chris uses in Obsidian. That toolbar has buttons that write HTML or styling only one app understands: underline (`<u>`), text and background colour, alignment, font size, sub- and superscript, a format painter.

## Decision

Every button of the editor toolbar writes plain Markdown syntax (CommonMark, GFM and Obsidian's `==highlight==`, `[[links]]` and `> [!callouts]`), never inline HTML or styles. A format without Markdown syntax gets no button.

## Why

Notes are plain Markdown and must stay so: agents read them through `sh`, Obsidian and any other editor open them, and the sanitiser drops most HTML anyway, so a button writing it would put text into a note that shows as nothing or as tags. Highlight covers the use of background colour. Offering the HTML buttons with a warning was weighed and lost: a toolbar invites, and it would invite the one thing the notes must not hold.

## Consequences

No underline, colour, alignment, sizes, sub- or superscript. Tables and formulas wait for 2.0.0's editors rather than getting a half button now. Each format is a toggle over its Markdown, so the text round-trips unchanged, and the tests hold that.
