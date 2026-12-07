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

Right of it: **Chart data**, the chart's values as a table, folded above the chart; then the chart, its export buttons and their outcome. Chart data unfolds over the chart while a mouse is on it, and a click (a tap) keeps it open until the next. *Reason (maintainer, 2026-12-06):* below the chart the table pushed the dialog into scrolling and read as part of the export; folded above it, the chart keeps its place and the values are one move away.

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
- `y`, optional, holds the value axis's own ends, `min` and `max`, each a number; an end left out is the data's own (auto), and so is a pair where `min` isn't below `max`. A query view's `chart` key keeps them the same way (ADR 0063). Not for a pie.

  ```yaml
  chart:
    type: line
    y:
      min: 0
      max: 100
  ```

  **Why:** an axis that starts at the data's lowest value exaggerates small changes, and two charts compared side by side need the same scale. Ends as typed numbers, not a toggle beside each: empty is auto, so there is one field per end and nothing to switch.

## 3a. A second value axis (1.0.0)

A line or XY chart can draw series against a second value axis on the right, for two measures of different size or unit over the same x (sales and temperature, weight and body fat). Added for 1.0.0 (ADR 0080).

```yaml
chart:
  type: line
  x: Month
  series:
    Sales: "#257de0"
    Temp: "#f47230"
  axis:
    Temp: right
  y2:
    min: 0
    max: 40
```

- `axis` maps a series' column name to `right`; a series not named there, or named with anything else, is on the left. Its names follow the column as `series` does: a renamed column takes its place along, a column that leaves the series leaves the axis.
- `y2` holds the right axis's own ends, as `y` holds the left's. A query view's `chart` key keeps both the same way (ADR 0063).
- **Only lines and XY.** A bar or pie chart keeps the settings but draws every series against the one axis, and the editor offers no axis there. **Why:** bars measure their length from one zero; with two scales, two bars of the same length stand for unrelated values, and the picture lies.
- **Drawn:** the left axis keeps the grid; the right axis is a line at the plot's right edge with its own ticks and labels in its series' format, without a second grid. **Why:** two grids over one plot can't be read across. The legend names a right series "Temp (right axis)" and the chart's description says which series are on the right, so the side doesn't hang on colour alone.
- **One side without numbers:** two axes are drawn only where both sides have a series with numbers. Otherwise every series is drawn against one axis on the left, which takes `y2`'s ends where only right series have numbers. **Why:** an empty axis has no scale to show, and the ends the person set belong to the series they were set for.
- **In the editor:** a ticked series of a line or XY chart has a Left/Right choice beside its colour; once a series is on the right, the Y axis fields read "Left Y axis" and a "Right Y axis" pair follows, with the same rules (empty is auto).

## 3b. A pie's rotation (1.0.0)

`rotation`, optional, turns a pie: its first slice starts that many whole degrees clockwise from twelve o'clock (1 to 359; anything else is no turn and isn't written). A query view's `chart` key keeps it the same way. In the editor, a pie has a Rotation slider in steps of 5°. ADR 0081.

**Why:** where the slices fall decides which labels and small slices sit side by side, and which slice the eye meets first; the person arranging the picture should choose it. Degrees from twelve o'clock, clockwise, as a clock is read and as the slices already run.

## 4. The data

From the cells' raw values (ADR 0052): a number is `-?\d+(\.\d+)?`; a cell that isn't one is a gap. A column is dates where it has the `date` format, or where every cell it has is a date: ISO 8601 (with a time or without) or day first with dots (`29.11.2026`); slashed dates aren't read, as their order differs by place (ADR 0064).

- **Bar, Line:** a category per row, named by the x cell (or the row's number); a series' value per row. Bars stand on zero; lines span their values and break at a gap.
- **XY:** a point per row with both an x (a number, or a date in a column of dates) and a y, sorted by x.
- **Nothing to draw:** the chart says why and what to do, naming the column at fault: no series chosen; an X axis with no numbers or dates; a series without numbers (for a pie, without numbers above zero); no row with both an x and a number. **Why:** the error is the way in; the controls that fix it are beside the chart.
- **Pie:** the first series' positive values, a slice each, named by x; past eight, the rest folds into Other.

### 4.1 The first guess

A bar chart; x the first named column that isn't numbers; every named column of numbers a series, in the palette's order. A column is numbers by its format (number, currency, percent), or where every cell it has is a number. Where a named column is dates (§4), an XY chart over the first of them (ADR 0063).

## 5. Drawing

Kumbu²'s own SVG renderer (ADR 0056), 720 × 420, on its own white surface with fixed inks, in the editor as in the export:

- the categorical palette in its fixed order (blue, orange, aqua, yellow, magenta, green, violet, red), validated for the white surface;
- the value axis from the ends set in `y` (§3), the marks past them clipped to the plot; otherwise bars from zero, lines and points over their values;
- thin marks: 2 px lines, bars with a 2 px gap and rounded ends, a recessive grid, ticks at round values labelled in the column's format (currency, percent, date);
- a legend from two series on; a marker shape per series on lines and points (circle, square, triangle, diamond), so a series isn't told by its colour alone;
- every mark's value in its native tooltip (`<title>`), in its column's format;
- every text escaped; only validated colours reach an attribute.

## 6. Accessibility

Part of the acceptance:

- the chart is one image for a screen reader: named by its title (or its type), described in a sentence ("Bar chart of Sales and Cost by Month, 3 categories."), and so is the exported SVG (`role="img"`, `<title>`, `<desc>`);
- **Chart data** above it is a button with `aria-expanded` that unfolds a real table with a caption and header cells, the text alternative to the picture (the picture's own description says the gist without unfolding);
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

## 9. Charts of query results (added 2026-11-30)

The base block in Read mode draws a query's result with the same view (ADR 0063).

- **Where it is kept:** a `chart` key of the view, in the shape of a table's `chart` section (§3), its columns named as the view's `order` names them. Obsidian shows the view as a table and leaves the key alone; the engines know the key and warn of nothing.
- **The switch:** Table / Chart in the block's header, beside the count. A view with a chart opens as its chart, one without as its table; the choice is kept per device, per note and view, as the header's sort is.
- **Changes:** stay on the screen, with a bar saying so (Reset, and Save to query for someone who may write the note), as the header's sort does (queries spec R2). Save writes only the view's `chart` key, into the note as it is then, as one note save; a save that meets a newer version isn't written over it, and the bar says why. Save next to note (§7) is offered with Save to query, Download always.
- **The data:** the rows the block has worked out (50, or all after Show all), each cell's raw value. A column whose cells are all dates is a date column: an XY chart places it in time, a date with a time included, and the first guess is an XY chart over it.
- **Embeds** show the charts of the query note's first base block, and save none.
- **Accessibility:** as §6: the picture's name and description, and the chart's data as a table below it.

## 10. Embedded charts (added 2026-12-07)

Charts drawn in Read mode and several charts per table came for 1.0.0 as embedded charts: a `kumbu:chart` comment above an embed of the table by its block id ([spec](2026-12-07-embeddable-charts-design.md), ADR 0091).
