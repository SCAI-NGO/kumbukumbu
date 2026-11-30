// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Edit } from "./textEdit";
import { splitFrontmatter } from "./properties";

/**
 * The editor toolbar's formats (toolbars spec §3). Every one reads and writes plain Markdown, never HTML: each takes the
 * text, the selection and what to do, and answers the edit. Each is a toggle: on a format that is there, it takes it off.
 */

export type Inline = "bold" | "italic" | "strike" | "highlight" | "code";
export type Block = "bullet" | "numbered" | "task";

const marker: Record<Inline, string> = { bold: "**", italic: "*", strike: "~~", highlight: "==", code: "`" };

/** An inline format's span on one line: its opening and its closing marker, as [from, to) offsets in the line. */
type Span = { kind: Inline; open: [number, number]; close: [number, number] };

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/**
 * The inline spans of a line, as far as a toolbar needs them: code spans first (nothing inside one counts), then `~~`
 * and `==` pairs, then `*` and `_` runs paired as CommonMark does in the plain cases (`***x***` is both, an `_` inside a
 * word is none).
 */
export function spans(line: string): Span[] {
  const out: Span[] = [];
  // The code spans masked in one pass: masking each in turn would copy the line once a span.
  let masked = "";
  let at = 0;
  for (const m of line.matchAll(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)) {
    const n = m[1].length;
    out.push({ kind: "code", open: [m.index, m.index + n], close: [m.index + m[0].length - n, m.index + m[0].length] });
    masked += line.slice(at, m.index) + "\u0000".repeat(m[0].length);
    at = m.index + m[0].length;
  }
  masked += line.slice(at);
  for (const [kind, mark] of [
    ["strike", "~"],
    ["highlight", "="],
  ] as const)
    for (const [from, to] of pairs(masked, mark)) out.push({ kind, open: [from, from + 2], close: [to - 2, to] });

  type Run = { ch: string; pos: number; len: number; left: number };
  // The open runs, a stack for each character.
  const stacks: Record<string, Run[]> = { "*": [], _: [] };
  for (const m of masked.matchAll(/\*+|_+/g)) {
    const run: Run = { ch: m[0][0], pos: m.index, len: m[0].length, left: m[0].length };
    const before = masked[m.index - 1];
    const after = masked[m.index + run.len];
    let canOpen = !isSpace(after);
    let canClose = !isSpace(before);
    if (run.ch === "_") {
      canOpen &&= !isWordChar(before);
      canClose &&= !isWordChar(after);
    }
    let used = 0;
    const own = stacks[run.ch];
    const other = stacks[run.ch === "*" ? "_" : "*"];
    while (canClose && run.left > 0) {
      const opener = own.at(-1);
      if (!opener) break;
      const take = opener.left >= 2 && run.left >= 2 ? 2 : 1;
      const openEnd = opener.pos + opener.left;
      const closeStart = run.pos + used;
      out.push({ kind: take === 2 ? "bold" : "italic", open: [openEnd - take, openEnd], close: [closeStart, closeStart + take] });
      opener.left -= take;
      run.left -= take;
      used += take;
      if (opener.left === 0) own.pop();
      // The openers inside a pair can't close outside it.
      while (other.length > 0 && other.at(-1)!.pos > opener.pos) other.pop();
    }
    if (run.left > 0 && canOpen) {
      // What is left of the run opens from its inner end.
      run.pos += used;
      own.push(run);
    }
  }
  return out;
}

/** Characters `.` in a pattern doesn't take. */
const lineBreak = /[\n\r\u2028\u2029]/;

/**
 * The `~~…~~` (or `==…==`) pairs of a line as `/~~(?!\s)(.+?)(?<!\s)~~/g` finds them, as [from, to) offsets, in one pass:
 * the pattern would look for a closing mark from each opening one to the line's end again.
 */
function pairs(line: string, mark: string): [number, number][] {
  // Where a closing mark may start (two marks, no space before them), and the line breaks no pair spans.
  const closers: number[] = [];
  const breaks: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === mark && line[i + 1] === mark && i > 0 && !isSpace(line[i - 1])) closers.push(i);
    if (lineBreak.test(line[i])) breaks.push(i);
  }
  const out: [number, number][] = [];
  let c = 0;
  let b = 0;
  for (let i = 0; i + 1 < line.length; ) {
    if (line[i] !== mark || line[i + 1] !== mark || isSpace(line[i + 2])) {
      i++;
      continue;
    }
    // The first closing mark past one character of text, unless a line break comes first.
    while (c < closers.length && closers[c] < i + 3) c++;
    while (b < breaks.length && breaks[b] < i + 2) b++;
    if (c < closers.length && (b === breaks.length || closers[c] < breaks[b])) {
      out.push([i, closers[c] + 2]);
      i = closers[c] + 2;
    } else i++;
  }
  return out;
}

/** The line around `pos`: where it starts and ends in `value`. */
function lineAt(value: string, pos: number) {
  const from = value.lastIndexOf("\n", pos - 1) + 1;
  const next = value.indexOf("\n", pos);
  return { from, to: next < 0 ? value.length : next };
}

/** The lines the selection touches, as offsets and text. */
function linesOf(value: string, start: number, end: number) {
  const from = lineAt(value, start).from;
  const to = lineAt(value, end).to;
  return { from, to, lines: value.slice(from, to).split("\n") };
}

/** An edit with what it doesn't change trimmed off its ends, so the browser's undo takes back just the change. */
function edit(value: string, from: number, to: number, text: string, selStart: number, selEnd: number): Edit {
  const old = value.slice(from, to);
  let head = 0;
  while (head < old.length && head < text.length && old[head] === text[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < text.length - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  return { start: from + head, end: to - tail, text: text.slice(head, text.length - tail), selStart, selEnd };
}

/** Where `pos` lands once the ranges are cut out (a position inside a cut lands at its start). */
const shift = (pos: number, cuts: [number, number][]) => pos - cuts.reduce((n, [a, b]) => n + (pos <= a ? 0 : Math.min(pos, b) - a), 0);
const cut = (line: string, cuts: [number, number][]) => {
  // In one pass: cutting each out in turn would copy the line once a cut.
  let out = "";
  let at = 0;
  for (const [a, b] of [...cuts].sort((x, y) => x[0] - y[0])) {
    if (a > at) out += line.slice(at, a);
    at = Math.max(at, b);
  }
  return out + line.slice(at);
};

/** The innermost span of `kind` holding [s, e] of the line, or holding exactly that with its markers. */
function around(line: string, s: number, e: number, kind: Inline): Span | undefined {
  return spans(line)
    .filter((sp) => sp.kind === kind && ((sp.open[1] <= s && e <= sp.close[0]) || (sp.open[0] === s && sp.close[1] === e)))
    .sort((a, b) => a.close[1] - a.open[0] - (b.close[1] - b.open[0]))[0];
}

/** [s, e] without the spaces and inline markers at its edges, for a selection that took them along. */
function inner(line: string, s: number, e: number): [number, number] {
  while (s < e && /[\s*_~=`]/.test(line[s])) s++;
  while (e > s && /[\s*_~=`]/.test(line[e - 1])) e--;
  return [s, e];
}

/** The span of `kind` the piece [s, e] of a line is in: as it is, or without the markers it took along. */
function heldBy(line: string, s: number, e: number, kind: Inline): Span | undefined {
  return around(line, s, e, kind) ?? (s === e ? undefined : around(line, ...inner(line, s, e), kind));
}

/** The word around the caret in a line, or null. */
function wordAt(line: string, at: number): [number, number] | null {
  const w = /[\p{L}\p{N}'’-]/u;
  let a = at;
  let b = at;
  while (a > 0 && w.test(line[a - 1])) a--;
  while (b < line.length && w.test(line[b])) b++;
  return a < b ? [a, b] : null;
}

/** Bold, italic, strikethrough, highlight or inline code on the selection, the word at the caret, or empty at the caret. */
export function toggleInline(value: string, start: number, end: number, kind: Inline): Edit {
  const m = marker[kind];
  const { from, to, lines } = linesOf(value, start, end);
  let offset = from;
  // Each line's piece of the selection, in the line's own offsets.
  const pieces = lines.map((line) => {
    const s = Math.max(start - offset, 0);
    const e = Math.min(end - offset, line.length);
    const base = offset;
    offset += line.length + 1;
    return { line, s, e, base };
  });
  const filled = pieces.filter((p) => p.line.slice(p.s, p.e).trim() !== "" || pieces.length === 1);
  // A caret between a pair of empty markers (as the toolbar leaves them): the pair goes again.
  if (start === end) {
    const { from: lf, to: lt } = lineAt(value, start);
    if (value.slice(start - m.length, start) === m && value.slice(start, start + m.length) === m && start - m.length >= lf && start + m.length <= lt)
      return edit(value, start - m.length, start + m.length, "", start - m.length, start - m.length);
  }
  const off = filled.every((p) => heldBy(p.line, p.s, p.e, kind));

  let selStart = start;
  let selEnd = end;
  const mapStart = (p: (typeof pieces)[number], f: (x: number) => number) => {
    if (start >= p.base && start <= p.base + p.line.length) selStart = start + (f(start - p.base) - (start - p.base)) + delta;
    if (end >= p.base && end <= p.base + p.line.length) selEnd = end + (f(end - p.base) - (end - p.base)) + delta;
  };
  let delta = 0;
  const out = pieces.map((p) => {
    if (!filled.includes(p)) return p.line;
    let next: string;
    let f: (x: number) => number;
    if (off) {
      const sp = heldBy(p.line, p.s, p.e, kind)!;
      const cuts = [sp.open, sp.close];
      next = cut(p.line, cuts);
      f = (x) => shift(x, cuts);
    } else {
      let [a, b] = [p.s, p.e];
      if (a === b) [a, b] = wordAt(p.line, a) ?? [a, a];
      else {
        while (a < b && /\s/.test(p.line[a])) a++;
        while (b > a && /\s/.test(p.line[b - 1])) b--;
      }
      next = p.line.slice(0, a) + m + p.line.slice(a, b) + m + p.line.slice(b);
      f = (x) => (x < a ? x : x <= b ? x + m.length : x + 2 * m.length);
      // A selection's edge in the spaces outside goes in to the text, so the marked text stays selected.
      if (p.s !== p.e) {
        const g = f;
        f = (x) => (x <= a ? a + m.length : x >= b ? b + m.length : g(x));
      }
    }
    mapStart(p, f);
    delta += next.length - p.line.length;
    return next;
  });
  return edit(value, from, to, out.join("\n"), selStart, selEnd);
}

// A line's parts: its quote markers, its indent, its list marker (with a task's box), its heading, the rest.
const quoteRe = /^(?:> ?)+/;
const listRe = /^(\s*)(?:([-*+]) \[[ xX]\] |([-*+]) |(\d+)[.)] )/;
const headingRe = /^(#{1,6})(?:[ \t]+|$)/;

function parts(line: string) {
  const quote = quoteRe.exec(line)?.[0] ?? "";
  const rest = line.slice(quote.length);
  const list = listRe.exec(rest);
  const indent = list ? list[1] : (/^\s*/.exec(rest)?.[0] ?? "");
  const block: Block | null = !list ? null : list[2] ? "task" : list[3] ? "bullet" : "numbered";
  const body = rest.slice(list ? list[0].length : indent.length);
  return { quote, indent, block, body };
}

const listMarker = (kind: Block, n: number) => (kind === "bullet" ? "- " : kind === "task" ? "- [ ] " : `${n}. `);

/** Rewrites each line by `f`, keeping the selection where it was in the text (a caret in a removed prefix goes to its end). */
function perLine(value: string, start: number, end: number, f: (line: string, i: number) => { line: string; prefixOld: number; prefixNew: number }): Edit {
  const { from, to, lines } = linesOf(value, start, end);
  let base = from;
  let delta = 0;
  let selStart = start;
  let selEnd = end;
  const out = lines.map((line, i) => {
    const r = f(line, i);
    const move = (pos: number) => {
      const x = pos - base;
      // A selection from a line's start keeps the whole line, its new prefix included.
      if (pos === start && start !== end && x === 0) return base + delta;
      return pos + delta + (x <= r.prefixOld ? r.prefixNew - x : r.prefixNew - r.prefixOld);
    };
    if (start >= base && start <= base + line.length) selStart = move(start);
    if (end >= base && end <= base + line.length) selEnd = move(end);
    // An unchanged line keeps a caret where it was.
    if (r.line === line) {
      if (start >= base && start <= base + line.length) selStart = start + delta;
      if (end >= base && end <= base + line.length) selEnd = end + delta;
    }
    delta += r.line.length - line.length;
    base += line.length + 1;
    return r.line;
  });
  return edit(value, from, to, out.join("\n"), selStart, selEnd);
}

/** The line's heading level (0 for a paragraph). */
const levelOf = (line: string) => headingRe.exec(line)?.[1].length ?? 0;

/** Paragraph (0) or H1 … H6 for the lines touched; the level a line has already makes it a paragraph again. */
export function setHeading(value: string, start: number, end: number, level: number): Edit {
  const { lines } = linesOf(value, start, end);
  const target = lines.every((l) => levelOf(l) === level) ? 0 : level;
  return perLine(value, start, end, (line) => {
    const old = headingRe.exec(line)?.[0] ?? "";
    if (lines.length > 1 && line.trim() === "") return { line, prefixOld: 0, prefixNew: 0 };
    const head = target > 0 ? "#".repeat(target) + " " : "";
    return { line: head + line.slice(old.length), prefixOld: old.length, prefixNew: head.length };
  });
}

/** A bullet, numbered or task list, or a quote, on the lines touched, or off where every line has it already. */
export function toggleBlock(value: string, start: number, end: number, kind: Block | "quote"): Edit {
  const { lines } = linesOf(value, start, end);
  const filled = lines.filter((l) => l.trim() !== "" || lines.length === 1);
  if (kind === "quote") {
    const off = lines.every((l) => quoteRe.test(l));
    return perLine(value, start, end, (line) => {
      if (off) {
        const q = /^> ?/.exec(line)![0];
        return { line: line.slice(q.length), prefixOld: q.length, prefixNew: 0 };
      }
      return { line: "> " + line, prefixOld: 0, prefixNew: 2 };
    });
  }
  const off = filled.every((l) => parts(l).block === kind);
  let n = 0;
  return perLine(value, start, end, (line) => {
    if (!filled.includes(line) && line.trim() === "") return { line, prefixOld: 0, prefixNew: 0 };
    const p = parts(line);
    const prefixOld = line.length - p.body.length;
    const mark = off ? "" : listMarker(kind, ++n);
    const head = p.quote + p.indent + mark;
    return { line: head + p.body, prefixOld, prefixNew: head.length };
  });
}

const calloutRe = /^> ?\[!([\w-]+)\]([+-]?)[ \t]*/;

/** The quote block around line `i` of `lines`: its first and last line. */
function quoteBlock(lines: string[], i: number): [number, number] | null {
  if (!quoteRe.test(lines[i] ?? "")) return null;
  let a = i;
  let b = i;
  while (a > 0 && quoteRe.test(lines[a - 1])) a--;
  while (b < lines.length - 1 && quoteRe.test(lines[b + 1])) b++;
  return [a, b];
}

/**
 * A callout (`> [!type]`) of the lines touched; in one of another type its type changes, its title and fold kept; in one
 * of this type the callout comes off, its title kept as a line of its own.
 */
export function toggleCallout(value: string, start: number, end: number, type: string): Edit {
  const all = value.split("\n");
  const row = value.slice(0, start).split("\n").length - 1;
  const block = quoteBlock(all, row);
  const head = block ? calloutRe.exec(all[block[0]]) : null;
  const offsetOf = (line: number) => all.slice(0, line).reduce((n, l) => n + l.length + 1, 0);

  if (block && head) {
    const [a, b] = block;
    const from = offsetOf(a);
    const to = offsetOf(b) + all[b].length;
    if (head[1].toLowerCase() !== type.toLowerCase()) {
      const at = from + head[0].indexOf("[!") + 2;
      const d = type.length - head[1].length;
      const move = (p: number) => (p >= at + head[1].length ? p + d : p);
      return edit(value, from, to, value.slice(from, at) + type + value.slice(at + head[1].length, to), move(start), move(end));
    }
    // Off: the head line goes (its title stays as a line), the rest loses one level of quote.
    const title = all[a].slice(head[0].length);
    const body = all.slice(a + 1, b + 1);
    const lines = [...(title ? [title] : []), ...body.map((l) => l.replace(/^> ?/, ""))];
    const map = (p: number) => {
      let base = from;
      let out = from;
      for (let i = a; i <= b; i++) {
        const line = all[i];
        const cutLen = i === a ? head[0].length : (/^> ?/.exec(line)?.[0].length ?? 0);
        if (p <= base + line.length) return out + Math.max(0, p - base - cutLen);
        if (i > a || title) out += line.length - cutLen + 1;
        base += line.length + 1;
      }
      return out;
    };
    return edit(value, from, to, lines.join("\n"), map(start), map(end));
  }

  const { from, to, lines } = linesOf(value, start, end);
  if (lines.every((l) => quoteRe.test(l))) {
    const qa = quoteBlock(all, row)![0];
    const at = offsetOf(qa);
    const text = `> [!${type}]\n`;
    return edit(value, at, at, text, start + text.length, end + text.length);
  }
  const text = `> [!${type}]\n` + lines.map((l) => "> " + l).join("\n");
  const firstLen = `> [!${type}]\n`.length;
  // Each line before the selection's edge gained "> ".
  const move = (p: number) => p + firstLen + 2 * (value.slice(from, p).split("\n").length);
  return edit(value, from, to, text, move(start), move(end));
}

/** A link as the pattern's match: the whole, a wiki link's target and text, a Markdown link's text and url (undefined where not matched). */
type Link = string[] & { index: number };

/**
 * The wiki links (`[[target]]`, `[[target|text]]`) and Markdown links (`[text](url)`) on a line, as
 * `/\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]|(?<!!)\[([^\]\n]*)\]\(([^)\n]*)\)/g` finds them, in one pass: the pattern
 * would look for the closing bracket from each `[` to the line's end again.
 */
function links(line: string): Link[] {
  const n = line.length;
  // From each offset, the next character that ends a part (the line's length where none does).
  const next = (stops: string) => {
    const at = new Int32Array(n + 1).fill(n);
    for (let i = n - 1; i >= 0; i--) at[i] = stops.includes(line[i]) ? i : at[i + 1];
    return at;
  };
  const target = next("]|\n");
  const text = next("]\n");
  const url = next(")\n");
  const out: Link[] = [];
  for (let i = 0; i < n; ) {
    let end = -1;
    let groups: (string | undefined)[] = [];
    if (line[i] === "[" && line[i + 1] === "[") {
      const k = target[i + 2];
      if (k > i + 2 && line[k] === "]" && line[k + 1] === "]") [end, groups] = [k + 2, [line.slice(i + 2, k), undefined]];
      else if (k > i + 2 && line[k] === "|") {
        const q = text[k + 1];
        if (line[q] === "]" && line[q + 1] === "]") [end, groups] = [q + 2, [line.slice(i + 2, k), line.slice(k + 1, q)]];
      }
    }
    if (end < 0 && line[i] === "[" && line[i - 1] !== "!") {
      const k = text[i + 1];
      const q = line[k] === "]" && line[k + 1] === "(" ? url[k + 2] : n;
      if (line[q] === ")") [end, groups] = [q + 1, [undefined, undefined, line.slice(i + 1, k), line.slice(k + 2, q)]];
    }
    if (end < 0) i++;
    else {
      out.push(Object.assign([line.slice(i, end), ...groups] as string[], { index: i }));
      i = end;
    }
  }
  return out;
}

/** A wiki link around the selection or the word at the caret (`[[|]]` at a caret elsewhere); in a link, its text alone. */
export function toggleLink(value: string, start: number, end: number): Edit {
  const { from, to } = lineAt(value, start);
  const line = value.slice(from, to);
  const s = start - from;
  const e = Math.min(end, to) - from;
  for (const m of links(line)) {
    if (!(m.index <= s && e <= m.index + m[0].length)) continue;
    const text = m[1] !== undefined ? (m[2] ?? m[1]) : m[3];
    const textAt = m[1] !== undefined ? m.index + 2 + (m[2] !== undefined ? m[1].length + 1 : 0) : m.index + 1;
    const map = (p: number) => from + m.index + Math.min(Math.max(p - textAt, 0), text.length);
    return edit(value, from + m.index, from + m.index + m[0].length, text, map(s), map(e));
  }
  let [a, b] = [s, e];
  if (a === b) [a, b] = wordAt(line, a) ?? [a, a];
  const map = (p: number) => from + (p < a ? p : p <= b ? p + 2 : p + 4);
  return edit(value, from + a, from + b, `[[${line.slice(a, b)}]]`, map(s), map(e));
}

const fenceRe = /^(?:> ?)*\s{0,3}(`{3,}|~{3,})/;

/** The fenced code block around line `row`, as its fence lines, or null. */
function fenceAround(lines: string[], row: number): [number, number] | null {
  let open: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (!fenceRe.test(lines[i])) continue;
    if (open === null) open = i;
    else {
      if (open <= row && row <= i) return [open, i];
      open = null;
    }
  }
  return null;
}

/** A fenced code block around the lines touched (around an empty line, the caret inside), or its fences off again. */
export function toggleCodeBlock(value: string, start: number, end: number): Edit {
  const all = value.split("\n");
  const row = value.slice(0, start).split("\n").length - 1;
  const fence = fenceAround(all, row);
  if (fence) {
    const [a, b] = fence;
    const offsetOf = (line: number) => all.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    const from = offsetOf(a);
    const to = offsetOf(b) + all[b].length;
    const inner = all.slice(a + 1, b).join("\n");
    const lead = all[a].length + 1;
    const map = (p: number) => from + Math.min(Math.max(p - from - lead, 0), inner.length);
    return edit(value, from, to, inner, map(start), map(end));
  }
  const { from, to } = linesOf(value, start, end);
  return edit(value, from, to, "```\n" + value.slice(from, to) + "\n```", start + 4, end + 4);
}

/** Every inline format off what the selection touches (the line at a bare caret): bold, italic, strike, highlight, code, Markdown links. Wiki links stay. */
export function clearFormatting(value: string, start: number, end: number): Edit {
  const bare = start === end;
  return perLineCuts(value, start, end, (line, s, e) => {
    const [a, b] = bare ? [0, line.length] : [s, e];
    const cuts: [number, number][] = [];
    for (const sp of spans(line)) if (sp.open[0] < b && sp.close[1] > a) cuts.push(sp.open, sp.close);
    for (const m of links(line)) {
      if (m[1] !== undefined || !(m.index < b && m.index + m[0].length > a)) continue;
      cuts.push([m.index, m.index + 1], [m.index + 1 + m[3].length, m.index + m[0].length]);
    }
    return cuts;
  });
}

/** Cuts ranges out of each line touched, the selection moved along. */
function perLineCuts(value: string, start: number, end: number, f: (line: string, s: number, e: number) => [number, number][]): Edit {
  const { from, to, lines } = linesOf(value, start, end);
  let base = from;
  let delta = 0;
  let selStart = start;
  let selEnd = end;
  const out = lines.map((line) => {
    const s = Math.max(start - base, 0);
    const e = Math.min(end - base, line.length);
    const cuts = f(line, s, e);
    if (start >= base && start <= base + line.length) selStart = base + delta + shift(start - base, cuts);
    if (end >= base && end <= base + line.length) selEnd = base + delta + shift(end - base, cuts);
    const next = cut(line, cuts);
    delta += next.length - line.length;
    base += line.length + 1;
    return next;
  });
  return edit(value, from, to, out.join("\n"), selStart, selEnd);
}

/** What the toolbar shows as on at the caret (or the selection's start). */
export function formatState(value: string, start: number, end: number) {
  const { from, to } = lineAt(value, start);
  const line = value.slice(from, to);
  const s = start - from;
  const e = Math.min(end, to) - from;
  const all = value.split("\n");
  const row = value.slice(0, start).split("\n").length - 1;
  const codeBlock = fenceAround(all, row) !== null;
  const inline = new Set<Inline>(codeBlock ? [] : spans(line).filter((sp) => sp.open[1] <= s && e <= sp.close[0]).map((sp) => sp.kind));
  const block = quoteBlock(all, row);
  const head = block ? calloutRe.exec(all[block[0]]) : null;
  const p = parts(line);
  return {
    inline,
    heading: codeBlock ? 0 : levelOf(line),
    block: codeBlock ? null : p.block,
    quote: p.quote !== "",
    callout: head ? head[1].toLowerCase() : null,
    link: links(line).some((m) => m.index < s + (s === e ? 0 : 1) && s <= m.index + m[0].length && e <= m.index + m[0].length && s > m.index),
    codeBlock,
    frontmatter: splitFrontmatter(value).frontmatter !== null,
  };
}

const stub = "---\ntags: []\n---\n";

/** A properties block at the very top, with an empty `tags` list as its stub (Obsidian reads it too), the caret in the
 * list; for a note without frontmatter, as `formatState(…).frontmatter` says. */
export const addFrontmatter = (): Edit => ({ start: 0, end: 0, text: stub, selStart: stub.indexOf("]"), selEnd: stub.indexOf("]") });
