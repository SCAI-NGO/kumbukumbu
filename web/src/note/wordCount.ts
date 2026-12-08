// SPDX-License-Identifier: AGPL-3.0-or-later
import { parseProperties } from "./properties";

/** A note's count: words, characters (graphemes, spaces in, line breaks out) and minutes to read it. */
export type Count = { words: number; characters: number; minutes: number };

/** Words a minute, read silently: the common middle of the estimates. */
const WORDS_PER_MINUTE = 230;

/**
 * The text a reader reads in a note's body (its frontmatter already off): without fenced and inline code, comments
 * (`%%…%%`, `<!-- -->`), embeds, link targets, and Markdown's own marks; a link's text stays.
 */
export function proseOf(body: string): string {
  return (
    body
      // Fenced code, ``` or ~~~, to its closing fence or the end.
      .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm, "")
      .replace(/%%[\s\S]*?(?:%%|$)/g, "")
      .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
      .replace(/(`+)[\s\S]*?\1/g, "")
      // Embeds, wiki or Markdown: an image or a note's text shows, not words of this note.
      .replace(/!\[\[[^\]\n]*\]\]/g, "")
      .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, "")
      // [[target|text]] → text, [[target#h]] → target h.
      .replace(/\[\[([^\]|\n]*)\|([^\]\n]*)\]\]/g, "$2")
      .replace(/\[\[([^\]\n]*)\]\]/g, (_, target: string) => target.replace(/#\^?/g, " "))
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      // Callout heads, task boxes, list marks, quotes, headings, rules, table pipes and emphasis.
      .replace(/^\s*>\s*\[![^\]]*\][+-]?/gm, "")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/gm, "")
      .replace(/^\s*(?:>\s*)+/gm, "")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^\s*(?:[-*_]\s*){3,}$/gm, "")
      .replace(/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/gm, "")
      .replace(/[|*_~=]+/g, " ")
  );
}

const segmenters = new Map<string, Intl.Segmenter>();
const segmenter = (granularity: "word" | "grapheme") => {
  let s = segmenters.get(granularity);
  if (!s) segmenters.set(granularity, (s = new Intl.Segmenter(undefined, { granularity })));
  return s;
};

/** The count of a text as it stands: words by the platform's word segmentation, so scripts without spaces count too. */
export function countText(text: string): Count {
  let words = 0;
  // A hyphenated word (`well-known`) is one, as writers count it; the segmenter splits it at the hyphen.
  let previous: "word" | "hyphen" | "other" = "other";
  let joined = false;
  for (const s of segmenter("word").segment(text)) {
    if (s.isWordLike) {
      if (!(previous === "hyphen" && joined)) words++;
      previous = "word";
      joined = false;
    } else {
      joined = previous === "word" && (s.segment === "-" || s.segment === "‐");
      previous = joined ? "hyphen" : "other";
    }
  }
  let characters = 0;
  for (const s of segmenter("grapheme").segment(text)) if (s.segment !== "\n" && s.segment !== "\r\n") characters++;
  return { words, characters, minutes: words === 0 ? 0 : Math.ceil(words / WORDS_PER_MINUTE) };
}

/** A note body's count, as its reader reads it. */
export const countNote = (body: string): Count => countText(proseOf(body));

/** `word-goal:` of the frontmatter, a positive whole number; null for none or anything else. */
export function wordGoal(frontmatter: string | null): number | null {
  if (frontmatter === null) return null;
  const value = parseProperties(frontmatter)?.find((p) => p.key === "word-goal")?.value;
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return null;
  const goal = Number(value);
  return goal > 0 ? goal : null;
}
