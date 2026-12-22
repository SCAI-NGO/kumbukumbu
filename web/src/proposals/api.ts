// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { components } from "../api/schema";

// An agent's writes into a shared vault or a skill, waiting for the person (ADR 0171): only her web session reads them.

export type ProposalSummary = components["schemas"]["ProposalSummaryView"];
export type Proposal = components["schemas"]["ProposalView"];
export type ProposalNote = components["schemas"]["ProposalNoteView"];
export type ProposalDrive = components["schemas"]["ProposalDriveView"];
export type AgentTrust = Omit<components["schemas"]["AgentTrustView"], "others"> & { others: number };

export const proposalsKey = ["proposals"] as const;

/** The open proposals' count, for the badge, the Me window and What's on: asked as the watches are. */
export const proposalCountQuery = {
  queryKey: [...proposalsKey, "count"],
  queryFn: async () => Number((await call(api.GET("/api/proposals/count"))).count),
} as const;

export function useProposalCount(enabled = true) {
  return useQuery({ ...proposalCountQuery, enabled, staleTime: 30_000, refetchOnWindowFocus: "always" });
}

export function useProposals() {
  return useQuery({ queryKey: [...proposalsKey, "list"], queryFn: () => call(api.GET("/api/proposals")) });
}

const proposalQuery = (id: string) => ({ queryKey: [...proposalsKey, "one", id], queryFn: () => call(api.GET("/api/proposals/{id}", { params: { path: { id } } })) });

export function useProposal(id: string) {
  return useQuery(proposalQuery(id));
}

/** Several of them, in the order of `ids`; one in `decided` is no longer asked for. */
export function useProposalsOf(ids: readonly string[], decided: ReadonlySet<string>) {
  return useQueries({ queries: ids.map((id) => ({ ...proposalQuery(id), enabled: !decided.has(id) })) });
}

/** The bytes an agent wants to put on a drive, as a download: nothing here opens them. */
export const proposalFileUrl = (id: string) => `/api/proposals/${encodeURIComponent(id)}/file`;

/** Asks which proposal waits next after `id` was decided: the oldest of the others, as it expires first. */
export function useNextProposal(id: string) {
  const queryClient = useQueryClient();
  return async (): Promise<string | undefined> => {
    try {
      const { proposals } = await queryClient.fetchQuery({ queryKey: [...proposalsKey, "list"], queryFn: () => call(api.GET("/api/proposals")) });
      return proposals.filter((p) => p.id !== id).sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))[0]?.id;
    } catch {
      // The decision stands whether or not the list could be read; the list says for itself what is wrong.
      return undefined;
    }
  };
}

/**
 * Approves a proposal as the person saw it: its revision (the agent's text) and each note's path and version exactly as
 * the review got them, so that anything changed since is refused (409) and nothing is applied that she didn't see.
 */
const approveProposal = (proposal: Proposal) =>
  call(
    api.POST("/api/proposals/{id}/approve", {
      params: { path: { id: proposal.id } },
      body: { revision: proposal.revision, seen: proposal.notes.map((n) => ({ path: n.path, version: n.version })) },
    }),
  );

const rejectProposal = (id: string) => call(api.POST("/api/proposals/{id}/reject", { params: { path: { id } } }));

export function useApprove(proposal: Proposal) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => approveProposal(proposal),
    onSettled: (_, error) => settled(queryClient, proposal.id, error),
  });
}

/**
 * Decides several, one after the other and each by the request it would get alone, so each is checked on its own and one
 * refused stops no other. `onEach` hears each answer once what it changed has been asked again.
 */
export function useDecideSeveral(onEach: (id: string, error: Error | null) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (decision: { approve: Proposal[] } | { reject: string[] }) => {
      const requests =
        "approve" in decision
          ? decision.approve.map((p) => ({ id: p.id, send: () => approveProposal(p) }))
          : decision.reject.map((id) => ({ id, send: () => rejectProposal(id) }));
      for (const { id, send } of requests) {
        const error = await send().then(
          () => null,
          (e: Error) => e,
        );
        await settled(queryClient, id, error);
        onEach(id, error);
      }
    },
  });
}

/**
 * After a decision the list and the count are asked again, and after a refusal (a note changed since, or some notes
 * applied and the rest waiting) the proposal too. A decided one is gone: it is only marked stale, as the page leaves it.
 */
function settled(queryClient: QueryClient, id: string, error: Error | null) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [...proposalsKey, "list"] }),
    queryClient.invalidateQueries({ queryKey: proposalCountQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: [...proposalsKey, "one", id], refetchType: error ? "active" : "none" }),
  ]);
}

export function useReject(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => rejectProposal(id),
    onSettled: (_, error) => settled(queryClient, id, error),
  });
}

const trustKey = (vault: string) => ["agent-trust", vault] as const;
const trustOf = (view: components["schemas"]["AgentTrustView"]): AgentTrust => ({ ...view, others: Number(view.others) });

/** Whether her agents may write into `vault` without asking, and whether the owner lets anyone trust it. */
export function useAgentTrust(vault: string) {
  return useQuery({
    queryKey: trustKey(vault),
    queryFn: async () => trustOf(await call(api.GET("/api/vaults/{vault}/agent-trust", { params: { path: { vault } } }))),
  });
}

export function useSetTrust(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (trusted: boolean) =>
      trustOf(await call(api.PUT("/api/vaults/{vault}/agent-trust", { params: { path: { vault } }, body: { trusted } }))),
    onSuccess: (view) => queryClient.setQueryData(trustKey(vault), view),
  });
}

export function useSetTrustable(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (trustable: boolean) =>
      trustOf(await call(api.PUT("/api/vaults/{vault}/agent-trust/trustable", { params: { path: { vault } }, body: { trustable } }))),
    onSuccess: (view) => queryClient.setQueryData(trustKey(vault), view),
  });
}
