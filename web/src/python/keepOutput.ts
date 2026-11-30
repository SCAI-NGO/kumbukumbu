// SPDX-License-Identifier: AGPL-3.0-or-later
// Keep output (preview spec §5.3): a block's output as plain Markdown right after the block. No React, no network of its
// own: what writes is handed in, so the order (figures, then the note) can be tested.
import { inVault, folderOf, vaultOf } from "../api/paths";
import type { PutResult } from "../upload/putFile";
import type { OutputItem } from "./PythonOutput";

type Figure = Extract<OutputItem, { kind: "figure" }>;
type Table = Extract<OutputItem, { kind: "table" }>;

/**
 * Text from Python as Markdown text: line breaks as spaces, and what Markdown or Obsidian reads as syntax (backslash,
 * backtick, emphasis, brackets and links, `!`, HTML, tags, pipes, strike-through, highlights, maths, comments) escaped,
 * so a value from another note can't embed, link or tag in this one.
 */
const inert = (v: string | number | boolean | null) => (v === null ? "" : typeof v === "boolean" ? (v ? "True" : "False") : String(v)).replace(/\r\n|\r|\n/g, " ").replace(/[\\`*_[\]!<>#|~=$%]/g, "\\$&");

function tableText({ frame }: Table): string {
  const { columns } = frame;
  if (columns.length === 0) return "";
  const rows = columns[0]!.values.length;
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    line(columns.map((c) => inert(c.name))),
    line(columns.map(() => "---")),
    ...Array.from({ length: rows }, (_, r) => line(columns.map((c) => inert(c.values[r] ?? null)))),
  ].join("\n");
}

/** Ends what a keep wrote, so a later keep knows where it stops: a comment, hidden in Read mode and in Obsidian. */
const MARKER = "<!-- end of output -->";

/** A file name as a link target: `#`, `?`, parentheses and spaces can't end or split the link. */
const linkTo = (name: string) => encodeURIComponent(name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));

/**
 * The Markdown of an output: its text in an `output` fence (longer than any backtick run inside), then its tables, then
 * its figures as links to `figureNames` (in the order of the figures), ended by a comment line. Empty for no output.
 * The fence is written even without text: it is what a second keep finds to replace.
 */
export function keptText(items: OutputItem[], figureNames: string[]): string {
  if (items.length === 0) return "";
  const body = items
    .flatMap((i) => (i.kind === "text" ? [i.text] : i.kind === "error" ? [i.traceback] : []))
    .map((t) => t.replace(/\n$/, ""))
    .join("\n");
  const fence = "`".repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map((run) => run.length + 1)));
  const parts = [`${fence}output\n${body === "" ? "" : `${body}\n`}${fence}`];
  for (const item of items) if (item.kind === "table") parts.push(tableText(item));
  const links = items.filter((i): i is Figure => i.kind === "figure").map((f, n) => `![${inert(f.alt)}](${linkTo(figureNames[n] ?? "")})`);
  if (links.length > 0) parts.push(links.join("\n"));
  parts.push(MARKER);
  return parts.filter((p) => p !== "").join("\n\n");
}

/** The PNG's file name: the note's name, the block's number and the figure's, all 1-based. */
export const figureName = (noteName: string, block: number, figure: number) => `${noteName}-output-${block}-${figure}.png`;

const outputFence = /^[ \t]{0,3}(`{3,})output[ \t]*$/;
const tableRow = /^[ \t]{0,3}\|/;
const spaceOrTab = (c: string | undefined) => c === " " || c === "\t";

/**
 * Whether a line is an image link alone, as `/^[ \t]{0,3}!\[.*\]\(.*\)[ \t]*$/` reads it, by index: the pattern would
 * look for the closing parenthesis from each `](` to the line's end again.
 */
function imageLine(line: string) {
  if (/[\r\u2028\u2029]/.test(line)) return false;
  let from = 0;
  while (from < 3 && spaceOrTab(line[from])) from++;
  if (!line.startsWith("![", from)) return false;
  let to = line.length;
  while (to > from + 2 && spaceOrTab(line[to - 1])) to--;
  return line[to - 1] === ")" && line.lastIndexOf("](", to - 3) >= from + 2;
}

/**
 * Writes `kept` right after the block ending at `blockEnd` (an offset in `note`), in the note's own line ending and
 * inside the block's container (the prefix of its closing line: a quote's `> `, a list item's indentation). It takes
 * the output a keep wrote there, from its fence through its end marker, with only the tables and image links a keep
 * writes in between; a fence without its marker (edited by hand) is replaced alone. Nothing after the marker is ever
 * taken. Else it is inserted after one blank line.
 */
export function replaceOutput(note: string, blockEnd: number, kept: string): string {
  const head = note.slice(0, blockEnd);
  const rest = note.slice(blockEnd);
  const prefix = /^[ \t>]*/.exec(head.slice(head.lastIndexOf("\n") + 1))![0];
  const eol = /^[^\n]*?(\r?\n)/.exec(rest)?.[1] ?? (note.includes("\r\n") ? "\r\n" : "\n");
  // The remains of the block's last line, then the lines below it, each as the container's own text and its offset.
  const lines: { text: string | null; at: number; to: number }[] = [];
  for (let at = 0; at <= rest.length; ) {
    const nl = rest.indexOf("\n", at);
    const raw = rest.slice(at, nl === -1 ? rest.length : nl).replace(/\r$/, "");
    const text = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw.trim() === prefix.trim() ? "" : null;
    lines.push({ text, at, to: at + raw.length });
    if (nl === -1) break;
    at = nl + 1;
  }
  const blank = (i: number) => lines[i]!.text !== null && lines[i]!.text!.trim() === "";
  const next = (from: number) => {
    let i = from;
    while (i < lines.length && blank(i)) i++;
    return i;
  };
  const is = (i: number, re: RegExp | ((line: string) => boolean)) =>
    i < lines.length && lines[i]!.text !== null && (typeof re === "function" ? re(lines[i]!.text!) : re.test(lines[i]!.text!));
  let end = -1; // offset in `rest` of the end of the last line taken
  const first = next(1);
  const open = first < lines.length && lines[first]!.text !== null ? outputFence.exec(lines[first]!.text!) : null;
  if (open) {
    const close = new RegExp(`^[ \\t]{0,3}\`{${open[1]!.length},}[ \\t]*$`);
    let j = first + 1;
    while (j < lines.length && !is(j, close)) j++;
    if (j < lines.length) {
      end = lines[j]!.to;
      // Only what a keep writes may lie between the fence and the marker; the marker makes it all one output.
      let k = next(j + 1);
      for (;;) {
        if (lines[k]?.text?.trim() === MARKER) {
          end = lines[k]!.to;
          break;
        }
        if (is(k, tableRow)) while (is(k, tableRow)) k++;
        else if (is(k, imageLine)) while (is(k, imageLine)) k++;
        else break;
        k = next(k);
      }
    }
  }
  const after = end === -1 ? rest.replace(/^[^\n]*\n?/, "") : rest.slice(end).replace(/^\r?\n/, "");
  const apart = prefix.trimEnd();
  const wrote = kept.split("\n").map((l) => (l === "" ? apart : prefix + l));
  const firstAfter = after.split("\n")[0]!.replace(/\r$/, "");
  const sets = after === "" ? "" : firstAfter.trim() === "" || firstAfter.trim() === apart.trim() ? "" : `${apart}${eol}`;
  return `${head}${eol}${apart}${eol}${wrote.join(eol)}${eol}${sets}${after}`;
}

type Saved = { saved: { content: string; version: string } } | { conflict: { content: string; version: string } };

/** What a keep came to: `conflict` means the note changed since it was read, and the app already holds the newer one. */
export type Kept = { kind: "empty" } | { kind: "kept" } | { kind: "conflict" };

/**
 * Keeps `items` as block `block`'s output in `note` (the note as read, `end` the block's end in its content): the
 * figures' PNGs first, next to the note (an existing file is replaced at its version), then one write of the note at
 * its version. A figure that can't be saved throws, before the note is touched.
 */
export async function keepOutput(
  items: OutputItem[],
  o: {
    path: string;
    block: number;
    end: number;
    note: { content: string; version: string };
    putFile(vault: string, path: string, body: Uint8Array, version?: string): Promise<PutResult>;
    save(content: string, version: string): Promise<Saved>;
  },
): Promise<Kept> {
  if (items.length === 0) return { kind: "empty" };
  const noteName = o.path.slice(o.path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
  const folder = inVault(folderOf(o.path));
  const names: string[] = [];
  for (const item of items) {
    if (item.kind !== "figure") continue;
    const name = figureName(noteName, o.block, names.length + 1);
    const file = folder === "" ? name : `${folder}/${name}`;
    const bytes = new Uint8Array(item.png);
    const put = await o.putFile(vaultOf(o.path), file, bytes, undefined);
    if (put.kind === "conflict" && (await o.putFile(vaultOf(o.path), file, bytes, put.current.version)).kind === "conflict") return { kind: "conflict" };
    names.push(name);
  }
  const content = replaceOutput(o.note.content, o.end, keptText(items, names));
  const result = await o.save(content, o.note.version);
  return "conflict" in result ? { kind: "conflict" } : { kind: "kept" };
}
