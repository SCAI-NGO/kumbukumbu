// SPDX-License-Identifier: AGPL-3.0-or-later
// A base's filters as the editor's sentences (spec 5.5, C2–C5): "where status is active, and due is in month (ask when
// run)". Each filter the dialog can read becomes a condition; any other stays an expression, shown as such and never
// rewritten (C1). Writing goes item by item through the surgical YAML (C8), so an unchanged filter keeps its bytes.
import { ExpressionParser } from "eidolon-core/query/parser";
import type { Expr } from "eidolon-core/query/expr";
import { i18n } from "../../i18n/i18n";
import { BaseYamlError, getIn, removeIn, renameIn, setIn } from "./baseYaml";
import { isMap, isPair, isScalar, isSeq, parseDocument } from "yaml";

export type Op = "is" | "is not" | "is empty" | "is in month" | "is before" | "is after" | "contains" | "is checked" | "is not checked";

/** What a condition compares with: a text, a number, a link to a note, or a parameter asked for when run (`this.x`, C4). */
export type Operand = { value: string } | { number: number } | { link: string } | { ask: string };

export type Condition = { readonly kind: "condition"; readonly property: string; readonly op: Op; readonly operand: Operand | null };
/** A filter the dialog doesn't read: an expression, or a nested group by its YAML. */
export type Expression = { readonly kind: "expression"; readonly text: string };
export type Group = { readonly kind: "group"; readonly yaml: string };
export type FilterItem = Condition | Expression | Group;

export type Filters = {
  match: "and" | "or";
  /** `file.ext == "md"` (C5). */
  notesOnly: boolean;
  /** No `!file.inFolder("_archive")`. */
  includeArchive: boolean;
  items: FilterItem[];
};

/** Each operator's words, by its key under `queries.editor.ops`. */
export const OP_KEYS = {
  is: "is",
  "is not": "isNot",
  "is empty": "isEmpty",
  "is in month": "isInMonth",
  "is before": "isBefore",
  "is after": "isAfter",
  contains: "contains",
  "is checked": "isChecked",
  "is not checked": "isNotChecked",
} as const satisfies Record<Op, string>;

/** Operators that need no operand. */
export const NO_OPERAND: readonly Op[] = ["is empty", "is checked", "is not checked"];

const NOTES_ONLY = 'file.ext == "md"';
const NO_ARCHIVE = '!file.inFolder("_archive")';
const RESERVED = new Set(["file", "note", "formula", "this", "true", "false", "null"]);

// A name as the parser takes it bare; any other property is written note["…"].
const bareName = (name: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !RESERVED.has(name);

// A text literal of the Bases language: its escapes are \" \' \\ \n \t \r.
const literal = (text: string) =>
  `"${text.replace(/[\\"\n\t\r]/g, (c) => ({ "\\": "\\\\", '"': '\\"', "\n": "\\n", "\t": "\\t", "\r": "\\r" })[c]!)}"`;

const propertyText = (name: string) => (bareName(name) ? name : `note[${literal(name)}]`);

function operandText(operand: Operand | null, op: Op): string {
  if (operand === null) throw new Error(i18n.t("queries.filters.needsValue", { op: i18n.t(`queries.editor.ops.${OP_KEYS[op]}`) }));
  if ("ask" in operand) return `this.${operand.ask}`;
  if ("link" in operand) return `link(${literal(operand.link)})`;
  if ("number" in operand) {
    if (!Number.isFinite(operand.number)) throw new Error(i18n.t("queries.filters.finite"));
    return String(operand.number);
  }
  if (op === "is in month") {
    if (!/^(1[0-2]|[1-9])$/.test(operand.value)) throw new Error(i18n.t("queries.filters.month"));
    return operand.value;
  }
  return op === "is before" || op === "is after" ? `date(${literal(operand.value)})` : literal(operand.value);
}

/** A condition as the expression the YAML holds. */
export function conditionText(c: Condition): string {
  const p = propertyText(c.property);
  switch (c.op) {
    case "is": return `${p} == ${operandText(c.operand, c.op)}`;
    case "is not": return `${p} != ${operandText(c.operand, c.op)}`;
    case "is empty": return `${p}.isEmpty()`;
    case "is in month": return `${p}.month == ${operandText(c.operand, c.op)}`;
    case "is before": return `${p} < ${operandText(c.operand, c.op)}`;
    case "is after": return `${p} > ${operandText(c.operand, c.op)}`;
    case "contains": return `${p}.contains(${operandText(c.operand, c.op)})`;
    case "is checked": return `${p} == true`;
    case "is not checked": return `${p} != true`;
  }
}

// The property an expression names: a bare name, note.x or note["x"].
function propertyOf(e: Expr): string | null {
  if (e.kind === "name") return RESERVED.has(e.name) ? null : e.name;
  if (e.kind === "member" && e.target.kind === "name" && e.target.name === "note") return e.name;
  if (e.kind === "index" && e.target.kind === "name" && e.target.name === "note" && e.index.kind === "literal" && e.index.value.kind === "text") return e.index.value.text;
  return null;
}

const isCall = (e: Expr, name: string, args: number): e is Extract<Expr, { kind: "call" }> =>
  e.kind === "call" && e.callee.kind === "name" && e.callee.name === name && e.args.length === args;
const textOf = (e: Expr) => (e.kind === "literal" && e.value.kind === "text" ? e.value.text : null);
// A number as written, a negative one included (the parser reads -2 as a minus before 2).
const numberOf = (e: Expr): number | null =>
  e.kind === "literal" && e.value.kind === "number" ? e.value.number : e.kind === "unary" && e.operator === "Negate" && e.operand.kind === "literal" && e.operand.value.kind === "number" ? -e.operand.value.number : null;
const askOf = (e: Expr) => (e.kind === "member" && e.target.kind === "name" && e.target.name === "this" ? e.name : null);

function operandOf(e: Expr, op: Op): Operand | null {
  const ask = askOf(e);
  if (ask !== null) return { ask };
  if (op === "is in month") return e.kind === "literal" && e.value.kind === "number" && Number.isInteger(e.value.number) && e.value.number >= 1 && e.value.number <= 12 ? { value: String(e.value.number) } : null;
  if (op === "is before" || op === "is after") {
    const day = isCall(e, "date", 1) ? textOf(e.args[0]!) : null;
    return day === null ? null : { value: day };
  }
  if (isCall(e, "link", 1)) {
    const target = textOf(e.args[0]!);
    return target === null ? null : { link: target };
  }
  const number = numberOf(e);
  if (number !== null && (op === "is" || op === "is not")) return { number };
  const text = textOf(e);
  return text === null ? null : { value: text };
}

/** The condition an expression is, written as the dialog writes them; null for anything else. */
export function readCondition(text: string): Condition | null {
  let e: Expr;
  try {
    e = ExpressionParser.parse(text);
  } catch {
    return null;
  }
  const make = (property: string | null, op: Op, operand: Operand | null): Condition | null =>
    property === null || (operand === null && !NO_OPERAND.includes(op)) ? null : { kind: "condition", property, op, operand };

  if (e.kind === "binary" && (e.operator === "Equal" || e.operator === "NotEqual")) {
    const right = e.right;
    if (right.kind === "literal" && right.value.kind === "boolean" && right.value.boolean)
      return make(propertyOf(e.left), e.operator === "Equal" ? "is checked" : "is not checked", null);
    if (e.operator === "Equal" && e.left.kind === "member" && e.left.name === "month") return make(propertyOf(e.left.target), "is in month", operandOf(right, "is in month"));
    const op: Op = e.operator === "Equal" ? "is" : "is not";
    return make(propertyOf(e.left), op, operandOf(right, op));
  }
  if (e.kind === "binary" && (e.operator === "Less" || e.operator === "Greater")) {
    const op: Op = e.operator === "Less" ? "is before" : "is after";
    return make(propertyOf(e.left), op, operandOf(e.right, op));
  }
  if (e.kind === "call" && e.callee.kind === "member") {
    const target = propertyOf(e.callee.target);
    if (e.callee.name === "isEmpty" && e.args.length === 0) return make(target, "is empty", null);
    if (e.callee.name === "contains" && e.args.length === 1) return make(target, "contains", operandOf(e.args[0]!, "contains"));
  }
  return null;
}

// The filters as their place in the YAML: the group's key and its items' texts (null for a group item).
type Raw = { key: "and" | "or" | null; texts: Array<string | null> };

function rawOf(text: string): Raw | { unreadable: string } | null {
  const doc = parseDocument(text, { schema: "failsafe" });
  if (doc.errors.length > 0) return { unreadable: i18n.t("queries.filters.notYaml") };
  const node: unknown = isMap(doc.contents) ? doc.contents.get("filters", true) : undefined;
  if (node === undefined || node === null || (isScalar(node) && node.range![0] === node.range![1])) return null;
  if (isScalar(node)) return { key: null, texts: [String(node.value)] };
  const only = isMap(node) && node.items.length === 1 ? node.items[0] : undefined;
  if (isPair(only) && isScalar(only.key)) {
    const key = String(only.key.value);
    const list = only.value;
    if ((key === "and" || key === "or") && isSeq(list)) return { key, texts: list.items.map((i) => (isScalar(i) ? String(i.value) : null)) };
    if (key === "not") return { unreadable: i18n.t("queries.filters.notGroup") };
  }
  return { unreadable: i18n.t("queries.filters.notList") };
}

// A node's text as written, its lines moved left to its own column.
function sourceOf(text: string, path: Array<string | number>): string {
  const node = parseDocument(text, { schema: "failsafe" }).getIn(path, true) as { range: [number, number, number] };
  const start = node.range[0];
  const column = start - (text.lastIndexOf("\n", start - 1) + 1);
  return text
    .slice(start, node.range[1])
    .trimEnd()
    .split("\n")
    .map((line, i) => (i === 0 ? line : line.slice(Math.min(column, line.length - line.trimStart().length))))
    .join("\n");
}

/** The base's filters as the dialog shows them, or why it can't. */
export function readFilters(text: string): Filters | { unreadable: string } {
  const raw = rawOf(text);
  if (raw === null) return { match: "and", notesOnly: false, includeArchive: true, items: [] };
  if ("unreadable" in raw) return raw;
  const filters: Filters = { match: raw.key ?? "and", notesOnly: false, includeArchive: true, items: [] };
  raw.texts.forEach((t, i) => {
    if (t === null) {
      filters.items.push({ kind: "group", yaml: sourceOf(text, ["filters", raw.key!, i]) });
    } else if (t === NOTES_ONLY) filters.notesOnly = true;
    else if (t === NO_ARCHIVE) filters.includeArchive = false;
    else filters.items.push(readCondition(t) ?? { kind: "expression", text: t });
  });
  return filters;
}

// The texts the filters are written as, in order: the switches first, then the items (null for a group, never written).
const textsOf = (f: Filters): Array<string | null> => [
  ...(f.notesOnly ? [NOTES_ONLY] : []),
  ...(f.includeArchive ? [] : [NO_ARCHIVE]),
  ...f.items.map((i) => (i.kind === "condition" ? conditionText(i) : i.kind === "expression" ? i.text : null)),
];

/**
 * The base with its filters changed from `before` (as `readFilters` read them) to `after`. Only what changed is written:
 * a filter that stays keeps its bytes, a removed one goes, a new one is appended; the dialog doesn't reorder. Throws
 * `BaseYamlError` when the YAML isn't the one `before` was read from.
 */
export function writeFilters(text: string, before: Filters, after: Filters): string {
  const raw = rawOf(text);
  if (raw !== null && "unreadable" in raw) throw new BaseYamlError(raw.unreadable);
  const old = raw?.texts ?? [];
  const wanted = textsOf(after);
  if (raw === null || raw.key === null) {
    if (old.length === wanted.length && old.every((t, i) => t === wanted[i])) return text;
    const all = wanted.filter((w): w is string => w !== null);
    return all.length === 0 ? removeIn(text, ["filters"]) : setIn(text, ["filters"], { [after.match]: all });
  }

  // Old and wanted side by side, in order (the dialog edits, removes and appends; it doesn't reorder): an old filter
  // the wanted list has further on is kept, one it doesn't is replaced by a new one at its place (so an edited condition
  // keeps its comment) or removed, and new ones left over are appended. A filter's order doesn't change what matches.
  const edits: Array<{ set: number; text: string } | { remove: number }> = [];
  const appended: string[] = [];
  let i = 0;
  for (const w of wanted) {
    const later = old.indexOf(w, i);
    if (later >= 0) {
      for (; i < later; i++) edits.push({ remove: i });
      i = later + 1;
    } else if (i < old.length && old[i] !== null && !wanted.includes(old[i]!)) edits.push({ set: i++, text: w! });
    else appended.push(w!);
  }
  for (; i < old.length; i++) edits.push({ remove: i });

  let out = text;
  const list = ["filters", raw.key] as const;
  for (const e of edits) if ("set" in e) out = setIn(out, [...list, e.set], e.text);
  for (const e of [...edits].reverse()) if ("remove" in e) out = removeIn(out, [...list, e.remove]);
  for (const t of appended) out = setIn(out, [...list, (getIn(out, [...list]) as unknown[]).length], t);
  if (after.match !== before.match && after.match !== raw.key) out = renameIn(out, [...list], after.match);
  return out;
}

/** A parameter's name for an asked condition (C11): after its property, `month` for a month, distinct from `taken`. */
export function paramName(c: Pick<Condition, "property" | "op">, taken: readonly string[]): string {
  const base = c.op === "is in month" ? "month" : c.property.replace(/[^\p{L}\p{N}_]+/gu, "_");
  if (!taken.includes(base)) return base;
  const suffix = c.op === "is after" ? "_from" : c.op === "is before" ? "_to" : null;
  if (suffix !== null && !taken.includes(base + suffix)) return base + suffix;
  for (let n = 2; ; n++) if (!taken.includes(`${base}_${n}`)) return `${base}_${n}`;
}
