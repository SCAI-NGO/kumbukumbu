// SPDX-License-Identifier: AGPL-3.0-or-later
// Surgical writes into a base's YAML (spec 5.5, C8): the editor changes one node and splices the new text into the old
// one at that node's place, so every byte it didn't touch stays as it was: comments, key order, quoting, flow lists,
// blank lines, CRLF, and the expressions the dialog can't read. The `yaml` package only tells where each node is; it
// never writes the document back, as re-serialising would normalise what people wrote.
import { baseBlockLines } from "eidolon-core/query/query";
import { frontmatterEnd, splitLines } from "eidolon-core/links/text";
import { i18n } from "../../i18n/i18n";
import { isAlias, isMap, isPair, isScalar, isSeq, parseDocument, stringify, type Node, type Pair, type YAMLMap, type YAMLSeq } from "yaml";

/** A step into the YAML: a key of a map, or an index of a list (its length appends). */
export type YamlPath = ReadonlyArray<string | number>;
/** A text written in double quotes whatever it holds: where quoting means something (a `meaning.text` literal). */
export type Quoted = { readonly quoted: string };
export type YamlValue = string | number | boolean | null | Quoted | readonly YamlValue[] | { readonly [key: string]: YamlValue };

/** The YAML can't be read, or the path can't be written without touching what isn't the editor's to touch. */
export class BaseYamlError extends Error {}

export const quoted = (text: string): Quoted => ({ quoted: text });

const isQuoted = (v: YamlValue): v is Quoted => typeof v === "object" && v !== null && !Array.isArray(v) && "quoted" in v && Object.keys(v).length === 1;
const isList = (v: YamlValue): v is readonly YamlValue[] => Array.isArray(v);
const isRecord = (v: YamlValue): v is { readonly [key: string]: YamlValue } => typeof v === "object" && v !== null && !isList(v) && !isQuoted(v);
const isFull = (v: YamlValue) => (isList(v) && v.length > 0) || (isRecord(v) && Object.keys(v).length > 0);

/** The value at a path as YAML's texts (every scalar a string, as the engine reads a base), or undefined. */
export function getIn(text: string, path: YamlPath): unknown {
  const { doc } = read(text);
  let node: unknown = doc.contents;
  for (const step of path) {
    if (isSeq(node) && typeof step === "number" && step >= node.items.length) return undefined;
    const next = stepInto(node, step);
    if (next === undefined) return undefined;
    node = next.node;
  }
  return node === null || node === undefined ? undefined : (node as Node).toJS(doc);
}

/** The text with the value at a path set, the keys and items it needs created. Throws `BaseYamlError`. */
export function setIn(text: string, path: YamlPath, value: YamlValue): string {
  const { doc, eol } = read(text);
  const out = new Splicer(text, eol);
  if (doc.contents === null || isEmptyScalar(doc.contents)) {
    const whole = nest(path, value);
    if (!isRecord(whole) && !isList(whole)) throw new BaseYamlError(i18n.t("queries.yaml.notMap"));
    return out.splice(0, text.length, out.block(whole, 0) + (text.endsWith("\n") || text === "" ? eol : ""));
  }
  let node = doc.contents as Node;
  let parent: { pair: Pair; map: YAMLMap } | { seq: YAMLSeq; index: number } | null = null;
  for (let i = 0; i < path.length; i++) {
    const step = path[i]!;
    if (isAlias(node)) throw new BaseYamlError(i18n.t("queries.yaml.alias"));
    if (isEmptyScalar(node) && parent !== null) return replace(out, node, parent, nest(path.slice(i), value));
    const next = stepInto(node, step);
    if (next === undefined) return insert(out, node, step, nest(path.slice(i + 1), value));
    parent = next.parent;
    node = next.node as Node;
  }
  if (parent === null) return out.splice(0, text.length, out.block(value, 0) + (text.endsWith("\n") ? eol : ""));
  if (isAlias(node)) throw new BaseYamlError(i18n.t("queries.yaml.valueAlias"));
  return replace(out, node, parent, value);
}

/** The text without the key or item at a path; the same text when it isn't there. Throws `BaseYamlError`. */
export function removeIn(text: string, path: YamlPath): string {
  if (path.length === 0) throw new BaseYamlError(i18n.t("queries.yaml.nothingToRemove"));
  const { doc, eol } = read(text);
  const out = new Splicer(text, eol);
  let node: unknown = doc.contents;
  let next: ReturnType<typeof stepInto>;
  const containers: Node[] = [];
  for (const step of path) {
    if (isAlias(node)) throw new BaseYamlError(i18n.t("queries.yaml.alias"));
    next = stepInto(node, step);
    if (next === undefined) return text;
    containers.push(node as Node);
    node = next.node;
  }
  const container = containers[containers.length - 1]! as YAMLMap | YAMLSeq;
  const items = container.items as Array<Pair | Node>;
  const at = items.findIndex((item) => (isPair(item) ? item.value === node || item.key === node : item === node));
  const parentPath = path.slice(0, -1);

  if (container.flow) {
    const start = (i: number) => itemStart(items[i]!);
    const end = (i: number) => contentEnd(items[i]!);
    if (items.length === 1) return out.splice(start(0), end(0), "");
    if (at < items.length - 1) return out.splice(start(at), start(at + 1), "");
    return out.splice(end(at - 1), end(at), "");
  }
  // A block collection's last entry: the list keeps an empty `[]`, a map of a list item takes its item with it.
  if (items.length === 1 && parentPath.length > 0) {
    const holder = containers[containers.length - 2]!;
    if (isSeq(holder) && isMap(container)) return removeIn(text, parentPath);
    return setIn(text, parentPath, isSeq(container) ? [] : {});
  }
  const first = itemStart(items[at]!);
  const lineStart = out.lineStart(first);
  const prefix = text.slice(lineStart, first);
  if (isMap(container) && /\S/.test(prefix)) {
    // The first key of a list item ("- type: table"): the next key moves up behind the dash.
    if (at + 1 >= items.length) throw new BaseYamlError(i18n.t("queries.yaml.entryShares"));
    return out.splice(first, itemStart(items[at + 1]!), "");
  }
  if (isSeq(container) && !/^\s*-\s*$/.test(prefix)) throw new BaseYamlError(i18n.t("queries.yaml.itemShares"));
  return out.removeLines(lineStart, contentEnd(items[at]!));
}

/** The text with the key at a path renamed, its value and everything else as they were. Throws `BaseYamlError`. */
export function renameIn(text: string, path: YamlPath, key: string): string {
  const { doc, eol } = read(text);
  let node: unknown = doc.contents;
  let pair: Pair | null = null;
  for (const step of path) {
    if (isAlias(node)) throw new BaseYamlError(i18n.t("queries.yaml.alias"));
    const next = stepInto(node, step);
    if (next === undefined) throw new BaseYamlError(i18n.t("queries.yaml.noSuchKey", { key: String(step) }));
    pair = "pair" in next.parent ? (next.parent.pair ?? null) : null;
    node = next.node;
  }
  if (pair === null) throw new BaseYamlError(i18n.t("queries.yaml.onlyKey"));
  const out = new Splicer(text, eol);
  const name = pair.key as Node;
  return out.splice(name.range![0], name.range![1], out.scalar(key, (pair as Pair & { flow?: boolean }).flow ?? false));
}

// What a setIn writes where the path ends: the rest of the path around the value ({a: {b: value}} for ["a", "b"]).
function nest(path: YamlPath, value: YamlValue): YamlValue {
  let v = value;
  for (let i = path.length - 1; i >= 0; i--) {
    const step = path[i]!;
    if (typeof step === "number") {
      if (step !== 0) throw new BaseYamlError(i18n.t("queries.yaml.pastEnd"));
      v = [v];
    } else v = { [step]: v };
  }
  return v;
}

function read(text: string) {
  // The failsafe schema reads every scalar as its text, as the engine does; a value's place doesn't depend on it.
  const doc = parseDocument(text, { schema: "failsafe", uniqueKeys: false });
  if (doc.errors.length > 0) throw new BaseYamlError(i18n.t("queries.yaml.unreadable", { message: doc.errors[0]!.message }));
  return { doc, eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

const isEmptyScalar = (node: unknown) => isScalar(node) && node.range![0] === node.range![1];

function stepInto(node: unknown, step: string | number) {
  if (isMap(node) && typeof step === "string") {
    const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === step);
    return pair === undefined ? undefined : { node: pair.value as Node | null, parent: { pair: pair as Pair, map: node as YAMLMap } };
  }
  if (isSeq(node) && typeof step === "number") {
    if (step < 0 || step > node.items.length) throw new BaseYamlError(i18n.t("queries.yaml.pastEnd"));
    return step === node.items.length ? undefined : { node: node.items[step] as Node, parent: { seq: node as YAMLSeq, index: step } };
  }
  if (isMap(node) || isSeq(node)) throw new BaseYamlError(i18n.t(isMap(node) ? "queries.yaml.expectedKey" : "queries.yaml.expectedIndex", { step: String(step) }));
  throw new BaseYamlError(i18n.t("queries.yaml.throughText"));
}

// Where an entry's text starts (a pair's key) and ends: the end of its last scalar or flow collection, so the line
// breaks, comments and blank lines after it stay outside.
function itemStart(item: Pair | Node): number {
  return isPair(item) ? (item.key as Node).range![0] : item.range![0];
}

function contentEnd(item: Pair | Node | null): number {
  if (isPair(item)) return item.value === null || isEmptyScalar(item.value) ? (item.key as Node).range![1] : contentEnd(item.value as Node);
  const node = item as Node;
  if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length > 0) return contentEnd(node.items[node.items.length - 1] as Pair | Node);
  return node.range![1];
}

function replace(out: Splicer, node: Node, parent: { pair: Pair; map: YAMLMap } | { seq: YAMLSeq; index: number }, value: YamlValue): string {
  const flowContext = "pair" in parent ? parent.map.flow : parent.seq.flow;
  const start = node.range![0];
  const end = contentEnd(node);
  if (flowContext) return out.splice(start, end, out.flow(value));
  if (isScalar(node) && !isFull(value) && !isEmptyScalar(node)) return out.splice(start, end, out.scalar(value, false, node.type));
  const collection = isMap(node) || isSeq(node);
  if (collection && node.flow && isFull(value)) return out.splice(start, end, out.flow(value));
  if ("seq" in parent) return out.splice(start, end, out.block(value, out.column(start)));
  // A map's value: a block collection of the same kind keeps its place and indentation; anything else starts after the colon.
  const sameKind = collection && !node.flow && ((isSeq(node) && isList(value)) || (isMap(node) && isRecord(value))) && isFull(value);
  if (sameKind) return out.splice(start, end, out.block(value, out.column(start)));
  const key = parent.pair.key as Node;
  const colon = out.text.indexOf(":", key.range![1]) + 1;
  return out.splice(colon, isEmptyScalar(node) ? colon : end, out.after(value, out.column(key.range![0])));
}

function insert(out: Splicer, container: Node, step: string | number, value: YamlValue): string {
  if (isMap(container)) {
    const entry = `${out.scalar(String(step), container.flow ?? false)}:`;
    if (container.flow) {
      if (container.items.length === 0) return out.splice(container.range![0] + 1, container.range![0] + 1, `${entry} ${out.flow(value)}`);
      return out.splice(contentEnd(container.items[container.items.length - 1]!), contentEnd(container.items[container.items.length - 1]!), `, ${entry} ${out.flow(value)}`);
    }
    const column = out.column(itemStart(container.items[0]!));
    const at = out.lineEnd(contentEnd(container.items[container.items.length - 1]!));
    return out.splice(at, at, out.eol + " ".repeat(column) + entry + out.after(value, column));
  }
  const seq = container as YAMLSeq;
  if (seq.flow) {
    if (seq.items.length === 0) return out.splice(seq.range![0] + 1, seq.range![0] + 1, out.flow(value));
    const end = contentEnd(seq.items[seq.items.length - 1] as Node);
    return out.splice(end, end, `, ${out.flow(value)}`);
  }
  const first = itemStart(seq.items[0] as Node);
  const dash = out.text.lastIndexOf("-", first - 1);
  const column = out.column(dash);
  const at = out.lineEnd(contentEnd(seq.items[seq.items.length - 1] as Node));
  return out.splice(at, at, out.eol + " ".repeat(column) + "- " + out.block(value, column + 2));
}

/** The text and the ways to write YAML into it at a column, in its own line endings. */
class Splicer {
  constructor(readonly text: string, readonly eol: string) {}

  splice(start: number, end: number, insert: string): string {
    return this.text.slice(0, start) + insert + this.text.slice(end);
  }

  column(at: number): number {
    return at - (this.text.lastIndexOf("\n", at - 1) + 1);
  }

  lineStart(at: number): number {
    return this.text.lastIndexOf("\n", at - 1) + 1;
  }

  // The end of the line `at` is on, before its line break.
  lineEnd(at: number): number {
    const n = this.text.indexOf("\n", at);
    if (n < 0) return this.text.length;
    return this.text[n - 1] === "\r" ? n - 1 : n;
  }

  // The lines from `start` to the one `end` is on, with the line break after them, or before them on a last line without one.
  removeLines(start: number, end: number): string {
    const lineEnd = this.lineEnd(end);
    if (lineEnd < this.text.length) return this.splice(start, lineEnd + this.eol.length, "");
    return this.splice(Math.max(0, start - this.eol.length), lineEnd, "");
  }

  scalar(value: YamlValue, flow: boolean, keep?: string): string {
    if (value === null) return "null";
    if (typeof value === "boolean") return String(value);
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new BaseYamlError(i18n.t("queries.yaml.finite"));
      return String(value);
    }
    if (isQuoted(value)) return JSON.stringify(value.quoted);
    if (typeof value !== "string") throw new BaseYamlError(i18n.t("queries.yaml.expectedText"));
    if (keep === "QUOTE_SINGLE" && !value.includes("\n")) return `'${value.replaceAll("'", "''")}'`;
    if (keep === "QUOTE_DOUBLE" || value.includes("\n")) return JSON.stringify(value);
    // The library knows when a plain text would read as something else (a number, a key, a comment) and quotes it then.
    const plain = stringify(value, { lineWidth: 0 }).replace(/\n$/, "");
    if (plain.includes("\n") || (flow && /[,[\]{}]/.test(plain))) return JSON.stringify(value);
    return plain;
  }

  flow(value: YamlValue): string {
    if (isList(value)) return `[${value.map((v) => this.flow(v)).join(", ")}]`;
    if (isRecord(value)) return `{${Object.entries(value).map(([k, v]) => `${this.scalar(k, true)}: ${this.flow(v)}`).join(", ")}}`;
    return this.scalar(value, true);
  }

  // A value whose first line is already placed (after "- " or at a node's start); its other lines at `column`.
  block(value: YamlValue, column: number): string {
    const pad = this.eol + " ".repeat(column);
    if (isList(value) && value.length > 0) return value.map((v) => "- " + this.block(v, column + 2)).join(pad);
    if (isRecord(value) && Object.keys(value).length > 0)
      return Object.entries(value).map(([k, v]) => `${this.scalar(k, false)}:${this.after(v, column)}`).join(pad);
    return isList(value) || isRecord(value) ? this.flow(value) : this.scalar(value, false);
  }

  // A map's value after its "key:", the key at `column`: a scalar on the same line, a collection indented below.
  after(value: YamlValue, column: number): string {
    if (!isFull(value)) return " " + this.block(value, column);
    return this.eol + " ".repeat(column + 2) + this.block(value, column + 2);
  }
}

/** Where a YAML text sits in a note, as offsets. */
export type Region = { readonly start: number; readonly end: number };

const BOM = "﻿";

// The offsets of lines [from, to) in the note, without the line break before `to` (and its \r).
function regionOf(content: string, lines: readonly string[], from: number, to: number, offset: number): Region {
  let start = offset;
  for (let i = 0; i < from; i++) start += lines[i]!.length + 1;
  let end = start;
  for (let i = from; i < to; i++) end += lines[i]!.length + 1;
  end = Math.max(start, end - 1);
  if (end > start && content[end - 1] === "\r") end--;
  return { start, end };
}

/** The bodies of the note's ```base blocks, the ones the engine runs, in order. */
export function baseBlocks(content: string): Region[] {
  const offset = content.startsWith(BOM) ? 1 : 0;
  const body = content.slice(offset);
  const lines = splitLines(body);
  return baseBlockLines(body).map((b) => regionOf(content, lines, b.open + 1, b.end, offset));
}

/** The YAML of the note's `index`th base block; "" where it has none. */
export function blockYaml(content: string, index: number): string {
  const region = baseBlocks(content)[index];
  return region ? content.slice(region.start, region.end) : "";
}

function editRegion(content: string, region: Region, edit: (yaml: string) => string): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const before = content.slice(region.start, region.end);
  let yaml = edit(before);
  // A YAML text of one line can't tell the edit its line ending; the note's is the one to write.
  if (eol === "\r\n" && !before.includes("\n")) yaml = yaml.replace(/\r?\n/g, eol);
  // An empty region sits at the start of its closing line, which must stay a line of its own.
  if (region.start === region.end && yaml !== "" && !yaml.endsWith("\n")) yaml += eol;
  if (region.start !== region.end) yaml = yaml.replace(/\r?\n$/, "");
  return content.slice(0, region.start) + yaml + content.slice(region.end);
}

/** The note with its `index`th base block edited. Throws `BaseYamlError` when it has no such block. */
export function editBaseBlock(content: string, index: number, edit: (yaml: string) => string): string {
  const region = baseBlocks(content)[index];
  if (region === undefined) throw new BaseYamlError(i18n.t("queries.yaml.noBlock", { n: index + 1 }));
  return editRegion(content, region, edit);
}

/** The note's frontmatter as its YAML text; "" without one. */
export function frontmatterOf(content: string): string {
  const offset = content.startsWith(BOM) ? 1 : 0;
  const lines = splitLines(content.slice(offset));
  const end = frontmatterEnd(lines);
  if (end === 0) return "";
  const region = regionOf(content, lines, 1, end - 1, offset);
  return content.slice(region.start, region.end);
}

/** The note with its frontmatter edited; a note without one gets one (a query note's `type`, `params` and `meaning`). */
export function editFrontmatter(content: string, edit: (yaml: string) => string): string {
  const offset = content.startsWith(BOM) ? 1 : 0;
  const body = content.slice(offset);
  const lines = splitLines(body);
  const end = frontmatterEnd(lines);
  if (end === 0) {
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const yaml = edit("").replace(/\r?\n$/, "").replace(/\r?\n/g, eol);
    return content.slice(0, offset) + `---${eol}${yaml}${eol}---${eol}` + body;
  }
  return editRegion(content, regionOf(content, lines, 1, end - 1, offset), edit);
}
