# The formula editor: plan

> **For agentic workers:** carry this plan out task by task, test first. Steps use checkbox (`- [ ]`) syntax.

**Goal:** step 3 of `docs/superpowers/specs/2026-11-29-block-editor-overlays-design.md` (§5, §6, §9 decisions 3 and 6): the formula editor on top of the frame, MathLive's `<math-field>` over the LaTeX text, in the block overlay for `$$…$$` and in a popover at the caret for `$…$`, and Insert formula.

**Architecture:** the LaTeX text is the one value (§5.2): a pure `formulaValue` holds it and reports `null` while it is the text it opened with; the field only ever writes into it from the user's input, and the text sets the field without its events. MathLive is loaded by `import("mathlive")` when a formula editor first opens, its statics set before the first field: the fonts from a folder the build emits under `/assets` (named by their content, as the pdf.js decoders are), no sounds. `useBlockEditor` keeps the overlay for tables and `$$…$$`, and opens the popover for `$…$`; a new formula's place, kind and fences come from a pure `newFormula`, its editor wraps the LaTeX in them. `caretOf` moves to a module of its own, so the popover can place itself without importing the editor.

**Tech stack:** TypeScript, React 19, MathLive (MIT), Vitest 5 with Testing Library; a fake `math-field` in jsdom, where MathLive can't lay out.

## Ground rules

- `pnpm -C web install --frozen-lockfile` first. Red test first, then green, then commit; stage files by name.
- Shared frame files (`BlockOverlay.tsx`, `MarkdownEditor.tsx`, their tests) change as little as possible: the table editor is built on the same frame in parallel.

## Task 1: the value and a new formula's place

**Files:** `web/src/note/blocks/formulaValue.ts`, `web/src/note/blocks/formulaValue.test.ts`.

- [ ] Red: `formulaValue(opened, report)`: either input sets the text and reports it, the opened text again reports null. `newFormula(source, start, end)`: an empty line (also in a quote) is a block `$$`/LaTeX/`$$` on its own lines, blank lines added where a neighbour has text; text around the caret is inline `$…$`; a selection is the starting LaTeX; an empty formula wraps to nothing.
- [ ] Green.

## Task 2: MathLive, loaded when needed, from our own files

**Files:** `web/package.json`, `pnpm-lock.yaml` (`mathlive`), `web/vite.config.ts` (a `kumbu-mathlive-fonts` plugin: the `.woff2` files under `/assets/mathlive-<hash>/`, served by the dev server too; `__MATHLIVE_FONTS__`), `web/src/vite-env.d.ts`, `web/src/note/blocks/mathLive.ts`.

- [ ] `loadMathLive()` imports MathLive once, sets `fontsDirectory` (an absolute URL: a relative one makes MathLive fetch its own script to resolve it) and `soundsDirectory = null` before the first field exists.
- [ ] The build emits the fonts under `/assets`, so the app shell keeps them (`sw/shell.ts` keeps `.woff2`); measure what MathLive adds.

## Task 3: the editors

**Files:** `web/src/note/blocks/FormulaEditor.tsx`, `web/src/note/blocks/FormulaEditor.test.tsx`, `web/src/note/blocks/mathliveFake.ts`.

- [ ] Red, with the fake field: the field loaded from the text verbatim, a normalising field and Done is null; field input writes the field's LaTeX into the text; text input sets the field and is written verbatim; Escape-to-LaTeX-mode taken out of the field's keys (Escape is Cancel).
- [ ] Red: the popover for `$…$`: named Formula, placed below the caret's line (above where there is no room), a sheet below `sm`; Enter (the field's line break) is Done, Escape cancels without asking, a click beside it too; the LaTeX toggle shows the text line; Done writes the LaTeX only, as typing.
- [ ] Red: a new formula: Done with an empty one inserts nothing; with LaTeX, the fences around it.
- [ ] Green. When MathLive can't load (offline before it was kept), the text line is there and says so.

## Task 4: into the frame

**Files:** `web/src/note/blocks/BlockOverlay.tsx`, `web/src/note/caretOf.ts`, `web/src/note/MarkdownEditor.tsx`, the frame's tests where they used the stand-in for a formula.

- [ ] `useBlockEditor`: the formula editor for formulas, the popover for `math-inline`; Insert formula through `newFormula`.
- [ ] `pnpm -C web test --run`, `pnpm -C web build`; the sizes into the report.
