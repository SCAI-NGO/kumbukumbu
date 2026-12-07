// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { guessChart, headerOf, PALETTE, plotOf, timeOf } from "./chartData";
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

describe("units from column headers (ADR 0110)", () => {
  it("splits a unit in square brackets off a header, and reads Markdown escapes", () => {
    expect(headerOf("T_hot [°C]")).toEqual({ name: "T_hot", unit: "°C" });
    expect(headerOf("time[s]")).toEqual({ name: "time", unit: "s" });
    expect(headerOf("T\\_hot \\[°C\\]")).toEqual({ name: "T_hot", unit: "°C" });
    expect(headerOf("Sales")).toEqual({ name: "Sales" });
    expect(headerOf("[s]")).toEqual({ name: "[s]" });
    expect(headerOf("note [a very long remark here]")).toEqual({ name: "note [a very long remark here]" });
  });

  it("gives series and the x axis their units, the names without them", () => {
    const rows = "| time [s] | T_hot [°C] | p |\n|---|---|---|\n| 0 | 600 | 1 |\n| 10 | 690 | 2 |";
    const plot = plotOf(table('chart:\n  type: xy\n  x: time [s]\n  series:\n    T_hot [°C]: ""\n    p: ""', rows));
    expect(plot).toMatchObject({ x: { name: "time", unit: "s" }, series: [{ name: "T_hot", unit: "°C" }, { name: "p" }] });
    expect(plot.type === "xy" && "unit" in plot.series[1]).toBe(false);
  });
});

describe("limit lines and events (ADR 0111)", () => {
  const rows = "| t | T |\n|---|---|\n| 0 | 600 |\n| 100 | 690 |\n| 200 | 550 |";
  const xy = (extra: string) => table(`chart:\n  type: xy\n  x: t\n  series:\n    T: ""\n${extra}`, rows);

  it("passes limit lines on, and reads events as the x axis reads them", () => {
    const plot = plotOf(xy('  lines:\n    target: 690\n  events:\n    burner off: 120\n    swap: "150..180"\n    bad: soon'));
    expect(plot).toMatchObject({
      lines: [{ label: "target", value: 690 }],
      events: [
        { label: "burner off", from: 120 },
        { label: "swap", from: 150, to: 180 },
      ],
    });
  });

  it("reads dates on a date axis, and categories by their label", () => {
    const dated = table('chart:\n  type: xy\n  x: d\n  series:\n    v: ""\n  events:\n    e: 2026-11-30T12:00', "| d | v |\n|---|---|\n| 2026-11-29 | 1 |\n| 2026-12-01 | 2 |");
    expect(plotOf(dated)).toMatchObject({ events: [{ label: "e", from: Date.UTC(2026, 10, 30, 12) }] });
    const cats = table('chart:\n  type: line\n  x: m\n  series:\n    v: ""\n  events:\n    e: "Feb..Mar"\n    f: Dec', "| m | v |\n|---|---|\n| Jan | 1 |\n| Feb | 2 |\n| Mar | 3 |");
    expect(plotOf(cats)).toMatchObject({ events: [{ label: "e", from: 1, to: 2 }] });
  });

  it("takes events from a table's rows: x, label, until", () => {
    const plot = plotOf(xy(""), { eventRows: [["120", "burner off", ""], ["150", "swap", "180"], ["x", "bad", ""]] });
    expect(plot).toMatchObject({ events: [{ label: "burner off", from: 120 }, { label: "swap", from: 150, to: 180 }] });
  });

  it("reads numbers with an exponent, and date-times with a space or a zone", () => {
    expect(timeOf("2026-11-29 10:15:30")).toBe(Date.UTC(2026, 10, 29, 10, 15, 30));
    expect(timeOf("2026-11-29T10:15:30Z")).toBe(Date.UTC(2026, 10, 29, 10, 15, 30));
    expect(timeOf("2026-11-29T10:15:30+01:00")).toBe(Date.UTC(2026, 10, 29, 9, 15, 30));
    const plot = plotOf(table('chart:\n  type: xy\n  x: a\n  series:\n    b: ""', "| a | b |\n|---|---|\n| 1e-3 | 2.5E2 |"));
    expect(plot.type === "xy" && plot.series[0].points).toEqual([[0.001, 250]]);
  });
});
