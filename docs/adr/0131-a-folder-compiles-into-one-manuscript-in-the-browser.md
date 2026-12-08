# 0131. A folder compiles into one manuscript in the browser

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris (Run 1 defaults); the order and layout rules by Claude
- **Spec:** [Compile a folder into one manuscript](../superpowers/specs/2026-12-07-manuscript-design.md)

## Context

Long texts are written as one note per chapter in a folder. Kumbu² prints one note at a time (ADR 0094); a book, a thesis or a long report never came out whole.

## Decision

A folder's menu offers Compile as manuscript…, a window that renders the folder's notes one after the other as Read mode renders them, and prints them through ADR 0094's pipeline. The order is a `compile:` list in the properties of a note directly in the folder (its compile note; `title:` names the manuscript), else the tree's order on this device, subfolders as parts. Chapters' headings shift one level per depth, the manuscript's title is the only level 1, every top-level chapter starts a new page. Notes are looked up inside the folder only; at most 200.

## Why

- **In the browser, as ADR 0094.** The notes are sealed under the vault's key and drawn in the browser; a server-side compiler would need them in plain text.
- **The order in the Markdown.** A `compile:` list in a note travels with the vault to Obsidian and to agents, and one edit reorders the book; a per-device or server setting would not. Without one, the tree's order is what the person sees.
- **Headings shifted, not rewritten.** A remark step lowers each heading's depth when rendering; the notes are never changed.
- **Considered and left:** a concatenated Markdown note (written into the vault, stale at once, and its embeds' paths broken); one PDF per note merged (no shared page numbers, a PDF library); a toggle for new pages per chapter (one default is enough until someone asks).

## Consequences

- `printNote` prints a given element as well as the pane's note; an element marked `data-print-shown` (the manuscript) is what the browser's own Print prints while it is open.
- MarkdownView takes `shiftHeadings`. Word export (W10) compiles from the same order, `manuscript/manuscript.ts`.
- A folder with more than 200 notes doesn't compile; a compile list names the chapters to keep it smaller.
