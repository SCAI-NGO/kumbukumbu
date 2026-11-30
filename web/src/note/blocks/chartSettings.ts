// SPDX-License-Identifier: AGPL-3.0-or-later
import { entryOf, key } from "./tableSettings";

/**
 * A table's chart (chart preview spec §3, ADR 0055): the `chart` section of its settings comment, which names columns
 * by their header as `formats` does. Two levels deep: `type`, `title` and `x`; `series`, a map of column names to
 * colours in the order the series are drawn; and `y`, the value axis's `min` and `max` where they aren't its own.
 */

export const CHART_TYPES = ["bar", "line", "xy", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/** The value axis's ends where they are set; an end left out is the data's own (auto). */
export type YRange = { min?: number; max?: number };

export type ChartSettings = { type: ChartType; title: string; x: string | null; series: [string, string][]; y?: YRange };

const bound = /^-?\d+(\.\d+)?$/;

/** A range as kept: only the ends that are numbers, and none at all where neither is (`undefined`). */
export function rangeOf(min: unknown, max: unknown): YRange | undefined {
  const end = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && bound.test(v.trim()) ? Number(v.trim()) : undefined);
  const [lo, hi] = [end(min), end(max)];
  if (lo === undefined && hi === undefined) return undefined;
  return { ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) };
}

/** A colour as the settings keep it, `#rrggbb` in lower case; "" for anything else, which draws in the series' palette colour. */
export const colourOf = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : "");

const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].length;

/** The section's lines (its `chart:` first) read; what isn't understood is left out, never refused. */
export function readChart(lines: string[]): ChartSettings {
  const chart: ChartSettings = { type: "bar", title: "", x: null, series: [] };
  let top = -1;
  let inSeries = false;
  let inY = false;
  const y: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
    const indent = indentOf(line);
    if (top < 0) top = indent;
    const entry = entryOf(line);
    if (!entry) continue;
    if (indent > top) {
      if (inSeries) chart.series.push([entry[0], colourOf(entry[1])]);
      else if (inY) y[entry[0]] = entry[1];
      continue;
    }
    const [name, value] = entry;
    inSeries = name === "series";
    inY = name === "y";
    if (name === "type") chart.type = CHART_TYPES.find((t) => t === value) ?? "bar";
    else if (name === "title") chart.title = value;
    else if (name === "x") chart.x = value === "" ? null : value;
  }
  const range = rangeOf(y.min, y.max);
  if (range) chart.y = range;
  return chart;
}

/** The section's lines, as `readChart` reads them back. */
export function writeChart(c: ChartSettings): string[] {
  return [
    "chart:",
    `  type: ${c.type}`,
    ...(c.title ? [`  title: ${key(c.title)}`] : []),
    ...(c.x !== null ? [`  x: ${key(c.x)}`] : []),
    ...(c.series.length ? ["  series:", ...c.series.map(([n, colour]) => `    ${key(n)}: "${colour}"`)] : []),
    ...(c.y ? ["  y:", ...(c.y.min !== undefined ? [`    min: ${c.y.min}`] : []), ...(c.y.max !== undefined ? [`    max: ${c.y.max}`] : [])] : []),
  ];
}
