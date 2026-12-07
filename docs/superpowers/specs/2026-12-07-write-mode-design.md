# Write mode for 1.0.0: CodeMirror only, links on paste, moving lines, typewriter scrolling, spell check

- **Date:** 2026-12-07
- **Items:** W14, W6, W8, W9, W1 of the 1.0.0 gap report (Run 1, workstream WS6)
- **ADRs:** [0118](../../adr/0118-write-mode-runs-on-codemirror-only.md) (CodeMirror only),
  [0119](../../adr/0119-spell-check-is-the-browsers-per-paragraph-language.md) (spell check)

## 1. CodeMirror is the only editor (W14)

The maintainer kept CodeMirror after its trial (ADR 0085), and pulled the textarea's removal into Run 1 so the other
Write mode items are built once.

- Gone: the `<textarea>`, Settings › Editor's "Use the new editor (trial)" (and its key `kumbu.sourceEditor`, which
  is simply no longer read), the caret's measuring copy (`caretOf`'s mirror), the find bar's `MatchMarks`, and the
  `execCommand("insertText")` path of `textEdit.apply`. Every edit is `area.edit(edit)`, one step of CodeMirror's undo;
  the components that only passed `onChange` to `apply` lose that prop, since CodeMirror reports its text itself.
- Kept: `SourceArea`, the surface the toolbars, completions, find bar and block editors use, now an interface that
  only `CodeMirrorSource` implements. Why: the port to CodeMirror's API would touch fifteen modules for nothing a person
  sees (ADR 0118).
- Fixed on the way: the editor took a text it had reported itself for a text from outside when React brought it back
  late and not the latest (typing, then a completion picked at once), and started afresh: the undo history gone, the
  caret moved back. It now knows every text it reported until React catches up (`CodeMirrorSource`, `reported`).
- Tests: Vitest reaches the editor through `web/src/test/source.tsx` (`source()`, `typeInto`, `SourceField`); the end
  to end tests through `web/e2e/support/source.ts` (`sourceText`, `expectSource`, `fillSource`, `selectSource`).
  Where a test typed a list item's marker after Enter, it now types only the text: CodeMirror continues the list.

## Manual verification

On a phone (Android with Gboard, iPhone with the system keyboard) and a desktop, in Write mode:

1. Type a sentence with autocorrect on: the corrected word replaces the typed one, once, and Undo takes it back.
2. Japanese or another IME: compose a word, confirm it with Enter; inside `[[` with the list open, Enter confirms the
   composition and doesn't pick a note.
3. Long-press a word: the selection handles appear and drag; the toolbar's Bold wraps the selection.
4. The on-screen keyboard opens on a tap into the text and doesn't cover the caret's line; it closes on Done.
5. Dictation (the keyboard's microphone) writes into the text at the caret.
6. Settings › Editor no longer offers "Use the new editor (trial)".
