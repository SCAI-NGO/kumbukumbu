// SPDX-License-Identifier: AGPL-3.0-or-later
import { detectDelimiter, parseCsv, type Delimiter } from "../note/blocks/csv";

/** The rows a preview shows at most: enough to look into a file, few enough to draw at once. */
export const MAX_ROWS = 1000;

export const isCsvPath = (path: string) => /\.(csv|tsv)$/i.test(path);

export type CsvPreview = { header: string[]; rows: string[][]; total: number; delimiter: Delimiter };

/**
 * A CSV or TSV file as a read-only table: its first record as the header, its first `MAX_ROWS` other records padded to
 * the widest, and how many there are. A `.tsv` is read by tab, any other by the delimiter detected (the table editor's
 * CSV import, spec §4.6). Null for a file without a record.
 */
export function previewCsv(text: string, path: string): CsvPreview | null {
  const delimiter: Delimiter = /\.tsv$/i.test(path) ? "\t" : detectDelimiter(text);
  const records = parseCsv(text, delimiter);
  if (records.length === 0) return null;
  const width = records.reduce((w, r) => Math.max(w, r.length), 0);
  const pad = (r: string[]) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill("")] : r);
  return { header: pad(records[0]), rows: records.slice(1, MAX_ROWS + 1).map(pad), total: records.length - 1, delimiter };
}
