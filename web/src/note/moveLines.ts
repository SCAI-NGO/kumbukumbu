// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Edit } from "./textEdit";

const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;

type Line = { from: number; to: number; text: string };

/** The lines of `value`, each with where it starts and ends (without its line break). */
function linesOf(value: string): Line[] {
  const lines: Line[] = [];
  let from = 0;
  for (const text of value.split("\n")) {
    lines.push({ from, to: from + text.length, text });
    from += text.length + 1;
  }
  return lines;
}

const indent = (text: string) => /^\s*/.exec(text)![0].length;
const isItem = (line: Line | undefined) => !!line && ITEM.test(line.text);

/** The last line of the item at `first`, with its children and continuation lines: what is indented further. */
function itemEnd(lines: Line[], first: number): number {
  const own = indent(lines[first].text);
  let last = first;
  for (let i = first + 1; i < lines.length; i++) {
    if (lines[i].text.trim() === "") continue;
    if (indent(lines[i].text) <= own) break;
    last = i;
  }
  return last;
}

/** The first line of the sibling item that ends at `last`, the line above a moved block, or -1. */
function siblingStart(lines: Line[], last: number, own: number): number {
  for (let i = last; i >= 0; i--) {
    if (lines[i].text.trim() === "") continue;
    const depth = indent(lines[i].text);
    if (depth < own) return -1;
    if (depth === own) return isItem(lines[i]) ? i : -1;
  }
  return -1;
}

/**
 * Alt+↑ and Alt+↓ (gap report W8): the lines the selection touches swap with the line above or below; a list item
 * moves with its children past its sibling and the sibling's children, as an outliner moves them. One edit, the
 * selection going with the text; null where nothing can move.
 */
export function moveLines(value: string, start: number, end: number, by: -1 | 1): Edit | null {
  const lines = linesOf(value);
  const lineAt = (offset: number) => lines.findIndex((l) => offset <= l.to);
  let first = lineAt(start);
  let last = lineAt(end);
  if (end > start && last > first && end === lines[last].from) last--;
  if (isItem(lines[first])) last = Math.max(last, itemEnd(lines, last));

  let otherFirst: number;
  let otherLast: number;
  if (by < 0) {
    if (first === 0) return null;
    otherLast = first - 1;
    const sibling = isItem(lines[first]) ? siblingStart(lines, otherLast, indent(lines[first].text)) : -1;
    otherFirst = sibling >= 0 && itemEnd(lines, sibling) === otherLast ? sibling : otherLast;
  } else {
    if (last === lines.length - 1) return null;
    otherFirst = last + 1;
    const sibling = isItem(lines[first]) && isItem(lines[otherFirst]) && indent(lines[otherFirst].text) === indent(lines[first].text);
    otherLast = sibling ? itemEnd(lines, otherFirst) : otherFirst;
  }

  const block = value.slice(lines[first].from, lines[last].to);
  const other = value.slice(lines[otherFirst].from, lines[otherLast].to);
  const from = by < 0 ? lines[otherFirst].from : lines[first].from;
  const to = by < 0 ? lines[last].to : lines[otherLast].to;
  const text = by < 0 ? `${block}\n${other}` : `${other}\n${block}`;
  // The selection keeps its place in the block, which now starts where the range does, or after the other text.
  const shift = by < 0 ? from - lines[first].from : other.length + 1;
  return { start: from, end: to, text, selStart: start + shift, selEnd: end + shift };
}
