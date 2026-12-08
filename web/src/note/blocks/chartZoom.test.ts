// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Plot } from "./chartData";
import { renderChart } from "./chartSvg";
import { clampZoom, plotWindow, zoomable, zoomPlot } from "./chartZoom";

const doc = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml");

const xy = (points: [number, number][]): Extract<Plot, { type: "xy" }> => ({
  type: "xy",
  title: "",
  x: { name: "t", format: "" },
  series: [{ name: "T", colour: "#257de0", format: "", points }],
});

const line: Extract<Plot, { categories: string[] }> = {
  type: "line",
  title: "",
  x: { name: "Month", format: "" },
  categories: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
  series: [{ name: "Sales", colour: "#257de0", format: "", values: [1, 2, 300, 4, 5, 6] }],
  events: [{ label: "Launch", from: 4 }],
};

describe("zooming a chart (ADR 0140)", () => {
  it("zooms lines and points, never bars or slices", () => {
    expect(zoomable(line)).toBe(true);
    expect(zoomable(xy([[0, 1], [1, 2]]))).toBe(true);
    expect(zoomable({ ...line, type: "bar" })).toBe(false);
    expect(zoomable({ type: "pie", title: "", x: { name: "k", format: "" }, series: null, slices: [] })).toBe(false);
    expect(zoomable({ ...line, empty: { reason: "r", fix: "f" } })).toBe(false);
  });

  it("keeps an xy series' points within the window, the line cut where it crosses its ends", () => {
    const p = zoomPlot(xy([[0, 0], [10, 10], [20, 0], [30, 10]]), { from: 5, to: 25 }) as Extract<Plot, { type: "xy" }>;
    expect(p.series[0].points).toEqual([[5, 5], [10, 10], [20, 0], [25, 5]]);
    expect(p.window).toEqual([5, 25]);
  });

  it("draws the window's x range and rescales the value axis to what is in it", () => {
    const points: [number, number][] = Array.from({ length: 101 }, (_, i) => [i, i === 90 ? 1000 : i % 7]);
    const svg = renderChart(zoomPlot(xy(points), { from: 10, to: 40 }), { locale: "en" });
    const d = doc(svg);
    const plot = d.querySelector("[data-plot]")!;
    expect(Number(plot.getAttribute("data-from"))).toBe(10);
    expect(Number(plot.getAttribute("data-to"))).toBe(40);
    // The 1000 at x = 90 is outside the window: the axis ends near the window's own values.
    const labels = [...d.querySelectorAll("[data-axis=y] text")].map((t) => Number(t.textContent));
    expect(Math.max(...labels)).toBeLessThan(20);
  });

  it("thins the window again at two points a pixel, so a zoomed window shows the detail thinning hid", () => {
    const points: [number, number][] = Array.from({ length: 100_000 }, (_, i) => [i, Math.sin(i / 3)]);
    const whole = doc(renderChart(xy(points), { locale: "en" })).querySelector("[data-mark=line]")!.getAttribute("d")!;
    const zoomed = doc(renderChart(zoomPlot(xy(points), { from: 0, to: 1000 }), { locale: "en" })).querySelector("[data-mark=line]")!.getAttribute("d")!;
    const drawn = (d: string) => d.split(/[ML]/).length - 1;
    expect(drawn(whole)).toBeLessThanOrEqual(1500);
    // About 1,000 points of the window, every one of them drawn: under the budget, nothing is thinned.
    expect(drawn(zoomed)).toBeGreaterThan(990);
  });

  it("keeps a limit line in sight when the window's values don't reach it", () => {
    const p = { ...xy([[0, 1], [10, 2], [20, 3]]), lines: [{ label: "Max", value: 50 }] };
    const d = doc(renderChart(zoomPlot(p, { from: 0, to: 10 }), { locale: "en" }));
    const labels = [...d.querySelectorAll("[data-axis=y] text")].map((t) => Number(t.textContent));
    expect(Math.max(...labels)).toBeGreaterThanOrEqual(50);
  });

  it("shows a line chart's categories in the window, its events moved with them", () => {
    const p = zoomPlot(line, { from: 2.6, to: 4.2 }) as Extract<Plot, { categories: string[] }>;
    expect(p.categories).toEqual(["Apr", "May"]);
    expect(p.series[0].values).toEqual([4, 5]);
    expect(p.events).toEqual([{ label: "Launch", from: 1 }]);
    expect(p.window).toEqual([3, 4]);
    const d = doc(renderChart(p, { locale: "en" }));
    const plot = d.querySelector("[data-plot]")!;
    expect([plot.getAttribute("data-from"), plot.getAttribute("data-to")]).toEqual(["2.5", "4.5"]);
  });

  it("leaves a window of fewer than two categories, or none, as the whole chart", () => {
    expect(zoomPlot(line, { from: 2.2, to: 2.8 })).toBe(line);
    expect(zoomPlot(line, null)).toBe(line);
    expect(zoomPlot(xy([[0, 1], [1, 2]]), { from: 3, to: 3 }).type).toBe("xy");
  });

  it("names the whole chart's x range, where a drag starts from", () => {
    expect(plotWindow(doc(renderChart(line, { locale: "en" })).querySelector("[data-plot]")!)).toEqual({ from: -0.5, to: 5.5, left: expect.any(Number), right: expect.any(Number) });
  });
});

describe("a zoom's bounds", () => {
  it("stays within the whole chart, and is none where it takes it all in", () => {
    const p = xy([[0, 1], [10, 2], [20, 3]]);
    expect(clampZoom(p, { from: -5, to: 8 })).toEqual({ from: 0, to: 8 });
    expect(clampZoom(p, { from: -5, to: 50 })).toBeNull();
    expect(clampZoom(line, { from: 1, to: 9 })).toEqual({ from: 1, to: 5.5 });
  });
});
