// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Plot } from "./chartData";
import { describePlot, niceTicks, renderChart } from "./chartSvg";

const count = (svg: string, what: RegExp) => svg.match(what)?.length ?? 0;
const doc = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml");

const bar: Plot = {
  type: "bar",
  title: "Q1 <sales> & \"cost\"",
  x: { name: "Month", format: "" },
  categories: ["Jan", "Feb", "Mar"],
  series: [
    { name: "Sales", colour: "#257de0", format: "currency:EUR", values: [3, null, 5] },
    { name: "Cost", colour: "#f47230", format: "", values: [1, 2.5, -1] },
  ],
};

describe("a chart drawn as SVG", () => {
  it("is well-formed, an image with its title and a description, its text escaped", () => {
    const svg = renderChart(bar, { locale: "en" });
    const d = doc(svg);
    expect(d.querySelector("parsererror")).toBeNull();
    const root = d.documentElement;
    expect(root.getAttribute("role")).toBe("img");
    expect(root.querySelector("title")!.textContent).toBe('Q1 <sales> & "cost"');
    expect(root.querySelector("desc")!.textContent).toBe(describePlot(bar));
    expect(svg).not.toContain("<sales>");
  });

  it("draws a bar per value, a gap where there is none, and a legend for two series", () => {
    const d = doc(renderChart(bar, { locale: "en" }));
    expect(d.querySelectorAll("[data-mark=bar]").length).toBe(5);
    expect([...d.querySelectorAll("[data-legend]")].map((e) => e.textContent)).toEqual(["Sales", "Cost"]);
    // Each mark tells its value on hover, in its column's format.
    expect([...d.querySelectorAll("[data-mark=bar] title")].map((t) => t.textContent)).toContain("Sales, Mar: €5.00");
  });

  it("draws a line per series with its own marker shape, broken at a gap", () => {
    const d = doc(renderChart({ ...bar, type: "line" }, { locale: "en" }));
    const lines = [...d.querySelectorAll("[data-mark=line]")];
    expect(lines.length).toBe(2);
    // Sales has a gap at Feb: two moves.
    expect(count(lines[0].getAttribute("d")!, /M/g)).toBe(2);
    const shapes = [...d.querySelectorAll("[data-mark=point]")].map((p) => p.getAttribute("data-shape"));
    expect(new Set(shapes)).toEqual(new Set(["circle", "square"]));
  });

  it("puts an xy chart's points where x is, dates labelled as dates", () => {
    const xy: Plot = {
      type: "xy",
      title: "",
      x: { name: "When", format: "date" },
      series: [{ name: "Temp", colour: "#257de0", format: "", points: [[Date.UTC(2026, 2, 1), 2], [Date.UTC(2026, 2, 2), 3], [Date.UTC(2026, 2, 10), 4.5]] }],
    };
    const d = doc(renderChart(xy, { locale: "en" }));
    const xs = [...d.querySelectorAll("[data-mark=point]")].map((p) => Number(p.getAttribute("data-x")));
    // The second point is a ninth of the way along, not half: x isn't evenly spaced.
    expect((xs[1] - xs[0]) / (xs[2] - xs[0])).toBeCloseTo(1 / 9, 5);
    expect(d.querySelector("[data-axis=x]")!.textContent).toContain("Mar 1, 2026");
    expect(d.querySelectorAll("[data-legend]").length).toBe(0);
  });

  it("draws a pie's slices with their shares in the legend", () => {
    const pie: Plot = { type: "pie", title: "", x: { name: "k", format: "" }, series: { name: "v", format: "" }, slices: [{ label: "a", value: 1, colour: "#257de0" }, { label: "b", value: 3, colour: "#f47230" }] };
    const d = doc(renderChart(pie, { locale: "en" }));
    expect(d.querySelectorAll("[data-mark=slice]").length).toBe(2);
    expect([...d.querySelectorAll("[data-legend]")].map((e) => e.textContent)).toEqual(["a 25%", "b 75%"]);
  });

  it("says so where there is nothing to draw", () => {
    expect(renderChart({ ...bar, series: [] }, { locale: "en" })).toContain("No numbers to draw");
  });

  it("describes the chart in words", () => {
    expect(describePlot(bar)).toBe("Bar chart of Sales and Cost by Month, 3 categories.");
  });
});

describe("an axis' ticks", () => {
  it("are round numbers spanning the values", () => {
    expect(niceTicks(0, 5.2)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(niceTicks(-1, 5)).toEqual([-1, 0, 1, 2, 3, 4, 5]);
    expect(niceTicks(0.1, 0.34)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3, 0.35]);
    expect(niceTicks(3, 3)).toEqual([2, 3, 4]);
  });
});
