# Block editors: tables and formulas in an overlay, the note still plain Markdown

Date: 2026-11-29. Status: approved by the maintainer on 2026-11-29, after Claude's UX review (§9), its findings decided with him one by one the same day. Sources: the maintainer's brief of 2026-11-29 (a formula editor with KaTeX and MathLive, the in-place table editor of his prototype, an editor button in Write mode, two new toolbar buttons) and his prototype, the claude.ai artifact "In-Place Table Editor". Target: 0.8.0 (the maintainer, 2026-11-29), built as one frame first and then two editors in parallel (§8). Record: [ADR 0050](../../adr/0050-a-block-editor-writes-back-only-what-changed.md).

## 1. What and why

A table or a formula is easy to read rendered and fiddly to write as Markdown: pipes and dashes, `&` and `\\`, braces in braces. A **block editor** opens one such block of the note in an overlay, edits it there with a tool made for it, and writes it back into the note as Markdown when the user presses Done.

Three rules hold for every block editor:

1. **The note stays plain Markdown.** The editor is a nicer way to write the same text: GFM tables, LaTeX between `$…$` and `$$…$$`, as Obsidian reads them. Nothing else goes into the note: no ids, no comments, no front matter. *Why:* the note is the truth (ADR 0028's Obsidian parity, the sync, Git and Nextcloud copies, agents through `sh`), and a second format would split it.
2. **Opened and closed without a change, the note doesn't change, not by a byte.** Changed, only what changed is written: a cell's row, not the whole table; the formula's LaTeX, not its fences. *Why:* a rewrite that only reformats shows up as a phantom diff in the history, in Git and in Nextcloud, and in the activity as a change nobody made (ADR 0050).
3. **Hand editing stays.** The editors are an offer in Write mode, never the only way: the raw text is always in the textarea, and a block an editor can't read is simply edited by hand.

What exists already: KaTeX renders `$…$` and `$$…$$` in Read mode, loaded only for a note with maths (`web/src/note/math.ts`, `prepareMath.ts`). The editors add to Write mode only; Read mode doesn't change.

## 2. The editor engine, and what that means for the caret

Write mode is a plain `<textarea>` (`web/src/note/MarkdownEditor.tsx`, MOBILE_EDITOR §4), not CodeMirror or ProseMirror. So there are **no in-editor transitions** to build: a formula never turns into a rendered widget inside the text, the caret never has to enter or leave one. The caret is in the raw text, always; the editor is a separate surface over it. That is the cheapest integration there is, and the reason the editors don't touch the editor core.

What the textarea gives us, and the editors use:

- **Where the caret is**: `selectionStart`/`selectionEnd`, and on screen `caretOf()` (`MarkdownEditor.tsx:49`), which the `[[` completion already uses to place its list.
- **Writing as typing**: `apply()` (`web/src/note/textEdit.ts`) replaces a range through `execCommand("insertText")`, so the browser's own Ctrl+Z takes an editor's whole write back in one step, and autosave sees it as any typing.
- **Write follows the click** (workspace spec §3, and the double click into Write of PR #384): a click on a rendered table already puts the caret in its source lines, so the editor's button is ready right away.

The caret's place decides which block is "here" (§3.2). After Done or Cancel the focus goes back to the textarea, the caret at the end of the block (Done) or where it was (Cancel).

## 3. The frame

### 3.1 The overlay

One component, `BlockOverlay` (`web/src/note/blocks/BlockOverlay.tsx`), holds what every block editor shares: the overlay's frame, its title, Done and Cancel, Escape, focus in and back, the dirty check, the write back. An editor plugs in with its body only.

- **The look is the window's.** It uses `WindowFrame`'s presentation (`web/src/windows/WindowFrame.tsx`): the robust frame (firm border, strong shadow, dark backdrop, no close by a click beside it), a centred window from `lg` up, a sheet below. *Why:* an editor holds work that can be lost, which is exactly what the robust frame says (PR #379); and one window look in the app, not a second.
- **It is not a routed window.** No address, no history entry, not `TabbedWindow`. *Why:* it edits the textarea's unsaved text, which an address can't bring back after a reload, and Back leaving an editor mid-table would be a surprise. So `WindowFrame` takes its close as a prop (`onClose`), and the routed windows pass `useCloseWindow()` as now; nothing else of it changes. `TabbedWindow` doesn't fit: an editor has no tabs.
- **Sizes**: the table editor takes the `navigated` size (wide, for columns), the formula editor the `light` size, both with the robust look. `WindowFrame`'s `kind` couples size and look today; the plan splits them (a `size` and a `robust` prop) rather than adding a kind per editor.
- **Foot**: Cancel and **Done** (the accent), Done the default for Ctrl/⌘+Enter. The title names the block: "Table", "Formula".
- **Escape and Cancel**: without a change they close at once. With one, they ask once: "Discard your changes to this table?" with **Discard** and **Keep editing**. *Why:* a table edit can be minutes of work; the question comes only when there is something to lose.
- **Modal**: while it is open the textarea underneath takes no input. A bar "changed elsewhere" can still appear behind it; it never replaces the text (MarkdownEditor's rule), so the range the editor opened stays valid.

### 3.2 Finding the block at the caret

`blockAt(source, caret)` (`web/src/note/blocks/blockAt.ts`) answers the block the caret is in, or null:

```ts
type Block =
  | { kind: "table"; start: number; end: number; prefix: string }
  | { kind: "math-block"; start: number; end: number; prefix: string } // the LaTeX between the fences
  | { kind: "math-inline"; start: number; end: number };               // the LaTeX between the dollars
```

- **Tables** by the rules `blocks.ts` already keeps in step with the Core (`isDelimiterRow`, a header row above it, rows until a blank or non-table line). A block id `^id` on the line after a table is outside the range and stays as it is.
- **Formulas** by the rules the renderer uses, so the editor finds exactly what Read mode shows as maths: `prepareMath`'s fences and its decision which `$` are maths (`costs $5 and $10` is none), and `remarkDisplayParagraph`'s one-line `$$x$$` as a block. The caret anywhere from the opening `$` to the closing one counts. *Why the same code:* an editor that finds maths the renderer doesn't (or misses one it renders) would be the first thing a user trips over.
- **Inside a quote, a callout or a list** a block carries the line prefix all its lines share (`> `, `> > `, indentation); the editor gets the lines without it and the write puts it back on every line. A block whose lines don't share one prefix isn't offered.
- **Not offered**: inside fenced code, a `%% … %%` comment or the front matter (the places nothing renders), and with a selection that reaches outside the block.

It runs on each caret move, after the typing pauses as the live preview does, over the caret's paragraph only, not the note.

### 3.3 The write back

`BlockOverlay` gets from its editor either `null` (nothing changed) or the block's new text. Null closes without touching the textarea. New text: the overlay checks the textarea still holds, in the range, the text it opened (it can't change under a modal, but a check is one comparison), re-adds the prefix, and writes it with `apply()`. One write, one undo step.

### 3.4 The toolbar

Both toolbars get two buttons, **Table** (lucide `Table`) and **Formula** (lucide `Sigma`): the editor toolbar above the text from 1024 px (toolbars spec, PR #384) in its Insert group after Code block, where they stay after the rest of Insert and Blocks have folded into ⋯ (toolbars spec §3, changed 2026-12-02); and the phone's bottom bar (`MarkdownToolbar.tsx`) before Insert template. Each does both jobs:

- **Caret in a block of its kind**: the button is highlighted (`bg-accent/15`, `aria-pressed`) and its label is "Edit table" / "Edit formula". Pressed, the editor opens on that block.
- **Elsewhere**: its label is "Insert table" / "Insert formula", and the editor opens on a new block (§4.3, §5.4); Done inserts it, Cancel inserts nothing.

**Alt+Enter** (⌥+Enter on a Mac, matched by `code`) opens the editor of the block at the caret, and does nothing elsewhere; both buttons' tooltips name it (the maintainer, 2026-11-29). *Why Alt+Enter:* it is the "action on what's under the caret" key that IDEs know, it is free in browsers and in the textarea, and it stays clear of the toolbars spec's Ctrl shortcuts, of Ctrl+E (Read/Write) and of Ctrl+Alt, which is AltGr on Windows and types characters (`€`, `@`) on German layouts. *Why not insert too:* a key that silently adds a table where there is none would surprise; insertion stays a button.

*Why one button per kind and not a chip on the block:* the textarea knows where the caret is, not where a block's corner is on screen, so a floating chip would need a layout pass per keystroke; the bar is already where the hands are on a phone (above the keyboard) and scrolls where buttons don't fit. And the highlight is the "optional editor button": it says an editor is there without being in the way of hand editing.

## 4. The table editor

The maintainer's prototype is the design: the grid, the blue **+ stations** on the boundaries between columns and rows that insert exactly there, **×** to delete, **⋮⋮** to drag a row or column, its own Undo and Redo. What follows is how it meets Markdown, and what it adds or leaves out for that.

**Compact, and plainly not data** (the maintainer, 2026-11-29: the prototype's controls are large on purpose, to show the idea). The cells carry the data at the note's own text size and a tight padding (about 4 × 8 px); the controls sit in a narrow strip above the columns and left of the rows (about 20 px), in `text-dim` on `bg-surface-2`, with small glyphs, the letters and numbers smaller than the cells' text. The + stations stay round but small (about 16 px, with a larger hit area for touch). *Why:* the eye has to tell at once what is the table and what is the tool, and a compact grid shows more of the table in the window.

**The header row set off by colour**, on by default, switched off with a toggle in the editor's bar ("Highlight header"). It is the editor's view only and is remembered in this browser; it never goes into the note (rule 1). *Why on by default:* GFM's header row is the column names, and later ways of looking at a table as data or drawing a chart from it read it as exactly that; showing it as different now teaches what it means.

### 4.1 Reading the table

- The **first row is the header**, shown as such (the prototype's header strip stays for the A, B, C letters and the controls). GFM has exactly one header row, so it can't be deleted or dragged below the body; a body row can't be dragged above it. A table may have no body rows; it always has at least one column.
- **A cell is its Markdown source**, trimmed, with `\|` shown as `|`: `**bold**`, `[[Link]]`, `` `code` `` stay as they are typed, not rendered. *Why:* rendering cells would make the editor a second Markdown editor; the raw text is what the user would type anyway.
- **Alignment per column** from the delimiter row (`---`, `:--`, `:-:`, `--:`), shown and changed with a small control in the header strip (none, left, centre, right). The prototype has none; GFM keeps it in the delimiter row, so the editor must not lose it, and a control to set it costs one button.
- **Ragged rows** (fewer cells than the header) show empty cells. **Cells beyond the header**, which GFM and Obsidian don't show, are kept on a row nobody edits and dropped from a row that is rewritten; the editor says so in its foot when the table has any ("2 cells beyond the header are dropped from rows you change"), with a link button **Add 2 columns for them** that widens the header to the longest row (empty column names), a column operation like any other, undone with the editor's Undo (the maintainer, 2026-11-29).

### 4.2 Writing it back

- **Unchanged rows keep their line, byte for byte**: spacing, padding, leading and trailing pipes. A row model holds its source line and a dirty flag; only dirty rows are written new. The delimiter row is kept unless a column was added, removed, moved or realigned. *Why:* one cell changed, one line in the diff.
- **A rewritten row** takes the header row's style for leading and trailing pipes, one space inside each pipe, and **no padding to align the columns**. *Why no padding:* aligned columns change every row whenever one cell grows past its column, which is the whole-table diff rule 2 forbids.
- **Column operations** (insert, delete, move, align) dirty every row, as they change every row's text anyway.
- **In a cell**, `|` is written as `\|` (also inside code, as GFM needs), and a line break can't exist: Enter moves down (on the last row it adds one, as in the prototype), a pasted line break becomes a space. A `<br>` the user types stays a `<br>`.
- **Nothing changed** (including a change undone in the editor) is null: rows are compared with the text they opened with, not by their dirty flags alone.

### 4.3 A new table

**Insert table** opens the editor on a header with three empty columns and two empty rows. Done inserts it on the line after the caret's (or on the caret's line, when it is empty), with a blank line before and after where the neighbours need one, and the alignment none. Done with every cell still empty inserts nothing.

### 4.4 Keys and touch

Tab and Shift+Tab move to the next and previous cell (Tab on the last cell leaves the grid for Done, it doesn't add a row); Enter moves down; Ctrl/⌘+Z and Ctrl/⌘+Shift+Z undo and redo in the editor outside a cell, the cell's own undo inside it, as in the prototype. The + stations show on hover and on keyboard focus, and always where there is no hover (`hover: none`), as in the prototype; dragging uses pointer events, so it works by touch. Every cell is labelled by its address ("B3"), every control by what it does ("Insert column after B").

### 4.5 The table model, for what comes later

The Markdown side (§4.1, §4.2) lives in `web/src/note/blocks/tableModel.ts`, apart from the grid: the parsed table (header, rows, alignment, each row's source line) and its serialiser, with no React in it. *Why:* viewing a table as data and making a chart from it are planned, and they read the same model; the grid is only its first view. Nothing else is built for them now.

### 4.6 CSV in and out

Added on the maintainer's request on 2026-11-29: tables arrive from spreadsheets and leave for them, and CSV is how. Both live in the table editor's bar, beside Highlight header, so they work on a table being edited and on a new one (Insert table → **From CSV…**).

- **From CSV…** opens a small dialog over the grid: a text area to paste into and **Choose file…** (`.csv`, `.tsv`, `.txt`). A preview of the first rows shows how it will be read. **Replace table** puts it in place of the grid's content, as one step of the editor's Undo; Done writes it as any change. *Why replace and not merge:* where the rows of a CSV would go in an existing table has no one right answer, and Undo makes replacing safe.
- **Reading** (`web/src/note/blocks/csv.ts`, no React, test-first): RFC 4180 quoting (`"a ""b"" c"`, a quoted field over several lines), a UTF-8 byte order mark dropped, CRLF and LF. A chosen file is read as UTF-8 where it is valid UTF-8, else as Windows-1252, which Excel writes where it doesn't write UTF-8. **The delimiter is detected** from the first lines: the one of `;`, `,` and tab that gives the same number of fields on most lines, more than one; the preview names it ("Read as semicolon-separated") with a choice to change it. *Why detect:* Excel in Austria and Germany writes `;`, elsewhere `,`, and a paste from a spreadsheet is tab-separated; nobody should have to know which. The first row becomes the header. Rows with fewer fields are filled with empty cells, rows with more widen the table (no cell is dropped on the way in). A line break inside a field becomes a space, as a pasted one does (§4.2); a `|` is escaped by the model as always.
- **Limits:** at most 1 MiB of text and 10,000 cells, else the dialog says so and imports nothing. *Why:* a note is at most 1 MiB, and a grid of more cells than that is no longer one you edit by hand.
- **To CSV** downloads the table as `<note title> table.csv`: the cells' text as shown in the grid (`\|` as `|`), quoted where needed (a delimiter, a quote, a line break, a leading or trailing space), CRLF line ends, UTF-8 with a byte order mark. **The delimiter** is a choice beside the button (semicolon, comma, tab), semicolon by default, remembered in this browser. *Why the BOM and the semicolon:* Excel reads a CSV without a BOM in the system's legacy code page (umlauts break) and, in this region, splits on `;`; other programs ignore the BOM.
- **Formula injection:** a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return and isn't a plain number is written with a leading `'`, so a spreadsheet shows it as text instead of running it (OWASP's advice for CSV export). *Why:* a note may hold text an agent or a shared vault's member wrote; a plain number like `-5` stays a number.
- **Offline:** From CSV… and To CSV work offline; nothing leaves the browser.
- **From and to the vault** (added on the maintainer's request on 2026-11-30): a CSV can come from the note's vault and go back into it, not only from and to the person's computer. In From CSV…, **From vault…** lists the vault's `.csv` and `.tsv` files, those in the note's folder first, with a filter; a picked one is read as a chosen file is (same encoding rule, same limits) and fills the text area, so the preview and Replace table work as before. Beside To CSV, **Save to vault…** asks for the file's path in the vault, by default `<note title> table.csv` next to the note (`.tsv` when the delimiter is tab), and saves it as an attachment through the upload route (`PUT /api/files`), with the same rows, delimiter and options as To CSV; a `.tsv` is always written tab-separated. A path that is taken asks first: **Replace** overwrites it, and the file's history keeps the old one as a version, as `write` does for data files (ADR 0061). A refusal (the vault read-only, a member without write access, the quota) shows the server's sentence, which names what is missing. *Why the upload route and not a new one:* it already checks the format, the size and the caller's right to write, and records the version; the editor adds nothing the server would have to trust. *Why the vault, not any vault:* the table belongs to the note; another vault is a copy away. Save to vault… needs a connection, as an upload does; offline, From vault… reads the device's copy of the vault.
- **Pasting a table in Write mode** (added on the maintainer's request on 2026-11-30): rows pasted from a spreadsheet become a Markdown table at once, read with the same parser (tab-separated), written as Insert table writes a new one: on lines of its own, a blank line to a neighbour with text, raw cell values, a `|` escaped. A paste counts as a spreadsheet's when the clipboard also carries an HTML `<table>` (Excel, Google Sheets, LibreOffice and Numbers all put one there) and its text is two rows or more of the same number of cells, two or more. CSV text without that (from a text editor, say) is pasted as text, as before, and a hint below the text offers **make it a table**; after a table paste the hint offers **paste as text**. Either is one step of Undo, and Ctrl+Z takes the paste back as one step too. The hint goes at the next key. Ctrl+Shift+V pastes as text without asking. Nothing is converted in front matter, fenced code, a quote or a table, or past the import's limits. *Why convert only a spreadsheet's paste:* that clipboard says itself that it holds a table; plain text with commas or tabs on every line may as well be code or prose, and a paste must never ruin text, so there the person decides with one click.

### 4.7 Formats per column

Added on the maintainer's request on 2026-11-29 (ADR 0052). A table here is not a freeform spreadsheet: **one table is one kind of thing, each row one record of it, each column one field**. So a format belongs to a column, never to a cell.

- **Where it lives:** in the table's **settings comment**, an HTML comment directly above the header row (in the table's prefix: quote markers, indentation) that opens with `<!-- kumbu:table`, holds YAML and closes with `-->` on a line of its own:

  ```markdown
  <!-- kumbu:table
  formats:
    Weight: number:2
    Price: currency:EUR
    Discount: percent:1
    Bought: date
  -->
  | Item | Weight | Price | Discount | Bought |
  |---|--:|--:|--:|---|
  | Tea | 0.25 | 3.5 | 0.1 | 2026-11-29 |
  ```

  `formats` maps a column's name (its header cell, trimmed) to its format; a column not named there is `text`. The same comment carries the table's formulas and summaries ([table formulas](2026-11-29-table-formulas-design.md), ADR 0053), with the keys Obsidian's bases use. *Why a comment:* GitHub, Obsidian, Pandoc and every CommonMark renderer hide it, it travels with the table when the lines are copied, and the note stays plain Markdown (rule 1). Front matter would separate the settings from their table and break on two tables; a `%% … %%` comment shows as text outside Obsidian; Pandoc's `{…}` attributes aren't GFM. *Why YAML:* formulas hold quotes and colons, which a one-line attribute can't carry without escapes, and a base's `formulas:` and `summaries:` read the same way. *Why by name:* formulas refer to columns by name, as a base refers to properties; one way of naming a column for all three. Renaming a column in the editor renames its keys and the references to it; a column without a name, or with the name of another, can't have a format or a formula (the control says why).
- **The cells hold raw values** (the maintainer, 2026-11-29): a number with a dot as the decimal mark and no grouping (`1234.5`, `-0.75`), a percent as its fraction (`0.1` is 10 %; the maintainer, 2026-11-29), a date as ISO 8601 (`2026-11-29`). *Why:* raw values read the same in every locale and are what viewing a table as data, a chart and formulas compute with; a formatted text (`1.234,50 €`) would have to be parsed back by guessing its locale. *Why the fraction for percent:* a formula multiplies by it as it is, as spreadsheets store it. The cost: outside Kumbu² the table shows the raw values.
- **The formats:** `text` (as before); `number[:d]` with `d` decimals (0 to 6; without, as many as the value has); `currency:XXX[:d]` with an ISO 4217 code (three capital letters) and the currency's own decimals unless `d` is given; `percent[:d]`; `date`. An unknown format or a malformed entry is shown as `text` and kept as it was written. *Why so few:* these are the ones a table of records needs; a time, a duration or a boolean can join later.
- **Shown formatted** in Read mode and in the presentation (the reader page of a shared link, which imports nothing of the app, shows the raw values for now): in the browser's language (`de-AT` shows `€ 1.234,50`, `en-GB` `€1,234.50`), with `Intl.NumberFormat` and `Intl.DateTimeFormat` (medium date). The header row is never formatted. A cell that isn't a raw value of its column's format (empty aside) is shown as written. *Why the browser's language and not the app's English:* numbers and dates are read in the reader's own conventions, while the UI's words stay English.
- **In the editor:** each column's strip gets a format control beside the alignment control, its glyph the format (`T`, `#`, the currency's sign, `%`, a calendar), opening a small menu: Text, Number, Currency (with the code, `EUR` first), Percent, Date, and the decimals where they apply. The cells keep showing and taking the raw value (they are its source); a cell that isn't a raw value of its column's format is underlined dotted, its title saying what the column expects ("Not a number: write 1234.5"). Choosing a number, currency or percent format sets the column's alignment to right where it was none, in the same step of Undo. Format changes are steps of the editor's Undo like any other.
- **Writing it back:** the comment's lines are lines of the block (`blockAt` takes the comment into the table's block when it ends on the line directly above the header, in the same prefix). It is **untouched unless a setting changes** (rule 2: no phantom diff); then it is written new: `formats`, `formulas` and `summaries` in that order, each column's entry in the columns' order, keys the YAML would misread quoted, everything else it held kept as it was. A table without settings left loses the comment, unless it holds other keys. *Why keep unknown keys:* the comment is the table's settings, which later features extend; an older editor must not drop what a newer one wrote.
- **CSV:** From CSV… replaces the table, its settings with it (nothing is guessed; other keys are kept). To CSV writes the raw values; with the semicolon as delimiter, the decimal mark of every number is a comma (`1234,5`), in a column with a format or without one, as Excel reads it in this region. *Why:* Excel with `;` reads `3.5` as a date, and LibreOffice as text. *Why every column* (the maintainer, 2026-11-30, after the hand test summed `7.5` of a column without a format as text, 19 instead of 26.5): whoever chooses `;` writes for a spreadsheet of this region, and the usual logic there is one decimal mark for the whole file; a raw number is a number in any column. Dates (`2026-11-29`) and text such as `2.0.1` or `12 €` aren't raw numbers and stay as they are.
- **Robustness:** the comment is read only in its exact form (`<!-- kumbu:table` on its first line, `-->` alone on its last, at most 64 KiB, its YAML the subset the editor writes: top-level keys, each holding indented `name: value` lines, a name plain or quoted, comment and blank lines between); anything else is an ordinary comment, left alone, and shown as Kumbu² shows raw HTML. *Why a subset and no YAML library:* the front matter is read the same way (`properties.ts`), nothing in it is ever resolved, and the read view stays without the library's weight. Currency codes are checked against `/^[A-Z]{3}$/` and `Intl` itself; a code `Intl` refuses falls back to the number.

### 4.8 Not in this editor

No sorting, no formulas in cells, no merged cells, no paste of a spreadsheet's range straight into several cells (From CSV… takes a pasted range), no rendered cells. *Why:* each is its own decision about what a Markdown table is for; the first editor makes tables pleasant to write, it isn't a spreadsheet. 

## 5. The formula editor

### 5.1 MathLive, loaded when needed

The visual editor is **MathLive** (`<math-field>`, MIT): a cursor that walks through numerators, exponents and matrix cells, 800-odd LaTeX commands, a virtual maths keyboard for phones, screen-reader support, LaTeX in and out. *Why not our own:* a caret in a formula tree is the hard part, and it exists.

- **Loaded on first use only**: `import("mathlive")` when a formula editor first opens, as `math.ts` keeps KaTeX out of the first load. Its chunk and fonts land under `/assets`, so the app shell's worker keeps them (`web/sw/shell.ts`, `precache`) and the editor works offline. The plan measures what that adds to the kept files and says so.
- **Nothing from elsewhere**: its fonts served from our build (`MathfieldElement.fontsDirectory`), its sounds off (`soundsDirectory = null`), no CDN. *Why:* the app loads nothing from other sites (README, "Kumbu² shows nothing from other sites"), and the CSP stays as it is.
- The notes keep rendering with KaTeX; MathLive draws only inside the editor.

### 5.2 The LaTeX text is the truth

The formula editor has two inputs over one value: the **`<math-field>`** and, below it, the **LaTeX as text** (a monospace textarea, open in the block overlay, behind a "LaTeX" toggle in the popover). The text is what gets written.

- It opens with the block's LaTeX **verbatim**, and the math-field is loaded from it. MathLive normalising it on load (`\frac12` read back as `\frac{1}{2}`) changes nothing: only a user's input in the field writes the field's LaTeX into the text.
- Typing in the text sets the field from it; editing in the field sets the text from the field.
- On Done: the text unchanged is null; otherwise the text is written. *Why this way round:* it settles the round trip without comparing two LaTeX dialects. A formula opened and closed is never rewritten; a formula edited by hand in the text is written exactly as typed.
- What MathLive can't read (an Obsidian macro, `tikz-cd`) shows as MathLive shows it, and stays editable as text. Opening it never changes it.

### 5.3 Inline and block

- **`$$…$$`** opens the overlay: the math-field large, the LaTeX text below it, the virtual keyboard on demand.
- **`$…$`** opens a **popover** at the formula, placed by `caretOf()` below the caret's line (above it where there is no room): the math-field, the LaTeX toggle, Done. Enter is Done, Escape cancels without asking (a popover's work is a few keystrokes). *Why not the overlay:* a full window for `x²` in the middle of a sentence takes the sentence away. Below `sm` the popover is a short sheet at the bottom, the textarea let go so the system keyboard goes down and MathLive's comes up.
- Only the LaTeX between the dollars or fences is replaced; the dollars, the fences, any text after an opening `$$` and the newlines around the LaTeX stay as they are.

### 5.4 A new formula

**Insert formula** decides by the caret: on an empty line, a block (`$$` on its own line, the LaTeX, `$$`), in the overlay; within text, an inline formula, in the popover. A selection becomes the starting LaTeX, as Bold wraps a selection. Done with an empty formula inserts nothing; an existing formula emptied is written empty, as the user asked.

## 6. Security and robustness

- The editors produce text the user could have typed; the note's text goes through the same save, the same size limits and the same server-side handling as any typing. There is no new endpoint and no new trust.
- MathLive renders in its own shadow DOM; links in LaTeX (`\href`, `\url`), where it supports them, are not followed from the editor, as KaTeX's `trust` stays off in the notes.
- A malformed table or formula is never "repaired" behind the user's back: the editor either reads the block as §3.2 and §4.1 say, or isn't offered.

## 7. Tests

Written first, Vitest, in `web/src/note/blocks/`:

- **The round trip, as a property**: for every table and formula in a set of cases (`blocks.cases.json`'s tables, the `prepareMath` cases, plus padded, unpadded, pipe-less, escaped, ragged, prefixed in quotes, callouts and lists, CRLF lines), open and Done without a change gives null, and the note is byte-identical.
- **One change, one line**: a cell edited changes only its row's line; a column inserted changes every row and the delimiter row and nothing outside the table; a block id after the table is untouched.
- **`blockAt` agrees with the renderer**: for each `prepareMath` case, maths found by `blockAt` exactly where `remarkMath` finds it; nothing inside code, comments, front matter.
- **The formula's text is the truth**: loading a non-normal LaTeX into the field and Done gives null; field input writes the field's LaTeX; text input writes the text verbatim.
- **The overlay**: Escape without a change closes, with one asks; Done writes one undo step (`apply`); focus returns to the textarea.
- **The toolbar**: labels and `aria-pressed` follow the caret; Insert with a selection wraps it.

A Playwright run in `e2e/shell` covers the two editors once on a phone viewport and once on a desktop one (opening, one edit, Done, the note's text).

## 8. Building it: one frame, then two tracks

1. **The frame** (one pull request, first): `WindowFrame`'s `onClose`, size and robustness props; `BlockOverlay` with the dirty check, Discard question and write back; `blockAt` with its tests; the two toolbar buttons wired to a stub editor that only shows the block's text. Once merged, the contract the editors build on is fixed: `({ text, onChange(next: string | null) })`, the overlay owning Done and Cancel.
2. **The table editor** and 3. **the formula editor**, each its own pull request on top of the frame, in parallel: they share nothing but the frame. The table editor ports the prototype's grid into React and Tailwind on the theme's tokens (no Figtree: the app's fonts), with §4's Markdown model test-first; the formula editor brings in MathLive, the overlay body and the popover.

A UX hand test closes each, on the phone and the laptop, added to the version's test list.

## 9. UX review (Claude, 2026-11-29), decided with the maintainer the same day

1. **One button per kind, highlighted when the caret is in a block (§3.4)**, instead of a chip on the block: as specified. *Why:* a chip would need its own layout pass and covers text.
2. **Read mode stays without editors:** as specified. *Why:* Read mode reads; a double click or Ctrl+E brings the caret to the block in one step, Alt+Enter opens it.
3. **The Discard question only with changes (§3.1);** the inline popover never asks: as specified.
4. **An alignment control per column in the header strip (§4.1)**, which the prototype lacks: added. *Why:* the delimiter row carries the alignment, and an editor without a control would lose it silently.
5. **A shortcut to edit:** the maintainer wanted one; Alt+Enter (§3.4), the key chosen by Claude.
6. **The inline popover is a bottom sheet on phones (§5.3)**, so MathLive's keyboard has room: as specified.
7. **Cells beyond the header are dropped from a rewritten row, with a note in the foot (§4.1)**, and the maintainer added the link button that turns them into columns.
8. **The header highlight is a per-browser view setting (§4), on by default**, not a property of the table, since a per-table switch would have to live in the note. The switch is for the rare table without real column names (a layout table, a grid), written in GFM with an empty header row.
9. **Tab on the last cell goes to Done and adds no row (§4.4);** Enter on the last row adds one: as specified, not as spreadsheets do. *Why:* in a window with buttons, Tab never surprises.
