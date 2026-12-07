// SPDX-License-Identifier: AGPL-3.0-or-later

const elementOf = (node: Node) => (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement);

/**
 * What a selection in Read mode comments on (teamwork design §1.2): its text, and the 1-based end line of the outermost
 * block that holds its end, which the comment goes under. Null for nothing selected, for a selection that leaves the
 * note's text in `article` or reaches into an embed, and for one outside every block (the properties).
 */
export function commentTarget(range: Range, article: HTMLElement): { excerpt: string; end: number } | null {
  const excerpt = range.toString();
  if (range.collapsed || excerpt.trim() === "") return null;
  const start = elementOf(range.startContainer);
  const last = elementOf(range.endContainer);
  if (!start || !last || !article.contains(start) || !article.contains(last)) return null;
  if (start.closest(".k-embed") || last.closest(".k-embed")) return null;
  let end: number | null = null;
  for (let e: Element | null = last; e && e !== article; e = e.parentElement) {
    const line = (e as HTMLElement).dataset?.lineEnd;
    if (line !== undefined) end = Number(line);
  }
  return end === null || !Number.isFinite(end) ? null : { excerpt, end };
}
