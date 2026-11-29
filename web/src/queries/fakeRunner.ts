// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract-shaped results from fixtures, until the router (plan B4) runs queries for real; the tests keep it after.
import { createContext, useContext } from "react";
import type { QueryRun, RunFailure, RunOutcome, RunRequest, Runner } from "./contract";

/** A query's fixture: its views' runs by name (the first is the default), or a failure for every call. */
export type Fixture = { views: Record<string, Omit<QueryRun, "view" | "views">> } | { failure: RunFailure };

/** Answers from `fixtures` by the query's path after `delay` ms, cut to the request's `rows` or the view's `limit`. */
export function fakeRunner(fixtures: Record<string, Fixture>, delay = 0): Runner {
  return (request: RunRequest) => {
    let stop = () => {};
    const result = new Promise<RunOutcome>((resolve) => {
      const timer = setTimeout(() => resolve(answer(fixtures[request.path], request)), delay);
      stop = () => {
        clearTimeout(timer);
        resolve({ stopped: true });
      };
    });
    return { result, stop: () => stop() };
  };
}

function answer(fixture: Fixture | undefined, request: RunRequest): RunOutcome {
  if (!fixture) return { failure: { code: "not-found", message: `No query at ${request.path}.`, position: null, param: null } };
  if ("failure" in fixture) return { failure: fixture.failure };
  const views = Object.keys(fixture.views);
  const view = request.view && views.includes(request.view) ? request.view : views[0];
  const run = fixture.views[view];
  const cut = request.rows ?? run.limit ?? Infinity;
  return { run: { ...run, view, views, rows: run.rows.slice(0, cut) } };
}

/** The runner blocks use; the router (B4) provides the real one at the app's root. Without one, a block stays its code. */
export const RunnerContext = createContext<Runner | null>(null);
export const useRunner = () => useContext(RunnerContext);
