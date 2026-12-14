// SPDX-License-Identifier: AGPL-3.0-or-later
// Reading from the offline copy (offline mode design §3, work package 5). While the app is offline with an unlocked
// copy, the mode (work package 8) sets the source, and the tree, notes, links, embeds and attachments are answered
// from the copy in the shapes the API gives them, so the screens that work offline need no second path of their own.
import type { SealedMirror } from "eidolon-core/store/mirror";
import type { VaultMeta, VaultMirror } from "eidolon-core/store/vault";
import { MirrorLinks } from "eidolon-core/read/links";
import { MirrorSearch, NoSuchTagError } from "eidolon-core/read/search";
import { locate, NotOnDeviceError, readFile, readNote, treeOf, vaultByName } from "eidolon-core/read/tree";
import { HttpError } from "../api/client";
import type { NoteView, TreeFolder, TreeNote, TreeView } from "../api/notes";
import { i18n } from "../i18n/i18n";
import type { LinkView } from "../note/wikiLinks";
import type { SearchView } from "../search/useSearch";
import { zoteroPdfOf } from "../vaults/sourceFolders";
import { useOfflineCopy } from "./copy";

declare module "eidolon-core/store/vault" {
  interface VaultMeta {
    /**
     * The host's: the paths in the vault of its articles, as the server's tree last gave them (external notes design
     * §6). The sync protocol carries content only, so the copy learns which notes are articles here.
     */
    articles?: string[];
    /** The host's: which of `articles` are Zotero items, for their Z and their bar; the rest are Wikipedia's. */
    zotero?: string[];
  }
}

/**
 * The articles the vault's meta keeps. The core keeps the meta to itself and isn't changed for a field of the host's
 * (its sync part is vendored into the Obsidian plugin), so the host reads its own field through it.
 */
const metaOf = (vault: VaultMirror): VaultMeta => (vault as unknown as { meta: VaultMeta }).meta;

/** Each article's source type, by its path in the vault; undefined for her own notes. */
function sourcesOf(vault: VaultMirror): (inVault: string) => string | undefined {
  const articles = new Set(metaOf(vault).articles);
  const zotero = new Set(metaOf(vault).zotero);
  return (inVault) => (!articles.has(inVault) ? undefined : zotero.has(inVault) ? "zotero" : "wikipedia");
}

/** The tree's notes that are articles of the source `type` (any source when undefined), by their paths in the vault. */
function articlePaths(folder: TreeFolder, prefix: string, type?: string): string[] {
  return [
    ...folder.notes.filter((n) => n.source && (type === undefined || n.external === type)).map((n) => n.path.slice(prefix.length)),
    ...folder.folders.flatMap((f) => articlePaths(f, prefix, type)),
  ];
}

/**
 * Keeps which of a held vault's notes are articles, from its tree as the server just gave it: offline, they read but
 * aren't written, moved or trashed (external notes design §6). Called with every tree read online.
 */
export async function keepArticles(vault: string, tree: TreeView): Promise<void> {
  const mirror = useOfflineCopy.getState().mirror;
  if (mirror === null || mirror.locked) return;
  const held = vaultByName(mirror, vault);
  if (held === undefined) return;
  const articles = articlePaths(tree.root, `${tree.root.path}/`).sort();
  const zotero = articlePaths(tree.root, `${tree.root.path}/`, "zotero").sort();
  const same = (a: string[], b: string[] | undefined) => a.length === (b?.length ?? 0) && a.every((p, i) => p === b![i]);
  if (!same(articles, metaOf(held).articles) || !same(zotero, metaOf(held).zotero)) await held.setMeta({ articles, zotero });
}

/**
 * A Zotero item's PDF as the tree lists a file, if the copy holds its entry: the core's tree leaves out the source's
 * folder it lies in, as every folder whose name starts with a dot, so the item's note carries it (Zotero items design §3.3).
 */
function itemPdf(vault: VaultMirror, prefix: string, note: string): TreeNote | undefined {
  const path = zoteroPdfOf(note);
  const entry = vault.entry(path.slice(prefix.length));
  if (entry === undefined || vault.removedHere(path.slice(prefix.length))) return undefined;
  const version = entry.local?.version ?? entry.remote?.version;
  return { name: path.slice(path.lastIndexOf("/") + 1), path, size: entry.local?.size ?? entry.remote?.size ?? 0, kind: "pdf", mediaType: "application/pdf", ...(version !== undefined ? { version } : {}) };
}

/** The tree with its articles marked as the server marks them, and each Zotero item with its PDF. */
function marked(folder: TreeFolder, vault: VaultMirror, sourceOf: (inVault: string) => string | undefined, prefix: string): TreeFolder {
  return {
    ...folder,
    notes: folder.notes.map((n) => {
      const source = sourceOf(n.path.slice(prefix.length));
      const pdf = source === "zotero" ? itemPdf(vault, prefix, n.path) : undefined;
      return source ? { ...n, source: true, external: source, ...(pdf ? { pdf } : {}) } : n;
    }),
    folders: folder.folders.map((f) => marked(f, vault, sourceOf, prefix)),
  };
}

/** Listed in the copy, but its text or bytes haven't come yet: no 404 (it exists), no retry (it won't come offline). */
export const NOT_ON_DEVICE = "not-on-device";

export const isNotOnDevice = (err: unknown): boolean => err instanceof HttpError && err.type === NOT_ON_DEVICE;

function rethrown(err: unknown): never {
  if (err instanceof NotOnDeviceError) throw new HttpError(0, err.message, NOT_ON_DEVICE);
  throw err;
}

export class OfflineSource {
  private readonly links: MirrorLinks;
  private readonly words: MirrorSearch;

  constructor(readonly mirror: SealedMirror) {
    this.links = new MirrorLinks(mirror);
    this.words = new MirrorSearch(mirror);
  }

  /** The vault of a path (`/Work/plan.md`) and the path within it, for the copy's writers too (work package 7). */
  vaultFor(path: string) {
    const found = locate(this.mirror, path);
    return found === undefined ? null : { mirror: found.vault, inVault: found.inVault };
  }

  tree(vault: string): TreeView {
    const held = vaultByName(this.mirror, vault);
    // As the server's 404 for a vault the caller hasn't, in the words of design §3a for one not kept here.
    if (held === undefined) throw new HttpError(404, i18n.t("offline.notKept", { vault }));
    const tree = treeOf(held, vault) as TreeView;
    return { ...tree, root: marked(tree.root, held, sourcesOf(held), `${tree.root.path}/`) };
  }

  async note(path: string): Promise<NoteView> {
    const note = await readNote(this.mirror, path).catch(rethrown);
    if (note === null) throw new HttpError(404, i18n.t("offline.noNote", { path }));
    // The copy keeps no read-only marks (ADR 0147): the server refuses a write they hold, once it is sent. Whether it
    // is an article, the vault's meta keeps from the tree (`keepArticles`).
    const found = locate(this.mirror, path)!;
    const source = sourcesOf(found.vault)(found.inVault);
    return { ...note, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false, source: source !== undefined, external: source ?? null };
  }

  linksOf(path: string, content: string): Promise<LinkView[]> {
    return this.links.of(path, content);
  }

  /** `GET /api/search` by words, whatever the mode: meaning is the server's (§3a). Words only, so no score. */
  async search(q: string, max: number, tag: string | null, archive: boolean): Promise<SearchView> {
    try {
      const hits = await this.words.find(q, { max, tag, archive });
      // The search sheet's notice line offline (design §3a), where the server says when meaning isn't available.
      return { results: hits.map((h) => ({ ...h, score: null })), notIndexed: 0, notice: i18n.t("offline.search") };
    } catch (err) {
      // As the server's 404, so a misspelt tag says so instead of finding nothing.
      if (err instanceof NoSuchTagError) throw new HttpError(404, err.message);
      throw err;
    }
  }

  /** Whether the copy holds the path's text or bytes; null for a path it doesn't list. */
  held(path: string): boolean | null {
    const found = locate(this.mirror, path);
    const entry = found?.vault.entry(found.inVault);
    return entry === undefined ? null : entry.local !== undefined;
  }

  /** An attachment's bytes as a Blob of its media type. */
  async file(path: string, mediaType: string): Promise<Blob> {
    const bytes = await readFile(this.mirror, path).catch(rethrown);
    if (bytes === null) throw new HttpError(404, i18n.t("offline.noFile", { path }));
    return new Blob([bytes], { type: mediaType });
  }
}

let current: OfflineSource | null = null;

/** Offline, an attachment the copy lists without its bytes: its place says "Opens when you're online" (design §3a). */
export const notOnDevice = (path: string): boolean => current?.held(path) === false;

/** What stands where an attachment not on this device would be shown; a live binding, as mode.ts's WIPED. */
export let OPENS_ONLINE = i18n.t("offline.opensOnline");
i18n.on("languageChanged", () => {
  OPENS_ONLINE = i18n.t("offline.opensOnline");
});

/** The copy the app reads from now; null online, or offline without an unlocked copy. */
export const offlineSource = (): OfflineSource | null => current;

/**
 * Set by the mode on entering offline mode with an unlocked copy, cleared on leaving it or locking. The caller asks
 * the queries `tree`, `note`, `links` and `version` again on every switch, so what is shown comes from the right side.
 */
export function setOfflineSource(source: OfflineSource | null): void {
  current = source;
}

/**
 * Keeps each held vault's name as the vault list gives it now (renamed, or a member's alias changed): offline the
 * paths name vaults by it, and a contact carries no names. Called after every contact online.
 */
export async function nameVaults(mirror: SealedMirror, vaults: readonly { id?: string | null; name: string }[]): Promise<void> {
  for (const held of mirror.held()) {
    const listed = vaults.find((v) => v.id === held.id);
    if (listed !== undefined && listed.name !== held.name) await held.setMeta({ name: listed.name });
  }
}
