// SPDX-License-Identifier: AGPL-3.0-or-later
// Keep output (preview spec §5.3): a block's output as plain Markdown right after the block. No React, no network of its
// own: what writes is handed in, so the order (figures, then the note) can be tested.
import { inVault, folderOf, vaultOf } from "../api/paths";
import type { PutResult } from "../upload/putFile";
import type { OutputItem } from "./PythonOutput";

type Figure = Extract<OutputItem, { kind: "figure" }>;
type Table = Extract<OutputItem, { kind: "table" }>;

/** A cell in a Markdown table: pipes escaped, line breaks as spaces. */
const cell = (v: Table["frame"]["columns"][number]["values"][number] | string) => (v === null ? "" : typeof v === "boolean" ? (v ? "True" : "False") : String(v)).replace(/\|/g, "\\|").replace(/\r\n|\r|\n/g, " ");

function tableText({ frame }: Table): string {
  const { columns } = frame;
  if (columns.length === 0) return "";
  const rows = columns[0]!.values.length;
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    line(columns.map((c) => cell(c.name))),
    line(columns.map(() => "---")),
    ...Array.from({ length: rows }, (_, r) => line(columns.map((c) => cell(c.values[r] ?? null)))),
  ].join("\n");
}

/**
 * The Markdown of an output: its text in an `output` fence (longer than any backtick run inside), then its tables, then
 * its figures as links to `figureNames` (in the order of the figures). Empty for no output. The fence is written even
 * without text: it is what a second keep finds to replace.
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
  const links = items
    .filter((i): i is Figure => i.kind === "figure")
    .map((f, n) => `![${f.alt.replace(/\r\n|\r|\n/g, " ").replace(/[[\]]/g, "\\$&")}](${encodeURI(figureNames[n] ?? "")})`);
  if (links.length > 0) parts.push(links.join("\n"));
  return parts.filter((p) => p !== "").join("\n\n");
}

/** The PNG's file name: the note's name, the block's number and the figure's, all 1-based. */
export const figureName = (noteName: string, block: number, figure: number) => `${noteName}-output-${block}-${figure}.png`;

const outputFence = /^[ \t]{0,3}(`{3,})output[ \t]*$/;
const tableRow = /^[ \t]{0,3}\|/;
const imageLine = /^[ \t]{0,3}!\[.*\]\(.*\)[ \t]*$/;

/**
 * Writes `kept` right after the block ending at `blockEnd` (an offset in `note`): in place of the output block already
 * there, with the tables and image links that follow it up to the first line that is none of these, else after one
 * blank line. Without the fence nothing is taken: a table of the note's own is never replaced.
 */
export function replaceOutput(note: string, blockEnd: number, kept: string): string {
  const head = note.slice(0, blockEnd);
  const rest = note.slice(blockEnd);
  // The remains of the block's last line, then the lines below it, each with its offset in `rest`.
  const lines: { text: string; at: number }[] = [];
  for (let at = 0; at <= rest.length; ) {
    const nl = rest.indexOf("\n", at);
    const to = nl === -1 ? rest.length : nl;
    lines.push({ text: rest.slice(at, to), at });
    if (nl === -1) break;
    at = nl + 1;
  }
  const next = (from: number) => {
    let i = from;
    while (i < lines.length && lines[i]!.text.trim() === "") i++;
    return i;
  };
  let end = -1; // offset in `rest` of the end of the last line taken
  let i = next(1);
  const open = i < lines.length ? outputFence.exec(lines[i]!.text) : null;
  if (open) {
    const close = new RegExp(`^[ \\t]{0,3}\`{${open[1]!.length},}[ \\t]*$`);
    let j = i + 1;
    while (j < lines.length && !close.test(lines[j]!.text)) j++;
    if (j < lines.length) {
      end = lines[j]!.at + lines[j]!.text.length;
      i = j + 1;
      for (;;) {
        // Tables and image links, each with the blank lines before it; a table runs to its last row.
        let k = next(i);
        if (k >= lines.length) break;
        if (tableRow.test(lines[k]!.text)) {
          while (k < lines.length && tableRow.test(lines[k]!.text)) k++;
        } else if (imageLine.test(lines[k]!.text)) {
          while (k < lines.length && imageLine.test(lines[k]!.text)) k++;
        } else break;
        end = lines[k - 1]!.at + lines[k - 1]!.text.length;
        i = k;
      }
    }
  }
  const after = end === -1 ? rest.replace(/^[^\n]*\n?/, "") : rest.slice(end).replace(/^\n/, "");
  // The kept text ends its line; what follows is set off by a blank line, and the note's end stays one newline.
  return `${head}\n\n${kept}\n${after === "" ? "" : after.startsWith("\n") ? after : `\n${after}`}`;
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
    if (put.kind === "conflict") await o.putFile(vaultOf(o.path), file, bytes, put.current.version);
    names.push(name);
  }
  const content = replaceOutput(o.note.content, o.end, keptText(items, names));
  const result = await o.save(content, o.note.version);
  return "conflict" in result ? { kind: "conflict" } : { kind: "kept" };
}
