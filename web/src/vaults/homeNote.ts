// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, HttpError } from "../api/client";
import { treeQuery, useTree } from "../api/notes";
import { noteUrl } from "../api/paths";
import { useOffline, useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useShellNavigate } from "../windows/context";
import { linkedNote, notePaths } from "../note/linkCompletion";
import { putFile } from "../upload/putFile";

/**
 * A vault's home note (ADR 0120): the note that opens the vault, the same for every member, set by those who may
 * maintain it. Kept where Obsidian's Homepage plugin keeps it, `.obsidian/plugins/homepage/data.json`, as the plugin's
 * main homepage of the kind File, so a vault has the same home note on both sides.
 */
export const HOME_FILE = ".obsidian/plugins/homepage/data.json";
const MAIN = "Main Homepage";

type Settings = { homepages?: Record<string, Record<string, unknown>> } & Record<string, unknown>;

function parsed(text: string | null): Settings | null {
  if (text === null) return null;
  try {
    const json: unknown = JSON.parse(text);
    return json && typeof json === "object" && !Array.isArray(json) ? (json as Settings) : null;
  } catch {
    return null;
  }
}

/** The note the plugin's main homepage names (`Dashboards/Home.md`, as Obsidian writes it), or null: none, or not a file. */
export function homeValue(text: string | null): string | null {
  const entry = parsed(text)?.homepages?.[MAIN];
  if (!entry || typeof entry !== "object") return null;
  // The plugin fills a missing kind with File.
  if ((entry.kind ?? "File") !== "File" || typeof entry.value !== "string") return null;
  return entry.value.trim() || null;
}

/**
 * The plugin's settings with the main homepage set to the note `value` (its path in the vault, as the plugin writes
 * it), or cleared to the plugin's Nothing (`null`); every other setting kept. The plugin fills what is left out.
 */
export function withHome(text: string | null, value: string | null): string {
  const settings: Settings = parsed(text) ?? { version: 5, homepages: {}, separateMobile: false };
  const homepages = settings.homepages && typeof settings.homepages === "object" ? settings.homepages : {};
  const entry = { ...(homepages[MAIN] ?? {}), value: value ?? "", kind: value === null ? "Nothing" : "File" };
  return `${JSON.stringify({ ...settings, homepages: { ...homepages, [MAIN]: entry } }, null, 2)}\n`;
}

/** The note `value` leads to in the vault, as a link from its root would; null when it is gone. */
export const homePath = (value: string | null, all: string[], vault: string): string | null =>
  value === null ? null : linkedNote(value, all, `/${vault}/`);

/** The plugin's file as it is: its text and version, or none. */
type HomeFile = { text: string | null; version: string | null };

const homeKey = (vault: string | null) => ["home-note", vault];

async function readHome(vault: string, signal: AbortSignal): Promise<HomeFile> {
  const { response, data } = await api.GET("/api/files/{vault}/{path}", { params: { path: { vault, path: HOME_FILE } }, parseAs: "text", signal });
  if (response.status === 404) return { text: null, version: null };
  if (!response.ok) throw new HttpError(response.status, "");
  return { text: data as unknown as string, version: response.headers.get("ETag")?.replace(/^W\//, "").replace(/"/g, "") ?? null };
}

/**
 * The vault's home note: its path (null for none, or one that is gone; undefined while it is read), and the file it
 * is kept in. Not read offline: the copy on this device keeps the vault's notes, not Obsidian's settings.
 */
export function useHomeNote(vault: string | null) {
  const offline = useOffline();
  const file = useQuery({
    queryKey: homeKey(vault),
    enabled: vault !== null && !offline,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => readHome(vault!, signal),
  });
  const value = homeValue(file.data?.text ?? null);
  const tree = useTree(value !== null ? vault : null);
  const path = (() => {
    if (vault === null || offline || file.isError) return null;
    if (!file.data) return undefined;
    if (value === null) return null;
    return tree.data ? homePath(value, notePaths(tree.data.root), vault) : tree.isError ? null : undefined;
  })();
  return { path, file: file.data };
}

/** Sets the vault's home note (`path`, a note of it) or clears it (`null`), over the file as last read. */
export function useSetHomeNote(vault: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (path: string | null) => {
      const now = await queryClient.fetchQuery({ queryKey: homeKey(vault), queryFn: ({ signal }) => readHome(vault, signal), staleTime: 0 });
      const value = path === null ? null : path.split("/").slice(2).join("/");
      const result = await putFile(vault, HOME_FILE, new TextEncoder().encode(withHome(now.text, value)), now.version ?? undefined);
      if (result.kind === "conflict") throw new HttpError(409, "");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: homeKey(vault) }),
  });
}

/**
 * What choosing a vault does besides showing its tree: opens its home note, when it has one that is there. Read as
 * the vault opens, so a vault without one opens as it always did, the note on screen staying.
 */
export function useOpenHome(): (vault: string) => void {
  const queryClient = useQueryClient();
  const navigate = useShellNavigate();
  return (vault) => {
    if (useOfflineMode.getState().offline) return;
    void (async () => {
      const file = await queryClient.fetchQuery({ queryKey: homeKey(vault), queryFn: ({ signal }) => readHome(vault, signal), staleTime: 60_000 });
      const value = homeValue(file.text);
      if (value === null) return;
      const tree = await queryClient.fetchQuery({ ...treeQuery(vault), staleTime: 60_000 });
      const path = homePath(value, notePaths(tree.root), vault);
      // Not after another vault was chosen meanwhile.
      if (path && useEditor.getState().activeVault === vault) navigate(noteUrl(path));
    })().catch(() => {
      // Unread, the vault opens as it did before it had a home note.
    });
  };
}
