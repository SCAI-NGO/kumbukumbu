// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A table's sort and filter as a view (table sort and filter spec, ADR 0085): which of its body rows show, in which order.
 * Never a change to the note. No React; Read mode and the table editor share it.
 */

/** A cell as shown (`text`) and as written (`sort`: a formatted number's raw value, a date as ISO 8601, else its text). */
export type Cell = { text: string; sort: string };

export type Sort = { column: string; dir: "asc" | "desc" };

/** The view of one table: its sort and its columns' filters, both by column name, so a moved column keeps them. */
export type TableView = { sort: Sort | null; filters: Record<string, string> };

export const NO_VIEW: TableView = { sort: null, filters: {} };

const NUMBER = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;
const OPERATOR = /^(>=|<=|!=|>|<|=)\s*(.+)$/;

const collators = new Map<string, Intl.Collator>();
function collator(locale: string) {
  let found = collators.get(locale);
  if (!found) collators.set(locale, (found = new Intl.Collator(locale, { numeric: true, sensitivity: "base" })));
  return found;
}

/** Two values in order: both numbers by their size, else as text in the reader's language, its digits as numbers (an
 * ISO date sorts in time order that way). */
function compareValues(a: string, b: string, locale: string) {
  if (NUMBER.test(a) && NUMBER.test(b)) return Number(a) - Number(b);
  return collator(locale).compare(a, b);
}

/** Two cells in order, by the value they hold. */
export const compareCells = (a: Cell, b: Cell, locale: string) => compareValues(a.sort.trim(), b.sort.trim(), locale);

/**
 * Whether a cell passes its column's filter: text anywhere in it, shown or written, in any case; or, with `>`, `>=`, `<`,
 * `<=`, `=` or `!=` in front, a comparison with the value it holds. An empty cell passes no comparison but `!=`.
 */
export function matchesFilter(cell: Cell, filter: string, locale: string) {
  const wanted = filter.trim();
  if (wanted === "") return true;
  const op = OPERATOR.exec(wanted);
  if (!op) {
    const needle = wanted.toLocaleLowerCase(locale);
    return cell.text.toLocaleLowerCase(locale).includes(needle) || cell.sort.toLocaleLowerCase(locale).includes(needle);
  }
  const value = cell.sort.trim();
  if (value === "") return op[1] === "!=";
  const order = compareValues(value, op[2].trim(), locale);
  switch (op[1]) {
    case ">": return order > 0;
    case ">=": return order >= 0;
    case "<": return order < 0;
    case "<=": return order <= 0;
    case "=": return order === 0;
    default: return order !== 0;
  }
}

/** The body rows a view shows, as indices into `rows`: filtered, then sorted (equal rows, and empty cells at the end,
 * in the note's order). A sort or filter on a column the table no longer has does nothing. */
export function visibleRows(rows: readonly Cell[][], names: readonly string[], view: TableView, locale: string): number[] {
  const filters = Object.entries(view.filters).flatMap(([name, f]) => {
    const c = names.indexOf(name);
    return c >= 0 && f.trim() !== "" ? [[c, f] as const] : [];
  });
  const shown = rows.flatMap((row, r) => (filters.every(([c, f]) => matchesFilter(row[c] ?? { text: "", sort: "" }, f, locale)) ? [r] : []));
  const c = view.sort ? names.indexOf(view.sort.column) : -1;
  if (c < 0) return shown;
  const sign = view.sort!.dir === "asc" ? 1 : -1;
  const empty = (r: number) => (rows[r][c]?.sort.trim() ?? "") === "";
  return shown.sort((a, b) => {
    if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
    return sign * compareCells(rows[a][c], rows[b][c], locale);
  });
}

/** A press on a column's sort: up, then down, then the note's order again; another column starts up. */
export const nextSort = (sort: Sort | null, column: string): Sort | null =>
  sort?.column !== column ? { column, dir: "asc" } : sort.dir === "asc" ? { column, dir: "desc" } : null;
