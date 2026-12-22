// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TreeFolder } from "../api/notes";
import { fileKindOf, folderOf, titleOf } from "../api/paths";
import { wordMatch } from "../palette/filter";
import { blockList } from "./blocks";
import { codeSpans, fenceMarker, headingLink, maskCodeSpans, outline } from "./outline";
import { splitFrontmatter } from "./properties";

/**
 * What the caret is completing, and where the text it replaces starts: a wiki link's note (at the first `[`), a
 * heading or block of the note it names (`note` as typed; "" for the open note, `[[#`), or a Markdown link's
 * destination (just after `](`), a note or a heading of the note it names (`note` its path as typed; `image`: of an image's); or a date in
 * plain words (ADR 0121), `@tomorrow` at the start of a word (at the `@`) or `[[@tomorrow` (at the first `[`).
 */
export type LinkQuery =
  | { kind: "note"; start: number; query: string }
  | { kind: "heading" | "block"; start: number; note: string; query: string }
  | { kind: "markdown"; start: number; query: string; image?: true }
  | { kind: "markdownHeading"; start: number; note: string; query: string }
  | { kind: "date"; start: number; query: string; wiki: boolean };

/**
 * The link the caret is in, if any, on the caret's line and not closed yet: an open `[[` before a `|` (an alias is
 * past what the list offers) and before a second `#`; else a `](` whose `[text]` is on the line, before a `)`. None
 * in code: in a fenced block, on its fence line, or in a code span of the caret's line (one spanning lines isn't
 * seen), and no `[[` or `](` is taken from a code span before the caret.
 */
export function linkQuery(value: string, caret: number): LinkQuery | null {
  const lineStart = value.lastIndexOf("\n", caret - 1) + 1;
  const lineEnd = value.indexOf("\n", caret);
  const whole = value.slice(lineStart, lineEnd < 0 ? value.length : lineEnd);
  const column = caret - lineStart;
  if (codeSpans(whole).some(([start, end]) => start < column && column < end)) return null;
  const masked = maskCodeSpans(whole);
  const at = lineQuery(whole.slice(0, column), masked.slice(0, column), lineStart) ?? dateAt(masked.slice(0, column), lineStart);
  if (!at) return null;
  // Only now, with a link on the line, the text above is scanned for an open fence: this runs on every keystroke.
  let fence: string | null = null;
  for (const line of value.slice(0, lineStart).split("\n")) {
    const marker = fenceMarker(line, fence);
    if (marker) fence = fence === null ? marker : null;
  }
  return fence === null && !fenceMarker(whole, null) ? at : null;
}

/** `linkQuery` on the caret's line up to the caret, as written and with its code spans blanked (`hidden`). */
function lineQuery(line: string, hidden: string, lineStart: number): LinkQuery | null {
  const open = hidden.lastIndexOf("[[");
  const typed = open < 0 ? "" : line.slice(open + 2);
  if (open >= 0 && !/[[\]|]/.test(typed)) {
    const start = lineStart + open;
    if (typed.startsWith("@") && !/\s/.test(typed)) return { kind: "date", start, query: typed.slice(1), wiki: true };
    const hash = typed.indexOf("#");
    if (hash < 0) return { kind: "note", start, query: typed };
    const note = typed.slice(0, hash);
    const rest = typed.slice(hash + 1);
    if (rest.startsWith("^")) return /[#^]/.test(rest.slice(1)) ? null : { kind: "block", start, note, query: rest.slice(1) };
    return rest.includes("#") ? null : { kind: "heading", start, note, query: rest };
  }
  const close = hidden.lastIndexOf("](");
  // `]](` closes a wiki link, not a Markdown link's text.
  if (close < 0 || !hidden.slice(0, close).includes("[") || line[close - 1] === "]") return null;
  const destination = line.slice(close + 2);
  if (destination.includes(")")) return null;
  const start = lineStart + close + 2;
  const hash = destination.indexOf("#");
  if (hash < 0) return { kind: "markdown", start, query: destination, ...(hidden[hidden.lastIndexOf("[", close) - 1] === "!" ? { image: true as const } : {}) };
  const note = destination.slice(0, hash);
  const query = destination.slice(hash + 1);
  return /\.md$/i.test(note) && !/^\^|#/.test(query) ? { kind: "markdownHeading", start, note, query } : null;
}

/** `@word` just before the caret, at the start of a word (not an address's `@`), with nothing after it but the word. */
function dateAt(hidden: string, lineStart: number): LinkQuery | null {
  const word = /(^|[\s([{"'“‘«])@([^\s@[\]()]*)$/u.exec(hidden);
  return word ? { kind: "date", start: lineStart + word.index + word[1].length, query: word[2], wiki: false } : null;
}

/** Every note and attachment path of a tree (`/Work/projects/plan.md`, `/Work/shot.png`). */
export const notePaths = (folder: TreeFolder): string[] => [...folder.notes.map((n) => n.path), ...folder.folders.flatMap(notePaths)];

/** `/Work/projects/plan.md` → `projects/plan`: the path in its vault without `.md` (an attachment keeps its
 * extension), as a link writes it. */
const linkPath = (path: string) => path.split("/").slice(2).join("/").replace(/\.md$/i, "");

/**
 * The shortest link that leads to `path` alone, by the server's rule (`LinkResolver`: the note whose path ends
 * with the link, ignoring case): the name, else as many folders in front of it as it takes to tell it apart. `all`
 * comes from the vault's tree, which leaves its archive out, as the server's rule does for a living note's links.
 */
export function linkTarget(path: string, all: string[]): string {
  const segments = linkPath(path).split("/");
  const others = all.filter((p) => p !== path).map((p) => `/${linkPath(p).toLowerCase()}`);
  for (let k = 1; k <= segments.length; k++) {
    const suffix = segments.slice(-k).join("/");
    if (!others.some((o) => o.endsWith(`/${suffix.toLowerCase()}`))) return suffix;
  }
  // `a/b` next to `x/a/b`: only the path from the vault's root names it alone.
  return `/${segments.join("/")}`;
}

/**
 * The note a link from `from` leads to, as the server's `LinkResolver` (src/Kumbu.Core/Links/LinkResolver.cs) finds
 * it: the note whose path in the vault ends with the link (from the vault's root for a leading `/`), ignoring case;
 * `all` comes from the tree, which leaves the archive out. Of several, a link with a folder (`a/status`) takes the one
 * at that path below the open note's folder, then the one at that path from the vault's root; then, as for a bare
 * name, the only one in the open note's folder. Where none of these is, the server calls the link ambiguous and lets
 * the reader choose; the list needs one note and takes the first in text order. Null when no note fits. Left out, as
 * the list doesn't need them: `./` and `../` (read as part of the path), aliases (0.7.0), and candidates only in the
 * archive (not in the tree).
 */
export function linkedNote(link: string, all: string[], from: string): string | null {
  const target = link.trim().normalize("NFC").replace(/\.md$/i, "").toLowerCase();
  if (!target) return null;
  const fits = all
    .filter((p) => /\.md$/i.test(p))
    .filter((p) => {
      const at = `/${linkPath(p).toLowerCase()}`;
      return target.startsWith("/") ? at === target : at.endsWith(`/${target}`);
    })
    .sort((a, b) => a.localeCompare(b));
  const folder = from.slice(0, from.lastIndexOf("/") + 1);
  if (fits.length > 1 && target.includes("/") && !target.startsWith("/")) {
    const below = `/${linkPath(`${folder}${target}`).toLowerCase()}`;
    const preferred = fits.find((p) => `/${linkPath(p).toLowerCase()}` === below) ?? fits.find((p) => `/${linkPath(p).toLowerCase()}` === `/${target}`);
    if (preferred) return preferred;
  }
  const beside = fits.filter((p) => p.slice(0, p.lastIndexOf("/") + 1) === folder);
  return (beside.length === 1 ? beside[0] : fits[0]) ?? null;
}

/**
 * Whether a wiki link can name the note: `#` starts a heading, `|` an alias, and `[` `]` end the link, in any
 * form of it (name or full path), so a note with one of them in its path can't be linked to and isn't offered.
 */
export const linkable = (path: string) => !/[#|[\]]/.test(linkPath(path));

const MAX = 8;

/**
 * The notes (and attachments) for a query, best first: the notes whose own name is the query (ignoring case, `.md`
 * dropped); then by `wordMatch`: every word of the query in the note's folder or name, those
 * where each starts a word first; then those that hold every word in their own name before those that need the folder
 * (the list shows 8, and the note named as typed must not fall off it); then by name. Last, the notes whose path holds
 * the query as typed (`projects/pl`, `/pro`). Searched within the vault, so without its name. An empty query lists
 * the vault's notes by name. Notes no link can name (`linkable`) are left out.
 */
export function rankNotes(paths: string[], query: string): string[] {
  const match = wordMatch(query);
  const typed = query.trim().replace(/^\//, "").toLowerCase();
  const inName = wordMatch(typed);
  const name = query.trim().toLowerCase().replace(/\.md$/, "");
  return paths
    .filter(linkable)
    .flatMap((p) => {
      const exact = titleOf(p).toLowerCase() === name ? 0 : 1;
      const rank = match(`${folderOf(p).split("/").slice(2).join(" / ")} ${titleOf(p)}`) ?? (linkPath(p).toLowerCase().includes(typed) || !exact ? 2 : null);
      return rank === null ? [] : [{ p, exact, rank, folderOnly: inName(titleOf(p)) === null ? 1 : 0 }];
    })
    .sort((a, b) => a.exact - b.exact || a.rank - b.rank || a.folderOnly - b.folderOnly || titleOf(a.p).localeCompare(titleOf(b.p)) || a.p.localeCompare(b.p))
    .slice(0, MAX)
    .map(({ p }) => p);
}

/** Whether a link to `path` is written as an embed: an image shows in place (`![[shot.png]]`), a PDF is linked. */
export const embedsAsImage = (path: string) => fileKindOf(path) === "image";

/**
 * Where a wiki link's typed part ends: where the caret is inside a link, after the rest of its word (up to `]]`, `|`
 * or `#`, so `[[Pl|an]]` is replaced whole), else at the caret (`[[|tomorrow` keeps "tomorrow"); and a `]]` right
 * after it, as the toolbar's button leaves it.
 */
function wikiEnd(value: string, caret: number) {
  const word = caret + /^[^\]|#[\s]*/.exec(value.slice(caret))![0].length;
  const end = /^(\]\]|\||#)/.test(value.slice(word)) ? word : caret;
  return value.startsWith("]]", end) ? end + 2 : end;
}

/**
 * The edit that completes the link: `[[que` (and the rest of its word, `wikiEnd`) becomes `[[target]]`, with the
 * caret after it; with `embed`, `![[target]]`, unless the `!` is typed already.
 */
export function completeLink(value: string, caret: number, at: LinkQuery, target: string, embed = false) {
  const end = wikiEnd(value, caret);
  const text = `${embed && value[at.start - 1] !== "!" ? "!" : ""}[[${target}]]`;
  return { start: at.start, end, text, selStart: at.start + text.length, selEnd: at.start + text.length };
}

/** The note's headings, in order, whose text as shown holds what is typed after `#`, ignoring case. */
export function headingsFor(content: string, query: string) {
  return outline(splitFrontmatter(content).body).filter((h) => h.text.toLowerCase().includes(query.trim().toLowerCase()));
}

/** The block ids the note has, with the start of their text, whose id or text holds what is typed after `#^`. */
export function blocksFor(content: string, query: string) {
  const q = query.trim().toLowerCase();
  return blockList(content).filter((b) => b.id.toLowerCase().includes(q) || b.text.toLowerCase().includes(q));
}

/** The edit that completes `[[Note#que` (and the rest of its word, `wikiEnd`) with a heading or `^block`: `[[Note#Goals]]`. */
export function completeSubpath(value: string, caret: number, at: LinkQuery & { note: string }, subpath: string) {
  const end = wikiEnd(value, caret);
  const text = `[[${at.note}#${subpath}]]`;
  return { start: at.start, end, text, selStart: at.start + text.length, selEnd: at.start + text.length };
}

/**
 * A segment of a Markdown link's destination as the server's `MarkdownLink.Encode` writes it
 * (src/Kumbu.Core/Links/MarkdownLink.cs): control characters and ` %#?()<>[]^|\`"{}` percent-encoded, every other
 * letter as it is.
 */
const encodeSegment = (text: string) =>
  [...text]
    .map((c) => {
      if (!/\p{Cc}/u.test(c) && !' %#?()<>[]^|\\`"{}'.includes(c)) return c;
      return c.charCodeAt(0) < 0x80 ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}` : encodeURIComponent(c);
    })
    .join("");

/** `/Work/My Folder/Plan.md` → `/My%20Folder/Plan.md`: a note's path from the vault's root, as we write Markdown links everywhere. */
export const markdownPath = (path: string) => `/${path.split("/").slice(2).map(encodeSegment).join("/")}`;

/** A heading (as shown) after a Markdown link's `#`: as a wiki link holds it (`headingLink`), encoded (`#Next%20steps`). */
export const markdownFragment = (text: string) => `#${encodeSegment(headingLink(text))}`;

/**
 * The edit that completes a Markdown link's destination: `[x](/plan.md)`. Where a `)` closes the link after the rest
 * of the caret's word, that rest and the `)` are replaced; else the text after the caret is kept (`[x](|see below`).
 */
export function completeMarkdown(value: string, caret: number, at: LinkQuery, destination: string) {
  const rest = caret + /^[^)\s]*/.exec(value.slice(caret))![0].length;
  const end = value[rest] === ")" ? rest + 1 : caret;
  const text = `${destination})`;
  return { start: at.start, end, text, selStart: at.start + text.length, selEnd: at.start + text.length };
}

/** How many notes of other vaults the list offers, below the vault's own (links across vaults design §5). */
export const MAX_ELSEWHERE = 3;

/**
 * Whether the list offers other vaults' notes: from two characters on, which say what is meant, and not for the path in this
 * vault (`/pro`), a web address or its beginning (`htt`), which would read every vault for nothing, or an image.
 */
export const looksElsewhere = (at: LinkQuery | null) =>
  !!at &&
  (at.kind === "note" || (at.kind === "markdown" && !at.image && !/^(https?$|htt?$|www\.|[a-z][a-z0-9+.-]*:)/i.test(at.query))) &&
  at.query.trim().length >= 2 &&
  !at.query.startsWith("/");

/** What picking a note of another vault types: a link by its web address, in place of the `[[que` (or `![[que`: another
 * vault's note is never embedded), or as the destination of a Markdown link. */
export function completeAddress(value: string, caret: number, at: LinkQuery, title: string, address: string) {
  if (at.kind === "markdown") return completeMarkdown(value, caret, at, address);
  const start = value[at.start - 1] === "!" ? at.start - 1 : at.start;
  const text = `[${title.replace(/[\\[\]()]/g, "\\$&")}](${address})`;
  return { start, end: wikiEnd(value, caret), text, selStart: start + text.length, selEnd: start + text.length };
}
