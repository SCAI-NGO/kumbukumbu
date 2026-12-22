// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NoteAt } from "../api/paths";
import type { components } from "../api/schema";
import { sizeOf, withoutSize } from "./embedSize";

export type LinkView = components["schemas"]["LinkView"];

// The parts of mdast this plugin touches; the full types aren't a dependency of the app.
interface MdNode {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  children?: MdNode[];
  position?: { start: { line: number; offset?: number }; end?: { offset?: number } };
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

// What the server never reports, so never a note: a URL with a scheme (`https:`, `mailto:`) or a network path
// (`//host`, which browsers also read as `/\host`).
const external = /^([A-Za-z][A-Za-z0-9+.-]*:|[/\\]{2})/;

export const isExternalUrl = (url: string | undefined) => !!url && external.test(url);

// As the server finds them (Kumbu.Core WikiLink): `[[target#Heading|alias]]`, an embed with `!`.
const wikiLink = /!?\[\[([^[\]\n]+?)\]\]/g;

/** The last segment of a link's URL, percent-decoded where it is well-formed (`my%20shot.png` → `my shot.png`). */
function fileNameOf(url: string) {
  const name = url.split(/[?#]/)[0].split("/").pop() ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Markdown's backslash escapes (CommonMark: before any ASCII punctuation) taken out. */
const unescape = (raw: string) => raw.replace(/\\([!-/:-@[-`{-~])/g, "$1");

/** What a link shows: its alias, else its target (and heading, `plan › Goals`). */
export function linkLabel(raw: string) {
  const inner = raw.replace(/^!?\[\[/, "").replace(/\]\]$/, "");
  const bar = inner.search(/\\?\|/);
  const alias = bar >= 0 ? inner.slice(inner.indexOf("|", bar) + 1) : null;
  // An embed's `|300` is its size, not its text (ADR 0115).
  if (alias !== null && !(raw.startsWith("!") && sizeOf(alias))) return alias;
  const [target, heading] = (bar >= 0 ? inner.slice(0, bar) : inner).split(/#(.*)/s);
  return heading ? (target ? `${target} › ${heading}` : heading) : target;
}

/**
 * A remark plugin that finds the wiki links in the text (code is never text, so links in code stay as written)
 * and the Markdown links and images that aren't external (`[the plan](/Work/plan.md)`, `![](/Screenshots/shot.png)`),
 * and marks each with the index of its entry in `links`, the API's answer for this note. An image the answer
 * doesn't have stays an image (shown as its name, never loaded). Resolution is the server's
 * alone (the same code path as the `links` command, never across vaults): a link is matched to the answer by
 * its line and its place among the same links on that line, never by its name. A link the answer doesn't have
 * stays plain text.
 */
export function remarkWikiLinks({ links }: { links: LinkView[] }) {
  return (tree: MdNode, file: { value: unknown }) => {
    const answers = new Map<string, number[]>();
    // Markdown takes backslash escapes out of the text (`[[plan\|alias]]` in a table, `[[a\_b]]`), the server's
    // raw keeps them: such a link is also known by its raw without them, where that is no other link's key.
    const unescaped = new Map<string, number[]>();
    links.forEach((l, i) => {
      const key = `${l.line}\u0000${l.raw}`;
      answers.set(key, [...(answers.get(key) ?? []), i]);
      const plain = `${l.line}\u0000${unescape(l.raw)}`;
      if (plain !== key) unescaped.set(plain, [...(unescaped.get(plain) ?? []), i]);
    });
    const seen = new Map<string, number>();

    const indexOf = (line: number, raw: string) => {
      const key = `${line}\u0000${raw}`;
      const nth = seen.get(key) ?? 0;
      seen.set(key, nth + 1);
      return (answers.get(key) ?? unescaped.get(key))?.[nth] ?? -1;
    };

    const replace = (node: MdNode): MdNode[] => {
      // Raw HTML is shown as written, never rendered (there is no rehype-raw either).
      if (node.type === "html") return [{ ...node, type: "text" }];
      // The server's raw is the link as written, which the parsed node no longer has (its url is decoded): the
      // source between the node's offsets is.
      const { start, end } = node.position ?? {};
      if (node.type === "link" && !external.test(node.url ?? "") && start?.offset !== undefined && end?.offset !== undefined) {
        const index = indexOf(start.line, String(file.value).slice(start.offset, end.offset));
        return [{ type: "wikiLink", data: { hName: "span", hProperties: { dataWikiLink: index } }, children: (node.children ?? []).flatMap(replace) }];
      }
      if (node.type === "image" && !external.test(node.url ?? "") && start?.offset !== undefined && end?.offset !== undefined) {
        const index = indexOf(start.line, String(file.value).slice(start.offset, end.offset));
        if (index < 0) return [node];
        const label = withoutSize(node.alt ?? "") || fileNameOf(node.url ?? "");
        return [{ type: "wikiLink", data: { hName: "span", hProperties: { dataWikiLink: index, dataEmbed: "inline" } }, children: [{ type: "text", value: label }] }];
      }
      if (node.type !== "text" || !node.value || !node.position) {
        if (node.children) node.children = joinSplitLinks(node.children, String(file.value)).flatMap(replace);
        return [node];
      }

      const value = node.value;
      const out: MdNode[] = [];
      let last = 0;
      for (const m of value.matchAll(wikiLink)) {
        const line = node.position.start.line + (value.slice(0, m.index).match(/\n/g)?.length ?? 0);
        const index = indexOf(line, m[0]);

        if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
        out.push({
          type: "wikiLink",
          data: { hName: "span", hProperties: { dataWikiLink: index, ...(m[0].startsWith("!") ? { dataEmbed: "inline" } : {}) } },
          children: [{ type: "text", value: linkLabel(m[0]) }],
        });
        last = m.index + m[0].length;
      }
      if (out.length === 0) return [node];
      if (last < value.length) out.push({ type: "text", value: value.slice(last) });
      return out;
    };

    replace(tree);
    blockEmbeds(tree, links, { notes: 0 });
  };
}

/** The marks Markdown may find inside a wiki link's heading (`[[Note#The **road**map]]`, as Obsidian's completion writes it). */
const marks = new Set(["text", "strong", "emphasis", "delete", "inlineCode", "inlineMath"]);

/**
 * Wiki links that Markdown split at marks inside them, each joined back into one text node with the link as written in
 * the source, so that the links are found as any other: a text node with an open `[[`, marks, then a text node with
 * the `]]`, all on one line.
 */
function joinSplitLinks(nodes: MdNode[], source: string): MdNode[] {
  const children = [...nodes];
  const out: MdNode[] = [];
  for (let i = 0; i < children.length; i++) {
    const first = children[i];
    const open = first.type === "text" ? (first.value ?? "").lastIndexOf("[[") : -1;
    const from = first.position?.start.offset;
    if (open < 0 || (first.value ?? "").indexOf("]]", open) >= 0 || from === undefined || first.position?.end?.offset === undefined) {
      out.push(first);
      continue;
    }
    let j = i + 1;
    while (j < children.length && marks.has(children[j].type) && !(children[j].type === "text" && children[j].value?.includes("]]"))) j++;
    const last = children[j];
    const lastFrom = last?.position?.start.offset;
    if (last?.type !== "text" || !last.value?.includes("]]") || lastFrom === undefined || j === i + 1) {
      out.push(first);
      continue;
    }
    const start = source.lastIndexOf("[[", first.position.end.offset - 1);
    const end = source.indexOf("]]", lastFrom) + 2;
    const raw = source.slice(start, end);
    if (start < from || !/^\[\[[^[\]\n]+\]\]$/.test(raw)) {
      out.push(first);
      continue;
    }
    const close = last.value.indexOf("]]") + 2;
    // Looked at again: what follows the link may open the next one.
    children[j] = { type: "text", value: first.value!.slice(0, open) + raw + last.value.slice(close), position: { start: first.position.start, end: last.position!.end } };
    i = j - 1;
  }
  return out;
}

const isEmbed = (n: MdNode) => n.type === "wikiLink" && n.data?.hProperties?.dataEmbed !== undefined;

/**
 * The most notes one view embeds (L10-17): each is a view of its own, so a note of thousands of embeds would hang the
 * reader's tab. The rest stay links.
 */
export const MAX_EMBEDS = 50;

/**
 * A paragraph of nothing but embeds (`![[plan]]` on its own line, as Obsidian writes them) becomes a block, so
 * the embedded note can show inside it; an embed within a sentence stays a link there. Past `MAX_EMBEDS` notes an embed
 * stays a link too, and the paragraph of the first such one says so (`dataEmbedsCapped`).
 */
function blockEmbeds(node: MdNode, links: LinkView[], count: { notes: number }) {
  node.children?.forEach((c) => blockEmbeds(c, links, count));
  if (node.type !== "paragraph" || !node.children?.some(isEmbed)) return;
  if (!node.children.every((c) => isEmbed(c) || (c.type === "text" && !c.value?.trim()) || c.type === "break")) return;
  node.data = { ...node.data, hName: "div", hProperties: { ...node.data?.hProperties, dataEmbeds: true } };
  for (const c of node.children) {
    if (!isEmbed(c)) continue;
    const props = c.data!.hProperties!;
    if (links[props.dataWikiLink as number]?.kind === "note" && ++count.notes > MAX_EMBEDS) {
      if (count.notes === MAX_EMBEDS + 1) node.data.hProperties!.dataEmbedsCapped = MAX_EMBEDS;
      continue;
    }
    props.dataEmbed = "block";
  }
}

/**
 * Where a missing link's note is created, from the note it is in: `/…` from the vault's root, any other path from
 * the note's folder (`./` and `../` as they say, never above the vault), `.md` added where it lacks one.
 */
export function createdPath(notePath: string, target: string): string {
  const [, vault, ...rest] = notePath.split("/");
  const segments = target.startsWith("/") ? [] : rest.slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") segments.pop();
    else if (segment && segment !== ".") segments.push(segment);
  }
  const path = `/${[vault, ...segments].join("/")}`;
  return path.endsWith(".md") ? path : `${path}.md`;
}

/** A wikilink's target with its subpath, without the brackets and the label: `![[plan#Goals|x]]` → `plan#Goals`. */
function wikiTarget(raw: string) {
  const inner = raw.replace(/^!?\[\[/, "").replace(/\]\]$/, "");
  const bar = inner.search(/\\?\|/);
  return bar >= 0 ? inner.slice(0, bar) : inner;
}

/** The heading of an embed's subpath (`![[plan#Goals]]` → `Goals`); null without one, or for a block (`#^id`). */
export function embedHeading(raw: string): string | null {
  const target = wikiTarget(raw);
  const hash = target.indexOf("#");
  if (hash < 0) return null;
  const heading = target.slice(hash + 1).trim();
  return heading && !heading.startsWith("^") ? heading : null;
}

/** What follows the first `#` of a link's target (a wiki link's, or a Markdown link's destination, decoded); null without one. */
function subpath(raw: string): string | null {
  // A Markdown destination in angle brackets may hold spaces: `[x](<My Plan.md#^id>)`.
  const destination = /\]\(\s*(?:<([^>]*)>|([^)\s]*))/.exec(raw);
  const target = /^!?\[\[/.test(raw) ? wikiTarget(raw) : (destination?.[1] ?? destination?.[2] ?? "");
  const hash = target.indexOf("#");
  if (hash < 0) return null;
  let fragment = target.slice(hash + 1).trim();
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // A stray `%` is no escape: the fragment is read as it stands.
  }
  return fragment;
}

/**
 * The block id of a link's subpath (`[[Plan#^controller|x]]`, `[c](Plan.md#%5Econtroller)` → `controller`); null
 * without one, or for a heading.
 */
export function subpathBlock(raw: string): string | null {
  return /^\^([A-Za-z0-9-]+)$/.exec(subpath(raw) ?? "")?.[1] ?? null;
}

/**
 * The section address of a link's subpath (`[[K²#Roadmap|roadmap]]` → `Roadmap`, `[[Note#A#B]]` → `A#B`,
 * `[x](Plan.md#Goals)` → `Goals`); null without one, or for a block.
 */
export function subpathHeading(raw: string): string | null {
  const fragment = subpath(raw)?.trim();
  return fragment && !fragment.startsWith("^") ? fragment : null;
}

/** Where a link to another note opens it: at the block or the heading its subpath names, else as usual. */
export function noteAt(raw: string): NoteAt | undefined {
  const block = subpathBlock(raw);
  if (block) return { block };
  const heading = subpathHeading(raw);
  return heading ? { heading } : undefined;
}
