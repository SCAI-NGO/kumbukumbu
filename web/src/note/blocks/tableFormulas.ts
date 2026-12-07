// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A note's table formulas computed (table formulas spec §3–§5, ADR 0058): each table's formula columns and summary row,
 * in the Bases language and by its engine, in note order, the tables in the order their `tables.` references need. The
 * engine runs without a vault, so nothing outside the note is reached. No React; Read mode and the editor share it.
 */

import { QueryError, QuerySyntaxError } from "eidolon-core/query/errors";
import { Evaluator } from "eidolon-core/query/evaluator";
import type { Expr } from "eidolon-core/query/expr";
import { QueryNote } from "eidolon-core/query/note";
import { ExpressionParser } from "eidolon-core/query/parser";
import { Properties } from "eidolon-core/query/properties";
import { SUMMARIES } from "eidolon-core/query/summaries";
import { i18n } from "../../i18n/i18n";
import { NULL, dateValue, errorValue, listValue, numberValue, objectValue, textValue, type Value } from "eidolon-core/query/value";
import { localTime } from "eidolon-core/read/queries";
import { blockText, tableBlocks, type Block } from "./blockAt";
import { dateOf, parseFormat, rawNumber } from "./columnFormats";
import { parseTable, setCell, type Table } from "./tableModel";

/** One table of the note as written: its block id, header, body cells, and its settings' column sections. */
export type TableSource = {
  id: string | null;
  header: string[];
  rows: string[][];
  formats: [string, string][];
  formulas: [string, string][];
  summaries: [string, string][];
};

/** A table computed: every cell's value (formula columns computed, the others read), and the summary row (null where a
 * column has none). */
export type TableResult = { cells: Value[][]; summary: (Value | null)[] };

// Obsidian's summaries of dates, which a base doesn't have yet: the earliest and latest of a column's dates.
const datesOf = (values: readonly Value[]) => values.filter((v): v is Extract<Value, { kind: "date" }> => v.kind === "date").sort((a, b) => (a.moment < b.moment ? -1 : a.moment > b.moment ? 1 : 0));
const DATES = new Map([
  ["Earliest", { gives: (v: readonly Value[]) => datesOf(v)[0] ?? NULL }],
  ["Latest", { gives: (v: readonly Value[]) => datesOf(v).at(-1) ?? NULL }],
]);

/** Names a formula sees that aren't columns. */
const SPECIAL = new Set(["prev", "row", "tables", "this"]);
const LAMBDA = new Set(["value", "index", "acc"]);
const BARE = /^[\p{L}_][\p{L}\p{Nd}_]*$/u;
const NOT_BARE = new Set([...SPECIAL, ...LAMBDA, "file", "note", "formula", "true", "false", "null"]);

/** A cell read: a raw number of a numeric column (or a text one) a number, a date column's date its date, empty null. */
function cellValue(raw: string, entry: string | undefined): Value {
  if (raw === "") return NULL;
  const kind = parseFormat(entry ?? "").kind;
  if (kind === "date") return dateOf(raw) ? dateValue(raw) : textValue(raw);
  return rawNumber.test(raw) ? numberValue(Number(raw)) : textValue(raw);
}

/** A value as the cell holds it (§4.7): a number with a dot and without float noise, a date as ISO 8601, text as it is;
 * null and an error are the empty cell. */
export function rawOf(v: Value): string {
  switch (v.kind) {
    case "null":
    case "error": return "";
    case "text": return v.text;
    case "boolean": return String(v.boolean);
    case "date": return v.hasTime ? v.moment : v.moment.slice(0, 10);
    case "number": {
      if (!Number.isFinite(v.number)) return String(v.number);
      // Twelve significant digits keep what a person types and drop what binary fractions add (8 - 7.7).
      const n = Number(v.number.toPrecision(12));
      return n === 0 ? "0" : n.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
    }
    case "list": return v.items.map(rawOf).join(", ");
    default: return "";
  }
}

// What a formula reads, found by walking it: the columns of its own row (bare, row.X, row["X"]), the tables, and the first
// name that is no column.
type Reads = { row: Set<string>; tables: Set<string>; problem: string | null };

/** `tables.x` or `tables["x"]`: the id, else null. */
function tableOf(e: Expr): string | null {
  if (e.kind === "member" && e.target.kind === "name" && e.target.name === "tables") return e.name;
  if (e.kind === "index" && e.target.kind === "name" && e.target.name === "tables" && e.index.kind === "literal" && e.index.value.kind === "text") return e.index.value.text;
  return null;
}

/** `prev.X`, `row.X`, `prev["X"]`, `row["X"]`: which of the two and the column, else null. */
function columnOf(e: Expr): { of: "prev" | "row"; name: string } | null {
  if ((e.kind !== "member" && e.kind !== "index") || e.target.kind !== "name" || (e.target.name !== "prev" && e.target.name !== "row")) return null;
  const of = e.target.name;
  if (e.kind === "member") return { of, name: e.name };
  return e.index.kind === "literal" && e.index.value.kind === "text" ? { of, name: e.index.value.text } : null;
}

/** Walks a formula's parts with whether it is inside a method's arguments, where value, index and acc are a lambda's. */
function walk(e: Expr, visit: (e: Expr, inLambda: boolean) => boolean, inLambda = false): void {
  if (!visit(e, inLambda)) return;
  switch (e.kind) {
    case "member": return walk(e.target, visit, inLambda);
    case "index": walk(e.target, visit, inLambda); return walk(e.index, visit, inLambda);
    case "call":
      // A function's name is no column; a method's target is walked, and its arguments may be lambdas.
      if (e.callee.kind === "member") walk(e.callee.target, visit, inLambda);
      else if (e.callee.kind !== "name") walk(e.callee, visit, inLambda);
      for (const a of e.args) walk(a, visit, inLambda || e.callee.kind === "member");
      return;
    case "unary": return walk(e.operand, visit, inLambda);
    case "binary": walk(e.left, visit, inLambda); return walk(e.right, visit, inLambda);
    case "list": for (const i of e.items) walk(i, visit, inLambda); return;
    case "object": for (const [, v] of e.entries) walk(v, visit, inLambda); return;
  }
}

function readsOf(expr: Expr, header: readonly string[], headers: ReadonlyMap<string, readonly string[]>): Reads {
  const reads: Reads = { row: new Set(), tables: new Set(), problem: null };
  const missing = (name: string) => (reads.problem ??= i18n.t("blocks.formulas.noColumn", { name }));
  const visitName = (e: Expr, inLambda: boolean) => {
    if (e.kind !== "name") return true;
    if (SPECIAL.has(e.name) || (inLambda && LAMBDA.has(e.name))) return false;
    if (header.includes(e.name)) reads.row.add(e.name);
    else missing(e.name);
    return false;
  };
  const visit = (e: Expr, inLambda: boolean): boolean => {
    const table = tableOf(e);
    if (table !== null) {
      reads.tables.add(table);
      if (!headers.has(table)) reads.problem ??= i18n.t("blocks.formulas.noTable", { name: table });
      return false;
    }
    // A column of another table: tables.x.Col, tables.x["Col"].
    const of = e.kind === "member" || e.kind === "index" ? tableOf(e.target) : null;
    if (of !== null && (e.kind === "member" || e.kind === "index")) {
      reads.tables.add(of);
      const name = e.kind === "member" ? e.name : e.index.kind === "literal" && e.index.value.kind === "text" ? e.index.value.text : null;
      const columns = headers.get(of);
      if (!columns) reads.problem ??= i18n.t("blocks.formulas.noTable", { name: of });
      else if (name !== null && name !== "rows" && name !== "summary" && !columns.includes(name)) missing(name);
      if (e.kind === "index" && name === null) walk(e.index, visit, inLambda);
      return false;
    }
    const column = columnOf(e);
    if (column !== null) {
      if (!header.includes(column.name)) missing(column.name);
      else if (column.of === "row") reads.row.add(column.name);
      return false;
    }
    return visitName(e, inLambda);
  };
  walk(expr, visit);
  return reads;
}

/** The order to compute nodes in, by what each needs; the cycles found, each as its names from where it starts back to it. */
function ordered<K>(nodes: readonly K[], needs: (k: K) => Iterable<K>): { order: K[]; cycles: Map<K, K[]> } {
  const order: K[] = [];
  const cycles = new Map<K, K[]>();
  const state = new Map<K, "on" | "done">();
  const visit = (k: K, path: K[]) => {
    if (state.get(k) === "done") return;
    if (state.get(k) === "on") {
      const cycle = [...path.slice(path.indexOf(k)), k];
      for (const c of cycle) if (!cycles.has(c)) cycles.set(c, cycle);
      return;
    }
    state.set(k, "on");
    for (const n of needs(k)) if (nodes.includes(n)) visit(n, [...path, k]);
    state.set(k, "done");
    order.push(k);
  };
  for (const k of nodes) visit(k, []);
  return { order, cycles };
}

type Compiled = { column: number; name: string; expr: Expr | null; reads: Reads; problem: string | null };

/** How long Read mode computes a note's tables: the engine's steps undercount some work (the parts `split("")` builds
 * count one step for 64), so a time bound keeps the page responsive. Not for the editor, whose values go into the note,
 * where they mustn't depend on the device's speed. */
const READ_MS = 1_000;

// What stops the rest of a note's tables: the engine's budget past, or Read mode's time.
type Run = { stopped: string | null; until: number | undefined };

/** Computes every table of a note, in the order given (the note's); `content` is the note's text, for `this`. Past the
 * budget, or past `until` (a `performance.now()` time), the remaining cells of the note are error values. */
export function computeTables(tables: readonly TableSource[], note: { content: string; now: string; until?: number }): TableResult[] {
  const self = new QueryNote("note.md", note.content, Properties.read(note.content));
  const headers = new Map<string, readonly string[]>();
  for (const t of tables) if (t.id !== null && !headers.has(t.id)) headers.set(t.id, t.header);

  // One evaluator for the whole note, so its tables share the engine's budget for a run: the steps and the size of the
  // values over all of them. An evaluator each would let a note of many small tables take a budget per table.
  const evaluator = new Evaluator();
  const compiled = tables.map((t) => {
    const formulas = t.formulas.flatMap(([name, text]): Compiled[] => {
      const column = t.header.indexOf(name);
      if (column < 0) return [];
      try {
        const expr = evaluator.compile(text);
        const reads = readsOf(expr, t.header, headers);
        return [{ column, name, expr, reads, problem: reads.problem }];
      } catch (e) {
        if (!(e instanceof QuerySyntaxError || e instanceof QueryError)) throw e;
        return [{ column, name, expr: null, reads: { row: new Set(), tables: new Set(), problem: null }, problem: e.message }];
      }
    });
    return { evaluator, formulas };
  });

  // The tables in the order their references need; a cycle between them makes all their formulas errors.
  const byId = (id: string) => tables.findIndex((t) => t.id === id);
  const tableOrder = ordered(
    tables.map((_, i) => i),
    (i) => compiled[i].formulas.flatMap((f) => [...f.reads.tables].map(byId).filter((j) => j >= 0)),
  );
  const results: TableResult[] = new Array(tables.length);
  const done = new Map<string, Value>();
  const run: Run = { stopped: null, until: note.until };
  for (const i of tableOrder.order) {
    const cycle = tableOrder.cycles.get(i);
    const problem = cycle ? i18n.t("blocks.formulas.tablesCycle", { cycle: cycle.map((j) => tables[j].id).join(" → ") }) : null;
    results[i] = computeTable(tables[i], compiled[i], problem, self, note.now, done, run);
    const id = tables[i].id;
    if (id !== null && !done.has(id)) done.set(id, tableValue(tables[i], results[i]));
  }
  return results;
}

/** A computed table as `tables.<id>` gives it: its columns as lists, its rows and its summary as objects. */
function tableValue(t: TableSource, r: TableResult): Value {
  const rowOf = (cells: readonly (Value | null)[]) => objectValue(new Map(t.header.map((h, c) => [h, cells[c] ?? NULL])));
  const values = new Map<string, Value>(t.header.map((h, c) => [h, listValue(r.cells.map((row) => row[c]))]));
  values.set("rows", listValue(r.cells.map(rowOf)));
  values.set("summary", rowOf(r.summary));
  return objectValue(values);
}

function computeTable(
  t: TableSource,
  { evaluator, formulas }: { evaluator: Evaluator; formulas: Compiled[] },
  tableProblem: string | null,
  self: QueryNote,
  now: string,
  done: ReadonlyMap<string, Value>,
  run: Run,
): TableResult {
  const entries = new Map(t.formats);
  const width = t.header.length;
  const cells = t.rows.map((row) => Array.from({ length: width }, (_, c) => cellValue(row[c] ?? "", entries.get(t.header[c]))));

  // The formula columns of a row in the order their references need; a cycle among them is an error value in each.
  const byName = new Map(formulas.map((f) => [f.name, f]));
  const rowOrder = ordered(formulas, (f) => [...f.reads.row].flatMap((n) => (byName.has(n) && n !== f.name ? [byName.get(n)!] : n === f.name ? [f] : [])));
  const problems = new Map<Compiled, string>();
  for (const f of formulas) {
    const cycle = rowOrder.cycles.get(f);
    const problem = tableProblem ?? f.problem ?? (cycle ? i18n.t("blocks.formulas.formulasCycle", { cycle: cycle.map((c) => c.name).join(" → ") }) : null);
    if (problem !== null) problems.set(f, problem);
  }
  const computed = new Set(formulas.map((f) => f.column));
  const tablesValue = objectValue(done);

  cells.forEach((row, r) => {
    // A formula column not yet computed in this row reads as null.
    for (const c of computed) row[c] = NULL;
    const objectOf = (cs: readonly Value[]) => objectValue(new Map(t.header.map((h, c) => [h, cs[c]])));
    const prev = r === 0 ? NULL : objectOf(cells[r - 1]);
    for (const f of rowOrder.order) {
      if (run.stopped === null && run.until !== undefined && performance.now() > run.until)
        run.stopped = i18n.t("blocks.formulas.tooSlow");
      const problem = run.stopped ?? problems.get(f);
      if (problem !== undefined && problem !== null) {
        row[f.column] = errorValue(problem);
        continue;
      }
      const values = new Map<string, Value>(t.header.map((h, c) => [h, row[c]]));
      values.set("prev", prev);
      values.set("row", objectOf(row));
      values.set("tables", tablesValue);
      try {
        row[f.column] = evaluator.evaluate(f.expr!, { note: new QueryNote("", "", { values, problem: null }), this: self, now });
      } catch (e) {
        if (!(e instanceof QueryError)) throw e;
        // Past the budget, the remaining cells of the note are error values (spec §4).
        run.stopped = e.message;
        row[f.column] = errorValue(e.message);
      }
    }
  });

  const summary = summaryRow(t, cells, evaluator, self, now, tablesValue, run.stopped);
  return { cells, summary };
}

/** A table's summary row over `cells` (its rows, or the rows a view shows), null where a column has none; with `stopped`,
 * the budget's message in each. */
function summaryRow(t: TableSource, cells: readonly Value[][], evaluator: Evaluator, self: QueryNote, now: string, tablesValue: Value, stopped: string | null): (Value | null)[] {
  const summaries = new Map(t.summaries);
  return t.header.map((h, c): Value | null => {
    const s = summaries.get(h);
    if (s === undefined || s === "") return null;
    if (stopped !== null) return errorValue(stopped);
    const column = cells.map((row) => row[c]);
    const builtIn = SUMMARIES.get(s) ?? DATES.get(s);
    if (builtIn) return builtIn.gives(column);
    try {
      const expr = evaluator.compile(s);
      let unknown: string | null = null;
      walk(expr, (e, inLambda) => {
        if (e.kind === "name" && !["values", "this", "tables"].includes(e.name) && !(inLambda && LAMBDA.has(e.name))) unknown ??= e.name;
        return e.kind !== "name" && tableOf(e) === null;
      });
      if (unknown !== null) return errorValue(i18n.t(expr.kind === "name" ? "blocks.formulas.noSummary" : "blocks.formulas.noName", { name: unknown }));
      const values = new Map<string, Value>([["values", listValue(column)], ["tables", tablesValue]]);
      return evaluator.evaluate(expr, { note: new QueryNote("", "", { values, problem: null }), this: self, now });
    } catch (e) {
      if (!(e instanceof QuerySyntaxError || e instanceof QueryError)) throw e;
      return errorValue(e.message);
    }
  });
}

/** A name as a formula writes it: bare where the language reads it as the column, else through `row`. */
const bareOk = (name: string) => BARE.test(name) && !NOT_BARE.has(name);
const quoted = (s: string) => `"${s.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`;

/** Where a string literal that starts at `at` ends. */
function stringEnd(text: string, at: number) {
  const quote = text[at];
  let i = at + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}

/**
 * A formula with every reference to its own table's column `from` (bare, `row.X`, `prev.X`, `row["X"]`, `prev["X"]`)
 * renamed to `to`, found by the parser's positions, so a string that holds the name stays as it is (spec §7). Another
 * table's columns are left alone. A formula that doesn't parse is given back as it is.
 */
export function renameInFormula(formula: string, from: string, to: string): string {
  let expr: Expr;
  try {
    expr = ExpressionParser.parse(formula);
  } catch {
    return formula;
  }
  const edits: { at: number; end: number; text: string }[] = [];
  walk(expr, (e, inLambda) => {
    if (tableOf(e) !== null || ((e.kind === "member" || e.kind === "index") && tableOf(e.target) !== null)) return false;
    const column = columnOf(e);
    if (column !== null) {
      if (column.name !== from) return e.kind === "index";
      if (e.kind === "member") {
        // The member's position is its dot; the name follows it after any space.
        const nameAt = formula.indexOf(from, e.position + 1);
        edits.push(bareOk(to) ? { at: nameAt, end: nameAt + from.length, text: to } : { at: e.position, end: nameAt + from.length, text: `[${quoted(to)}]` });
      } else if (e.kind === "index") edits.push({ at: e.index.position, end: stringEnd(formula, e.index.position), text: quoted(to) });
      return false;
    }
    if (e.kind === "name" && e.name === from && !SPECIAL.has(e.name) && !(inLambda && LAMBDA.has(e.name)))
      edits.push({ at: e.position, end: e.position + from.length, text: bareOk(to) ? to : `row[${quoted(to)}]` });
    return e.kind !== "name";
  });
  let out = formula;
  for (const { at, end, text } of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, at) + text + out.slice(end);
  return out;
}

/** Whether a formula reads the column `column` of the table `id` (`tables.id.Col`, `tables["id"]["Col"]`), for the warning a
 * rename gives (spec §7). */
export function referencesColumn(formula: string, id: string, column: string): boolean {
  let expr: Expr;
  try {
    expr = ExpressionParser.parse(formula);
  } catch {
    return false;
  }
  let found = false;
  walk(expr, (e) => {
    if ((e.kind === "member" || e.kind === "index") && tableOf(e.target) === id) {
      const name = e.kind === "member" ? e.name : e.index.kind === "literal" && e.index.value.kind === "text" ? e.index.value.text : null;
      if (name === column) found = true;
    }
    return !found;
  });
  return found;
}

/** A table of a note: where it is, its model, its block id (on the line below it, or after one blank line), and the line
 * of its header (from 1, as remark counts). */
export type NoteTable = { block: Block; table: Table; id: string | null; headerLine: number };

const idLine = /^(?:[ \t]*>)*[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
const blankLine = /^(?:[ \t]*>)*[ \t]*\r?$/;

export function noteTables(source: string): NoteTable[] {
  const lines = source.split("\n");
  return tableBlocks(source).map((block) => {
    const table = parseTable(blockText(source, block));
    const first = source.slice(0, block.start).split("\n").length - 1;
    const last = first + (table.settings?.lines.length ?? 0) + table.rows.length;
    const below = idLine.exec(lines[last + 1] ?? "") ?? (blankLine.test(lines[last + 1] ?? "x") ? idLine.exec(lines[last + 2] ?? "") : null);
    return { block, table, id: below?.[1] ?? null, headerLine: first + (table.settings?.lines.length ?? 0) + 1 };
  });
}

/** A table's model as the formulas read it. */
export function tableSource(table: Table, id: string | null): TableSource {
  const header = table.rows[0].cells;
  const of = (key: "format" | "formula" | "summary") =>
    table.columns.flatMap((c, i): [string, string][] => (c[key] ? [[header[i], c[key]!]] : []));
  return { id, header, rows: table.rows.slice(1).map((r) => r.cells), formats: of("format"), formulas: of("formula"), summaries: of("summary") };
}

/** Every table of a note computed for Read mode, at the reader's clock and within `READ_MS`; null results where a note has
 * no formulas or summaries. */
export function computeNote(source: string, now = localTime(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone)) {
  const tables = noteTables(source);
  if (!tables.some((t) => t.table.columns.some((c) => c.formula || c.summary))) return { tables, results: null };
  const results = computeTables(tables.map((t) => tableSource(t.table, t.id)), { content: source, now, until: performance.now() + READ_MS });
  return { tables, results };
}

/**
 * The summary row of table `at` of a computed note over the body rows a view shows (table sort and filter spec, decision 7):
 * as a spreadsheet's total row under a filter. The cells keep the values the whole table computed; a fresh evaluator, so
 * the note's budget, spent or not, is no part of it.
 */
export function viewSummary(source: string, now: string, computed: { tables: NoteTable[]; results: TableResult[] | null }, at: number, rows: readonly number[]): (Value | null)[] | null {
  const result = computed.results?.[at];
  if (!result) return null;
  const sources = computed.tables.map((t) => tableSource(t.table, t.id));
  const done = new Map<string, Value>();
  sources.forEach((t, i) => {
    if (t.id !== null && !done.has(t.id) && computed.results![i]) done.set(t.id, tableValue(t, computed.results![i]));
  });
  const self = new QueryNote("note.md", source, Properties.read(source));
  return summaryRow(sources[at], rows.map((r) => result.cells[r]), new Evaluator(), self, now, objectValue(done), null);
}

/** The table with its formula columns' cells holding their computed values as raw values, an error as an empty cell (spec
 * §5); a row whose values didn't change keeps its line. */
export function writeValues(table: Table, result: TableResult): Table {
  let next = table;
  table.columns.forEach((col, c) => {
    if (!col.formula) return;
    result.cells.forEach((row, r) => {
      const raw = rawOf(row[c]);
      if (next.rows[r + 1].cells[c] !== raw) next = setCell(next, r + 1, c, raw);
    });
  });
  return next;
}

/** The table with every reference of its formulas to column `from` renamed to `to` (spec §7). */
export function renameReferences(table: Table, from: string, to: string): Table {
  return { ...table, columns: table.columns.map((col) => (col.formula ? { ...col, formula: renameInFormula(col.formula, from, to) } : col)) };
}
