// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId } from "react";
import { useLocation } from "react-router-dom";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { sessionQuery } from "../api/publications";
import { FormError } from "../components/form";

/** Whether the server fetches from the web (`Kumbu:Curl:Enabled`): off, nobody is offered "May fetch from the web". */
export const useCurlEnabled = (): boolean => useQuery({ ...sessionQuery, select: (s) => s.curlEnabled === true }).data === true;

const hint = "Its agent can fetch, with curl, from the sites you let your agents fetch from.";

/** "May fetch from the web" as a switch, with its hint while it is on (named sources and curl design §3.4). */
export function FetchSwitch({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange(checked: boolean): void }) {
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
        May fetch from the web
      </label>
      {checked && (
        <p id={id} className="text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/** An agent key's or connection's "May fetch from the web", switched at once: the server reads it on every fetch. */
export default function MayFetch({ kind, id, mayFetch }: { kind: "keys" | "connections"; id: string; mayFetch: boolean | undefined }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (next: boolean) =>
      call(
        kind === "keys"
          ? api.PUT("/api/keys/{id}/fetch", { params: { path: { id } }, body: { mayFetch: next } })
          : api.PUT("/api/connections/{id}/fetch", { params: { path: { id } }, body: { mayFetch: next } }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [kind] }),
  });
  // While the answer is out, the switch shows what was asked for.
  const checked = save.isPending ? save.variables : mayFetch === true;
  return (
    <div className="flex flex-col gap-1">
      <FetchSwitch checked={checked} disabled={save.isPending} onChange={(next) => save.mutate(next)} />
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </div>
  );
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
    const folded = row.closest("details");
    if (folded) folded.open = true;
    row.scrollIntoView?.({ block: "center" });
    row.focus();
  }, [ready, hash]);
}
