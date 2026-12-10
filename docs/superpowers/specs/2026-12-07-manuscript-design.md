# Compile a folder into one manuscript (W11)

- **Date:** 2026-12-07
- **Item:** W11 of the 1.0.0 gap report, Run 1 workstream WS11
- **ADR:** [0131](../../adr/0131-a-folder-compiles-into-one-manuscript-in-the-browser.md)
- **Builds on:** ADR 0094 (Print or save as PDF in the browser)

## Problem

Authors write a book, a thesis or a long report as one note per chapter in a folder (Longform's way, 201k downloads; Logseq's "longform writing" request, 248 votes). Kumbu² prints one note at a time, so the whole work never comes out as one document.

## Decision in brief

A folder's ⋯ menu gains **Compile as manuscript…**. It opens a window (`/manuscript/:vault/*`) that shows the folder's notes as one document, read as Read mode reads them, with **Print or save as PDF…** in its bar. Word comes later with W10, on the same compiled order (default (D) of the run, approved by Chris).

## What goes in, in what order

1. **A `compile:` list, when the folder has one.** The first note directly in the folder, in name order, whose properties hold a `compile:` list is the folder's *compile note*. Its list names the chapters in order: `[[Chapter one]]`, `Chapter one`, `Part 1/Opening` or `Part 1/Opening.md`, each looked up inside the folder only (a path relative to the folder; a bare name as the note of that name, the shallowest first, then in tree order). The compile note itself is not a chapter unless it lists itself, and its `title:` property, if any, names the manuscript. Names that find no note are listed above the document ("Not found: …"), never printed.
   *Why a note's property and not a setting:* it lives in the Markdown, travels with the vault into Obsidian and to agents, and an agent can reorder a book with one edit. *Why inside the folder only:* the person chose a folder; a list that reached across the vault would print notes they didn't think of.
2. **Otherwise, the tree's order.** Every note below the folder, in the order the tree shows on this device (its Sort menu), a level's folders before its notes, as the tree shows them. A subfolder with notes below it becomes a part: its name as a heading, its notes under it. Attachments are not chapters; a note embeds them where it wants them.
   *Why the tree's order:* what the person sees is what they get; numbered names (`01 Opening`) order a book as Longform's users already do.

At most 200 notes: a larger folder says so and compiles nothing, rather than reading a whole vault into one page. A compile list, which may name a note many times, compiles its first 200 chapters and says the rest is left out (L10-18, the 1.0.0 blue-team run): the bound holds for what is rendered, not only for what is read.

## How it reads

- The manuscript's title (the compile note's `title:` or the folder's name) is its first heading, level 1, alone on the first page.
- Every note's headings are shifted down a level per depth (a top-level chapter's `#` becomes `##`; under a part, `###`), never below level 6: the manuscript's title stays the only level 1. Embedded notes inside a chapter keep their own levels.
- A chapter is headed by its note's name, unless the note begins with a level-1 heading of its own, which then stands for its title (shifted like the rest).
- Properties are left out (the manuscript is the text); comments stay hidden as in Read mode; wiki links show as in Read mode; embeds, tables, charts, diagrams, maths, queries and kept Python output render as in Read mode.
- In print, every top-level chapter and part starts on a new page. A part's chapters follow its heading without one.

*Why new pages:* a manuscript is read as chapters; a report of many short notes still reads as sections. No toggle: one opinionated default (cut before adding).

## Printing

Print or save as PDF… in the window's bar calls the print pipeline of ADR 0094 on the manuscript instead of the pane's note: everything that waits is drawn first, at most 10 s, then the browser's dialog. The manuscript's title stands at the top of every page, the page number at the foot. The browser's own Print, while the window is open, prints the manuscript too.

## Not in scope

Word export (W10), a table of contents, front matter pages (author, date), footnote renumbering across chapters (each chapter keeps its own footnotes).

## Manual verification

1. In a folder with three notes `01 Opening`, `02 Middle`, `03 End` and a subfolder `Appendix` with one note: ⋯ › Compile as manuscript… shows the title page, the subfolder as a part with its note, then the three chapters (folders first, as the tree), each note's `#` heading one level down.
2. Change the tree's Sort to Z to A: the manuscript follows.
3. Add `Index.md` with `compile: ["[[03 End]]", "[[01 Opening]]", "Nope"]` and `title: My Book`: the window shows My Book, End before Opening, no Middle, and "Not found: Nope" above.
4. Print or save as PDF…: one PDF, title page first, each chapter on a new page, "My Book" at the top of every page, page numbers at the foot; images, a Mermaid diagram and a query in a chapter are drawn.
5. On a phone: the menu entry opens the window as a sheet; Print works.
