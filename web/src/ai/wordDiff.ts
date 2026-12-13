// SPDX-License-Identifier: AGPL-3.0-or-later

/** A run of the newer or older text: the same in both, or only in one. */
export type WordPart = { kind: "same" | "removed" | "added"; text: string };

// As lineDiff: above this many cells the middle counts as replaced whole, so a long note can't take a phone's memory.
const MAX_CELLS = 4_000_000;

/**
 * A word diff by longest common subsequence over words and the spaces between them, the common start and end taken
 * off first; neighbouring parts of one kind are joined, the removed before the added that replaces it.
 */
export function wordDiff(before: string, after: string): WordPart[] {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const n = a.length - start - end;
  const m = b.length - start - end;

  const out: WordPart[] = [];
  const push = (kind: WordPart["kind"], text: string) => {
    const last = out.at(-1);
    if (last?.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  a.slice(0, start).forEach((w) => push("same", w));
  if (n * m > MAX_CELLS) {
    a.slice(start, start + n).forEach((w) => push("removed", w));
    b.slice(start, start + m).forEach((w) => push("added", w));
  } else {
    const lcs = new Uint32Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lcs[i * (m + 1) + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) {
        push("same", a[start + i++]);
        j++;
      } else if (j >= m || (i < n && lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1])) push("removed", a[start + i++]);
      else push("added", b[start + j++]);
    }
  }
  a.slice(a.length - end).forEach((w) => push("same", w));
  return out;
}
