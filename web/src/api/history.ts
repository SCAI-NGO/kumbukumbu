// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, call } from "./client";
import { inVault, vaultOf } from "./paths";
import type { components } from "./schema";
import { useSyncStatus } from "../state/sync";
import type { Proof } from "../twoFactor/stepUp";

export type TrashEntry = components["schemas"]["TrashEntryView"];
export type CheckpointEntry = components["schemas"]["CheckpointEntryView"];
export type RestorePreview = components["schemas"]["RestorePreviewView"];
export type NoteVersion = components["schemas"]["NoteVersionView"];
export type CheckpointTree = components["schemas"]["CheckpointTreeView"];
export type CheckpointNote = components["schemas"]["CheckpointNoteView"];
export type FileState = components["schemas"]["FileStateView"];

const params = (path: string) => ({ path: { vault: vaultOf(path), path: inVault(path) } });

/**
 * Every note of the vault may read differently now: its tree, notes, links, history, publications and marks, and
 * search are asked again.
 * `notes: false` after one note's restore: the other notes' text is as it was, and reading the open one again
 * would replace its text on screen. `versions`: the open note's version too, which tells the editor of a write.
 * `search: false` leaves an open search as it is.
 */
export function vaultChanged(queryClient: QueryClient, vault: string, { notes = true, versions = false, search = true } = {}) {
  const inIt = (k: unknown) => typeof k === "string" && (k === vault || k.startsWith(`/${vault}/`));
  const keys = ["tree", ...(notes ? ["note"] : []), ...(versions ? ["version"] : []), "links", "backlinks", "graph", "history", "trash", "archive", "checkpoints", "publications", "publication"];
  for (const key of keys) {
    void queryClient.invalidateQueries({ queryKey: [key], predicate: (q) => q.queryKey.some(inIt) });
  }
  for (const key of ["vaults", "changes", ...(search ? ["search"] : [])]) void queryClient.invalidateQueries({ queryKey: [key] });
}

/**
 * The sync socket's hint that `vault` (the caller's name for it) changed (collab design §9.1). Not the notes' text:
 * the open note's version says whether it changed, and the editor offers the new text. Not an open search either,
 * which a hint every half second while someone writes would send again and again.
 */
export const vaultHinted = (queryClient: QueryClient, vault: string) => vaultChanged(queryClient, vault, { notes: false, versions: true, search: false });

/**
 * Restores a note (`restore <path> [version]`): an existing note goes back to `version` of its history, as a new
 * version of its own; a removed one comes back from the trash (the one with `version`, else the latest). With
 * `expected`, the server refuses (409) if the note isn't at that version any more.
 */
export function useRestoreNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["restore"],
    // A note's restore answers its NoteView, an attachment's its FileStateView (the generated union).
    mutationFn: ({ path, version, expected }: { path: string; version?: string; expected?: string }) =>
      call(api.POST("/api/restore/{vault}/{path}", { params: params(path), body: { version: version ?? null, ...(expected ? { expected } : {}) } })),
    onSuccess: (restored) => {
      // The restored note itself is what came back.
      if ("content" in restored) queryClient.setQueryData(["note", restored.path], restored);
      // A restored attachment's size, dimensions and version are its info's (the lightbox's).
      else void queryClient.invalidateQueries({ queryKey: ["version", restored.path] });
      vaultChanged(queryClient, vaultOf(restored.path), { notes: false });
    },
  });
}

/**
 * The open note's version and last writer, without its text: asked every few seconds while the page is visible,
 * at once when it becomes visible again, and not at all while it is hidden (the query's focus handling). Only while
 * the sync socket is down: while it is up, its hints have the version asked again (collab design §9.1).
 */
export function useVersionPoll(path: string, enabled: boolean, interval = 5_000) {
  const connected = useSyncStatus((s) => s.connected);
  return useQuery({
    queryKey: ["version", path],
    queryFn: () => call(api.GET("/api/version/{vault}/{path}", { params: params(path) })),
    enabled,
    refetchInterval: connected ? false : interval,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

export const useTrash = (vault: string) =>
  useQuery({ queryKey: ["trash", vault], queryFn: () => call(api.GET("/api/vaults/{vault}/trash", { params: { path: { vault } } })) });

/**
 * Deletes the vault's trash for good, or the `entries` given, each with its history (WebDAV design §3.11): the owner's
 * alone. `proof()` (password or code) is read when it runs, so the mutation cache keeps neither; null, the window must be open.
 */
export function usePurgeTrash(vault: string, proof: () => Proof | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entries?: readonly Pick<TrashEntry, "path" | "version">[]) => {
      const given = proof();
      return call(
        api.POST("/api/vaults/{vault}/trash/purge", {
          params: { path: { vault } },
          body: { ...given, ...(entries ? { entries: entries.map(({ path, version }) => ({ path, version })) } : {}) },
        }),
      );
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["trash", vault] }),
        queryClient.invalidateQueries({ queryKey: ["activity", vault] }),
        // Less is stored now; a password given opened the window.
        queryClient.invalidateQueries({ queryKey: ["account", "storage"] }),
        queryClient.invalidateQueries({ queryKey: ["session"] }),
      ]),
  });
}

export const useCheckpoints = (vault: string) =>
  useQuery({ queryKey: ["checkpoints", vault], queryFn: () => call(api.GET("/api/vaults/{vault}/checkpoints", { params: { path: { vault } } })) });

/** Names the vault's state as it is now (`mkcp /vault name`). */
export function useCreateCheckpoint(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => call(api.POST("/api/vaults/{vault}/checkpoints", { params: { path: { vault } }, body: { name } })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["checkpoints", vault] }),
  });
}

/** What restoring the checkpoint would change, and the plan that does exactly that; nothing is written yet. */
export const usePreviewCheckpoint = (vault: string, name: string) =>
  useQuery({
    // Its own key: what invalidates the list must not ask for another preview (and plan) behind the user.
    queryKey: ["checkpoint-preview", vault, name],
    queryFn: () => call(api.POST("/api/vaults/{vault}/checkpoints/{name}/preview", { params: { path: { vault, name } } })),
    // A preview holds a plan for an hour; it is made once per dialog, never again behind the user's back.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

export function useRestoreCheckpoint(vault: string, name: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["restore"],
    mutationFn: (plan: string) => call(api.POST("/api/vaults/{vault}/checkpoints/{name}/restore", { params: { path: { vault, name } }, body: { plan } })),
    onSuccess: () => vaultChanged(queryClient, vault),
  });
}

/** Removes the checkpoint for good; the notes stay as they are. */
export function useRemoveCheckpoint(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => call(api.DELETE("/api/vaults/{vault}/checkpoints/{name}", { params: { path: { vault, name } } })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["checkpoints", vault] }),
  });
}

/**
 * A checkpoint's tree as it was. Default staleness on purpose: a checkpoint removed and made again under the same
 * name must not show the old one's notes, and the keys stay out of `vaultChanged` (a checkpoint never changes).
 */
export const useCheckpointTree = (vault: string, name: string, enabled = true) =>
  useQuery({
    queryKey: ["checkpoint-tree", vault, name],
    queryFn: () => call(api.GET("/api/vaults/{vault}/checkpoints/{name}/tree", { params: { path: { vault, name } } })),
    enabled,
    refetchOnWindowFocus: false,
    retry: false,
    gcTime: 0,
  });

/** One note of a checkpoint, `path` from the root of the tree; its links are resolved inside the checkpoint. */
export const useCheckpointNote = (vault: string, name: string, path: string) =>
  useQuery({
    queryKey: ["checkpoint-note", vault, name, path],
    queryFn: () => call(api.GET("/api/vaults/{vault}/checkpoints/{name}/notes/{path}", { params: { path: { vault, name, path: inVault(path) } } })),
    refetchOnWindowFocus: false,
    retry: false,
    // Kept only while shown: a checkpoint removed and made again under the name must not show the old notes.
    gcTime: 0,
  });
