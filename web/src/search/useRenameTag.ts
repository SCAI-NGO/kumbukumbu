// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, call } from "../api/client";
import { vaultChanged } from "../api/history";
import { vaultOf } from "../api/paths";
import type { components } from "../api/schema";
import { ChangedSincePreview } from "./useReplace";
import { DEBOUNCE_MS } from "./useSearch";

export type TagRenameRequest = components["schemas"]["TagRenameRequest"];
export type TagRenameApply = components["schemas"]["TagRenameApplyRequest"];
export type TagRenamePreview = components["schemas"]["TagRenamePreviewView"];

const previewKey = "tag-rename-preview";

/**
 * The lines a rename changes, once the new name has rested for 200 ms, and the plan to apply it; as
 * `useReplacePreview`, asked again only when told (an apply spends the plan) and forgotten once the dialog is gone.
 */
export function useRenamePreview(request: TagRenameRequest | null) {
  const key = request && JSON.stringify(request);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    if (key === settled) return;
    const timer = setTimeout(() => setSettled(key), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, settled]);

  const result = useQuery({
    queryKey: [previewKey, settled],
    queryFn: ({ signal }) => call(api.POST("/api/tags/rename/preview", { body: JSON.parse(settled!) as TagRenameRequest, signal })),
    enabled: settled !== null,
    staleTime: Infinity,
    gcTime: 0,
  });

  const current = key !== null && key === settled;
  return {
    waiting: key !== null && (key !== settled || result.isFetching),
    data: current ? result.data : undefined,
    error: current && result.isError ? result.error : null,
  };
}

/**
 * Applies a rename's plan. Every attempt spends the plan, so the preview is asked again whatever the answer; after a
 * write, the tags and everything the notes' new text touches in their vault are read again. A 409 fails with
 * `ChangedSincePreview`, naming the notes.
 */
export function useApplyRename() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: TagRenameApply) => {
      const answer = await api.POST("/api/tags/rename", { body });
      if (answer.response.status === 409 && answer.error && "changed" in answer.error) throw new ChangedSincePreview(answer.error.error, answer.error.changed);
      return call(Promise.resolve(answer));
    },
    onSuccess: (_, body) => {
      void queryClient.invalidateQueries({ queryKey: ["tags"] });
      vaultChanged(queryClient, vaultOf(body.path), { versions: true });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [previewKey] }),
  });
}
