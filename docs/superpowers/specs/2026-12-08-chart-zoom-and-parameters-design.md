# Chart zoom and parameters as controls (D5, D9)

- **Date:** 2026-12-08
- **Items:** gap report D5 (zoom a chart) and D9 (a python block's parameters as controls), Run 2 stream WS-E
- **Decided by:** the maintainer approved the defaults below on 2026-12-08
- **ADRs:** [0140](../../adr/0140-a-chart-zooms-to-a-window-on-this-device.md), [0141](../../adr/0141-colab-form-parameters-are-controls-in-the-block-bar.md)

## D5 · Zoom

**Interaction.** On a computer, drag across the plot to zoom to that x range; a double-click shows the whole chart again. On the phone, pinch to zoom; a double tap shows the whole chart again. While zoomed, a small "Reset zoom" chip sits at the picture's top right. A drag shorter than 6 px of the picture is a click, so a click on a mark still shows its tooltip. A zoom never goes past the chart's own x range, and one that takes in the whole range is no zoom. The picture keeps vertical scrolling for a finger (`touch-action: pan-y`), so a page still scrolls over a chart.

*Why drag and pinch:* they are the gestures Grafana, Plotly and every phone map teach; a toolbar of zoom buttons would cost room in every chart for a feature most charts never need.

**Which charts.** Line and xy charts, wherever they are drawn: a table's chart embed, a CSV embed (ADR 0112), `kumbu.chart()`'s output (ADR 0113), a query's chart and the table editor's chart view. Bar and pie charts don't zoom: a bar chart's categories are few, and a slice has no x range.

**How it draws.** The plot is cut to the window before it is drawn (`chartZoom.ts`):
- an xy chart keeps the points within the window and the points where each line crosses the window's ends, so a line runs to the plot's edge and its value there counts toward the axis;
- a line chart keeps the categories whose middle lies in the window (at least two), its events moved with them.

So the value axis rescales to the window's values by itself, and LTTB (ADR 0112) thins the window again at about two points a pixel: zooming into 100,000 points shows the detail thinning hid. Limit lines still count toward their axis (ADR 0111), so a limit stays in sight when the window's values don't reach it, as in Grafana. Ends of the value axis the person set stay as set.

**Where the zoom is kept.** Per device, per chart (`useDeviceState`, key `chart:<table or file path>#…~<hash of the chart comment>`), never in the note: a zoom is a way of looking, as a table's sort is (ADR 0089). `kumbu.chart()`'s output before it is kept, the query chart and the table editor keep it as long as they are shown. Print draws the whole chart (`usePrinting`), and the editor's exports (SVG, PNG) are always the whole chart. Publishing doesn't draw charts today; when it does, it draws the whole chart.

## D9 · Parameters as controls

**Syntax.** Colab's forms, verbatim, so a Colab notebook opened as a note (ADR 0114) shows its controls:

| Code | Control |
|---|---|
| `shape = "sine"  # @param ["sine", "square"]` | dropdown (strings or numbers; Colab's `{allow-input: true}` after the list is read and the list offered) |
| `f = 300  # @param {type:"slider", min:10, max:600, step:10}` | slider |
| `smooth = True  # @param {type:"boolean"}` | switch |
| `label = "Run A"  # @param {type:"string"}` | text field |
| `gain = 1.5  # @param {type:"number"}`, `{type:"integer"}` | number field |

Only a top-level assignment (no indent) of a literal the control can show counts: a string in either quotes, a number, `True` or `False`. Colab's other types (`date`, `raw`) and the gap report's shorter `{min, max, step}` stay code, so there is only one syntax. `#@param` without spaces reads too, as Colab writes it.

**Where.** In the block's bar, Read mode only, below Run; Write mode shows the code. Not where the block doesn't run (an embedded note, a presentation, a published page).

**Changing a value.**
- A dropdown or switch counts at once, a slider when it is let go (pointer up, key up or leaving it), a field one second after its last key, or on Enter, or on leaving it. An invalid number stays in the field, marked, and counts for nothing.
- The value is written into the block's line as one version of the note: only the value's text changes, a string in the quotes it had, a container's prefix (`> `) kept. The write goes as Keep output's does: after the editor has settled, on the note's version, with the conflict's sentence where the note changed elsewhere. Writes of quick changes go one after the other.
- Then the block runs with the new value.
- Later blocks of the note whose code names the parameter get D1's out-of-date mark on their kept output ("Out of date: f changed above"), count for "Run out-of-date blocks", and are not run by themselves. The mark lasts until the block runs again or the page is reloaded: it is about this session's Python, which holds the old value's results.

**Readers.** A member who may only read the note changes a value and runs with it in their browser; nothing is written, and a "Not saved" pill says so (its tooltip says why).

**Print.** The controls print as one line of text, `shape = "square" · f = 450`, their current values.

## Manual verification

1. A table of 5,000 rows with an xy chart, embedded with `<!-- kumbu:chart -->`: drag across a part, the axis and the curve's detail follow; Reset zoom and a double-click show all; reload, the zoom is still there; Print shows the whole chart.
2. On the phone: pinch the same chart, double tap to go back; scroll the page over the chart with one finger.
3. A bar chart: dragging does nothing.
4. A python block with each of the five forms: change each control, the note's text changes on its line only (History shows one version per change), the block reruns; a later block with kept output that uses the value shows "Out of date: … changed above", Run out-of-date blocks runs it.
5. The same note as a reader without write rights: the value runs, "Not saved" shows, the note is not written.
6. Open a Colab notebook with forms through Open .ipynb as note: its controls show.
