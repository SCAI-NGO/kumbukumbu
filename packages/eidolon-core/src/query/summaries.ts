// SPDX-License-Identifier: LGPL-3.0-or-later
// The summaries a base's view and a table's summary row name (Sum, Average, ...), shared so the two can't drift.
import { ofNumbers, uniqueKey } from "./evaluator";
import { NULL, numberValue, type Value } from "./value";

// Obsidian 1.15.1's summaries, each over a column's values: what it takes of them, and what it gives. The numeric ones
// take the numbers (Average divides by them, ADR 0041), Checked and Unchecked the checkboxes, the others every value.
// Their work is the cells', which the evaluator charges as it works them out (ADR 0040); a pass over them adds no more
// than a cell costs. A base's own summaries go through the evaluator, which charges theirs.
const hundredths = (v: Value): Value => (v.kind === "number" ? numberValue(Math.floor(v.number * 100 + 0.5) / 100) : v);
const numbersOf = (values: readonly Value[]) => values.flatMap((v) => (v.kind === "number" && !Number.isNaN(v.number) ? [v.number] : []));
const isNumber = (v: Value) => v.kind === "number" && !Number.isNaN(v.number);
const isBoolean = (v: Value) => v.kind === "boolean";
const any = () => true;
export const SUMMARIES: ReadonlyMap<string, { takes: (v: Value) => boolean; gives: (values: readonly Value[]) => Value }> = new Map([
  ["Average", { takes: isNumber, gives: (v) => hundredths(ofNumbers("mean", numbersOf(v))) }],
  ["Empty", { takes: any, gives: (v) => numberValue(v.filter((x) => x.kind === "null").length) }],
  ["Filled", { takes: any, gives: (v) => numberValue(v.filter((x) => x.kind !== "null").length) }],
  ["Max", { takes: isNumber, gives: (v) => ofNumbers("max", numbersOf(v)) }],
  ["Median", { takes: isNumber, gives: (v) => ofNumbers("median", numbersOf(v)) }],
  ["Min", { takes: isNumber, gives: (v) => ofNumbers("min", numbersOf(v)) }],
  ["Range", { takes: isNumber, gives: (v) => (numbersOf(v).length === 0 ? NULL : numberValue(Math.max(...numbersOf(v)) - Math.min(...numbersOf(v)))) }],
  ["Stddev", { takes: isNumber, gives: (v) => hundredths(ofNumbers("stddev", numbersOf(v))) }],
  ["Sum", { takes: isNumber, gives: (v) => hundredths(ofNumbers("sum", numbersOf(v))) }],
  ["Unique", { takes: any, gives: (v) => numberValue(new Set(v.map(uniqueKey)).size) }],
  ["Checked", { takes: isBoolean, gives: (v) => numberValue(v.filter((x) => x.kind === "boolean" && x.boolean).length) }],
  ["Unchecked", { takes: isBoolean, gives: (v) => numberValue(v.filter((x) => x.kind === "boolean" && !x.boolean).length) }],
]);
