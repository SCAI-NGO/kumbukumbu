// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import { useSession } from "../state/session";

/** The account's second factor: on or off, since when, how many recovery codes are left. */
export const useTwoFactorStatus = () => useQuery({ queryKey: ["two-factor"], queryFn: () => call(api.GET("/api/account/two-factor")) });

/** After turning it on or off: the session view and the store say so too, which sensitive actions ask by. */
function useChanged() {
  const queryClient = useQueryClient();
  return (on: boolean) => {
    useSession.setState({ twoFactor: on });
    void queryClient.invalidateQueries({ queryKey: ["two-factor"] });
    void queryClient.invalidateQueries({ queryKey: ["session"] });
  };
}

/** A new secret for the authenticator app; nothing is stored until a code it makes comes back. */
export const useNewSecret = () =>
  useMutation({ mutationFn: () => call(api.POST("/api/account/two-factor/setup")), gcTime: 0 });

/** Turns it on with the secret, a code and the password (never the window alone: a stolen session would enrol its own); the answer holds the recovery codes, kept out of the mutation cache. */
export function useTurnOn() {
  const changed = useChanged();
  return useMutation({
    mutationFn: (body: { secret: string; code: string; password: string }) => call(api.POST("/api/account/two-factor", { body })),
    gcTime: 0,
    onSuccess: () => changed(true),
  });
}

/** Ten new recovery codes, with the password or a code; the old ones stop working. */
export function useNewRecoveryCodes(proof: () => { password: string } | { code: string }) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST("/api/account/two-factor/recovery-codes", { body: proof() })),
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["two-factor"] }),
  });
}

/** Turns it off with the password or a code. `proof` is read when it runs, so the mutation cache keeps neither. */
export function useTurnOff(proof: () => { password: string } | { code: string }) {
  const changed = useChanged();
  return useMutation({
    mutationFn: () => call(api.POST("/api/account/two-factor/delete", { body: proof() })),
    onSuccess: () => changed(false),
  });
}

/** An admin removes a member's second factor, with the admin's own password or code. */
export function useRemoveTwoFactor(id: string, proof: () => { password: string } | { code: string }) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST("/api/admin/users/{id}/two-factor/delete", { params: { path: { id } }, body: proof() })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
  });
}
