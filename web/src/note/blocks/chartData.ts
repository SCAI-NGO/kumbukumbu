// SPDX-License-Identifier: AGPL-3.0-or-later
import { i18n } from "../../i18n/i18n";
import { dateOf, parseFormat, rawNumber } from "./columnFormats";
import type { ChartType, YRange } from "./chartSettings";
import { setChart, setColumnChart, type Table } from "./tableModel";

/**
 * What a chart draws (chart preview spec §4): the table's raw values read as numbers (ADR 0052), a cell that isn't one a
 * gap. No React and no DOM; the chart's SVG and its table of data are both drawn from this.
 */

/** The categorical palette, in the fixed order series take it (validated for the light surface charts draw on). */
export const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"] as const;

/** A pie's slices past this many fold into Other. */
const MAX_SLICES = 8;

export type Axis = { name: string; format: string };
/** `right` only where the series is drawn against the right value axis, which only lines and xy charts have. */
export type Series = { name: string; colour: string; format: string; right?: true };

/** Why a chart has nothing to draw, and what the person does about it ("the error is the way in"). */
export type Empty = { reason: string; fix: string };

/** `y`, `y2` and `empty` are there only where set: the value axes' own ends, and why nothing is drawn. */
export type Plot = (
  | { type: "bar" | "line"; title: string; x: Axis; categories: string[]; series: (Series & { values: (number | null)[] })[]; y?: YRange; y2?: YRange }
  | { type: "xy"; title: string; x: Axis; series: (Series & { points: [number, number][] })[]; y?: YRange; y2?: YRange }
  | { type: "pie"; title: string; x: Axis; series: Omit<Series, "colour"> | null; slices: { label: string; value: number; colour: string }[]; rotation?: number }
) & { empty?: Empty };

const numberOf = (raw: string) => (rawNumber.test(raw.trim()) ? Number(raw.trim()) : null);

/**
 * A date's time on an xy chart's axis: a raw date (ADR 0052), a query result's date with a time (no zone, read as UTC),
 * or a date as people write it with dots, day first (29.11.2026). Slashes are left out: 01/02/2026 is a different day
 * in different places.
 */
const dateTimeRaw = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?$/;
const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
export function timeOf(raw: string): number | null {
  const d = dotted.exec(raw);
  if (d) return dateOf(`${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`)?.getTime() ?? null;
  return dateOf(raw)?.getTime() ?? (dateTimeRaw.test(raw) ? Date.parse(`${raw.slice(0, 23)}Z`) : null);
}

/** Whether column `c` is dates: by its format, or where every cell it has is a date. */
function isDates(t: Table, c: number) {
  if (parseFormat(t.columns[c].format).kind === "date") return true;
  const cells = t.rows.slice(1).map((r) => r.cells[c].trim()).filter((v) => v !== "");
  return cells.length > 0 && cells.every((v) => timeOf(v) !== null);
}

const noSeries = (): Empty => ({ reason: i18n.t("blocks.chart.noSeries"), fix: i18n.t("blocks.chart.tickSeries") });

/** Why series with these numbers draw nothing: none of them has a number (`positive`: above zero). */
function noNumbers(names: string[], positive = false): Empty {
  return {
    reason:
      names.length === 1
        ? i18n.t(positive ? "blocks.chart.noPositiveIn" : "blocks.chart.noNumbersIn", { name: names[0] })
        : i18n.t(positive ? "blocks.chart.noPositiveAny" : "blocks.chart.noNumbersAny"),
    fix: i18n.t("blocks.chart.chooseNumbers"),
  };
}

/** The table's chart as data; a table without one draws its guess (`guessChart`). */
export function plotOf(t: Table): Plot {
  if (!t.chart) t = guessChart(t);
  const type: ChartType = t.chart!.type;
  const title = t.chart!.title;
  const body = t.rows.slice(1);
  const name = (c: number) => t.rows[0].cells[c].trim();
  const xAt = t.columns.findIndex((c) => c.chart === "x");
  const x: Axis = xAt < 0 ? { name: i18n.t("blocks.chart.row"), format: "" } : { name: name(xAt), format: t.columns[xAt].format };
  // A second value axis is a line's or a point's: bars measure from one zero, so two scales would make their lengths lie.
  const twoAxes = type === "line" || type === "xy";
  const y = { ...(t.chart!.y ? { y: t.chart!.y } : {}), ...(twoAxes && t.chart!.y2 ? { y2: t.chart!.y2 } : {}) };
  const series = t.columns.flatMap((c, i) => (c.chart === undefined || c.chart === "x" ? [] : [i])).map((c, n) => ({
    column: c,
    name: name(c),
    colour: t.columns[c].chart || PALETTE[n % PALETTE.length],
    format: t.columns[c].format,
    ...(twoAxes && t.columns[c].axis === "right" ? { right: true as const } : {}),
  }));
  const label = (r: number) => (xAt < 0 ? String(r + 1) : body[r].cells[xAt].trim());

  const numbers = (c: number) => body.some((row) => numberOf(row.cells[c]) !== null);
  const names = series.map((s) => s.name);

  if (type === "xy") {
    // A column of dates is the axis's time, its format the date's however its cells are written.
    const date = xAt >= 0 && isDates(t, xAt);
    if (date) x.format = "date";
    const xOf = (r: number) => {
      if (xAt < 0) return r + 1;
      const raw = body[r].cells[xAt].trim();
      return date ? timeOf(raw) : numberOf(raw);
    };
    const plot: Plot = {
      type,
      title,
      x,
      ...y,
      series: series.map(({ column, ...s }) => ({
        ...s,
        points: body
          .flatMap((row, r): [number, number][] => {
            const [px, py] = [xOf(r), numberOf(row.cells[column])];
            return px === null || py === null ? [] : [[px, py]];
          })
          .sort((a, b) => a[0] - b[0]),
      })),
    };
    if (plot.series.some((s) => s.points.length)) return plot;
    if (!series.length) return { ...plot, empty: noSeries() };
    if (xAt >= 0 && !body.some((_, r) => xOf(r) !== null))
      return { ...plot, empty: { reason: i18n.t("blocks.chart.xEmpty", { name: x.name }), fix: i18n.t("blocks.chart.writeDates") } };
    if (!series.some((s) => numbers(s.column))) return { ...plot, empty: noNumbers(names) };
    return { ...plot, empty: { reason: i18n.t("blocks.chart.noRow"), fix: i18n.t("blocks.chart.fillIn", { name: x.name }) } };
  }
  if (type === "pie") {
    const first = series[0];
    if (!first) return { type, title, x, series: null, slices: [], empty: noSeries() };
    const all = body.flatMap((row, r) => {
      const v = numberOf(row.cells[first.column]);
      return v !== null && v > 0 ? [{ label: label(r), value: v }] : [];
    });
    const kept = all.length > MAX_SLICES ? all.slice(0, MAX_SLICES - 1) : all;
    if (kept.length < all.length) kept.push({ label: i18n.t("blocks.chart.other"), value: all.slice(MAX_SLICES - 1).reduce((n, s) => n + s.value, 0) });
    const rotation = t.chart!.rotation ? { rotation: t.chart!.rotation } : {};
    const pie: Plot = { type, title, x, series: { name: first.name, format: first.format }, slices: kept.map((s, i) => ({ ...s, colour: PALETTE[i] })), ...rotation };
    return kept.length ? pie : { ...pie, empty: noNumbers([first.name], true) };
  }
  const plot: Plot = {
    type,
    title,
    x,
    ...y,
    categories: body.map((_, r) => label(r)),
    series: series.map(({ column, ...s }) => ({ ...s, values: body.map((row) => numberOf(row.cells[column])) })),
  };
  if (plot.series.some((s) => s.values.some((v) => v !== null))) return plot;
  return { ...plot, empty: series.length ? noNumbers(names) : noSeries() };
}

const numeric = (entry: string) => ["number", "currency", "percent"].includes(parseFormat(entry).kind);

/**
 * A first chart for a table (spec §4.1): a bar chart, x the first column that isn't numbers, every column of numbers a
 * series in the palette's order. A column is numbers by its format, or where every cell it has is a number. A column of
 * dates (by its format, or every cell a date) is a measurement series' time: then an xy chart over the first of them
 * (ADR 0063).
 */
export function guessChart(t: Table): Table {
  const names = t.rows[0].cells.map((c) => c.trim());
  const usable = (c: number) => names[c] !== "" && names.indexOf(names[c]) === c;
  const isNumbers = (c: number) => {
    const cells = t.rows.slice(1).map((r) => r.cells[c].trim()).filter((v) => v !== "");
    return numeric(t.columns[c].format) || (cells.length > 0 && cells.every((v) => numberOf(v) !== null));
  };
  const dates = t.columns.findIndex((_, c) => usable(c) && isDates(t, c));
  let next = setChart(t, { type: dates >= 0 ? "xy" : "bar", title: "" });
  const x = dates >= 0 ? dates : t.columns.findIndex((_, c) => usable(c) && !isNumbers(c));
  if (x >= 0) next = setColumnChart(next, x, "x");
  let n = 0;
  t.columns.forEach((_, c) => {
    if (c !== x && usable(c) && isNumbers(c)) next = setColumnChart(next, c, PALETTE[n++ % PALETTE.length]);
  });
  return next;
}
