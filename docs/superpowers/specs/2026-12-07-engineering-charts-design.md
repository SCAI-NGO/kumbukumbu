# Charts for engineering data: units, limits and events, CSV files, DataFrames

- **Date:** 2026-12-07
- **Status:** Accepted, for 1.0.0 (Run 1, workstream WS3)
- **Items:** D16, D7, D6, D3, D4 of the 1.0.0 gap report
- **Decisions:** ADR 0110 (units), 0111 (limit lines and events), 0112 (charts from CSV files, thinned), 0113 (DataFrames to tables and charts); builds on the chart preview (ADR 0055/0056), embeddable charts (ADR 0091), table sort and filter (ADR 0089) and Keep output (ADR 0079)

## 1. Scope

An engineer's day: a test bench writes a CSV of 100,000 rows, a Python block cleans it, and the finding is a chart colleagues discuss ("burner off at 10:15, 690 °C target missed"). Today a chart draws Markdown tables only, names a column `T_hot [°C]` with its brackets, has no way to mark a limit or an event, and a DataFrame's output is a static table.

- **In:** units from column headers (D16); limit lines and event marks (D7); a `kumbu:chart` comment above a CSV embed, with static LTTB thinning (D6); a DataFrame's output sorted, filtered, paged, inserted as a table, charted (D3); `kumbu.chart()` drawing Kumbu²'s own chart from Python, kept as a table and a chart block (D4).
- **Out:** zoom (D5, a later run: the thinning here is per chart, not per visible window); charts in published copies (as ADR 0091); editing a CSV; dark charts (a chart draws on its own light surface, as exported, chart preview §5).

## 2. Units from column headers (D16, ADR 0110)

A header that ends in a unit in square brackets, `T_hot [°C]`, `time [s]`, `p [bar]`, gives its column that unit: up to 16 characters, no brackets inside, one space or none before it.

- The **series name** is the header without the unit (`T_hot`): in the legend, the description, the editor's series list stays the header as written.
- The **value axis** shows the unit above its labels where every series drawn against it has the same one (`°C` over the left axis); series with different units show none there, as the legend can't say which is which otherwise.
- The **x axis** is named `time (s)`.
- **Tooltips** and the chart's **data table** add the unit to each value (`690 °C`); the data table's column headers read `T_hot (°C)`.
- Markdown escapes in a header (`T\_hot`) are read as the characters they stand for, in every chart text. The settings keep naming columns by the header as written: the unit is part of the name there, so nothing changes in the Markdown.

**Why the header:** it is where engineers already write units (Excel, LabVIEW, every DAQ export), it travels with a CSV, and Obsidian shows the same header. A unit setting per column would be one more thing to keep in step; pint-style units on values are out of proportion for a notes app.

## 3. Limit lines and event marks (D7, ADR 0111)

Two keys of a chart section (the table's own, a `kumbu:chart` view's, `kumbu.chart()`'s):

```yaml
chart:
  type: xy
  x: time [s]
  lines:
    690 °C target: 690
    Upper limit: 750 right
  events:
    burner off: 120
    sensor swapped: 300..420
  events from: ^runlog
```

- **`lines`:** a label and a value on the value axis, drawn as a dashed horizontal line across the plot with its label at its right end. `right` after the value puts it on the right axis where the chart has two. A line's value counts toward its axis's range, so a limit the data doesn't reach is still in sight.
- **`events`:** a label and an x value, drawn as a dashed vertical line with its label at the top; `from..until` draws a shaded span. The value is read as the x axis reads it: a number, a date or date-time on a date axis, a category's label on a bar or line chart.
- **`events from: ^id`:** the events are the rows of the table with that block id in the same note as the chart's table (for a CSV chart, in the note with the comment): first column the x value, second the label, third (optional) where the span ends. By position, not by name: headers are in the writer's language.
- An event or line that can't be read (a date on a number axis, an unknown category) is left out, never refused, as everything in the section.
- In the table editor's chart view: **Limit lines** and **Events** lists, each row a label and its value (events: from, until), with Add and Remove, and **Events from table** as a block id. Every change is a step of the editor's Undo.
- Inks: muted grey (`#666666`) lines and labels; spans a 7 % black wash. Colour stays for series.

**Why chart keys:** a finding belongs to the chart that shows it, written beside its other settings, readable to Obsidian users and agents as text. Grafana annotations and Plotly's `add_vline`/`add_vrect` are the models; the table form is for a run log kept anyway.

## 4. Charts from a CSV file (D6, ADR 0112)

```markdown
<!-- kumbu:chart -->
![[runs/xc001.csv]]
```

A `kumbu:chart` comment right above an embed of a `.csv` or `.tsv` file draws the file as a chart, exactly as above a table's embed (ADR 0091): empty, the first guess (dates as the x axis of an xy chart, every column of numbers a series); with keys, the view they set out.

- The file is read by the reader's rights, as the lightbox reads it; delimiter as the CSV preview detects it (`.tsv` by tab). Every record, not the preview's first 1,000: the cap stays the preview's.
- **Values:** numbers with a decimal point and an exponent (`1.5e-3`); in a semicolon file, numbers with a decimal comma (`12,5`), as German and French exports write them; ISO dates and date-times with a `T` or a space, optionally a zone; `29.11.2026`.
- **Size:** files up to 20 MB are drawn; a larger one says so and offers to open the file.
- **Thinning:** a line or xy series with more points than about two per pixel of the plot's width (1,300 at the editor's 720 px) is thinned with LTTB (largest triangle three buckets), which keeps peaks and drops: the 690 → 550 °C fall stays visible. A line chart thins each unbroken run of values on its own, so a gap stays a gap. Thinned series draw their line without markers (a marker per point is noise past a few hundred); a chart with no more than 200 points per series keeps them. The chart's data table lists the first 1,000 rows and says how many there are. The same thinning applies to every chart, a table's and a query's too.
- The embed card names the file (`↳ xc001.csv`) as its way in; its chart is read again when the note is opened, not polled (a file isn't a note: no version poll).

**Why static thinning now:** 100,000 points as SVG paths are megabytes of DOM per chart; two points per pixel is the most a screen shows. The TypeScript LTTB is the import filters' Python one's twin. Zoom with thinning per visible window is D5's, later.

## 5. A DataFrame's output as a table you work with (D3, ADR 0113)

A table shown by a block (`kumbu.show(df)` or a last expression) gains:

- **Sort and filter** as a table's Read view (ADR 0089): a click on a header sorts, the filter row filters (`contains`, or `>`, `>=`, `<`, `<=`, `=`, `!=`). Not kept: the output is the run's, a rerun starts it fresh.
- **Pages** of 100 rows past 100 (`Rows 101–200 of 1,000`, Previous, Next). The page still gets at most 1,000 rows from Python (preview spec §5.2), as today.
- **Insert as table:** the rows as shown (sorted, filtered, every page) as a Markdown table right below the block (after its kept output, where there is one), with a settings comment giving numbers the `number` format and dates (all at midnight) the `date` format, so formulas and charts work on it. Cells are written inert, as Keep output writes them (audit 0.8.0 D6). Edit mode only, as Keep output; one note version.
- **Chart…:** opens the table editor's chart view on the frame, in a dialog: type, x, series, axes, limits and events as for a table; Download and Save SVG or PNG; **Insert as table with chart** writes the table with that chart in its settings.

## 6. `kumbu.chart()` (D4, ADR 0113)

```python
kumbu.chart(df, x="time", y=["T_hot", "T_cold"], kind="line", title="Burner test",
            right=["p"], lines={"690 °C target": 690}, events={"burner off": 120})
kumbu.chart({"xc001": run1, "xc002": run2}, x="time", y="T_hot", align="start")
```

- `data`: a DataFrame, or several as a dict (named by key) or list (`run 1`, `run 2`). `x`: a column name (default the index); `y`: a name or names (default every numeric column but x); `kind`: `line` (an xy chart where x is numbers or dates, a category line chart otherwise), `xy`, `bar`, `pie`; `right`: series on the second axis; `title`, `lines`, `events` as §3, `y_min`/`y_max`.
- **Several frames** draw each frame's series as `T_hot (xc001)`, `T_hot (xc002)`. `align="start"` shifts every frame's x to start at 0 (dates become seconds since the frame's first): runs started at different times overlay for comparison.
- It draws in the output with the renderer tables use, with the data table and its tooltips; up to 100,000 rows (thinned as §4) instead of a flat matplotlib PNG.
- **Keep output** writes the chart's data as a table with a fresh block id and a `kumbu:chart` block right below it naming that table in this note, all inside the kept output: the chart stays live and readable to agents. More than 1,000 rows are thinned to at most 1,000 for keeping (LTTB per series, a row kept whole), and the output text says so.
- Names, titles and labels from Python are made inert as Keep output does, and can't end the chart comment (`-->` is dropped).

**Why Kumbu²'s renderer:** the chart is the same as a table's (tooltips, legend, units, limits), its data is in the note, and an agent reads the kept table instead of a PNG.

## 7. Manual verification

1. A table with headers `time [s]`, `T_hot [°C]`, `T_cold [°C]`: chart in the table editor shows `°C` over the axis, `time (s)` under it, tooltips `690 °C`, legend `T_hot`.
2. Add a limit line 690 and an event span 300..420 in the chart view; Copy chart block; paste into another note; Read mode draws both.
3. `events from: ^runlog` with a three-column table: spans and marks appear.
4. Upload a 100,000-row CSV (semicolon, decimal comma); `<!-- kumbu:chart -->` above `![[file.csv]]`: draws within a second, the drop is visible, the data table says 1,000 of 100,000.
5. `kumbu.show(df)` with 500 rows: sort by a column, filter `>600`, page through, Insert as table; the table has formats and charts.
6. Chart… on the output, choose xy, Insert as table with chart.
7. `kumbu.chart({...two runs...}, align="start")`: the runs overlay from 0; Keep output; Read mode shows the kept table and the live chart; rerun and keep again replaces both.
