// SPDX-License-Identifier: AGPL-3.0-or-later
import { escapes } from "./highlights";

/**
 * Pandoc citations (citation keys spec, ADR 0133): a group in square brackets holding one or more `@key`s, as Better
 * BibTeX, Obsidian's citation plugins and Pandoc's citeproc write them (`[see @smith2024, p. 12; -@doe2020]`). Only the
 * bracketed form: a bare `@word` is a mention or a date shortcut here, or just prose.
 */

// A key as Pandoc reads one, as Kumbu.Core's Citations does: a letter, digit or `_`, then those and internal punctuation.
const keyChar = String.raw`[\p{L}\p{N}_]`;
const punctuation = String.raw`[:.#$%&\-+?<>~/]`;
const keyBody = String.raw`${keyChar}(?:${keyChar}|${punctuation}(?=${punctuation}*${keyChar}))*`;
const wholeKey = new RegExp(`^${keyBody}$`, "u");
// A key in a group: `@` at its start, or after whitespace, `;` or the `-` that suppresses the author.
const keyInGroup = new RegExp(String.raw`(^|[\s;])(-?)@(${keyBody})`, "gu");

/** The longest key, as the server takes it. */
const MAX_KEY = 200;

export const isCitationKey = (key: string) => key.length <= MAX_KEY && wholeKey.test(key);

/** Selects the item in Zotero Desktop by its citation key, through Better BibTeX. */
export const zoteroUrl = (key: string) => `zotero://select/items/@${encodeURIComponent(key)}`;

/**
 * A link the note renderer keeps although react-markdown's check doesn't know its scheme: named, never a wildcard, and
 * only the command that selects an item (L10-11); the scheme's other commands reach Zotero's plug-ins.
 */
export const isZoteroUrl = (url: string | undefined) => !!url && url.slice(0, 16).toLowerCase() === "zotero://select/";

export type CitationPart = { text: string } | { key: string };

/** A group, from its `[` to after its `]`, and what it holds: keys, and the text between them. */
export interface CitationGroup {
  start: number;
  end: number;
  parts: CitationPart[];
}

/**
 * The citation groups in `text`. A `[` the source escapes (`\[`, or a place in `escaped`), one of a wiki link's `[[` and
 * a footnote's `[^` open none; a group holds no other bracket and is no link (`[…](` or `[…][`).
 */
export function findCitations(text: string, escaped: ReadonlySet<number> = new Set()): CitationGroup[] {
  const groups: CitationGroup[] = [];
  for (let open = text.indexOf("["); open >= 0; open = text.indexOf("[", open + 1)) {
    let slashes = 0;
    while (open - slashes > 0 && text[open - slashes - 1] === "\\") slashes++;
    if (escaped.has(open) || slashes % 2 === 1 || text[open - 1] === "[" || text[open + 1] === "[" || text[open + 1] === "^") continue;
    const close = text.indexOf("]", open + 1);
    if (close < 0) break;
    const inner = text.slice(open + 1, close);
    if (inner.includes("[") || text[close + 1] === "(" || text[close + 1] === "[" || text[close + 1] === "]") continue;
    const parts: CitationPart[] = [];
    let last = 0;
    for (const m of inner.matchAll(keyInGroup)) {
      const key = m[3];
      if (key.length > MAX_KEY) continue;
      const at = m.index + m[1].length;
      if (at > last) parts.push({ text: inner.slice(last, at) });
      parts.push({ key });
      last = at + m[2].length + 1 + key.length;
    }
    if (!parts.some((p) => "key" in p)) continue;
    if (last < inner.length) parts.push({ text: inner.slice(last) });
    groups.push({ start: open, end: close + 1, parts });
    open = close;
  }
  return groups;
}

// The parts of mdast this plugin touches; the full types aren't a dependency of the app.
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { line: number; offset?: number }; end?: { offset?: number } };
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

// Never text a citation stands in: code, links (their text is the link's), raw HTML, and what earlier plugins made.
const opaque = new Set(["code", "inlineCode", "link", "linkReference", "image", "imageReference", "html", "definition", "wikiLink", "tag"]);

/** Part of a text node; it keeps its line, as later plugins find theirs by it (highlights.ts does the same). */
function part(node: MdNode, from: number, to: number): MdNode {
  const line = node.position ? node.position.start.line + (node.value!.slice(0, from).match(/\n/g)?.length ?? 0) : undefined;
  return { type: "text", value: node.value!.slice(from, to), ...(line !== undefined ? { position: { start: { line } } } : {}) };
}

/**
 * A remark plugin that turns each citation group into a `citation` node (a `span` with `data-citation`) holding its
 * text and a `citationKey` node (a `span` with `data-citation-key`) per key, which the view shows as chips; the
 * brackets are left out. Runs after the wiki links and tags, whose text it leaves alone.
 */
export function remarkCitations() {
  return (tree: MdNode, file: { value: unknown }) => {
    const source = String(file.value);
    if (!source.includes("@")) return;
    const walk = (node: MdNode) => {
      if (!node.children || opaque.has(node.type)) return;
      if (!node.children.some((c) => c.type === "text" && c.value?.includes("@") && c.value.includes("["))) {
        node.children.forEach(walk);
        return;
      }
      const escaped = escapes(node, source, "[");
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || !child.value) {
          walk(child);
          return [child];
        }
        const groups = findCitations(child.value, escaped.get(child));
        if (!groups.length) return [child];
        const out: MdNode[] = [];
        let last = 0;
        for (const group of groups) {
          if (group.start > last) out.push(part(child, last, group.start));
          out.push({
            type: "citation",
            data: { hName: "span", hProperties: { dataCitation: true } },
            children: group.parts.map((p) =>
              "key" in p
                ? { type: "citationKey", data: { hName: "span", hProperties: { dataCitationKey: p.key } }, children: [{ type: "text", value: `@${p.key}` }] }
                : { type: "text", value: p.text },
            ),
          });
          last = group.end;
        }
        if (last < child.value.length) out.push(part(child, last, child.value.length));
        return out;
      });
    };
    walk(tree);
  };
}
