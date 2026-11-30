// SPDX-License-Identifier: AGPL-3.0-or-later
import { dateOf, parseFormat, rawNumber } from "./columnFormats";
import type { ChartType } from "./chartSettings";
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
export type Series = { name: string; colour: string; format: string };

export type Plot =
  | { type: "bar" | "line"; title: string; x: Axis; categories: string[]; series: (Series & { values: (number | null)[] })[] }
  | { type: "xy"; title: string; x: Axis; series: (Series & { points: [number, number][] })[] }
  | { type: "pie"; title: string; x: Axis; series: Omit<Series, "colour"> | null; slices: { label: string; value: number; colour: string }[] };

const numberOf = (raw: string) => (rawNumber.test(raw.trim()) ? Number(raw.trim()) : null);

/** A date's time on an xy chart's axis: a table's date, or a query result's date with a time (no zone, read as UTC). */
const dateTimeRaw = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?$/;
const timeOf = (raw: string) => dateOf(raw)?.getTime() ?? (dateTimeRaw.test(raw) ? Date.parse(`${raw.slice(0, 23)}Z`) : null);

/** The table's chart as data; a table without one draws its guess (`guessChart`). */
export function plotOf(t: Table): Plot {
  if (!t.chart) t = guessChart(t);
  const type: ChartType = t.chart!.type;
  const title = t.chart!.title;
  const body = t.rows.slice(1);
  const name = (c: number) => t.rows[0].cells[c].trim();
  const xAt = t.columns.findIndex((c) => c.chart === "x");
  const x: Axis = xAt < 0 ? { name: "Row", format: "" } : { name: name(xAt), format: t.columns[xAt].format };
  const series = t.columns.flatMap((c, i) => (c.chart === undefined || c.chart === "x" ? [] : [i])).map((c, n) => ({
    column: c,
    name: name(c),
    colour: t.columns[c].chart || PALETTE[n % PALETTE.length],
    format: t.columns[c].format,
  }));
  const label = (r: number) => (xAt < 0 ? String(r + 1) : body[r].cells[xAt].trim());

  if (type === "xy") {
    const date = parseFormat(x.format).kind === "date";
    const xOf = (r: number) => {
      if (xAt < 0) return r + 1;
      const raw = body[r].cells[xAt].trim();
      return date ? timeOf(raw) : numberOf(raw);
    };
    return {
      type,
      title,
      x,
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
  }
  if (type === "pie") {
    const first = series[0];
    if (!first) return { type, title, x, series: null, slices: [] };
    const all = body.flatMap((row, r) => {
      const v = numberOf(row.cells[first.column]);
      return v !== null && v > 0 ? [{ label: label(r), value: v }] : [];
    });
    const kept = all.length > MAX_SLICES ? all.slice(0, MAX_SLICES - 1) : all;
    if (kept.length < all.length) kept.push({ label: "Other", value: all.slice(MAX_SLICES - 1).reduce((n, s) => n + s.value, 0) });
    return { type, title, x, series: { name: first.name, format: first.format }, slices: kept.map((s, i) => ({ ...s, colour: PALETTE[i] })) };
  }
  return {
    type,
    title,
    x,
    categories: body.map((_, r) => label(r)),
    series: series.map(({ column, ...s }) => ({ ...s, values: body.map((row) => numberOf(row.cells[column])) })),
  };
}

const numeric = (entry: string) => ["number", "currency", "percent"].includes(parseFormat(entry).kind);

/**
 * A first chart for a table (spec §4.1): a bar chart, x the first column that isn't numbers, every column of numbers a
 * series in the palette's order. A column is numbers by its format, or where every cell it has is a number. A column of
 * dates is a measurement series' time: then an xy chart over the first of them (ADR 0063).
 */
export function guessChart(t: Table): Table {
  const names = t.rows[0].cells.map((c) => c.trim());
  const usable = (c: number) => names[c] !== "" && names.indexOf(names[c]) === c;
  const isNumbers = (c: number) => {
    const cells = t.rows.slice(1).map((r) => r.cells[c].trim()).filter((v) => v !== "");
    return numeric(t.columns[c].format) || (cells.length > 0 && cells.every((v) => numberOf(v) !== null));
  };
  const dates = t.columns.findIndex((col, c) => usable(c) && parseFormat(col.format).kind === "date");
  let next = setChart(t, { type: dates >= 0 ? "xy" : "bar", title: "" });
  const x = dates >= 0 ? dates : t.columns.findIndex((_, c) => usable(c) && !isNumbers(c));
  if (x >= 0) next = setColumnChart(next, x, "x");
  let n = 0;
  t.columns.forEach((_, c) => {
    if (c !== x && usable(c) && isNumbers(c)) next = setColumnChart(next, c, PALETTE[n++ % PALETTE.length]);
  });
  return next;
}
