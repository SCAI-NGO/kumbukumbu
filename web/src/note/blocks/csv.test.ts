// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { detectDelimiter, MAX_CELLS, MAX_TEXT, parseCsv, readCsv, writeCsv } from "./csv";

describe("reading CSV", () => {
  it("splits on the delimiter, with RFC 4180 quotes, a doubled quote and a quoted field over lines", () => {
    expect(parseCsv('a;"b ""c"" d";"e;f"\r\n"g\nh";i;\n', ";")).toEqual([
      ["a", 'b "c" d', "e;f"],
      ["g h", "i", ""],
    ]);
  });

  it("drops a byte order mark, reads LF, CRLF and a lone CR, and skips blank lines", () => {
    expect(parseCsv("\uFEFFa,b\n\n1,2\r\n3,4\r5,6", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ]);
  });

  it("keeps a quote in the middle of a field as it is", () => {
    expect(parseCsv('a 5" b,c', ",")).toEqual([['a 5" b', "c"]]);
  });

  it("detects the delimiter that gives the same number of fields on most lines", () => {
    expect(detectDelimiter("Name;Price\nTea;3,50\nCoffee;2,90")).toBe(";");
    expect(detectDelimiter("Name,Price\nTea,3.50\nCoffee,2.90")).toBe(",");
    expect(detectDelimiter("Name\tNote\nTea\tgreen, loose\nCoffee\tblack; strong")).toBe("\t");
    expect(detectDelimiter('a,"b;c"\nd,"e;f"')).toBe(",");
  });

  it("falls back to the comma when no delimiter splits a line", () => {
    expect(detectDelimiter("one\ntwo")).toBe(",");
  });

  it("reads the rows with the detected or the given delimiter", () => {
    expect(readCsv("a;b\n1;2")).toEqual({ delimiter: ";", detected: ";", rows: [["a", "b"], ["1", "2"]] });
    expect(readCsv("a;b\n1;2", ",")).toEqual({ delimiter: ",", detected: ";", rows: [["a;b"], ["1;2"]] });
  });

  it("refuses text over the limits, and text with nothing in it", () => {
    expect(readCsv("x".repeat(MAX_TEXT + 1))).toEqual({ error: "This is more than 1 MiB of text, too much for a table in a note." });
    const wide = Array.from({ length: 101 }, () => Array(100).fill("x").join(",")).join("\n");
    expect(readCsv(wide)).toEqual({ error: `This is more than ${MAX_CELLS.toLocaleString("en")} cells, too many for a table in a note.` });
    expect(readCsv(" \n\n")).toEqual({ error: "There is nothing to read." });
  });
});

describe("writing CSV", () => {
  it("writes a byte order mark, CRLF line ends, and quotes only where it must", () => {
    expect(writeCsv([["a", "b;c", 'say "hi"'], [" lead", "trail ", "line\nbreak"]], ";")).toBe(
      '\uFEFFa;"b;c";"say ""hi"""\r\n" lead";"trail ";"line\nbreak"\r\n',
    );
  });

  it("quotes on its own delimiter only", () => {
    expect(writeCsv([["a;b", "c,d", "e\tf"]], ",")).toBe('\uFEFFa;b,"c,d",e\tf\r\n');
    expect(writeCsv([["a;b", "c,d", "e\tf"]], "\t")).toBe('\uFEFFa;b\tc,d\t"e\tf"\r\n');
  });

  it("writes a cell a spreadsheet would run as a formula with a leading apostrophe, a plain number as it is", () => {
    expect(writeCsv([["=SUM(A1)", "+1+2", "-x", "@cmd", "\tx", "-5", "+3.5", "-1,25", "1e3", "a=b"]], ";")).toBe(
      "\uFEFF'=SUM(A1);'+1+2;'-x;'@cmd;'\tx;-5;+3.5;-1,25;1e3;a=b\r\n",
    );
  });

  it("reads back what it wrote", () => {
    const rows = [["Name", "Note"], ['a "b"', "c;d"], ["", " e "]];
    expect(readCsv(writeCsv(rows, ";"))).toMatchObject({ delimiter: ";", rows });
  });
});
