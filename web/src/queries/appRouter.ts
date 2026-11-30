// SPDX-License-Identifier: AGPL-3.0-or-later
// The app's query router (ADR 0053): runner.ts over this tab's copy, the offline mode, the caller's zone, the query
// Worker and `POST /api/vaults/{vault}/query`.
import type { QueryClient } from "@tanstack/react-query";
import { forgetNotesRead } from "eidolon-core/query/tags";
import { api } from "../api/client";
import { callerZone } from "../calendar/preferences";
import { useDiscreet } from "../discreet/state";
import { useOfflineCopy } from "../offline/copy";
import { polling } from "../offline/engines";
import { useOfflineMode } from "../offline/mode";
import { useSession } from "../state/session";
import type { RunFailure, RunOutcome, RunRequest } from "./contract";
import { createRouter, type QueryRouter } from "./runner";

type Answer = Promise<{ data?: unknown; error?: unknown; response: Response }>;

/** As in `api.ts`: the app's client and its middleware, without the types the schema doesn't have yet. */
const untyped = api as unknown as { POST(url: string, init: { body: unknown; signal: AbortSignal }): Answer };

const isFailure = (error: unknown): error is RunFailure =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && "message" in error;

async function onServer(vault: string, request: RunRequest, signal: AbortSignal): Promise<RunOutcome> {
  const { data, error, response } = await untyped.POST(`/api/vaults/${encodeURIComponent(vault)}/query`, { body: request, signal });
  if (response.ok) return { run: data } as RunOutcome;
  if (response.status === 400 && isFailure(error)) return { failure: error };
  const sentence = typeof error === "object" && error !== null && "error" in error && typeof error.error === "string" ? error.error : response.statusText;
  const code = response.status === 404 ? "not-found" : response.status === 503 ? "busy" : response.status === 400 ? "bad-request" : "unavailable";
  return { failure: { code, message: sentence, position: null, param: null } };
}

const changeListeners = new Set<(vault: string) => void>();

/** Hears the name of each kept vault whose copy took in a change, from the app's router: blocks showing its queries
 * run them again. Returns the way to stop listening. */
export function onQueryVaultChanged(fn: (vault: string) => void): () => void {
  changeListeners.add(fn);
  return () => void changeListeners.delete(fn);
}

export function createAppRouter(queryClient: QueryClient): QueryRouter {
  const router = createRouter({
    mirror: () => useOfflineCopy.getState().mirror,
    offline: () => useOfflineMode.getState().offline,
    zone: () => callerZone(queryClient),
    polling,
    worker: () => new Worker(new URL("./queryWorker.ts", import.meta.url), { type: "module", name: "query" }),
    server: onServer,
    now: () => Date.now(),
  });
  router.onVaultChanged((vault) => changeListeners.forEach((fn) => fn(vault)));
  // What the tab read of the notes goes as the copy does (S8-17, L8-35): at a lock, a wipe, another copy, a vault
  // purged or made discreet, the session's end and the discreet vaults hidden again.
  useOfflineCopy.subscribe((s, before) => {
    if (s.mirror === before.mirror) return;
    router.prune();
    forgetNotesRead();
  });
  useOfflineMode.subscribe((s, before) => {
    if (s.purged !== before.purged) router.prune();
  });
  useSession.subscribe((s, before) => {
    if (before.user !== null && s.user?.id !== before.user.id) forgetNotesRead();
  });
  useDiscreet.subscribe((s, before) => {
    if (before.revealed && !s.revealed) forgetNotesRead();
  });
  return router;
}
