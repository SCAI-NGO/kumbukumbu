// SPDX-License-Identifier: LGPL-3.0-or-later
// The pieces of a note's text the link parsers share, as the server reads them (Kumbu.Core Sh/Lines, Sections/Outline).

/** Splits on "\n"; one trailing newline ends the last line rather than adding an empty one. */
export function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

// The info string runs to the end of the line, \r included: `.` stops at a \r, which would leave a CRLF note's fences unseen.
const FENCE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;

/** Which lines belong to fenced code blocks (``` or ~~~), the fence lines included. */
export function codeLines(lines: readonly string[]): boolean[] {
  return fences(lines).code;
}

/**
 * `codeLines`, and for each line the fence of the block open before it (null outside code): a piece of a code block,
 * without its opening fence, is told as code by it.
 */
export function fences(lines: readonly string[]): { code: boolean[]; open: Array<string | null> } {
  const code: boolean[] = [];
  const open: Array<string | null> = [];
  let fence: string | null = null;
  for (const line of lines) {
    open.push(fence);
    const f = FENCE.exec(line);
    // A backtick fence's info string holds no backtick (CommonMark): "``` a`b" opens nothing.
    if (f && !(fence === null && f[1]![0] === "`" && f[2]!.includes("`"))) {
      const marker = f[1]!;
      code.push(true);
      if (fence === null) fence = marker;
      // A closing fence uses the same character, at least as many times, and nothing after it.
      else if (marker[0] === fence[0] && marker.length >= fence.length && f[2]!.trim().length === 0) fence = null;
      continue;
    }
    code.push(fence !== null);
  }
  return { code, open };
}

/**
 * The line after YAML frontmatter ("---" on the first line up to the next "---" or "..."), or 0; also 0 when its
 * lines, each with its line break, hold more than `limit` characters.
 */
export function frontmatterEnd(lines: readonly string[], limit = Infinity): number {
  if (lines.length === 0 || trimEnd(lines[0]!) !== "---") return 0;
  let length = lines[0]!.length + 1;
  for (let i = 1; i < lines.length; i++) {
    length += lines[i]!.length + 1;
    if (length > limit) return 0;
    const line = trimEnd(lines[i]!);
    if (line === "---" || line === "...") return i + 1;
  }
  return 0;
}

/** Inline code: a run of backticks up to the next run of the same length; in order, in one pass. */
export function codeSpans(line: string): Array<[start: number, end: number]> {
  const runs = [...line.matchAll(/`+/g)];
  // Each run's next run of the same length, found from the right.
  const next = new Array<number>(runs.length);
  const seen = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    next[i] = seen.get(runs[i]![0].length) ?? -1;
    seen.set(runs[i]![0].length, i);
  }
  const spans: Array<[number, number]> = [];
  for (let i = 0; i < runs.length; i++) {
    const j = next[i]!;
    if (j < 0) continue;
    spans.push([runs[i]!.index, runs[j]!.index + runs[j]![0].length]);
    i = j;
  }
  return spans;
}

// .NET's char.IsWhiteSpace, which string.Trim uses: unlike JavaScript's trim, it keeps U+FEFF and takes U+0085.
function isSpace(code: number): boolean {
  return (code >= 0x09 && code <= 0x0d) || code === 0x20 || code === 0x85 || code === 0xa0 || code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
}

/** char.IsWhiteSpace, for one UTF-16 code unit. */
export function isWhiteSpace(char: string): boolean {
  return char.length === 1 && isSpace(char.charCodeAt(0));
}

/** string.Trim() as the server trims. */
export function trim(text: string): string {
  let start = 0;
  while (start < text.length && isSpace(text.charCodeAt(start))) start++;
  return trimEnd(text.slice(start));
}

function trimEnd(text: string): string {
  let end = text.length;
  while (end > 0 && isSpace(text.charCodeAt(end - 1))) end--;
  return text.slice(0, end);
}

const ASCII = /^[\x00-\x7f]*$/;

/**
 * The key OrdinalIgnoreCase compares by: each character upper-cased on its own. A character whose upper case is longer
 * ("ß" → "SS") stays as it is, so the key keeps the text's length, as .NET's simple case mapping does.
 */
export function foldCase(text: string): string {
  if (ASCII.test(text)) return text.toUpperCase();
  let folded = "";
  for (const c of text) {
    const upper = c.toUpperCase();
    folded += upper.length === c.length ? upper : c;
  }
  return folded;
}
