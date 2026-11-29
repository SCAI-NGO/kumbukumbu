// SPDX-License-Identifier: AGPL-3.0-or-later
// The result contract of the queries plan (§1) is the Eidolon core's (`query/run.ts`); the runner's shape, what a block
// calls to run one, is the app's.
import type { QueryRun, RunFailure, RunRequest } from "eidolon-core/query/run";

export type { Cell, QueryRun, RunFailure, RunGroup, RunMeaning, RunRequest, RunRow, RunSummary, RunWarning } from "eidolon-core/query/run";

/** How a run ended: its result, the engine's refusal, or a Stop. */
export type RunOutcome = { run: QueryRun } | { failure: RunFailure } | { stopped: true };

/** One run on its way; `stop()` ends it, and its outcome then is `{ stopped: true }`. */
export interface RunHandle {
  result: Promise<RunOutcome>;
  stop(): void;
}

/** A sort by a header (R1), replacing the view's own for a run. The core's request takes it next (Track A). */
export interface SortBy {
  column: string;
  direction: "ASC" | "DESC";
}

export type BlockRequest = RunRequest & { sort?: SortBy };

export type Runner = (request: BlockRequest) => RunHandle;
