// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { pastedRows, tableMarkdown, tablePaste } from "./pasteTable";

describe("pasted rows", () => {
  it("reads a spreadsheet's tab-separated rows, quoted cells and an empty cell included", () => {
    expect(pastedRows('Item\tPrice\tNote\r\nTea\t3.5\t"green\nloose"\r\nCoffee\t\tblack\r\n', "\t")).toEqual([
      ["Item", "Price", "Note"],
      ["Tea", "3.5", "green loose"],
      ["Coffee", "", "black"],
    ]);
  });

  it("detects the delimiter of CSV text", () => {
    expect(pastedRows("Name;Price\nTea;3,50\nCoffee;2,90")).toEqual([
      ["Name", "Price"],
      ["Tea", "3,50"],
      ["Coffee", "2,90"],
    ]);
  });

  it("is null for text that isn't clearly a table: one line, one column, or lines of different widths", () => {
    expect(pastedRows("Tea\t3.5")).toBeNull();
    expect(pastedRows("one\ntwo\nthree")).toBeNull();
    expect(pastedRows("Dear Ann, thank you.\nSee you soon, I hope, and soon.")).toBeNull();
    expect(pastedRows("Item\tPrice\nTea\t3.5\nA closing remark")).toBeNull();
  });

  it("is null for text too large for a table in a note", () => {
    expect(pastedRows("a\tb\n".repeat(6000))).toBeNull();
  });
});

describe("the table's Markdown", () => {
  it("is a header, a delimiter row and the rows, a pipe in a cell escaped", () => {
    expect(
      tableMarkdown([
        ["Item", "Price"],
        ["a|b", "3"],
      ]),
    ).toBe("| Item | Price |\n| --- | --- |\n| a\\|b | 3 |");
  });

  it("keeps the cells' raw values", () => {
    expect(tableMarkdown([["Share", "Date"], ["0.1", "2026-11-30"]])).toBe("| Share | Date |\n| --- | --- |\n| 0.1 | 2026-11-30 |");
  });
});

describe("where a pasted table goes", () => {
  const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";

  it("replaces an empty line, with a blank line to its neighbours", () => {
    const source = "Intro\n\nOutro";
    const edit = tablePaste(source, 6, 6, table)!;
    const after = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
    expect(after).toBe(`Intro\n\n${table}\n\nOutro`);
    expect(after.slice(edit.selStart, edit.selEnd)).toBe("");
    expect(after.slice(0, edit.selStart).endsWith(table)).toBe(true);
  });

  it("moves text around the selection to lines of its own", () => {
    const source = "Before here after";
    const edit = tablePaste(source, 7, 11, table)!;
    expect(source.slice(0, edit.start) + edit.text + source.slice(edit.end)).toBe(`Before\n\n${table}\n\nafter`);
  });

  it("puts a blank line between the table and a line of text next to it", () => {
    const source = "Intro\n\nOutro";
    const edit = tablePaste(source, 5, 5, table)!;
    expect(source.slice(0, edit.start) + edit.text + source.slice(edit.end)).toBe(`Intro\n\n${table}\n\nOutro`);
    const end = tablePaste("Intro\n", 6, 6, table)!;
    expect("Intro\n".slice(0, end.start) + end.text + "Intro\n".slice(end.end)).toBe(`Intro\n\n${table}`);
  });

  it("is null in front matter, fenced code, a quote or a table, where the paste stays text", () => {
    const front = "---\ntags: x\n---\nText";
    expect(tablePaste(front, 6, 6, table)).toBeNull();
    const code = "```\ncode\n```\n";
    expect(tablePaste(code, 6, 6, table)).toBeNull();
    expect(tablePaste("> quoted\n> ", 11, 11, table)).toBeNull();
    const existing = "| x | y |\n| --- | --- |\n| 1 | 2 |\n";
    expect(tablePaste(existing, 26, 26, table)).toBeNull();
  });
});
