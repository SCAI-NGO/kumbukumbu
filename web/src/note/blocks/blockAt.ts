// SPDX-License-Identifier: AGPL-3.0-or-later
import { isDelimiterRow } from "../blocks";
import { maskComments } from "../comments";
import { frontmatterEnd } from "../frontmatterText";
import { containerPrefix, prepareMath, type Formula } from "../prepareMath";
import { isClose, isOpen, MAX_LINES, readSettings } from "./tableSettings";

/**
 * A block an editor can open (spec §3.2): a table's lines, a formula's LaTeX between its dollars or fences, or a python
 * block's code between its fences (python preview spec §3.2).
 * `start` is past the prefix of the block's first line, and every line after it starts with `prefix`, which the editor
 * doesn't see (`blockText`) and the write puts back (`withPrefix`).
 */
export type Block = { kind: "table" | "math-block" | "math-inline" | "python"; start: number; end: number; prefix: string };

/** A block and the stretch of text where a caret is in it: a table's whole lines, a formula or code with its dollars or fences. */
type Found = { block: Block; from: number; to: number };

// Quote markers and indentation: what a block's lines can share. A list's marker belongs to its first line only.
const quoteAndIndent = /^(?:[ \t]*>)*[ \t]*/;
const listItem = /^(?:[-*+]|[0-9]{1,9}[.)])(?:[ \t]|$)/;
const heading = /^#{1,6}(?:[ \t]|$)/;
const codeFence = /^(`{3,}|~{3,})/;
// A block id on its own line, which names the table above it and is no row of it (`blocks.ts`).
const blockId = /^\^[A-Za-z0-9-]+[ \t\v\f\r]*$/;

const depthOf = (prefix: string) => prefix.split(">").length - 1;

// Columns of indentation after the last quote marker; a tab takes the column to the next multiple of four.
function indentOf(prefix: string) {
  let column = 0;
  for (const ch of prefix.slice(prefix.lastIndexOf(">") + 1)) column = ch === "\t" ? column + 4 - (column % 4) : column + 1;
  return column;
}

/** A table row's cells, as GFM counts them: outer pipes aside, split at every pipe not escaped. */
function cellCount(line: string) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).length;
}

/**
 * The prefix the lines share, from the ones with text (a blank line carries none of its own); null where one of them
 * has a quote marker more than that, which would be a block of another depth.
 */
function sharedPrefix(lines: string[]): string | null {
  const prefixes = lines.filter((l) => l.slice(quoteAndIndent.exec(l)![0].length).trim() !== "").map((l) => quoteAndIndent.exec(l)![0]);
  if (prefixes.length === 0) return "";
  let common = prefixes[0];
  for (const p of prefixes) while (!p.startsWith(common)) common = common.slice(0, -1);
  return prefixes.every((p) => !p.slice(common.length).includes(">")) ? common : null;
}

/** Where a code line's container ends: `depth` quote markers, then whitespace up to the fence's `indent` columns. */
function containerOf(line: string, depth: number, indent: number): string {
  let at = 0;
  for (let d = 0; d < depth; d++) {
    const marker = /^[ \t]*>/.exec(line.slice(at));
    if (!marker) return line.slice(0, at);
    at += marker[0].length;
  }
  for (let column = 0; at < line.length && (line[at] === " " || line[at] === "\t"); at++) {
    column = line[at] === "\t" ? column + 4 - (column % 4) : column + 1;
    if (column > indent) break;
  }
  return line.slice(0, at);
}

/**
 * The prefix a code block's lines share: their container's only (its quote markers and indentation), never the code's
 * own text, so `>>> ` stays a prompt and `    ` the code's indentation. Null where the lines with code don't share
 * one, or a blank line has more than it.
 */
function codePrefix(lines: string[], depth: number, indent: number): string | null {
  const containers = lines.map((l) => containerOf(l, depth, indent));
  const prefix = containers.find((c, i) => lines[i].slice(c.length).trim() !== "") ?? containers[0];
  const shared = containers.every((c, i) => (lines[i].slice(c.length).trim() !== "" ? c === prefix : prefix.startsWith(c)));
  return shared ? prefix : null;
}

/** A fenced block's lines: its opening fence, its closing one (null where its container or the note ends it) and its language. */
type Fence = { open: number; close: number | null; language: string };

// Fenced code, as its lines' container prefixes leave it; a fence ends with its container (a quote less deep).
function codeLines(lines: string[]) {
  let fence: (Fence & { mark: string; size: number; depth: number }) | null = null;
  const fences: Fence[] = [];
  const code = lines.map((line, i) => {
    const prefix = containerPrefix.exec(line)![0];
    const content = line.slice(prefix.length);
    if (fence && depthOf(prefix) < fence.depth) fence = null;
    if (fence) {
      const close = /^(`{3,}|~{3,})[ \t\r]*$/.exec(content);
      if (close && close[1][0] === fence.mark && close[1].length >= fence.size) {
        fence.close = i;
        fence = null;
      }
      return true;
    }
    const open = codeFence.exec(content);
    if (open) {
      // The info string's first word, as the renderer takes the language; a backtick fence's info has no backtick.
      const info = content.slice(open[1].length).trim();
      const language = open[1][0] === "`" && info.includes("`") ? "" : info.split(/[ \t]/)[0];
      fence = { open: i, close: null, language, mark: open[1][0], size: open[1].length, depth: depthOf(prefix) };
      fences.push(fence);
    }
    return !!open;
  });
  return { code, fences };
}

function find(source: string): Found[] {
  // The note as the renderer reads it: comments masked, the front matter out of it; offsets and lines as they were.
  const { source: masked, mask } = maskComments(source);
  const lines = masked.split("\n");
  const frontmatter = frontmatterEnd(lines);
  for (let i = 0; i <= frontmatter; i++) lines[i] = " ".repeat(lines[i].length);
  const view = lines.join("\n");
  const starts: number[] = [];
  lines.reduce((at, line) => (starts.push(at), at + line.length + 1), 0);
  const lineEnd = (i: number) => starts[i] + lines[i].length - (lines[i].endsWith("\r") ? 1 : 0);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const found: Found[] = [];

  const formulas: Formula[] = [];
  prepareMath(view, formulas);
  const inMaths = new Array<boolean>(lines.length).fill(false);
  for (const f of formulas) {
    if (f.kind === "fenced") {
      for (let i = f.open; i <= f.close; i++) inMaths[i] = true;
      // An empty block has no LaTeX to open; Insert formula writes a new one.
      if (f.close === f.open + 1) continue;
      const prefix = sharedPrefix(lines.slice(f.open + 1, f.close));
      if (prefix === null) continue;
      const start = starts[f.open + 1] + Math.min(prefix.length, lines[f.open + 1].length);
      const fence = starts[f.open] + containerPrefix.exec(lines[f.open])![0].length;
      found.push({ block: { kind: "math-block", start, end: lineEnd(f.close - 1), prefix }, from: fence, to: lineEnd(f.close) });
    } else {
      const first = lineOf(f.open);
      const last = lineOf(f.close);
      const own = quoteAndIndent.exec(lines[first])![0];
      const prefix = last > first ? sharedPrefix(lines.slice(first + 1, last + 1)) : own;
      // Its lines after the first are in the first's quote, at the first's depth.
      if (prefix === null || depthOf(prefix) !== depthOf(own)) continue;
      const kind = f.alone ? "math-block" : "math-inline";
      found.push({ block: { kind, start: f.open + f.length, end: f.close, prefix }, from: f.open, to: f.close + f.length });
    }
  }

  const { code, fences } = codeLines(lines);
  for (const { open, close, language } of fences) {
    // Only a closed block with code: an empty one has none to open, and one its container ends can't be written back exactly.
    if ((language !== "python" && language !== "py") || close === null || close === open + 1) continue;
    const own = containerPrefix.exec(lines[open])![0];
    const prefix = codePrefix(lines.slice(open + 1, close), depthOf(own), indentOf(own));
    if (prefix === null) continue;
    const start = starts[open + 1] + Math.min(prefix.length, lines[open + 1].length);
    const fence = starts[open] + own.length;
    found.push({ block: { kind: "python", start, end: lineEnd(close - 1), prefix }, from: fence, to: lineEnd(close) });
  }

  const split = (i: number) => {
    const prefix = quoteAndIndent.exec(lines[i])![0];
    return { prefix, content: lines[i].slice(prefix.length) };
  };
  for (let i = 0; i + 1 < lines.length; i++) {
    if (code[i] || code[i + 1] || inMaths[i] || inMaths[i + 1]) continue;
    const header = split(i);
    const delimiter = split(i + 1);
    if (!header.content.includes("|") || !isDelimiterRow(delimiter.content) || cellCount(header.content) !== cellCount(delimiter.content)) continue;
    // A lazy line outside the quote is no row of it; a table on a list item's line or as indented code isn't offered.
    const depth = depthOf(header.prefix);
    if (depthOf(delimiter.prefix) !== depth || listItem.test(header.content) || indentOf(header.prefix) >= 4) continue;
    // GFM's rows: every line until a blank one or another block, a line without pipes included.
    let end = i + 2;
    for (; end < lines.length && !code[end] && !inMaths[end]; end++) {
      const row = split(end);
      if (depthOf(row.prefix) !== depth || row.content.trim() === "" || heading.test(row.content) || listItem.test(row.content) || codeFence.test(row.content)) break;
    }
    if (end > i + 2 && blockId.test(split(end - 1).content)) end--;
    // Its settings comment, ending on the line above, in the same quote and indentation (spec §4.7).
    let first = i;
    if (i > 0 && !code[i - 1] && !inMaths[i - 1] && split(i - 1).prefix === header.prefix && isClose(split(i - 1).content)) {
      for (let j = i - 2; j >= Math.max(0, i - MAX_LINES); j--) {
        // Its YAML is indented past the prefix, which the lines share.
        const line = split(j);
        if (code[j] || inMaths[j] || !lines[j].startsWith(header.prefix) || depthOf(line.prefix) !== depth || isClose(line.content)) break;
        if (isOpen(line.content)) {
          if (line.prefix !== header.prefix) break;
          if (readSettings(lines.slice(j + 1, i - 1).map((l) => l.slice(header.prefix.length).replace(/\r$/, ""))) !== null) first = j;
          break;
        }
      }
    }
    const prefix = sharedPrefix(lines.slice(first, end));
    if (prefix !== null) found.push({ block: { kind: "table", start: starts[first] + prefix.length, end: lineEnd(end - 1), prefix }, from: starts[first], to: lineEnd(end - 1) });
    i = end - 1;
  }

  // What a comment reaches into is the renderer's no more, and the editor's neither.
  return mask === null ? found : found.filter((f) => !view.slice(f.from, f.to).includes(mask));
}

// The blocks of the text last asked about: a caret moving over the same text only searches.
let last: { source: string; found: Found[] } | null = null;

/** Every block that holds the selection `from`–`to`, outermost first: a formula in a table's cell is in both. */
export function blocksAt(source: string, from: number, to = from): Block[] {
  if (last?.source !== source) last = { source, found: find(source) };
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return last.found
    .filter((f) => f.from <= lo && hi <= f.to)
    .sort((a, b) => b.to - b.from - (a.to - a.from))
    .map((f) => f.block);
}

/** The note's tables, in note order. */
export function tableBlocks(source: string): Block[] {
  if (last?.source !== source) last = { source, found: find(source) };
  return last.found.filter((f) => f.block.kind === "table").map((f) => f.block).sort((a, b) => a.start - b.start);
}

/** The note's formulas, displays and inline ones, in note order. */
export function formulaBlocks(source: string): Block[] {
  if (last?.source !== source) last = { source, found: find(source) };
  return last.found.filter((f) => f.block.kind === "math-block" || f.block.kind === "math-inline").map((f) => f.block).sort((a, b) => a.start - b.start);
}

/** Whether the line at `offset` is front matter or fenced code, where pasted text stays text. */
export function inCodeOrFrontmatter(source: string, offset: number): boolean {
  const lines = source.split("\n");
  const line = source.slice(0, offset).split("\n").length - 1;
  return line <= frontmatterEnd(lines) || codeLines(lines).code[line];
}

/** The innermost block that holds the selection, or null (spec §3.2). */
export const blockAt = (source: string, from: number, to = from): Block | null => blocksAt(source, from, to).at(-1) ?? null;

/** The block's text as its editor gets it: without the prefix its lines share. */
export const blockText = (source: string, { start, end, prefix }: Pick<Block, "start" | "end" | "prefix">) =>
  source
    .slice(start, end)
    .split("\n")
    .map((line, i) => (i === 0 ? line : line.slice(prefix.length)))
    .join("\n");

/** An editor's text as it goes into the note: the prefix put back on every line after the first. */
export const withPrefix = (text: string, prefix: string) => text.split("\n").join(`\n${prefix}`);
