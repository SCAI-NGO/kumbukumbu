// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where the reader is, for the outline beside the note: the source line of the last heading at or above the top of the
 * visible text (0 above the first). At the end of the note the last headings can't scroll up to the top, so there it is
 * the last heading in view. A heading jumped to from the outline holds until the text scrolls away from where the jump
 * left it: it may have stopped short of the top, with a later heading in view below it.
 */
export function readingLine(
  headings: Iterable<{ line: number; top: number }>,
  view: { top: number; bottom: number; scrollTop: number; atEnd: boolean },
  jumped?: { line: number; scrollTop: number } | null,
): number {
  if (jumped && Math.abs(view.scrollTop - jumped.scrollTop) <= 1) return jumped.line;
  const below = view.atEnd ? view.bottom : view.top;
  let line = 0;
  for (const h of headings) {
    if (h.top > below) break;
    line = h.line;
  }
  return line;
}
