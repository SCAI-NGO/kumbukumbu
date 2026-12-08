// SPDX-License-Identifier: AGPL-3.0-or-later
// Jupyter notebooks to notes and back (Jupyter interop design, ADR 0114). No React, no network: the caller reads and
// writes. A notebook is someone else's file: nothing of it is written as HTML, its outputs go through Keep output's
// writer (keepOutput.keptText), which escapes and drops what nobody sees, as for any kept output.
import { MAX_NOTE_BYTES } from "../upload/planUpload";
import type { Column, Frame } from "../python/columns";
import { endMarker, figureName, keptText } from "../python/keepOutput";
import type { OutputItem } from "../python/PythonOutput";

/** Why a file can't be opened as a note: not JSON, not a notebook, a notebook before nbformat 4, too large for a note. */
export class NotebookError extends Error {
  constructor(readonly reason: "notJson" | "notNotebook" | "version" | "tooLarge") {
    super(`Not a notebook to open: ${reason}`);
  }
}

/** A note made from a notebook: its Markdown, and the files (figures, cell attachments) to write next to it first. */
export interface Imported {
  markdown: string;
  files: { name: string; bytes: Uint8Array }[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** nbformat's multiline string: a string, or a list of strings joined as they are; anything else is none. */
function multiline(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && v.every((s) => typeof s === "string")) return v.join("");
  return null;
}

/** A fence of backticks longer than any run in `text`, at least three. */
const fenceFor = (text: string) => "`".repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));

const block = (info: string, text: string) => {
  const fence = fenceFor(text);
  return `${fence}${info}\n${text === "" ? "" : `${text}\n`}${fence}`;
};

// A terminal's colour and cursor sequences, which tracebacks carry.
const ansi = /\u001b\[[0-?]*[ -/]*[@-~]/g;

/** Base64 as bytes, white space ignored; null for what isn't base64. */
function bytesOf(base64: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(base64.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function base64Of(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * The one table of an HTML output (pandas' DataFrame), its cells as text: the first header row names the columns
 * (the index's is empty), each body row is a row, index included. Null for HTML that is anything else or whose rows
 * don't fit the header. DOMParser runs no script and loads nothing; the HTML itself is never written.
 */
function tableOf(html: string): Frame | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const tables = doc.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const table = tables[0]!;
  const cells = (row: Element) => [...row.children].filter((c) => c.tagName === "TH" || c.tagName === "TD").map((c) => (c.textContent ?? "").trim());
  const head = table.querySelector("thead tr");
  const rows = [...table.querySelectorAll("tbody tr")].map(cells);
  if (!head) return null;
  const names = cells(head);
  if (names.length === 0 || rows.some((r) => r.length !== names.length)) return null;
  const columns: Column[] = names.map((name, i) => ({ name, kind: "text", values: rows.map((r) => r[i]!) }));
  return { columns };
}

const imageTypes = [
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
] as const;

/** A cell attachment's or a figure's own name as a file name: letters, digits, `.`, `-` and `_` only. */
const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_");

/** A file name as a link target, as Keep output writes it. */
const linkTo = (name: string) => encodeURIComponent(name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));

/**
 * A notebook (nbformat 4) as a note named `noteName`: Markdown cells as its text, code cells as fenced blocks in the
 * kernel's language (` ```python `), their outputs as kept output (ADR 0059, 0079: text, pandas tables as Markdown
 * tables, PNG and JPEG figures as files next to the note, the end marker), raw cells as ` ```raw ` blocks, a first raw
 * cell of front matter as the note's. Cells and outputs it can't read are left out. Throws `NotebookError`.
 */
export function notebookToNote(text: string, noteName: string): Imported {
  let book: unknown;
  try {
    book = JSON.parse(text);
  } catch {
    throw new NotebookError("notJson");
  }
  if (!isObject(book) || (typeof book.nbformat !== "number" && !Array.isArray(book.cells))) throw new NotebookError("notNotebook");
  if (book.nbformat !== 4) throw new NotebookError(typeof book.nbformat === "number" ? "version" : "notNotebook");
  if (!Array.isArray(book.cells)) throw new NotebookError("notNotebook");
  const meta = isObject(book.metadata) ? book.metadata : {};
  const spoken = (isObject(meta.kernelspec) && meta.kernelspec.language) || (isObject(meta.language_info) && meta.language_info.name) || "python";
  const language = typeof spoken === "string" && /^[A-Za-z0-9+#_-]{1,32}$/.test(spoken) ? spoken.toLowerCase() : "";

  const parts: string[] = [];
  const files: Imported["files"] = [];
  let blocks = 0;
  book.cells.forEach((cell, n) => {
    if (!isObject(cell)) return;
    const source = multiline(cell.source);
    if (source === null) return;
    if (cell.cell_type === "markdown") {
      let text = source.replace(/^\s*\n/, "").trimEnd();
      if (isObject(cell.attachments))
        for (const [name, bundle] of Object.entries(cell.attachments)) {
          const type = isObject(bundle) ? imageTypes.find(([mime]) => typeof bundle[mime] === "string") : undefined;
          const bytes = type && bytesOf((bundle as Json)[type[0]] as string);
          if (!type || !bytes) continue;
          const own = safeName(name);
          const file = `${noteName}-attachment-${n + 1}-${own}${/\.(png|jpe?g)$/i.test(own) ? "" : `.${type[1]}`}`;
          files.push({ name: file, bytes });
          text = text.split(`attachment:${name}`).join(linkTo(file)).split(`attachment:${encodeURI(name)}`).join(linkTo(file));
        }
      if (text !== "") parts.push(text);
    } else if (cell.cell_type === "raw") {
      const text = source.trimEnd();
      if (parts.length === 0 && /^---\r?\n[\s\S]*\n---$/.test(text)) parts.push(text);
      else if (text !== "") parts.push(block("raw", text));
    } else if (cell.cell_type === "code") {
      const code = source.trimEnd();
      if (code.trim() === "") return;
      blocks++;
      parts.push(block(language, code));
      const { items, names, figures } = outputsOf(Array.isArray(cell.outputs) ? cell.outputs : [], noteName, blocks);
      files.push(...figures);
      const kept = keptText(items, names);
      if (kept !== "") parts.push(kept);
    }
  });
  const markdown = parts.length === 0 ? "" : `${parts.join("\n\n")}\n`;
  if (new TextEncoder().encode(markdown).length > MAX_NOTE_BYTES) throw new NotebookError("tooLarge");
  return { markdown, files };
}

/** A code cell's outputs as Keep output's items, with the figures' files named as Keep output names them. */
function outputsOf(outputs: unknown[], noteName: string, block: number) {
  const items: OutputItem[] = [];
  const names: string[] = [];
  const figures: Imported["files"] = [];
  const say = (text: string, stream: "stdout" | "stderr" | "value") => items.push({ kind: "text", stream, text: text.replace(ansi, "") });
  for (const output of outputs) {
    if (!isObject(output)) continue;
    if (output.output_type === "stream") {
      const text = multiline(output.text);
      if (text !== null) say(text, output.name === "stderr" ? "stderr" : "stdout");
    } else if (output.output_type === "error") {
      const trace = Array.isArray(output.traceback) && output.traceback.every((l) => typeof l === "string") ? output.traceback.join("\n") : `${String(output.ename ?? "Error")}: ${String(output.evalue ?? "")}`;
      items.push({ kind: "error", traceback: trace.replace(ansi, "") });
    } else if ((output.output_type === "execute_result" || output.output_type === "display_data") && isObject(output.data)) {
      const data = output.data;
      const image = imageTypes.find(([mime]) => typeof data[mime] === "string");
      const bytes = image && bytesOf(data[image[0]] as string);
      const html = multiline(data["text/html"]);
      const frame = html === null ? null : tableOf(html);
      const plain = multiline(data["text/plain"]) ?? multiline(data["text/markdown"]);
      if (image && bytes) {
        const name = figureName(noteName, block, names.length + 1).replace(/\.png$/, `.${image[1]}`);
        names.push(name);
        figures.push({ name, bytes });
        items.push({ kind: "figure", url: "", png: new ArrayBuffer(0), alt: `Figure ${names.length}` });
      } else if (frame) {
        const rows = frame.columns[0]!.values.length;
        items.push({ kind: "table", frame, total: rows, totalColumns: frame.columns.length });
      } else if (plain !== null) say(plain, "value");
    }
  }
  return { items, names, figures };
}

const fenceOpen = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
const outputOpen = /^[ \t]{0,3}(`{3,})output[ \t]*$/;
const tableRow = /^[ \t]{0,3}\|/;
const imageLink = /^[ \t]{0,3}!\[(.*)\]\(([^()\s]*)\)[ \t]*$/;
// A kept chart's lines (ADR 0113), as Keep output writes them: the table's block id, the chart's comment, its embed.
const blockIdLine = /^[ \t]{0,3}\^[A-Za-z0-9-]+[ \t]*$/;
const chartOpen = /^[ \t]{0,3}<!--[ \t]*kumbu:chart[ \t]*(-->)?[ \t]*$/;
const embedLine = /^[ \t]{0,3}!\[\[[^\]\n]+\]\][ \t]*$/;

/** nbformat's multiline string as lists it: lines with their line ends, the last without. */
const linesOf = (text: string) => text.split(/(?<=\n)/).filter((l) => l !== "");

type Cell = Json & { cell_type: "markdown" | "code" | "raw" };
const imageMime: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

/**
 * A note as a notebook (nbformat 4.5, Python's kernel), the other way of `notebookToNote`: the text between python
 * blocks as Markdown cells, each ` ```python ` block at the top level as a code cell with its kept output as outputs
 * (the fence's text as stdout, tables as Markdown, figures read by `read` from next to the note, by file name; a kept
 * chart's block and embed are left out, its table is the data), front
 * matter and ` ```raw ` blocks as raw cells. A figure link that leaves the note's folder, or a file `read` can't give,
 * is left out. Answers the notebook's JSON.
 */
export async function noteToNotebook(note: string, read: (name: string) => Promise<Uint8Array | null>): Promise<string> {
  const lines = note.replace(/\r\n?/g, "\n").split("\n");
  const cells: Cell[] = [];
  let text: string[] = [];
  const flush = () => {
    const body = text.join("\n").replace(/^\s*\n/, "").trimEnd();
    if (body !== "") cells.push({ cell_type: "markdown", metadata: {}, source: linesOf(body) });
    text = [];
  };
  let i = 0;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((l, k) => k > 0 && (l.trimEnd() === "---" || l.trimEnd() === "..."));
    if (end > 0) {
      cells.push({ cell_type: "raw", metadata: {}, source: linesOf(lines.slice(0, end + 1).join("\n")) });
      i = end + 1;
    }
  }
  /** The fenced block opening at `from`: its info word, its text, the line after its close. */
  const fenced = (from: number) => {
    const open = fenceOpen.exec(lines[from]!);
    if (!open) return null;
    const close = new RegExp(`^[ \\t]{0,3}${open[1]![0] === "`" ? "`" : "~"}{${open[1]!.length},}[ \\t]*$`);
    let to = from + 1;
    while (to < lines.length && !close.test(lines[to]!)) to++;
    return { info: open[2]!.toLowerCase(), body: lines.slice(from + 1, to).join("\n"), next: to + 1 };
  };
  const skipBlank = (from: number) => {
    while (from < lines.length && lines[from]!.trim() === "") from++;
    return from;
  };
  while (i < lines.length) {
    const fence = fenced(i);
    if (!fence) {
      text.push(lines[i]!);
      i++;
      continue;
    }
    if (fence.info === "raw") {
      flush();
      cells.push({ cell_type: "raw", metadata: {}, source: linesOf(fence.body) });
      i = fence.next;
    } else if (fence.info === "python" || fence.info === "py") {
      flush();
      const outputs: Json[] = [];
      i = fence.next;
      const at = skipBlank(i);
      if (at < lines.length && outputOpen.test(lines[at]!)) {
        const out = fenced(at)!;
        if (out.body !== "") outputs.push({ output_type: "stream", name: "stdout", text: linesOf(`${out.body}\n`) });
        i = out.next;
        // Tables and figures only as part of a kept output, which its end marker closes.
        const kept: Json[] = [];
        let k = skipBlank(i);
        for (;;) {
          if (k < lines.length && endMarker(lines[k]!)) {
            outputs.push(...kept);
            i = k + 1;
            break;
          }
          if (k < lines.length && tableRow.test(lines[k]!)) {
            const rows: string[] = [];
            while (k < lines.length && tableRow.test(lines[k]!)) rows.push(lines[k++]!.trim());
            kept.push({ output_type: "display_data", metadata: {}, data: { "text/markdown": linesOf(rows.join("\n")) } });
          } else if (k < lines.length && blockIdLine.test(lines[k]!)) k++;
          else if (k < lines.length && chartOpen.test(lines[k]!)) {
            // The chart is drawn from the table before it, which goes out as the data.
            if (!chartOpen.exec(lines[k]!)![1]) while (++k < lines.length && lines[k]!.trim() !== "-->");
            if (!(k + 1 < lines.length && embedLine.test(lines[k + 1]!))) break;
            k += 2;
          } else if (k < lines.length && imageLink.test(lines[k]!)) {
            while (k < lines.length && imageLink.test(lines[k]!)) {
              const [, alt, target] = imageLink.exec(lines[k++]!)!;
              const figure = await figureOf(alt!, target!, read);
              if (figure) kept.push(figure);
            }
          } else break;
          k = skipBlank(k);
        }
      }
      cells.push({ cell_type: "code", execution_count: null, metadata: {}, outputs, source: linesOf(fence.body) });
    } else {
      text.push(...lines.slice(i, Math.min(fence.next, lines.length)));
      i = fence.next;
    }
  }
  flush();
  return JSON.stringify(
    {
      cells: cells.map(({ cell_type, ...rest }, n) => ({ cell_type, id: `cell-${n + 1}`, ...rest })),
      metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" }, language_info: { name: "python" } },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    1,
  );
}

/** A kept figure's link as a display output, when it names a file next to the note that `read` gives. */
async function figureOf(alt: string, target: string, read: (name: string) => Promise<Uint8Array | null>): Promise<Json | null> {
  let name: string;
  try {
    name = decodeURIComponent(target);
  } catch {
    return null;
  }
  const mime = imageMime[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
  if (!mime || /[/\\:]/.test(name) || name.startsWith(".")) return null;
  const bytes = await read(name);
  if (!bytes) return null;
  return { output_type: "display_data", metadata: {}, data: { [mime]: base64Of(bytes), "text/plain": [alt.replace(/\\(.)/g, "$1")] } };
}
