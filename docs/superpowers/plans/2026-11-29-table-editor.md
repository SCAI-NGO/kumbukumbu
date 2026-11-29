# The table editor: plan

> **For agentic workers:** carry this plan out task by task, test first. Steps use checkbox (`- [ ]`) syntax.

**Goal:** step 2 of `docs/superpowers/specs/2026-11-29-block-editor-overlays-design.md` (§4, with the decisions of §9): the table editor in place of the frame's stand-in for tables, and Insert table.

**Architecture:** `tableModel.ts` holds the Markdown side, no React: a table parsed into its rows (each with its source line and the cells it opened with), its columns (each with the column it came from and its alignment) and the header's pipe style; operations that return a new table; and the serialiser, which keeps every row whose cells and columns are as they opened, byte for byte, and writes the others new. `TableEditor.tsx` is the grid over that model, with its own history of tables for Undo and Redo. The frame chooses it for tables; a new table is placed by `tableInsertion`, which says where it goes and which blank lines it needs around it, and the overlay writes those around the editor's text.

**Tech stack:** TypeScript, React 19, Tailwind on the theme's tokens, Vitest 5 with Testing Library.

## Ground rules

- `pnpm -C web install --frozen-lockfile` first. Red test first, then green, then commit; stage files by name.
- British English, the surrounding comment density, SPDX headers; no new dependency.
- The formula editor is built beside this one: the wiring stays a few lines in `BlockOverlay.tsx` and `MarkdownEditor.tsx`.

## Task 1: `tableModel`

**Files:** `web/src/note/blocks/tableModel.ts`, `web/src/note/blocks/tableModel.test.ts`.

- [ ] Red: a round trip without a change gives the text byte for byte (padded, unpadded, pipe-less, leading or trailing pipe only, escaped pipes also in code, ragged, over-long rows, CRLF, aligned); cells trimmed with `\|` read as `|`; alignment from the delimiter row; one cell changed changes its line only, in the header's pipe style, one space inside each pipe, no padding; a column inserted, deleted, moved or realigned rewrites every row and the delimiter row; a change undone by its opposite gives the text back; `|` written as `\|` unless already escaped; a line break in a cell written as a space; cells beyond the header kept on unchanged rows, dropped from rewritten ones, and turned into columns by `addColumnsForExtras`; in a style without outer pipes, a row whose first or last cell is empty gets the outer pipe that keeps its cells; `tableInsertion` places a new table on the caret's empty line or the line after, with the blank lines its neighbours need.
- [ ] Green: as above.

## Task 2: `TableEditor`

**Files:** `web/src/note/blocks/TableEditor.tsx`, `web/src/note/blocks/TableEditor.test.tsx`.

- [ ] Red: cells labelled by address and holding their source; `onChange` null until a change and again once it is undone; one cell edit is one Undo step; Undo and Redo by button and by Ctrl/⌘+Z, Ctrl/⌘+Shift+Z outside a cell; Enter moves down and adds a row on the last one; Tab and Shift+Tab move between cells and leave the grid after the last; the + stations insert exactly there, × deletes, the alignment control cycles none, left, centre, right; a column or row dragged by its handle (pointer events) moves, the header row stays first; the keys on a handle move it too; the header highlight on by default and remembered in this browser (and the editor works where storage throws); the foot's note and its link for cells beyond the header; a new table is three columns and two rows, null while every cell is empty.
- [ ] Green: as the spec's §4 says, compact: cells at the note's text size, about 4 × 8 px padding; strips of about 20 px in `text-dim` on `bg-surface-2`; stations of 16 px with a larger hit area, shown on hover and focus, always where there is no hover.

## Task 3: wiring and Insert table

**Files:** `web/src/note/blocks/BlockOverlay.tsx`, `web/src/note/MarkdownEditor.tsx`, their tests.

- [ ] Red: the table button opens the grid on the table at the caret; Insert table on a line with text writes the table after it with blank lines around; an untouched new table inserts nothing.
- [ ] Green: the overlay takes the editor for tables and the text to write around a new block; `editBlock` asks `tableInsertion` where a new table goes.

## Task 4: verification

- [ ] `pnpm -C web test --run`, `pnpm -C web build`: green, with the output in the report.
