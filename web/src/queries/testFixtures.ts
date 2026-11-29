// SPDX-License-Identifier: AGPL-3.0-or-later
// Neutral, invented data for the tests of the queries UI.
import type { Cell, QueryRun, RunRow } from "./contract";

export const link = (path: string): Cell => ({ t: "link", path, display: null, resolved: true });
export const text = (v: string): Cell => ({ t: "text", v });
export const num = (v: number): Cell => ({ t: "number", v });
export const checkbox = (v: boolean): Cell => ({ t: "checkbox", v });
export const date = (v: string): Cell => ({ t: "date", v, time: false });

export function row(path: string, cells: Cell[]): RunRow {
  return { path, isNote: path.endsWith(".md"), cells: [link(path), ...cells], group: null, editable: null };
}

/** A view's run as a fixture holds it (the runner adds `view` and `views`). */
export function viewRun(rows: RunRow[], over: Partial<QueryRun> = {}): Omit<QueryRun, "view" | "views"> {
  return { columns: ["file.name", "status", "due", "daysLeft"], total: rows.length, rows, groups: null, summaries: [], warnings: [], meaning: null, asOf: null, limit: null, ...over };
}

export const projects: RunRow[] = [
  row("/Work/Garden shed rebuild.md", [text("active"), date("2026-12-14"), num(15)]),
  row("/Work/Quarterly newsletter.md", [text("active"), date("2026-12-02"), num(3)]),
  row("/Work/Tax paperwork.md", [text("waiting"), date("2026-12-31"), num(32)]),
];

/** `n` rows of numbered notes, for the caps. */
export const many = (n: number): RunRow[] => Array.from({ length: n }, (_, i) => row(`/Work/Note ${i + 1}.md`, [text("active"), date("2026-12-01"), num(i)]));
