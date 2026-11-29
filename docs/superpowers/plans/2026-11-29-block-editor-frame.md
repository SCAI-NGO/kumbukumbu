# The block editors' frame: plan

> **For agentic workers:** carry this plan out task by task, test first. Steps use checkbox (`- [ ]`) syntax.

**Goal:** step 1 of `docs/superpowers/specs/2026-11-29-block-editor-overlays-design.md` (§3, §8): the frame the table and formula editors plug into, with a stub editor that only shows the block's text, so that the frame can be tried end to end before either editor exists.

**Architecture:** `blockAt` finds the block at the caret from the note's text alone, by the rules the renderer uses (`blocks.ts` for tables, `prepareMath` for formulas, which now also says where its formulas are). `BlockOverlay` is a `WindowFrame` with its own close, not a routed window; it owns Done, Cancel, the Discard question and the write back through `apply()`. `MarkdownEditor` holds which block is open and gives the focus back to the textarea once the overlay is gone; the phone's bottom bar gets the two buttons, Alt+Enter opens the block at the caret.

**Tech stack:** TypeScript, React 19, Vitest 5 with Testing Library; react-markdown with remark-math in the agreement test.

## Ground rules

- `pnpm -C web install --frozen-lockfile` first. Red test first, then green, then commit; stage files by name.
- British English, the surrounding comment density, SPDX headers; no new dependency.
- The desktop editor toolbar is not touched (it arrives with PR #384); its two buttons follow there on top of this frame.

## Task 1: `WindowFrame` takes its close and its look as props

**Files:** `web/src/windows/WindowFrame.tsx`, `web/src/windows/WindowFrame.test.tsx`.

- [ ] Red: a frame with `onClose` calls it from ✕ and Escape and never navigates; `kind="light"` with `robust` has the light size and the robust look (no close beside it, `bg-black/60`, `data-frame="robust"`).
- [ ] Green: `onClose?: () => void` (else `useCloseWindow()`), `robust?: boolean` (else `kind !== "light"`); `kind` stays the size. Every routed window keeps its behaviour; its tests stay as they are.

## Task 2: `blockAt`

**Files:** `web/src/note/blocks/blockAt.ts`, `web/src/note/blocks/blockAt.test.ts`; `web/src/note/prepareMath.ts` (an export `mathsIn`, `prepareMath`'s result unchanged).

- [ ] Red: tables (pipes or none, aligned, ragged, in a quote, a callout and a list, CRLF; a `^id` below stays out; a mismatched delimiter row is none), formulas (`$…$`, `$$…$$` inline and alone on a line, fenced `$$` and `\[ \]`, in quotes and lists), nothing in code, `%% %%` comments or front matter, a selection reaching out of the block, lines that don't share a prefix. Agreement: for every `prepareMath` case and the formula cases, each maths node remark-math makes (with `remarkRestoreDollars` and `remarkDisplayParagraph`, as Read mode runs them) is found by `blockAt` at its start with its kind and its value as the block's text, and nothing else is.
- [ ] Green: `prepareMath`'s scan also records where its formulas are (`mathsIn`); `blocksAt(source, from, to)` gives every block holding the selection, outermost first (a formula in a table cell is in both), `blockAt` the innermost. The text is masked for comments and the front matter blanked first, offsets kept; the last answer is kept per text, so caret moves cost a search only.

## Task 3: `BlockOverlay`

**Files:** `web/src/note/blocks/BlockOverlay.tsx`, `web/src/note/blocks/PlainEditor.tsx` (the stub), `web/src/note/blocks/BlockOverlay.test.tsx`; `web/src/components/shownOnce.tsx` (`LeaveDialog` with an optional text and a label for staying).

- [ ] Red: the title; Escape, ✕ and Cancel without a change close at once; with one they ask "Discard your changes to this table?" once, Keep editing stays with the text, Discard closes without a write; Done (and Ctrl/⌘+Enter) writes once through `apply` with the prefix on every line, the caret at the block's end; Done without a change writes nothing; text changed in the range under the overlay is not overwritten.
- [ ] Green: as the spec's §3.1 and §3.3 say; the editor contract `({ text, onChange(next: string | null) })`.

## Task 4: the phone's bar and Alt+Enter

**Files:** `web/src/note/MarkdownToolbar.tsx`, `web/src/note/MarkdownToolbar.test.tsx`, `web/src/note/MarkdownEditor.tsx`, `web/src/note/MarkdownEditor.test.tsx`.

- [ ] Red: Table and Formula before Insert template; "Insert …" elsewhere, "Edit …" with `aria-pressed` and `bg-accent/15` in a block of the kind, the title naming Alt+Enter; they keep the focus as the other buttons do. In the editor: a press opens the overlay on the block, Done writes, Cancel brings the caret back where it was; Alt+Enter in a block opens it, elsewhere it is let through (no `preventDefault`).
- [ ] Green: the editor follows the caret with `blocksAt` after a pause (as the live preview, 250 ms); a press asks `blocksAt` afresh, so a quick tap after typing finds the block where the caret is.

## Task 5: verification

- [ ] `pnpm -C web test --run`, `pnpm -C web build`: green, with the output in the report.
