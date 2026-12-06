// SPDX-License-Identifier: AGPL-3.0-or-later
// What Read mode's copy buttons copy (read view actions spec): a heading's section, a link to it, a table, a formula's place.
import { blockText, formulaBlocks } from "./blocks/blockAt";
import { writeCsv, type Delimiter } from "./blocks/csv";
import { csvRows } from "./blocks/csvFormulas";
import { computeNote } from "./blocks/tableFormulas";
import { maskComments } from "./comments";
import { headingLink, outline } from "./outline";
import { splitFrontmatter } from "./properties";

// The note's headings, its lines counted from the note's start (the body keeps them, front matter lines empty).
const headingsOf = (content: string) => outline(splitFrontmatter(content).body);

/**
 * The section under the heading on `line` (1-based) as Markdown: from the heading to the next of the same or a higher
 * level, so its subsections come along. Without the comments the view hides: a line that was only comment goes. Null
 * where no heading is on that line.
 */
export function sectionText(content: string, line: number): string | null {
  const headings = headingsOf(content);
  const at = headings.findIndex((h) => h.line === line);
  if (at < 0) return null;
  const end = headings.slice(at + 1).find((h) => h.level <= headings[at].level)?.line ?? Infinity;
  const { source, mask } = maskComments(content);
  const written = content.split("\n");
  const kept = source
    .split("\n")
    .flatMap((l, i) => {
      if (i + 1 < line || i + 1 >= end) return [];
      if (mask === null || !l.includes(mask)) return [l];
      const shown = l.split(mask).join("");
      return shown.trim() === "" && written[i].trim() !== "" ? [] : [shown];
    });
  return kept.join("\n").replace(/\s+$/, "");
}

/**
 * A wiki link to the heading on `line`, from the note's own link (`[[Plan]]`): `[[Plan#Sterne]]`. Where the note has
 * another heading of that text, Obsidian would take the first, so the headings above it go in front, as Obsidian reads
 * a path: `[[Plan#Die Welt#Sterne]]`. The note's first H1 is its title: its link is the note's own.
 */
export function sectionLink(content: string, line: number, noteLink: string): string | null {
  const headings = headingsOf(content);
  const at = headings.findIndex((h) => h.line === line);
  if (at < 0) return null;
  if (headings.findIndex((h) => h.level === 1) === at) return noteLink;
  const own = headingLink(headings[at].text);
  const path = [own];
  if (headings.some((h, i) => i !== at && headingLink(h.text).toLowerCase() === own.toLowerCase())) {
    let level = headings[at].level;
    for (let i = at - 1; i >= 0; i--) {
      if (headings[i].level >= level) continue;
      path.unshift(headingLink(headings[i].text));
      level = headings[i].level;
    }
  }
  return `${noteLink.slice(0, -2)}#${path.join("#")}]]`;
}

/**
 * The table whose lines include `line` (its header's or its settings comment's), as the note writes it and as CSV: its
 * formula columns as Read mode computes them, a cell a spreadsheet would run guarded. Null where no table is there.
 */
export function tableCopy(content: string, line: number): { markdown: string; csv(delimiter: Delimiter): string } | null {
  const { tables, results } = computeNote(content);
  const index = tables.findIndex((t) => {
    const first = content.slice(0, t.block.start).split("\n").length;
    return first <= line && line <= t.headerLine;
  });
  if (index < 0) return null;
  const { block, table } = tables[index];
  return {
    markdown: blockText(content, block),
    csv: (delimiter) => {
      const { rows } = csvRows(table, results?.[index] ?? null, { decimalComma: delimiter === ";", summary: false, formulas: false });
      // No byte order mark and no last line end in a clipboard: those are for a file.
      return writeCsv(rows, delimiter).slice(1).replace(/\r\n$/, "");
    },
  };
}

/**
 * Where the formula with LaTeX `latex` starts in the note, the `nth` (from 0) of that LaTeX on lines `from` to `to`
 * (1-based, a rendered block's): where an editor opens it. Null where it isn't found.
 */
export function formulaOffset(content: string, from: number, to: number, latex: string, nth: number): number | null {
  const lineAt = (offset: number) => content.slice(0, offset).split("\n").length;
  const same = formulaBlocks(content).filter((b) => {
    const line = lineAt(b.start);
    return line >= from && line <= to && blockText(content, b).trim() === latex.trim();
  });
  return same[nth]?.start ?? null;
}
