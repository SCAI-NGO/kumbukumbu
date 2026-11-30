// SPDX-License-Identifier: AGPL-3.0-or-later
// The messages between the page and the Python Worker (preview spec §4). Shared with the Worker: no DOM, no React.
import type { Frame } from "./columns";

export type Call = { id: number; call: "table" | "tables" | "note" | "query" | "file"; args: unknown };

export type Answer =
  | { id: number; ok: unknown }
  | { id: number; error: { kind: "NotFound" | "NotAllowed" | "TooLarge" | "QueryFailed" | "TypeError"; message: string } };

export type ToWorker =
  | { kind: "load"; files: Record<string, ArrayBuffer> }
  | { kind: "run"; code: string; notePath: string; frontmatter: unknown }
  | Answer;

export type FromWorker =
  | { kind: "loaded" }
  /** Pyodide failed to start, as in a browser that holds the Worker to the page's policy (spec §7.2). */
  | { kind: "unavailable"; message: string }
  | { kind: "out"; stream: "stdout" | "stderr"; text: string }
  | { kind: "table"; frame: Frame; total: number }
  | { kind: "value"; text: string }
  | { kind: "figure"; png: ArrayBuffer; alt: string }
  | { kind: "error"; traceback: string }
  | { kind: "done"; ms: number }
  | Call;
