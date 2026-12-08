# Export as Word (W10, and the manuscript as Word)

- **Date:** 2026-12-08
- **Item:** W10 of the 1.0.0 gap report, with the Word half of W11 (the manuscript) that Run 1 deferred
- **Decision record:** [ADR 0142](../../adr/0142-word-export-reads-the-printed-note-in-the-browser.md)
- **Defaults:** confirmed by Chris on 2026-12-08 (Run 2, WS-F)

## 1. What it does

"Export as Word…" stands beside "Print or save as PDF…": in a note's ⋯ menu and the palette (Read mode, as Print), and in the manuscript window's bar. It saves a `.docx` named after the document's title.

*Why:* writers hand texts to editors, publishers and supervisors who work in Word. PDF is for reading; a `.docx` is for editing and for a publisher's template.

## 2. Source: the note as print draws it

The export marks the note and draws it in full exactly as Print does (ADR 0094: lazy blocks run, Mermaid draws light, folded images and callouts open, it waits for everything pending), then reads that rendered note into plain HTML and hands it to the `docx` library's HTML reader (`docx/html`).

*Why:* embeds, folds, kept Python output, output-only blocks (ADR 0106), query results, charts and diagrams behave exactly as in print with no second renderer to keep in step. A Markdown-to-docx converter would have to rebuild every one of them.

What is left out is print's rule (`index.css`, `@media print`): buttons, fields and menus (a button whose words are the note's says so with `data-print="keep"`; tags and citation keys now do, which also brings them back into print), anything `print:hidden`, `hidden` or `sr-only`, icons, and the note's properties (`data-word-skip`).

## 3. Styles

Word's built-in styles, so that a publisher's template restyles them: Heading 1–6, Normal, Quote (block quotes), List Paragraph with Word's numbering (bullets and numbers), Hyperlink, Footnote Text. Nothing is set as direct formatting except code (Courier New) and shading.

Page: A4; US Letter where the browser's region is the United States or Canada (`navigator.language`, `en-US`, `fr-CA`, …). The interface has one English, so the browser's region decides rather than the interface language. Margins are Word's default inch.

## 4. Content

| In the note | In Word |
|---|---|
| Headings, paragraphs, bold, italic, strike-through, highlights, links | The same, links as Word hyperlinks (relative ones made absolute to this server) |
| Lists, nested | Word lists |
| Tasks | Word checkboxes (content controls), ticked as in the note: the same ☐/☒ a reader sees, and they still tick in Word |
| Tables | Word tables with a repeated header row |
| Footnotes | Word footnotes |
| Code | Courier New on a light grey (#F2F2F2) shade |
| Callouts | Paragraphs on the same shade, the title in bold first |
| Images | Embedded; PNG, JPEG and GIF as they are, other formats drawn to PNG |
| Charts, Mermaid, inline SVG, canvases | Drawn to PNG at twice their size on screen; one that can't be drawn (an SVG with HTML in it taints the canvas) leaves its name in brackets |
| Maths | KaTeX's MathML as Word equations (OMML), editable in Word; maths `docx` can't read keeps its text |
| Citation keys (ADR 0133) | `[@key]` as text, the note's own brackets around the key; no bibliography |
| Properties | Left out; `title:` names the document |

*Why the maths needs no `mathml2omml`:* `docx` 9.16's HTML reader turns MathML into OMML itself (it reads `<math>`), so the extra (LGPL) dependency the plan named is not needed. KaTeX's visual HTML is dropped and only its MathML goes in.

## 5. Title

The document's title (its properties' Title and the file name) is the note's `title:` property, else the note's name; a manuscript's is its own title (ADR 0131). The visible heading is what Read mode shows: the note's own H1, or its name. The file name drops `\ / : * ? " < > |` and control characters.

## 6. Loading

`docx` (MIT) is imported only when Export as Word… runs (`print/word.ts`); it stays out of the app's first load. A toast says "Making the Word document…" while it works, and says so if it fails.

## 7. Files

- `web/src/print/printing.ts`: `whileDrawn(root, use)`, print's preparation around any reader.
- `web/src/print/word.ts`: `noteHtml` (the rendered note to HTML) and `wordFile` (the HTML to a `.docx`), lazily loaded.
- `web/src/print/exportWord.ts`: the menu's and the manuscript's entry, title, page size and download.
- `print` strings namespace in every locale (11).

## 8. Manual verification

1. Open a note with headings, a nested list, tasks (one ticked), a table, a footnote, a code block, a callout (one folded), an image, a chart, a Mermaid diagram and inline and display maths. ⋯ › Export as Word…: a `.docx` downloads named after the note.
2. Open it in Word (and LibreOffice): headings are Heading 1/2, the quote is Quote, the footnote is at the foot of its page, the maths is an equation that Word edits, the tasks are checkboxes, code and the callout are shaded, the chart and the diagram are sharp pictures.
3. Give the note `title: Something else`: the file and the document's properties take that title.
4. Apply a template's styles in Word (Design › a style set): headings, quote and body change with it.
5. Set the browser to English (United States): the page is Letter; to English (United Kingdom) or German: A4.
6. Folder ⋯ › Compile as manuscript… › Export as Word: one document, each top-level chapter on a new page.
7. Put `[see @smith2024, p. 12]` in a note: Word shows `[see @smith2024, p. 12]`; print shows the key too now.
