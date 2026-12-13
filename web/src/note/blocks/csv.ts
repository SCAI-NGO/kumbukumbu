// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatLocale, i18n } from "../../i18n/i18n";
import { sendSetting } from "../../settings/account";

/** CSV in and out of the table editor (block editors spec §4.6): no React, rows of plain cell text. */

export type Delimiter = ";" | "," | "\t";

export const delimiters: Delimiter[] = [";", ",", "\t"];

export const delimiterName: Record<Delimiter, "semicolon" | "comma" | "tab"> = { ";": "semicolon", ",": "comma", "\t": "tab" };

/** A note is at most 1 MiB; a grid of more cells than this is no longer one edited by hand. */
export const MAX_TEXT = 1024 * 1024;
export const MAX_CELLS = 10_000;

/**
 * The records of a CSV text (RFC 4180, leniently): a field that starts with a quote runs to the quote that ends it, a
 * doubled quote inside it is one; a quote elsewhere is text. LF, CRLF and a lone CR end a record, a byte order mark is
 * dropped, blank lines are skipped. A line break inside a field becomes a space, as a cell holds one line.
 */
export function parseCsv(text: string, delimiter: Delimiter): string[][] {
  const s = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let i = 0;
  const endRecord = () => {
    record.push(field);
    if (record.length > 1 || record[0].trim() !== "") records.push(record);
    record = [];
    field = "";
  };
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"' && field === "") {
      i++;
      while (i < s.length) {
        if (s[i] === '"') {
          if (s[i + 1] !== '"') break;
          field += '"';
          i += 2;
        } else field += s[i++];
      }
      i++;
    } else if (ch === delimiter) {
      record.push(field);
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      endRecord();
      i += ch === "\r" && s[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || record.length > 0) endRecord();
  return records.map((r) => r.map((f) => f.replace(/\r\n|\r|\n/g, " ")));
}

/**
 * The delimiter of a CSV text: of `;`, `,` and tab, the one that gives the same number of fields, more than one, on the
 * most of its first records (on a tie, the one that splits no quoted field); the comma where none splits a line. *Why:* Excel in Austria and Germany writes `;`,
 * elsewhere `,`, and a paste from a spreadsheet is tab-separated.
 */
export function detectDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 64 * 1024);
  let best: { delimiter: Delimiter; score: number } = { delimiter: ",", score: 0 };
  for (const delimiter of delimiters) {
    const counts = new Map<number, number>();
    const records = parseCsv(sample, delimiter).slice(0, 20);
    for (const r of records) if (r.length > 1) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
    // On a tie, the delimiter that leaves no quote in a field: a quote left over is a quoted field split in two.
    const strays = records.reduce((n, r) => n + r.filter((f) => f.includes('"')).length, 0);
    const score = Math.max(0, ...counts.values()) * 1000 - strays;
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}

export type CsvRead = { rows: string[][]; delimiter: Delimiter; detected: Delimiter } | { error: string };

/** The rows of a CSV text, read with `delimiter` or the one detected; or why it isn't read (spec §4.6, limits). */
export function readCsv(text: string, delimiter?: Delimiter): CsvRead {
  if (text.length > MAX_TEXT) return { error: i18n.t("blocks.csv.tooMuchText") };
  const detected = detectDelimiter(text);
  const used = delimiter ?? detected;
  const rows = parseCsv(text, used);
  if (rows.length === 0) return { error: i18n.t("blocks.csv.nothing") };
  const width = Math.max(...rows.map((r) => r.length));
  if (width * rows.length > MAX_CELLS) return { error: i18n.t("blocks.csv.tooManyCells", { max: MAX_CELLS.toLocaleString(formatLocale()) }) };
  return { rows, delimiter: used, detected };
}

const plainNumber = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;

/** A cell as a field: a leading `'` where a spreadsheet would run it as a formula (OWASP), quoted where it must be.
 * Also the query result's "Copy as CSV", so both of the app's CSVs are safe to open in a spreadsheet. */
export function field(cell: string, delimiter: Delimiter) {
  return quoted(/^[=+\-@\t\r]/.test(cell) && !plainNumber.test(cell) ? `'${cell}` : cell, delimiter);
}

/** A cell To CSV writes as a spreadsheet formula, past the guard: one translated from a table formula (table formulas spec §8). */
export type CsvFormula = { formula: string };

const quoted = (text: string, delimiter: Delimiter) => (text.includes(delimiter) || /["\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** The rows as CSV for a spreadsheet: UTF-8 with a byte order mark (Excel reads umlauts then), CRLF line ends. */
export const writeCsv = (rows: (string | CsvFormula)[][], delimiter: Delimiter) =>
  "\uFEFF" + rows.map((r) => r.map((c) => (typeof c === "string" ? field(c, delimiter) : quoted(c.formula, delimiter))).join(delimiter) + "\r\n").join("");

const csvKey = "kumbu.csvDelimiter";

// To CSV's delimiter (spec §4.6), semicolon unless changed: the person's, with its copy in this browser (settings/account.ts).
export function readCsvDelimiter(): Delimiter {
  try {
    const stored = localStorage.getItem(csvKey);
    return delimiters.find((d) => d === stored) ?? ";";
  } catch {
    return ";";
  }
}

export function writeCsvDelimiter(d: Delimiter) {
  keepCsvDelimiter(d);
  sendSetting({ csvDelimiter: d });
}

export const isDelimiter = (d: unknown): d is Delimiter => delimiters.some((x) => x === d);

/** Keeps `d` as this browser's copy, without sending it: the account's choice. */
export function keepCsvDelimiter(d: Delimiter) {
  try {
    localStorage.setItem(csvKey, d);
  } catch {
    // Not remembered; it holds while the editor is open.
  }
}
