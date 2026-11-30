// SPDX-License-Identifier: LGPL-3.0-or-later
// A run as the app receives it, from this engine in a tab or from the server's (Kumbu.Core Queries/QueryRun): one shape
// whichever engine answered (ADR 0053), each cell carrying its type (queries UI plan §1).
import type { QueryResult, QuerySummary, RunSort } from "./base";
import type { Value } from "./value";

/** What the app asks for: a query or base by its path, a view (the first when left out), the arguments, `rows`, how
 * many rows this screen wants worked out, which replaces the view's own `limit` for this run in either direction,
 * `block`, the one base block of the note whose views it runs (`Query.block`), counted from 0, and `sort`, the column a
 * header sorts by, which replaces the view's own `sort` for this run, and `source`, the whole text of the note at `path`
 * as an editor holds it before Save: the host reads it as that note (`new QueryNote(path, source, …)`), with the rights,
 * the work budget and the `this` of the note at `path`, so a preview runs what Save would store. */
export interface RunRequest {
  readonly path: string;
  readonly view?: string;
  readonly args: Readonly<Record<string, string | readonly string[]>>;
  readonly rows?: number;
  readonly block?: number;
  readonly sort?: RunSort;
  readonly source?: string;
  /** False: a query that ranks by meaning is refused, its text sent nowhere (a Python block's runs). */
  readonly meaning?: false;
}

/** One run of one view, as the app shows it. */
export interface QueryRun {
  /** The view run. */
  readonly view: string;
  /** Every view of the query, for the tabs. */
  readonly views: readonly string[];
  /** The columns as written in `order`. */
  readonly columns: readonly string[];
  /** The rows after the filters, before any cut (queries UI spec X2). */
  readonly total: number;
  /** The view's own `limit` as written, null without one. */
  readonly limit: number | null;
  /** In display order: by group, then by sort. */
  readonly rows: readonly RunRow[];
  /** Null without `groupBy`. */
  readonly groups: readonly RunGroup[] | null;
  /** Over all rows; empty when the view has none. */
  readonly summaries: readonly RunSummary[];
  readonly warnings: readonly RunWarning[];
  /** Only for a query with `meaning:`. */
  readonly meaning: RunMeaning | null;
  /** Only from the tab, only when the copy is behind (ISO, no zone). */
  readonly asOf: string | null;
}

export interface RunRow {
  readonly path: string;
  readonly isNote: boolean;
  readonly cells: readonly Cell[];
  readonly group: number | null;
  /** Per column, whether this reader may change the cell; null where no host has said. */
  readonly editable: readonly boolean[] | null;
}

export interface RunGroup { readonly property: string; readonly value: Cell; readonly count: number; readonly summaries: readonly RunSummary[] }

/** `skipped`: the error values left out. */
export interface RunSummary { readonly column: string; readonly fn: string; readonly value: Cell; readonly skipped: number }

export interface RunWarning {
  readonly code: string;
  readonly message: string;
  readonly view: string | null;
  readonly expression: string | null;
  readonly position: number | null;
  /** For type-mismatch: the first notes and their values. */
  readonly notes: ReadonlyArray<{ readonly path: string; readonly value: string }> | null;
  readonly noteCount: number | null;
}

export interface RunMeaning { readonly property: string; readonly text: string; readonly min: number | null; readonly as: string; readonly notUnderstood: number }

/** A failure of the whole call, with its code. */
export interface RunFailure { readonly code: string; readonly message: string; readonly position: number | null; readonly param: string | null }

export type Cell =
  | { readonly t: "null" }
  | { readonly t: "text"; readonly v: string }
  | { readonly t: "number"; readonly v: number | "NaN" | "Infinity" | "-Infinity" }
  | { readonly t: "checkbox"; readonly v: boolean }
  /** "yyyy-MM-dd" without a time, "yyyy-MM-ddTHH:mm:ss" (and up to 7 fractional digits when not zero) with one; no zone. */
  | { readonly t: "date"; readonly v: string; readonly time: boolean }
  | { readonly t: "duration"; readonly months: number; readonly days: number; readonly ms: number }
  | { readonly t: "list"; readonly v: readonly Cell[] }
  /** Its entries in the order the object holds them. */
  | { readonly t: "object"; readonly v: ReadonlyArray<readonly [string, Cell]> }
  /** `resolved`: whether the path is a file of the vault. */
  | { readonly t: "link"; readonly path: string; readonly display: string | null; readonly resolved: boolean }
  | { readonly t: "file"; readonly path: string }
  | { readonly t: "regex"; readonly v: string }
  | { readonly t: "error"; readonly message: string };

/** A value as a cell; `exists` says whether a path is a file of the vault, for a link. */
export function toCell(value: Value, exists: (path: string) => boolean): Cell {
  switch (value.kind) {
    case "null": return { t: "null" };
    case "text": return { t: "text", v: value.text };
    case "number": return { t: "number", v: Number.isFinite(value.number) ? value.number : (String(value.number) as "NaN" | "Infinity" | "-Infinity") };
    case "boolean": return { t: "checkbox", v: value.boolean };
    case "date": return { t: "date", v: value.hasTime ? value.moment : value.moment.slice(0, 10), time: value.hasTime };
    case "duration": return { t: "duration", months: value.months, days: value.days, ms: value.milliseconds };
    case "list": return { t: "list", v: value.items.map((i) => toCell(i, exists)) };
    case "object": return { t: "object", v: [...value.values].map(([k, v]) => [k, toCell(v, exists)] as const) };
    case "link": return { t: "link", path: value.path, display: value.display, resolved: exists(value.path) };
    case "file":
    case "noteRef": return { t: "file", path: value.note.path };
    case "regex": return { t: "regex", v: value.written };
    case "error": return { t: "error", message: value.message };
  }
}

/** A result as the app receives it. `views`: every view of the query; `exists`: whether a path is a file of the vault. */
const summary = (x: QuerySummary, exists: (path: string) => boolean): RunSummary => ({ column: x.column, fn: x.fn, value: toCell(x.value, exists), skipped: x.skipped });

export function toRun(result: QueryResult, views: readonly string[], exists: (path: string) => boolean): QueryRun {
  // The rows come by group, so each group's count of them in turn says which group a row is in.
  const groupOf = (result.groups ?? []).flatMap((g, i) => Array<number>(g.count).fill(i));
  return {
    view: result.view,
    // A base without views runs its one table, which has no name in the YAML to list.
    views: views.length === 0 ? [result.view] : views,
    columns: result.columns,
    total: result.total,
    limit: result.limit,
    rows: result.rows.map((r, i) => ({ path: r.note.path, isNote: r.note.isNote, cells: r.cells.map((c) => toCell(c, exists)), group: groupOf[i] ?? null, editable: null })),
    groups: result.groups?.map((g) => ({ property: g.property, value: toCell(g.value, exists), count: g.count, summaries: g.summaries.map((x) => summary(x, exists)) })) ?? null,
    summaries: result.summaries.map((x) => summary(x, exists)),
    warnings: result.warnings.map((w) => ({
      code: w.code, message: w.message, view: result.view, expression: w.expression, position: w.position, notes: null, noteCount: null,
    })),
    meaning: null,
    asOf: null,
  };
}
