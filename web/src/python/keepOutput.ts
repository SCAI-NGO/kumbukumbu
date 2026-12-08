// SPDX-License-Identifier: AGPL-3.0-or-later
// Keep output (preview spec §5.3): a block's output as plain Markdown right after the block. No React, no network of its
// own: what writes is handed in, so the order (figures, then the note) can be tested.
import { inVault, folderOf, vaultOf } from "../api/paths";
import { formatLocale, i18n } from "../i18n/i18n";
import { embedTarget, newBlockId } from "../note/blocks/chartBlock";
import { chartWritten, serialiseTable } from "../note/blocks/tableModel";
import { frameTable, KEPT_ROWS, safeChart, thinnedRows } from "./frameTable";
import type { PutResult } from "../upload/putFile";
import { decodeSources, encodeSources, type Source } from "./provenance";
import type { OutputItem } from "./PythonOutput";

type Figure = Extract<OutputItem, { kind: "figure" }>;
type ChartItem = Extract<OutputItem, { kind: "chart" }>;

/** Where a kept chart's block points: the note as an embed names it, and a fresh block id for each chart, in order. */
export type ChartTargets = { target: string; ids: string[] };

/**
 * A chart kept (ADR 0113): its data as a table, at most `KEPT_ROWS` rows (thinned with LTTB, which the output's text
 * says), its block id under it, and a `kumbu:chart` block naming it in this note, so the chart stays live.
 */
function chartText(item: ChartItem, target: string, id: string): { text: string; thinned: string | null } {
  const chart = safeChart(item.chart);
  const rows = thinnedRows(item.frame, chart.x, chart.series.map(([n]) => n), KEPT_ROWS) ?? undefined;
  const drawn = frameTable(item.frame, rows, chart);
  // The table as data, without formats or a chart of its own: the block below says how it is drawn.
  const plain = serialiseTable({ ...drawn, chart: null, columns: drawn.columns.map(({ chart: _, axis: __, ...c }) => ({ ...c, format: "" })) });
  const lines = chartWritten(drawn)!.slice(1).map((l) => l.slice(2));
  const count = (n: number) => n.toLocaleString(formatLocale());
  return {
    text: [plain, `^${id}`, ["<!-- kumbu:chart", ...lines, "-->", `![[${target}#^${id}]]`].join("\n")].join("\n\n"),
    thinned: rows ? i18n.t("python.output.thinned", { kept: count(rows.length), total: count(item.frame.columns[0]?.values.length ?? 0) }) : null,
  };
}
type Table = Extract<OutputItem, { kind: "table" }>;

/**
 * Text from Python without what the reader can't see (audit 0.8.0 D6): format and directional characters (zero-width,
 * bidi marks and overrides, the tag block, the soft hyphen), the other default-ignorable ones (variation selectors,
 * Hangul fillers), private-use and unassigned code points, lone surrogates and control characters but tab, line feed
 * and carriage return. Applied where the page takes output in, so what is shown is what Keep output writes. It narrows
 * the channel a block from someone else has into a shared note; it can't close it (spaces inside a line, digits, the
 * order of rows can carry data too), which is why Keep output is for blocks the reader trusts.
 */
export const visible = (text: string) => text.replace(/[\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/gu, "");

/** A value from Python as the table showed it: what can't be seen dropped, runs of white space one space, none at either end. */
export const shown = (v: string | number | boolean | null) =>
  visible(v === null ? "" : typeof v === "boolean" ? (v ? "True" : "False") : String(v))
    .replace(/\s+/g, " ")
    .trim();

/**
 * Text from Python as Markdown text: line breaks as spaces, and what Markdown or Obsidian reads as syntax (backslash,
 * backtick, emphasis, brackets and links, `!`, HTML, tags, pipes, strike-through, highlights, maths, comments) escaped,
 * so a value from another note can't embed, link or tag in this one.
 */
const inert = (v: string | number | boolean | null) => shown(v).replace(/[\\`*_[\]!<>#|~=$%]/g, "\\$&");

// What GFM and Obsidian link without brackets: an address with a scheme, one starting with www., an e-mail address.
const address = /(?:https?|ftp|mailto|xmpp):|www\.|@/i;

/**
 * A table's cell or column name: inert, and one holding an address as code, which links nothing (audit 0.8.0 L8-06):
 * GFM finds bare addresses in the text after escapes are read, so escaping can't stop them. In a code span only a
 * pipe needs its backslash, which the table reads first.
 */
export function cell(v: string | number | boolean | null): string {
  const text = shown(v);
  if (!address.test(text)) return inert(v);
  const ticks = "`".repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${ticks}${pad}${text.replace(/\|/g, "\\|")}${pad}${ticks}`;
}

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
 * What made a run, for its marker (ADR 0105): the hash of the block's code, Python's stack by name and version, and the
 * sources it read through `kumbu.*`.
 */
export type RunAbout = { code: string; with: [string, string][]; read: Source[] };

const iso = (at: Date) => at.toISOString().replace(/\.\d+Z$/, "Z");

/**
 * Ends what a keep wrote, so a later keep knows where it stops: a comment, hidden in Obsidian, and in Read mode, where
 * the output it ends is shown as the block's (remarkPythonOutput). It names the run's time, in UTC to the second, so
 * Read mode can say when the output was made (ADR 0079); then the code's hash, what made it and what it read (ADR 0105),
 * each field left out when it has nothing to say. A marker from before 1.0 names none.
 */
function marker(ran?: Date, about?: RunAbout): string {
  const fields = [
    ran && `ran ${iso(ran)}`,
    about && `code ${about.code}`,
    about && about.with.length > 0 && `with ${about.with.map(([name, version]) => `${name} ${version}`).join(" ")}`,
    about && about.read.length > 0 && `read ${encodeSources(about.read)}`,
  ].filter(Boolean);
  return `<!-- end of output${fields.map((f) => `, ${f}`).join("")} -->`;
}

const markerLine = /^\s*<!-- end of output(?:, ran (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ))?(?:, code ([0-9a-f]{16}))?(?:, with ([^,]*?))?(?:, read ([^,]*?))? -->\s*$/;
const stackWord = /^[A-Za-z0-9._+-]{1,64}$/;

/** What an end marker says: the run's time, the code's hash, what made it and what it read, each null or empty where it doesn't say. */
export type EndMarker = { ran: string | null; code: string | null; with: [string, string][]; read: Source[] };

/** The marker on `line` (alone on it, blanks aside), with what it names; null for any other line. */
export function endMarker(line: string): EndMarker | null {
  const m = markerLine.exec(line);
  if (!m) return null;
  const words = m[3]?.split(" ") ?? [];
  const stack: [string, string][] = [];
  for (let i = 0; i + 1 < words.length; i += 2) if (stackWord.test(words[i]!) && stackWord.test(words[i + 1]!)) stack.push([words[i]!, words[i + 1]!]);
  return { ran: m[1] ?? null, code: m[2] ?? null, with: stack, read: m[4] ? decodeSources(m[4]) : [] };
}

/** A file name as a link target: `#`, `?`, parentheses and spaces can't end or split the link. */
const linkTo = (name: string) => encodeURIComponent(name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));

/**
 * The Markdown of an output: its text in an `output` fence (longer than any backtick run inside), then its tables, then
 * its figures as links to `figureNames` (in the order of the figures), ended by a comment line. Empty for no output.
 * The fence is written even without text: it is what a second keep finds to replace.
 */
export function keptText(items: OutputItem[], figureNames: string[], ran?: Date, charts: ChartTargets = { target: "", ids: [] }, about?: RunAbout): string {
  if (items.length === 0) return "";
  const kept = items.filter((i): i is ChartItem => i.kind === "chart").map((c, n) => chartText(c, charts.target, charts.ids[n] ?? ""));
  const body = items
    .flatMap((i) => (i.kind === "text" ? [i.text] : i.kind === "error" ? [i.traceback] : []))
    // Every line end as one: a lone carriage return would end a quote's or a list item's fence, the lines after it
    // live Markdown.
    .map((t) => t.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\n$/, ""))
    .join("\n")
    // No blanks at a line's end, which nobody sees: trimmed line by line, not by a pattern over the whole text.
    .split("\n")
    .map((line) => visible(line).trimEnd())
    .concat(kept.flatMap((k) => (k.thinned ? [k.thinned] : [])))
    .join("\n")
    .replace(/^\n+/, "");
  const fence = "`".repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map((run) => run.length + 1)));
  const parts = [`${fence}output\n${body === "" ? "" : `${body}\n`}${fence}`];
  for (const item of items) if (item.kind === "table") parts.push(tableText(item));
  parts.push(...kept.map((k) => k.text));
  const links = items.filter((i): i is Figure => i.kind === "figure").map((f, n) => `![${inert(f.alt)}](${linkTo(figureNames[n] ?? "")})`);
  if (links.length > 0) parts.push(links.join("\n"));
  parts.push(marker(ran, about));
  return parts.filter((p) => p !== "").join("\n\n");
}

/** The PNG's file name: the note's name, the block's number and the figure's, all 1-based. */
export const figureName = (noteName: string, block: number, figure: number) => `${noteName}-output-${block}-${figure}.png`;

const outputFence = /^[ \t]{0,3}(`{3,})output[ \t]*$/;
const blockIdLine = /^[ \t]{0,3}\^[A-Za-z0-9-]+[ \t]*$/;
const chartOpen = /^[ \t]{0,3}<!--[ \t]*kumbu:chart[ \t]*(-->)?[ \t]*$/;
const embedLine = /^[ \t]{0,3}!\[\[[^\]\n]+\]\][ \t]*$/;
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

/** The block's container and the kept output after it, as `replaceOutput` takes it: `end` its end in `rest`, -1 for none. */
function outputAt(note: string, blockEnd: number) {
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
        if (lines[k]?.text != null && endMarker(lines[k]!.text!)) {
          end = lines[k]!.to;
          break;
        }
        if (is(k, tableRow)) while (is(k, tableRow)) k++;
        else if (is(k, imageLine)) while (is(k, imageLine)) k++;
        else if (is(k, blockIdLine)) k++;
        else if (is(k, chartOpen)) {
          // A kept chart's block (ADR 0113): its comment through its close, then the embed it draws.
          if (!chartOpen.exec(lines[k]!.text!)![1]) {
            k++;
            while (k < lines.length && lines[k]!.text !== null && lines[k]!.text!.trim() !== "-->") k++;
          }
          if (!is(k + 1, embedLine)) break;
          k += 2;
        } else break;
        k = next(k);
      }
    }
  }
  return { head, rest, prefix, eol, end };
}

/**
 * Writes `kept` right after the block ending at `blockEnd` (an offset in `note`), in the note's own line ending and
 * inside the block's container (the prefix of its closing line: a quote's `> `, a list item's indentation). It takes
 * the output a keep wrote there, from its fence through its end marker, with only the tables and image links a keep
 * writes in between; a fence without its marker (edited by hand) is replaced alone. Nothing after the marker is ever
 * taken. Else it is inserted after one blank line.
 */
export function replaceOutput(note: string, blockEnd: number, kept: string): string {
  const { head, rest, prefix, eol, end } = outputAt(note, blockEnd);
  const after = end === -1 ? rest.replace(/^[^\n]*\n?/, "") : rest.slice(end).replace(/^\r?\n/, "");
  const apart = prefix.trimEnd();
  const wrote = kept.split("\n").map((l) => (l === "" ? apart : prefix + l));
  const firstAfter = after.split("\n")[0]!.replace(/\r$/, "");
  const sets = after === "" ? "" : firstAfter.trim() === "" || firstAfter.trim() === apart.trim() ? "" : `${apart}${eol}`;
  return `${head}${eol}${apart}${eol}${wrote.join(eol)}${eol}${sets}${after}`;
}

/**
 * Writes `text` right below the block ending at `blockEnd`, past its kept output where it has one, inside the block's
 * container and set apart by blank lines (Insert as table, ADR 0113).
 */
export function insertBelow(note: string, blockEnd: number, text: string): string {
  const { end } = outputAt(note, blockEnd);
  return replaceOutput(note, end === -1 ? blockEnd : blockEnd + end, text);
}

type Saved = { saved: { content: string; version: string } } | { conflict: { content: string; version: string } };

/** What a keep came to: `conflict` means the note changed since it was read, and the app already holds the newer one. */
export type Kept = { kind: "empty" } | { kind: "kept" } | { kind: "conflict" };

/**
 * Keeps `items` as block `block`'s output in `note` (the note as read, `end` the block's end in its content), made by
 * the run that ended at `ran`, `about` what made it: the figures' PNGs first, next to the note (an existing file is replaced at its version), then one write of the note at
 * its version. A figure that can't be saved throws, before the note is touched.
 */
export async function keepOutput(
  items: OutputItem[],
  o: {
    path: string;
    block: number;
    end: number;
    ran?: Date;
    about?: RunAbout;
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
  // Each kept chart's table gets a block id the note has nowhere else, and its block names it in this note.
  let taken = o.note.content;
  const ids = items.filter((i) => i.kind === "chart").map(() => {
    const id = newBlockId(taken);
    taken += ` ^${id}`;
    return id;
  });
  const content = replaceOutput(o.note.content, o.end, keptText(items, names, o.ran, { target: embedTarget(o.path), ids }, o.about));
  const result = await o.save(content, o.note.version);
  return "conflict" in result ? { kind: "conflict" } : { kind: "kept" };
}
