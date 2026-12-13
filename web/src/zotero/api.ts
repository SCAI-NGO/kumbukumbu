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

/** An item a search found in her library, with where its work is in the folder's vault and whether hers would join it (§7.1). */
export type ZoteroHit = components["schemas"]["ZoteroHitView"];
/** A collection of a library: `parent`, the key of the collection it lies in. */
export type ZoteroCollection = components["schemas"]["ZoteroCollection"];
/** What became of one input of an add: the note's path, or why nothing was written. */
export type ZoteroOutcome = components["schemas"]["ZoteroOutcome"];

export interface ZoteroFilters {
  q: string;
  library: string | undefined;
  collection: string | undefined;
  annotated: boolean;
}

/** Her items in a library, for `folder`'s vault. Not retried: a 429 says when. */
export const useZoteroSearch = ({ q, library, collection, annotated }: ZoteroFilters, folder: string, enabled: boolean) =>
  useQuery({
    queryKey: ["zotero-search", library, collection, annotated, folder, q],
    queryFn: () => call(api.GET("/api/zotero/search", { params: { query: { q: q || undefined, library, collection, annotated: annotated || undefined, folder } } })),
    enabled,
    staleTime: 60_000,
    retry: false,
  });

export const useZoteroCollections = (library: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ["zotero-collections", library],
    queryFn: () => call(api.GET("/api/zotero/collections", { params: { query: { library } } })),
    enabled,
    staleTime: 60_000,
    retry: false,
  });

export function useAddZoteroItems() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ inputs, folder }: { inputs: string[]; folder: string }) => call(api.POST("/api/zotero/items", { body: { inputs, folder } })),
    onSuccess: (_, { folder }) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", folder.split("/")[1]] });
      void queryClient.invalidateQueries({ queryKey: ["zotero-search"] });
    },
  });
}
