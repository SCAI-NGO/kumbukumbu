// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * To CSV's rows of a table with formulas (table formulas spec §8): the values by default; with the option, each formula
 * translated into a spreadsheet formula where it can be (columns as the cells of their row, `prev` as the row above,
 * arithmetic, comparisons, if, &&, ||, the common summaries), else its value; and the summary row, if asked for.
 */

import type { Expr, Operator } from "eidolon-core/query/expr";
import { ExpressionParser } from "eidolon-core/query/parser";
import { csvValue } from "./columnFormats";
import type { CsvFormula } from "./csv";
import { rawOf, type TableResult } from "./tableFormulas";
import type { Table } from "./tableModel";

export type CsvOptions = { decimalComma: boolean; summary: boolean; formulas: boolean };

/** A cell's column as a spreadsheet names it: A, B, …, Z, AA. */
const letter = (index: number) => {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

// A part translated: its text and how tightly it binds (a function call or a cell binds as tightly as anything), or the
// null of `prev` in the first row; null where it can't be translated.
type Part = { text: string; binds: number } | "null" | null;

const ATOM = 9;
const BINARY: Partial<Record<Operator, { op: string; binds: number }>> = {
  Equal: { op: "=", binds: 1 }, NotEqual: { op: "<>", binds: 1 }, Less: { op: "<", binds: 1 }, LessOrEqual: { op: "<=", binds: 1 },
  Greater: { op: ">", binds: 1 }, GreaterOrEqual: { op: ">=", binds: 1 },
  Add: { op: "+", binds: 2 }, Subtract: { op: "-", binds: 2 }, Multiply: { op: "*", binds: 3 }, Divide: { op: "/", binds: 3 },
};

/** The spreadsheet formula of a table formula for the cell in body row `r` (0 is the first), without its `=`; null where it can't be. */
export function translate(formula: string, header: readonly string[], r: number, sep: string, decimalComma: boolean): string | null {
  let expr: Expr;
  try {
    expr = ExpressionParser.parse(formula);
  } catch {
    return null;
  }
  // The header is the sheet's row 1, so the first body row is its row 2.
  const cell = (name: string, row: number): Part => {
    const c = header.indexOf(name);
    return c < 0 ? null : row < 0 ? "null" : { text: `${letter(c)}${row + 2}`, binds: ATOM };
  };
  const call = (name: string, args: string[]): { text: string; binds: number } => ({ text: `${name}(${args.join(sep)})`, binds: ATOM });
  const wrap = (p: { text: string; binds: number }, binds: number) => (p.binds < binds ? `(${p.text})` : p.text);
  const columnOf = (e: Expr): { of: string; name: string } | null => {
    if ((e.kind !== "member" && e.kind !== "index") || e.target.kind !== "name") return null;
    if (e.kind === "member") return { of: e.target.name, name: e.name };
    return e.index.kind === "literal" && e.index.value.kind === "text" ? { of: e.target.name, name: e.index.value.text } : null;
  };
  const go = (e: Expr): Part => {
    switch (e.kind) {
      case "literal": {
        const v = e.value;
        if (v.kind === "number") return { text: decimalComma ? rawOf(v).replace(".", ",") : rawOf(v), binds: ATOM };
        if (v.kind === "text") return { text: `"${v.text.replace(/"/g, '""')}"`, binds: ATOM };
        if (v.kind === "boolean") return { text: v.boolean ? "TRUE" : "FALSE", binds: ATOM };
        return v.kind === "null" ? "null" : null;
      }
      case "name":
        if (e.name === "prev") return r === 0 ? "null" : { text: "TRUE", binds: ATOM };
        return cell(e.name, r);
      case "member":
      case "index": {
        const column = columnOf(e);
        if (column?.of === "prev") return cell(column.name, r - 1);
        if (column?.of === "row") return cell(column.name, r);
        return null;
      }
      case "unary": {
        const operand = go(e.operand);
        if (operand === null || operand === "null") return null;
        return e.operator === "Not" ? call("NOT", [operand.text]) : { text: `-${wrap(operand, 4)}`, binds: 4 };
      }
      case "binary": {
        const left = go(e.left);
        const right = go(e.right);
        if (e.operator === "Or") {
          // `x || default` takes the default where x is empty; `a || b` of two conditions is OR.
          if (left === "null") return right;
          if (left === null || right === null || right === "null") return null;
          const isDefault = e.right.kind === "literal" && e.right.value.kind !== "boolean";
          return isDefault ? call("IF", [call("ISBLANK", [left.text]).text, right.text, left.text]) : call("OR", [left.text, right.text]);
        }
        if (left === null || right === null || left === "null" || right === "null") return null;
        if (e.operator === "And") return call("AND", [left.text, right.text]);
        if (e.operator === "Remainder") return call("MOD", [left.text, right.text]);
        const b = BINARY[e.operator];
        if (!b) return null;
        // Left-associative: on the right, an operator of the same strength keeps its parentheses (a - (b - c)).
        return { text: `${wrap(left, b.binds)}${b.op}${wrap(right, b.binds + 1)}`, binds: b.binds };
      }
      case "call": {
        if (e.callee.kind !== "name" || e.callee.name !== "if" || e.args.length < 2 || e.args.length > 3) return null;
        const condition = go(e.args[0]);
        if (condition === "null") return go(e.args[2] ?? { kind: "literal", value: { kind: "null" }, position: 0 });
        const parts = e.args.map(go);
        if (parts.some((p) => p === null || p === "null")) return null;
        return call("IF", parts.map((p) => (p as { text: string }).text));
      }
      default:
        return null;
    }
  };
  const out = go(expr);
  return out === null || out === "null" ? null : out.text;
}

const SPREADSHEET: Record<string, string> = { Sum: "SUM", Average: "AVERAGE", Min: "MIN", Max: "MAX", Median: "MEDIAN", Filled: "COUNTA", Empty: "COUNTBLANK" };

/** The rows To CSV writes, and how many formulas (a column's, a summary) went out as values. */
export function csvRows(table: Table, result: TableResult | null, options: CsvOptions): { rows: (string | CsvFormula)[][]; asValues: number } {
  const header = table.rows[0].cells;
  const sep = options.decimalComma ? ";" : ",";
  const valueOf = (raw: string, c: number) => csvValue(raw, table.columns[c].format, options.decimalComma);
  const asValues = new Set<string>();
  const body = table.rows.slice(1).map((row, r) =>
    row.cells.map((raw, c): string | CsvFormula => {
      const formula = table.columns[c].formula;
      const value = formula !== undefined && result ? rawOf(result.cells[r][c]) : raw;
      if (formula === undefined || !options.formulas) return valueOf(value, c);
      const translated = translate(formula, header, r, sep, options.decimalComma);
      if (translated === null) asValues.add(`c${c}`);
      return translated === null ? valueOf(value, c) : { formula: `=${translated}` };
    }),
  );
  const rows: (string | CsvFormula)[][] = [header, ...body];
  if (options.summary && result && result.summary.some((v) => v !== null)) {
    const last = table.rows.length;
    rows.push(
      table.columns.map((col, c): string | CsvFormula => {
        const v = result.summary[c];
        if (v === null) return "";
        const fn = SPREADSHEET[col.summary ?? ""];
        if (options.formulas && fn && last >= 2) return { formula: `=${fn}(${letter(c)}2:${letter(c)}${last})` };
        if (options.formulas) asValues.add(`s${c}`);
        return valueOf(rawOf(v), c);
      }),
    );
  }
  return { rows, asValues: asValues.size };
}
