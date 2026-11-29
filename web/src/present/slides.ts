// SPDX-License-Identifier: AGPL-3.0-or-later
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { maskedBody } from "../note/comments";

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

/**
 * The note cut into slides at its thematic breaks (`---`, `***`, `___`) as Markdown parses them: at the top level only,
 * so a `---` in code, maths, a comment, a list or a quote stays where it is, a setext heading's underline is no break,
 * and the frontmatter is left out. Parts with nothing in them (a break at the start or the end, two in a row) are no
 * slides. Each slide is the body with the other slides' lines left empty, so its lines keep their numbers; `starts`
 * are their 1-based first lines; `mask` is the comments' mask, for MarkdownView.
 */
export function slidesOf(note: string): { slides: string[]; starts: number[]; mask: string | null } {
  const { body, mask } = maskedBody(note);
  const lines = body.split("\n");
  // 0-based lines of the breaks, at the top level of the tree.
  const breaks = parser
    .parse(body)
    .children.filter((node) => node.type === "thematicBreak" && node.position)
    .map((node) => node.position!.start.line - 1);
  const slides: string[] = [];
  const starts: number[] = [];
  let from = 0;
  for (const to of [...breaks, lines.length]) {
    const part = lines.slice(from, to);
    // Without its comments' mask, a part that holds only a comment holds nothing.
    if (part.some((l) => (mask ? l.split(mask).join("") : l).trim() !== "")) {
      slides.push(lines.map((l, i) => (i >= from && i < to ? l : "")).join("\n"));
      starts.push(from + part.findIndex((l) => l.trim() !== "") + 1);
    }
    from = to + 1;
  }
  return { slides, starts, mask };
}

/** The slide that holds the note's 1-based `line`: the last one starting at or before it, else the first. */
export function slideAt(starts: number[], line: number): number {
  let at = 0;
  starts.forEach((start, i) => {
    if (start <= line) at = i;
  });
  return at;
}
