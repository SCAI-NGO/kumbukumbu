# Queries in the web app: UX decisions

Date: 2026-11-29. Status: decided by Chris for 0.8.0, in a UX session on claude.ai that worked through the requirements brief of the same day block by block, with a clickable canvas per block. The brief's facts (what a query is, what the engine gives, the constraints, and the check of X1 against the code) are Appendix A; Chris's decisions below replace its own proposals and open questions, and win wherever the two differ. §0 adds what a check of these decisions against the code found. The plan is `docs/superpowers/plans/2026-11-29-queries-ui.md`; X1 is [ADR 0053](../../adr/0053-a-query-runs-where-its-vaults-data-is.md), semantic text [ADR 0054](../../adr/0054-any-text-property-can-be-semantic.md).

Canvas (all boards are clickable prototypes; each block has a laptop board, a phone board and a component board): https://claude.ai/artifact/4qd4wywuX9dn9LZwKj4JaV

| Block | Boards |
|---|---|
| 5.1 Base block in Read mode | `Main`, `Phone`, `BaseBlock` |
| 5.2 Query note's view | `QueryLaptop`, `QueryPhone`, `QueryNote` |
| 5.3 Embedded queries | `EmbedLaptop`, `EmbedPhone`, `EmbedNote` |
| 5.4 Results views (sort, groups, summaries) | `ResultsLaptop`, `ResultsPhone`, `ResultsNote` |
| 5.5 Creating and editing (dialog) | `EditorLaptop`, `EditorPhone`, `QueryEditor` |
| 5.6 Editing values in the table | `EditLaptop`, `EditPhone`, `EditNote` |
| 5.8 Property types | `PropsLaptop`, `PropsPhone`, `PropsOverview`, `PropsNote` |
| 5.9 Meaning | `MeaningLaptop`, `MeaningPhone`, `MeaningNote` |

5.7 has no board (a list and two icons). The mock's look follows the app: dark theme, orange accent, IBM Plex Sans/Mono, the embed card with the gold left edge, the properties box. Mock data is neutral and invented. UI text is British English.

The one block component (`BaseBlock`) is used everywhere: in a note, in a query note, in an embed, in the editor's preview and in the settings overview. That is a design decision too: **one table, one behaviour, everywhere**.

## 0. Notes from the check against the code (2026-11-29)

1. **G8's command.** The agents' command is `query execute <query> [--view V] [--param name=value]...`, not `query run … month=12`. "Copy as command" copies that form: `query execute "Queries/Due in a month" --param month=12 --param owner=ravi`. *Why:* the copied line must run as it is; a second spelling of the command would be one more thing for agents to learn.
2. **Semantic text widens ADR 0035.** Today exactly `summary` and `description` are embedded, in every vault, and `meaning:` accepts only those two. "Semantic text" (5.8) makes any text property embeddable, flagged in Kumbu²'s own configuration while `types.json` keeps `text`. That is [ADR 0054](../../adr/0054-any-text-property-can-be-semantic.md), which supersedes 0035's decision 1; `summary` and `description` stay semantic by default, so nothing changes for vaults that never set the flag, and `meaning.property` accepts every semantic property of the vault.
3. **X1 needs the copy to carry what the server reads.** As Appendix A §6a says: the device's copy has no `.obsidian/types.json` (dot paths are ignored, `packages/eidolon-core/src/engine/paths.ts:63`) and no real `ctime`/`mtime` (`packages/eidolon-core/src/store/vault.ts:477`). Both must be built before the tab's results equal the server's; until then the router sends a query to the server whenever it is online. The version list's new fields are additive, so the Obsidian plugin's vendored copy keeps working and moves when it next updates.
4. **The Worker and the sealed copy.** "The vault index lives elsewhere": it lives in the page, beside the copy that is unsealed there already, and the query Worker receives the vault's files once per Worker and their changes after that. *Why:* the mirror key never needs to enter a Worker, and a terminated Worker costs one transfer, not a re-read of the store.
5. **The shell's type setter** (T7, "Code's call"): `query properties set <property> <type> [path]`, beside `query properties [path]`, which already reads them. *Why:* one command family for properties, found where the agent already looks.
6. **The meaning thresholds** (M8, "Code's call"): "only fairly close" is `min: 0.45`, "only very close" `min: 0.6`, as the mock has them, measured against real vaults before the release and changed in the editor only (the YAML holds the number).

## 0a. Accessible by design

Chris's aim (2026-11-29): a better Bases than Obsidian's, and above all one that is accessible. So accessibility is an acceptance criterion of every block, not a pass at the end. *Why:* Obsidian's Bases are hard to use without a mouse and a screen; a second brain is for everyone who thinks, and the decisions above (sentences instead of raw filters, plain-text cells, honest counts) already point that way.

- **Every action has a keyboard path.** Header sort, view tabs, group collapse, the ⋯ menus, error cells, Show all, editable cells and the editor dialog's sentences work with Tab, Enter, Space, the arrow keys and Esc; a long press or right-click has a menu key equivalent. New shortcuts go into `web/src/shortcuts/registry.ts`.
- **Real semantics.** The block is a `table` with `caption` (the view's name and count), `th scope`, `aria-sort` on sorted headers (R1), group header rows as row headers with `aria-expanded`; view tabs are a `tablist`; the form's fields have labels, their descriptions `aria-describedby`, their errors `aria-invalid` and the message linked.
- **Announced, not only shown.** One polite live region per block says "Running…", "12 rows", "10 of 12", "No rows match" and a whole-call failure; a run that only changes cells doesn't repeat the count. An error cell's message is in its accessible name. The 300 ms delay before the spinner (F6) holds for the announcement too.
- **Focus is managed.** A re-run keeps focus where it was (the header, the cell); the editor dialog traps focus and gives it back to what opened it; E3's **Add month** focuses the new property; tapping a warning in Read moves the caret in Write (F7) and says so.
- **Not by colour alone.** Errors carry ⚠ and a word, mismatches a text marker, the meaning bar its number in the accessible name (M1), dimmed states a text ("As of 20:05", "No longer matches").
- **Checked by tests.** Each UI task names its keyboard and screen-reader behaviour in its tests (Testing Library by role and name), and the hand-test list of 0.8.0 gets a screen-reader pass (Orca on KDE, VoiceOver on a phone).

## 0b. What the oracle answered (2026-11-29)

Obsidian 1.15.1, driven over CDP (Kumbu² note `/SWE/Kumbu/0.8.0/Obsidian oracle/runs/2026-11-29 Bases summaries, groups, views.md`). Where it differs from the assumptions in 5.4 and R3, this section wins.

1. **`groupBy`'s YAML** is `groupBy: { property: status, direction: ASC }`, one property, `ASC` or `DESC`. The group without a value comes last in both directions, as assumed.
2. **`limit` counts rows, and it cuts before grouping.** The view's rows are sorted, cut to the limit, and then grouped, so a group can vanish entirely behind the limit. *Changed from* the assumption that sorting by the grouped column orders the groups only: groups are ordered by their value; within a group, rows keep the view's sort.
3. **Summaries: one row per group and one for the table.** Obsidian puts a group's summary right under its heading, above its rows; the app keeps it under the group's rows, as 5.4 says (rows, then what they add up to; a choice of the UI, the values are the same). The table's summary covers the rows the view's `limit` keeps, as in Obsidian, never the screen's own cut (F5's 50 rows, Show all): so the engine works out the summarised columns of every row the view keeps, even those whose cells it doesn't send.
4. **The built-ins are formulas over `values`**, and the YAML names them: a view's `summaries:` maps a column to a name (`price: Sum`); a custom one is a top-level `summaries:` beside `formulas:`, a name and its formula (`Count: values.length`). The built-ins: `Average` `values.mean().round(2)`, `Empty` `values.filter(value.isType("null")).length`, `Filled` `values.filter(!value.isType("null")).length`, `Max` `values.max()`, `Median` `values.median()`, `Min` `values.min()`, `Range` `values.max() - values.min()`, `Stddev` `values.stddev().round(2)` (population), `Sum` `values.sum().round(2)`, `Unique` `values.unique().length`, `Checked` `values.filter(value == true).length`, `Unchecked` `values.filter(value == false).length`. Offered by type: numbers all but Checked and Unchecked; checkboxes Checked, Unchecked, Empty, Filled, Unique; text Empty, Filled, Unique. The list methods `mean`, `median`, `stddev`, `sum`, `max` and `min` join the language, so custom summaries work as in Obsidian.
5. **Empties and errors.** `sum`, `median`, `min`, `max` and `stddev` take only the numbers, so empties, texts and errors are left out, as 5.4 wants. **`mean` in Obsidian divides by every value** (Average 10 over 10, 20, 0, 30, an empty and a text, where the numbers' mean is 15): plainly a bug, so Kumbu²'s `mean` divides by the numbers it adds (`source: kumbu`, [ADR 0041](../../adr/0041-kumbu-doesnt-copy-obsidians-bugs.md)). An error is a value in `values`: Empty, Filled and Unique count it, as Obsidian does. A summary's `skipped` counts the values that are neither empty nor taken (an error, a text in a number column), so "Average 15 · 2 skipped"; empties stay unmentioned. A summary with nothing to take is empty, as Obsidian shows "Empty".
6. **View types in 1.15.1: Table, Cards, List and Kanban.** No Map in Obsidian's own set. Cards, List, Kanban and any other type run as a table with the warning `view-type` (Kanban: later, like List). The table's own presentational option (`rowHeight`) is ignored without a warning; the options of other types go with their type's warning; a key no view type has warns `view-option`.

---

## Scope of 0.8.0 at a glance

**In 0.8.0:** table view; `groupBy`; summaries; sorting by header (per device, with save); the visual query editor (dialog) with YAML as the source of truth; editing values in cells; parameter forms; embeds with argument binding; the properties overview; semantic text; meaning in the UI.

**In 1.0.0:** cards view (with cover images and a thumbnail pipeline).

**Later:** list view, column widths and display names, dragging/reordering columns, a quick filter on screen, virtualised rows, a sticky parameter bar, per-embed argument overrides, a Me tab for queries, YAML completion in Write (comes with the new editor).

**Never:** map view (needs tiles from other sites).

---

## Cross-cutting

**X1 · Where a query runs.** It runs where the data is. A vault kept on the device: the tab runs it (in a Worker), online and offline alike, so offline is not a special case. A vault not on the device (discreet vaults included): the server runs it. `meaning:` always needs the server.
- **Stop** exists on both paths: the server cancels between rows, the tab terminates the Worker (`terminate()`).
- The query Worker is **disposable**: the vault index lives elsewhere (another worker, main thread or IndexedDB), so a Stop doesn't cost a rebuild.
- If the device's copy lags behind sync, the header shows a quiet "as of 20:05", only then. Being checked whether this happens in practice; fallback to the server is an option.

**X2 · `total`.** The engine returns the row count before `limit` (after filter and sort). It's free: both engines filter and sort the whole list and cut at the end. Consequence: cells of cut rows are never computed, so "Show more" re-runs the query with a larger limit, it doesn't page.

---

## 5.1 · A base block in Read mode

- **F1 · Chrome.** One slim header: view name (tabs for several views, a select from 4 on; a single view is a plain label), row count ("12 rows", "10 of 12", "11 rows · 5 groups"), a warnings badge ("1 warning", expands in place), and ⋯. The ⋯ menu: Refresh, Show code, Make into query (blocks in non-query notes), Copy as command (query notes, see G8), Copy as Markdown table, Copy as CSV. No separate refresh button.
- **F2 · Cells by type.** link and file as wikilinks; list as chips, "+n" after three; checkbox as ✓ / – (not a checkbox, unless the cell is editable, see V3); number right-aligned, tabular figures, locale format; date in the locale format, raw value on tap/tooltip; duration in words; null as an empty cell; object as `{…}`, expands on tap; regex as code; text always plain text, never Markdown or HTML.
- **F3 · Error cells.** ⚠ plus "Error" in the cell; the message opens on **tap** in a row right under it (no hover on phones). Only that cell is affected.
- **F4 · Scroll and sticky.** The page scrolls vertically, the block only sideways (no scroll trap on phones). The header sticks to the page via a synchronised clone (CSS sticky inside `overflow-x` doesn't stick to the page). The first column is sticky, width-capped with an ellipsis. Shadows at the scroll edges.
- **F5 · Long results in a block.** 50 rows, then "Show all N" (re-runs, see X2).
- **F6 · States.** Running: the old result stays, dimmed; spinner and Stop only after ~300 ms. Empty: "No rows match." Whole-call failure: a card in place with code, message and, for `syntax`, the position plus "Show code". `too-large`: "This query does more work than Kumbu² allows. Narrow its filters. A limit doesn't help: every note is still checked and sorted first." (a limit doesn't reduce the work, see X2). Offline + meaning: "Needs a connection".
- **F7 · Write mode.** Write is a plain text editor, so the block is plain YAML there, nothing else. The result shows in the Read pane (live in the split on a laptop, after Done on a phone). Warnings and syntax errors sit in the Read pane's block with their position; tapping one puts the cursor there in Write.
- **F8 · Row tap.** Opens the note or file; long-press / right-click gives the note's ⋯ menu.
- **F9 · View `limit` vs "Show all".** Show "10 of 12" honestly, and offer "Show all 12" for this screen only (re-run with a larger limit; nothing is written to YAML).

## 5.2 · The query note's view

- **G1 · Properties box and indicator.** In Read mode the properties box hides `type` and `params`. Instead, the window bar shows an indicator **"Query · 5 parameters"**; tapping it opens the parameter schema in a readable form (name, type, required/default, options, description) with "Edit in Write". On phones it's a "Query" chip in the app bar. With Q5 it also shows "Used in N notes".
- **G2 · Where the form goes.** Directly **above the first base block**, not at the top of the note: prose (what it does), form (what you give it), block (what comes out). One form drives all blocks of the note. Fields flow in a row and wrap; no side column, no collapsing.
- **G3 · When it runs.** On every change, no Run button. Selects, switches and dates at once; text and numbers debounced ~300 ms; Enter at once. A new run cancels the previous one.
- **G4 · Missing required parameter.** No error state: "Fill in `month` to see results." in the block, the field highlighted; view tabs stay.
- **G5 · URL.** `?month=12&owner=ravi`. The URL is the truth; defaults are not written into it; no parameters in the URL means defaults (not last-used values). `replaceState` while typing, `pushState` on commit (blur, selection), so Back doesn't undo keystrokes. An invalid value from a link stays in its field with its message and the query doesn't run ("Fix `month` to see results."). An unknown parameter from a link is ignored with a quiet note ("Ignored from the link: colour=blue"), not an `unknown-param` failure: a link is not code.
- **G6 · Widgets.** number → number field (numeric keypad on phones); `options` with ≤ 4 short values → segmented control, else a select; checkbox → a switch (deliberately not the task checkbox); date/datetime → native pickers; multitext → chip input (Enter adds, Backspace removes), with `options` a multi-select of chips. The label is the parameter's name as written; `description` is helper text under it; required fields say "Required" (no asterisk).
- **G7 · Validation.** The engine's own validation (from `eidolon-core`), so messages match. Shown on blur, not while typing. An invalid field doesn't run; the last result stays, dimmed.
- **G8 · "Copy as command".** In a query note the block's ⋯ copies the agents' command for this call (§0 item 1: `query execute "Queries/Due in a month" --param month=12 --param owner=ravi`).
- **G9 · Sticky parameter bar.** Not in 0.8.0.
- **G10 · `min` / `max` for number parameters.** New in the schema; both engines check it as `param-value`; the form uses it for the range ("the query allows 1 to 12").

## 5.3 · Embedded queries

- **E1 · What an embed shows.** Results only; the prose stays in the query note. The app's embed card (gold edge) with "↳ Due in a month" as the link label, then the block without a frame of its own (headers merge, no double frame).
- **E2 · Argument line.** Under the label: each parameter with value **and source**: "`month` 12 · this note · `status` active · default". Optional parameters without a value are left out. Tapping a "this note" value jumps to and highlights that property in the note's properties box.
- **E3 · Missing required parameter.** "Needs `month`: add it to this note's properties." with **Add month**, which creates the property empty and focuses it. Uses **"Add frontmatter"** (#399) for notes that have none yet. Works offline through the copy.
- **E4 · Wrong value / name clash.** Binding is by name (Obsidian's `this`), so a note's own unrelated property can become an argument. The message names the source: "`status` is 'draft' here, from this note's own properties; the query allows active, waiting, paused, done." with "Edit status". Per-embed overrides: later.
- **E5 · Pinned view.** `![[Due in a month#By owner]]` shows only that view, as a label, no tabs.
- **E6 · A base block written straight into a note.** It is exactly the block from 5.1; `this` is the note itself; no label, no argument line.
- **E7 · Second level.** A query inside an embedded note stays a link, shown as a compact card "Due in a month · query · Open", not a bare wikilink.
- **E8 · Several queries in a note.** Run only when they scroll into view.
- **E9 · Debounce on properties.** Typing in the properties box re-runs embeds that read that property, debounced like the form (~300 ms). Saving the note is unchanged (existing version tokens).

## 5.4 · Results views

- **R1 · Sorting by header.** Per device, remembered per note and view. Click: ascending → descending → back to the query's sort. Always visible: "Sorted by `due` ↓ · this device only" with **Reset** and **Save to query**. Empty values last, then errors (the engine's rule). `aria-sort` on headers.
- **R2 · Save to query.** Writes the view's `sort:` into the YAML; only for people who may write the note. In an embed the button names the note: "Save to Due in a month".
- **R3 · Honest about unsupported Obsidian features.** Unsupported view types become `query check` warnings shown in the badge (F1): "Cards view arrives in Kumbu² 1.0; shown as a table until then." The table still runs. New warning code(s) in both engines.
- **R4 · Columns.** Auto widths, ellipsis, first column capped. No resizing, reordering or display names in 0.8.0.
- **R5 · Views.** Table in 0.8.0; **cards in 1.0.0**; list later; map never.
- **R6 · Large results in a query note.** No virtualisation in 0.8.0; "Show 200 more" in steps (re-run, see X2).
- **R7 · Quick filter on screen.** Not in 0.8.0: parameters are the dynamic filter.

**`groupBy` (in 0.8.0, engine and UI).**
- A group header row per group: the property name, the value, the count; tap to collapse. Collapse state per device, no notice line.
- Groups ordered by value (ASC unless the YAML says otherwise), "No value" last. Rows are sorted within groups; sorting by the grouped column reorders the groups only.
- The header count says "11 rows · 5 groups". `limit` and the 50-row cap count **rows**, not groups.
- The group header row sticks to the left when scrolling sideways, like the name column.

**Summaries (in 0.8.0, engine and UI).**
- A summary row under the table; with groups, one under each group's rows plus "All rows" at the end. A collapsed group takes its summary into its header row, in the summarised columns' cells (decided 2026-11-29: the rows go out of sight, what they add up to stays, so collapsing groups gives a compact overview of the groups' figures).
- Built-ins as in Obsidian (Average, Sum, Min, Max, Checked, Unique, Filled, …) and custom summary formulas.
- **Empty values don't count** (0 and no value are different values). **Error values are left out and shown** ("Average 41.5 · 1 skipped"); left-out empties are not mentioned.
- **One summary per column**, as Obsidian's format (a map column → function) allows. The editor never lets two summaries share a column (see 5.5).
- Adding a summary from the UI goes through the editor dialog (5.5), not a right-click.

## 5.5 · Creating and editing a query

- **C1 · A visual editor in 0.8.0.** A dialog **"Edit query"** that writes pure Bases YAML; the YAML stays the source of truth. What the dialog can't express (formulas, deep nesting, custom expressions) shows as a grey **"Expression · Edit in Write"** row and is never touched or lost.
- **C2 · Sentences, not a form.** "Show notes that match **all of these**: where **status** **is** **active**, and **due** **is in month** **ask when run**." Sections: Find, Columns, Order (sort, group), Sum up, Limit. A live preview with Result and **YAML** tabs (the YAML tab shows exactly what Save writes); "Try with" fields for asked parameters. On phones: a full-screen sheet with "Preview · N rows".
- **C3 · Operators by type.** The property picker comes from `query properties` ("status · text · 34 notes"). Text: is, is not, is empty. Link: is, is empty. Date: is in month, is before, is after (date picker). List: contains. Checkbox: is checked, is not checked. Semantic text: is about (see M7). Sort directions in words: earliest/latest first, smallest/largest first, A to Z.
- **C4 · "Ask when run".** A condition's value comes from **a value** or **ask when run**. Ask creates the parameter in `params:` (type from the property; `month` gets `min: 1`, `max: 12`), and the note gets `type: query`. Only two sources: "from the note that shows it" is the same thing (`this.x`; an embedding note's property of the same name answers), so the dialog says so in one line instead of offering a third choice.
- **C5 · Good defaults.** "New query" starts with two switches instead of two raw filters: **Notes only** (on, `file.ext == "md"`) and **Include archive** (off, `!file.inFolder("_archive")`).
- **C6 · Entry points.** "New query" in the existing new-menus opens the dialog; "Edit query…" in the block's ⋯ and in the query indicator (G1); "Query block" in the Write toolbar (top) inserts a skeleton and opens the dialog; "Make a query from this search" in the search sheet.
- **C7 · YAML for advanced users.** Write as it is; warnings in the Read pane (F7). Completion comes with the new editor, not in 0.8.0.
- **C8 · Surgical writes.** The dialog must not re-serialise the YAML: use a document-preserving parser (e.g. the `yaml` package's Document API in TS) and change only the nodes that were touched, so comments and formatting survive.
- **C9 · "Convert to note" for `.base`.** Creates a query note: the base moves into a block, `params:` drafted from `this.*` references, prose a placeholder ("What does this query answer?"). **The `.base` stays** (embeds like `![[Projects.base#Open]]` would break); a toast offers "Delete the .base" and says how many notes embed it.
- **C10 · AI.** Kumbu² reaches agents only from outside (MCP has no way back). The dialog's footer has **"Ask your AI instead"**, which copies a ready prompt for the `create-query` skill (vault, note, what the dialog knows).
- **C11 · Parameter names.** Named after the property (`month` for "is in month", `about` for "is about"). Two asked conditions on the same property get distinct names automatically (`due_from`, `due_to`), and the "asks for …" chip lets you rename.
- **C12 · Options for asked text parameters.** The dialog proposes `options:` from the values found in the vault (`query properties`), which turns the form field (G6) into a segmented control or select.
- **Summaries in the dialog.** "Average of daysLeft"; the column picker offers only columns without a summary; "+ Add summary" picks a free column with a fitting function (Average for numbers, Checked for checkboxes, else Filled) and disappears when all columns have one; a quiet line says "One summary per column, as in Obsidian's format."

## 5.6 · Editing values from the table

- **V1 · In 0.8.0, through the properties box's editor.** A cell is a properties field that happens to sit in a table: the same save, version tokens, conflict prompt and offline writes. No new save logic.
- **V2 · What's editable.** Plain properties of notes the reader may write. Not: `file.*`, formulas, attachments as rows, error cells, notes the reader may only read. Editable cells show a faint frame; read-only cells look as today.
- **V3 · Checkboxes.** A real checkbox in editable cells; ✓ / – elsewhere (F2 holds: what looks like a checkbox can be toggled).
- **V4 · A row that no longer matches.** It stays, dimmed, with "No longer matches · **Undo**" under the name; it goes on the next run (open, parameter change, Refresh). A block's own edits don't re-run that block; changes by others do.
- **V5 · Phones.** Tapping an editable cell opens the properties box's sheet, not inline editing in a sideways-scrolling table. (The mock edits inline on both, because the sheet belongs to the app shell.)
- **V6 · Conflicts.** The existing prompt, naming the note: "Garden shed rebuild changed since this table ran: someone set its status to 'waiting'. Your change: ticked done." with **Keep mine** / **Take theirs**.
- **V7 · Agents.** A cell edit is an ordinary frontmatter change of that note: agents see it, history shows it.

## 5.7 · Finding queries

- **Q1 · Search.** A filter chip "Queries" in the search sheet: notes with `type: query` and `.base` files, each with the first sentence of its prose and its parameters ("asks for month"). The same list as `query ls`.
- **Q2 · Palette.** "Run query…" lists queries; a query with parameters opens a compact form in the palette (the 5.2 form, small); Enter opens the query note with the arguments in the URL. The palette shows no results itself.
- **Q3 · Tree.** Query notes and `.base` files get their own icon (a small table).
- **Q4 · Graph.** Query notes get their own node shape; embeds stay edges; **no edges to result rows**.
- **Q5 · "Used in".** The query indicator (G1) lists "Used in 3 notes" (backlinks via embeds); the same count feeds C9's delete warning.
- **Q6 · Me tab.** Not in 0.8.0.
- **Q7 · Blocks without `type: query`** run but aren't listed; the way in is "Make into query" (F1).

## 5.8 · Property types

- **T1 · `type-mismatch` points at notes, not lines.** The warning names the affected notes as links with their values: "due: 1 value isn't a date: *Bike tune-up* ('next spring')"; many become "12 notes", expandable. No "Go to line" (the query's YAML isn't the problem). "Go to line" stays for warnings that really sit in the YAML.
- **T2 · Setting a type.** Tapping a property's name in the properties box opens the type menu under it: Text, Semantic text, List, Number, Checkbox, Date, Date & time. It says it's vault-wide ("Applies to all 31 notes with due in this vault") and shows usage ("31 notes · 1 doesn't fit"). Changing asks first: "Read due as a text in all 31 notes? Values in notes stay as they are. All of them fit." → **Change type** / **Cancel**.
- **T3 · A type never rewrites notes.** Only `.obsidian/types.json` changes; values that don't fit are marked, not converted.
- **T4 · Mismatch in a note.** A quiet marker on the value: "Not a date. The vault reads due as a date." A quick fix only when unambiguous (text "2026-11-02" → "Read as a date"); never a guess ("next spring" gets none).
- **T5 · Undeclared properties.** "Not set · looks like a number" with **Set as number** (same confirmation). The editor (5.5) uses the guessed type for its operators until one is set.
- **T6 · Settings › Vault › Properties (in 0.8.0).** Every property of a vault: name, "read as" (select), values found ("date ×30", "text ×1"), notes, "don't fit" (expands to the notes and their values). Type changes with the same confirmation. It is itself a query over the vault (`query properties`); in the app it's the 5.1 block.
- **T7 · Agents.** Reading via `query properties`; setting a type exists in `sh` too (§0 item 5).
- **Semantic text.** A type in the UI: "Semantic text" (badge "meaning" on the value). Changing to it asks: "It stays text for Obsidian. Kumbu² also learns what each value means, on the server, so queries and search can find notes by meaning." Progress shows as "Learning what 34 values mean…" and later "Searchable by meaning · 118 of 120 understood" (in the menu and in the overview). **Storage:** `types.json` keeps `text` (Obsidian must keep reading the property); the semantic flag lives in Kumbu²'s own configuration ([ADR 0054](../../adr/0054-any-text-property-can-be-semantic.md)), aligned with [Embeddable properties](2026-11-25-embeddable-properties-design.md); the UI name follows that spec's storage, not the other way round.

## 5.9 · Meaning

- **M1 · Score.** The `closeness` column is a **bar relative to the best match** (the best fills its bar); the exact score on tap/tooltip, in Copy as CSV and for agents. No fixed bands (cosine scales shift with the model).
- **M2 · Say it ranks by meaning.** A line above the table: "**Ranked by meaning:** closest to 'winter maintenance' in `summary`" (the current parameter value when it comes from one), plus the threshold when set.
- **M3 · Not yet understood.** If the property isn't fully indexed, the same line says "2 notes aren't understood yet and are left out." (the number from T6).
- **M4 · Offline.** `meaning-offline`: a result from this session stays, dimmed, with "As of 20:05 · ranking by meaning needs a connection."; otherwise the 5.1 card "Needs a connection".
- **M5 · Provider down.** `meaning-unavailable`: "Meaning search isn't answering right now. It's not your connection." with **Try again**.
- **M6 · Meaning as a parameter.** A wide text field ("What should the notes be about?"); debounce ~600 ms, at least 3 characters ("Type at least 3 characters."), Enter at once: each run costs an embedding on the server.
- **M7 · In the editor.** Semantic text properties get **"is about …"**: it writes the `meaning:` part of the frontmatter (`property`, `text` or `this.about`, `min`, `as: closeness`), sorts by `closeness` DESC and adds the column. One meaning per query: a second "is about" is disabled with "(one meaning per query)".
- **M8 · Threshold.** In the editor as "any match / only fairly close / only very close"; the YAML gets the number (`min`; §0 item 6).

---

## Work for the data side

1. `total` before `limit` in the result (X2).
2. `min` / `max` for `number` parameters, checked as `param-value` (G10).
3. `groupBy` in both engines, held to conformance cases (groups ordered by value, "No value" last, limit counts rows).
4. Summaries in both engines: built-ins and custom formulas; empties not counted; error values left out and counted for the "skipped" note; per group when grouped.
5. New `query check` warning(s) for unsupported Obsidian features (cards/list view; anything else we meet), shown in the badge (R3).
6. `type-mismatch` warnings carry the affected notes and values, not only a position (T1).
7. A way for agents to set a property's type in `sh` (T7, §0 item 5).
8. Semantic text: the flag's storage per ADR 0054; indexing progress (count understood / total) available to the UI (T6, M3).
9. The query Worker is disposable; the vault index lives outside it (X1, §0 item 4).
10. The editor writes YAML surgically, preserving comments and formatting (C8).
11. "Add frontmatter" (#399) is also what E3's "Add month" uses on notes without frontmatter.
12. *Added by the check (§0 item 3):* the copy carries `.obsidian/types.json` and each file's real creation and last-write times, so the tab's results equal the server's.

## To check against Obsidian 1.15.1 with the oracle

Answered on 2026-11-29: see §0b.


- `limit` with `groupBy`: does it count rows (assumed) or groups?
- Summaries with `groupBy`: one summary row per group (assumed)?
- How Obsidian's summaries treat empty values and error values (we skip both; empties silently, errors visibly).
- The full list of built-in summary functions and their names in YAML.
- Which view types and view options exist in 1.15.1 (to complete R3's warnings).

## Obsidian Bases: match, skip or later

| Obsidian | Kumbu² 0.8.0 |
|---|---|
| `.base` files, ` ```base ` blocks, embeds `![[x.base#View]]` | match |
| `this` = embedding note | match, with the argument line (E2) |
| Table view | match |
| Cards view | 1.0.0; until then a table with a warning |
| List view | later; until then a table with a warning |
| Map view | never; a table with a warning |
| `groupBy` | match, 0.8.0 |
| Summaries per column | match, 0.8.0 (one per column, as the format allows) |
| Toolbar sort | header sort per device + Save to query (R1, R2) |
| Toolbar filter / properties pickers | the editor dialog (5.5) |
| Visual filter builder + advanced editor | the editor dialog + Write |
| Editing properties in cells | match, 0.8.0 (5.6) |
| "New" button: a note that matches the filters | later |
| Column widths, display names | later |
| `html()`, `image()`, `icon()` | `icon()` yes, `image()` vault attachments only, `html()` not in 0.8.0 |
| Parameters, form, `meaning:`, `query check`, semantic text | Kumbu²'s additions |

---

# Appendix A. The requirements brief (facts and constraints)

The brief the UX session started from, without its prompt, its proposals (§7) and its open questions (§8), which the decisions above replace.

### 1. Kumbu² in four sentences

Kumbu² keeps notes as Markdown in vaults, encrypted at rest on the server, and shows them in a web app that also works offline (reading and writing, since 0.7.0) and to AI agents through a Unix-like `sh` tool over MCP. Vaults sync with Obsidian, so Obsidian's formats are honoured. The app works phone first and from 1024 px puts the file tree beside the note. Its theme: knowledge that people and agents can both reach and synthesise.

### 2. Principles the UI must keep

- **Note first.** A query is read like a note: prose first, results part of the page, not a separate "database screen".
- **One rule over exceptions.** Reuse what people know: the note view, embeds, the properties box, the ⋯ menus, the search sheet, the windows (Me, Settings), the shortcut registry.
- **People and agents see the same thing.** Prose, parameters and results come from one source; what `query inspect` prints is what the page shows.
- **Honest.** Say what can't run here and why ("Needs a connection"), show errors where they are, never a silently partial table.
- **Obsidian stays usable.** The ` ```base ` block stays pure Bases; Kumbu²'s additions live in the frontmatter.

### 3. What a query is (decided and built)

A query is a Markdown note (ADR 0026): frontmatter `type: query` and a `params:` schema, prose that documents it, and one or more ` ```base ` blocks in Obsidian Bases syntax. A `.base` file is a query too, without parameters. A note with a base block but no `type: query` still runs; the marker only lists it in `query ls`.

````markdown
---
type: query
params:
  month:
    type: number
    required: true
    description: The month, 1 to 12.
  kind:
    type: text
    options: [task, event]
    default: task
---
# Birthdays

The people whose birthday is in a month, by day.

```base
filters:
  and:
    - file.inFolder("People")
    - birthday.month == this.month
views:
  - type: table
    name: By day
    order: [file.basename, birthday]
    sort:
      - property: birthday
        direction: ASC
```
````

- **Parameters** have `type` (text, multitext, number, checkbox, date, datetime; text when left out), `required`, `default`, `options` (the allowed values) and `description`. A required parameter has no default. Arguments are values only, never expressions.
- **`this`** is the query note, with the arguments laid over its own properties. Embedded in another note, `this` is the embedding note, as in Obsidian: a query is a function, each note that embeds it a call, that note's frontmatter its arguments (`Mentions` with `file.hasLink(this.file)` lists what links to whichever person note embeds it).
- **Views:** a query note's views are the views of all its base blocks, in order; a call runs the first unless it names one.
- **Meaning** (ADR 0036): a query note may declare `meaning:` (property `summary` or `description`, a text or a parameter, optional `min`, a score name `as`, default `closeness`). Each note then has its cosine as a property the base can filter, sort and show. Needs the server's embedding provider: offline it fails with `meaning-offline`, and a provider timeout is `meaning-unavailable`.

### 4. What the engine gives the UI

Both engines (C# on the server, TypeScript in `packages/eidolon-core` for offline) give the same result for the same base, held to one set of conformance cases.

**In the language:** filters with `and` / `or` / `not` groups, global and per view; formulas; the Bases expression language with Obsidian's functions and methods (text, number, date with Moment formats and `relative`, list with `filter`/`map`/`reduce`, links, regex in a linear-time common subset); `file.*` fields (name, basename, path, folder, ext, size, ctime, mtime, tags, links, embeds, backlinks, properties, `hasTag`, `inFolder`, `hasProperty`, `hasLink`); `now()`, `today()`, durations.

**Per view:** `name` (required), `order` (the columns, kept as written: `file.name`, `formula.age`, `status`), `sort` (stable, empty values last, then error values, ties by path), `limit`. No views at all: one table with `file.name`.

**Rows:** every file of the vault, attachments, `.base` files and archived notes (`_archive/`) included; dot folders excluded. A query that wants notes only filters `file.ext == "md"`.

**A result** is: the view's name, its columns, its rows (each the file and one value per column), and warnings. Values are typed: text, number, checkbox, date (with or without time), duration, list, object, link, file, regex, null, and **error** (an error value in one cell, e.g. `Invalid operator between String and Number`; the rest of the table stands).

**Failures of the whole call**, with codes: `no-base`, `base` (a base that isn't one, e.g. a view without a name), `params`, `unknown-param`, `missing-param`, `param-value`, `unknown-view`, `syntax` (with position, e.g. `use == to compare`), `too-deep`, `too-large`, `meaning`, `meaning-offline`, `meaning-unavailable`.

**`query check` warnings** (the query still runs): unknown function, method or formula, formula cycle, a regex outside the subset (null), a sort direction neither ASC nor DESC, `type-mismatch` (values that don't fit the vault's declared type), a meaning score shadowing a property. Each with view, expression and position.

**`query properties`:** every property below a path with its declared type (`.obsidian/types.json`), the types its values have, and how many notes carry it.

**Bounds** (ADR 0040, deterministic, identical in both engines): expressions up to 10,000 characters and 64 levels; one run at most 5,000,000 steps and 10,000,000 in size. At the bound a run takes about 3 s on the server and 4–5 s in a tab; ordinary queries fit vaults of about 250,000 notes. Past a bound: `too-large`, never half a result. The server stops a cancelled run between rows; the offline engine has no cancellation.

**Not in the engine yet** (Obsidian has them; each is a decision, §7): `groupBy`, summaries (sum, average, … per column), view types other than table (cards, list, map), column widths, display names for columns, `html()`, `image()`, `icon()` (deferred "until the UI, since they only render").

**Not wired yet:** there is no REST endpoint for queries (agents reach them only through `sh`), and the web app doesn't call the TypeScript engine yet. A ` ```base ` block is shown today as a plain code block, and `![[Birthdays]]` embeds the query note's text (embeds go one level deep). Both are plumbing for the build, but they shape the design (§6).

### 5. The surfaces to design, one block at a time

Suggested order; each gets its UX review before its spec.

#### 5.1 A base block in Read mode
The ` ```base ` block of any note renders as its result: table, view name, row count. Questions: how much chrome (view switcher when there are several views, row count, refresh, "Show code", "Open as query"), what Write mode shows (the YAML, with the result as a preview?), how a cell's value renders by type (link → wikilink, list → chips, checkbox, date in the user's locale or as written, error → inline marker with the message), sticky header and first column, horizontal scroll on a phone.

#### 5.2 The query note's view
A note with `type: query`: its prose, then a **parameter form** built from `params:`, then the results. Form placement (above, beside on a laptop, collapsible), when it runs (on change, debounced, or a Run button), whether arguments land in the URL (shareable, back button) or are kept per device. Widgets per type: number, text, `options` as a select or segmented control, checkbox, date and datetime pickers, multitext as chips; required markers, defaults pre-filled, validation from the same rules the engine applies (`param-value` before running). A query with several views: tabs or a select.

#### 5.3 Embedded queries
`![[Birthdays]]` and `![[Birthdays#By day]]` in another note: results in place, `this` bound to the embedding note. Decide: does the embed show the query's prose or only its results; how the arguments taken from the note's frontmatter are shown ("month = 11 from this note"); what a missing required parameter looks like (an inline prompt to add the property? a form in the embed?); whether a ` ```base ` block written straight into a note behaves the same. `.base` files embed the same way (`![[Projects.base#Open]]`).

#### 5.4 Results views
Table first. Sort by clicking a header: does it change the query (writes the YAML, so Obsidian sees it) or only the screen (per device)? Same question for column order and width. Cards and list views, grouping and summaries: in 0.8.0, later, or never (§7). Large results: virtualised rows, or the view's `limit` plus "Show more".

#### 5.5 Creating and editing a query
How a person who has never seen Bases makes their first query. Options: YAML only (with completion of functions, properties and file fields, and `query check`'s warnings inline at their position); a visual builder as Obsidian has (filter rows with property / operator / value, sort and column pickers) that writes pure Bases YAML; or both, with the YAML the source of truth. Entry points: "New query" (template note with `type: query`), "Make a query from this search", the agent's `create-query` skill ("ask your AI"). Parameters edited where: the properties box, or a dedicated form editor. **"Convert to note"** for a `.base`: wraps it into a query note, drafts `params:` from its `this.*` references, leaves the prose to the person or an agent.

#### 5.6 Editing values from the table
Obsidian edits a note's properties right in a Bases table. Do we? If so: which cells are editable (plain properties yes, formulas and `file.*` no), how a save conflicts with a note open elsewhere (the existing version tokens and conflict prompt), and offline writes through the copy.

#### 5.7 Finding queries
Where a vault's queries are listed (a tab of Me, the palette, a filter in search, an icon in the tree), how a query note looks in the tree and the graph, and whether the palette can run one directly with a form.

#### 5.8 Property types
People need to see and set a property's vault-wide type (`.obsidian/types.json`, as Obsidian's property menu does) and see where values don't fit (`type-mismatch`). Where: the properties box of a note, a "Properties" overview per vault from `query properties`, or both.

#### 5.9 Meaning
How a query by meaning shows its score (a `closeness` column, a bar), how it says it ranks by meaning, and its offline and provider-down states.

### 6. Constraints the design must respect

- **Security.** Query text is anyone's input in a shared vault. Results render as data, never as HTML: if `html()` comes, it goes through the existing sanitiser; `image()` must keep "Kumbu² shows nothing from other sites" (external images stay placeholders, attachments as chips or thumbnails from the vault). Parameters from a URL or a form are values only.
- **Reading scope.** A query sees exactly what the reader may read; in a shared vault two members can see different rows for the same query note.
- **Offline.** The same queries run in the tab against the device's copy, with the same results. Only `meaning:` can't (`meaning-offline` → "Needs a connection", as search says it). A vault not kept on the device can't be queried offline. The offline engine can't be cancelled, so a heavy query blocks for up to ~5 s: a Worker, or at least a visible "Running…".
- **Performance.** Most queries take milliseconds; the worst allowed takes seconds. The UI needs a running state, a way to stop (online), and a calm `too-large` message ("This query does more work than Kumbu² allows; narrow its filters"). When to re-run: on opening, on a parameter change, when a note in the vault changes (the app already hears of changes by other tabs, devices and agents), or on demand.
- **Embedding depth.** Embeds go one level deep today; a query embedded in an embedded note stays a link, unless we decide otherwise.
- **Mobile.** Phone first: wide tables scroll sideways inside their block (no page scroll), the form stacks, cards may suit a phone better than a table.
- **Shortcuts** go into `web/src/shortcuts/registry.ts`.

### 6a. Decided in the UX session

#### X1. A query runs where the data lives (Chris, 2026-11-29)

**Decision.** If the vault is kept on this device, the tab computes the query, always, online or offline, in a Web Worker. The server computes only for vaults not kept here (discreet vaults among them, which are never mirrored) and for query notes with `meaning:`. *Why:* one behaviour whatever the network, so offline is no special case; the server is used where only it holds the data or the model.

**Consequences for the UI.**
- **Stop exists on both paths.** A Worker can be terminated, so a tab run can be stopped as well as a server run (which stops between rows). Chris's first reading ("Stop only on the server") is widened by this.
- **The Worker is a prerequisite**, not a nice-to-have (question 11 below is settled): the offline engine has no cancellation and a run at its bound takes 4–5 s, which must never freeze the tab.
- **"Running…" shows the same** on both paths; only `meaning:` and vaults not kept here can say "Needs a connection" offline.

**What the code says (checked 2026-11-29), and what must be built for the decision to hold:**
1. **The copy can lag the server, briefly.** Online, the app reads and writes through the server, and the copy follows by the engine's sync: a "vault changed" hint over a WebSocket (near-instant), a poll every 2 minutes when the socket fails three times, and an hourly full check (`packages/eidolon-core/src/live/hints.ts:28-29`). So a query run in the tab can miss a change by seconds, by up to 2 minutes in polling mode, and **right after the person's own save** (the save goes to the server; the copy gets it back on the hint). Needed: re-run the query when the copy takes in a change of its vault, and, while the engine is behind (polling, sync not caught up, the first download still coming), say so in the result's header ("As of 19:42") or fall back to the server online.
2. **Notes listed but not here yet.** During the first download, the copy's tree lists notes whose text isn't on the device ("Not on this device yet", offline design §4.8). A tab run then has rows without properties. Needed: while a vault's first download is incomplete, run on the server online, or mark the result incomplete offline.
3. **Declared types are missing from the copy.** The engine ignores every path with a dot segment (`packages/eidolon-core/src/engine/paths.ts:63`), so `.obsidian/types.json` never reaches the device, while the server reads it for every query (`src/Kumbu.Core/Sh/Commands/QueryCommand.cs:504`). Since a declared type converts values (Bases without Obsidian's bugs §2 item 4), the same query gives **different results in the tab and on the server** today. Needed: the copy keeps the vault's `types.json` (one exception to the dot rule, or a field of the version list).
4. **`file.ctime` and `file.mtime` differ in the copy.** The version list carries no times (`packages/eidolon-core/src/api/types.ts:22`), and the copy's `mtime` is when the file was written *into the copy* (`packages/eidolon-core/src/store/vault.ts:477-479`), not its last write in Kumbu²; a creation time isn't kept at all. Needed: the version list (or the note read) brings `createdAt` and the last write's time, kept in the sealed store, so both engines see the same times.
5. **Other attachments.** Files that aren't notes, images or PDFs stay on the engine's "not synced" list (`paths.ts` `eligibility`), yet a base has every file as a row. To verify in the build: whether the copy's inventory lists them with their size, so `file.ext`, `file.size` and the row count match the server's.
6. **The Worker and the sealed copy.** The copy is sealed in IndexedDB under the mirror key held by the page. The Worker either gets the vault's parsed notes from the page (a structured clone per run, or kept in the Worker and updated by change), or opens the store with the key itself. A design point for the build's spec, not for the UI.

Points 3 and 4 are needed for "the same results on both paths" to be true; until they are built, the server is the only engine that answers fully, and a tab run would differ in exactly those fields.

#### X2. A result says how many rows it has before the limit (Chris, 2026-11-29)

**Decision.** The engines give `total`, the number of rows after the filters and before `limit`, beside the rows. The UI writes "20 of 240" when the limit cut rows and "240 rows" when it didn't. *Why:* without the number, a limited table is the silently incomplete table §2 forbids.

**What the code says (checked 2026-11-29): it costs nothing.** Both engines filter every file, work out the sort keys of every row that passed, sort the whole list and only then cut it, and they evaluate the cells only for the rows kept (`src/Kumbu.Core/Queries/Base.cs:158-180`, `packages/eidolon-core/src/query/base.ts`, the `rows.slice(0, limit)` at the end of `run`). There is no top-k sort and no early stop at the limit, so the count before the cut is already in hand: `rows.Count` / `rows.length`. A later top-k optimisation would have to keep counting, which is cheap too.

**To build:** `total` in `QueryResult` (C#) and the TS result; the conformance case format and its runners check it (a case with `limit` names its total); `query execute` prints `By day: 20 of 240 rows`. **For "Show more":** the cells of the cut rows were never worked out, so more rows means running again with a larger limit (or an offset the engines don't have yet); the UI shouldn't promise instant paging.
