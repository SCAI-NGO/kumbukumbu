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
    // Ticks fall on whole days, none labelled twice.
    const days = [...d.querySelectorAll("[data-axis=x] text")].map((t) => t.textContent).slice(0, -1);
    expect(days).toEqual(["Mar 1, 2026", "Mar 4, 2026", "Mar 7, 2026", "Mar 10, 2026"]);
    expect(d.querySelectorAll("[data-legend]").length).toBe(0);
  });

  it("draws a pie's slices with their shares in the legend", () => {
    const pie: Plot = { type: "pie", title: "", x: { name: "k", format: "" }, series: { name: "v", format: "" }, slices: [{ label: "a", value: 1, colour: "#257de0" }, { label: "b", value: 3, colour: "#f47230" }] };
    const d = doc(renderChart(pie, { locale: "en" }));
    expect(d.querySelectorAll("[data-mark=slice]").length).toBe(2);
    expect([...d.querySelectorAll("[data-legend]")].map((e) => e.textContent)).toEqual(["a 25%", "b 75%"]);
  });

  it("turns a pie's first slice clockwise from twelve o'clock by its rotation", () => {
    const pie: Plot = { type: "pie", title: "", x: { name: "k", format: "" }, series: { name: "v", format: "" }, slices: [{ label: "a", value: 1, colour: "#257de0" }, { label: "b", value: 3, colour: "#f47230" }] };
    const start = (p: Plot) => doc(renderChart(p, { locale: "en" })).querySelector("[data-mark=slice]")!.getAttribute("d")!.split(" L")[1].split(" A")[0].split(" ").map(Number);
    const [cx, cy] = doc(renderChart(pie, { locale: "en" })).querySelector("[data-mark=slice]")!.getAttribute("d")!.slice(1).split(" L")[0].split(" ").map(Number);
    const [x0, y0] = start(pie);
    expect(x0).toBeCloseTo(cx);
    expect(y0).toBeLessThan(cy);
    const [x1, y1] = start({ ...pie, rotation: 90 });
    expect(x1).toBeGreaterThan(cx);
    expect(y1).toBeCloseTo(cy);
  });

  it("says so where there is nothing to draw", () => {
    expect(renderChart({ ...bar, series: [] }, { locale: "en" })).toContain("No numbers to draw");
  });

  it("says why it draws nothing and how to fix it, in the picture and in words", () => {
    const empty = { ...bar, series: [], empty: { reason: "No series chosen", fix: "Tick a column of numbers under Series." } };
    const d = doc(renderChart(empty, { locale: "en" }));
    expect(d.querySelector("[data-empty]")!.textContent).toBe("No series chosen");
    expect(d.documentElement.textContent).toContain("Tick a column of numbers under Series.");
    expect(describePlot(empty)).toBe("Bar chart with nothing to draw: No series chosen. Tick a column of numbers under Series.");
  });

  it("spans the value axis from the ends the person set, the marks past them clipped", () => {
    const labels = (p: Plot) => [...doc(renderChart(p, { locale: "en" })).querySelectorAll("[data-axis=y] text")].map((t) => t.textContent);
    expect(labels({ ...bar, y: { min: 0, max: 10 } })).toEqual(["€0", "€2", "€4", "€6", "€8", "€10"]);
    // An end that isn't a round tick is labelled too.
    expect(labels({ ...bar, y: { min: 0, max: 10.5 } })).toEqual(["€0", "€2", "€4", "€6", "€8", "€10.5"]);
    // One end set, the other the data's own.
    expect(labels({ ...bar, y: { max: 20 } })).toEqual(["-€5", "€0", "€5", "€10", "€15", "€20"]);
    expect(labels({ ...bar, y: { min: 2 } })).toEqual(["€2", "€2.5", "€3", "€3.5", "€4", "€4.5", "€5"]);
    // Ends that would turn the axis around are the data's.
    expect(labels({ ...bar, y: { min: 10, max: 0 } })).toEqual(labels(bar));
    expect(renderChart({ ...bar, y: { min: 2 } }, { locale: "en" })).toMatch(/<svg data-plot="" [^>]*? x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" viewBox="[^"]+" overflow="hidden"><rect data-mark="bar"/);
  });

  it("draws a series on the right axis against its own scale, labelled on the right and named so in the legend", () => {
    const line: Plot = {
      type: "line",
      title: "",
      x: { name: "Month", format: "" },
      categories: ["Jan", "Feb", "Mar"],
      series: [
        { name: "Sales", colour: "#257de0", format: "", values: [10, 20, 30] },
        { name: "Temp", colour: "#f47230", format: "percent", values: [0.1, 0.2, 0.3], right: true },
      ],
      y2: { min: 0 },
    };
    const root = doc(renderChart(line, { locale: "en" })).documentElement;
    const labels = (axis: string) => [...root.querySelectorAll(`[data-axis=${axis}] text`)].map((t) => t.textContent);
    expect(labels("y")).toEqual(["10", "15", "20", "25", "30"]);
    expect(labels("y2")).toEqual(["0%", "5%", "10%", "15%", "20%", "25%", "30%"]);
    expect([...root.querySelectorAll("[data-legend]")].map((t) => t.textContent)).toEqual(["Sales", "Temp (right axis)"]);
    // Both lines end at the top of the plot: each is scaled to its own axis.
    const ends = [...root.querySelectorAll("[data-mark=line]")].map((l) => l.getAttribute("d")!.split(" ").pop());
    expect(ends[0]).toBe(ends[1]);
    expect(describePlot(line)).toBe("Line chart of Sales and Temp by Month, 3 categories. Temp on the right axis.");
  });

  it("draws one axis where only one side has numbers, the right's ends where it is the right", () => {
    const line: Plot = {
      type: "line",
      title: "",
      x: { name: "Month", format: "" },
      categories: ["Jan", "Feb"],
      series: [
        { name: "Sales", colour: "#257de0", format: "", values: [null, null] },
        { name: "Temp", colour: "#f47230", format: "", values: [1, 2], right: true },
      ],
      y: { min: -100 },
      y2: { min: 0, max: 4 },
    };
    const root = doc(renderChart(line, { locale: "en" })).documentElement;
    expect(root.querySelector("[data-axis=y2]")).toBeNull();
    expect([...root.querySelectorAll("[data-axis=y] text")].map((t) => t.textContent)).toEqual(["0", "0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4"]);
    expect(describePlot(line)).toBe("Line chart of Sales and Temp by Month, 2 categories.");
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

  it("are the two values themselves where they lie closer together than a step can count", () => {
    expect(niceTicks(1, 1.0000000000000002)).toEqual([1, 1.0000000000000002]);
    expect(niceTicks(1e16, 1e16 + 2)).toEqual([1e16, 1e16 + 2]);
    expect(niceTicks(1e16, 1e16 + 20).length).toBeLessThan(12);
  });

  it("are drawn for values that close together, and for very small ones", () => {
    const line = (values: number[]): Plot => ({ type: "line", title: "", x: { name: "k", format: "" }, categories: values.map(String), series: [{ name: "n", colour: "#257de0", format: "", values }] });
    expect(renderChart(line([1, 1.0000000000000002]), { locale: "en" })).toContain("</svg>");
    expect(renderChart(line([0, 1e-120]), { locale: "en" })).toContain("</svg>");
    expect(niceTicks(0, 1e-120).length).toBeGreaterThan(2);
  });
});

describe("engineering charts (ADRs 0110 to 0112)", () => {
  const run: Plot = {
    type: "xy",
    title: "",
    x: { name: "time", format: "", unit: "s" },
    series: [
      { name: "T_hot", colour: "#257de0", format: "", unit: "°C", points: [[0, 600], [10, 690], [20, 550]] },
      { name: "T_cold", colour: "#f47230", format: "", unit: "°C", points: [[0, 20], [10, 25], [20, 30]] },
    ],
  };

  it("shows a shared unit over the value axis, the x axis's after its name, and units in the tooltips", () => {
    const d = doc(renderChart(run, { locale: "en" }));
    expect(d.querySelector("[data-unit=y]")!.textContent).toBe("°C");
    expect(d.querySelector("[data-axis=x]")!.textContent).toContain("time (s)");
    expect([...d.querySelectorAll("[data-mark=point] title")].map((t) => t.textContent)).toContain("T_hot, 10 s: 690 °C");
    expect([...d.querySelectorAll("[data-legend]")].map((e) => e.textContent)).toEqual(["T_hot", "T_cold"]);
  });

  it("shows no unit over an axis whose series have different ones", () => {
    const mixed: Plot = { ...run, series: [run.series[0], { ...run.series[1], unit: "bar" }] };
    expect(doc(renderChart(mixed, { locale: "en" })).querySelector("[data-unit=y]")).toBeNull();
  });

  it("draws limit lines and events with their labels, a limit counting toward the axis", () => {
    const marked: Plot = { ...run, lines: [{ label: "target", value: 800 }], events: [{ label: "burner off", from: 12 }, { label: "swap", from: 14, to: 18 }] };
    const d = doc(renderChart(marked, { locale: "en" }));
    expect(d.querySelectorAll("[data-mark=limit]").length).toBe(1);
    expect(d.querySelectorAll("[data-mark=event]").length).toBe(1);
    expect(d.querySelectorAll("[data-mark=span]").length).toBe(1);
    expect(d.documentElement.textContent).toContain("target");
    expect(d.documentElement.textContent).toContain("burner off");
    const labels = [...d.querySelectorAll("[data-axis=y] text")].map((t) => Number(t.textContent!.replace(/,/g, "")));
    expect(Math.max(...labels)).toBeGreaterThanOrEqual(800);
  });

  it("thins a long series to about two points a pixel, keeping its drop, and draws its line without markers", () => {
    const points = Array.from({ length: 100_000 }, (_, i): [number, number] => [i, i < 60_000 ? 690 : 550]);
    const big: Plot = { type: "xy", title: "", x: { name: "t", format: "" }, series: [{ name: "T", colour: "#257de0", format: "", points }] };
    const d = doc(renderChart(big, { locale: "en" }));
    const path = d.querySelector("[data-mark=line]")!.getAttribute("d")!;
    expect(count(path, /[ML]/g)).toBeLessThanOrEqual(1500);
    expect(d.querySelectorAll("[data-mark=point]").length).toBe(0);
    const ys = new Set(path.split(/[ML]/).filter(Boolean).map((p) => p.trim().split(" ")[1]));
    expect(ys.size).toBeGreaterThanOrEqual(2);
  });
});
