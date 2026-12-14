// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TreeFolder, TreeNote } from "../api/notes";

/** The folders a source keeps its attachments in, beside the notes it writes (`.wikipedia`, `.zotero`). */
const sourceFolders = new Set([".wikipedia", ".zotero"]);

/**
 * Whether `path` (`/Vault/…`) lies in a source's folder: a segment after the vault is `.wikipedia` or `.zotero`.
 * The pictures of an article are shown in it, so the tree and the gallery leave them out.
 */
export const isSourceFolderPath = (path: string): boolean => path.split("/").slice(2).some((segment) => sourceFolders.has(segment));

/** Where the Zotero item whose note is at `note` keeps its PDF: `{folder}/.zotero/{name}/{name}.pdf`, as the server's `ZoteroPaths.PdfFor`. */
export function zoteroPdfOf(note: string): string {
  const at = note.lastIndexOf("/");
  const name = note.slice(at + 1).replace(/\.md$/, "");
  return `${note.slice(0, at)}/.zotero/${name}/${name}.pdf`;
}

/** The note a Zotero item's PDF belongs to; null for any other path. */
export function zoteroNoteOf(path: string): string | null {
  const found = /^(\/.+)\/\.zotero\/([^/]+)\/([^/]+)\.pdf$/.exec(path);
  return found && found[2] === found[3] ? `${found[1]}/${found[2]}.md` : null;
}

/** The file at `path` in `folder`'s tree, if it holds one. */
function fileAt(folder: TreeFolder, path: string): TreeNote | undefined {
  const below = folder.folders.find((f) => path.startsWith(`${f.path}/`));
  return below ? fileAt(below, path) : folder.notes.find((n) => n.path === path);
}

/**
 * The tree without its source folders; the tree itself where it holds none, so memoised readers stay put. A Zotero
 * item's note carries its PDF from its folder as `pdf` (Zotero items design §3.3): the tree shows it under the note.
 */
export function withoutSourceFolders(folder: TreeFolder): TreeFolder {
  const folders = folder.folders.filter((f) => !isSourceFolderPath(f.path)).map(withoutSourceFolders);
  const zotero = folder.folders.find((f) => f.name === ".zotero");
  const notes = folder.notes
    .filter((n) => !isSourceFolderPath(n.path))
    .map((n) => {
      const pdf = zotero && n.external === "zotero" ? fileAt(zotero, zoteroPdfOf(n.path)) : undefined;
      return pdf ? { ...n, pdf } : n;
    });
  const unchanged = notes.length === folder.notes.length && notes.every((n, i) => n === folder.notes[i]) && folders.length === folder.folders.length && folders.every((f, i) => f === folder.folders[i]);
  return unchanged ? folder : { ...folder, folders, notes };
}
