// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Block } from "./blockAt";

/**
 * The formula editor's one value (block editors spec §5.2): the LaTeX as text, which both inputs write and Done
 * writes into the note. It opens verbatim; the field's LaTeX goes into it only from the user's input there, so a field
 * that reads `\frac12` back as `\frac{1}{2}` changes nothing. `report` gets the text, or null while it is the opened one.
 */
export function formulaValue(opened: string, report: (next: string | null) => void) {
  let text = opened;
  const set = (next: string) => {
    text = next;
    report(next === opened ? null : next);
  };
  return {
    get text() {
      return text;
    },
    fromField: set,
    fromText: set,
  };
}

/**
 * Where a new formula goes and how (spec §5.4): `start`–`end` is what Done replaces, `latex` the text the editor
 * starts with (the selection), `wrap` the dollars or fences around the LaTeX.
 */
export type NewFormula = Pick<Block, "start" | "end" | "prefix"> & { kind: "math-block" | "math-inline"; latex: string; wrap(latex: string): string };

// Quote markers and indentation, as `blockAt` takes them for a block's lines.
const quoteAndIndent = /^(?:[ \t]*>)*[ \t]*/;

/**
 * A new formula for the selection `start`–`end` of `source`: a block where the selection has its lines to itself (an
 * empty line, a caret on one, or whole lines), else inline. The selection is its starting LaTeX, as Bold wraps one.
 */
export function newFormula(source: string, start: number, end: number): NewFormula {
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  const next = source.indexOf("\n", end);
  const lineEnd = next < 0 ? source.length : next;
  const cr = source[lineEnd - 1] === "\r" && lineEnd > end ? 1 : 0;
  const prefix = quoteAndIndent.exec(source.slice(lineStart))![0];
  const selected = source.slice(start, end).split("\n");
  // The selection's lines after its first without the prefix they share; where they don't, the prefix stays out.
  const shared = selected.slice(1).every((line) => line.startsWith(prefix)) ? prefix : "";
  const latex = selected.map((line, i) => (i === 0 ? line : line.slice(shared.length))).join("\n");
  const contentStart = lineStart + Math.min(prefix.length, start - lineStart);
  const alone = source.slice(contentStart, start).trim() === "" && source.slice(end, lineEnd).trim() === "";
  if (!alone) return { kind: "math-inline", start, end, prefix: shared, latex, wrap: (l) => `$${l.trim()}$` };
  const eol = cr ? "\r\n" : "\n";
  return { kind: "math-block", start: contentStart, end: lineEnd - cr, prefix, latex, wrap: (l) => `$$${eol}${l}${eol}$$` };
}

/** What Done writes: an existing formula's text as the editor has it; a new one's wrapped, nothing while it is empty. */
export function outcome(next: string | null, fresh?: NewFormula): string | null {
  if (!fresh) return next;
  const latex = next ?? fresh.latex;
  return latex.trim() === "" ? null : fresh.wrap(latex);
}
