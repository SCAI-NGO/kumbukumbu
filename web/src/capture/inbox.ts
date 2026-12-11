// SPDX-License-Identifier: AGPL-3.0-or-later
// Where what another app shares lands (ADR 0124): a line in the vault's Inbox.md with the time, its files in Inbox/.

/** The note shares are written into, at the vault's top, and the folder their files go to. */
export const INBOX_NOTE = "Inbox.md";
export const INBOX_FOLDER = "Inbox";

const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text);
const isPicture = (path: string) => /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(path);

/**
 * A share as one list item of Inbox.md: the time (`stamp`, "2026-12-08 09:14"), its link named by its title, its text
 * below, its files (paths in the vault) embedded where they are pictures and linked otherwise. Null when nothing came.
 */
export function inboxEntry(share: { title: string; text: string; url: string }, files: string[], stamp: string): string | null {
  let { title, text, url } = share;
  // A page shared from a browser often comes as its title and its address in the text.
  if (!url && isLink(text)) [url, text] = [text, ""];
  if (title === text) title = "";
  const head = url ? (title ? `[${title.replace(/([[\]])/g, "\\$1")}](${url})` : `<${url}>`) : title;
  const lines = [...(head ? [head] : []), ...(text ? text.split(/\r?\n/) : []), ...files.map((p) => (isPicture(p) ? `![[${p}]]` : `[[${p}]]`))];
  if (lines.length === 0) return null;
  return [`- ${stamp} ${lines[0]}`, ...lines.slice(1).map((l) => `  ${l}`)].join("\n");
}

/** A note with the entry added below what it holds (`current`, null for a new one, which gets `heading`). */
export function appendEntry(current: string | null, entry: string, heading = "Inbox"): string {
  if (current === null) return `# ${heading}\n\n${entry}\n`;
  return `${current}${current === "" || current.endsWith("\n") ? "" : "\n"}${entry}\n`;
}

/**
 * The name a shared file is kept under in Inbox/: its own, without the characters a vault refuses, numbered (" 2")
 * while a file of that name is there (`taken`, compared ignoring case as the vault does).
 */
export function inboxFileName(name: string, taken: Set<string>): string {
  const clean = name.replace(/[/\\:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+/, "") || "Shared file";
  const lower = new Set([...taken].map((n) => n.toLowerCase()));
  const dot = clean.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? clean : `${stem} ${n}${ext}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
}
