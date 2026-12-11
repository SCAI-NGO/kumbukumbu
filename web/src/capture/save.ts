// SPDX-License-Identifier: AGPL-3.0-or-later
import { api, call, HttpError } from "../api/client";
import { findFolder, type TreeFolder } from "../api/notes";
import { i18n } from "../i18n/i18n";
import { formatMoment } from "../note/templates";
import { putFile } from "../upload/putFile";
import { MAX_ATTACHMENT_BYTES } from "../upload/planUpload";
import type { Shared } from "./shares";
import type { Target } from "./targets";
import { appendEntry, INBOX_FOLDER, INBOX_NOTE, inboxEntry, inboxFileName } from "./inbox";

/** How often a name taken meanwhile, or the note changed meanwhile, is tried again. */
const TRIES = 5;

/**
 * Saves a share into `vault` (ADR 0124, 0169): its files into Inbox/ under their own names (numbered while taken), then
 * one entry with the time in `zone` at the end of the `target` note, written against the version read so that a change
 * made meanwhile is never overwritten. Inbox.md is made when missing; a note picked that is gone meanwhile is not, and a
 * new note is only ever created, never written over. A note picked that the tree no longer has, or a new note's name
 * it has, fails before any file goes up. Answers the note's path, or the first file's where nothing went into the note.
 */
export async function saveShare(share: Shared, vault: string, target: Target, fileAt: (index: number) => Promise<Blob | null>, now: Date, zone: string): Promise<string> {
  const tree = await call(api.GET("/api/vaults/{vault}/tree", { params: { path: { vault } } }));
  if (target.kind !== "inbox") {
    const there = inTree(tree.root, `/${vault}/${target.path}`);
    if (target.kind === "note" && !there) throw new HttpError(404, i18n.t("capture.gone"));
    if (target.kind === "new" && there) throw new HttpError(409, i18n.t("capture.exists", { name: target.path.slice(target.path.lastIndexOf("/") + 1) }));
  }
  const taken = new Set(findFolder(tree.root, `/${vault}/${INBOX_FOLDER}`)?.notes.map((n) => n.name) ?? []);
  const saved: string[] = [];
  for (const [i, file] of share.files.entries()) {
    const blob = await fileAt(i);
    if (!blob) continue;
    // A large file goes as it is, streamed; a small one as bytes.
    const body = blob.size > MAX_ATTACHMENT_BYTES ? blob : new Uint8Array(await blob.arrayBuffer());
    for (let n = 0; ; n++) {
      const name = inboxFileName(file.name, taken);
      taken.add(name);
      const result = await putFile(vault, `${INBOX_FOLDER}/${name}`, body);
      if (result.kind !== "conflict") {
        saved.push(`${INBOX_FOLDER}/${name}`);
        break;
      }
      if (n === TRIES) throw new HttpError(409, "");
    }
  }

  const entry = inboxEntry(share, saved, formatMoment(now, zone, "YYYY-MM-DD HH:mm"));
  if (entry === null) return `/${vault}/${saved[0] ?? INBOX_NOTE}`;
  const path = target.kind === "inbox" ? INBOX_NOTE : target.path;
  const params = { params: { path: { vault, path } } };
  const failed = (status: number, error: unknown) => new HttpError(status, error && typeof error === "object" && "error" in error && typeof error.error === "string" ? error.error : "");
  if (target.kind === "new") {
    const { data, error, response } = await api.PUT("/api/notes/{vault}/{path}", { ...params, body: { content: appendEntry(null, entry, titleOf(path)) } });
    if (data) return data.path;
    throw failed(response.status, error);
  }
  for (let n = 0; ; n++) {
    const read = await api.GET("/api/notes/{vault}/{path}", params);
    if (read.response.status === 404 && target.kind === "note") throw failed(404, read.error);
    const note = read.response.status === 404 ? null : await call(Promise.resolve(read));
    const content = appendEntry(note ? note.content : null, entry);
    // Without a version the write only creates: a 409 then means Inbox.md was made meanwhile, as with a version changed.
    const { data, error, response: written } = await api.PUT("/api/notes/{vault}/{path}", { ...params, body: note ? { content, version: note.version } : { content } });
    if (data) return data.path;
    if (written.status !== 409 || n === TRIES) throw failed(written.status, error);
  }
}

/** A new note's heading: its file name without `.md`. */
const titleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

/** Whether the tree has a note or file at `path`, ignoring case as the vault does. */
const inTree = (root: TreeFolder, path: string): boolean =>
  root.notes.some((n) => n.path.toLowerCase() === path.toLowerCase()) || root.folders.some((f) => path.toLowerCase().startsWith(`${f.path.toLowerCase()}/`) && inTree(f, path));
