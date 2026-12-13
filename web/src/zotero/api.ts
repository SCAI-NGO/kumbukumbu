// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import type { components } from "../api/schema";

/** Whether the server offers Zotero, and for her connection the account, its libraries and what its key may do. */
export type ZoteroAccount = components["schemas"]["ZoteroAccountView"];

const accountKey = ["zotero-account"];

export const useZoteroAccount = () => useQuery({ queryKey: accountKey, queryFn: () => call(api.GET("/api/account/zotero")), staleTime: 60_000 });

/** The key is checked with Zotero by the server, kept sealed and never shown again; a closed password window asks for the password. */
export function useConnectZotero() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => call(api.PUT("/api/account/zotero", { body: { key } })),
    onSuccess: (view) => queryClient.setQueryData(accountKey, view),
  });
}

export function useDisconnectZotero() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.DELETE("/api/account/zotero")),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountKey }),
  });
}
