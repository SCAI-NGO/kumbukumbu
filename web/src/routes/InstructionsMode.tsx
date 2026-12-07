// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import type { MenuItem } from "../components/Menu";

type Mode = "list" | "hint";

/**
 * How the skills reach agent keys' or connections' instructions, as a switch in a row's ⋯: listed with a hint while on,
 * only the hint while off. `error` is the last refusal, for the page to show.
 */
export function useInstructionsMode(kind: "keys" | "connections") {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: ({ id, next }: { id: string; next: Mode }) =>
      call(
        kind === "keys"
          ? api.PUT("/api/keys/{id}/instructions", { params: { path: { id } }, body: { mode: next } })
          : api.PUT("/api/connections/{id}/instructions", { params: { path: { id } }, body: { mode: next } }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [kind] }),
  });
  const item = (id: string, mode: string | undefined): MenuItem => {
    const listed = save.isPending && save.variables.id === id ? save.variables.next === "list" : mode !== "hint";
    return {
      label: t("routes.instructions.label"),
      icon: ListChecks,
      group: "organise",
      checked: listed,
      title: t("routes.instructions.title"),
      disabled: save.isPending,
      onSelect: () => save.mutate({ id, next: listed ? "hint" : "list" }),
    };
  };
  return { item, error: save.isError ? save.error : null };
}
