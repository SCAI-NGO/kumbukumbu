// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Write mode keeps a note's formula cells current (table formulas spec §5a): once the caret leaves a table cell it was
 * typed in, and when Write mode ends, every formula cell of the note gets its computed value written into the text, as
 * the table editor's Done writes it. The same engine and rules as the table editor, without Read mode's time limit.
 */

import { localTime } from "eidolon-core/read/queries";
import type { Edit } from "../textEdit";
import { tableBlocks, withPrefix } from "./blockAt";
import { computeTables, noteTables, tableSource, writeValues } from "./tableFormulas";
import { serialiseTable } from "./tableModel";

const localNow = () => localTime(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);

/** The note with every formula cell holding its computed value; the same string when every value is current. */
export function recalculated(source: string, now = localNow()): string {
  const tables = noteTables(source);
  if (!tables.some((t) => t.table.columns.some((c) => c.formula))) return source;
  const results = computeTables(tables.map((t) => tableSource(t.table, t.id)), { content: source, now });
  let out = source;
  // From the last table to the first, so that the earlier tables' offsets still hold.
  for (let i = tables.length - 1; i >= 0; i--) {
    const { block, table } = tables[i];
    const next = writeValues(table, results[i]);
    if (next !== table) out = out.slice(0, block.start) + withPrefix(serialiseTable(next), block.prefix) + out.slice(block.end);
  }
  return out;
}

/** The recalculation as one edit of the textarea: only the part that changed replaced, the selection kept on its text. */
export function recalculation(source: string, now: string | undefined, selStart: number, selEnd: number): Edit | null {
  const next = recalculated(source, now);
  if (next === source) return null;
  let start = 0;
  while (start < source.length && start < next.length && source[start] === next[start]) start++;
  let tail = 0;
  while (tail < source.length - start && tail < next.length - start && source[source.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const end = source.length - tail;
  const shift = next.length - source.length;
  // A caret inside the replaced part goes to its end; the user has left that cell anyway.
  const map = (at: number) => (at <= start ? at : at >= end ? at + shift : end + shift);
  return { start, end, text: next.slice(start, end + shift), selStart: map(selStart), selEnd: map(selEnd) };
}

/** Which table cell, or which line of a table's settings, holds `offset`, as a key that differs from cell to cell; null
 * outside every table. */
export function cellAt(source: string, offset: number): string | null {
  const block = tableBlocks(source).find((b) => b.start <= offset && offset <= b.end);
  if (!block) return null;
  const lineFrom = source.lastIndexOf("\n", offset - 1) + 1;
  const line = source.slice(block.start, lineFrom).split("\n").length;
  // The pipes before the caret that a backslash doesn't escape, as GFM splits a row.
  let cell = 0;
  for (let i = lineFrom; i < offset; i++) {
    if (source[i] === "\\" && (source[i + 1] === "|" || source[i + 1] === "\\")) i++;
    else if (source[i] === "|") cell++;
  }
  return `${block.start}:${line}:${cell}`;
}
