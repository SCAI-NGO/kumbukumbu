// SPDX-License-Identifier: AGPL-3.0-or-later
import { entryOf, key } from "./tableSettings";

/**
 * A table's chart (chart preview spec §3, ADR 0055): the `chart` section of its settings comment, which names columns
 * by their header as `formats` does. Two levels deep: `type`, `title` and `x`, and `series`, a map of column names to
 * colours in the order the series are drawn.
 */

export const CHART_TYPES = ["bar", "line", "xy", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export type ChartSettings = { type: ChartType; title: string; x: string | null; series: [string, string][] };

/** A colour as the settings keep it, `#rrggbb` in lower case; "" for anything else, which draws in the series' palette colour. */
export const colourOf = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : "");

const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].length;

/** The section's lines (its `chart:` first) read; what isn't understood is left out, never refused. */
export function readChart(lines: string[]): ChartSettings {
  const chart: ChartSettings = { type: "bar", title: "", x: null, series: [] };
  let top = -1;
  let inSeries = false;
  for (const line of lines.slice(1)) {
    if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
    const indent = indentOf(line);
    if (top < 0) top = indent;
    const entry = entryOf(line);
    if (!entry) continue;
    if (indent > top) {
      if (inSeries) chart.series.push([entry[0], colourOf(entry[1])]);
      continue;
    }
    const [name, value] = entry;
    inSeries = name === "series";
    if (name === "type") chart.type = CHART_TYPES.find((t) => t === value) ?? "bar";
    else if (name === "title") chart.title = value;
    else if (name === "x") chart.x = value === "" ? null : value;
  }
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
  ];
}
