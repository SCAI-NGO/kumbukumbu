// SPDX-License-Identifier: AGPL-3.0-or-later
import { notifyManager, useMutation, useQuery, useQueryClient, type Query, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useDiscreet } from "../discreet/state";
import { i18n } from "../i18n/i18n";
import { api, call, HttpError, type RefusalCode } from "./client";
import { background } from "./use";
import { addToFirstColumn } from "./board";
import { isNotFound, isVaultBusy } from "./error-text";
import { folderOf, inVault, isAttachment, untitledName, vaultOf, type FileAt, type FileKind } from "./paths";
import { textOrder } from "./textOrder";
import { TOO_COMPLEX, tooComplexAsImage } from "../reader/inlineSvg";
import { copyName, copyText } from "../note/duplicate";
import { folderTemplateOf, newNoteText } from "../note/newFromTemplate";
import { callerZone } from "../calendar/preferences";
import { createOffline, createUntitledOffline, offlineWrites, saveOffline, trashOffline, useKeptWritable } from "../offline/writing";
import type { FlagName } from "../flags/api";
import type { components } from "./schema";
import { keepArticles, offlineSource } from "../offline/source";
import { useOfflineCopy } from "../offline/copy";
import { useOfflineMode } from "../offline/mode";
import { mediaTypeOf } from "eidolon-core/links/formats";

type Gen = components["schemas"];
// The tree's flag and folder times, by hand until the generated schema has them.
/**
 * A note or attachment of the tree; a note carries its flag. `pdf`, the app's own: a Zotero item's PDF, taken from its
 * source folder to be shown under its note (`withoutSourceFolders`).
 */
export type TreeNote = Gen["TreeNote"] & { flag?: FlagName | null; createdAt?: string | null; pdf?: TreeNote };
/** A folder of the tree; `writtenAt` is the newest write anywhere below it, `createdAt` the oldest creation. */
export type TreeFolder = Omit<Gen["TreeFolder"], "folders" | "notes"> & { writtenAt?: string | null; createdAt?: string | null; folders: TreeFolder[]; notes: TreeNote[] };
export type TreeView = Omit<Gen["TreeView"], "root"> & { root: TreeFolder };
export type NoteView = components["schemas"]["NoteView"];
export type EmbeddingProvider = components["schemas"]["EmbeddingProviderView"];

export type VaultView = components["schemas"]["VaultView"];

/** Whether `vault` is marked Not for AI (ADR 0144): by its owner, for everyone, or by the caller, for herself. */
export const isNotForAi = (vault: VaultView | undefined) => !!vault && (vault.notForAi === true || vault.notForAiMine === true);

/** What the caller may do in a vault, in rising order (collab design §3.3): a member's role, or the owner's own vault. */
export type Level = "read" | "write" | "maintain" | "owner";
const levels: readonly Level[] = ["read", "write", "maintain", "owner"];

/**
 * The caller's role in `vault`. An answer without one (an older server) is her own vault unless it can't be written;
 * a vault not in the list (yet) is read: no write action shows before its role is known.
 */
export function roleOf(vault: VaultView | undefined): Level {
  if (!vault) return "read";
  if (levels.includes(vault.level as Level)) return vault.level as Level;
  return vault.canWrite === false ? "read" : "owner";
}

/** Whether a read-only mark holds the vault for the caller (ADR 0147): her own, or its owner's. */
export const vaultMarked = (vault: Pick<VaultView, "readOnlyMine" | "readOnlyOwner"> | undefined) => !!(vault?.readOnlyMine || vault?.readOnlyOwner);

/** A drive (WebDAV drives design §6.1): read live from its server, and read-only in this preview. */
export const isDrive = (vault: Pick<VaultView, "kind"> | undefined) => vault?.kind === "webdav";

/**
 * The caller's level in `vault` for what she may change: her role (`roleOf`), but read while a read-only mark holds the
 * vault (ADR 0147), and in a drive, which Kumbu² 1.1.0 doesn't write to. The owner still manages it, as the role says:
 * its members, its name, the mark itself, a drive's settings.
 */
export function levelOf(vault: VaultView | undefined): Level {
  return vaultMarked(vault) || isDrive(vault) ? "read" : roleOf(vault);
}

export const atLeast = (level: Level, least: Level) => levels.indexOf(level) >= levels.indexOf(least);

/** The vault's structure (`/Work/Board/Board.md`, the board's columns, the property types in `.obsidian/types.json`),
 * which takes `maintain` to change, as the server says. */
export const isStructural = (path: string) => inVault(path) === "Board/Board.md" || inVault(path) === ".obsidian/types.json";

/** Whether the level lets the caller change `path` (a note, or a folder holding the board). */
export const mayChange = (level: Level, path: string) => atLeast(level, isStructural(path) || inVault(path) === "Board" ? "maintain" : "write");

/**
 * The sentence for a refusal's `code` (collab design §3.5, §9.3), in the server's words: the vault is closing, its
 * owner is deactivated, the caller's level is below `write`, or the board's structure wants `maintain`.
 */
export function refusalSentence(code: RefusalCode, vault: string, name = vault): string {
  switch (code) {
    case "protected":
      return i18n.t("api.refusal.protected", { name });
    case "closing":
      return i18n.t("api.refusal.closing", { vault });
    case "owner-inactive":
      return i18n.t("api.refusal.ownerInactive", { vault });
    case "read-only":
      return i18n.t("api.refusal.readOnly", { vault });
    case "structural":
      return i18n.t("api.refusal.structural", { vault });
  }
}

/** Why the caller can't change `path` in `vault`, from the vault list (`refusalSentence`), or null if she can. */
export function refusalOf(vault: VaultView | undefined, path: string): string | null {
  const level = levelOf(vault);
  // A drive's file says it itself, in the reader's own line (`useNoteAccess`), not in a banner about its vault.
  if (mayChange(level, path) || isDrive(vault)) return null;
  const name = vault?.name ?? vaultOf(path);
  if (vaultMarked(vault)) return markSentence({ mine: false, owner: false, vault: vault?.readOnlyMine ? "mine" : "owner" }, name);
  const code: RefusalCode = vault?.closingAt ? "closing" : vault?.ownerInactive ? "owner-inactive" : !atLeast(level, "write") ? "read-only" : "structural";
  return refusalSentence(code, name);
}

/**
 * The read-only marks that hold a file for the caller (ADR 0147): `mine`, her own (the owner's, for the owner);
 * `owner`, for a member, its owner's, which she can't clear; `vault`, its vault's, and whose it is.
 */
export interface FileMarks {
  mine: boolean;
  owner: boolean;
  vault: "mine" | "owner" | null;
}

/** Whether any mark holds the file. */
export const isMarked = (marks: FileMarks) => marks.mine || marks.owner || marks.vault !== null;

/** The marks of a file (a tree entry, or a note as read), within its vault's. */
export function marksOf(vault: VaultView | undefined, file: { readOnlyMine?: boolean | null; readOnlyOwner?: boolean | null } | undefined): FileMarks {
  return { mine: !!file?.readOnlyMine, owner: !!file?.readOnlyOwner, vault: vault?.readOnlyMine ? "mine" : vault?.readOnlyOwner ? "owner" : null };
}

/** Why a marked file or vault can't be changed, saying whose mark it is: hers first, as the one she can clear. */
export function markSentence(marks: FileMarks, vault: string): string {
  if (marks.mine) return i18n.t("api.protection.byYou");
  if (marks.owner) return i18n.t("api.protection.byOwner");
  return i18n.t(marks.vault === "mine" ? "api.protection.vaultByYou" : "api.protection.vaultByOwner", { vault });
}

/** The file at `path` in its vault's tree, if the tree is in and holds it. */
export function entryOf(tree: TreeView | undefined, path: string): TreeNote | undefined {
  return tree && findFolder(tree.root, folderOf(path))?.notes.find((n) => n.path === path);
}

/**
 * The marks that hold the file at `path` for the caller, from the vault list and the vault's tree, and the sentence
 * that says why it can't be changed (null while none holds it).
 */
export function useFileMarks(path: string | null): FileMarks & { sentence: string | null; notForAi: NotForAi } {
  const vaults = useVaults();
  // Only what the tree and the note's read hold already: looking asks the server nothing more.
  // Each takes the marks alone, so a save or a tree read again renders nothing here unless they changed.
  const own = ({ readOnlyMine, readOnlyOwner, notForAiMine, notForAiOwner }: MarkFields) => ({ readOnlyMine, readOnlyOwner, notForAiMine, notForAiOwner });
  const inTree = useQuery({ ...treeQuery(path ? vaultOf(path) : null), enabled: false, select: (tree: TreeView) => {
      const entry = path ? entryOf(tree, path) : undefined;
      return entry && own(entry);
    },
  }).data;
  const read = useQuery({ queryKey: ["note", path], queryFn: () => readNote(path!), enabled: false, select: own }).data;
  const vault = path ? vaults.data?.find((v) => v.name === vaultOf(path)) : undefined;
  const marks = marksOf(vault, read ?? inTree);
  return { ...marks, sentence: path && isMarked(marks) ? markSentence(marks, vaultOf(path)) : null, notForAi: notForAiOf(read ?? inTree) };
}

/** An external note's source type (`wikipedia`, `zotero`); null for any other note. A server before Zotero said only that a source wrote it: Wikipedia then. */
export const sourceTypeOf = (note: { source?: boolean | null; external?: string | null } | undefined): string | null | undefined =>
  note === undefined ? undefined : note.source ? (note.external ?? "wikipedia") : null;

/**
 * Which source wrote the note (mount vaults design §3.3, Zotero items design §7.2), null for her own: an external note
 * isn't edited here, and is marked. From what the note's read and the tree hold already, asking nothing more, as `useFileMarks`.
 */
export function useSourceType(path: string | null): string | null {
  const inTree = useQuery({ ...treeQuery(path ? vaultOf(path) : null), enabled: false, select: (tree: TreeView) => (path ? sourceTypeOf(entryOf(tree, path)) : undefined) }).data;
  const read = useQuery({ queryKey: ["note", path], queryFn: () => readNote(path!), enabled: false, select: (note: NoteView) => sourceTypeOf(note) }).data;
  return read || inTree || null;
}

/** Whether the note is an external note its source wrote: not edited here, and marked. */
export const useIsArticle = (path: string | null): boolean => useSourceType(path) !== null;

type MarkFields = { readOnlyMine?: boolean | null; readOnlyOwner?: boolean | null; notForAiMine?: boolean | null; notForAiOwner?: boolean | null };

/**
 * A file's Not for AI marks (ADR 0148): `mine`, the caller's own, which hides it from her agents; `owner`, for a member,
 * its owner's, which hides it from every agent and which she can't clear.
 */
export interface NotForAi {
  mine: boolean;
  owner: boolean;
}

/** The Not for AI marks of a file, a tree entry or a note as read. */
export const notForAiOf = (file: MarkFields | undefined): NotForAi => ({ mine: !!file?.notForAiMine, owner: !!file?.notForAiOwner });

/**
 * What the Not for AI switch says about a file's marks: whose they are and whom they hide it from, or what the mark
 * does. The owner's own mark hides it from every agent, a member's from hers alone.
 */
export function notForAiSentence(marks: NotForAi, vault: Pick<VaultView, "owner"> | undefined): string {
  if (marks.mine) return i18n.t(vault?.owner == null ? "api.protection.notForAi.byYouAll" : "api.protection.notForAi.byYou");
  return i18n.t(marks.owner ? "api.protection.notForAi.byOwner" : "api.protection.notForAi.hint");
}

/**
 * Sets or clears the caller's own read-only mark on a vault (`/Work`) or a file (`/Work/plan.md`) (ADR 0147): the
 * vault list, the tree and the note read again, so every write action follows.
 */
export function useSetReadOnly() {
  return useSetMark<{ path: string; readOnly: boolean }>();
}

/**
 * Sets or clears the caller's own Not for AI mark on a note or attachment (ADR 0148): agents then neither see nor change
 * it; the tree and the note read again.
 */
export function useSetNotForAi() {
  return useSetMark<{ path: string; notForAi: boolean }>();
}

function useSetMark<Body extends { path: string; readOnly?: boolean; notForAi?: boolean }>() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Body) => call(api.PUT("/api/protection", { body })),
    onSettled: (_view, _error, { path }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vaults"] }),
        queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] }),
        queryClient.invalidateQueries({ queryKey: ["note", path] }),
      ]),
  });
}

/** Whether people other than the caller can write into `vault`: her own vault that she shares, or one shared with her that isn't read-only for everyone. */
export const othersWrite = (vault: VaultView) => (vault.owner == null ? vault.shared : !vault.closingAt && !vault.ownerInactive);

/** Her own vault that nobody else reaches. */
export const isPrivate = (vault: VaultView) => vault.owner == null && !vault.shared;

/**
 * The caller's level in the vault named `vault`, from the vault list. Offline before the list was read (a reload), a
 * vault kept here takes what the copy knows: `write` where it may write, else `read`; never more, so the board's
 * structure and the owner's actions wait for the list. A list read without the vault (removed, or discreet and hidden)
 * gives nothing more. Offline, a copy that may not write the vault (a read-only member's) holds it at `read` whatever
 * the list read before said: what is done to it waits for a connection.
 */
export function useLevel(vault: string | null): Level {
  const vaults = useVaults();
  const kept = useKeptWritable(vault);
  if (kept === false) return "read";
  if (vaults.data === undefined && kept !== null) return kept ? "write" : "read";
  return levelOf(vaults.data?.find((v) => v.name === vault));
}

/**
 * Whether the caller may change `path` (a file, or with `vaultWide` anything in its vault, as an upload into it), from
 * the vault list. While the list is unknown (or couldn't be read) the controls stay: the server refuses below the level
 * either way, and they would flash out of sight on every page otherwise.
 */
export function useMayChange(path: string, vaultWide = false) {
  const vaults = useVaults();
  if (!vaults.data) return true;
  const level = levelOf(vaults.data.find((v) => v.name === vaultOf(path)));
  return vaultWide ? atLeast(level, "write") : mayChange(level, path);
}

/**
 * Who shares `vault` with the caller, as she is shown it: the owner's display name (free text, quoted by the server)
 * with her username beside it, which tells two owners of one display name apart.
 */
export const ownerLabel = (vault: Pick<VaultView, "owner" | "ownerUsername">) =>
  vault.ownerUsername ? `${vault.owner ?? ""} (${vault.ownerUsername})` : (vault.owner ?? "");

/** What the server names an owner whose account is gone (a closing vault): no display name is left to show. */
export const goneOwner = "the owner";

/** The owner as a sentence begins with her: her quoted display name, or "The owner" once her account is gone. */
export const ownerAtStart = (vault: Pick<VaultView, "owner">) => (vault.owner === goneOwner ? i18n.t("api.owner.gone") : (vault.owner ?? ""));

/**
 * A vault's kind as the vault lists mark it (vault kinds design, ADR 0174): one shared with her, a drive (WebDAV drives
 * design §10), or her own that others reach too. Her own vault, the norm, has none; nor has one the offline copy holds,
 * which doesn't know.
 */
export type VaultMark = "sharedWithMe" | "drive" | "sharedByMe";

/** Whether its owner marked the vault adult (ADR 0186); a vault only a copy on this device holds says nothing. */
export const isAdult = (vault: ShownVault) => !vault.fromCopy && vault.adult === true;

export function vaultMark(vault: ShownVault): VaultMark | null {
  if (vault.fromCopy) return null;
  if (vault.owner != null) return "sharedWithMe";
  if (vault.kind === "webdav") return "drive";
  return vault.shared ? "sharedByMe" : null;
}

/**
 * The caller's own vaults, her drives (a WebDAV server's), and those shared with her grouped by owner: by the owner's
 * username, never by her display name, which anyone may choose; in text order of what is shown.
 */
export function groupVaults(vaults: VaultView[]) {
  const own = vaults.filter((v) => v.owner == null && v.kind !== "webdav");
  const drives = vaults.filter((v) => v.owner == null && v.kind === "webdav");
  const byOwner = new Map<string, VaultView[]>();
  for (const v of vaults) {
    if (v.owner == null) continue;
    const key = v.ownerUsername ?? `display:${v.owner}`;
    byOwner.set(key, [...(byOwner.get(key) ?? []), v]);
  }
  const shared = [...byOwner]
    .map(([key, list]) => ({ key, owner: ownerLabel(list[0]), vaults: list }))
    .sort((a, b) => textOrder(a.owner, b.owner));
  return { own, drives, shared };
}

/** `{ vault, path }` of the `/api/…/{vault}/{path}` endpoints for a note path (`/Work/plan.md`). */
const params = (path: string) => ({ path: { vault: vaultOf(path), path: inVault(path) } });

/** The list without discreet vaults, which a server whose clock is a little behind may still send after the end. */
const withoutDiscreet = (vaults: VaultView[]) => (vaults.some((v) => v.discreet) ? vaults.filter((v) => !v.discreet) : vaults);

/** The vault list as the server sends it, discreet vaults and all: for a reader that needs to know which they are. */
export const vaultsQuery = { queryKey: ["vaults"], queryFn: () => call(api.GET("/api/vaults")) };

/**
 * The vaults; while one is being re-encrypted, asked again every few seconds, so that it shows as done by itself. While
 * this tab doesn't show the discreet vaults, none is listed, whatever the answer. `passive` only reads the list the
 * app's other readers bring in, and never asks for it: for a hook used once per embed or sheet.
 */
export const useVaults = ({ passive = false }: { passive?: boolean } = {}) => {
  const revealed = useDiscreet((s) => s.revealed);
  return useQuery({
    ...vaultsQuery,
    select: revealed ? undefined : withoutDiscreet,
    enabled: !passive,
    // Read again while a vault is re-encrypted, or embedded anew after a switch of its model, to show how far it is.
    refetchInterval: (query) => (passive ? false : query.state.data?.some((v) => v.pending) ? 5000 : query.state.data?.some((v) => Number(v.queued ?? 0) > 0 && v.indexingHeld !== "budget") ? 10000 : query.state.data?.some((v) => v.indexingHeld === "budget") ? 60000 : false),
  });
};

/**
 * A vault as the screens that list the vaults show it: the server's, or one the copy on this device holds (`fromCopy`),
 * which knows its name and whether it may write, nothing the server alone knows (owner, members, counts, embeddings).
 */
export type ShownVault =
  | (VaultView & { fromCopy?: undefined })
  | { id: string; name: string; level: "write" | "read"; canWrite: boolean; discreet: false; pending: false; fromCopy: true };

/**
 * The vault list for the screens that list the vaults (the phone's overview, the switcher). Offline before the list
 * was read (an offline start), the vaults the unlocked copy holds, by the name the list last gave them; one it never
 * learnt the name of is left out, as offline paths can't name it either. Derived, never written into the list's cache:
 * the discreet vaults' names follow that cache, and an answer made up there would forget hidden ones.
 */
export function useShownVaults(): UseQueryResult<ShownVault[]> | { data: ShownVault[]; isPending: false; isError: false; error: null } {
  const vaults = useVaults();
  const offline = useOfflineMode((s) => s.offline);
  const mirror = useOfflineCopy((s) => s.mirror);
  const held = useMemo(
    () =>
      offline && mirror !== null && !mirror.locked
        ? mirror
            .held()
            .flatMap((v): ShownVault[] =>
              v.name === undefined ? [] : [{ id: v.id, name: v.name, level: v.canWrite ? "write" : "read", canWrite: v.canWrite, discreet: false, pending: false, fromCopy: true }],
            )
            .sort((a, b) => textOrder(a.name, b.name))
        : null,
    [offline, mirror],
  );
  if (vaults.data !== undefined || held === null) return vaults;
  return { data: held, isPending: false, isError: false, error: null };
}

/** The provider of the person's own TensorX key (BYOK). */
export const byokProvider = "tensorx-byok";

/** Semantic search as the admin's page offers it to her: the labels of the connections whose server key embeds her vaults, whether she may bring a TensorX key, and the tokens the server's keys spent on her vaults this month (never a budget). */
export type EmbeddingsPage = { server: string[]; own: boolean; used: number };
/** `page`: null (or absent) while `.env` sets semantic search up, and then the screen is today's. */
export type ByokView = components["schemas"]["ByokView"] & { page?: EmbeddingsPage | null };

/** Her own TensorX key: whether the server offers one, whether she saved one, and its last four characters. */
export const useByok = () =>
  useQuery({
    queryKey: ["byok"],
    // `schema.d.ts` lacks `page`; it is typed by hand above.
    queryFn: async () => (await call(api.GET("/api/account/embeddings-key"))) as ByokView,
    staleTime: 60_000,
  });

/**
 * Whether External has a Semantic search tab: her own key is offered, or the admin's page has the server's key embed her
 * vaults (providers admin design §8), or a key is saved that the page no longer offers, which she can always remove.
 */
export const offersSemanticSearch = (view: ByokView | undefined) =>
  !!view && (view.offered || (view.page != null && (view.page.server.length > 0 || view.keySaved)));

/** The server's embedding providers, the internal model first. */
export const useEmbeddingProviders = () =>
  useQuery({ queryKey: ["embeddings"], queryFn: () => call(api.GET("/api/embeddings")), staleTime: 60_000 });

/** Asked again every few seconds while the vault is being re-encrypted: its "try again in a moment" comes true by itself. */
const whileBusy = (query: { state: { error: unknown } }) => (isVaultBusy(query.state.error) ? 3000 : false);

/** A vault's tree, for `useTree` and for reading the trees of several vaults at once (`useQueries`). */
export const treeQuery = (vault: string | null) => ({
  queryKey: ["tree", vault],
  queryFn: (): Promise<TreeView> => {
    const offline = offlineSource();
    if (offline) return Promise.resolve().then(() => offline.tree(vault!));
    // Which of its notes are articles, the copy keeps for offline (external notes design §6).
    return call(api.GET("/api/vaults/{vault}/tree", { params: { path: { vault: vault! } } })).then((tree) => {
      void keepArticles(vault!, tree).catch(() => {});
      return tree;
    });
  },
  enabled: vault !== null,
  refetchInterval: whileBusy,
});

export const useTree = (vault: string | null) => useQuery(treeQuery(vault));

/** What a tree entry is: an image, PDF, text file or any other file the vault keeps, or a note. */
export const fileKindOfEntry = (entry: Pick<TreeFolder["notes"][number], "kind">): FileKind =>
  entry.kind === "image" || entry.kind === "pdf" || entry.kind === "text" || entry.kind === "file" ? entry.kind : "note";

/** The folder at `path` (`/Work/projects`) in a vault's tree, if it is there. */
export function findFolder(root: TreeFolder, path: string): TreeFolder | undefined {
  if (root.path === path) return root;
  return root.folders.map((f) => (path.startsWith(`${f.path}/`) || path === f.path ? findFolder(f, path) : undefined)).find(Boolean);
}

/** Whether `folder` or a folder in it holds a Wikipedia article (the tree's W mark says the same). */
export const hasArticle = (folder: TreeFolder): boolean => folder.notes.some((n) => sourceTypeOf(n) === "wikipedia") || folder.folders.some(hasArticle);

/** An empty note at `path`; one that is there already (its link was stale) is simply opened. */
async function createEmpty(path: string) {
  if (offlineWrites()) return createOffline(path, "").catch((e: unknown) => (e instanceof HttpError && e.status === 409 ? path : Promise.reject(e)));
  const { error, response } = await api.PUT("/api/notes/{vault}/{path}", { params: params(path), body: { content: "" } });
  if (!response.ok && response.status !== 409) await call(Promise.resolve({ error, response }));
  return path;
}

/** Where a new note goes (`/Work/projects`), and the template it starts from (ADR 0122) other than the folder's own. */
export type NewNote = string | { folder: string; template: string };

/**
 * Creates the first free `Untitled` note in a folder (`/Work/projects`) and answers its path: started from the
 * template chosen, else from the folder's default template (`_template.md` in it), else as a heading alone. Offline,
 * as a heading alone: the template may not be on this device.
 */
export function useCreateUntitled() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (target: NewNote) => {
      const folder = typeof target === "string" ? target : target.folder;
      if (offlineWrites()) return createUntitledOffline(folder);
      const [vault, ...rest] = folder.split("/").slice(1);
      const tree = await queryClient.ensureQueryData({
        queryKey: ["tree", vault],
        queryFn: () => call(api.GET("/api/vaults/{vault}/tree", { params: { path: { vault } } })),
      });
      const at = findFolder(tree.root, folder);
      const name = untitledName(at?.notes.map((n) => n.name) ?? []);
      // In the board's folder a note is a card: one made as a plain note would only be a problem on the board.
      if (folder === `/${vault}/Board` && at?.notes.some((n) => n.name === "Board.md")) return addToFirstColumn(queryClient, vault, name.slice(0, -".md".length));
      const path = [...rest, name].join("/");
      const template = typeof target === "string" ? folderTemplateOf(tree.root, folder) : target.template;
      // Typing the title comes first; the heading then names the note (note/nameFromHeading.ts).
      const content = template ? newNoteText((await readNote(template)).content, { now: new Date(), zone: await callerZone(queryClient), language: i18n.language }) : "# ";
      const note = await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault, path } }, body: { content } }));
      return note.path;
    },
    onSettled: (_, __, target) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", (typeof target === "string" ? target : target.folder).split("/")[1]] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    },
  });
}

/** Creates an empty note at `path` (a missing link's target) and answers its path. */
export function useCreateNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createEmpty,
    onSettled: (_, __, path) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
      // Links to it that were "not found" lead somewhere now.
      void queryClient.invalidateQueries({ queryKey: ["links"] });
    },
  });
}

/**
 * Copies the note beside it as the server has it, without the keys a copy doesn't take, and answers the copy's path:
 * "Copy of plan.md", or the next number while that name is taken, up to 99.
 */
export function useDuplicateNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (path: string) => {
      const content = copyText((await call(api.GET("/api/notes/{vault}/{path}", { params: params(path) }))).content);
      for (let n = 1; ; n++) {
        try {
          return (await call(api.PUT("/api/notes/{vault}/{path}", { params: params(copyName(path, n)), body: { content } }))).path;
        } catch (e) {
          // Without a version the write only creates: a 409 is a note of that name.
          if (!(e instanceof HttpError && e.status === 409)) throw e;
          if (n === 99) throw new HttpError(409, i18n.t("api.duplicate.tooMany", { name: path.slice(path.lastIndexOf("/") + 1) }));
        }
      }
    },
    onSettled: (_, __, path) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
      void queryClient.invalidateQueries({ queryKey: ["links"] });
    },
  });
}

/** The note as `useNote` reads it: from the copy on this device when offline, else from the server. */
export const readNote = (path: string) => offlineSource()?.note(path) ?? call(api.GET("/api/notes/{vault}/{path}", { params: params(path) }));

/**
 * The note as the server has it. Not read again by itself when the page comes back into view or online: that would
 * replace the text under the reader's eye. A change made elsewhere is shown instead (`useChangedElsewhere`), and
 * taken when the user says so. `refetchOnMount: false` for a view next to the note (its history), which must not
 * read it again either. `cached` for a reader of another note (link completion): a note in the cache is taken as
 * it is, never read again, so the view that shows it keeps its text. A null path reads nothing.
 */
export const useNote = (path: string | null, { refetchOnMount = true, cached = false }: { refetchOnMount?: boolean; cached?: boolean } = {}) =>
  useQuery({
    queryKey: ["note", path],
    queryFn: () => readNote(path!),
    enabled: path !== null,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: refetchOnMount && !cached,
    staleTime: cached ? Infinity : 0,
    refetchInterval: whileBusy,
  });

/** Whether the note's read (`useNote`, the note view's) answered 404. Only looks: asks nothing of the server itself. */
export function useNoteMissing(path: string | null): boolean {
  const queryClient = useQueryClient();
  // Batched as `useIsFetching` does: the cache changes while another component renders.
  const subscribe = useCallback((changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [queryClient]);
  return useSyncExternalStore(subscribe, () => path !== null && isNotFound(queryClient.getQueryState(["note", path])?.error));
}

/** Whether the note's read (`useNote`) has brought the note, and no 404 since. Only looks, as `useNoteMissing`. */
export function useNoteLoaded(path: string | null): boolean {
  const queryClient = useQueryClient();
  const subscribe = useCallback((changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [queryClient]);
  return useSyncExternalStore(subscribe, () => {
    const state = path === null ? undefined : queryClient.getQueryState(["note", path]);
    return state?.data !== undefined && !isNotFound(state.error);
  });
}

/** The note's text as its read (`useNote`) last brought it, if it has. Only looks, as `useNoteMissing`. */
export function useNoteText(path: string | null): string | undefined {
  const queryClient = useQueryClient();
  const subscribe = useCallback((changed: () => void) => queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [queryClient]);
  return useSyncExternalStore(subscribe, () => (path === null ? undefined : queryClient.getQueryData<NoteView>(["note", path])?.content));
}

/** The note's links as the server resolves them; asked again for every version, as its text decides them. */
export const useLinks = (path: string, version: string | undefined) =>
  useQuery({
    queryKey: ["links", path, version],
    queryFn: () => {
      // Offline, the text the links are of is the copy's, which the note's read brought in (the same version).
      const offline = offlineSource();
      return offline ? offline.note(path).then((note) => offline.linksOf(path, note.content)) : call(api.GET("/api/links/{vault}/{path}", { params: params(path) }));
    },
    enabled: version !== undefined,
    placeholderData: (previous) => previous,
  });

export const useBacklinks = (path: string) =>
  useQuery({ queryKey: ["backlinks", path], queryFn: () => call(api.GET("/api/backlinks/{vault}/{path}", { params: params(path) })) });

/** Where the note or file once at `path` is now (links across vaults design §4); null for nowhere the caller can see. */
export const useMoved = (path: string) =>
  useQuery({ queryKey: ["moved", path], queryFn: () => call(api.GET("/api/moved/{vault}/{path}", { params: params(path) })), staleTime: 0, gcTime: 0, retry: false });

/** Lines elsewhere that name this note without linking it; asked only while `enabled` (the section is open). */
export const useMentions = (path: string, enabled: boolean) =>
  useQuery({ queryKey: ["mentions", path], queryFn: () => call(api.GET("/api/mentions/{vault}/{path}", { params: params(path) })), enabled });

/** The notes of `vault` that stand for the cited work `key` (ADR 0133); asked only while `enabled` (the chip's menu is open). */
export const useCitationNotes = (vault: string | null, key: string, enabled: boolean) =>
  useQuery({
    queryKey: ["citations", vault, key],
    queryFn: () => call(api.GET("/api/citations/{vault}", { params: { path: { vault: vault! }, query: { key } } })),
    enabled: enabled && vault !== null,
  });

/** Notes last written by one of the user's keys since `since` (session only): the agent banner. Not asked without a time. */
export const useChanges = (since: string | null) =>
  useQuery({
    queryKey: ["changes", since],
    queryFn: () => call(api.GET("/api/changes", { params: { query: { since: since! } } })),
    enabled: since !== null,
  });

export type HistoryEntry = components["schemas"]["HistoryEntryView"];

/** The note's versions, newest first; asked only while `enabled`. */
export const useHistory = (path: string, enabled: boolean) =>
  useQuery({ queryKey: ["history", path], queryFn: () => call(api.GET("/api/history/{vault}/{path}", { params: params(path) })), enabled });

/** One version of the note by its token (`?version=`); a version's text never changes, so it is kept as it is. */
export const useNoteVersion = (path: string, version: string | null) =>
  useQuery({
    queryKey: ["note", path, "version", version],
    queryFn: () => call(api.GET("/api/notes/{vault}/{path}", { params: { ...params(path), query: { version: version! } } })),
    enabled: version !== null,
    staleTime: Infinity,
  });

/** Browsers refuse keepalive requests above 64 KiB (counted over all of them in flight); this leaves room. */
const KEEPALIVE_LIMIT = 60_000;

export type SaveResult = { saved: NoteView } | { conflict: { content: string; version: string } };

/**
 * Writes the note on top of `version`. A 409 is an answer, not a failure: the note changed elsewhere, and its
 * current text and version come back so the view can show them instead of overwriting them. `keepalive` (the page
 * is going away) is honoured up to the browsers' limit; a larger note goes as a normal request and may not arrive.
 */
export function useSaveNote(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // Known to the change bar: while a save is under way, the version it brings is no change made elsewhere.
    mutationKey: ["save", path],
    // A save sends the text it was started with. Held while the browser is offline (react-query's default), it would
    // be sent later with that old text (after a reveal has ended even, as the one late save allowed), and every later
    // save would wait behind it. Failing at once, the editor keeps the text and saves the latest when it can.
    networkMode: "always",
    mutationFn: async ({ content, version, keepalive = false, background: own = false }: { content: string; version: string; keepalive?: boolean; background?: boolean }): Promise<SaveResult> => {
      // Offline, into the copy on this device: the engine uploads it once online (offline/writing.ts).
      if (offlineWrites()) {
        const answer = await saveOffline(path, content, version);
        if ("conflict" in answer) return answer;
        const note = queryClient.getQueryData<NoteView>(["note", path]);
        return { saved: { ...(note ?? ({ path } as NoteView)), content, version: answer.saved.version } };
      }
      const body = { content, version };
      const small = new TextEncoder().encode(JSON.stringify(body)).length <= KEEPALIVE_LIMIT;
      // A save the editor sends again by itself (`own`) is the app's own write.
      const { data, error, response } = await api.PUT("/api/notes/{vault}/{path}", { params: params(path), body, keepalive: keepalive && small, ...(own ? { headers: background } : {}) });
      if (response.status === 409 && error && "current" in error) return { conflict: error.current };
      return { saved: await call(Promise.resolve({ data, error, response })) };
    },
    onSuccess: (result) => {
      const now = "saved" in result ? result.saved : result.conflict;
      queryClient.setQueryData<NoteView>(["note", path], (old) => old && { ...old, ...now });
      // The banner counts the last write; after the user's own it no longer applies.
      if ("saved" in result) {
        void queryClient.invalidateQueries({ queryKey: ["changes"] });
        void queryClient.invalidateQueries({ queryKey: ["history", path] });
        // The tree carries each note's last change and its flag, which any edit may change.
        void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
      }
    },
  });
}

export type MoveResult = components["schemas"]["MovedView"];

/**
 * Moves (or renames) a note, or a folder with every note below it (`from` ending in `/`), within its vault. The
 * server rewrites the links the move would break, in one batch with the move, and says so in `message`.
 */
export async function moveNote(queryClient: QueryClient, from: string, to: string, { exact = false, signal }: { exact?: boolean; signal?: AbortSignal } = {}): Promise<MoveResult> {
  const result = await call(api.POST("/api/move", { body: { from, to, keepLinks: false, exact }, signal }));
  const gone = (key: readonly unknown[]) => typeof key[1] === "string" && (from.endsWith("/") ? key[1].startsWith(from) : key[1] === from);
  const old = (q: Query) => ["note", "links", "backlinks", "history", "version", "publication"].includes(q.queryKey[0] as string) && gone(q.queryKey);
  // The old path's views stay mounted until the caller has moved on: asked again, or removed under them (which builds
  // the query anew and fetches it), they would ask the server for a note that is no longer there.
  void queryClient.cancelQueries({ predicate: old });
  dropWhenUnwatched(queryClient, old);
  // Rewritten links changed other notes' text: every note, link and backlink is asked again.
  // Marks and publications move with their notes and folders.
  for (const key of ["tree", "vaults", "note", "links", "backlinks", "changes", "search", "publications", "publication"])
    void queryClient.invalidateQueries({ queryKey: [key], predicate: (q) => !old(q) });
  return result;
}

/** Removes the matching queries once nothing watches them: a new note at the old path later mustn't show the old one. */
function dropWhenUnwatched(queryClient: QueryClient, which: (q: Query) => boolean) {
  const cache = queryClient.getQueryCache();
  const watched = new Set<Query>();
  for (const q of cache.findAll({ predicate: which })) {
    if (q.getObserversCount()) watched.add(q);
    else cache.remove(q);
  }
  if (!watched.size) return;
  const stop = cache.subscribe((event) => {
    if (!watched.has(event.query)) return;
    if (event.type === "removed") watched.delete(event.query);
    else if (event.type === "observerRemoved" && !event.query.getObserversCount()) {
      watched.delete(event.query);
      cache.remove(event.query);
    }
    if (!watched.size) stop();
  });
}

export function useMove() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: ({ from, to, exact }: { from: string; to: string; exact?: boolean }) => moveNote(queryClient, from, to, { exact }) });
}

/**
 * Pastes a copy of a note, file or folder (`from`, a folder ending in "/") into `folder`, in its vault or another
 * (ADR 0103): under its own name, or "Copy of …" where that is taken. Into another vault the server brings the files
 * its notes embed along. Answers the copy's path.
 */
export function usePaste() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ from, folder }: { from: string; folder: string }) => (await call(api.POST("/api/copy", { body: { from, to: `${folder}/`, freeName: true } }))).path!,
    onSettled: () => {
      for (const key of ["tree", "vaults", "links", "backlinks", "changes"]) void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}

/**
 * Deletes a note and answers where to go: the next note of its folder (else the one before), or null for none.
 * The neighbour is looked up first, while the tree still has the note.
 */
export function useDeleteNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (path: string) => {
      if (offlineWrites()) return trashOffline(path);
      const vault = vaultOf(path);
      const tree = await queryClient.ensureQueryData({
        queryKey: ["tree", vault],
        queryFn: () => call(api.GET("/api/vaults/{vault}/tree", { params: { path: { vault } } })),
      });
      // The tree's `notes` hold the folder's attachments too; the way on is to a note.
      const siblings = findFolder(tree.root, folderOf(path))?.notes.filter((n) => n.path === path || !isAttachment(n.path)).map((n) => n.path) ?? [];
      const at = siblings.indexOf(path);
      const next = siblings[at + 1] ?? (at > 0 ? siblings[at - 1] : undefined) ?? null;
      await call(api.DELETE("/api/notes/{vault}/{path}", { params: params(path) }));
      return next;
    },
    onSuccess: (_, path) => {
      for (const key of ["note", "links", "backlinks", "history"]) queryClient.removeQueries({ queryKey: [key, path] });
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
      // Links to it lead nowhere now, and it no longer links to anything.
      void queryClient.invalidateQueries({ queryKey: ["links"] });
      void queryClient.invalidateQueries({ queryKey: ["backlinks"] });
      void queryClient.invalidateQueries({ queryKey: ["changes"] });
      // Its publication is withdrawn: the publications and the marks are asked again.
      for (const key of ["publications", "publication"]) void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}

/**
 * An attachment's bytes (`path` within `vault`) at `at`: today's, an earlier version's or a checkpoint's; with the
 * session (the server serves files to signed-in users and API keys only, so never by a plain URL).
 */
export function fetchFile(vault: string, path: string, at: FileAt, parseAs: "blob" | "arrayBuffer", signal: AbortSignal): Promise<FileAnswer> {
  // Offline, today's bytes come from the copy; an earlier version or a checkpoint needs a connection (design §3).
  const offline = offlineSource();
  if (offline) return fromCopy(offline, `/${vault}/${path}`, at, parseAs);
  return at.checkpoint
    ? api.GET("/api/vaults/{vault}/checkpoints/{name}/files/{path}", { params: { path: { vault, name: at.checkpoint, path } }, parseAs, signal })
    : api.GET("/api/files/{vault}/{path}", { params: { path: { vault, path }, query: at.version ? { version: at.version } : {} }, parseAs, signal });
}

/** An attachment's bytes, as `parseAs` asked for them, when the response is ok. */
export interface FileAnswer { data?: Blob | ArrayBuffer; response: Response }

/** `fetchFile`'s answer from the copy, in the shape of the API client's: a 404 for what the copy can't give. */
async function fromCopy(offline: NonNullable<ReturnType<typeof offlineSource>>, path: string, at: FileAt, parseAs: "blob" | "arrayBuffer"): Promise<FileAnswer> {
  const failed = { response: new Response(null, { status: 404 }) };
  if (at.version || at.checkpoint) return failed;
  try {
    const blob = await offline.file(path, mediaTypeOf(path));
    return { data: parseAs === "blob" ? blob : await blob.arrayBuffer(), response: new Response(null, { status: 200 }) };
  } catch {
    return failed;
  }
}

/**
 * An attachment's bytes (`path` within `vault`, at `version` if given, or as `checkpoint` held it) as an object URL
 * for an `img` or pdf.js. Undefined while they load, null if they can't be read, `TOO_COMPLEX` for an SVG an `img`
 * would never finish drawing (`tooComplexAsImage`), which the caller shows a notice for instead; the URL is revoked when the
 * component unmounts or asks for another file. With `turn`, the fetch waits for one and ends it once the bytes are in
 * (the thumbnails' limit on fetches at once).
 */
export function useAttachmentUrl(
  vault: string,
  path: string,
  version?: string,
  checkpoint?: string,
  turn?: (signal: AbortSignal) => Promise<() => void>,
): string | null | undefined {
  const key = `${vault}\n${path}\n${version ?? ""}\n${checkpoint ?? ""}`;
  // Kept with the file it was made for, and dropped when its fetch ends: after a change of file (also back to one
  // shown before) the old URL, revoked by then, is never answered.
  const [made, setMade] = useState<{ key: string; url: string | null }>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    let endTurn: (() => void) | undefined;
    (turn ? turn(controller.signal) : Promise.resolve(() => {}))
      .then((end) => {
        endTurn = end;
        return fetchFile(vault, path, { version, checkpoint }, "blob", controller.signal);
      })
      .then(async ({ data, response }) => {
        if (controller.signal.aborted) return;
        if (!response.ok || !data) return setMade({ key, url: null });
        const blob = data as Blob;
        // An SVG an <img> would expand for good is never handed to one (L10-13).
        if ((/\.svg$/i.test(path) || blob.type.startsWith("image/svg+xml")) && tooComplexAsImage(await blob.text())) {
          return !controller.signal.aborted && setMade({ key, url: TOO_COMPLEX });
        }
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setMade({ key, url });
      })
      // The network failed: no URL. Aborted: another file, or none, is wanted now.
      .catch(() => !controller.signal.aborted && setMade({ key, url: null }))
      .finally(() => endTurn?.());
    return () => {
      controller.abort();
      endTurn?.();
      if (url) URL.revokeObjectURL(url);
      setMade(undefined);
    };
  }, [key, vault, path, version, checkpoint, turn]);
  return made?.key === key ? made.url : undefined;
}

/** An attachment's bytes as they are today, for a file read rather than shown (an SVG drawn inline): undefined while they load, null if they can't be read. */
export function useAttachmentBlob(vault: string, path: string): Blob | null | undefined {
  const key = `${vault}\n${path}`;
  const [read, setRead] = useState<{ key: string; blob: Blob | null }>();
  useEffect(() => {
    const controller = new AbortController();
    fetchFile(vault, path, {}, "blob", controller.signal)
      .then(({ data, response }) => !controller.signal.aborted && setRead({ key, blob: response.ok && data ? (data as Blob) : null }))
      .catch(() => !controller.signal.aborted && setRead({ key, blob: null }));
    return () => controller.abort();
  }, [key, vault, path]);
  return read?.key === key ? read.blob : undefined;
}

/** An attachment as it is, without its bytes (`GET /api/version`): size, dimensions, version and last write. */
export const fileInfoQuery = (path: string) => ({
  queryKey: ["version", path],
  queryFn: () => call(api.GET("/api/version/{vault}/{path}", { params: params(path) })),
});

export const useFileInfo = (path: string, enabled = true) => useQuery({ ...fileInfoQuery(path), enabled });

/**
 * Moves an attachment to the vault's trash, only if it is still at `version` (else a 409: it changed meanwhile).
 * The notes that link to it are told apart by the dialog before; their links lead nowhere afterwards.
 */
export function useDeleteFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ path, version }: { path: string; version: string }) =>
      call(api.DELETE("/api/files/{vault}/{path}", { params: { ...params(path), query: { version } } })),
    onSuccess: (_, { path }) => {
      queryClient.removeQueries({ queryKey: ["version", path] });
      // Its mark, and whatever the publications say of it, are asked again.
      for (const key of ["tree", "vaults", "trash", "links", "backlinks", "activity", "history", "publications", "publication"])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}
