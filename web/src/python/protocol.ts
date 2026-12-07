// SPDX-License-Identifier: AGPL-3.0-or-later
// The messages between the page and the Python Worker (preview spec §4). Shared with the Worker: no DOM, no React.
import type { Frame } from "./columns";

/** The notice after a run's text reaches 1 MB, as its own stderr text. */
export const CUT = "\nOutput cut after 1 MB\n";

export type Call = { id: number; call: "table" | "tables" | "note" | "query" | "file"; args: unknown };

export type Answer =
  | { id: number; ok: unknown }
  | { id: number; error: { kind: "NotFound" | "NotAllowed" | "TooLarge" | "QueryFailed" | "TypeError"; message: string } };

export type ToWorker =
  | { kind: "load"; files: Record<string, ArrayBuffer> }
  /** `run`: the run's id, which the Worker puts on every message of the run but `loaded` and `unavailable`. */
  | { kind: "run"; run: string; code: string; notePath: string; frontmatter: unknown }
  | Answer;

export type FromWorker =
  | { kind: "loaded" }
  /** Pyodide failed to start, as in a browser that holds the Worker to the page's policy (spec §7.2). */
  | { kind: "unavailable"; message: string }
  /** The run failed outside Python (Pyodide's own fatal error, out of memory): the Worker is spent. */
  | { kind: "fatal" }
  | { kind: "out"; stream: "stdout" | "stderr"; text: string }
  /** A table cut to the bounds; `total` and `totalColumns` count the rows and columns of the whole frame. */
  | { kind: "table"; frame: Frame; total: number; totalColumns: number }
  /** `kumbu.chart()`: the frame it draws (up to 100,000 rows; `total` counts them all) and its settings as Python sent them. */
  | { kind: "chart"; frame: Frame; total: number; chart: unknown }
  | { kind: "value"; text: string }
  | { kind: "figure"; png: ArrayBuffer; alt: string }
  | { kind: "error"; traceback: string }
  | { kind: "done"; ms: number }
  | Call;
