// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { guessChart, PALETTE, plotOf } from "./chartData";
import { parseTable } from "./tableModel";

const table = (settings: string, rows: string) => parseTable(`<!-- kumbu:table\n${settings}\n-->\n${rows}`);

describe("a chart's data from its table", () => {
  const sales = "| Month | Sales | Cost |\n|---|---|---|\n| Jan | 3 | 1 |\n| Feb | n/a | 2.5 |\n| Mar | 5 |  |";

  it("takes a bar or line chart's categories from x, and a series' values from its raw cells, a value that isn't one as a gap", () => {
    const t = table('formats:\n  Sales: currency:EUR\nchart:\n  type: bar\n  title: Q1\n  x: Month\n  series:\n    Sales: "#123456"\n    Cost: ""', sales);
    expect(plotOf(t)).toEqual({
      type: "bar",
      title: "Q1",
      x: { name: "Month", format: "" },
      categories: ["Jan", "Feb", "Mar"],
      series: [
        { name: "Sales", colour: "#123456", format: "currency:EUR", values: [3, null, 5] },
        { name: "Cost", colour: PALETTE[1], format: "", values: [1, 2.5, null] },
      ],
    });
  });

  it("puts a line's series on the right axis with that axis's ends, and a bar's on the one axis", () => {
    const settings = 'chart:\n  type: line\n  x: Month\n  series:\n    Sales: ""\n    Cost: ""\n  axis:\n    Cost: right\n  y2:\n    min: 0';
    const line = plotOf(table(settings, sales));
    expect(line).toMatchObject({ y2: { min: 0 }, series: [{ name: "Sales" }, { name: "Cost", right: true }] });
    expect("right" in (line as { series: object[] }).series[0]).toBe(false);
    const bar = plotOf(table(settings.replace("type: line", "type: bar"), sales));
    expect(bar).not.toHaveProperty("y2");
    expect((bar as { series: object[] }).series.every((s) => !("right" in s))).toBe(true);
  });

  it("gives a pie its rotation", () => {
    expect(plotOf(table('chart:\n  type: pie\n  x: Month\n  rotation: 45\n  series:\n    Sales: ""', sales))).toMatchObject({ type: "pie", rotation: 45 });
  });

  it("numbers the rows where no column is x", () => {
    const t = table('chart:\n  type: line\n  series:\n    Sales: ""', sales);
    expect(plotOf(t)).toMatchObject({ categories: ["1", "2", "3"], x: { name: "Row", format: "" } });
  });

  it("gives an xy chart points sorted by x, dates as their time, rows without both values left out", () => {
    const rows = "| When | Temp |\n|---|---|\n| 2026-03-10 | 4.5 |\n| 2026-03-01 | 2 |\n| later | 7 |\n| 2026-03-02 | |";
    const t = table('formats:\n  When: date\nchart:\n  type: xy\n  x: When\n  series:\n    Temp: ""', rows);
    expect(plotOf(t)).toEqual({
      type: "xy",
      title: "",
      x: { name: "When", format: "date" },
      series: [{ name: "Temp", colour: PALETTE[0], format: "", points: [[Date.UTC(2026, 2, 1), 2], [Date.UTC(2026, 2, 10), 4.5]] }],
    });
  });

  it("makes a pie of its first series' positive values (in column order), the slices named by x and coloured in the palette's order", () => {
    const t = table('chart:\n  type: pie\n  x: Month\n  series:\n    Cost: "#000000"\n    Sales: ""', sales.replace("| 3 |", "| -3 |"));
    expect(plotOf(t)).toEqual({
      type: "pie",
      title: "",
      x: { name: "Month", format: "" },
      series: { name: "Sales", format: "" },
      slices: [{ label: "Mar", value: 5, colour: PALETTE[0] }],
    });
  });

  it("folds a pie's slices past the eighth into Other", () => {
    const rows = "| k | v |\n|---|---|\n" + Array.from({ length: 10 }, (_, i) => `| s${i} | 1 |`).join("\n");
    const plot = plotOf(table('chart:\n  type: pie\n  x: k\n  series:\n    v: ""', rows));
    expect(plot.type === "pie" && plot.slices.map((s) => s.label)).toEqual(["s0", "s1", "s2", "s3", "s4", "s5", "s6", "Other"]);
    expect(plot.type === "pie" && plot.slices[7]).toEqual({ label: "Other", value: 3, colour: PALETTE[7] });
  });
});

describe("an xy chart over dates written without a date format", () => {
  const fun = (dates: string[]) => `| Task | Date | Fun |\n|---|---|---|\n${dates.map((d, i) => `| t${i} | ${d} | ${10 + i} |`).join("\n")}`;
  const xy = 'chart:\n  type: xy\n  x: Date\n  series:\n    Fun: ""';

  it("reads dates as people write them with dots, day first, and ISO dates, as time", () => {
    for (const dates of [["29.11.2026", "30.11.2026", "1.12.2026"], ["2026-11-29", "2026-11-30", "2026-12-01"]]) {
      const plot = plotOf(table(xy, fun(dates)));
      expect(plot).toMatchObject({ x: { name: "Date", format: "date" } });
      expect(plot.empty).toBeUndefined();
      expect(plot.type === "xy" && plot.series[0].points).toEqual([[Date.UTC(2026, 10, 29), 10], [Date.UTC(2026, 10, 30), 11], [Date.UTC(2026, 11, 1), 12]]);
    }
  });

  it("first guesses an xy chart over such a column", () => {
    const g = guessChart(parseTable(fun(["29.11.2026", "30.11.2026"])));
    expect(g.chart).toEqual({ type: "xy", title: "" });
    expect(g.columns.map((c) => c.chart)).toEqual([undefined, "x", PALETTE[0]]);
  });

  it("says why it draws nothing, and what to do about it", () => {
    expect(plotOf(table(xy, fun(["soon", "later"]))).empty).toEqual({
      reason: "X axis “Date” has no numbers or dates",
      fix: "Write dates as 2026-11-29 or 29.11.2026, or choose another X axis.",
    });
    expect(plotOf(table('chart:\n  type: xy\n  x: Date\n  series:\n    Task: ""', fun(["29.11.2026"]))).empty?.reason).toBe("“Task” has no numbers");
    expect(plotOf(table("chart:\n  type: line\n  x: Date", fun(["29.11.2026"]))).empty?.reason).toBe("No series chosen");
    expect(plotOf(table('chart:\n  type: pie\n  x: Date\n  series:\n    Task: ""', fun(["x"]))).empty?.reason).toBe("“Task” has no numbers above zero");
  });

  it("leaves a date that isn't one, or a date with slashes, out", () => {
    expect(plotOf(table(xy, fun(["31.02.2026", "01/02/2026"]))).empty?.reason).toBe("X axis “Date” has no numbers or dates");
  });

  it("passes the value axis's own ends on", () => {
    expect(plotOf(table('chart:\n  type: xy\n  x: Date\n  y:\n    min: 0\n  series:\n    Fun: ""', fun(["29.11.2026"])))).toMatchObject({ y: { min: 0 } });
  });
});

describe("a first chart for a table without one", () => {
  it("takes the first column that isn't numbers as x, and every numeric column as a series", () => {
    const t = parseTable("| n | Month | Sales | Note |\n|---|---|---|---|\n| 1 | Jan | 3.5 | ok |\n| 2 | Feb | -1 | |");
    const g = guessChart(t);
    expect(g.chart).toEqual({ type: "bar", title: "" });
    expect(g.columns.map((c) => c.chart)).toEqual(["#257de0", "x", "#f47230", undefined]);
  });
});
