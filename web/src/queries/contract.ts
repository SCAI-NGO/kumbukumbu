// SPDX-License-Identifier: AGPL-3.0-or-later
// The result contract of the queries plan (§1), as the UI reads it. A copy until A0 puts it into the Eidolon core's
// `query/run.ts`; then this file re-exports it from there and nothing else changes.

/** One run of one view, as the UI shows it. */
export interface QueryRun {
  view: string;
  views: string[];
  columns: string[];
  /** Rows after the filters, before `limit` (X2). */
  total: number;
  rows: RunRow[];
  groups: RunGroup[] | null;
  summaries: RunSummary[];
  warnings: RunWarning[];
  meaning: RunMeaning | null;
  /** ISO time; only from the tab, only when the copy is behind (X1). */
  asOf: string | null;
  /** The view's own `limit` as written, so the screen knows whether the query or the screen made the cut. */
  limit: number | null;
}
export interface RunRow {
  path: string;
  isNote: boolean;
  cells: Cell[];
  group: number | null;
  editable: boolean[] | null;
}
export interface RunGroup {
  property: string;
  value: Cell;
  count: number;
  summaries: RunSummary[];
}
export interface RunSummary {
  column: string;
  fn: string;
  value: Cell;
  skipped: number;
}
export interface RunWarning {
  code: string;
  message: string;
  view: string | null;
  expression: string | null;
  position: number | null;
  notes: { path: string; value: string }[] | null;
  noteCount: number | null;
}
export interface RunMeaning {
  property: string;
  text: string;
  min: number | null;
  as: string;
  notUnderstood: number;
}
export interface RunFailure {
  code: string;
  message: string;
  position: number | null;
  param: string | null;
}

export type Cell =
  | { t: "null" }
  | { t: "text"; v: string }
  | { t: "checkbox"; v: boolean }
  | { t: "number"; v: number | "NaN" | "Infinity" | "-Infinity" }
  | { t: "date"; v: string; time: boolean }
  | { t: "duration"; ms: number }
  | { t: "list"; v: Cell[] }
  | { t: "object"; v: [string, Cell][] }
  | { t: "link"; path: string; display: string | null; resolved: boolean }
  | { t: "file"; path: string }
  | { t: "regex"; v: string }
  | { t: "error"; message: string };

/**
 * What a block asks for. `rows`, how many rows this screen wants worked out, replaces the view's `limit` for this run
 * in either direction (a block's 50, Show all, Show 200 more); without it the view's `limit` holds.
 */
export interface RunRequest {
  path: string;
  view?: string;
  args: Record<string, string | string[]>;
  rows?: number;
}

/** How a run ended: its result, the engine's refusal, or a Stop. */
export type RunOutcome = { run: QueryRun } | { failure: RunFailure } | { stopped: true };

/** One run on its way; `stop()` ends it, and its outcome then is `{ stopped: true }`. */
export interface RunHandle {
  result: Promise<RunOutcome>;
  stop(): void;
}

export type Runner = (request: RunRequest) => RunHandle;
