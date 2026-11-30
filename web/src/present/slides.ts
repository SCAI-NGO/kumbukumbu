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
 * slides. `slide(i)` is the body with the other slides' lines left empty, so its lines keep their numbers, written when
 * asked for: written ahead, every slide would hold all the note's lines; `starts` are the slides' 1-based first lines,
 * one a slide; `mask` is the comments' mask, for MarkdownView.
 */
export function slidesOf(note: string): { slide(i: number): string; starts: number[]; mask: string | null } {
  const { body, mask } = maskedBody(note);
  const lines = body.split("\n");
  // 0-based lines of the breaks, at the top level of the tree.
  const breaks = parser
    .parse(body)
    .children.filter((node) => node.type === "thematicBreak" && node.position)
    .map((node) => node.position!.start.line - 1);
  const parts: [number, number][] = [];
  const starts: number[] = [];
  let from = 0;
  for (const to of [...breaks, lines.length]) {
    const part = lines.slice(from, to);
    // Without its comments' mask, a part that holds only a comment holds nothing.
    if (part.some((l) => (mask ? l.split(mask).join("") : l).trim() !== "")) {
      parts.push([from, to]);
      starts.push(from + part.findIndex((l) => l.trim() !== "") + 1);
    }
    from = to + 1;
  }
  const slide = (i: number) => {
    const [from, to] = parts[i];
    return "\n".repeat(from) + lines.slice(from, to).join("\n") + "\n".repeat(lines.length - to);
  };
  return { slide, starts, mask };
}

/** The slide that holds the note's 1-based `line`: the last one starting at or before it, else the first. */
export function slideAt(starts: number[], line: number): number {
  let at = 0;
  starts.forEach((start, i) => {
    if (start <= line) at = i;
  });
  return at;
}
