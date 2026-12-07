// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { parseTable, serialiseTable } from "./tableModel";
import { readSettings, readSource, sourceLines, writeSettings } from "./tableSettings";
import { rowsFromBody, updatedTable } from "./tableSource";

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

describe("a table's source in its settings", () => {
  it("is read: the note, and the other entries as the table's parameter values", () => {
    const settings = readSettings(["source:", "  note: /Sources/rates.md", "  from: now-30d", "formats:", "  Rate: number:2"]);
    expect(readSource(settings)).toEqual({ note: "/Sources/rates.md", params: [["from", "now-30d"]] });
  });

  it("names no source without a note", () => {
    expect(readSource(readSettings(["source:", "  from: now"]))).toBeNull();
    expect(readSource(null)).toBeNull();
  });

  it("is written first, a path plain and other values quoted where YAML would read them otherwise", () => {
    expect(sourceLines({ note: "/Sources/rates.md", params: [["from", "now-30d"], ["q", "a b"]] })).toEqual(["source:", "  note: /Sources/rates.md", "  from: now-30d", '  q: "a b"']);
    expect(sourceLines({ note: "/My Sources/rates.md", params: [] })).toEqual(["source:", '  note: "/My Sources/rates.md"']);
    const old = readSettings(["formats:", "  Rate: number:2", "custom:", "  kept: yes"]);
    expect(writeSettings(old, { formats: [["Rate", "number:2"]], formulas: [], summaries: [], source: sourceLines({ note: "/S.md", params: [] }) })).toEqual([
      "source:",
      "  note: /S.md",
      "formats:",
      "  Rate: number:2",
      "custom:",
      "  kept: yes",
    ]);
  });

  it("keeps the table's text byte for byte while nothing changes", () => {
    const text = ["<!-- kumbu:table", "source:", "  note: /Sources/rates.md", "-->", "| Day | Rate |", "| --- | ---: |", "| 2026-12-01 | 1.5 |"].join("\n");
    const table = parseTable(text);
    expect(table.source).toEqual({ note: "/Sources/rates.md", params: [] });
    expect(serialiseTable(table)).toBe(text);
  });

  it("taken out leaves the other settings, and no comment where nothing is left", () => {
    const text = ["<!-- kumbu:table", "source:", "  note: /Sources/rates.md", "-->", "| Day | Rate |", "| --- | --- |"].join("\n");
    expect(serialiseTable({ ...parseTable(text), source: null })).toBe("| Day | Rate |\n| --- | --- |");
  });
});

describe("a source's body as rows", () => {
  it("reads CSV with the delimiter it detects", () => {
    expect(rowsFromBody(bytes("Day;Rate\n2026-12-01;1.5\n"), null, "text/csv")).toEqual({ rows: [["Day", "Rate"], ["2026-12-01", "1.5"]] });
  });

  it("reads tab-separated values by their content type", () => {
    expect(rowsFromBody(bytes("Day\tRate\n2026-12-01\t1,5\n"), null, "text/tab-separated-values")).toEqual({ rows: [["Day", "Rate"], ["2026-12-01", "1,5"]] });
  });

  it("reads JSON records, by content type or by their first bracket, the keys in the order they first come", () => {
    const json = JSON.stringify([{ Day: "2026-12-01", Rate: 1.5 }, { Day: "2026-12-02", Rate: null, Note: { a: 1 }, Ok: true }]);
    const rows = [
      ["Day", "Rate", "Note", "Ok"],
      ["2026-12-01", "1.5", "", ""],
      ["2026-12-02", "", '{"a":1}', "true"],
    ];
    expect(rowsFromBody(bytes(json), null, "application/json; charset=utf-8")).toEqual({ rows });
    expect(rowsFromBody(bytes(json), null, null)).toEqual({ rows });
  });

  it("follows the source's format before the content type", () => {
    expect(rowsFromBody(bytes("a,b\n1,2\n"), "csv", "application/json")).toEqual({ rows: [["a", "b"], ["1", "2"]] });
  });

  it("refuses JSON that isn't a list of records, and an empty body", () => {
    expect(rowsFromBody(bytes('{"data": []}'), null, "application/json")).toEqual({ error: expect.stringContaining("isn't a list of records") });
    expect(rowsFromBody(bytes("[1, 2]"), "json", null)).toEqual({ error: expect.stringContaining("isn't a list of records") });
    expect(rowsFromBody(bytes("{"), "json", null)).toEqual({ error: "This isn't JSON." });
    expect(rowsFromBody(bytes("  \n"), null, null)).toEqual({ error: "There is nothing to read." });
  });

  it("refuses more cells than a table in a note holds", () => {
    const many = JSON.stringify(Array.from({ length: 6000 }, (_, i) => ({ a: i, b: i })));
    expect(rowsFromBody(bytes(many), null, "application/json")).toEqual({ error: expect.stringContaining("too many for a table") });
  });
});

describe("a table updated from its source", () => {
  const text = [
    "<!-- kumbu:table",
    "source:",
    "  note: /Sources/rates.md",
    "formats:",
    "  Rate: number:2",
    "formulas:",
    '  Double: "Rate * 2"',
    "-->",
    "| Day | Rate | Double |",
    "| --- | ---: | --- |",
    "| 2026-11-30 | 1.1 | 2.2 |",
  ].join("\n");

  it("takes the source's columns and rows, then its own formula columns, each with its settings by name", () => {
    const next = updatedTable(parseTable(text), [
      ["Day", "Rate", "Volume"],
      ["2026-12-01", "1.5", "10"],
    ]);
    expect(next.rows.map((r) => r.cells)).toEqual([
      ["Day", "Rate", "Volume", "Double"],
      ["2026-12-01", "1.5", "10", ""],
    ]);
    expect(next.columns.map((c) => [c.format, c.formula, c.align])).toEqual([
      ["", undefined, "none"],
      ["number:2", undefined, "right"],
      ["", undefined, "none"],
      ["", "Rate * 2", "none"],
    ]);
    expect(next.source).toEqual({ note: "/Sources/rates.md", params: [] });
    expect(serialiseTable(next).split("\n").slice(0, 8)).toEqual(text.split("\n").slice(0, 8));
  });

  it("puts a formula column the source brings where the source has it, its formula kept", () => {
    const next = updatedTable(parseTable(text), [
      ["Double", "Day", "Rate"],
      ["", "2026-12-01", "1.5"],
    ]);
    expect(next.rows[0].cells).toEqual(["Double", "Day", "Rate"]);
    expect(next.columns[0].formula).toBe("Rate * 2");
  });
});
