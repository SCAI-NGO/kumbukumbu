// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { useEffect, useId } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { api, call } from "../api/client";
import { sessionQuery } from "../api/publications";
import type { MenuItem } from "../components/Menu";

/** Whether the server fetches from the web (`Kumbu:Curl:Enabled`): off, nobody is offered "May fetch from the web". */
export const useCurlEnabled = (): boolean => useQuery({ ...sessionQuery, select: (s) => s.curlEnabled === true }).data === true;

/** Whether the server runs import filters (`Kumbu:Filters:Enabled`): off, a new source is offered none. */
export const useFiltersEnabled = (): boolean => useQuery({ ...sessionQuery, select: (s) => s.filtersEnabled === true }).data === true;

/** "May fetch from the web" as a switch, with its hint while it is on (named sources and curl design §3.4). */
export function FetchSwitch({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange(checked: boolean): void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          aria-describedby={checked ? id : undefined}
          onChange={(e) => onChange(e.target.checked)}
          className="size-5 shrink-0 accent-accent"
        />
        {t("routes.mayFetch.label")}
      </label>
      {checked && (
        <p id={id} className="text-sm text-muted">
          {t("routes.mayFetch.hint")}
        </p>
      )}
    </div>
  );
}

/** Switches an agent key's or a connection's "May fetch from the web"; in her session, switching it on gives the app its slot of her fetch key. */
export const setMayFetch = (kind: "keys" | "connections", id: string, next: boolean) =>
  call(
    kind === "keys"
      ? api.PUT("/api/keys/{id}/fetch", { params: { path: { id } }, body: { mayFetch: next } })
      : api.PUT("/api/connections/{id}/fetch", { params: { path: { id } }, body: { mayFetch: next } }),
  );

/**
 * Agent keys' or connections' "May fetch from the web" as a switch in a row's ⋯, switched at once: the server reads it
 * on every fetch. `error` is the last refusal, for the page to show.
 */
export function useMayFetch(kind: "keys" | "connections") {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: ({ id, next }: { id: string; next: boolean }) => setMayFetch(kind, id, next),
    // After a refusal too: the server switches off an app that can't be given her sites.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [kind] }),
  });
  const item = (id: string, mayFetch: boolean | undefined): MenuItem => {
    // While the answer is out, the switch shows what was asked for.
    const checked = save.isPending && save.variables.id === id ? save.variables.next : mayFetch === true;
    return { label: t("routes.mayFetch.label"), icon: Globe, group: "organise", checked, title: t("routes.mayFetch.hint"), disabled: save.isPending, onSelect: () => save.mutate({ id, next: !checked }) };
  };
  return { item, error: save.isError ? save.error : null };
}

/**
 * The row a refusal's link names (`#key-<id>`, `#app-<id>`: "This app may not fetch from the web. Allow it: …"),
 * scrolled into view and focused once `ready` (its list is in), so the person lands on the app to allow.
 */
export function useLinkedRow(ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || hash.length < 2) return;
    const row = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!row) return;
    row.scrollIntoView?.({ block: "center" });
    row.focus();
  }, [ready, hash]);
}
