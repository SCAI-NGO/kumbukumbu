// SPDX-License-Identifier: AGPL-3.0-or-later
import { i18n } from "../../i18n/i18n";
import { dateOf, parseFormat, rawNumber } from "./columnFormats";
import { markOf, type ChartType, type Limit, type Mark, type YRange } from "./chartSettings";
import { setChart, setColumnChart, type Table } from "./tableModel";

/**
 * What a chart draws (chart preview spec §4): the table's raw values read as numbers (ADR 0052), a cell that isn't one a
 * gap. No React and no DOM; the chart's SVG and its table of data are both drawn from this.
 */

/** The categorical palette, in the fixed order series take it (validated for the light surface charts draw on). */
export const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"] as const;

/** A pie's slices past this many fold into Other. */
const MAX_SLICES = 8;

/** `unit` only where the column's header names one (`time [s]`, ADR 0110). */
export type Axis = { name: string; format: string; unit?: string };
/** `right` only where the series is drawn against the right value axis, which only lines and xy charts have. */
export type Series = { name: string; colour: string; format: string; right?: true; unit?: string };

/** An event as drawn: where it is on the x axis (a category's index on a bar or line chart), and where its span ends. */
export type PlotEvent = { label: string; from: number; to?: number };

/** A chart's limit lines and events (ADR 0111), there only where it has any. */
type PlotMarks = { lines?: Limit[]; events?: PlotEvent[] };

/** Why a chart has nothing to draw, and what the person does about it ("the error is the way in"). */
export type Empty = { reason: string; fix: string };

/**
 * A zoomed chart's window (ADR 0140): an xy chart's x range, or the first and last of a line chart's categories it
 * shows, counted in the whole chart's.
 */
type Window = [number, number];

/** `y`, `y2` and `empty` are there only where set: the value axes' own ends, and why nothing is drawn. */
export type Plot = (
  | ({ type: "bar" | "line"; title: string; x: Axis; categories: string[]; series: (Series & { values: (number | null)[] })[]; y?: YRange; y2?: YRange; window?: Window } & PlotMarks)
  | ({ type: "xy"; title: string; x: Axis; series: (Series & { points: [number, number][] })[]; y?: YRange; y2?: YRange; window?: Window } & PlotMarks)
  | { type: "pie"; title: string; x: Axis; series: Omit<Series, "colour"> | null; slices: { label: string; value: number; colour: string }[]; rotation?: number }
) & { empty?: Empty };

/** A number as a chart reads it: a raw number (ADR 0052), or one with an exponent as instruments write them (`1.5e-3`). */
const exponent = /^-?\d+(\.\d+)?[eE][-+]?\d+$/;
export const numberOf = (raw: string) => {
  const v = raw.trim();
  return rawNumber.test(v) || exponent.test(v) ? Number(v) : null;
};

/** Markdown's escapes read as the characters they stand for: a header as the reader sees it. */
const unescaped = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");

/**
 * A column's header as a chart names it (ADR 0110): a unit in square brackets at its end (`T_hot [°C]`, up to 16
 * characters, none of them a bracket) is the column's unit, the rest its name; Markdown's escapes read.
 */
export function headerOf(raw: string): { name: string; unit?: string } {
  const text = unescaped(raw.trim());
  const m = /^(.*?\S)[ \t]?\[([^[\]]{1,16})\]$/.exec(text);
  return m && m[2].trim() !== "" ? { name: m[1], unit: m[2].trim() } : { name: text };
}

/**
 * A date's time on an xy chart's axis: a raw date (ADR 0052), a query result's date with a time (no zone, read as UTC),
 * or a date as people write it with dots, day first (29.11.2026). Slashes are left out: 01/02/2026 is a different day
 * in different places.
 */
const dateTimeRaw = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,7})?)?)(Z|[+-]\d{2}:?\d{2})?$/;
const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
export function timeOf(raw: string): number | null {
  const d = dotted.exec(raw);
  if (d) return dateOf(`${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`)?.getTime() ?? null;
  const date = dateOf(raw);
  if (date) return date.getTime();
  // A date with a time (a CSV's, with a space too); without a zone read as UTC, with one at its offset.
  const t = dateTimeRaw.exec(raw);
  if (!t) return null;
  const zone = t[3] === undefined || t[3] === "Z" ? "Z" : `${t[3].slice(0, 3)}:${t[3].slice(-2)}`;
  const time = Date.parse(`${t[1]}T${t[2].slice(0, 12)}${zone}`);
  return Number.isNaN(time) ? null : time;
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

/** Where an event's value lies on the x axis: as the axis reads its values, or a category by its label; null where it can't. */
function eventsOf(marks: Mark[], xOf: (raw: string) => number | null): PlotEvent[] {
  return marks.flatMap((m) => {
    const from = xOf(m.at);
    if (from === null) return [];
    const to = m.until === undefined ? null : xOf(m.until);
    return [{ label: m.label, from, ...(to !== null ? { to } : {}) }];
  });
}

/**
 * The table's chart as data; a table without one draws its guess (`guessChart`). `eventRows`: the body of the table
 * `events from` names (x, label, until), where the caller found it.
 */
export function plotOf(t: Table, { eventRows = [] }: { eventRows?: string[][] } = {}): Plot {
  if (!t.chart) t = guessChart(t);
  const type: ChartType = t.chart!.type;
  const title = t.chart!.title;
  const body = t.rows.slice(1);
  const header = (c: number) => headerOf(t.rows[0].cells[c]);
  const name = (c: number) => header(c).name;
  const unit = (c: number) => (header(c).unit !== undefined ? { unit: header(c).unit } : {});
  const xAt = t.columns.findIndex((c) => c.chart === "x");
  const x: Axis = xAt < 0 ? { name: i18n.t("blocks.chart.row"), format: "" } : { name: name(xAt), format: t.columns[xAt].format, ...unit(xAt) };
  const marks = [...(t.chart!.events ?? []), ...eventRows.flatMap((r) => [markOf((r[1] ?? "").trim(), (r[0] ?? "").trim() + ((r[2] ?? "").trim() ? `..${r[2].trim()}` : ""))].filter((m) => m !== null))];
  const limits = (events: PlotEvent[]) => ({ ...(t.chart!.lines?.length ? { lines: t.chart!.lines } : {}), ...(events.length ? { events } : {}) });
  // A second value axis is a line's or a point's: bars measure from one zero, so two scales would make their lengths lie.
  const twoAxes = type === "line" || type === "xy";
  const y = { ...(t.chart!.y ? { y: t.chart!.y } : {}), ...(twoAxes && t.chart!.y2 ? { y2: t.chart!.y2 } : {}) };
  const series = t.columns.flatMap((c, i) => (c.chart === undefined || c.chart === "x" ? [] : [i])).map((c, n) => ({
    column: c,
    name: name(c),
    colour: t.columns[c].chart || PALETTE[n % PALETTE.length],
    format: t.columns[c].format,
    ...(twoAxes && t.columns[c].axis === "right" ? { right: true as const } : {}),
    ...unit(c),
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
      ...limits(eventsOf(marks, (raw) => (date ? timeOf(raw) : numberOf(raw)))),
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
    const pie: Plot = { type, title, x, series: { name: first.name, format: first.format, ...(first.unit ? { unit: first.unit } : {}) }, slices: kept.map((s, i) => ({ ...s, colour: PALETTE[i] })), ...rotation };
    return kept.length ? pie : { ...pie, empty: noNumbers([first.name], true) };
  }
  const categories = body.map((_, r) => label(r));
  const plot: Plot = {
    type,
    title,
    x,
    ...y,
    ...limits(eventsOf(marks, (raw) => (categories.indexOf(raw) < 0 ? null : categories.indexOf(raw)))),
    categories,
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

/**
 * A first chart for a CSV file (ADR 0112): as a table's, but where no column is dates or words and the first column's
 * numbers rise, an xy chart over it: a measurement's time or position, which a bar per row would draw as 100,000 bars.
 */
export function guessCsvChart(t: Table): Table {
  const g = guessChart(t);
  if (g.chart!.type !== "bar" || g.columns.some((c) => c.chart === "x") || t.rows.length < 3) return g;
  const first = t.rows.slice(1).map((r) => numberOf(r.cells[0] ?? ""));
  if (first.some((v, i) => v === null || (i > 0 && v <= first[i - 1]!))) return g;
  // The other series take the palette from its start again, as they would have with x chosen first.
  let next = setColumnChart(setChart(g, { ...g.chart!, type: "xy" }), 0, "x");
  let n = 0;
  next.columns.forEach((c, i) => {
    if (c.chart !== undefined && c.chart !== "x") next = setColumnChart(next, i, PALETTE[n++ % PALETTE.length]);
  });
  return next;
}
