// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import { vaultOf } from "../api/paths";
import { editorSettled, UnsavedError } from "../calendar/api";

// The hand-off's JSON, as `HandoffApi` answers it (ADR 0100); kept here until the generated schema has it.

/** Who wrote one of the hand-off's keys, as the server shows it to this person; `own`: she herself, or one of her agents or devices. */
export type HandoffWriter = { display: string; kind: string | null; at: string; own: boolean };
/** A note's hand-off: `task` null when it has none; `done` the day an agent marked it done, `reply` what it did. */
export type HandoffView = { task: string | null; done: string | null; reply: string | null; requestedBy: HandoffWriter | null; doneBy: HandoffWriter | null; canWrite: boolean };
export type HandoffWrittenView = { path: string; version: string; note: HandoffView };

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
type Init = { params: { path: { vault: string }; query?: Record<string, string> }; body?: unknown };
const untyped = api as unknown as { GET<T>(url: string, init: Init): Answer<T>; POST<T>(url: string, init: Init): Answer<T> };

export const handoffKey = (path: string | null) => ["handoff", path];

/** The note's hand-off, asked for while its dialog is open. */
export function useHandoff(path: string | null) {
  return useQuery({
    queryKey: handoffKey(path),
    queryFn: () => call(untyped.GET<HandoffView>("/api/vaults/{vault}/handoff", { params: { path: { vault: vaultOf(path!) }, query: { path: path! } } })),
    enabled: path !== null,
    retry: false,
  });
}

export type HandoffAction = { kind: "set"; path: string; task: string } | { kind: "remove"; path: string };

/**
 * Hands the note off, gives it a new task, or takes the hand-off off. The editor's text is saved first, as for the
 * calendar's writes: the server changes the note's frontmatter under it. The note is read again afterwards.
 */
export function useHandoffAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: HandoffAction) => {
      if (!(await editorSettled(action.path))) throw new UnsavedError();
      const { kind, ...body } = action;
      return call(untyped.POST<HandoffWrittenView>(`/api/vaults/{vault}/handoff${kind === "remove" ? "/remove" : ""}`, { params: { path: { vault: vaultOf(action.path) } }, body }));
    },
    onSuccess: (written) => {
      queryClient.setQueryData(handoffKey(written.path), written.note);
      return queryClient.invalidateQueries({ queryKey: ["note", written.path] });
    },
  });
}
