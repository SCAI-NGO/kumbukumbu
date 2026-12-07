# 0094. A note prints, and becomes a PDF, in the browser

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** none; this record and `web/src/print/printing.ts`

## Context

People want a note on paper, or as a PDF to send. A note's text is sealed under its vault's key and opened in the browser; its charts, Mermaid diagrams, query results, Python output and embedded pictures are drawn there too. Every browser can print a page and save it as PDF.

## Decision

Print or save as PDF… (the note's ⋯ menu and the palette, in Read mode) prints the note in the browser through `window.print()`. Before the dialog opens, the app marks the note shown (`data-print-root`), runs the blocks that wait to be scrolled to, draws every Mermaid diagram light, unfolds embedded images and folded callouts, and waits until no placeholder says it is still waiting (`data-print-pending`), for at most 10 seconds. A print stylesheet in `index.css` shows only the note, dark on white, hides its buttons and fields, keeps headings with what follows and rows, pictures, diagrams, code and callouts whole where they fit, repeats a table's head on every page, and puts the note's name at the top of every page and its number at the foot (CSS margin boxes). The browser's own Print prints the same note, with what is drawn by then. Python blocks print as folded on screen, and a table as sorted and filtered on screen: the print is the reader's view.

## Why

- **No server-side rendering.** A headless Chromium on the server would need the note in plain text there, which the sealing exists to prevent, and would be a large, hungry dependency for one feature. The browser already holds the note opened and drawn.
- **The browser's dialog, not a PDF library.** Its Save as PDF keeps text selectable and links clickable, chooses paper and margins, and costs no code; a JavaScript PDF library would redraw the note badly or ship it as pictures.
- **Wait for the blocks, then print.** The browser prints what is on the page at the moment: without waiting, a query below the fold or a large diagram would print as its placeholder. The browser's own Print can't be held up, so from its menu what isn't drawn yet stays a placeholder; Print… is the way that draws everything.
- **No shortcut of its own.** Ctrl/⌘+P opens the palette, and Firefox keeps Ctrl+Shift+P for itself; the palette finds Print or save as PDF… in two keys.
- **Pictures and folded callouts unfold, Python code doesn't.** Paper has no arrow to unfold a picture or a callout, and both are the note's text; a Python block's code is its source, folded by the reader to read its output.

## Consequences

- A component whose content arrives later shows `data-print-pending` on its placeholder, or Print… prints before it arrives; one that draws only when scrolled to also draws while `usePrinting` says a print is being made.
- A button whose words are the note's (a task's box, a link to a note still to write, a column's name) carries `data-print="keep"`; every other button and field is left off the paper.
- Page numbers and the title at the top need Chromium 131 or newer; elsewhere the dialog's own header and footer stand in.
