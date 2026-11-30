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

describe("tablesOf edge cases", () => {
  it("a comment that is no settings is no part of the table", () => {
    const md = "<!-- kumbu:table\nnot: [valid\n-->\n| A |\n| --- |\n| 1 |\n";
    // readSettings decides; when it refuses, the comment line is the header in blockAt, so the delimiter row no longer follows a header with equal cells.
    expect(tablesOf(md).map((x) => x.frame)).toEqual([{ columns: [{ name: "A", kind: "number", values: [1] }] }]);
  });

  it("duplicate and empty header names get pandas-style names", () => {
    const [t] = tablesOf("| A | | A | A |\n| - | - | - | - |\n| 1 | 2 | 3 | 4 |\n");
    expect(t.frame.columns.map((c) => c.name)).toEqual(["A", "column_2", "A.1", "A.2"]);
  });

  it("a number with a leading zero or over 15 digits keeps the column text", () => {
    const [t] = tablesOf("| Z | L | OK |\n| - | - | - |\n| 007 | 1234567890123456 | 0.5 |\n| 01234 | 1 | 0 |\n");
    expect(t.frame.columns.map((c) => c.kind)).toEqual(["text", "text", "number"]);
    expect(t.frame.columns[0].values).toEqual(["007", "01234"]);
  });

  it("~~~ fences hide tables", () => {
    expect(tablesOf("~~~\n| A |\n| - |\n| 1 |\n~~~\n")).toEqual([]);
  });

  it("a blank line before ^id leaves the id null", () => {
    expect(tablesOf("| A |\n| - |\n| 1 |\n\n^x\n")[0].id).toBeNull();
  });

  it("CRLF input reads like LF", () => {
    const [t] = tablesOf("<!-- kumbu:table\r\nformats:\r\n  D: date\r\n-->\r\n| D | N |\r\n| - | - |\r\n| 2026-01-02 | 3 |\r\n^id\r\n");
    expect(t.id).toBe("id");
    expect(t.frame.columns).toEqual([
      { name: "D", kind: "date", values: ["2026-01-02"] },
      { name: "N", kind: "number", values: [3] },
    ]);
  });

  it("a list item ends the table", () => {
    const [t] = tablesOf("| A |\n| - |\n| 1 |\n- item\n");
    expect(t.frame.columns[0].values).toEqual([1]);
  });
});

describe("generated names never collide", () => {
  const names = (header: string[]) => {
    const row = (c: string) => `| ${header.map(() => c).join(" | ")} |`;
    return tablesOf(`| ${header.join(" | ")} |\n${row("-")}\n${row("1")}\n`)[0].frame.columns.map((c) => c.name);
  };
  it("A, A, A.1", () => expect(names(["A", "A", "A.1"])).toEqual(["A", "A.2", "A.1"]));
  it("A.1, A, A", () => expect(names(["A.1", "A", "A"])).toEqual(["A.1", "A", "A.2"]));
  it("column_2 next to an empty header", () => expect(names(["", "column_1", "x"])).toEqual(["column_2", "column_1", "x"]));
});

describe("frameOfRun names", () => {
  it("duplicate and empty view columns are named pandas-style", () => {
    const f = frameOfRun(run({ columns: ["a", "a", ""], rows: [{ path: "p.md", isNote: true, cells: [text("1"), text("2"), text("3")], group: null, editable: null }] }));
    expect(f.columns.map((c) => c.name)).toEqual(["file.path", "a", "a.1", "column_3"]);
  });
});
