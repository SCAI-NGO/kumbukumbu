// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { compareCells, matchesFilter, nextSort, visibleRows, type Cell } from "./tableView";

const c = (text: string, sort?: string): Cell => ({ text, sort: sort ?? text });

describe("compareCells", () => {
  it("compares numbers as numbers", () => {
    expect(compareCells(c("9"), c("10"), "en")).toBeLessThan(0);
    expect(compareCells(c("-2.5"), c("1"), "en")).toBeLessThan(0);
  });

  it("compares formatted numbers by their raw value", () => {
    expect(compareCells(c("1.234,50 €", "1234.5"), c("999,00 €", "999"), "de")).toBeGreaterThan(0);
  });

  it("compares text in the reader's language, digits within it as numbers", () => {
    expect(compareCells(c("Ärger"), c("Bach"), "de")).toBeLessThan(0);
    expect(compareCells(c("item 2"), c("item 10"), "en")).toBeLessThan(0);
    expect(compareCells(c("apple"), c("Apple"), "en")).toBe(0);
  });

  it("compares ISO dates in time order", () => {
    expect(compareCells(c("5 Jan 2026", "2026-01-05"), c("1 Dec 2025", "2025-12-01"), "en")).toBeGreaterThan(0);
  });
});

describe("matchesFilter", () => {
  it("finds text anywhere in the cell, in any case", () => {
    expect(matchesFilter(c("Stirling engine 2"), "ENGINE", "en")).toBe(true);
    expect(matchesFilter(c("Stirling engine 2"), "turbine", "en")).toBe(false);
  });

  it("matches the raw value as well as the shown one", () => {
    expect(matchesFilter(c("1.234,50 €", "1234.5"), "1234", "de")).toBe(true);
  });

  it("compares with an operator in front", () => {
    expect(matchesFilter(c("693"), ">= 690", "en")).toBe(true);
    expect(matchesFilter(c("550"), ">=690", "en")).toBe(false);
    expect(matchesFilter(c("550"), "<600", "en")).toBe(true);
    expect(matchesFilter(c("550"), "> 550", "en")).toBe(false);
    expect(matchesFilter(c("Done"), "=done", "en")).toBe(true);
    expect(matchesFilter(c("Done later"), "=done", "en")).toBe(false);
    expect(matchesFilter(c("Open"), "!=done", "en")).toBe(true);
    expect(matchesFilter(c("1 Dec 2025", "2025-12-01"), "< 2026-01-01", "en")).toBe(true);
  });

  it("keeps an empty cell out of a comparison but in a not-equal", () => {
    expect(matchesFilter(c(""), "<10", "en")).toBe(false);
    expect(matchesFilter(c(""), "!=x", "en")).toBe(true);
  });

  it("takes an operator alone as text", () => {
    expect(matchesFilter(c("a > b"), ">", "en")).toBe(true);
  });

  it("lets an empty filter through", () => {
    expect(matchesFilter(c("anything"), "  ", "en")).toBe(true);
  });
});

describe("visibleRows", () => {
  const names = ["Name", "Temp"];
  const rows = [
    [c("b"), c("690")],
    [c("a"), c("")],
    [c("c"), c("550")],
    [c("d"), c("693")],
  ];

  it("keeps the note's order without a sort or filter", () => {
    expect(visibleRows(rows, names, { sort: null, filters: {} }, "en")).toEqual([0, 1, 2, 3]);
  });

  it("sorts up and down by a column, empty cells last either way", () => {
    expect(visibleRows(rows, names, { sort: { column: "Temp", dir: "asc" }, filters: {} }, "en")).toEqual([2, 0, 3, 1]);
    expect(visibleRows(rows, names, { sort: { column: "Temp", dir: "desc" }, filters: {} }, "en")).toEqual([3, 0, 2, 1]);
  });

  it("keeps equal rows in the note's order", () => {
    const same = [[c("x"), c("1")], [c("y"), c("1")], [c("z"), c("0")]];
    expect(visibleRows(same, names, { sort: { column: "Temp", dir: "desc" }, filters: {} }, "en")).toEqual([0, 1, 2]);
  });

  it("filters by every column's filter at once", () => {
    expect(visibleRows(rows, names, { sort: null, filters: { Temp: ">600", Name: "d" } }, "en")).toEqual([3]);
  });

  it("ignores a sort or filter on a column the table no longer has", () => {
    expect(visibleRows(rows, names, { sort: { column: "Gone", dir: "asc" }, filters: { Gone: "x" } }, "en")).toEqual([0, 1, 2, 3]);
  });
});

describe("nextSort", () => {
  it("goes up, down, then back to the note's order", () => {
    expect(nextSort(null, "A")).toEqual({ column: "A", dir: "asc" });
    expect(nextSort({ column: "A", dir: "asc" }, "A")).toEqual({ column: "A", dir: "desc" });
    expect(nextSort({ column: "A", dir: "desc" }, "A")).toBeNull();
    expect(nextSort({ column: "A", dir: "desc" }, "B")).toEqual({ column: "B", dir: "asc" });
  });
});
