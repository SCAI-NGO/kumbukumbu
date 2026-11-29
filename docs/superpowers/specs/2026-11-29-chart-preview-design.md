# Chart preview: a table seen as a chart

- **Date:** 2026-11-29
- **Status:** Accepted, a preview in 0.8.0
- **Decisions:** ADR 0056; builds on the block editors ([spec](2026-11-29-block-editor-overlays-design.md), ADR 0050) and the table's settings comment (ADR 0052)

## 1. Scope

A preview, like "Start presentation…": a sketch of what we have in mind, shown to ask the people who use Kumbu² for feedback.

- **In:** 2D bar, line, XY and pie charts; the columns of each series chosen, with a colour each; a view of its own in the table editor; SVG and PNG, downloaded or saved next to the note.
- **Out, for 1.0.0 after the feedback:** 3D; dragging bars or points; several charts per table; charts drawn in Read mode; stacked bars, areas, two y axes, styles beyond colour; embedding the saved file in the note (the maintainer: not preview scope).

Why XY besides Line: measurement series whose points in time aren't evenly spaced. Line spaces its rows evenly as categories; XY places them where their x is.

## 2. The view

The table editor's bar gets a **Table / Chart** switch (two toggle buttons, `aria-pressed`). Chart shows, left of the chart (above it on a phone):

- a note that this is a preview, with a link asking for feedback;
- **Chart type**, a radio group: Bar, Line, XY, Pie;
- **Title**, optional;
- **X axis**: Row number, or a named column;
- **Series**: a checkbox per named column other than x, and a colour picker for each one ticked (not for a pie, whose slices take the palette);
- **Remove chart**, once the table has one.

Right of it: the chart, its export buttons and their outcome, and **Chart data**, the chart's values as a table.

Every choice is one step of the editor's Undo, and the chart is written into the note with Done, as every other change of the table. A table without a chart shows a first guess (§4.1), which writes nothing until something is chosen: looking is free. No new shortcut; the switch is two buttons in the tab order.

**Why a view of the editor, not a block of its own:** the chart belongs to its table (ADR 0056), and the editor is where the table's columns, names and formats are at hand.

## 3. Where the chart is kept

In the table's settings comment (ADR 0052), a section beside `formats`:

```markdown
<!-- kumbu:table
formats:
  When: date
chart:
  type: xy
  title: Temperature
  x: When
  series:
    Temp: "#257de0"
    Humidity: "#f47230"
-->
| When | Temp | Humidity |
| --- | --- | --- |
| 2026-03-01 | 2.5 | 40 |
```

- Columns by their header name, the first column with the name; one without a name, or with another's, can't take part (as with formats).
- `type` is one of `bar`, `line`, `xy`, `pie`; anything else reads as `bar`. A colour is `#rrggbb`, quoted because `#` starts a YAML comment; anything else draws in the series' palette colour. What isn't understood is left out, never refused.
- The editor keeps the comment byte for byte while the formats and the chart are as they opened, and rewrites it otherwise, keeping sections it doesn't know. Without formats, chart and other sections the comment goes.
- In the editor a column carries its part (x, or a series' colour), as it carries its format: a column moved, renamed or deleted takes its part along. Series are drawn in column order.

## 4. The data

From the cells' raw values (ADR 0052): a number is `-?\d+(\.\d+)?`, a date ISO 8601 in a `date` column; a cell that is neither is a gap.

- **Bar, Line:** a category per row, named by the x cell (or the row's number); a series' value per row. Bars stand on zero; lines span their values and break at a gap.
- **XY:** a point per row with both an x (a number, or a date in a `date` column) and a y, sorted by x.
- **Pie:** the first series' positive values, a slice each, named by x; past eight, the rest folds into Other.

### 4.1 The first guess

A bar chart; x the first named column that isn't numbers; every named column of numbers a series, in the palette's order. A column is numbers by its format (number, currency, percent), or where every cell it has is a number.

## 5. Drawing

Kumbu²'s own SVG renderer (ADR 0056), 720 × 420, on its own white surface with fixed inks, in the editor as in the export:

- the categorical palette in its fixed order (blue, orange, aqua, yellow, magenta, green, violet, red), validated for the white surface;
- thin marks: 2 px lines, bars with a 2 px gap and rounded ends, a recessive grid, ticks at round values labelled in the column's format (currency, percent, date);
- a legend from two series on; a marker shape per series on lines and points (circle, square, triangle, diamond), so a series isn't told by its colour alone;
- every mark's value in its native tooltip (`<title>`), in its column's format;
- every text escaped; only validated colours reach an attribute.

## 6. Accessibility

Part of the acceptance:

- the chart is one image for a screen reader: named by its title (or its type), described in a sentence ("Bar chart of Sales and Cost by Month, 3 categories."), and so is the exported SVG (`role="img"`, `<title>`, `<desc>`);
- **Chart data** below it is a real table with a caption and header cells, the text alternative to the picture;
- every control is a native button, radio, select, checkbox or colour input with a label, reachable by keyboard; the save outcome is announced (`aria-live`).

## 7. Export

- **Download SVG / Download PNG:** `<note> chart.svg` or `.png`; the PNG drawn from the SVG on a canvas at twice its size.
- **Save SVG / PNG next to note:** the same file into the note's folder (`PUT /api/files`). A file of that name already there is never replaced unasked: "Budget chart.svg is there already. Replace" replaces exactly the version seen. The vault's tree is refreshed.
- A saved file is a snapshot: changing the table later doesn't change it.

## 8. UX review

Findings before the spec, with the decisions taken:

1. *A table without a chart: an empty view or a guess?* A guess, written only once something is chosen; an empty form asks for five decisions before anything is seen.
2. *Dark mode: draw the chart in the app's inks?* No: on its own white surface, as exported (what is seen is what is saved; the palette is validated for one surface).
3. *Colour as the only difference between series?* No: marker shapes on lines and points, the legend, and the data table.
4. *Choosing columns: per series a column picker, or a checkbox per column?* A checkbox per column, as one table is one kind of thing and a column one field (ADR 0052); a series is a column.
5. *Saving over a file of the same name?* Asked, never silent.
6. *Embed the saved file under the table?* Not in the preview (the maintainer).
