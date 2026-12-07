// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { guessChart, PALETTE, plotOf } from "../note/blocks/chartData";
import { setChart, setColumnChart } from "../note/blocks/tableModel";
import { chartOf, chartTable, viewChart, withViewChart } from "./resultChart";
import { date, num, row, text } from "./testFixtures";

const yaml = [
  "filters: file.inFolder(\"Health\")",
  "views:",
  "  - type: table",
  "    name: Weight",
  "    order: [file.name, when, kg]",
  "    chart:",
  "      type: xy",
  "      title: Weight over time",
  "      x: when",
  "      series:",
  '        kg: "#257de0"',
  "  - type: table",
  "    name: Plain",
  "",
].join("\n");

describe("a view's chart in the base", () => {
  it("reads the chart of the view shown, by its name", () => {
    expect(viewChart(yaml, "Weight")).toEqual({ index: 0, chart: { type: "xy", title: "Weight over time", x: "when", series: [["kg", "#257de0"]] } });
    expect(viewChart(yaml, "Plain")).toEqual({ index: 1, chart: null });
  });

  it("has no place for a chart where the view isn't written in the base", () => {
    expect(viewChart(yaml, "Missing")).toBeNull();
    expect(viewChart("filters: file.hasTag(\"x\")\n", "Table")).toBeNull();
  });

  it("reads what it understands and leaves the rest out, as a table's chart does", () => {
    const odd = "views:\n  - name: V\n    chart:\n      type: radar\n      x: [1, 2]\n      series:\n        a: red\n        b: \"#ABCDEF\"\n";
    expect(viewChart(odd, "V")!.chart).toEqual({ type: "bar", title: "", x: null, series: [["a", ""], ["b", "#abcdef"]] });
  });

  it("writes the chart into its view, and takes it away, leaving the rest of the base as it was", () => {
    const chart = { type: "line" as const, title: "", x: "when", series: [["kg", ""], ["fat", "#00b894"]] as [string, string][] };
    const written = withViewChart(yaml, 1, chart);
    expect(written.startsWith(yaml.trimEnd())).toBe(true);
    expect(viewChart(written, "Plain")).toEqual({ index: 1, chart });
    expect(viewChart(written, "Weight")!.chart!.type).toBe("xy");
    expect(withViewChart(written, 1, null)).toBe(yaml);
  });

  it("keeps the value axis's own ends with the view's chart, and in the chart's table", () => {
    const chart = { type: "line" as const, title: "", x: "when", series: [["kg", ""]] as [string, string][], y: { min: 70, max: 90.5 } };
    const written = withViewChart(yaml, 1, chart);
    expect(written).toContain("y:\n        min: 70\n        max: 90.5");
    expect(viewChart(written, "Plain")).toEqual({ index: 1, chart });
    expect(chartOf(chartTable({ columns: ["when", "kg"] }, [], chart))).toEqual(chart);
  });

  it("keeps a pie's rotation with the view's chart", () => {
    const chart = { type: "pie" as const, title: "", x: "when", series: [["kg", ""]] as [string, string][], rotation: 120 };
    const written = withViewChart(yaml, 1, chart);
    expect(written).toMatch(/rotation: 120/);
    expect(viewChart(written, "Plain")).toEqual({ index: 1, chart });
    expect(chartOf(chartTable({ columns: ["when", "kg"] }, [], chart))).toEqual(chart);
  });

  it("keeps the series on the right axis and its ends with the view's chart, and in the chart's table", () => {
    const chart = { type: "line" as const, title: "", x: "when", series: [["kg", ""], ["fat", ""]] as [string, string][], right: ["fat"], y2: { min: 0 } };
    const written = withViewChart(yaml, 1, chart);
    expect(written).toMatch(/axis:\n\s+fat: right\n\s+y2:\n\s+min: 0/);
    expect(viewChart(written, "Plain")).toEqual({ index: 1, chart });
    const t = chartTable({ columns: ["when", "kg", "fat"] }, [], chart);
    expect(t.columns.map((c) => c.axis)).toEqual([undefined, undefined, "right"]);
    expect(chartOf(t)).toEqual(chart);
  });
});

const run = { columns: ["file.name", "when", "kg"] };
const rows = [
  row("/Health/Mon.md", [date("2026-11-02"), num(81.5)]),
  row("/Health/Wed.md", [{ t: "date", v: "2026-11-04T07:30:00", time: true }, num(81.1)]),
  row("/Health/Fri.md", [date("2026-11-06"), { t: "null" }]),
];

describe("a result as the chart's table", () => {
  it("draws the rows' raw values, its columns named as the result names them", () => {
    const t = chartTable(run, rows, { type: "bar", title: "", x: "file.name", series: [["kg", ""]] });
    expect(plotOf(t)).toEqual({
      type: "bar",
      title: "",
      x: { name: "file.name", format: "" },
      categories: ["Mon", "Wed", "Fri"],
      series: [{ name: "kg", colour: PALETTE[0], format: "", values: [81.5, 81.1, null] }],
    });
  });

  it("places dates, with a time or without, on an xy chart's time axis", () => {
    const t = chartTable(run, rows, { type: "xy", title: "", x: "when", series: [["kg", ""]] });
    const plot = plotOf(t);
    expect(plot.type === "xy" && plot.series[0].points).toEqual([
      [Date.UTC(2026, 10, 2), 81.5],
      [Date.UTC(2026, 10, 4, 7, 30), 81.1],
    ]);
  });

  it("first guesses an xy chart over a column of dates, as a measurement series is", () => {
    const t = guessChart(chartTable(run, rows, null));
    expect(chartOf(t)).toEqual({ type: "xy", title: "", x: "when", series: [["kg", PALETTE[0]]] });
  });

  it("reads back what the chart view chose, by column name", () => {
    let t = chartTable(run, rows, null);
    expect(chartOf(t)).toBeNull();
    t = setColumnChart(setColumnChart(setChart(t, { type: "pie", title: "Kilos" }), 0, "x"), 2, "#123456");
    expect(chartOf(t)).toEqual({ type: "pie", title: "Kilos", x: "file.name", series: [["kg", "#123456"]] });
  });

  it("keeps text cells as they read", () => {
    const t = chartTable({ columns: ["file.name", "status"] }, [row("/W/A.md", [text("open")])], null);
    expect(t.rows.map((r) => r.cells)).toEqual([["file.name", "status"], ["A", "open"]]);
  });
});
