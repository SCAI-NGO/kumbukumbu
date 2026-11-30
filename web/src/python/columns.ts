// SPDX-License-Identifier: AGPL-3.0-or-later
import { isDelimiterRow } from "../note/blocks";
import { dateOf, parseFormat, rawNumber } from "../note/blocks/columnFormats";
import { parseTable } from "../note/blocks/tableModel";
import { isClose, isOpen, MAX_LINES, readSettings } from "../note/blocks/tableSettings";
import type { Cell, QueryRun } from "../queries/contract";

/**
 * A table or a query run as column data for Python (preview spec §4): what the Worker builds a DataFrame from. No React,
 * no Worker. Dates are ISO strings; a percent is the fraction its cell holds (ADR 0052), a formula column's values are
 * its cells' (ADR 0058).
 */
export type Column = { name: string; kind: "number" | "date" | "text" | "bool"; values: (number | string | boolean | null)[] };
export type Frame = { columns: Column[]; index?: string };

type Value = Column["values"][number];

const blockId = /^\^([A-Za-z0-9-]+)[ \t\v\f\r]*$/;
const fence = /^[ \t]{0,3}(`{3,}|~{3,})/;
const listItem = /^(?:[-*+]|[0-9]{1,9}[.)])(?:[ \t]|$)/;

/** A row's cells as GFM counts them, as `blockAt` does: outer pipes aside, split at every pipe not escaped. */
function cellCount(line: string) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).length;
}

/**
 * Names pandas-style: an empty name is `column_N` (N the 1-based position), a repeated one gets `.1`, `.2` in column
 * order. A generated name never reuses one the table already has, so every original name is taken from the start.
 */
function uniqueNames(names: string[]): string[] {
  const taken = new Set(names.filter((n) => n !== ""));
  const emitted = new Set<string>();
  return names.map((n, i) => {
    let name = n;
    if (n === "") {
      let N = i + 1;
      while (taken.has(`column_${N}`)) N++;
      name = `column_${N}`;
    } else if (emitted.has(n)) {
      let k = 1;
      while (taken.has(`${n}.${k}`)) k++;
      name = `${n}.${k}`;
    }
    taken.add(name);
    emitted.add(name);
    return name;
  });
}

/** Whether a raw number would lose its text as a float: a leading zero (`007`, an identifier) or more than 15 significant digits. */
const keepsText = (c: string) => /^-?0\d/.test(c) || c.replace(/^-/, "").replace(".", "").replace(/^0+/, "").length > 15;

/** A column of raw cells: its format's kind where every cell is a raw value of it, else text as written. */
function columnOf(name: string, raws: string[], entry: string): Column {
  const cells = raws.map((r) => r.trim());
  const filled = cells.filter((c) => c !== "");
  const format = parseFormat(entry).kind;
  const as = (test: (c: string) => boolean, kind: Column["kind"], conv: (c: string) => Value): Column | null =>
    filled.every(test) && (filled.length > 0 || format !== "text") ? { name, kind, values: cells.map((c) => (c === "" ? null : conv(c))) } : null;
  const numeric = format === "text" || format === "number" || format === "currency" || format === "percent";
  const found =
    (numeric && as((c) => rawNumber.test(c) && (format !== "text" || !keepsText(c)), "number", Number)) ||
    ((format === "text" || format === "date") && as((c) => dateOf(c) !== null, "date", (c) => c)) ||
    (format === "text" && as((c) => c === "true" || c === "false", "bool", (c) => c === "true"));
  return found || { name, kind: "text", values: cells.map((c) => (c === "" ? null : c)) };
}

/** The tables of a note body in order (fenced code skipped), each with the `^id` on the line after it. */
export function tablesOf(markdown: string): { id: string | null; frame: Frame }[] {
  const lines = markdown.split("\n");
  const out: { id: string | null; frame: Frame }[] = [];
  let open: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const f = fence.exec(lines[i]);
    if (open) {
      if (f && f[1][0] === open[0] && f[1].length >= open.length && lines[i].trim() === f[1]) open = null;
      continue;
    }
    if (f) {
      open = f[1];
      continue;
    }
    if (i + 1 >= lines.length || !lines[i].includes("|") || !isDelimiterRow(lines[i + 1]) || cellCount(lines[i]) !== cellCount(lines[i + 1]) || listItem.test(lines[i])) continue;
    let end = i + 2;
    while (end < lines.length && lines[end].trim() !== "" && !blockId.test(lines[end]) && !/^#{1,6}(\s|$)/.test(lines[end]) && !listItem.test(lines[end]) && !fence.test(lines[end])) end++;
    const id = end < lines.length ? (blockId.exec(lines[end])?.[1] ?? null) : null;
    // The settings comment ends on the line above the header.
    let first = i;
    if (i > 0 && isClose(lines[i - 1])) {
      for (let j = i - 2; j >= Math.max(0, i - MAX_LINES); j--) {
        if (isClose(lines[j])) break;
        if (isOpen(lines[j])) {
          // Only a comment that reads as settings is the table's; any other is no part of it, as in `blockAt`.
          if (readSettings(lines.slice(j + 1, i - 1).map((l) => l.replace(/\r$/, ""))) !== null) first = j;
          break;
        }
      }
    }
    const table = parseTable(lines.slice(first, end).join("\n"));
    const names = table.rows[0].cells.map((c) => c.trim());
    const unique = uniqueNames(names);
    const columns = names.map((_, c) => columnOf(unique[c], table.rows.slice(1).map((r) => r.cells[c]), table.columns[c].format));
    out.push({ id, frame: { columns } });
    i = end - 1;
  }
  return out;
}

const textOf = (c: Cell): string => {
  switch (c.t) {
    case "text": case "regex": case "date": return c.v;
    case "link": return c.display ?? c.path;
    case "file": return c.path;
    case "list": return JSON.stringify(c.v.map(textOf));
    case "object": return JSON.stringify(Object.fromEntries(c.v.map(([k, v]) => [k, textOf(v)])));
    case "duration": return `${c.months}M ${c.days}d ${c.ms}ms`;
    case "number": return String(c.v);
    case "checkbox": return String(c.v);
    case "error": return c.message;
    case "null": return "";
  }
};

/** A run's view columns and `file.path`, one row per note; the groups and summaries are not rows. */
export function frameOfRun(run: QueryRun): Frame {
  const own = run.columns.map((name, c): Column => {
    const cells = run.rows.map((r) => r.cells[c]).filter((x): x is Cell => x !== undefined);
    const kinds = new Set(cells.filter((x) => x.t !== "null").map((x) => x.t));
    const only = kinds.size === 1 ? [...kinds][0] : null;
    const val = (x: Cell | undefined): Value => {
      if (!x || x.t === "null") return null;
      if (x.t === "number") return typeof x.v === "number" ? x.v : Number(x.v);
      if (x.t === "checkbox") return x.v;
      return textOf(x);
    };
    const kind: Column["kind"] = only === "number" ? "number" : only === "checkbox" ? "bool" : only === "date" ? "date" : "text";
    return { name, kind, values: run.rows.map((r) => val(r.cells[c])) };
  });
  const names = uniqueNames(own.map((c) => c.name));
  own.forEach((c, i) => (c.name = names[i]));
  const path: Column = { name: "file.path", kind: "text", values: run.rows.map((r) => r.path) };
  return { columns: [path, ...own.filter((c) => c.name !== "file.path")], index: "file.path" };
}
