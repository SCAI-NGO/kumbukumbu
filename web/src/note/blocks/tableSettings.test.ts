// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { readSettings, writeSettings } from "./tableSettings";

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
});
