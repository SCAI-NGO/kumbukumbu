// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";

// The JSON of `JobsApi` (background jobs design §4). Kept here until the generated schema has it.

export type JobState = "running" | "waiting" | "paused" | "failed" | "done";
/** One background job: `left` of `total` files (or pages) are still to do, both null where nothing is counted. */
export type Job = {
  kind: string;
  vault: string;
  state: JobState;
  left: number | null;
  total: number | null;
  /** Why it waits, goes slowly or stopped; a reason this app doesn't know is left out. */
  reason?: string;
  /** The day a `budget` starts anew. */
  until?: string;
  needsYou: boolean;
  id?: string;
  path?: string;
  result?: { kind: "draft" | "note" | "job"; url: string };
};
export type JobFiles = { now: string[]; next: string[]; more: number };

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
const untyped = api as unknown as { GET<T>(url: string, init: { params: Record<string, never> }): Answer<T>; POST<T>(url: string, init: { params: Record<string, never> }): Answer<T> };

const jobsKey = ["jobs"] as const;

/** Whether the job goes on by itself now or soon: the list is asked again sooner then. */
export const isBusy = (j: Job) => j.state === "running" || j.state === "waiting";

/**
 * The background jobs, asked again every `busy` ms while one is busy (`isBusy`: runs or waits, unless the caller says otherwise), every `idle` ms else; not while the tab is
 * hidden (TanStack Query's default).
 */
export function useJobs({ enabled = true, busy, idle, isBusy: counts = isBusy }: { enabled?: boolean; busy: number; idle: number; isBusy?(job: Job): boolean }) {
  return useQuery({
    queryKey: jobsKey,
    queryFn: async () => (await call(untyped.GET<{ jobs: Job[] }>("/api/jobs", { params: {} }))).jobs,
    enabled,
    retry: false,
    refetchInterval: (query) => (query.state.data?.some(counts) ? busy : idle),
  });
}

/** The files behind a job, read again as the job goes on while they are shown. */
export function useJobFiles(job: Job) {
  const failed = job.state === "failed";
  return useQuery({
    queryKey: [...jobsKey, "files", job.kind, job.vault, failed],
    queryFn: () => call(untyped.GET<JobFiles>(`/api/jobs/${encodeURIComponent(job.kind)}/${encodeURIComponent(job.vault)}/files${failed ? "?failed=true" : ""}`, { params: {} })),
    retry: false,
    refetchInterval: isBusy(job) ? 2_000 : false,
  });
}

/** Queues anew what couldn't be indexed in the vault. */
export function useRetry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vault: string) => call(untyped.POST<null>(`/api/jobs/semantic-search/${encodeURIComponent(vault)}/retry`, { params: {} })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: jobsKey }),
  });
}
