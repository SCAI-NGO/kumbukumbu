// SPDX-License-Identifier: AGPL-3.0-or-later
// A query result as a chart (ADR 0063): the view's `chart` key, which names columns as the view's `order` does, read and
// written through the surgical YAML; and the result's rows as the table the chart preview draws (ADR 0056).
import { blockIdOf, CHART_TYPES, colourOf, limitOf, markOf, marksOf, rangeOf, rotationOf, type ChartSettings, type Limit, type Mark } from "../note/blocks/chartSettings";
import type { Table } from "../note/blocks/tableModel";
import type { QueryRun, RunRow } from "./contract";
import { getIn, quoted, removeIn, setIn, type YamlValue } from "./edit/baseYaml";
import { readViews } from "./edit/views";
import { rawText } from "./format";

const record = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * The view's place in the base and its chart; null where the view isn't written there (a base without views) or can't
 * be read as the app writes it (views through an alias, a view that is no map): the block then shows no chart.
 */
export function viewChart(yaml: string, view: string): { index: number; chart: ChartSettings | null } | null {
  try {
    return readChart(yaml, view);
  } catch {
    return null;
  }
}

function readChart(yaml: string, view: string): { index: number; chart: ChartSettings | null } | null {
  const index = readViews(yaml).findIndex((v) => v.name === view);
  if (index < 0) return null;
  const raw = record(getIn(yaml, ["views", index, "chart"]));
  if (!raw) return { index, chart: null };
  const series = record(raw.series);
  const range = (v: unknown) => {
    const r = record(v);
    return r ? rangeOf(r.min, r.max) : undefined;
  };
  const [y, y2] = [range(raw.y), range(raw.y2)];
  const rotation = rotationOf(raw.rotation);
  const right = Object.entries(record(raw.axis) ?? {}).flatMap(([name, side]) => (side === "right" ? [name] : []));
  const lines = Object.entries(record(raw.lines) ?? {}).map(([label, v]) => limitOf(label, v)).filter((l): l is Limit => l !== null);
  const events = Object.entries(record(raw.events) ?? {}).map(([label, v]) => markOf(label, v)).filter((m): m is Mark => m !== null);
  const eventsFrom = blockIdOf(raw["events from"]);
  return {
    index,
    chart: {
      type: CHART_TYPES.find((t) => t === raw.type) ?? "bar",
      title: typeof raw.title === "string" ? raw.title : "",
      x: typeof raw.x === "string" && raw.x !== "" ? raw.x : null,
      series: series ? Object.entries(series).map(([name, colour]) => [name, colourOf(typeof colour === "string" ? colour : "")]) : [],
      ...(y ? { y } : {}),
      ...(right.length ? { right } : {}),
      ...(y2 ? { y2 } : {}),
      ...(rotation ? { rotation } : {}),
      ...marksOf({ lines, events, eventsFrom }),
    },
  };
}

/** The base with view `index`'s chart set, or taken away (null). */
export function withViewChart(yaml: string, index: number, chart: ChartSettings | null): string {
  const at = ["views", index, "chart"];
  if (!chart) return removeIn(yaml, at);
  const value: Record<string, YamlValue> = { type: chart.type };
  if (chart.title) value.title = chart.title;
  if (chart.x !== null) value.x = chart.x;
  if (chart.series.length) value.series = Object.fromEntries(chart.series.map(([name, colour]) => [name, quoted(colour)]));
  if (chart.y) value.y = { ...chart.y };
  if (chart.right?.length) value.axis = Object.fromEntries(chart.right.map((name) => [name, "right"]));
  if (chart.y2) value.y2 = { ...chart.y2 };
  if (chart.rotation) value.rotation = chart.rotation;
  if (chart.lines?.length) value.lines = Object.fromEntries(chart.lines.map((l) => [l.label, l.right ? `${l.value} right` : l.value]));
  if (chart.events?.length) value.events = Object.fromEntries(chart.events.map((m) => [m.label, m.until !== undefined ? `${m.at}..${m.until}` : m.at]));
  if (chart.eventsFrom) value["events from"] = `^${chart.eventsFrom}`;
  return setIn(yaml, at, value);
}

/**
 * The rows as the chart's table: a header of the result's columns, each cell its raw value; a column of dates is the
 * date format's, so an xy chart places it in time. The chart's parts are marked on the columns by name, as a table's are.
 */
export function chartTable(run: Pick<QueryRun, "columns">, rows: readonly RunRow[], chart: ChartSettings | null): Table {
  const line = (cells: string[]) => ({ cells, extra: [], source: null, opened: cells, cr: false });
  const isDates = (c: number) => {
    const cells = rows.map((r) => r.cells[c]).filter((cell) => cell && cell.t !== "null");
    return cells.length > 0 && cells.every((cell) => cell!.t === "date");
  };
  return {
    settings: null,
    chart: chart ? { type: chart.type, title: chart.title, ...(chart.y ? { y: chart.y } : {}), ...(chart.y2 ? { y2: chart.y2 } : {}), ...(chart.rotation ? { rotation: chart.rotation } : {}), ...marksOf(chart) } : null,
    rows: [line([...run.columns]), ...rows.map((r) => line(run.columns.map((_, c) => (r.cells[c] ? rawText(r.cells[c]!) : ""))))],
    columns: run.columns.map((name, c) => {
      const part = !chart ? undefined : chart.x === name ? "x" : chart.series.find(([n]) => n === name)?.[1];
      const right = part !== undefined && part !== "x" && chart!.right?.includes(name);
      return { origin: c, align: "none" as const, format: isDates(c) ? "date" : "", ...(part !== undefined ? { chart: part } : {}), ...(right ? { axis: "right" as const } : {}) };
    }),
    delimiter: null,
    lead: true,
    trail: true,
    cr: false,
  };
}

/** What the chart view chose, by column name; null where the table has no chart. */
export function chartOf(t: Table): ChartSettings | null {
  if (!t.chart) return null;
  const names = t.rows[0].cells;
  const x = t.columns.findIndex((c) => c.chart === "x");
  const series = t.columns.flatMap((c, i): [string, string][] => (c.chart === undefined || c.chart === "x" ? [] : [[names[i], c.chart]]));
  const right = t.columns.flatMap((c, i) => (c.chart !== undefined && c.chart !== "x" && c.axis === "right" ? [names[i]] : []));
  return {
    type: t.chart.type,
    title: t.chart.title,
    x: x < 0 ? null : names[x],
    series,
    ...(t.chart.y ? { y: t.chart.y } : {}),
    ...(right.length ? { right } : {}),
    ...(t.chart.y2 ? { y2: t.chart.y2 } : {}),
    ...(t.chart.rotation ? { rotation: t.chart.rotation } : {}),
    ...marksOf(t.chart),
  };
}
