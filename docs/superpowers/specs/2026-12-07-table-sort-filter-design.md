# Table sort and filter: a view of a table

Date: 2026-12-07. Release: 1.0.0. Size: M.

## What

A table in Read mode can be sorted by a column and filtered by its columns' values, without writing the note. The table editor follows in a second step (below, "Editor").

| Where | Control | Shown |
|---|---|---|
| Each header cell | **Sort** button (↕, then ↑ or ↓) | on hover over the table or on focus; always while that column sorts |
| The table's buttons | **Filter rows** (funnel), before Copy and Edit | as the other buttons; always while a filter is set |
| Under the header | one filter field per column | while Filter rows is pressed, or a filter is set |
| Below the table | "3 of 12 rows" and **Clear filters** | while a filter is set |

## Decisions

1. **A view, never a write.** Sorting and filtering change what Read mode shows, not the note. *Reason:* reading a table sorted by another column is a question asked of it, not an edit; a sort that rewrote the note would make every reader's curiosity a change in its history, for other readers and agents too (Chris, 2026-12-07).
2. **Kept on this device, per note and table**, with `useDeviceState` like the other Read mode choices (a Python block folded, an image unfolded), under `table:<path>#<header names>`. A discreet vault keeps it for the page only. *Reason:* the choice is the reader's, not the note's; two people reading one note see it each their way.
3. **A table is known by its header names**, its sort and filters by column name. *Reason:* line numbers move with every edit above the table; names survive that and a moved column. A renamed column drops its sort or filter, which is harmless: the table shows as written. Two tables of a note with the same header share their view (rare, and harmless).
4. **Sort cycles ascending, descending, the note's order.** Stable: equal rows keep the note's order. Empty cells go last either way. *Reason:* the cycle is what every table people know does; empties first in a descending sort would push the data off screen.
5. **Values, not their looks.** A formatted cell (a currency, a date, a percentage) and a formula's value sort and compare by the raw value `remarkTableFormats` leaves on the cell (`data-sort`), so `1.234,50 €` sorts after `999,00 €`. Two numbers compare as numbers, anything else with `Intl.Collator` in the reader's language, digits as numbers (so ISO dates sort in time order, `item 2` before `item 10`), case and accents ignored.
6. **Filters: contains, or a comparison.** A filter finds its text anywhere in the cell, shown or raw, in any case. With `>`, `>=`, `<`, `<=`, `=` or `!=` in front it compares with the cell's value by the same order as the sort; an empty cell passes only `!=`. Every column's filter applies at once (and). *Reason:* "contains" is what one types without thinking; the comparisons are what tables of measurements need (sensor data: `>= 690`), and they need no syntax beyond what a spreadsheet's filter shows. Regular expressions and or-filters were left out: nobody asked, and the field would need help text.
7. **Formulas compute on the table as written; the summary row sums up what shows.** Formulas compute on the note's order (`prev` stays the row above in the note), then the rows are sorted, so a view never changes a cell. Under a filter the summary row sums up only the rows that show, as a spreadsheet's total row does (Excel's `SUBTOTAL`); without a filter it is the note's. *Reason:* a filter asks "what about these rows?", and the total of them is the answer people expect (Chris, 2026-12-07, "like Excel"). `tables.<id>.summary` in other formulas stays the whole table's, as it is the note's value.
8. **Only in the note shown**, where Read mode has its buttons. Embedded notes, History, checkpoints, the console and presentations show the table as written. *Reason:* as the read view actions (spec 2026-12-04, decision 11); a sorted table where the reader didn't sort it would mislead.
9. **Said where it hides.** While a filter is set, the funnel stays visible and accent-coloured, the count shows below the table, and the filter row stays open on the next visit. *Reason:* a remembered filter that hides rows silently would read as lost data.
10. **Accessible.** The sort button names the column and what a press does next ("Sorted by ‘Temp’, ascending: sort descending"); the header carries `aria-sort`; each filter field is labelled with its column; the count is a status.

## Editor

Each column's strip in the table editor gets **Sort rows** (↕), a menu of **Ascending** and **Descending**, which sorts the body rows for good: it writes the Markdown and is one step of Undo. It sorts by the values Read mode shows (a formula column's computed ones), by the same order as Read mode's sort, empty cells last. Where a formula reads `prev`, the editor says that it now reads the row above in the new order. *Reason:* a view sort inside the editor would be ambiguous (where does a new row go, what does "move row up" mean); in the editor, a sort is an edit, and says so.

**No filter in the editor, for now.** *Reason:* rows hidden while editing make insert, move and delete ambiguous (a row moved "down" past hidden ones), and a filter there would need its own rules for each. Filter in Read mode, then Edit; a filter in the editor waits until someone misses it.
