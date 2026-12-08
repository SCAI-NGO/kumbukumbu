# 0142. Word export reads the printed note in the browser

- **Date:** 2026-12-08
- **Status:** Accepted
- **Decided by:** Chris (Run 2 defaults); the reading of the rendered note by Claude
- **Spec:** [Export as Word](../superpowers/specs/2026-12-08-word-export-design.md)

## Context

Writers hand texts on as Word files. Kumbu² printed and saved PDF (ADR 0094) and compiled manuscripts (ADR 0131), but couldn't write a `.docx`. The notes are sealed under the vault's key and drawn in the browser.

## Decision

Export as Word… marks and draws the note (or the manuscript) exactly as Print does, reads the rendered note into plain HTML, leaving out what print leaves out, with diagrams, charts and pictures as PNGs, and turns that HTML into a `.docx` with the `docx` library's HTML reader, in the browser, loaded only when asked for. Word's built-in styles carry the structure; maths becomes Word equations; the page is A4, or Letter where the browser's region is the US or Canada.

## Why

- **In the browser, as ADR 0094 and 0131.** The server never sees a note in plain text.
- **From what print draws, not from the Markdown.** Embeds, folds, kept and output-only Python output, query results, charts and diagrams are already drawn there; a converter from Markdown would be a second renderer to keep in step with every block kind.
- **`docx`'s own HTML reader.** It writes headings, lists, quotes, footnotes, checkboxes and tables in Word's own styles and MathML as OMML; the planned `mathml2omml` (LGPL) is not needed.
- **Considered and left:** Pandoc on the server (plain text on the server, a large binary in the image); the Markdown tree to docx by hand (a second renderer); HTML saved as `.doc` (Word opens it, but templates don't apply and maths is lost).

## Consequences

- What print leaves out is the rule for Word too: a control whose words are the note's must say `data-print="keep"` (tags and citation keys now do, so print shows them as well), and a part of the page that is not the note's text says `data-word-skip` or is `print:hidden`.
- An SVG with HTML in it (a Mermaid diagram with maths) taints the canvas and comes out as its name in brackets.
- `docx` is a lazily loaded chunk of the web app.
