// SPDX-License-Identifier: AGPL-3.0-or-later
// Open as note (Jupyter interop design §3): a notebook of the vault becomes a note beside it, its figures first.
import { folderOf, inVault, vaultOf } from "../api/paths";
import type { PutResult } from "../upload/putFile";
import { notebookToNote } from "./ipynb";

/** Whether a path is a Jupyter notebook's, by its extension. */
export const isNotebookPath = (path: string) => /.\.ipynb$/i.test(path);

/** The notebook's name as a note name not taken in its folder (`taken`: the folder's file names): "Runs", else "Runs 2", "Runs 3"… */
export function freeNoteName(name: string, taken: string[]): string {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name} ${n}`;
    if (!names.has(`${candidate.toLowerCase()}.md`)) return candidate;
  }
}

interface Writers {
  putFile(vault: string, path: string, body: Uint8Array, version?: string): Promise<PutResult>;
  /** Creates the note (never replaces one) and answers its path. */
  createNote(path: string, content: string): Promise<string>;
}

/**
 * The notebook at `path` (its text `text`) as a new note in its folder, named after it (`taken`: the folder's file
 * names): its figures and cell attachments first, a file of that name replaced at its version as Keep output does, then
 * the note, so the note never links to a file not yet there. Throws `NotebookError` before anything is written.
 */
export async function importNotebook(path: string, text: string, taken: string[], write: Writers): Promise<string> {
  const name = freeNoteName(path.slice(path.lastIndexOf("/") + 1).replace(/\.ipynb$/i, ""), taken);
  const { markdown, files } = notebookToNote(text, name);
  const vault = vaultOf(path);
  const folder = inVault(folderOf(path));
  for (const file of files) {
    const at = folder === "" ? file.name : `${folder}/${file.name}`;
    const put = await write.putFile(vault, at, file.bytes);
    if (put.kind === "conflict" && (await write.putFile(vault, at, file.bytes, put.current.version)).kind === "conflict") throw new Error(`${at} changed while it was written`);
  }
  return write.createNote(`${folderOf(path)}/${name}.md`, markdown);
}
