// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TreeFolder } from "../api/notes";

/** The folders a source keeps its attachments in, beside the notes it writes (`.wikipedia`, `.zotero`). */
const sourceFolders = new Set([".wikipedia", ".zotero"]);

/**
 * Whether `path` (`/Vault/…`) lies in a source's folder: a segment after the vault is `.wikipedia` or `.zotero`.
 * The pictures of an article are shown in it, so the tree and the gallery leave them out.
 */
export const isSourceFolderPath = (path: string): boolean => path.split("/").slice(2).some((segment) => sourceFolders.has(segment));

/** The tree without its source folders; the tree itself where it holds none, so memoised readers stay put. */
export function withoutSourceFolders(folder: TreeFolder): TreeFolder {
  const folders = folder.folders.filter((f) => !isSourceFolderPath(f.path)).map(withoutSourceFolders);
  const notes = folder.notes.filter((n) => !isSourceFolderPath(n.path));
  const unchanged = notes.length === folder.notes.length && folders.length === folder.folders.length && folders.every((f, i) => f === folder.folders[i]);
  return unchanged ? folder : { ...folder, folders, notes };
}
