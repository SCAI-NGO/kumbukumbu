// SPDX-License-Identifier: AGPL-3.0-or-later
import { i18n } from "../../i18n/i18n";
import { formatCell } from "./columnFormats";
import { localTime } from "eidolon-core/read/queries";
import { computeNote, rawOf, viewSummary, type NoteTable, type TableResult } from "./tableFormulas";
import { isClose, isOpen, readSettings, readSource } from "./tableSettings";

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
  position?: { start: { line: number }; end: { line: number } };
}

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

type Value = TableResult["cells"][number][number];

const textOf = (node: MdNode): string => node.value ?? (node.children ?? []).map(textOf).join("");

/** The settings of a comment; null for any other HTML. */
function settingsOf(html: MdNode) {
  const lines = (html.value ?? "").split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines.length < 2 || !isOpen(lines[0]) || !isClose(lines[lines.length - 1])) return null;
  return readSettings(lines.slice(1, -1));
}

// The summaries that count, whose value is no value of the column, so its format doesn't fit it.
const COUNTS = new Set(["Empty", "Filled", "Unique", "Checked", "Unchecked"]);

/** A computed value as a cell shows it: formatted in its column's format, an error as ⚠ with its message as the title. */
function shown(v: Value, entry: string, locale: string): MdNode[] {
  if (v.kind === "error")
    return [{ type: "tableError", data: { hName: "span", hProperties: { title: v.message, role: "img", ariaLabel: i18n.t("blocks.formulas.error", { message: v.message }), className: "text-warning" } }, children: [{ type: "text", value: "⚠" }] }];
  const raw = rawOf(v);
  return [{ type: "text", value: (entry && formatCell(raw, entry, locale)) || raw }];
}

// A row of a table GFM read from the line right below it: only a block id, which names the table and shows nothing.
const idRow = (row: MdNode | undefined) => {
  const [first, ...rest] = row?.children ?? [];
  return first !== undefined && /^\^[A-Za-z0-9-]+$/.test(textOf(first).trim()) && rest.every((c) => textOf(c).trim() === "");
};

function walk(node: MdNode, locale: string, computed: () => { tables: NoteTable[]; results: TableResult[] | null }) {
  const children = node.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const html = children[i];
    if (html.type === "table") {
      if ((html.children?.length ?? 0) > 2 && idRow(html.children!.at(-1))) html.children!.pop();
      continue;
    }
    const table = children[i + 1];
    const settings = html.type === "html" && table?.type === "table" && html.position && table.position?.start.line === html.position.end.line + 1 ? settingsOf(html) : null;
    if (!settings) {
      walk(html, locale, computed);
      continue;
    }
    // The comment shows nothing; the table's body shows its raw values formatted, and its formulas' values.
    children.splice(i, 1);
    // A table fed from a named source is marked, for its Update from source below it (update tables from source spec §5.1).
    if (readSource(settings)) table.data = { ...table.data, hProperties: { ...(table.data?.hProperties as object | undefined), dataSource: "" } };
    if ((table.children?.length ?? 0) > 2 && idRow(table.children!.at(-1))) table.children!.pop();
    const [header, ...body] = table.children ?? [];
    const names = (header?.children ?? []).map((cell) => textOf(cell).trim());
    const entries = names.map((name) => settings.formats.find(([n]) => n === name)?.[1] ?? "");
    for (const row of body)
      (row.children ?? []).forEach((cell, c) => {
        const only = cell.children?.length === 1 ? cell.children[0] : null;
        const formatted = only?.type === "text" && entries[c] ? formatCell(only.value!.trim(), entries[c], locale) : null;
        if (formatted === null) return;
        // The raw value stays on the cell, which a sort and a filter go by (tableView.ts).
        cell.data = { hProperties: { dataSort: only!.value!.trim() } };
        only!.value = formatted;
      });
    if (settings.formulas.length === 0 && settings.summaries.length === 0) continue;
    const { tables, results } = computed();
    const at = tables.findIndex((t) => t.headerLine === table.position!.start.line);
    const result = at >= 0 ? results?.[at] : undefined;
    if (!result) continue;
    const formulaColumns = new Set(settings.formulas.map(([n]) => names.indexOf(n)).filter((c) => c >= 0));
    body.forEach((row, r) =>
      (row.children ?? []).forEach((cell, c) => {
        const v = result.cells[r]?.[c];
        if (!formulaColumns.has(c) || !v) return;
        cell.children = shown(v, entries[c], locale);
        cell.data = { hProperties: { dataSort: rawOf(v) } };
      }),
    );
    if (result.summary.some((v) => v !== null)) {
      const summaries = new Map(settings.summaries);
      // The summary row, which the rehype step below moves into the table's foot.
      table.children!.push({
        type: "tableRow",
        data: { hProperties: { dataSummary: true } },
        children: names.map((name, c) => {
          const v = result.summary[c];
          return { type: "tableCell", children: v ? shown(v, COUNTS.has(summaries.get(name) ?? "") ? "" : entries[c], locale) : [] };
        }),
      });
    }
  }
}

/**
 * A remark plugin (block editors spec §4.7, table formulas spec §6): a table's settings comment right above it is hidden,
 * the cells of its formatted columns show their raw values in the reader's language, its formula columns their computed
 * values, and its summaries a row below the body. A block id on the line right below a table, which GFM reads as a row,
 * shows nothing.
 */
export function remarkTableFormats(options: { locale?: string; now?: string } = {}) {
  const locale = options.locale ?? (typeof navigator === "undefined" ? "en-GB" : navigator.language);
  return (tree: MdNode, file: { value?: unknown }) => {
    let computed: ReturnType<typeof computeNote> | null = null;
    walk(tree, locale, () => (computed ??= computedOnce(String(file.value ?? ""), options.now)));
  };
}

// The notes computed last, by their text and the minute (or the time given): a render runs the plugin again for the same
// text, as when the note's links arrive, and a note's formulas may take the engine's whole budget, so they are computed
// once. A few, for the panes open side by side; now() is at most a minute old, as a view that doesn't tick anyway.
const computedNotes = new Map<string, ReturnType<typeof computeNote>>();

function computedOnce(source: string, now: string | undefined) {
  const key = `${now ?? Math.floor(Date.now() / 60_000)}\n${source}`;
  let computed = computedNotes.get(key);
  if (computed) computedNotes.delete(key);
  else computed = computeNote(source, now);
  computedNotes.set(key, computed);
  if (computedNotes.size > 4) computedNotes.delete(computedNotes.keys().next().value!);
  return computed;
}

/** A summary cell as a filtered view shows it: its text, and an error's message. */
export type SummaryText = { text: string; error?: string };

/**
 * The summary row of the table whose header is on line `headerLine` of `source`, over the body rows a filter lets through
 * (table sort and filter spec, decision 7), each cell as the summary row shows it; null where the table has no summaries.
 */
export function filteredSummary(source: string, headerLine: number, rows: readonly number[], locale: string): (SummaryText | null)[] | null {
  const computed = computedOnce(source, undefined);
  const at = computed.tables.findIndex((t) => t.headerLine === headerLine);
  if (at < 0) return null;
  const { table } = computed.tables[at];
  const summary = viewSummary(source, localTime(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone), computed, at, rows);
  if (!summary) return null;
  return summary.map((v, c) => {
    if (!v) return null;
    if (v.kind === "error") return { text: "⚠", error: v.message };
    const entry = COUNTS.has(table.columns[c]?.summary ?? "") ? "" : (table.columns[c]?.format ?? "");
    const raw = rawOf(v);
    return { text: (entry && formatCell(raw, entry, locale)) || raw };
  });
}

/** A rehype plugin: the summary rows `remarkTableFormats` adds go from the table's body into its foot. */
export function rehypeTableFoot() {
  const visit = (node: HastNode) => {
    for (const child of node.children ?? []) visit(child);
    if (node.tagName !== "table") return;
    const body = node.children?.find((c) => c.tagName === "tbody");
    const rows = body?.children?.filter((r) => r.tagName === "tr" && r.properties?.dataSummary) ?? [];
    if (!body || rows.length === 0) return;
    body.children = body.children!.filter((r) => !rows.includes(r));
    for (const row of rows) delete row.properties!.dataSummary;
    node.children = [...node.children!.filter((c) => c !== body || body.children!.some((r) => r.tagName === "tr")), { type: "element", tagName: "tfoot", properties: {}, children: rows }];
  };
  return (tree: HastNode) => visit(tree);
}
