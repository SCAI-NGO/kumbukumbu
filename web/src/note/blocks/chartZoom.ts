// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Plot } from "./chartData";

/**
 * Zooming a chart (ADR 0140): a window of its x range, the plot cut to it before it is drawn, so the value axis takes
 * the window's values (and its limit lines) and LTTB thins the window anew, at two points a pixel. Line charts zoom by
 * whole categories, xy charts by their x values; bars and slices don't zoom.
 */

/** An x range: an xy chart's x values, or a line chart's category positions (the first category at 0). */
export type Zoom = { from: number; to: number };

export const zoomable = (p: Plot) => !p.empty && (p.type === "xy" || p.type === "line");

/** Where a series' line crosses `x` between two of its points. */
const cross = ([x0, y0]: [number, number], [x1, y1]: [number, number], x: number): [number, number] => [x, y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)];

/** The points of a sorted series within [from, to], with the points where its line crosses either end. */
function clip(points: [number, number][], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  points.forEach((pt, i) => {
    const before = points[i - 1];
    if (before) {
      for (const edge of [from, to]) if (before[0] < edge && pt[0] > edge) out.push(cross(before, pt, edge));
    }
    if (pt[0] >= from && pt[0] <= to) out.push(pt);
  });
  return out;
}

/** The plot within `zoom`; the plot itself without one, or where the window shows too little to draw. */
export function zoomPlot(p: Plot, zoom: Zoom | null): Plot {
  if (!zoom || !zoomable(p) || !(zoom.to > zoom.from)) return p;
  if (p.type === "xy") return { ...p, series: p.series.map((s) => ({ ...s, points: clip(s.points, zoom.from, zoom.to) })), window: [zoom.from, zoom.to] };
  if (p.type !== "line") return p;
  const first = Math.max(0, Math.ceil(zoom.from));
  const last = Math.min(p.categories.length - 1, Math.floor(zoom.to));
  if (last - first < 1) return p;
  const events = p.events?.map((e) => ({ ...e, from: e.from - first, ...(e.to !== undefined ? { to: e.to - first } : {}) }));
  return {
    ...p,
    categories: p.categories.slice(first, last + 1),
    series: p.series.map((s) => ({ ...s, values: s.values.slice(first, last + 1) })),
    ...(events ? { events } : {}),
    window: [first, last],
  };
}

/**
 * The drawn plot's box and the x values at its ends, as `renderChart` marks them on `[data-plot]`: what a drag across
 * the picture is turned into a window by.
 */
export function plotWindow(plot: Element): Zoom & { left: number; right: number } {
  const at = (name: string) => Number(plot.getAttribute(name));
  return { from: at("data-from"), to: at("data-to"), left: at("data-left"), right: at("data-right") };
}

/** The whole chart's x range: the window a zoom never goes past. */
export function fullRange(p: Plot): Zoom | null {
  if (p.type === "line") return { from: -0.5, to: p.categories.length - 0.5 };
  if (p.type !== "xy") return null;
  let [from, to] = [Infinity, -Infinity];
  for (const s of p.series) {
    if (s.points.length === 0) continue;
    from = Math.min(from, s.points[0][0]);
    to = Math.max(to, s.points.at(-1)![0]);
  }
  return to > from ? { from, to } : null;
}

/** `zoom` kept within the whole range; none where it takes it all in. */
export function clampZoom(p: Plot, zoom: Zoom): Zoom | null {
  const all = fullRange(p);
  if (!all) return null;
  const from = Math.max(all.from, zoom.from);
  const to = Math.min(all.to, zoom.to);
  return to > from && (from > all.from || to < all.to) ? { from, to } : null;
}
