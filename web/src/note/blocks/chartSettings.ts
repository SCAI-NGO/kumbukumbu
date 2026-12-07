// SPDX-License-Identifier: AGPL-3.0-or-later
import { entryOf, key } from "./tableSettings";

/**
 * A table's chart (chart preview spec §3, ADR 0055): the `chart` section of its settings comment, which names columns
 * by their header as `formats` does. Two levels deep: `type`, `title` and `x`; `series`, a map of column names to
 * colours in the order the series are drawn; `y`, the value axis's `min` and `max` where they aren't its own; `axis`, the
 * series a line or xy chart draws against a second value axis on the right (`Name: right`), and `y2`, that axis's ends;
 * `rotation`, where a pie's first slice starts, in whole degrees clockwise from twelve o'clock.
 */

export const CHART_TYPES = ["bar", "line", "xy", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/** The value axis's ends where they are set; an end left out is the data's own (auto). */
export type YRange = { min?: number; max?: number };

/** `right`, `y2` and `rotation` are there only where set: the series on the right axis, by name, its own ends, a pie's turn. */
export type ChartSettings = { type: ChartType; title: string; x: string | null; series: [string, string][]; y?: YRange; right?: string[]; y2?: YRange; rotation?: number };

/** A pie's turn as kept: whole degrees from 1 to 359; anything else (0 among it) is no turn (`undefined`). */
export function rotationOf(v: unknown): number | undefined {
  const deg = typeof v === "number" ? v : typeof v === "string" && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isInteger(deg) && deg > 0 && deg < 360 ? deg : undefined;
}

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
  let section = "";
  const y: Record<string, string> = {};
  const y2: Record<string, string> = {};
  const right: string[] = [];
  for (const line of lines.slice(1)) {
    if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
    const indent = indentOf(line);
    if (top < 0) top = indent;
    const entry = entryOf(line);
    if (!entry) continue;
    if (indent > top) {
      if (section === "series") chart.series.push([entry[0], colourOf(entry[1])]);
      else if (section === "y") y[entry[0]] = entry[1];
      else if (section === "y2") y2[entry[0]] = entry[1];
      else if (section === "axis" && entry[1] === "right") right.push(entry[0]);
      continue;
    }
    const [name, value] = entry;
    section = name;
    if (name === "type") chart.type = CHART_TYPES.find((t) => t === value) ?? "bar";
    else if (name === "title") chart.title = value;
    else if (name === "x") chart.x = value === "" ? null : value;
    else if (name === "rotation" && rotationOf(value) !== undefined) chart.rotation = rotationOf(value);
  }
  const range = rangeOf(y.min, y.max);
  if (range) chart.y = range;
  if (right.length) chart.right = right;
  const range2 = rangeOf(y2.min, y2.max);
  if (range2) chart.y2 = range2;
  return chart;
}

const rangeLines = (name: string, r: YRange | undefined) =>
  r ? [`  ${name}:`, ...(r.min !== undefined ? [`    min: ${r.min}`] : []), ...(r.max !== undefined ? [`    max: ${r.max}`] : [])] : [];

/** The section's lines, as `readChart` reads them back. */
export function writeChart(c: ChartSettings): string[] {
  return [
    "chart:",
    `  type: ${c.type}`,
    ...(c.title ? [`  title: ${key(c.title)}`] : []),
    ...(c.x !== null ? [`  x: ${key(c.x)}`] : []),
    ...(c.rotation ? [`  rotation: ${c.rotation}`] : []),
    ...(c.series.length ? ["  series:", ...c.series.map(([n, colour]) => `    ${key(n)}: "${colour}"`)] : []),
    ...rangeLines("y", c.y),
    ...(c.right?.length ? ["  axis:", ...c.right.map((n) => `    ${key(n)}: right`)] : []),
    ...rangeLines("y2", c.y2),
  ];
}
