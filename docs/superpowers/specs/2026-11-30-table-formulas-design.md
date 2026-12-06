# Table formulas

- **Date:** 2026-11-30. **Status:** decided for 0.8.0 with the maintainer (2026-11-29 and 2026-11-30).
- **Decisions:** ADR 0058; builds on the table's settings comment (ADR 0052, [block editors §4.7](2026-11-29-block-editor-overlays-design.md)), the chart preview (ADR 0056) and the Bases language ([Bases follow Obsidian](2026-11-25-bases-follow-obsidian-design.md), ADR 0039, 0041).

## 1. What and why

A table here is one kind of thing: each row is a record, each column a field (the maintainer, 2026-11-29). Formulas fit that model and are not a freeform spreadsheet. A column can be **computed** from the other fields of its row and from the row before it. A table can have a **summary row**, and a formula can read **another table of the same note**. A working-time sheet is the case in mind: hours per day, a target, and a running balance that carries over from row to row and from one month's table to the next.

*Why no formulas per cell:* a column of records has one meaning, so it has one rule. A cell-by-cell formula would make the table a spreadsheet, which ADR 0052 ruled out.

## 2. Where it lives

Formulas live in the table's settings comment, beside `formats` and `chart`, under the keys Obsidian's bases use:

```markdown
<!-- kumbu:table
formats:
  Hours: number:2
  Target: number:2
  Balance: number:2
formulas:
  Balance: "if(prev, prev.Balance, tables.november.Balance.last() || 0) + Hours - Target"
summaries:
  Hours: Sum
  Balance: "values.last()"
-->
| Day | Hours | Target | Balance |
|---|--:|--:|--:|
| 1 Dec | 8 | 7.7 | 0.3 |
| 2 Dec | 7 | 7.7 | -0.4 |
^december
```

- `formulas` maps a column's name to its formula, and `summaries` maps it to a summary. A summary is either one of Bases' names (`Sum`, `Average`, `Min`, `Max`, `Median`, `Range`, `Stddev`, `Earliest`, `Latest`, `Empty`, `Filled`, `Unique`, `Checked`, `Unchecked`; `Earliest` and `Latest`, which a base doesn't have yet, only here) or a formula over `values`, the column's values in note order. The table editor writes a formula as a double-quoted YAML scalar. The subset `tableSettings.ts` reads (§4.7) takes that already.
- **The block id** below the table (`^december`, Obsidian's syntax, on the line right below or after one blank line; Read mode hides it, the row GFM makes of it included) names the table for other tables in the note. *Why the block id:* it is the existing standard, and `[[Note#^december]]` links to the same table, which will keep cross-note references (§9) in the same naming.

## 3. The language

It is the Bases expression language, run by the same engine (`eidolon-core`'s evaluator). That gives one language and one parser for bases and tables, and every function and method a base has, with the same limits (ADR 0040). The names a table formula sees:

- **A column of the row by its name**, bare: `Hours`. Any name, spaces included, works through `row`: `row["Target per day"]`. The row is the engine's note, so a bare name reads as a property reads in a base.
- **`prev`**, the previous row with its computed values; null in the first row of the body, so `prev.Balance` is null there, and `prev.Balance || 0` starts from 0. There is no special rule for the first row. (`if(prev, …, …)` tells the first row apart where 0 is a value of its own, as in the example above, where a balance of 0 must not fall back to November's.)
- **`this`**, the note the table is in: its properties (`this.rate`), as in a base.
- **`tables.<id>`** (or `tables["id"]` for an id with a `-`): another table of the same note, by its block id (the maintainer, 2026-11-30: the object syntax). It has `rows` (its rows as objects, in note order), `summary` (its summary row as an object), and its columns as lists by name (`tables.november.Balance.last()`). A column named `rows` or `summary` is reached through `rows` (`tables.x.rows.map(value["rows"])`).
- **Lambdas** (`value`, `index`, `acc`), as in a base.
- **`first()` and `last()`** on a list, which the language gains for both engines (found while building, 2026-11-30: Obsidian's reference has no way to the last item shorter than `list[list.length - 1]`). A conformance case marks them as Kumbu²'s own (`source: kumbu`).

A name that is no column is an error value ("No column 'Hourz'"), shown in its cells as Bases shows one (§6).

**Values going in:** a cell of a number, currency or percent column is its raw number, and a date column's cell is its date. In a text column, a raw number reads as a number and anything else as text. An empty cell is null. A formula column gives its computed values.

## 4. Computing

- **In note order, top to bottom**, never in a displayed sort. *Why:* a running balance must not jump when someone sorts the view.
- **Within a row**, formula columns are computed in the order their references need. A formula may use another formula column of its row. A cycle (`A` uses `B`, `B` uses `A`) is an error value in those cells, naming the cycle.
- **Tables of a note** are computed in the order their `tables.` references need. A cycle between tables makes every formula of the tables in it an error value, naming the cycle. *Why only the same note:* everything needed is in the one text being shown, with no fetching, caching or stale results. Across notes comes with 1.0.0 or later (the maintainer, 2026-11-29).
- **Bounded:** a note's tables share one run of the engine's step and size budget (ADR 0040): 5,000,000 steps and 10,000,000 characters and items of values over all of them, each expression at most 1,000,000 of either. Past it, the remaining cells of the note are error values, never a hang. *Why one per note:* a budget per table let a note of many small tables take a budget each. Read mode also stops after a second (`READ_MS`), since the steps undercount some work, such as the parts `split("")` builds; the editor doesn't, as its values go into the note and mustn't depend on the device's speed. Read mode computes a note's text once, keeping the last four, so a render or the links arriving doesn't compute it again.
- **Nothing reaches outside the note:** the engine runs without a vault, so `file()`, links and backlinks resolve to nothing. Formulas come from note content, which a shared vault's member or an agent may have written, and they can read only that note.

## 5. Values in the cells, formulas in the comment

**The computed values are written into the cells as raw values** (the maintainer, 2026-11-30). *Why:* agents read notes as Markdown, and they should see results, not have to run formulas; GitHub and Obsidian come second. The formula stays in the comment, so nothing is lost.

- The table editor computes as you type. On Done it writes every formula cell's value as its raw value (§4.7: a number with a dot, a date as ISO 8601, text as it is), through the same model, so a row whose values didn't change keeps its line (rule 2). A cell whose formula gives an error is written empty.
- Read mode and the presentation compute when they render and show the computed values, not the cells' text. A table edited elsewhere (by hand, by an agent adding a row) shows correct results at once, and its cells catch up the next time the table editor's Done writes them. *The cost:* opening and closing such a table in the editor writes those catch-up values. That is a real change, not a phantom diff.
- Agents get no evaluator in 0.8.0: they see the written values, and the formulas in the comment.

## 5a. Write mode keeps the values current

*Added 2026-12-06 for 1.0.0 (the maintainer: recalculate while editing, at the latest when leaving the editor; ADR 0077).*

Write mode, the textarea, writes the computed values into the cells as the table editor's Done does (§5), by the same engine and rules, and without Read mode's time limit:

- **When the caret leaves a table cell it was typed in**, by an arrow key, a click or a tap, every formula cell of the note gets its value, so tables that read this one by `tables.<id>` catch up too. It is one step of Undo of its own, and the caret stays where it went. Typing takes the cell along: a `|` typed makes a new cell, not a cell left, so a row being written is never recalculated half-way. A caret only passing through a table changes nothing.
- **When Write mode ends** (Done, Read, Ctrl+S or Ctrl+E, another note, and every other way that saves what was written first) the same happens before the last save, so the version written has current values. Only where the text was changed in that Write session: opening a note and leaving it again writes no version.

*Why on leaving a cell and not as you type:* a value written while the caret is in the row would move the text under it, and a half-typed number is no input to compute from. *Why not a Recalculate button:* computing a note's tables takes milliseconds, and a button only adds a step to forget, after which an agent reads stale values. A change outside a table that a formula reads (a property for `this`) waits until Write mode ends.

## 6. Read mode, Write mode, the table editor

- **Read mode** hides the comment and shows the computed values, formatted (§4.7), with the summary row below the body as the table's foot, set off like the header. An error shows as `⚠` in the cell, its message as the title.
- **Write mode** (the textarea) shows everything as it is written: the comment with its formulas, and the values in the cells, which it keeps current (§5a).
- **The table editor** shows the formulas in the cells (the maintainer, 2026-11-30):
  - A cell of a formula column shows its computed value. While it has the focus, it shows the column's formula, `=(prev.Balance || 0) + Hours - Target`. Editing it changes the formula for every row, and a hint under the grid says so ("Formula of column D, for every row"). The column's strip carries `ƒ`.
  - **`=` starts a formula** (the maintainer, 2026-11-30): typing `=` at the start of a cell makes its column a formula column, with what follows as the formula, in one step of Undo. A cell in which the formula is deleted, so that it no longer starts with `=`, turns the column back into plain values, and the computed values stay as data.
  - **`'=` is an escape:** a cell typed as `'=x` holds the text `=x`. A text cell whose value starts with `=` shows as `'=x` in the editor. In Markdown it is `=x`, as formulas live only in the comment.
  - **The summary row** is a row under the grid, set off from the data, with a control per column: None, the Bases summaries, or Custom (a formula over `values`). It shows its computed values.
  - An error shows in the cell as in Read mode, and the formula's error message shows under the grid while one of its cells has the focus.

## 7. Renaming

- **In the table editor, a rename carries everything along** (the maintainer, 2026-11-30). Renaming a column renames its keys in `formats`, `formulas`, `summaries` and `chart`, and rewrites every reference to it in this table's formulas and summaries (`Hours`, `row["Hours"]`, `prev.Hours`). The editor finds them by the parser's positions, not by searching the text, so `"Hours"` inside a string stays as it is. A column that is renamed to the name of another column, or to an empty name, is refused with a message, because its formulas would then point somewhere else.
- **References from other tables** of the note (`tables.december.Hours`) are outside the block the editor edits, so they aren't rewritten. Those formulas show "No column 'Hours'" until they are fixed. The editor says so when it renames a column that another table references. *Why not rewrite them too:* the editor would have to change text outside the block it opened, which ADR 0050's write back doesn't do. The maintainer, 2026-11-30: the right trade-off for the first version; it may come later.
- **In Write mode the user is responsible** (the maintainer, 2026-11-30): a rename by hand leaves the references, and the error values show where.

## 8. CSV

As decided on 2026-11-29: **To CSV writes values and no summary row by default.** The export gets two options beside the delimiter:

- **Summary row:** adds the summary row as the last line.
- **Formulas as spreadsheet formulas:** off by default, with a warning when it is turned on ("A spreadsheet runs these formulas when it opens the file"). Each formula is translated where it can be: column names become the cell of that row (`=D2+B3-C3`), `prev.X` becomes the row above, along with arithmetic, comparisons, `if`→`IF`, `&&`/`||`→`AND`/`OR`, `||` with a default→`IF(ISBLANK(…))`, and the summaries `Sum`, `Average`, `Min`, `Max`, `Median` and `Filled`/`Empty` → `SUM`, `AVERAGE`, `MIN`, `MAX`, `MEDIAN`, `COUNTA`/`COUNTBLANK` over the column's range. With the semicolon delimiter, function arguments are separated by `;`, as Excel in this region reads them. A formula that can't be translated (a method, a lambda, `tables.`, `this`) is exported as its value, and the dialog says how many ("2 formulas exported as values"). The formula-injection guard (§4.6) still applies to every cell that isn't one of the translated formulas.

To CSV, Save to vault…, the delimiter and both options sit in one frame of the toolbar, headed **Export** (a group named "CSV export"); From CSV… and Highlight header stay outside it. *Reason (maintainer, 2026-12-06):* beside Highlight header, Summary row read as a setting of the table, when it only changes the file.

## 9. Not in 0.8.0

- References across notes (`[[Note#^december]]` as a table), for 1.0.0 or later.
- An evaluator for agents (`sh` running a note's table formulas); they read the written values.
- Formulas per cell, and formulas in the header.
- Charts in Read mode (ADR 0056), and charts of computed columns beyond what the editor's Chart view draws from the cells.

## 10. Tests

Test-first, Vitest:

- **The model:** formulas, summaries and other sections read and written by the settings subset, byte for byte unless changed. A rename rewrites keys and references, and a reference inside a string isn't touched.
- **Computing:** `prev` in the first row and after it, note order under a sort, formula columns of one row in dependency order, a cycle in a row and between tables, a missing column, the budget, `this`, and `tables.<id>` with `rows`, `summary` and columns.
- **Writing values:** Done writes computed values as raw values, leaves unchanged rows' lines alone, and writes an error as an empty cell.
- **The editor:** `=` makes a formula column, `'=` is text, focus shows the formula, editing it changes every row, removing it turns the column back into values, the summary row's control, each one step of Undo.
- **Read mode:** computed values formatted, the foot row, the error marker, the comment hidden.
- **CSV:** both options, the translation table case by case, untranslatable formulas as values with their count, `;` as the argument separator.

A hand test on the phone and the laptop closes it, added to the block editors' test list.
