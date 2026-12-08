# 0085. Write mode may run on CodeMirror, on trial beside the textarea

- **Date:** 2026-12-07
- **Status:** Superseded by [0118](0118-write-mode-runs-on-codemirror-only.md)
- **Decided by:** the maintainer (a trial setting instead of a throwaway spike, to test it on staging); Claude on the shape
- **Spec:** effort report of 2026-12-06 (CodeMirror 6 migration); [block editor overlays](../superpowers/specs/2026-11-29-block-editor-overlays-design.md) §2

## Context

Write mode is a plain `<textarea>`. Its edits go into the browser's undo only by the deprecated
`execCommand("insertText")`, the caret's place on screen is measured in a hidden copy of the text, and the find bar's
marks are a second copy behind transparent text. CodeMirror 6 is in the app already, for the Python block editor. A
full move was estimated at 12 to 16 working days, much of it the port of about fifteen modules that hold the textarea
and of the tests that reach the editor through it.

## Decision

Settings › Editor gets "Use the new editor (trial)", per device and off by default. On, Write mode's source is a
CodeMirror 6 editor: the same raw Markdown (no live preview), highlighted, with list continuation on Enter and its own
undo. The code around the editor works on a `SourceArea`: the textarea, or `SourceView`, an adapter that gives
CodeMirror the textarea's surface those modules use (`value`, the selection, `setSelectionRange`, `scrollTop`, …) and
says how to do what a textarea can't (an edit as one undo step, the caret's coordinates, find marks as decorations).
The textarea stays the default and keeps its every behaviour until the trial ends: with CodeMirror kept, the textarea
goes in a later change; without, the setting and the adapter go.

## Why

- A setting rather than a build flag: the maintainer tests on staging, on his own devices, and goes back in a click.
- An adapter shaped like the textarea rather than a new editor port first: the textarea fits it as it is, so its
  modules and their 48 test files keep working unchanged, and the trial lands in days instead of weeks. A port of
  every caller to a new interface is the cleaner end state once one editor remains, and can be done then.
- Source mode only: the block editors spec builds on "Write mode is plain text, no in-editor transitions"; a source
  editor keeps that. A live preview would overturn it and is its own decision.

## Consequences

- Two editors to keep working while the trial runs; `MarkdownEditor.codemirror.test.tsx` covers the CodeMirror path.
- CodeMirror's Markdown parser adds about 50 kB to the lazily loaded Write mode, nothing to Read mode.
- What a textarea does by itself has to be checked on CodeMirror on real devices: IME composition, autocorrect,
  selection handles, the on-screen keyboard.
