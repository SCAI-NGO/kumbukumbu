// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, call } from "../api/client";
import { inVault, vaultOf } from "../api/paths";

// The JSON of `WatchApi` (ADR 0139). Kept here, as the calendar's are, until the generated schema has them.

export type WatchKind = "note" | "folder";
/** A note of a watched folder with changes not yet seen: its path inside the vault. */
export type WatchedNoteView = { path: string; count: number };
/** A watch, by the vault's name and the path inside it; `gone` once, when it was deleted. */
export type WatchView = { vault: string; path: string; kind: WatchKind; count: number; gone?: boolean; notes?: WatchedNoteView[] };
export type WatchesView = { watches: WatchView[]; count: number };

type Answer<T> = Promise<{ data?: T; error?: unknown; response: Response }>;
type Init = { params: Record<string, never>; body?: unknown };
/** The app's client without generated types for these routes: its middleware and `call`'s errors still apply. */
const untyped = api as unknown as {
  GET<T>(url: string, init: Init): Answer<T>;
  PUT<T>(url: string, init: Init): Answer<T>;
  POST<T>(url: string, init: Init): Answer<T>;
  DELETE<T>(url: string, init: Init): Answer<T>;
};

/** `/Work/projects/plan.md` as the routes take it: `Work/projects/plan.md`, each segment escaped. */
const escaped = (path: string) => path.split("/").slice(1).map(encodeURIComponent).join("/");

export const watchesKey = ["watches"] as const;

/** Her watches over the vaults the session shows. Asked as What's on's badge is: on opening, and again on coming back. */
export const watchesQuery = {
  queryKey: watchesKey,
  queryFn: () => call(untyped.GET<WatchesView>("/api/watches", { params: {} })),
} as const;

export function useWatches() {
  return useQuery({ ...watchesQuery, staleTime: 30_000, refetchOnWindowFocus: "always" });
}

/** The app's path (`/Work/projects`) of a watch. */
export const watchPath = (w: { vault: string; path: string }) => `/${w.vault}/${w.path}`;

/** The watch of exactly `path`, if any. */
export const watchOf = (view: WatchesView | undefined, path: string) =>
  view?.watches.find((w) => !w.gone && w.vault === vaultOf(path) && w.path === inVault(path));

/** Starts or ends watching `path` (the app's path), then asks for the list again. */
export function useWatchToggle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ path, kind, watch }: { path: string; kind: WatchKind; watch: boolean }) =>
      watch
        ? call(untyped.PUT<null>(`/api/watches/${escaped(path)}`, { params: {}, body: { kind } }))
        : call(untyped.DELETE<null>(`/api/watches/${escaped(path)}?kind=${kind}`, { params: {} })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: watchesKey }),
  });
}

/** Marks `path` seen: a note opened, or a watched folder's "Mark all seen". */
export function useMarkSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => call(untyped.POST<null>(`/api/watches/seen/${escaped(path)}`, { params: {} })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: watchesKey }),
  });
}

/** Whether a watch counts changes of the note `path` she hasn't seen: its own, or one of a folder above it. */
export function unseenIn(view: WatchesView | undefined, path: string) {
  const vault = vaultOf(path);
  const inside = inVault(path);
  return !!view?.watches.some(
    (w) => !w.gone && w.vault === vault && w.count > 0 && (w.kind === "note" ? w.path === inside : !!w.notes?.some((n) => n.path === inside)),
  );
}

/**
 * Opening a note clears its changes (ADR 0139): the note shown is marked seen once the watches say it has some. Asks
 * nothing of the server for a note no watch counts, so opening notes costs no request.
 */
export function useSeenOnOpen(path: string | null) {
  const { data } = useQuery({ ...watchesQuery, staleTime: 30_000 });
  const seen = useMarkSeen();
  const unseen = !!path && unseenIn(data, path);
  useEffect(() => {
    if (path && unseen && !seen.isPending) seen.mutate(path);
    // Once per note and answer, not on every render of the mutation.
  }, [path, unseen]);
}
