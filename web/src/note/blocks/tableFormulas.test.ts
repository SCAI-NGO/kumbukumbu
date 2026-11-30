// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { computeNote, computeTables, rawOf, referencesColumn, renameInFormula, renameReferences, tableSource, writeValues, type TableSource } from "./tableFormulas";
import { parseTable, serialiseTable } from "./tableModel";

const NOW = "2026-11-30T12:00:00";

function table(header: string[], rows: string[][], more: Partial<TableSource> = {}): TableSource {
  return { id: null, header, rows, formats: [], formulas: [], summaries: [], ...more };
}

/** The cells of the one table as raw text, errors as `!message`. */
function cells(t: TableSource, content = "") {
  const [r] = computeTables([t], { content, now: NOW });
  return r.cells.map((row) => row.map((v) => (v.kind === "error" ? `!${v.message}` : rawOf(v))));
}

describe("computing a table's formulas", () => {
  it("computes a column from the other columns of its row", () => {
    const t = table(["A", "B", "C"], [["1", "2", ""], ["3", "4", "9"]], { formulas: [["C", "A * B"]] });
    expect(cells(t)).toEqual([["1", "2", "2"], ["3", "4", "12"]]);
  });

  it("reads prev, null in the first row, with the previous row's computed values", () => {
    const t = table(["Hours", "Target", "Balance"], [["8", "7.7", ""], ["7", "7.7", ""], ["9", "7.7", ""]], {
      formulas: [["Balance", "(prev.Balance || 0) + Hours - Target"]],
    });
    expect(cells(t).map((r) => r[2])).toEqual(["0.3", "-0.4", "0.9"]);
  });

  it("computes in note order, which a caller's sort can't change", () => {
    const t = table(["N", "Run"], [["1", ""], ["2", ""], ["3", ""]], { formulas: [["Run", "(prev.Run || 0) + N"]] });
    expect(cells(t).map((r) => r[1])).toEqual(["1", "3", "6"]);
  });

  it("reads a column by its name through row, spaces included", () => {
    const t = table(["Target per day", "Days", "Total"], [["7.7", "2", ""]], { formulas: [["Total", 'row["Target per day"] * Days']] });
    expect(cells(t)[0][2]).toBe("15.4");
  });

  it("computes the formula columns of a row in the order their references need", () => {
    const t = table(["A", "B", "C"], [["2", "", ""]], { formulas: [["B", "C + 1"], ["C", "A * 10"]] });
    expect(cells(t)[0]).toEqual(["2", "21", "20"]);
  });

  it("makes a cycle in a row an error value naming it", () => {
    const t = table(["A", "B", "C"], [["1", "", ""]], { formulas: [["B", "C + 1"], ["C", "B + 1"]] });
    const [row] = cells(t);
    expect(row[1]).toMatch(/^!.*cycle.*B → C → B/);
    expect(row[2]).toMatch(/^!.*cycle/);
  });

  it("makes a name that is no column an error value", () => {
    const t = table(["Hours", "X"], [["1", ""]], { formulas: [["X", "Hourz + 1"]] });
    expect(cells(t)[0][1]).toBe("!No column 'Hourz'");
    const p = table(["Hours", "X"], [["1", ""]], { formulas: [["X", "prev.Hourz"]] });
    expect(cells(p)[0][1]).toBe("!No column 'Hourz'");
  });

  it("leaves lambdas' names and function names alone", () => {
    const t = table(["A", "X"], [["3", ""]], { formulas: [["X", "[1, 2, A].map(value * 2).reduce(acc + value, 0) + max(1, A)"]] });
    expect(cells(t)[0][1]).toBe("15");
  });

  it("reads typed cells: numbers of numeric columns, dates, text, empty as null", () => {
    const t = table(["N", "D", "T", "E", "X"], [["1.5", "2026-12-01", "ab", "", ""]], {
      formats: [["N", "number:2"], ["D", "date"]],
      formulas: [["X", 'N.isType("number") && D.isType("date") && T.isType("string") && E.isType("null")']],
    });
    expect(cells(t)[0][4]).toBe("true");
  });

  it("reads a raw number in a text column as a number", () => {
    const t = table(["N", "X"], [["4", ""]], { formulas: [["X", "N + 1"]] });
    expect(cells(t)[0][1]).toBe("5");
  });

  it("reads the note's properties through this", () => {
    const t = table(["H", "Pay"], [["2", ""]], { formulas: [["Pay", "H * this.rate"]] });
    expect(cells(t, "---\nrate: 30\n---\n")[0][1]).toBe("60");
  });

  it("reaches nothing outside the note", () => {
    const t = table(["A", "X"], [["1", ""]], { formulas: [["X", 'file("Other.md")']] });
    expect(cells(t)[0][1]).toBe("");
  });

  it("stops at the engine's budget with error values, never a hang", () => {
    const t = table(["A", "X"], [["1", ""], ["2", ""]], { formulas: [["X", '"x".repeat(100000).split("").map(value.repeat(100)).length']] });
    const out = cells(t);
    expect(out.every((r) => r[1].startsWith("!"))).toBe(true);
  });
});

describe("tables of the same note", () => {
  const november = table(["Day", "Balance"], [["1", "1.5"], ["2", "2"]], { id: "november", summaries: [["Balance", "Sum"]] });

  it("reads another table's columns, rows and summary by its block id", () => {
    const december = table(["Day", "Last", "First", "Sum"], [["1", "", "", ""]], {
      id: "december",
      formulas: [["Last", "tables.november.Balance.last()"], ["First", "tables.november.rows[0].Balance"], ["Sum", 'tables["november"].summary.Balance']],
    });
    const [, d] = computeTables([november, december], { content: "", now: NOW });
    expect(d.cells[0].slice(1).map(rawOf)).toEqual(["2", "1.5", "3.5"]);
  });

  it("computes the tables in the order their references need", () => {
    const december = table(["Day", "Carry"], [["1", ""]], { id: "december", formulas: [["Carry", "tables.november.Balance.last()"]] });
    const nov = table(["Day", "Balance"], [["1", "4"]], { id: "november", formulas: [["Balance", "Day * 4"]] });
    const [d] = computeTables([december, nov], { content: "", now: NOW });
    expect(rawOf(d.cells[0][1])).toBe("4");
  });

  it("makes a cycle between tables an error value in every formula of them", () => {
    const a = table(["X"], [[""]], { id: "a", formulas: [["X", "tables.b.X.last()"]] });
    const b = table(["X"], [[""]], { id: "b", formulas: [["X", "tables.a.X.last()"]] });
    const [ra, rb] = computeTables([a, b], { content: "", now: NOW });
    for (const v of [ra.cells[0][0], rb.cells[0][0]]) expect(v.kind === "error" && /cycle.*a → b → a|cycle.*b → a → b/.test(v.message)).toBe(true);
  });

  it("names a table that isn't there, and a column it doesn't have", () => {
    const t = table(["X", "Y"], [["", ""]], { formulas: [["X", "tables.nowhere.A"], ["Y", "tables.november.Hours.last()"]] });
    const [, r] = computeTables([november, t], { content: "", now: NOW });
    expect(r.cells[0][0]).toEqual({ kind: "error", message: "No table 'nowhere'" });
    expect(r.cells[0][1]).toEqual({ kind: "error", message: "No column 'Hours'" });
  });
});

describe("a table's summary row", () => {
  it("gives Bases' summaries and formulas over values, of computed columns too", () => {
    const t = table(["A", "B", "C"], [["1", "x", ""], ["2", "", ""], ["4", "y", ""]], {
      formulas: [["C", "A * 2"]],
      summaries: [["A", "Sum"], ["B", "Filled"], ["C", "values.last()"]],
    });
    const [r] = computeTables([t], { content: "", now: NOW });
    expect(r.summary.map((v) => (v === null ? null : rawOf(v)))).toEqual(["7", "2", "8"]);
  });

  it("is null for a column without one, and an error for a summary it doesn't know", () => {
    const t = table(["A", "B"], [["1", "2"]], { summaries: [["B", "Total"]] });
    const [r] = computeTables([t], { content: "", now: NOW });
    expect(r.summary[0]).toBeNull();
    expect(r.summary[1]?.kind).toBe("error");
  });
});

describe("raw values", () => {
  it("writes numbers with a dot and without float noise, dates as ISO 8601, text as it is", () => {
    const t = table(["A", "B", "C", "D"], [["0.1", "", "", ""]], {
      formulas: [["B", "A + 0.2"], ["C", 'date("2026-12-01")'], ["D", '"a" + "b"']],
    });
    expect(cells(t)[0]).toEqual(["0.1", "0.3", "2026-12-01", "ab"]);
  });
});

describe("renaming a column in a formula", () => {
  it("rewrites bare names, row and prev references, and leaves strings alone", () => {
    expect(renameInFormula('Hours + prev.Hours + row["Hours"] + "Hours".length', "Hours", "Time")).toBe('Time + prev.Time + row["Time"] + "Hours".length');
  });

  it("writes a name that can't stand bare through row and an index", () => {
    expect(renameInFormula("Hours * 2 + prev.Hours", "Hours", "Work hours")).toBe('row["Work hours"] * 2 + prev["Work hours"]');
  });

  it("leaves another table's columns, functions, methods and lambdas' names alone", () => {
    expect(renameInFormula("tables.x.Hours.last() + max(value, 1) + Hours", "Hours", "T")).toBe("tables.x.Hours.last() + max(value, 1) + T");
    expect(renameInFormula("[1].map(value)", "value", "v")).toBe("[1].map(value)");
  });

  it("knows whether a formula reads another table's column", () => {
    expect(referencesColumn("tables.december.Hours.last()", "december", "Hours")).toBe(true);
    expect(referencesColumn('tables["december"].rows', "december", "Hours")).toBe(false);
    expect(referencesColumn("Hours", "december", "Hours")).toBe(false);
  });
});

describe("a note's tables", () => {
  const note = [
    "---",
    "rate: 2",
    "---",
    "<!-- kumbu:table",
    "formulas:",
    "  Balance: \"(prev.Balance || 0) + Hours\"",
    "-->",
    "| Day | Hours | Balance |",
    "|---|--:|--:|",
    "| 1 | 8 | |",
    "| 2 | 7 | |",
    "^november",
    "",
    "> <!-- kumbu:table",
    "> formulas:",
    ">   Carry: \"tables.november.Balance.last() * this.rate\"",
    "> -->",
    "> | Day | Carry |",
    "> |---|---|",
    "> | 1 | |",
    ">",
    "> ^december",
  ].join("\n");

  it("finds each table with its block id and header line, and computes them", () => {
    const { tables, results } = computeNote(note, NOW);
    expect(tables.map((t) => [t.id, t.headerLine])).toEqual([["november", 8], ["december", 18]]);
    expect(results!.map((r) => r.cells.map((row) => row.map(rawOf)))).toEqual([[["1", "8", "8"], ["2", "7", "15"]], [["1", "30"]]]);
  });

  it("computes nothing for a note without formulas or summaries", () => {
    expect(computeNote("| a |\n|---|\n| 1 |", NOW).results).toBeNull();
  });
});

describe("writing computed values", () => {
  const text = ["<!-- kumbu:table", "formulas:", '  C: "A * 2"', "  E: \"nothing\"", "-->", "| A | C | E |", "|---|---|---|", "| 1 |  2 | |", "| 3 | 5 | x |"].join("\n");

  it("writes each formula cell's value as its raw value, an error as an empty cell, and leaves unchanged rows' lines alone", () => {
    const table = parseTable(text);
    const [result] = computeTables([tableSource(table, null)], { content: text, now: NOW });
    const lines = serialiseTable(writeValues(table, result)).split("\n");
    expect(lines.slice(-2)).toEqual(["| 1 |  2 | |", "| 3 | 6 |  |"]);
  });

  it("renames a column's references in every formula of the table", () => {
    const table = renameReferences(parseTable(text), "A", "Amount");
    expect(table.columns[1].formula).toBe("Amount * 2");
  });
});
