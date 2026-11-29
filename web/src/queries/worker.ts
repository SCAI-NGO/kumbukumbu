// SPDX-License-Identifier: AGPL-3.0-or-later
// What the query Worker does (ADR 0053), apart from the Worker itself so a test can run it in-process: it takes a
// vault's files once, their changes after, and answers each run. It holds no key and reads no store.
import { QueryIndex, type QueryChanges, type QueryFiles, type QueryOutcome } from "eidolon-core/read/queries";
import type { RunRequest } from "eidolon-core/query/run";

export type ToWorker =
  | { type: "start"; files: QueryFiles }
  | { type: "change"; change: QueryChanges }
  | { type: "run"; id: number; request: RunRequest; now: string; zone: string };

export type FromWorker = { id: number; outcome: QueryOutcome } | { id: number; error: string };

/** The two ends of a Worker as either side sees them. */
export interface Port {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

export function serveQueries(port: Port): void {
  let index: QueryIndex | null = null;
  port.onmessage = (event: MessageEvent<ToWorker>) => {
    const message = event.data;
    if (message.type === "start") index = new QueryIndex(message.files);
    else if (message.type === "change") index?.apply(message.change);
    else {
      let answer: FromWorker;
      try {
        answer = { id: message.id, outcome: index!.run(message.request, message.now, message.zone) };
      } catch (e) {
        answer = { id: message.id, error: e instanceof Error ? e.message : String(e) };
      }
      port.postMessage(answer);
    }
  };
}
