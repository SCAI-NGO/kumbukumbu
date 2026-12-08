// SPDX-License-Identifier: AGPL-3.0-or-later
// What spell checking leaves alone (ADR 0119): what isn't prose, where every word would be underlined.

import { frontmatterEnd } from "../frontmatterText";

/** Inline spans that aren't prose; the first alternative that matches at a place wins. */
const inline = new RegExp(
  [
    /(`+)[^`\n]+?\1/.source, // inline code
    /\$\$[^$]+?\$\$/.source, // a formula on its own
    /\$(?=\S)[^$\n]*?\S\$(?!\d)|\$[^\s$]\$(?!\d)/.source, // an inline formula, not "$5 and $6"
    /<!--[\s\S]*?-->/.source, // an HTML comment
    /%%[\s\S]*?%%/.source, // an Obsidian comment
    /!?\[\[[^\]\n]*\]\]/.source, // a wikilink or an embed
    /\[\^[^\]\n]+\]/.source, // a footnote mark
    /(?<=\])\([^)\n]*\)/.source, // a link's destination
    /<[a-z][a-z0-9+.-]*:[^>\s]*>/.source, // an autolink
    /\b(?:https?|ftp|mailto):[^\s<>]*[^\s<>.,;:!?)\]'"]/.source, // a bare URL
    /\bwww\.[^\s<>]*[^\s<>.,;:!?)\]'"]/.source,
    /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.source, // an address
    String.raw`(?<=^|\s)#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*`, // a tag (a heading's # has a space after it)
    /(?<=\s)\^[A-Za-z0-9-]+$/.source, // a block id
    /<\/?[a-z][^>\n]*>/.source, // an HTML tag
  ].join("|"),
  "gimu",
);

/** The ranges of the text spell checking leaves alone, in order and apart. */
export function noSpellRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const lines = text.split("\n");
  const starts: number[] = [];
  lines.reduce((at, line) => (starts.push(at), at + line.length + 1), 0);
  const lineEnd = (i: number) => starts[i] + lines[i].replace(/\r$/, "").length;

  const fm = frontmatterEnd(lines.map((l) => l.replace(/\r$/, "")));
  if (fm > 0) ranges.push([0, lineEnd(fm)]);
  for (let i = fm + 1; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (!open) continue;
    let j = i + 1;
    while (j < lines.length) {
      const c = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[j]);
      if (c && c[1][0] === open[1][0] && c[1].length >= open[1].length) break;
      j++;
    }
    j = Math.min(j, lines.length - 1);
    ranges.push([starts[i], lineEnd(j)]);
    i = j;
  }

  const blocks = [...ranges];
  const inBlock = (at: number) => blocks.some(([from, to]) => at >= from && at < to);
  for (const m of text.matchAll(inline)) {
    const from = m.index;
    if (!inBlock(from)) ranges.push([from, from + m[0].length]);
  }
  return ranges.sort((a, b) => a[0] - b[0]).reduce<[number, number][]>((merged, r) => {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
    return merged;
  }, []);
}
