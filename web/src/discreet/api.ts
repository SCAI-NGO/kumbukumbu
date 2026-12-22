// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { VaultView } from "../api/notes";
import { vaultOf } from "../api/paths";
import { useOfflineCopy } from "../offline/copy";
import { enginesReconnected } from "../offline/engines";
import { contact } from "../offline/mode";
import { forgetLastNote, lastNote } from "../shell/lastNote";
import { useSession } from "../state/session";
import { useDiscreet } from "./state";
import type { Proof } from "../twoFactor/stepUp";

/** The session, the vault list, What's on, Recent changes and the background jobs are asked again: what the session shows changed. */
const shownChanged = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["session"] }),
    queryClient.invalidateQueries({ queryKey: ["vaults"] }),
    queryClient.invalidateQueries({ queryKey: ["whats-on"] }),
    queryClient.invalidateQueries({ queryKey: ["recent"] }),
    queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  ]);

/**
 * The PIN shows the discreet vaults for `minutes` (null: until the session ends or hides them). `pin` is read through
 * the closure, not passed as the mutation's variables, which the mutation cache would keep. A wrong PIN and no PIN at
 * all are the same 400, "You have no discreet vaults."
 */
export function useReveal(pin: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (minutes: number | null) => call(api.POST("/api/account/discreet/reveal", { body: { pin, minutes } })),
    // The mutation's closure holds the PIN: nothing of it stays in the cache once the dialog is gone.
    gcTime: 0,
    onSuccess: (view) => {
      // Shown again on purpose: a hide that didn't reach the server is overtaken.
      useDiscreet.setState({ unsent: false });
      useDiscreet.getState().setFromSession(view);
      return shownChanged(queryClient);
    },
  });
}

/** Hides them again at once. */
export function useHide() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST("/api/account/discreet/hide")),
    onSettled: () => shownChanged(queryClient),
  });
}

/** Sets or changes the PIN, with the current password every time; both read through the closure, as `useReveal`'s PIN. */
export function useSetPin(proof: Proof, pin: string) {
  return useMutation({
    mutationFn: () => call(api.POST("/api/account/discreet/pin", { body: { ...proof, pin } })),
    gcTime: 0,
  });
}

/** Marks a vault as discreet, or not, for her alone; only while the mode is on. */
export function useMarkDiscreet() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ vault, discreet }: { vault: string; discreet: boolean }) =>
      call(api.PUT("/api/account/discreet/vaults/{vault}", { params: { path: { vault } }, body: { discreet } })),
    // The kept last note goes at once, not only when the list read after it marks the vault.
    onMutate: async ({ vault, discreet }) => {
      const userId = useSession.getState().user?.id;
      const kept = userId ? lastNote(userId) : null;
      if (discreet && kept && vaultOf(kept) === vault) await forgetLastNote(userId);
    },
    // This tab's socket stays open through its own mark, so no reconnect brings the copy in line: the vault's copy goes
    // now, here, without waiting for an answer (offline mode design §4.6); the contact after it brings the rest, the
    // engines after it.
    onSuccess: async (_view, { vault, discreet }) => {
      if (!discreet) return;
      const id = queryClient.getQueryData<VaultView[]>(["vaults"])?.find((v) => v.name === vault)?.id;
      const mirror = useOfflineCopy.getState().mirror;
      if (id && mirror !== null && !mirror.locked) await mirror.purge(id).catch(() => undefined);
      await contact();
      enginesReconnected();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["vaults"] }),
  });
}
