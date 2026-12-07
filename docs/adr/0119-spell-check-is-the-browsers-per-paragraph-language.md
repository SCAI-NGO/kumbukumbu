# 0119. Spell check is the browser's, per paragraph's language, switched on per note and device

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** the maintainer (opt-in, a toolbar switch per device and note, `lang` in the frontmatter, the
  "Detected: …" chip, detection among the person's languages); Claude on the detection and what is left alone
- **Spec:** [Write mode for 1.0.0](../superpowers/specs/2026-12-07-write-mode-design.md) §5

## Context

Write mode turned the browser's spell checking off (`spellcheck="false"`), because Markdown is full of words no
dictionary knows: URLs, code, wikilinks, tags. People who write in more than one language, often in one note, still
want their typos found. Bundling dictionaries (Hunspell for eight languages) would add megabytes and a checker of our
own to maintain; the browsers and phone keyboards have spell checking already.

## Decision

- Spell checking is the browser's own, switched on by "Spell check" in the toolbar, off by default, remembered per note
  on the device (the browser's storage), never in the note.
- The note's languages are its frontmatter's `lang: [de, en]`. Without `lang`, each paragraph's language is detected
  among the person's languages only (the app's and the browser's), by the Zipf frequency of each language's commonest
  function words; where two score too close, it takes the previous paragraph's language, or the note's first.
- The editor sets `spellcheck="true"` and `lang` on the content, each paragraph's `lang` on its lines, and
  `spellcheck="false"` on what isn't prose: frontmatter, code, formulas, comments, links' destinations, URLs,
  addresses, tags, ids, HTML tags.
- A chip says "Detected: English, Deutsch"; its menu writes the languages into `lang` as one step of Undo.

## Why

- Opt-in: red lines under half of a technical note are noise; those who want them switch them on.
- Per device and note, not in the frontmatter: seeing red lines is the writer's taste on one device, and switching it
  must not change the note, its version history, or what collaborators see.
- `lang` in the frontmatter: which languages a note is in *is* a property of the note, and Obsidian, Pandoc and the
  read view can use it too.
- Detection among the person's languages: a short paragraph can't be told among a hundred languages, but between two
  or three it can; function words need a few dozen entries per language and no model.
- The browser's checker: no dictionaries to ship or update, and it uses what the person has set up already.

## Consequences

- Chrome and Edge ignore `lang` for spell checking and check against all languages enabled in the browser; Firefox
  uses the dictionary for `lang` where it is installed; Safari follows the system. The per-paragraph `lang` helps
  Firefox and harms nothing elsewhere; the exclusions help everywhere.
- Detection knows en, de, fr, es, it, uk, bg and ja; a note in any other language names it in `lang`, and with one
  language nothing is detected.
- Phones: the keyboard's own suggestions and autocorrect work as before; how they combine with the browser's underline
  is a hand test on real devices (spec, Manual verification).
