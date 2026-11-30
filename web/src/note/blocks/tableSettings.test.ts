// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { readSettings, writeSettings as write, type Settings, type Written } from "./tableSettings";

const writeSettings = (old: Settings | null, formats: [string, string][], rest: Partial<Written> = {}) =>
  write(old, { formats, formulas: old?.formulas ?? [], summaries: old?.summaries ?? [], ...rest });

describe("a table's settings comment", () => {
  it("reads the formats by column name, plain or quoted, and keeps every section", () => {
    const body = ["formats:", "  Price: currency:EUR", '  "Weight: kg": number:2', "  'It''s': date", "", "summaries:", "  Price: Sum"];
    const s = readSettings(body)!;
    expect(s.formats).toEqual([
      ["Price", "currency:EUR"],
      ["Weight: kg", "number:2"],
      ["It's", "date"],
    ]);
    expect(s.sections.map((x) => x.key)).toEqual(["formats", "summaries"]);
  });

  it("is no settings comment where the lines aren't the subset", () => {
    expect(readSettings(["formats: [a, b]"])).toBeNull();
    expect(readSettings(["formats:", "Price: number"])).toBeNull();
    expect(readSettings(["just a note"])).toBeNull();
    expect(readSettings(["formats:", "  - number"])).toBeNull();
  });

  it("writes the formats in place, text left out, names quoted where YAML would misread them, other sections as they were", () => {
    const old = readSettings(["summaries:", "  Price: Sum", "formats:", "  Old: date"])!;
    expect(writeSettings(old, [["Item", ""], ["Price", "currency:EUR"], ["Weight: kg", "number:2"], ["yes", "percent"]])).toEqual([
      "summaries:",
      "  Price: Sum",
      "formats:",
      "  Price: currency:EUR",
      '  "Weight: kg": number:2',
      '  "yes": percent',
    ]);
    expect(writeSettings(null, [["A", "number"]])).toEqual(["formats:", "  A: number"]);
    expect(writeSettings(old, [["A", "text"]])).toEqual(["summaries:", "  Price: Sum"]);
    expect(writeSettings(readSettings(["formats:", "  A: date"]), [["A", ""]])).toBeNull();
  });

  it("reads back what it wrote", () => {
    const formats: [string, string][] = [["Name with \"quote\"", "number"], ["#tag", "date"], ["a\\b", "percent:1"]];
    expect(readSettings(writeSettings(null, formats)!)!.formats).toEqual(formats);
  });

  it("reads and writes formulas and summaries, a formula double-quoted, new sections in the editor's order", () => {
    const s = readSettings(["chart:", "  type: bar", "formats:", "  Hours: number", "formulas:", '  Balance: "(prev.Balance || 0) + Hours - row[\\"Target\\"]"', "summaries:", "  Hours: Sum"])!;
    expect(s.formulas).toEqual([["Balance", '(prev.Balance || 0) + Hours - row["Target"]']]);
    expect(s.summaries).toEqual([["Hours", "Sum"]]);
    expect(write(s, { formats: [["Hours", "number"]], formulas: s.formulas, summaries: [["Hours", "Sum"], ["Balance", "values.last()"]] })).toEqual([
      "chart:",
      "  type: bar",
      "formats:",
      "  Hours: number",
      "formulas:",
      '  Balance: "(prev.Balance || 0) + Hours - row[\\"Target\\"]"',
      "summaries:",
      "  Hours: Sum",
      '  Balance: "values.last()"',
    ]);
    expect(write(null, { formats: [], formulas: [["B", "A * 2"]], summaries: [] })).toEqual(["formulas:", '  B: "A * 2"']);
    expect(write(readSettings(["summaries:", "  A: Sum"]), { formats: [["A", "number"]], formulas: [["B", "A"]], summaries: [["A", "Sum"]] })).toEqual([
      "formats:",
      "  A: number",
      "formulas:",
      "  B: A",
      "summaries:",
      "  A: Sum",
    ]);
  });
});
