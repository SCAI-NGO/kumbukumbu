// SPDX-License-Identifier: AGPL-3.0-or-later
// Compile a folder into one manuscript (ADR 0131): which notes, in what order, and how their headings sit under the
// manuscript's title. Pure: the window reads the notes and renders what this decides.
import remarkParse from "remark-parse";
import { unified } from "unified";
import { fileKindOfEntry, type TreeFolder, type TreeNote } from "../api/notes";
import { parseProperties, splitFrontmatter } from "../note/properties";

/** A subfolder with notes below it, its name a heading; its notes follow one level deeper. */
export type Part = { kind: "part"; title: string; path: string; depth: number };
/** A note of the manuscript, headed by its name unless it opens with a title of its own. */
export type Chapter = { kind: "chapter"; title: string; path: string; depth: number };
export type Entry = Part | Chapter;

/** The most notes a manuscript compiles: a larger folder would read a whole vault into one page. */
export const MOST_NOTES = 200;

const isNote = (n: TreeNote) => fileKindOfEntry(n) === "note";
const titleOfName = (name: string) => name.replace(/\.md$/i, "");

/** The notes below `folder` with their depth (0 directly in it), as the tree shows them: a level's folders first. */
function walk(folder: TreeFolder, depth = 0): { note: TreeNote; depth: number }[] {
  return [...folder.folders.flatMap((f) => walk(f, depth + 1)), ...folder.notes.filter(isNote).map((note) => ({ note, depth }))];
}

/** Every note below `folder`, in the tree's order, attachments left out. */
export const notesBelow = (folder: TreeFolder): TreeNote[] => walk(folder).map((w) => w.note);

/** The manuscript in the tree's order (`folder` as `orderTree` sorted it): subfolders with notes as parts. */
export function treeEntries(folder: TreeFolder, depth = 0): Entry[] {
  const parts = folder.folders.flatMap((f): Entry[] => {
    const inner = treeEntries(f, depth + 1);
    return inner.length ? [{ kind: "part", title: f.name, path: f.path, depth }, ...inner] : [];
  });
  return [...parts, ...folder.notes.filter(isNote).map((n): Entry => ({ kind: "chapter", title: titleOfName(n.name), path: n.path, depth }))];
}

/** A note's `compile:` list, as written; null without one, or where it is no list. */
export function compileListOf(content: string): string[] | null {
  const { frontmatter } = splitFrontmatter(content);
  const value = frontmatter === null ? undefined : parseProperties(frontmatter)?.find((p) => p.key === "compile")?.value;
  return Array.isArray(value) ? value : null;
}

/**
 * The folder's compile note: the first note directly in it (the server's name order) whose properties hold a
 * `compile:` list, with that list and its `title:`. `contents` are the notes' texts by path; null without one.
 */
export function compileNoteOf(folder: TreeFolder, contents: ReadonlyMap<string, string>): { path: string; list: string[]; title: string | null } | null {
  for (const n of folder.notes.filter(isNote)) {
    const content = contents.get(n.path);
    const list = content === undefined ? null : compileListOf(content);
    if (!list) continue;
    const { frontmatter } = splitFrontmatter(content!);
    const title = parseProperties(frontmatter!)?.find((p) => p.key === "title")?.value;
    return { path: n.path, list, title: typeof title === "string" && title.trim() ? title.trim() : null };
  }
  return null;
}

/**
 * The chapters a compile list names, in its order, each looked up inside `folder` only: with a `/` as a path relative
 * to it, else as the note of that name, the shallowest first, then the first in the tree's order. A wiki link's
 * `[[…]]`, its `|alias` and `#heading` are dropped. What finds no note is named in `missing`, as written. A list may name
 * a note any number of times, so it stops at `MOST_NOTES` chapters or as many missing (L10-18); `left` counts the items
 * not looked at.
 */
export function resolveCompile(list: readonly string[], folder: TreeFolder): { chapters: Chapter[]; missing: string[]; left: number } {
  const below = walk(folder);
  const chapters: Chapter[] = [];
  const missing: string[] = [];
  for (const [i, item] of list.entries()) {
    if (chapters.length === MOST_NOTES || missing.length === MOST_NOTES) return { chapters, missing, left: list.length - i };
    const name = item.trim().replace(/^\[\[(.*)\]\]$/, "$1").split(/[|#]/)[0].trim();
    let found: TreeNote | undefined;
    if (name.includes("/")) {
      const path = `${folder.path}/${/\.md$/i.test(name) ? name : `${name}.md`}`;
      found = below.find((w) => w.note.path === path)?.note;
    } else if (name) {
      const title = titleOfName(name);
      const named = below.filter((w) => titleOfName(w.note.name) === title);
      found = named.sort((a, b) => a.depth - b.depth)[0]?.note;
    }
    if (found) chapters.push({ kind: "chapter", title: titleOfName(found.name), path: found.path, depth: 0 });
    else missing.push(item);
  }
  return { chapters, missing, left: 0 };
}

const parser = unified().use(remarkParse);

/** Whether a note's body (its frontmatter left out) begins with a level-1 heading, which then stands for its title. */
export function opensWithTitle(body: string): boolean {
  const first = parser.parse(body).children[0];
  return first?.type === "heading" && first.depth === 1;
}

type Node = { type: string; depth?: number; children?: Node[] };

/** A remark plugin: every heading `by` levels lower, never below level 6; the notes themselves never change. */
export function remarkShiftHeadings({ by }: { by: number }) {
  const shift = (node: Node) => {
    if (node.type === "heading" && node.depth !== undefined) node.depth = Math.min(6, node.depth + by);
    node.children?.forEach(shift);
  };
  return (tree: Node) => {
    if (by > 0) shift(tree);
  };
}

/** A note's or folder's name as the text of a Markdown heading: its Markdown characters escaped. */
export const escapeTitle = (title: string) => title.replace(/[\\`*_[\]<#!|~$%^]/g, "\\$&");
