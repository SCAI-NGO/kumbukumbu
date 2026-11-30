// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Edit } from "../textEdit";
import { blocksAt, inCodeOrFrontmatter } from "./blockAt";
import { readCsv, type Delimiter } from "./csv";
import { newTable, serialiseTable, tableFromRows } from "./tableModel";

/**
 * Pasted text as a table's rows (block editors spec §4.6): only where it clearly is one, two lines or more of the same
 * number of cells, two or more; else null, and the paste stays text.
 */
export function pastedRows(text: string, delimiter?: Delimiter): string[][] | null {
  const read = readCsv(text, delimiter);
  if ("error" in read || read.rows.length < 2) return null;
  const width = read.rows[0].length;
  return width >= 2 && read.rows.every((r) => r.length === width) ? read.rows : null;
}

/** The rows as a Markdown table, the first one its header, written as the table editor writes a new table. */
export const tableMarkdown = (rows: string[][]) => serialiseTable(tableFromRows(rows, newTable()));

/**
 * The paste of `table` in place of the selection `start`–`end`: on lines of its own, with a blank line to a neighbour
 * that has text, the caret after it. Null in front matter, fenced code, a quote or a table, where a paste stays text.
 */
export function tablePaste(source: string, start: number, end: number, table: string): Edit | null {
  if (inCodeOrFrontmatter(source, start) || blocksAt(source, start, end).some((b) => b.kind === "table")) return null;
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  const newline = source.indexOf("\n", end);
  const lineEnd = newline === -1 ? source.length : source[newline - 1] === "\r" ? newline - 1 : newline;
  if (/^[ \t]*>/.test(source.slice(lineStart, lineEnd))) return null;
  const before = source.slice(lineStart, start).trimEnd();
  const after = source.slice(end, lineEnd).trimStart();
  const from = lineStart + before.length;
  const to = lineEnd - after.length;
  const lineBefore = lineStart === 0 ? undefined : source.slice(source.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
  const lineAfter = newline === -1 ? undefined : source.slice(newline + 1).split("\n")[0];
  const filled = (line: string | undefined) => line !== undefined && line.trim() !== "";
  const lead = before !== "" ? "\n\n" : filled(lineBefore) ? "\n" : "";
  const trail = after !== "" ? "\n\n" : filled(lineAfter) ? "\n" : "";
  const caret = from + lead.length + table.length;
  return { start: from, end: to, text: lead + table + trail, selStart: caret, selEnd: caret };
}
