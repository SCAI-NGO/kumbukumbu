# Citation keys in notes (Zotero, stage 1)

- **Date:** 2026-12-08
- **Item:** stage 1 of the idea note "Zotero and citations" (Chris, 2026-12-08), for 1.0.0
- **ADR:** [0133](../../adr/0133-pandoc-citation-keys-become-chips-in-read-mode.md)

## Problem

Researchers keep their literature in Zotero and cite it in Markdown with Pandoc's syntax, `[@smith2024]`, the keys Better BibTeX gives every item. Obsidian's citation plugins write the same syntax, and Pandoc's citeproc turns it into a bibliography. In Kumbu² such a citation is plain text today: it leads neither to the paper's note in the vault nor to the paper in Zotero.

## Decision in brief

In Read mode, every citation key inside a Pandoc citation group becomes a chip, `@smith2024`. Tapping it opens a small menu: the paper's note in the vault, where one carries that key, and **Open in Zotero**. The Markdown stays as written, so Pandoc, Obsidian and agents read the same text. Markdown links with the `zotero:` scheme are allowed, explicitly.

## What counts as a citation

Pandoc's bracketed citations (its manual, *Citation syntax*):

- A group in square brackets holding one or more keys, separated by `;`: `[@smith2024]`, `[@smith2024; @doe2020]`, `[see @smith2024, p. 12]`, `[-@smith2024]` (author suppressed).
- A key starts with `@` at the group's start or after whitespace, `;` or `-`. It begins with a letter, a digit or `_` and goes on with letters, digits, `_` and the punctuation `:.#$%&-+?<>~/` where another key character follows (a key never ends in punctuation: `[@smith2024.]` is the key `smith2024`). Pandoc's braced form `@{…}` is left out: Better BibTeX never writes it.
- Not a citation: a bare `@smith2024` outside brackets (Pandoc's in-text form). *Why:* `@` already starts a mention in comments and a date shortcut in the editor, and a bare `@word` in ordinary prose is common; a chip would appear where nobody cited anything. The brackets make the intent unambiguous.
- Not a citation either: the text of a link (`[@a](https://…)`), a wiki link `[[@smith2024]]` (a link to the note named so, as Obsidian's citation plugins name them), a footnote `[^1]`, code, and a group whose `[` the source escapes (`\[@a]`).

## How it reads

- Each key in the group is a chip, `@smith2024`, in the tag chips' shape (mono, rounded); the rest of the group (a prefix such as "see", a locator such as "p. 12", the `;`) stays as text; the brackets are left out. `[@smith2024]` reads as one chip.
- The note view, embedded notes, History's versions and the manuscript render it the same way (they share the note renderer). In print the chip prints as its text.
- The published copy (a read-only link) keeps the citation as text: it has no vault to look in and no reader with Zotero.

## The chip's menu

1. **The paper's note.** The notes of the same vault that carry the key: a front-matter property `citekey` equal to it (ignoring case), or the name `@smith2024.md` (the default of Obsidian's Citations and Zotero Integration plugins). Each opens as a note link does. None: one disabled item, "No note with this citation key", so the person learns the feature exists (disabled over hidden). Asked for only when the menu opens; offline the item says it needs a connection.
   *Why the same vault:* links, backlinks and aliases resolve within one vault; a researcher keeps the literature notes beside the writing that cites them. *Why `citekey`:* the name Zotero Integration's templates and Better BibTeX's exports use.
   *Why on the server:* the notes' front matter is read where links and aliases are already resolved; the browser holds only the open note.
2. **Open in Zotero.** `zotero://select/items/@smith2024`, which selects the item in Zotero Desktop through Better BibTeX. Always shown. *Why not behind a setting:* Pandoc citation keys come from Better BibTeX for nearly everyone who writes them; a setting is one more toggle to find, and without Zotero the link does nothing harmful. The web library at zotero.org needs Zotero's item key, which stage 2 brings.
3. **Copy citation key**, `@smith2024`, for pasting into a manuscript elsewhere.

## The `zotero:` scheme

The note renderer drops a link whose scheme it doesn't know (react-markdown's check: `http`, `https`, `mailto`, `irc(s)`, `xmpp`). It now keeps `zotero:` too, by name, so `[the paper](zotero://select/items/@smith2024)` works. *Why by name:* a scheme hands the URL to an app on the reader's device; each one gets a deliberate yes, never a wildcard. Only the `select` command is kept (`zotero://select/…`); every other `zotero:` link is dropped like an unknown scheme. *Why:* the blue-team run of 1.0.0 found that the scheme's other commands reach Zotero's plug-ins (`zotero://debug`, commands plug-ins register), so a link in a shared note could hand a reader's Zotero more than a selection.

## API

`GET /api/citations/{vault}?key=smith2024` → the paths of the notes in the vault that carry the key (by `citekey` or by name), sorted, archived notes left out. 400 for a key that isn't one (the rules above, at most 200 characters), 404 for an unknown vault. Reads every note of the vault, as `mentions` does; asked only when a chip's menu opens.

## Not in scope

Writing help in the editor (completion of keys, highlighting), a bibliography or citation styles (CSL), Zotero import and sync, links into the zotero.org web library, `zotero://open-pdf` with a page (stages 2 and 3 of the idea note).

## Manual verification

1. A note with `As shown [see @smith2024, p. 12; @doe2020] and [@lee2019].`: Read mode shows "As shown see `@smith2024`, p. 12; `@doe2020` and `@lee2019`." with three chips.
2. A note `Literature/Smith 2024.md` with `citekey: smith2024` in its properties: the chip `@smith2024` › its menu lists "Smith 2024"; it opens the note.
3. A note named `@lee2019.md`: the chip `@lee2019` finds it. `@doe2020` without a note: the menu shows "No note with this citation key", dimmed.
4. On a computer with Zotero and Better BibTeX: Open in Zotero selects the item. On a phone without Zotero: nothing harmful happens.
5. `[[@lee2019]]` stays a wiki link; `` `[@x]` `` in code, `\[@x]` and `mail me@example.org` stay text.
6. A link `[paper](zotero://select/items/@smith2024)` is a working link; `[x](foo://bar)` still isn't.
7. Copy citation key puts `@smith2024` on the clipboard.
