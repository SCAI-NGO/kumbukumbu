import { describe, expect, it } from "vitest";
import type { Cell, QueryRun } from "../queries/contract";
import { frameOfRun, tablesOf } from "./columns";

const table = (rows: string[], comment = "") => `${comment}${rows.join("\n")}\n`;

describe("tablesOf", () => {
  it("a number column is numbers", () => {
    const [t] = tablesOf(table(["| Item | Qty |", "| --- | --- |", "| a | 3 |", "| b | 4.5 |"]));
    expect(t.frame.columns).toEqual([
      { name: "Item", kind: "text", values: ["a", "b"] },
      { name: "Qty", kind: "number", values: [3, 4.5] },
    ]);
  });

  it("a percent cell is its fraction", () => {
    const comment = "<!-- kumbu:table\nformats:\n  Share: percent:1\n-->\n";
    const [t] = tablesOf(table(["| Share |", "| --- |", "| 0.125 |"], comment));
    expect(t.frame.columns[0]).toEqual({ name: "Share", kind: "number", values: [0.125] });
  });

  it("a date column is ISO dates", () => {
    const comment = "<!-- kumbu:table\nformats:\n  Day: date\n-->\n";
    const [t] = tablesOf(table(["| Day |", "| --- |", "| 2026-11-30 |"], comment));
    expect(t.frame.columns[0]).toEqual({ name: "Day", kind: "date", values: ["2026-11-30"] });
  });

  it("an empty cell is null", () => {
    const [t] = tablesOf(table(["| A | B |", "| --- | --- |", "| 1 | x |", "|  | y |"]));
    expect(t.frame.columns[0].values).toEqual([1, null]);
  });

  it("a cell that starts with = is text", () => {
    const [t] = tablesOf(table(["| A |", "| --- |", "| =1+1 |"]));
    expect(t.frame.columns[0]).toEqual({ name: "A", kind: "text", values: ["=1+1"] });
  });

  it("a table's block id is its id", () => {
    const [t] = tablesOf("| A |\n| --- |\n| 1 |\n^costs\n\nafter\n");
    expect(t.id).toBe("costs");
    expect(t.frame.columns[0].values).toEqual([1]);
  });

  it("two tables in order, code left out", () => {
    const md = "```\n| X |\n| --- |\n| 9 |\n```\n\n| A |\n| --- |\n| 1 |\n\ntext\n\n| B |\n| --- |\n| 2 |\n";
    const ts = tablesOf(md);
    expect(ts.map((t) => [t.id, t.frame.columns[0].name])).toEqual([[null, "A"], [null, "B"]]);
  });
});

const text = (v: string): Cell => ({ t: "text", v });
const run = (over: Partial<QueryRun>): QueryRun => ({
  view: "v", views: ["v"], columns: ["name", "n"], total: 2, limit: null, rows: [], groups: null, summaries: [], warnings: [], meaning: null, asOf: null, ...over,
});

describe("frameOfRun", () => {
  const rows = [
    { path: "a.md", isNote: true, cells: [text("A"), { t: "number", v: 1 } as Cell], group: null, editable: null },
    { path: "b.md", isNote: true, cells: [text("B"), { t: "null" } as Cell], group: null, editable: null },
  ];

  it("a run's rows become columns with file.path", () => {
    const f = frameOfRun(run({ rows }));
    expect(f.columns).toEqual([
      { name: "file.path", kind: "text", values: ["a.md", "b.md"] },
      { name: "name", kind: "text", values: ["A", "B"] },
      { name: "n", kind: "number", values: [1, null] },
    ]);
    expect(f.index).toBe("file.path");
  });

  it("groups and summaries are left out", () => {
    const f = frameOfRun(run({
      rows,
      groups: [{ property: "name", value: text("g"), count: 2, summaries: [] }],
      summaries: [{ column: "n", fn: "sum", value: { t: "number", v: 1 }, skipped: 0 }],
    }));
    expect(f.columns[0].values).toEqual(["a.md", "b.md"]);
  });
});
