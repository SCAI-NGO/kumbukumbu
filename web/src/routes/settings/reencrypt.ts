// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api, call, HttpError } from "../../api/client";
import { contact, keepSessionThroughWipe } from "../../offline/mode";

/**
 * "Re-encrypt all my vaults": new keys for the account and every vault. The server rotates the user key and revokes
 * every API key, app and WebDAV share before it answers; the vaults are re-encrypted in the background, each showing as
 * such in the vault list until it is done. The answer carries the new recovery key, so the mutation never keeps it.
 * Used by Keys' row and by the change-password dialog's "Re-encrypt all my vaults".
 */
export function useReencrypt(onKey: (recoveryKey: string) => void) {
  const queryClient = useQueryClient();
  // The copy here goes with every slot, at this tab's contact or the socket's frame, maybe before the answer: the
  // session stays, and with it the reveal, until the new key was seen.
  const sessionKept = useRef<(() => void) | null>(null);
  const letSessionGo = () => {
    sessionKept.current?.();
    sessionKept.current = null;
  };
  useEffect(() => letSessionGo, []);
  const reencrypt = useMutation({
    mutationFn: (password: string) => call(api.POST("/api/account/reencrypt", { body: { password } })),
    gcTime: 0,
    onMutate: () => {
      letSessionGo();
      sessionKept.current = keepSessionThroughWipe();
    },
    onError: letSessionGo,
    onSuccess: (view) => {
      onKey(view.recoveryKey);
      void Promise.all(["vaults", "keys", "connections", "dav-shares", "credentials"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      // Every slot went: the copy here learns it now, while online, rather than at its next contact.
      void contact();
    },
  });
  return { reencrypt, letSessionGo };
}

/**
 * A refusal (wrong password, a conflict, too many tries) changed nothing. A fault or a lost connection may have come
 * after the new keys were in place, with the new recovery key lost on the way: the old one no longer works then.
 */
export const mayHaveGoneThrough = (error: unknown) => !(error instanceof HttpError && error.status < 500);

export const goneThroughText = " The re-encryption may have gone through even so: make a new recovery key under Keys, since the old one may no longer work.";
