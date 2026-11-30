// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, call, HttpError } from "../api/client";
import { vaultChanged } from "../api/history";
import { vaultOf } from "../api/paths";
import type { components } from "../api/schema";
import { DEBOUNCE_MS } from "./useSearch";

export type ReplaceRequest = components["schemas"]["ReplaceRequest"];
export type ReplaceApply = components["schemas"]["ReplaceApplyRequest"];
export type ReplacePreview = components["schemas"]["ReplacePreviewView"];

/** An apply refused because notes changed since the preview: nothing was written. */
export class ChangedSincePreview extends HttpError {
  constructor(
    message: string,
    readonly changed: string[],
  ) {
    super(409, message);
  }
}

const previewKey = "replace-preview";

/**
 * The matches of `request` once it has rested for 200 ms, as `useSearch` does; with a replacement, the plan to apply
 * too. The answer belongs to its request: a newer one never shows an older one's. Asked again only when told (an
 * apply spends the plan), and forgotten once the sheet is gone, so a plan is never offered twice.
 */
export function useReplacePreview(request: ReplaceRequest | null) {
  const key = request && JSON.stringify(request);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    if (key === settled) return;
    const timer = setTimeout(() => setSettled(key), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, settled]);

  const result = useQuery({
    queryKey: [previewKey, settled],
    queryFn: ({ signal }) => call(api.POST("/api/replace/preview", { body: JSON.parse(settled!) as ReplaceRequest, signal })),
    enabled: settled !== null,
    staleTime: Infinity,
    gcTime: 0,
  });

  const current = key !== null && key === settled;
  return {
    /** Typed, and its answer is on its way. */
    waiting: key !== null && (key !== settled || result.isFetching),
    data: current ? result.data : undefined,
    error: current && result.isError ? result.error : null,
  };
}

/**
 * Applies a preview's plan to the ticked notes. Every attempt spends the plan, so the preview is asked again whatever
 * the answer; after a write, everything the notes' new text touches in their vault is read again. A 409 fails with
 * `ChangedSincePreview`, naming the notes.
 */
export function useApplyReplace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ReplaceApply) => {
      const answer = await api.POST("/api/replace", { body });
      if (answer.response.status === 409 && answer.error && "changed" in answer.error) throw new ChangedSincePreview(answer.error.error, answer.error.changed);
      return call(Promise.resolve(answer));
    },
    onSuccess: (_, body) => vaultChanged(queryClient, vaultOf(body.path), { versions: true }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [previewKey] }),
  });
}
