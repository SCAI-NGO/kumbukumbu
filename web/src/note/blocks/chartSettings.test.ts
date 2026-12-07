// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { readChart, writeChart } from "./chartSettings";

describe("a table's chart settings", () => {
  it("reads the type, title, x column and series with their colours by column name", () => {
    const lines = ["chart:", "  type: xy", "  title: Weight over time", "  x: Date", "  series:", '    Weight: "#257de0"', '    "Body: fat": "#f47230"'];
    expect(readChart(lines)).toEqual({ type: "xy", title: "Weight over time", x: "Date", series: [["Weight", "#257de0"], ["Body: fat", "#f47230"]] });
  });

  it("takes an unknown type as bar, a colour that isn't #rrggbb as none, and keeps going without a title or x", () => {
    const lines = ["chart:", "  type: radar", "  series:", "    A: red", '    B: "#00B894"'];
    expect(readChart(lines)).toEqual({ type: "bar", title: "", x: null, series: [["A", ""], ["B", "#00b894"]] });
  });

  it("ignores blank lines and comments", () => {
    expect(readChart(["chart:", "  # pie", "", "  type: pie", "  x: Fruit", "  series:", "    # one", '    Count: "#257de0"'])).toEqual({
      type: "pie",
      title: "",
      x: "Fruit",
      series: [["Count", "#257de0"]],
    });
  });

  it("writes what it reads, colours quoted as YAML would otherwise take them for a comment", () => {
    const chart = { type: "line" as const, title: "Sales: 2026", x: "Month", series: [["Revenue", "#257de0"], ["yes", "#f47230"]] as [string, string][] };
    const lines = writeChart(chart);
    expect(lines).toEqual(["chart:", "  type: line", '  title: "Sales: 2026"', "  x: Month", "  series:", '    Revenue: "#257de0"', '    "yes": "#f47230"']);
    expect(readChart(lines)).toEqual(chart);
  });

  it("leaves out an empty title and a missing x", () => {
    expect(writeChart({ type: "bar", title: "", x: null, series: [] })).toEqual(["chart:", "  type: bar"]);
  });

  it("reads and writes the value axis's own ends, an end that isn't a number left to the data", () => {
    const lines = ["chart:", "  type: line", "  y:", "    min: 0", "    max: 12.5"];
    expect(readChart(lines)).toEqual({ type: "line", title: "", x: null, series: [], y: { min: 0, max: 12.5 } });
    expect(writeChart(readChart(lines))).toEqual(lines);
    expect(readChart(["chart:", "  type: bar", "  y:", "    min: low", "    max: -3"]).y).toEqual({ max: -3 });
    expect(readChart(["chart:", "  type: bar", "  y:", "    min: low"]).y).toBeUndefined();
  });

  it("reads and writes a pie's rotation in whole degrees, no turn left out", () => {
    const lines = ["chart:", "  type: pie", "  x: Month", "  rotation: 90"];
    expect(readChart(lines)).toEqual({ type: "pie", title: "", x: "Month", series: [], rotation: 90 });
    expect(writeChart(readChart(lines))).toEqual(lines);
    for (const v of ["0", "360", "-90", "45.5", "left"]) expect(readChart(["chart:", "  type: pie", `  rotation: ${v}`]).rotation).toBeUndefined();
  });

  it("reads and writes the series on the right axis and its own ends, any other axis being the left", () => {
    const lines = ["chart:", "  type: line", "  series:", '    Sales: ""', '    Temp: ""', "  axis:", "    Temp: right", "  y2:", "    min: -5"];
    expect(readChart(lines)).toEqual({ type: "line", title: "", x: null, series: [["Sales", ""], ["Temp", ""]], right: ["Temp"], y2: { min: -5 } });
    expect(writeChart(readChart(lines))).toEqual(lines);
    expect(readChart(["chart:", "  type: line", "  axis:", "    Temp: left"]).right).toBeUndefined();
  });

  it("reads and writes limit lines, events and the table events come from", () => {
    const lines = [
      "chart:",
      "  type: xy",
      "  lines:",
      "    690 °C target: 690",
      '    Upper limit: "750 right"',
      "  events:",
      "    burner off: 120",
      '    sensor swapped: "300..420"',
      "  events from: ^runlog",
    ];
    const chart = readChart(lines);
    expect(chart).toEqual({
      type: "xy",
      title: "",
      x: null,
      series: [],
      lines: [
        { label: "690 °C target", value: 690 },
        { label: "Upper limit", value: 750, right: true },
      ],
      events: [
        { label: "burner off", at: "120" },
        { label: "sensor swapped", at: "300", until: "420" },
      ],
      eventsFrom: "runlog",
    });
    expect(readChart(writeChart(chart))).toEqual(chart);
  });

  it("leaves out a limit line that isn't a number and an event without a value", () => {
    const chart = readChart(["chart:", "  type: line", "  lines:", "    a: high", "    b: -2.5", "  events:", '    c: ""', "  events from: nothing"]);
    expect(chart.lines).toEqual([{ label: "b", value: -2.5 }]);
    expect(chart.events).toBeUndefined();
    expect(chart.eventsFrom).toBeUndefined();
  });
});
