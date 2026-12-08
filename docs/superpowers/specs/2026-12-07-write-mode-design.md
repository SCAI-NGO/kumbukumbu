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

## 2. A URL pasted onto selected text makes a link (W6)

Pasting an `http(s)` or `mailto` URL while a part of one line is selected writes `[selected text](url)`, as one step
of Undo; the caret goes after the link. Nothing changes where the selection is empty, spans lines, is itself a URL
or already a link, or where the clipboard holds anything but one URL. A URL with a round bracket in it goes in angle
brackets (`[text](<url>)`, a `<` or `>` in it percent-encoded), so the link reads back as it was. Why only these schemes: a pasted
`javascript:` must never become a link with one keystroke. `web/src/note/linkPaste.ts`.

## 3. Alt+↑ and Alt+↓ move lines (W8)

The caret's line, or every line the selection touches, moves one line up or down, the selection with it, one step of
Undo. In a list, the item moves with its children past its sibling (the item above or below at the same depth, with
that one's children), so a nested list stays whole; at the list's first or last sibling, or the text's first or last
line, nothing moves. Alt with an arrow, not Ctrl+Alt: Ctrl+Alt and AltGr letters are off limits (run spec), and
Alt+↑/↓ is what VS Code and Obsidian use. Listed in the shortcuts screen. `web/src/note/moveLines.ts`.

## 4. Typewriter scrolling in Focus mode (W9)

In Focus mode the caret's line stays near the middle of the editor as one types or moves: CodeMirror keeps a scroll
margin of half the editor's height above and below the caret, and the text gets half a screen of room below its last
line, so the last line can stand in the middle too. Switching Focus mode on centres the caret's line once; leaving it
takes both away. No setting: Focus mode is already the choice to write without distraction (`CodeMirrorSource`,
`typewriter`).

## 5. Spell check (W1)

Decided by the maintainer: opt-in, a switch in the toolbar, remembered per device per note; the languages in the
frontmatter as `lang: [de, en]`, set through a chip that says "Detected: English, Deutsch"; each paragraph detected
among the person's languages only. Recorded in ADR 0119.

- **The switch.** "Spell check" beside Read and Focus mode in the editor toolbar, and in the phone's bar above the
  keyboard. Off by default, because Markdown is full of words no dictionary knows. Kept in the browser's storage under
  `spelling:<note path>` (`useDeviceState`), not in the note: whether to see red lines is the writer's taste on that
  device, not a property of the note, and it must not write to the note or show up in its history.
- **The languages.** The note's `lang` (a list or one value; codes that aren't language tags are dropped, so nothing
  odd reaches the page's `lang` attribute). Without one, the person's languages: the app's language and the browser's
  (`navigator.languages`), those detection knows (en, de, fr, es, it, uk, bg, ja). With one language, every paragraph
  is in it and nothing is detected, so `lang: [pt]` works for any language the browser has a dictionary for.
- **Detection per paragraph.** A paragraph is a run of lines between blank ones, outside the frontmatter and fenced
  code. Each word that is one of a language's commonest function words scores its Zipf frequency above 4 (so "the" at
  7.7 counts far more than "about" at 6.4); the script narrows first (Cyrillic only for uk and bg, kana and kanji for
  ja). The best language wins with enough evidence (a score of 4, about two common words) and a clear lead (2 points
  and a fifth above the runner-up); otherwise the paragraph takes the previous paragraph's language, or at the start
  the note's first one. Why function words: they are what every sentence has, a few dozen per language suffice, and
  no model or dictionary has to be loaded. `web/src/note/spelling/detect.ts`.
- **In the editor.** The content gets `spellcheck="true"` and the note's first language as `lang`; each line its
  paragraph's `lang`; what isn't prose `spellcheck="false"`: the frontmatter, fenced code, inline code, formulas,
  comments (`<!-- -->`, `%% %%`), wikilinks and embeds, link destinations (a link's text is checked), autolinks, bare
  URLs and `www.` addresses, e-mail addresses, tags, block ids, footnote marks and HTML tags.
  `web/src/note/spelling/noSpell.ts`, `codemirror.ts`.
- **The chip.** While spell checking is on: "Detected: English, Deutsch" (languages by their own names, the one with the
  most text first), or "Languages: …" where the note names them. Its menu, "Languages of this note", ticks the
  languages; choosing one adds it to or takes it from `lang`, which is written as `lang: [en, de]` into the
  frontmatter (made for it where there is none, every other line as it was), as one step of Undo; "Detect among my
  languages" takes `lang` away again. The last language can't be taken away.
- **What the browsers do with it.** Chrome and Edge ignore `lang` for spell checking and check against every language
  enabled in the browser's settings; Firefox checks against the dictionary that matches `lang` where it has one;
  Safari follows the system. So the per-paragraph language is right for Firefox and harmless elsewhere, and the
  exclusions help everywhere.
- **On Android.** CodeMirror takes typing through EditContext in Chrome for Android, and an EditContext element is no
  editable text to the browser: it marks no misspelling at all (found on a phone, 2026-12-08). While spell checking is
  on, the editor is a view that leaves EditContext out (`CheckedView`, CodeMirror's static `EDIT_CONTEXT` switch);
  switching it makes the view again from the state before, text, caret, undo, focus and scroll kept. Only while it is
  on: EditContext is what CodeMirror relies on for Android's keyboards otherwise. What Chrome for Android marks then
  is up to the system's spell checker (Gboard's, where it is on in the system settings).

## Manual verification

On a phone (Android with Gboard, iPhone with the system keyboard) and a desktop, in Write mode:

1. Type a sentence with autocorrect on: the corrected word replaces the typed one, once, and Undo takes it back.
2. Japanese or another IME: compose a word, confirm it with Enter; inside `[[` with the list open, Enter confirms the
   composition and doesn't pick a note.
3. Long-press a word: the selection handles appear and drag; the toolbar's Bold wraps the selection.
4. The on-screen keyboard opens on a tap into the text and doesn't cover the caret's line; it closes on Done.
5. Dictation (the keyboard's microphone) writes into the text at the caret.
6. Settings › Editor no longer offers "Use the new editor (trial)".
7. Select a word, paste `https://example.org`: it becomes `[word](https://example.org)`; Undo restores the word.
8. In a nested list, Alt+↓ on an item with children moves it below its next sibling with its children; on a phone with
   a hardware keyboard too.
9. Focus mode on a long note: the caret's line stays near the middle while typing and with the arrow keys.

Spell check (for 1.0.0-pre.5), on Chrome, Firefox, an Android phone with Gboard and an iPhone:

10. Off by default; "Spell check" switches it on for this note only, and it is still on after a reload, and off in
    another note and on another device.
11. A note with an English and a German paragraph: the chip says "Detected: English, Deutsch"; Firefox, with both
    dictionaries installed, underlines a misspelt word in each paragraph by its own dictionary.
12. A URL, `inline code`, a `[[wikilink]]`, a #tag and a fenced block are never underlined; a link's text is.
13. In the chip's menu, tick français: the frontmatter gets `lang: [en, de, fr]`, the chip says "Languages: …";
    Undo takes the line away; "Detect among my languages" takes `lang` away.
14. On the phones, with spell checking on: the keyboard's own suggestions and autocorrect still work, a word the
    keyboard corrects is not underlined afterwards, and composing with an IME (Japanese) shows no red lines mid-word.
15. With spell checking off, the keyboard's autocorrect and capitals behave as before (the switch only adds the
    browser's underlines).
