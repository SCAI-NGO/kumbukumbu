# 0133. Pandoc citation keys become chips in Read mode

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris (stage 1 of "Zotero and citations" into 1.0.0); syntax, lookup and the scheme rule by Claude
- **Spec:** [Citation keys in notes](../superpowers/specs/2026-12-08-citation-keys-design.md)

## Context

Researchers cite their Zotero library in Markdown with Pandoc's syntax (`[@smith2024]`, Better BibTeX's keys); Obsidian's citation plugins write the same. In Kumbu² these citations were plain text, leading neither to the paper's note nor to Zotero.

## Decision

In Read mode every key of a bracketed Pandoc citation group is a chip. Its menu lists the notes of the same vault that carry the key (front-matter `citekey`, or the name `@key.md`), found by the server through `GET /api/citations/{vault}?key=`, then Open in Zotero (`zotero://select/items/@key`) and Copy citation key. The note renderer keeps links with the `zotero:` scheme, named explicitly. The Markdown is never rewritten.

## Why

- **Pandoc's syntax, brackets only.** It is what Better BibTeX, Obsidian and Pandoc's citeproc already share, so notes stay portable and a later Word export gets a bibliography for free. A bare `@key` is left as text: `@` already means a mention or a date shortcut here, and prose has many `@words`.
- **`citekey` or `@key.md`.** The property Zotero Integration's templates and Better BibTeX use, and the note name Obsidian's Citations plugin gives; no setting to configure.
- **Looked up on the server, when the menu opens.** Front matter is read where links and aliases are; the browser holds only the open note, and most chips are never opened.
- **Open in Zotero always shown.** Pandoc keys come from Better BibTeX for nearly everyone; a setting would be a toggle few find. Without Zotero the link does nothing.
- **The scheme by name.** A scheme hands a URL to an app on the reader's device, so each gets a deliberate yes; `zotero://` only selects or opens items in the reader's own library.
- **Considered and left:** resolving citations with the note's links (they would then count in the graph and backlinks, which stay for links); keys across all vaults (links resolve within one); a vault-wide citekey index in the browser (it would read every note's front matter up front).

## Consequences

- Stage 2 (Zotero import) writes paper notes with `citekey` in their front matter, and the chips find them without change.
- The renderer's URL check is no longer react-markdown's default alone: a new scheme is a change to that one allowlist.
- Published copies keep citations as text.
