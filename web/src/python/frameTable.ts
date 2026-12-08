// SPDX-License-Identifier: AGPL-3.0-or-later
// A DataFrame from a block's output as a table of the note's (ADR 0113): what Insert as table writes, what Chart… and
// kumbu.chart() draw, and what Keep output keeps of a chart. No React; the cells are written inert, as Keep output's.
import { lttb } from "../note/blocks/lttb";
import { CHART_TYPES, limitOf, markOf, rangeOf, type ChartSettings, type Limit, type Mark } from "../note/blocks/chartSettings";
import { withChart, type Row, type Table } from "../note/blocks/tableModel";
import type { Column, Frame } from "./columns";
import { cell, shown } from "./keepOutput";

/** A number as a raw value (ADR 0052): never with an exponent, which no format reads. */
export function numberText(v: number): string {
  const s = String(v);
  return /e/i.test(s) ? v.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 }) : s;
}

const midnight = /^(\d{4}-\d\d-\d\d)T00:00:00(\.0+)?$/;

/** A column's dates written as dates where all of them are at midnight; with a time they stay as Python wrote them. */
const asDates = (c: Column) => c.kind === "date" && c.values.every((v) => v === null || (typeof v === "string" && midnight.test(v)));

function cellOf(v: Column["values"][number], dates: boolean): string {
  if (v === null) return "";
  if (typeof v === "number") return numberText(v);
  if (typeof v === "boolean") return v ? "True" : "False";
  if (dates) return midnight.exec(v)![1];
  return cell(v);
}

/**
 * The frame as a table: its column names and cells inert, numbers in the `number` format and dates at midnight in the
 * `date` one, so formulas and charts work on it. `rows`: which of the frame's rows, in that order (all by default);
 * `chart`: its chart, naming columns as Python does (they are made inert as the header is).
 */
export function frameTable(frame: Frame, rows?: number[], chart?: ChartSettings | null): Table {
  const { columns } = frame;
  const count = columns[0]?.values.length ?? 0;
  const order = rows ?? Array.from({ length: count }, (_, r) => r);
  const dates = columns.map(asDates);
  const line = (cells: string[]): Row => ({ cells, extra: [], source: null, opened: cells, cr: false });
  const table: Table = {
    settings: null,
    chart: null,
    rows: [line(columns.map((c) => cell(c.name))), ...order.map((r) => line(columns.map((c, i) => cellOf(c.values[r] ?? null, dates[i]))))],
    columns: columns.map((c, i) => ({ origin: null, align: c.kind === "number" ? ("right" as const) : ("none" as const), format: c.kind === "number" ? "number" : dates[i] ? "date" : "" })),
    delimiter: null,
    lead: true,
    trail: true,
    cr: false,
  };
  if (!chart) return table;
  const named = (n: string) => cell(n);
  return withChart(table, {
    ...chart,
    x: chart.x === null ? null : named(chart.x),
    series: chart.series.map(([n, colour]) => [named(n), colour]),
    ...(chart.right ? { right: chart.right.map(named) } : {}),
  });
}

/**
 * The rows to keep of a chart's frame, at most `budget` (ADR 0113): null where it has no more. Each series is thinned
 * with LTTB over x to its share of the budget, and a row any series keeps is kept whole, in the frame's order; a series
 * of rows without x or a value (another run's, overlaid) thins only its own.
 */
export function thinnedRows(frame: Frame, x: string | null, series: string[], budget: number): number[] | null {
  const count = frame.columns[0]?.values.length ?? 0;
  if (count <= budget) return null;
  const col = (name: string) => frame.columns.find((c) => c.name === name);
  const xs = x === null ? null : col(x);
  const xOf = (r: number) => {
    const v = xs ? xs.values[r] : r;
    return typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  };
  const kept = new Set<number>();
  const share = Math.max(3, Math.floor(budget / Math.max(1, series.length)));
  for (const name of series) {
    const c = col(name);
    if (!c) continue;
    const rows = c.values.flatMap((v, r) => (typeof v === "number" && Number.isFinite(xOf(r)) ? [r] : []));
    const points = rows.map((r) => [xOf(r), c.values[r] as number] as [number, number]);
    for (const i of lttb(points, share)) kept.add(rows[i]);
  }
  return [...kept].sort((a, b) => a - b).slice(0, budget);
}

/** Text from Python for a chart's settings: as a table shows it, and never what opens or closes an HTML comment. */
const settingText = (s: string) => shown(s.replace(/<!--|--!?>/g, " ")).replace(/\s+/g, " ").trim();

/** A chart's settings from Python made safe to write in a `kumbu:chart` comment and draw (ADR 0113). */
export function safeChart(c: ChartSettings): ChartSettings {
  return {
    ...c,
    title: settingText(c.title),
    ...(c.lines ? { lines: c.lines.map((l) => ({ ...l, label: settingText(l.label) })) } : {}),
    ...(c.events ? { events: c.events.map((m) => ({ ...m, label: settingText(m.label), at: settingText(m.at), ...(m.until !== undefined ? { until: settingText(m.until) } : {}) })) } : {}),
  };
}

/** The most rows Keep output writes of a chart: past it, the table is thinned (ADR 0113). */
export const KEPT_ROWS = 1000;

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

/**
 * `kumbu.chart()`'s settings as the page takes them (ADR 0113): only what names a column of `frame`, a known type, and
 * limits and events that read; made safe for the chart comment. Null where there is no series to draw.
 */
export function chartFromPython(spec: unknown, frame: Frame): ChartSettings | null {
  if (spec === null || typeof spec !== "object") return null;
  const o = spec as Record<string, unknown>;
  const names = new Set(frame.columns.map((c) => c.name));
  const series = strings(o.series).filter((n) => names.has(n));
  if (series.length === 0) return null;
  const y = o.y && typeof o.y === "object" ? rangeOf((o.y as Record<string, unknown>).min, (o.y as Record<string, unknown>).max) : undefined;
  const right = strings(o.right).filter((n) => series.includes(n));
  const pairs = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is unknown[] => Array.isArray(p) && typeof p[0] === "string") : []);
  const lines = pairs(o.lines).map((p) => limitOf(p[0] as string, p[1])).filter((l): l is Limit => l !== null);
  const events = pairs(o.events)
    .map((p) => markOf(p[0] as string, typeof p[2] === "number" || typeof p[2] === "string" ? `${String(p[1])}..${String(p[2])}` : p[1]))
    .filter((m): m is Mark => m !== null);
  return safeChart({
    type: CHART_TYPES.find((t) => t === o.type) ?? "xy",
    title: typeof o.title === "string" ? o.title : "",
    x: typeof o.x === "string" && names.has(o.x) ? o.x : null,
    series: series.map((n) => [n, ""]),
    ...(y ? { y } : {}),
    ...(right.length ? { right } : {}),
    ...(lines.length ? { lines } : {}),
    ...(events.length ? { events } : {}),
  });
}
