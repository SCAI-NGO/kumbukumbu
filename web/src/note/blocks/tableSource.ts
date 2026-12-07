// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatLocale, i18n } from "../../i18n/i18n";
import { MAX_CELLS, MAX_TEXT, readCsv } from "./csv";
import { decodeCsv } from "./CsvVault";
import { tableFromRows, type Table } from "./tableModel";

/**
 * A table fed from a named source (update tables from source spec, ADR 0085): no React. The server hands a source's body
 * through untouched; `rowsFromBody` turns it into rows, `updatedTable` puts them into the table. An import filter will
 * run on the server, before the body comes here, so neither changes for it (spec §6).
 */

export type Rows = { rows: string[][] } | { error: string };

type Kind = "csv" | "tsv" | "json";

/** What the body is: the source's `format` where it says, else the site's content type, else JSON where it starts with `[`. */
function kindOf(text: string, format: string | null | undefined, contentType: string | null | undefined): Kind {
  const f = format?.trim().toLowerCase();
  if (f === "csv" || f === "tsv" || f === "json") return f;
  const type = contentType?.toLowerCase() ?? "";
  if (type.includes("json")) return "json";
  if (type.includes("tab-separated")) return "tsv";
  if (type.includes("csv")) return "csv";
  return text.trimStart().startsWith("[") ? "json" : "csv";
}

/** A JSON value as a cell's text: a string as it is, a number or yes/no as JSON writes it, nothing as empty, the rest as JSON. */
const cellOf = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));

/** JSON records: an array of objects, the columns their keys in the order they first come. */
function jsonRows(text: string): Rows {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: i18n.t("blocks.source.notJson") };
  }
  if (!Array.isArray(value) || !value.every((r) => typeof r === "object" && r !== null && !Array.isArray(r))) return { error: i18n.t("blocks.source.notRecords") };
  const records = value as Record<string, unknown>[];
  if (records.length === 0) return { error: i18n.t("blocks.csv.nothing") };
  const names: string[] = [];
  const seen = new Set<string>();
  for (const r of records)
    for (const k of Object.keys(r))
      if (!seen.has(k)) {
        seen.add(k);
        names.push(k);
      }
  if (names.length * (records.length + 1) > MAX_CELLS) return { error: i18n.t("blocks.csv.tooManyCells", { max: MAX_CELLS.toLocaleString(formatLocale()) }) };
  return { rows: [names, ...records.map((r) => names.map((n) => cellOf(r[n])))] };
}

/** A source's body as rows, the first the header; or why it can't be a table. */
export function rowsFromBody(body: ArrayBuffer, format?: string | null, contentType?: string | null): Rows {
  if (body.byteLength > MAX_TEXT * 4) return { error: i18n.t("blocks.csv.tooMuchText") };
  const text = decodeCsv(body);
  if (text.trim() === "") return { error: i18n.t("blocks.csv.nothing") };
  const kind = kindOf(text, format, contentType);
  if (kind === "json") return text.length > MAX_TEXT ? { error: i18n.t("blocks.csv.tooMuchText") } : jsonRows(text);
  const read = readCsv(text, kind === "tsv" ? "\t" : undefined);
  return "error" in read ? read : { rows: read.rows };
}

/**
 * The table with the source's rows (spec §2 #3): its columns the source's, then its own formula columns the source
 * doesn't bring, in their order; a column keeps its format, formula, summary, alignment and part in the chart by name.
 * Formula cells stay empty here: the editor's Done and Read mode's write compute them.
 */
export function updatedTable(old: Table, rows: string[][]): Table {
  const names = old.rows[0].cells.map((c) => c.trim());
  const header = rows[0].map((c) => c.trim());
  const kept = old.columns.flatMap((c, i) => (c.formula !== undefined && !header.includes(names[i]) ? [names[i]] : []));
  const width = Math.max(...rows.map((r) => r.length));
  const full = rows.map((r, i) => [...r, ...Array<string>(width - r.length).fill(""), ...kept.map((name) => (i === 0 ? name : ""))]);
  const fresh = tableFromRows(full, old);
  return {
    ...fresh,
    columns: fresh.columns.map((c, i) => {
      const at = names.indexOf(full[0][i].trim());
      return at < 0 ? c : { ...old.columns[at], origin: null };
    }),
  };
}
