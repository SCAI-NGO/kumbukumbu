// SPDX-License-Identifier: AGPL-3.0-or-later

import type { VaultView } from "./notes";

// Paths as the API gives them: from the root of the vault tree, the vault first ("/Work/projects/plan.md").

/** The app's URL of a note, each segment encoded: vault and note names are content, not URL syntax. */
export const noteUrl = (path: string) => `/notes/${path.split("/").slice(1).map(encodeURIComponent).join("/")}`;

/** The app's URL of the split view: the left pane's note, and the right one's (`/Work/b.md`) as `?beside=Work/b.md`. */
export const paneUrl = (left: string, right: string | null) =>
  noteUrl(left) + (right ? `?beside=${right.split("/").slice(1).map(encodeURIComponent).join("/")}` : "");

/** The right pane's note (`/Work/b.md`) a URL's search names with `beside=`, or null when it names none. */
export function besideOf(search: string): string | null {
  const value = new URLSearchParams(search).get("beside");
  // A vault and a note in it, no segment empty.
  if (!value || value.split("/").length < 2 || value.split("/").includes("")) return null;
  return `/${value}`;
}

/** The app's URL of a note's Who wrote what window. */
export const blameUrl = (path: string) => `/blame/${path.split("/").slice(1).map(encodeURIComponent).join("/")}`;

/** The app's URL of a folder's manuscript window (`/Work/Book`, ADR 0131). */
export const manuscriptUrl = (folder: string) => `/manuscript/${folder.split("/").slice(1).map(encodeURIComponent).join("/")}`;

/** The note path of `/notes/:vault/*`, from React Router's (decoded) params. */
export const pathFromRoute = (vault: string, rest: string) => `/${vault}/${rest}`;

/** The app's URL of a checkpoint, and of a note in it (`path` from the root of the tree, the vault first). */
export const checkpointUrl = (vault: string, name: string, path?: string) =>
  `/checkpoints/${encodeURIComponent(vault)}/${encodeURIComponent(name)}` +
  (path ? `/${inVault(path).split("/").map(encodeURIComponent).join("/")}` : "");

/** The app's URL of a vault's board, or of a checkpoint's board as it was. */
export const boardUrl = (vault: string, checkpoint?: string) =>
  `/board/${encodeURIComponent(vault)}` + (checkpoint ? `?checkpoint=${encodeURIComponent(checkpoint)}` : "");

/** The app's URL of a vault's calendar, at a week (`2026-W46`) or, without one, at this week. */
export const calendarUrl = (vault: string, week?: string) => `/calendar/${encodeURIComponent(vault)}` + (week ? `?week=${encodeURIComponent(week)}` : "");

/** Whether `path` is in a skills location: the vault Skills, or a vault's `_skills` folder. */
export const inSkills = (vault: VaultView | undefined, path: string) => vault?.kind === "skills" || /^\/[^/]+\/_skills(\/|$)/.test(path);

/**
 * Whether a note can be published as a note: not one in a skills location, nor one of a drive (nothing of a drive leaves
 * her Kumbu²); a skill is shared as a whole, by link, from the Skills screen.
 */
export const publishableAsNote = (vault: VaultView | undefined, path: string) => !inSkills(vault, path) && vault?.kind !== "webdav";

/** The app's URL of a vault's gallery: its images and PDFs. */
export const galleryUrl = (vault: string) => `/gallery/${encodeURIComponent(vault)}`;

/** A tab of a vault's History hub (UX package spec §4). */
export type HistoryTab = "changes" | "activity" | "checkpoints" | "trash" | "access" | "fetch-log";

/**
 * Settings › Access with the new-access dialog for a vault (UX package spec §8), as Agent access… opens it: the vault
 * goes in the history entry's state, not the address.
 */
export const agentAccess = (vault: string) => ({ to: "/settings/access/apps", state: { agentAccess: vault } });

/** The app's URL of a vault's History hub, at one of its tabs. */
export const historyUrl = (vault: string, tab: HistoryTab = "changes") => `/history/${encodeURIComponent(vault)}/${tab}`;

/** The app's URL of a vault's Activity with the revert of changeset `id` open (teamwork design §2.1). */
export const revertUrl = (vault: string, id: string) => `${historyUrl(vault, "activity")}?revert=${encodeURIComponent(id)}`;

/** The app's URL of a vault's fetch log (named sources and curl design §6.3): a tab of its History hub. */
export const fetchLogUrl = (vault: string) => historyUrl(vault, "fetch-log");

/** The app's URL of "Fetch log, all vaults": her own fetches of every vault and none (audit 0.8.0, D3). */
export const myFetchesUrl = "/fetches";

/**
 * What a path holds, as the server tells files apart (`kind`): "image", "pdf", "note", "folder" for an empty folder's
 * marker, "text" for a script or data file inside a skill's folder, or "file" for any other file, which is only
 * ever downloaded.
 */
export type FileKind = "note" | "image" | "pdf" | "folder" | "text" | "file";

/** The zero-byte file that keeps an empty folder; the server names it as its folder wherever it shows changes. */
export const MARKER = ".vaultkeep";

export const isMarker = (path: string) => path.slice(path.lastIndexOf("/") + 1) === MARKER;

/** The marker of a folder (`/Work/Drafts`), below the vault as `putFile` takes it: `Drafts/.vaultkeep`. */
export const markerOf = (folder: string) => `${folder.split("/").slice(2).join("/")}/${MARKER}`;

/** A marker's path as its folder (`/Work/Drafts/`); any other path as it is. */
export const shownPath = (path: string) => (isMarker(path) ? path.slice(0, path.length - MARKER.length) : path);

/** The formats Kumbu² keeps besides notes, as the server accepts them (any case); in a skill's folder an `.svg` is text. */
const attachmentKinds: Record<string, FileKind> = { ".pdf": "pdf", ".png": "image", ".jpg": "image", ".jpeg": "image", ".gif": "image", ".webp": "image", ".svg": "image" };

/** The extensions of the text files a skill's folder keeps (`AttachmentFormat.TextExtensions`), any case. */
export const textExtensions = [".py", ".sh", ".js", ".mjs", ".ts", ".json", ".yaml", ".yml", ".toml", ".txt", ".csv", ".xml", ".html", ".css", ".svg"];

/** The extension-less names of those files (`AttachmentFormat.TextNames`), any case. */
export const textNames = ["LICENSE", "LICENCE", "COPYING", "NOTICE", "AUTHORS", "CHANGELOG", "README", "Makefile", "Dockerfile"];

/**
 * Whether a path below the vault (`pdf/scripts/run.py`) is a text file of a skill's folder: in the vault Skills at least
 * `skill/file`, elsewhere `_skills/skill/file`, with a text extension or a listed name. Only these are kept as text; the
 * server decides again.
 */
export function isSkillTextFile(vault: string, path: string): boolean {
  const segments = path.split("/");
  const name = segments.at(-1)!.toLowerCase();
  const below = vault === "Skills" ? segments.length >= 2 : segments.length >= 3 && segments[0] === "_skills";
  return below && (textExtensions.some((e) => name.endsWith(e)) || textNames.some((n) => n.toLowerCase() === name));
}

const knownKind = (path: string): FileKind | undefined => {
  const dot = path.lastIndexOf(".");
  return dot > path.lastIndexOf("/") ? attachmentKinds[path.slice(dot).toLowerCase()] : undefined;
};

/**
 * What a stored path holds: `path` from the root of the tree, the vault first; `vault` defaults to its first segment.
 * A skill folder's text file is told apart by it. Whatever isn't a note (`.md`, as the server tells them) or a known
 * format is a file, with or without an extension: so only for paths something is stored at, never for a link's
 * target (`namesKnownFormat`).
 */
export function fileKindOf(path: string, vault = path.split("/")[1]): FileKind {
  if (isMarker(path)) return "folder";
  if (vault && path.startsWith(`/${vault}/`) && isSkillTextFile(vault, path.slice(vault.length + 2))) return "text";
  if (path.endsWith(".md")) return "note";
  return knownKind(path) ?? "file";
}

/** Whether a stored path is an attachment: anything but a note or a folder's marker. */
export const isAttachment = (path: string) => {
  const kind = fileKindOf(path);
  return kind !== "note" && kind !== "folder";
};

/**
 * Whether a link's target, where nothing is stored, names an image or PDF: anything else (`Project v1.2`,
 * `report.docx`) may be a note still to create, as a `[[…]]` without `.md` means a note.
 */
export const namesKnownFormat = (target: string) => knownKind(target) !== undefined;

/** The API's URL of an attachment's bytes (`/api/files/{vault}/{path}`), at `version` if given. */
export const fileUrl = (vault: string, path: string, version?: string) =>
  `/api/files/${encodeURIComponent(vault)}/${path.split("/").map(encodeURIComponent).join("/")}` +
  (version ? `?version=${encodeURIComponent(version)}` : "");

/** Which state of an attachment: an earlier `version` from its history (or the trash), or as `checkpoint` held it; else today's. */
export type FileAt = { version?: string; checkpoint?: string };

/** The API's URL of an attachment's bytes at `at`: today's or a version (`fileUrl`), or a checkpoint's. */
export const fileAtUrl = (vault: string, path: string, at: FileAt = {}) =>
  at.checkpoint
    ? `/api/vaults/${encodeURIComponent(vault)}/checkpoints/${encodeURIComponent(at.checkpoint)}/files/${path.split("/").map(encodeURIComponent).join("/")}`
    : fileUrl(vault, path, at.version);

/**
 * The app's URL of an attachment in the lightbox (`/view/:vault/*`), read only at an earlier version or a checkpoint
 * (`?version=`, `?checkpoint=`). It is opened with the paths to page through as router state (`LightboxState`): a
 * folder's attachments from the tree, a note's from its chips.
 */
export const viewUrl = (path: string, at: FileAt = {}) =>
  `/view/${path.split("/").slice(1).map(encodeURIComponent).join("/")}` +
  (at.checkpoint ? `?checkpoint=${encodeURIComponent(at.checkpoint)}` : at.version ? `?version=${encodeURIComponent(at.version)}` : "");

/**
 * The lightbox's router state: the attachments (paths from the root of the tree) in the order it pages through, and the
 * note it was opened from, whose pictures they are: a description can go into it.
 */
export type LightboxState = { paths: string[]; note?: string };

/** Where a note opens: router state for noteUrl(path) — at a block (`^id`), a heading's section address (`Roadmap`, `A#B`) or a 1-based line. */
export type NoteAt = { block: string } | { heading: string } | { line: number };

export const vaultOf = (path: string) => path.split("/")[1];

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/** The path within its vault, as `{path}` of `/api/notes/{vault}/{path}` wants it. */
export const inVault = (path: string) => path.split("/").slice(2).join("/");

/** A note's file name without `.md`; an attachment's keeps its extension (`shot.png`), which tells it apart. */
export const titleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

export const crumbOf = (path: string) => folderOf(path).split("/").slice(1).join(" / ");

/** `Untitled.md`, else `Untitled 2.md`, `Untitled 3.md` …: the first name no note in the folder has, ignoring case. */
export function untitledName(taken: string[]) {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  let name = "Untitled.md";
  for (let i = 2; names.has(name.toLowerCase()); i++) name = `Untitled ${i}.md`;
  return name;
}
