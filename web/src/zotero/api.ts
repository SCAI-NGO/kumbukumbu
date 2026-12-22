// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, call } from "../api/client";
import { vaultOf } from "../api/paths";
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
    queryFn: ({ signal }) => call(api.GET("/api/zotero/search", { params: { query: { q: q || undefined, library, collection, annotated: annotated || undefined, folder } }, signal })),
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

/** A Zotero item's note for its bar: whose library it comes from, its blocks, what she may update, and where Open in Zotero goes. */
export type ZoteroState = components["schemas"]["ZoteroState"];
/** One block of it: whose, whether her person left, whether she may update it, and its library item. */
export type ZoteroBlockState = components["schemas"]["ZoteroBlockState"];

/** Asked as the item opens and after a later write, as an article's state is; the server reads the stored note and asks Zotero only what her own key reaches. */
export const useZoteroState = (path: string, enabled: boolean) =>
  useQuery({
    queryKey: ["zotero-state", path],
    queryFn: () => call(api.GET("/api/zotero/state", { params: { query: { path } } })),
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

/** What changed in the note, its state and the tree after an update or a block removed. */
function refreshItem(queryClient: ReturnType<typeof useQueryClient>, path: string) {
  void queryClient.invalidateQueries({ queryKey: ["note", path], exact: true });
  void queryClient.invalidateQueries({ queryKey: ["zotero-state", path] });
  void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
}

/** Updates what she may of the item, the home's part or her own block (§5), each with her own key. Not retried: a 429 says when. */
export function useUpdateZoteroItem(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.POST("/api/zotero/update", { body: { path } })),
    onSuccess: () => refreshItem(queryClient, path),
  });
}

/** Takes a block out of the note, named by its library item, which stays the same whatever block goes meanwhile: her own
 * with write, anyone's with maintain (§5). */
export function useRemoveZoteroBlock(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ library, key }: Pick<ZoteroBlockState, "library" | "key">) => call(api.DELETE("/api/zotero/items/blocks", { params: { query: { path, library, key } } })),
    onSuccess: () => refreshItem(queryClient, path),
  });
}
