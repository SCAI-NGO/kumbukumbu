// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { writeCsv } from "./csv";
import { csvRows, translate } from "./csvFormulas";
import { computeTables, tableSource } from "./tableFormulas";
import { parseTable } from "./tableModel";

const header = ["Day", "Hours", "Target", "Balance"];
const t = (formula: string, r = 1, sep = ",", decimalComma = false) => translate(formula, header, r, sep, decimalComma);

describe("translating a table formula into a spreadsheet formula", () => {
  it("writes columns as the cells of their row, prev as the row above", () => {
    expect(t("(prev.Balance || 0) + Hours - Target")).toBe("IF(ISBLANK(D2),0,D2)+B3-C3");
    expect(t('row["Hours"] * 2', 0)).toBe("B2*2");
  });

  it("takes prev as null in the first row", () => {
    expect(t("(prev.Balance || 0) + Hours", 0)).toBe("0+B2");
    expect(t("if(prev, prev.Balance, 0) + Hours", 0)).toBe("0+B2");
    expect(t("if(prev, prev.Balance, 0) + Hours", 1)).toBe("IF(TRUE,D2,0)+B3");
  });

  it("keeps the parentheses arithmetic needs, and translates comparisons, if, &&, || and !", () => {
    expect(t("Hours - (Target - 1)")).toBe("B3-(C3-1)");
    expect(t("(Hours + 1) * 2")).toBe("(B3+1)*2");
    expect(t("Hours * 2 + 1")).toBe("B3*2+1");
    expect(t('if(Hours >= Target, "ok", "short")')).toBe('IF(B3>=C3,"ok","short")');
    expect(t("Hours > 1 && Target != 0")).toBe("AND(B3>1,C3<>0)");
    expect(t("Hours > 1 || Target == 0")).toBe("OR(B3>1,C3=0)");
    expect(t("!(Hours > 1)")).toBe("NOT(B3>1)");
    expect(t("-Hours % 7")).toBe("MOD(-B3,7)");
  });

  it("separates arguments with ; and writes decimal commas where the delimiter is a semicolon", () => {
    expect(t("if(Hours > 7.5, 1, 0)", 1, ";", true)).toBe("IF(B3>7,5;1;0)");
  });

  it("gives null for what it can't translate", () => {
    for (const f of ["Hours.round(1)", "tables.x.Hours.last()", "this.rate * Hours", "[1].map(value)", "max(Hours, 1)", "Nope + 1", "("]) expect(t(f)).toBeNull();
  });
});

describe("To CSV's rows of a table with formulas", () => {
  const text = [
    "<!-- kumbu:table",
    "formats:",
    "  Hours: number",
    "formulas:",
    '  Double: "Hours * 2"',
    '  Odd: "Hours.round()"',
    "summaries:",
    "  Hours: Sum",
    '  Double: "values.last()"',
    "-->",
    "| Hours | Double | Odd |",
    "|---|---|---|",
    "| 1.5 | | |",
    "| 2 | | |",
  ].join("\n");
  const table = parseTable(text);
  const [result] = computeTables([tableSource(table, null)], { content: text, now: "2026-11-30T12:00:00" });

  it("writes values and no summary row by default", () => {
    const { rows, asValues } = csvRows(table, result, { decimalComma: false, summary: false, formulas: false });
    expect(rows).toEqual([["Hours", "Double", "Odd"], ["1.5", "3", "2"], ["2", "4", "2"]]);
    expect(asValues).toBe(0);
  });

  it("adds the summary row, and writes formulas past the injection guard, the untranslatable ones as values, counted", () => {
    const { rows, asValues } = csvRows(table, result, { decimalComma: true, summary: true, formulas: true });
    expect(rows).toEqual([
      ["Hours", "Double", "Odd"],
      ["1,5", { formula: "=A2*2" }, "2"],
      ["2", { formula: "=A3*2" }, "2"],
      [{ formula: "=SUM(A2:A3)" }, "4", ""],
    ]);
    expect(asValues).toBe(2);
    expect(writeCsv(rows, ";").split("\r\n")[1]).toBe("1,5;=A2*2;2");
    expect(writeCsv([["=A2*2"]], ";")).toContain("'=A2*2");
  });
});
