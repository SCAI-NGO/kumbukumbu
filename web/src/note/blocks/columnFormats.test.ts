// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { csvValue, formatCell, formatEntry, isRawValue, parseFormat, readFormatLine, writeFormatLine } from "./columnFormats";

describe("the format line", () => {
  it("reads the exact form only, its attributes in order", () => {
    expect(readFormatLine('<!-- kumbu:table cols="text, number:2, currency:EUR" -->')).toEqual({ attrs: [["cols", "text, number:2, currency:EUR"]], cols: ["text", "number:2", "currency:EUR"] });
    expect(readFormatLine('<!-- kumbu:table calc="x" cols="date" -->  ')).toEqual({ attrs: [["calc", "x"], ["cols", "date"]], cols: ["date"] });
    expect(readFormatLine("<!-- kumbu:table -->")).toEqual({ attrs: [], cols: [] });
    expect(readFormatLine("<!-- a note -->")).toBeNull();
    expect(readFormatLine('<!-- kumbu:table cols="a" --> trailing')).toBeNull();
    expect(readFormatLine("<!-- kumbu:table cols=number -->")).toBeNull();
  });

  it("writes the columns' formats trimmed to the last that isn't text, keeping the other attributes in place", () => {
    expect(writeFormatLine([], ["", "number:2", "text", ""])).toBe('<!-- kumbu:table cols="text, number:2" -->');
    expect(writeFormatLine([["calc", "x"], ["cols", "date"]], ["percent"])).toBe('<!-- kumbu:table calc="x" cols="percent" -->');
    expect(writeFormatLine([["calc", "x"], ["cols", "date"]], ["text"])).toBe('<!-- kumbu:table calc="x" -->');
    expect(writeFormatLine([["cols", "date"]], ["", ""])).toBeNull();
  });
});

describe("a column's format", () => {
  it("reads the known formats and takes anything else as text", () => {
    expect(parseFormat("number")).toEqual({ kind: "number" });
    expect(parseFormat("number:2")).toEqual({ kind: "number", decimals: 2 });
    expect(parseFormat("currency:EUR")).toEqual({ kind: "currency", code: "EUR" });
    expect(parseFormat("currency:USD:0")).toEqual({ kind: "currency", code: "USD", decimals: 0 });
    expect(parseFormat("percent:1")).toEqual({ kind: "percent", decimals: 1 });
    expect(parseFormat("date")).toEqual({ kind: "date" });
    for (const odd of ["", "text", "number:9", "currency:eur", "currency", "duration", "date:2"]) expect(parseFormat(odd)).toEqual({ kind: "text" });
  });

  it("writes a format back as its entry", () => {
    for (const entry of ["number", "number:2", "currency:EUR", "currency:USD:0", "percent", "percent:1", "date"]) expect(formatEntry(parseFormat(entry))).toBe(entry);
    expect(formatEntry({ kind: "text" })).toBe("");
  });

  it("knows a raw value of each format", () => {
    expect(isRawValue("1234.5", "number")).toBe(true);
    expect(isRawValue("-0.75", "currency:EUR")).toBe(true);
    expect(isRawValue("1.234,5", "number")).toBe(false);
    expect(isRawValue("12 €", "currency:EUR")).toBe(false);
    expect(isRawValue("2026-11-29", "date")).toBe(true);
    expect(isRawValue("2026-02-30", "date")).toBe(false);
    expect(isRawValue("", "number")).toBe(true);
    expect(isRawValue("anything", "text")).toBe(true);
  });
});

describe("a cell formatted", () => {
  it("shows numbers, currencies, percentages and dates in the given language", () => {
    expect(formatCell("1234.5", "number:2", "de-AT")).toBe("1.234,50");
    expect(formatCell("1234.567", "number", "en-GB")).toBe("1,234.567");
    expect(formatCell("1234.5", "currency:EUR", "de-AT")).toBe("€ 1.234,50");
    expect(formatCell("1234.5", "currency:EUR", "en-GB")).toBe("€1,234.50");
    expect(formatCell("0.125", "percent:1", "en-GB")).toBe("12.5%");
    expect(formatCell("0.25", "percent", "en-GB")).toBe("25%");
    expect(formatCell("2026-11-29", "date", "en-GB")).toBe("29 Nov 2026");
  });

  it("leaves text, an empty cell and a value that isn't raw as written", () => {
    expect(formatCell("1234.5", "text", "en-GB")).toBeNull();
    expect(formatCell("", "number", "en-GB")).toBeNull();
    expect(formatCell("about 5", "number", "en-GB")).toBeNull();
  });

  it("writes a number for CSV with a decimal comma when asked", () => {
    expect(csvValue("1234.5", "currency:EUR", true)).toBe("1234,5");
    expect(csvValue("0.1", "percent", true)).toBe("0,1");
    expect(csvValue("1234.5", "number", false)).toBe("1234.5");
    expect(csvValue("1.5", "text", true)).toBe("1.5");
    expect(csvValue("2026-11-29", "date", true)).toBe("2026-11-29");
  });
});
