// SPDX-License-Identifier: AGPL-3.0-or-later
import { useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { api, call } from "../api/client";
import { useDriveSettings } from "../api/drives";
import { isDrive, vaultMarked, type VaultView } from "../api/notes";
import { inVault, vaultOf } from "../api/paths";
import { formatLocale } from "../i18n/i18n";
import type { components } from "../api/schema";
import { entry } from "../commands/registry";
import type { MenuItem } from "../components/Menu";
import { browserZone } from "../data/exportUrl";
import { sendWithProgress } from "../upload/putFile";
import { goneVault, useDiscreet, vaultShown } from "../discreet/state";
import { useOfflineMode } from "../offline/mode";
import { useSession } from "../state/session";
import { holdUpdates } from "../update/apply";

export type DriveVersion = components["schemas"]["DriveVersionView"];
export type DriveWrite = components["schemas"]["DriveWriteView"];
export type DriveTextVersion = components["schemas"]["DriveTextVersion"];
/** What she wrote and hasn't saved: the text as she opened it, hers, and the version a save is based on. */
export type DriveDraft = { base: string; text: string; version: DriveTextVersion };

export type DriveDialog =
  | { kind: "edit"; path: string; draft: DriveDraft | null }
  | { kind: "delete"; path: string }
  /** What is kept of one file, of one drive, or of all of them. */
  | { kind: "versions"; path?: string; vault?: string }
  | { kind: "settings"; vault: string };

interface DriveDialogState {
  open: DriveDialog | null;
  /** Another number each time a dialog is opened: what a late answer belongs to. */
  opening: number;
  show(dialog: DriveDialog): void;
  /** Changes the draft of the editor opened as `opening`, on screen or put aside; of one closed since, nothing. */
  keep(opening: number, change: (draft: DriveDraft | null) => DriveDraft): void;
  close(): void;
}

/**
 * The dialog about a drive's file that is open, for whoever asks for one (the file, the tree, the lightbox). Kept here
 * and not in the file's view, so that what she wrote in the editor stays when that view goes: a session that ended shows
 * the sign-in, and the editor is there again after it, once the vault list names its drive. Another person signed in, or
 * a sign-out, ends it; a discreet drive hidden puts it aside.
 */
export const useDriveDialog = create<DriveDialogState>()((set) => ({
  open: null,
  opening: 0,
  show: (open) => set({ open, opening: ++openings }),
  keep: (opening, change) => {
    const kept = (dialog: DriveDialog): DriveDialog => (dialog.kind === "edit" ? { ...dialog, draft: change(dialog.draft) } : dialog);
    aside = aside.map((a) => (a.opening === opening ? { ...a, open: kept(a.open) } : a));
    set((s) => (s.open && s.opening === opening ? { open: kept(s.open) } : {}));
  },
  close: () => set({ open: null }),
}));

let openings = 0;

/**
 * Texts whose drive may not be on screen now, hidden or not listed yet in a new session: in memory only and out of view
 * until it may. `quiet`: nothing is said of one that was hidden.
 */
let aside: { open: DriveDialog; opening: number; quiet: boolean }[] = [];

export const showDriveDialog = (dialog: DriveDialog) => useDriveDialog.getState().show(dialog);

const vaultIn = (dialog: DriveDialog) => ("path" in dialog && dialog.path ? vaultOf(dialog.path) : "vault" in dialog ? dialog.vault : undefined);

const unsaved = (dialog: DriveDialog | null) => dialog?.kind === "edit" && !!dialog.draft && dialog.draft.text !== dialog.draft.base;

// Unsaved text holds updates, and asks before the page is left, also while a session that ended shows the sign-in.
let release: (() => void) | null = null;
const warn = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  // Older browsers ask only when returnValue is set.
  e.returnValue = "";
};
function guard() {
  const { open } = useDriveDialog.getState();
  if (unsaved(open) || aside.some((a) => unsaved(a.open))) release ??= holdUpdates();
  else {
    release?.();
    release = null;
  }
  if (unsaved(open) || aside.some((a) => !a.quiet && unsaved(a.open))) window.addEventListener("beforeunload", warn);
  else window.removeEventListener("beforeunload", warn);
}
useDriveDialog.subscribe(guard);

function forget() {
  aside = [];
  useDriveDialog.getState().close();
}

let person: string | undefined;
useSession.subscribe((s) => {
  // Signed in offline there is no id, only the name as typed; names don't differ by case alone.
  const now = s.user?.username.toLowerCase();
  if (s.signedOut || (now && person && now !== person)) forget();
  person = now ?? person;
});
useDiscreet.subscribe((s, previous) => {
  const { open, opening, close } = useDriveDialog.getState();
  const vault = open && vaultIn(open);
  // Without a session nothing may; then the next one's list says what may, as a drive may have been made discreet in between.
  // A list read again (none for a moment) or the offline copy's, which holds no drive, says nothing of it.
  const unlisted = !!vault && !s.vaults.has(vault) && (s.vaults.size > 0 ? s.vaults !== previous.vaults && !useOfflineMode.getState().offline : !useSession.getState().user);
  if (vault && (unlisted || goneVault(s, vault))) {
    // Also a text without a change: a save under way may leave one.
    if (open.kind === "edit" && open.draft) aside = [...aside, { open, opening, quiet: previous.listed.has(vault) || goneVault(s, vault) }];
    close();
  }
  bringBack();
});

/** Opens what was put aside once its drive may be shown and no other dialog is in its place. */
function bringBack() {
  if (useDriveDialog.getState().open) return;
  const back = aside.find((a) => vaultShown(useDiscreet.getState(), vaultIn(a.open)!));
  if (!back) return;
  aside = aside.filter((a) => a !== back);
  useDriveDialog.setState({ open: back.open, opening: back.opening });
}
useDriveDialog.subscribe(bringBack);

/** Whether her changes reach this drive: the admin's switch, her own, and no read-only mark on it. */
export function useDriveWrites(vault: VaultView | undefined): boolean {
  const writing = useDriveSettings(vault?.name ?? "", isDrive(vault)).data?.writing;
  return isDrive(vault) && !vaultMarked(vault) && !!writing?.available && writing.allowed;
}

/**
 * Whether a new file may go into `folder` ("/Home/Notes"): one she picked, or below it. The folders above a picked one are
 * in the tree too, but aren't hers to fill from here.
 */
export function useDriveFolders(vault: VaultView | undefined): (folder: string) => boolean {
  const writes = useDriveWrites(vault);
  const picks = useDriveSettings(vault?.name ?? "", isDrive(vault)).data?.picks;
  return (folder) => {
    if (!writes || !picks) return false;
    const below = `/${inVault(folder)}/`.replace("//", "/").normalize("NFC");
    return picks.some((pick) => below.startsWith(pick === "/" ? "/" : `${pick.normalize("NFC")}/`));
  };
}

/** What a drive's file offers in every menu it has: Edit for Markdown, what was kept of it, and Delete. */
export const driveItems = (path: string, writes: boolean): MenuItem[] => [
  ...(writes && isDriveText(path) ? [entry("drive.edit", () => showDriveDialog({ kind: "edit", path, draft: null }), { needsConnection: true })] : []),
  entry("drive.versions", () => showDriveDialog({ kind: "versions", path }), { needsConnection: true }),
  ...(writes ? [entry("drive.delete", () => showDriveDialog({ kind: "delete", path }), { needsConnection: true })] : []),
];

/** A file's name with its extension: on a drive every kind is shown with it. */
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const dateText = (iso: string) => new Date(iso).toLocaleDateString(formatLocale(), { dateStyle: "long" });

/** Markdown is changed here; the server takes Python too, which this app has no editor for. */
export const isDriveText = (path: string) => /\.md$/i.test(path);

const at = (path: string) => ({ params: { path: { vault: vaultOf(path), path: inVault(path) } } });

export const readDriveText = (path: string) => call(api.GET("/api/drives/{vault}/text/{path}", at(path)));

export const saveDriveText = (path: string, text: string, version: DriveTextVersion) => call(api.PUT("/api/drives/{vault}/text/{path}", { ...at(path), body: { text, version } }));

/** The file as its server has it now, asked once: what she confirms is what she was shown. */
export const useDriveFile = (path: string) =>
  useQuery({ queryKey: ["drive-file", path], queryFn: () => call(api.GET("/api/drives/{vault}/state/{path}", at(path))), staleTime: Infinity, gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });

export const deleteDriveFile = (path: string, etag: string) =>
  call(api.DELETE("/api/drives/{vault}/files/{path}", { params: { path: { vault: vaultOf(path), path: inVault(path) }, query: { etag } } }));

/** A new file, streamed from the disk; `onProgress` is told the share sent. An existing name is refused. */
export const uploadToDrive = (path: string, file: File, onProgress: (sent: number) => void) =>
  sendWithProgress("/api/drives/{vault}/files/{path}", { vault: vaultOf(path), path: inVault(path) }, file, onProgress);

const versionsKey = ["drive-versions"];
const writesKey = ["drive-writes"];

export const useDriveVersions = () => useQuery({ queryKey: versionsKey, queryFn: () => call(api.GET("/api/account/drive-versions")) });

/** How many entries of the record one answer has (the server's page). */
const PAGE = 100;

export const useDriveRecord = (enabled: boolean) =>
  useInfiniteQuery({
    queryKey: writesKey,
    queryFn: ({ pageParam }) => call(api.GET("/api/account/drive-writes", { params: { query: pageParam ? { before: pageParam } : {} } })),
    initialPageParam: "",
    getNextPageParam: (last) => (last.length < PAGE ? undefined : last[last.length - 1].id),
    enabled,
  });

/** Everything that shows a drive's files, or what was kept of them, asks again after a change. */
export function refreshDrive(queryClient: QueryClient, vault?: string) {
  const keys: string[][] = [versionsKey, writesKey, ["account", "storage"], ...(vault ? [["tree", vault], ["note"], ["file"], ["links"], ["backlinks"], ["search"]] : [])];
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
}

export function useRefreshDrive() {
  const queryClient = useQueryClient();
  return (vault?: string) => refreshDrive(queryClient, vault);
}

export const setDriveDays = (days: number) => call(api.PUT("/api/account/drive-versions/days", { body: { days } }));
export const deleteDriveVersion = (id: string) => call(api.DELETE("/api/account/drive-versions/{id}", { params: { path: { id } } }));
export const deleteDriveVersions = () => call(api.DELETE("/api/account/drive-versions"));
export const driveVersionUrl = (id: string) => `/api/account/drive-versions/${encodeURIComponent(id)}/content`;

/** Puts a version back where it was, over the file `etag` names or, without one there, as a new file. */
export const restoreDriveVersion = (id: string, etag: string | null) => call(api.POST("/api/account/drive-versions/{id}/restore", { params: { path: { id } }, body: { etag } }));

/** The kept versions of one drive or of all as a ZIP, which needs the password as every export; the record as CSV. */
export const driveVersionsZipUrl = (vault?: string) => `/api/account/drive-versions/export?tz=${encodeURIComponent(browserZone())}${vault ? `&vault=${encodeURIComponent(vault)}` : ""}`;
export const driveRecordUrl = "/api/account/drive-writes/export";

/** The server's own page of a drive, for what Kumbu² leaves to it: Nextcloud's start page, or the address's. */
export function serverPage(address: string | undefined): string | null {
  if (!address || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== "https:") return null;
  const dav = url.pathname.indexOf("/remote.php/");
  return dav < 0 ? `${url.origin}/` : `${url.origin}${url.pathname.slice(0, dav)}/`;
}
