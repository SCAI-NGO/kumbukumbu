// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Block } from "./blockAt";
import { parseFormat } from "./columnFormats";
import { marksOf, readChart, writeChart, type ChartSettings, type ChartType, type Marks, type YRange } from "./chartSettings";
import { CLOSE, isClose, isOpen, OPEN, readSettings, readSource, sourceLines, writeSettings, type ColumnSection, type Settings, type SourceRef } from "./tableSettings";

/**
 * A GFM table as the table editor reads and writes it (block editors spec §4.1, §4.2, §4.5): no React, so that later
 * views of a table (as data, as a chart) read the same model. Operations return a new table and leave the old one as
 * it was, which is what the editor's Undo keeps.
 */

export type Align = "none" | "left" | "centre" | "right";

/** A row: its cells (as many as the table has columns), the cells beyond the header, and the line it was read from. */
export type Row = {
  cells: string[];
  extra: string[];
  /** The line as it was, without a "\r"; null for a row the editor added. */
  source: string | null;
  /** The cells as the row opened with them: a row whose cells are these again, its columns as they were, keeps its line. */
  opened: string[];
  /** Whether the line ends with "\r\n". */
  cr: boolean;
};

/**
 * A column: the column it was read as (null for one the editor added), its alignment, its format's entry ("" for text),
 * and its part in the chart: "x", a series' colour (`#rrggbb`, or "" for its palette colour), or none (undefined); a
 * series drawn against the right value axis has `axis` "right".
 */
export type Column = {
  origin: number | null;
  align: Align;
  format: string;
  chart?: string;
  axis?: "right";
  /** Its formula, which computes its cells (table formulas spec §2), and its summary; none where undefined. */
  formula?: string;
  summary?: string;
};

/** A table's chart beyond its columns' parts (chart preview spec §3). */
export type Chart = { type: ChartType; title: string; y?: YRange; y2?: YRange; rotation?: number } & Marks;

type Line = { body: string; cr: boolean };

export type Table = {
  /**
   * The settings comment above the header (spec §4.7): its lines as read, what they say, and the columns' formats as
   * they opened (by name); null where the table has none.
   */
  settings: { lines: Line[]; read: Settings; opened: Record<ColumnSection, [string, string][]>; openedChart: string[] | null; openedSource?: string[] | null } | null;
  /** The named source the table is updated from (update tables from source spec §3); none where undefined or null. */
  source?: SourceRef | null;
  /** The chart, its columns marked on `columns`; null where the table has none. */
  chart: Chart | null;
  /** The header first, then the body. */
  rows: Row[];
  columns: Column[];
  /** The delimiter row as it was read; null for a new table. */
  delimiter: { source: string; cr: boolean; aligns: Align[] } | null;
  /** The header's pipe style, which a rewritten row takes. */
  lead: boolean;
  trail: boolean;
  /** The line end of new lines. */
  cr: boolean;
};

const isBlank = (c: string | undefined) => c === " " || c === "\t";

/**
 * A line's cells, as GFM splits them: at every pipe a backslash doesn't escape (a backslash takes the character after
 * it if that is a backslash or a pipe), the outer pipes aside. Cells are trimmed, `\|` read as `|`.
 */
function splitRow(line: string) {
  // Trimmed by index: a pattern would try each start of a long run of spaces again.
  let from = 0;
  let to = line.length;
  while (from < to && isBlank(line[from])) from++;
  while (to > from && isBlank(line[to - 1])) to--;
  const s = line.slice(from, to);
  const cells: string[] = [];
  let cell = "";
  let pipeAt = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && (s[i + 1] === "|" || s[i + 1] === "\\")) {
      cell += s[i + 1] === "|" ? "|" : "\\\\";
      i++;
    } else if (ch === "|") {
      cells.push(cell);
      cell = "";
      pipeAt = i;
    } else cell += ch;
  }
  cells.push(cell);
  const lead = s.startsWith("|");
  const trail = pipeAt === s.length - 1 && s.length > (lead ? 1 : 0);
  if (lead) cells.shift();
  if (trail) cells.pop();
  return { cells: cells.map((c) => c.trim()), lead, trail };
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  return left && right ? "centre" : left ? "left" : right ? "right" : "none";
}

/** The columns' formats, formulas or summaries by name, for the settings comment: none and unnamed columns left out, a name once. */
function named(t: Pick<Table, "rows" | "columns">, section: ColumnSection): [string, string][] {
  const seen = new Set<string>();
  return t.columns.flatMap((c, i): [string, string][] => {
    const name = t.rows[0].cells[i].trim();
    if (name === "" || seen.has(name)) return [];
    seen.add(name);
    const value = section === "formats" ? c.format : section === "formulas" ? c.formula : c.summary;
    return value === undefined || value === "" || (section === "formats" && value === "text") ? [] : [[name, value]];
  });
}

const namedAll = (t: Pick<Table, "rows" | "columns">) => ({ formats: named(t, "formats"), formulas: named(t, "formulas"), summaries: named(t, "summaries") });

/** A table from its lines, as `blockAt` found it (spec §4.1): its settings comment if any, a header, a delimiter row, rows. */
export function parseTable(text: string): Table {
  const all = text.split("\n").map((line): Line => (line.endsWith("\r") ? { body: line.slice(0, -1), cr: true } : { body: line, cr: false }));
  const close = isOpen(all[0].body) ? all.findIndex((l) => isClose(l.body)) : -1;
  const read = close > 0 ? readSettings(all.slice(1, close).map((l) => l.body)) : null;
  const settingsLines = read ? all.slice(0, close + 1) : [];
  const lines = all.slice(settingsLines.length);
  const tableCr = lines[0].cr;
  // The last line's end is outside the block; it is the table's own.
  lines[lines.length - 1].cr = tableCr;
  const header = splitRow(lines[0].body);
  const width = header.cells.length;
  const aligns = splitRow(lines[1].body).cells.map(alignOf);
  const row = ({ body, cr }: Line): Row => {
    const { cells } = splitRow(body);
    const own = cells.slice(0, width).concat(Array<string>(Math.max(0, width - cells.length)).fill(""));
    return { cells: own, extra: cells.slice(width), source: body, opened: own, cr };
  };
  const rows = [lines[0], ...lines.slice(2)].map(row);
  const entryOf = (section: ColumnSection, i: number) => read?.[section].find(([name]) => name === rows[0].cells[i].trim())?.[1];
  const formatOf = (i: number) => entryOf("formats", i) ?? "";
  const chartLines = read?.sections.find((s) => s.key === "chart")?.lines;
  const unmarked: Column[] = aligns.map((align, origin) => {
    const column: Column = { origin, align, format: formatOf(origin) };
    const formula = entryOf("formulas", origin);
    if (formula !== undefined) column.formula = formula;
    const summary = entryOf("summaries", origin);
    if (summary !== undefined) column.summary = summary;
    return column;
  });
  const { chart: own, columns } = withChart({ rows, columns: unmarked }, chartLines ? readChart(chartLines) : null);
  const source = readSource(read);
  return {
    settings: read ? { lines: settingsLines, read, opened: namedAll({ rows, columns }), openedChart: chartWritten({ rows, columns, chart: own }), openedSource: sourceLines(source) } : null,
    source,
    chart: own,
    rows,
    columns,
    delimiter: { source: lines[1].body, cr: lines[1].cr, aligns },
    lead: header.lead,
    trail: header.trail,
    cr: tableCr,
  };
}

/**
 * The table drawn as `chart` says (null: no chart), every column's part as it names them: a part is a column's whose name
 * is its own, the first with the name. What the columns had of another chart goes.
 */
export function withChart<T extends Pick<Table, "rows" | "columns">>(t: T, chart: ChartSettings | null): T & Pick<Table, "chart"> {
  const names = t.rows[0].cells.map((c) => c.trim());
  const columns = t.columns.map(({ chart: _, axis: __, ...column }, i): Column => {
    if (!chart || names[i] === "" || names.indexOf(names[i]) !== i) return column;
    const part = chart.x === names[i] ? "x" : chart.series.find(([n]) => n === names[i])?.[1];
    if (part === undefined) return column;
    return part !== "x" && chart.right?.includes(names[i]) ? { ...column, chart: part, axis: "right" } : { ...column, chart: part };
  });
  const own = chart ? { type: chart.type, title: chart.title, ...(chart.y ? { y: chart.y } : {}), ...(chart.y2 ? { y2: chart.y2 } : {}), ...(chart.rotation ? { rotation: chart.rotation } : {}), ...marksOf(chart) } : null;
  return { ...t, columns, chart: own };
}

/** Insert table's start (spec §4.3): a header of three empty columns and two empty rows, no alignment. */
export function newTable(): Table {
  const row = (): Row => ({ cells: ["", "", ""], extra: [], source: null, opened: [], cr: false });
  return { settings: null, chart: null, rows: [row(), row(), row()], columns: [0, 1, 2].map(() => ({ origin: null, align: "none", format: "" })), delimiter: null, lead: true, trail: true, cr: false };
}

/** Whether every cell is empty: a new table left so inserts nothing. */
export const isEmpty = (t: Table) => t.rows.every((r) => r.cells.every((c) => c.trim() === "") && r.extra.length === 0);

/** A pipe written as `\|`, unless a backslash already escapes it; a line break, which a cell can't hold, as a space. */
function escapeCell(cell: string) {
  const s = cell.replace(/\r?\n|\r/g, " ").trim();
  // In one pass, counting the backslashes before each pipe.
  let out = "";
  let slashes = 0;
  for (const ch of s) {
    if (ch === "|" && slashes % 2 === 0) out += "\\";
    out += ch;
    slashes = ch === "\\" ? slashes + 1 : 0;
  }
  return out;
}

/** A row written new (spec §4.2): the header's outer pipes, one space inside each pipe, no padding. */
function writeRow(cells: string[], t: Table) {
  // Without an outer pipe, an empty first or last cell would vanish (or the line be blank): it gets the pipe.
  const lead = t.lead || cells[0] === "";
  const trail = t.trail || cells[cells.length - 1] === "";
  return `${lead ? "| " : ""}${cells.join(" | ")}${trail ? " |" : ""}`;
}

const delimiterCell: Record<Align, string> = { none: "---", left: ":---", centre: ":---:", right: "---:" };

const sameCells = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c.trim() === b[i].trim());

const samePairs = (a: [string, string][], b: [string, string][]) => a.length === b.length && a.every(([n, e], i) => n === b[i][0] && e === b[i][1]);

const sameNamed = (a: ReturnType<typeof namedAll>, b: ReturnType<typeof namedAll>) =>
  samePairs(a.formats, b.formats) && samePairs(a.formulas, b.formulas) && samePairs(a.summaries, b.summaries);

/** The chart's section as written now: its columns by name, a name once; null without a chart. */
export function chartWritten(t: Pick<Table, "rows" | "columns" | "chart">): string[] | null {
  if (!t.chart) return null;
  const seen = new Set<string>();
  let x: string | null = null;
  const series: [string, string][] = [];
  const right: string[] = [];
  t.columns.forEach((c, i) => {
    const name = t.rows[0].cells[i].trim();
    if (name === "" || seen.has(name)) return;
    seen.add(name);
    if (c.chart === "x") x = name;
    else if (c.chart !== undefined) series.push([name, c.chart]);
    if (c.chart !== undefined && c.chart !== "x" && c.axis === "right") right.push(name);
  });
  return writeChart({ ...t.chart, x, series, ...(right.length ? { right } : {}) });
}

const sameLines = (a: string[] | null, b: string[] | null) => (a === null || b === null ? a === b : a.length === b.length && a.every((l, i) => l === b[i]));

/** The settings comment's lines: as read while the formats and the chart are as they opened, else written new (spec §4.7). */
function settingsLines(t: Table): Line[] {
  const now = namedAll(t);
  const chart = chartWritten(t);
  const source = sourceLines(t.source);
  const sourceSame = sameLines(source, t.settings?.openedSource ?? null);
  if (t.settings && sameNamed(now, t.settings.opened) && sameLines(chart, t.settings.openedChart) && sourceSame) return t.settings.lines;
  if (!t.settings && !now.formats.length && !now.formulas.length && !now.summaries.length && !chart && !source) return [];
  // A source section this doesn't read (one without a note) is kept as it was.
  const body = writeSettings(t.settings?.read ?? null, { ...now, chart, ...(sourceSame ? {} : { source }) });
  return body ? [OPEN, ...body, CLOSE].map((b) => ({ body: b, cr: t.cr })) : [];
}

/**
 * The table's text (spec §4.2): every row whose columns and cells are as they opened keeps its line byte for byte, the
 * delimiter row too unless a column was added, removed, moved or realigned; the others are written new.
 */
export function serialiseTable(t: Table): string {
  const d = t.delimiter;
  const columnsAsRead = d !== null && t.columns.length === d.aligns.length && t.columns.every((c, i) => c.origin === i);
  const lines = t.rows.map((r) => ({
    body: columnsAsRead && r.source !== null && sameCells(r.cells, r.opened) ? r.source : writeRow(r.cells.map(escapeCell), t),
    cr: r.source === null ? t.cr : r.cr,
  }));
  const delimiter =
    d && columnsAsRead && t.columns.every((c, i) => c.align === d.aligns[i])
      ? { body: d.source, cr: d.cr }
      : { body: writeRow(t.columns.map((c) => delimiterCell[c.align]), t), cr: d ? d.cr : t.cr };
  lines.splice(1, 0, delimiter);
  lines.unshift(...settingsLines(t));
  return lines.map((l, i) => l.body + (i < lines.length - 1 ? (l.cr ? "\r\n" : "\n") : "")).join("");
}

const withRow = (t: Table, r: number, row: Row): Table => ({ ...t, rows: t.rows.map((old, i) => (i === r ? row : old)) });

/** Row `r` (0 is the header) with cell `c` set to `value`. */
export const setCell = (t: Table, r: number, c: number, value: string): Table =>
  withRow(t, r, { ...t.rows[r], cells: t.rows[r].cells.map((old, i) => (i === c ? value : old)) });

const spliced = <T>(list: T[], at: number, remove: number, ...add: T[]) => {
  const copy = list.slice();
  copy.splice(at, remove, ...add);
  return copy;
};

const moved = <T>(list: T[], from: number, to: number) => spliced(spliced(list, from, 1), to, 0, list[from]);

/** An empty column at index `at`. */
export const insertColumn = (t: Table, at: number): Table => ({
  ...t,
  columns: spliced(t.columns, at, 0, { origin: null, align: "none", format: "" }),
  rows: t.rows.map((r) => ({ ...r, cells: spliced(r.cells, at, 0, "") })),
});

/** Column `at` gone; a table keeps at least one. */
export const deleteColumn = (t: Table, at: number): Table =>
  t.columns.length === 1 ? t : { ...t, columns: spliced(t.columns, at, 1), rows: t.rows.map((r) => ({ ...r, cells: spliced(r.cells, at, 1) })) };

/** Column `from` moved to index `to`. */
export const moveColumn = (t: Table, from: number, to: number): Table => ({
  ...t,
  columns: moved(t.columns, from, to),
  rows: t.rows.map((r) => ({ ...r, cells: moved(r.cells, from, to) })),
});

export const setAlign = (t: Table, c: number, align: Align): Table => ({ ...t, columns: t.columns.map((col, i) => (i === c ? { ...col, align } : col)) });

/** Column `c` in the format `entry`; a number, currency or percent format aligns it right where it had no alignment (spec §4.7). */
export function setFormat(t: Table, c: number, entry: string): Table {
  const numeric = ["number", "currency", "percent"].includes(parseFormat(entry).kind);
  return { ...t, columns: t.columns.map((col, i) => (i === c ? { ...col, format: entry, align: numeric && col.align === "none" ? "right" : col.align } : col)) };
}

/** Column `c`'s formula set, or taken away (null). */
export const setFormula = (t: Table, c: number, formula: string | null): Table => ({
  ...t,
  columns: t.columns.map((col, i) => {
    if (i !== c) return col;
    const { formula: _, ...rest } = col;
    return formula === null ? rest : { ...rest, formula };
  }),
});

/** Column `c`'s summary set, or taken away (null). */
export const setSummary = (t: Table, c: number, summary: string | null): Table => ({
  ...t,
  columns: t.columns.map((col, i) => {
    if (i !== c) return col;
    const { summary: _, ...rest } = col;
    return summary === null ? rest : { ...rest, summary };
  }),
});

/** The table's chart set, or taken away (null) with every column's part in it. */
export const setChart = (t: Table, chart: Chart | null): Table =>
  chart ? { ...t, chart } : { ...t, chart: null, columns: t.columns.map(({ chart: _, axis: __, ...col }) => col) };

/** Column `c`'s part in the chart: "x" (which no other column keeps), a series' colour, or none (undefined). */
export const setColumnChart = (t: Table, c: number, part: string | undefined): Table => ({
  ...t,
  columns: t.columns.map((col, i) => {
    const next = i === c ? part : part === "x" && col.chart === "x" ? undefined : col.chart;
    if (next === col.chart) return col;
    // A column that leaves the series leaves its axis too; a new colour keeps it.
    const { chart: _, axis, ...rest } = col;
    if (next === undefined) return rest;
    return next !== "x" && axis ? { ...rest, chart: next, axis } : { ...rest, chart: next };
  }),
});

/** Series column `c` drawn against the right value axis, or the left (spec §3a). */
export const setColumnAxis = (t: Table, c: number, right: boolean): Table => ({
  ...t,
  columns: t.columns.map((col, i) => {
    if (i !== c || col.chart === undefined || col.chart === "x") return col;
    const { axis: _, ...rest } = col;
    return right ? { ...rest, axis: "right" } : rest;
  }),
});

/** An empty row at index `at`, below the header. */
export const insertRow = (t: Table, at: number): Table => ({
  ...t,
  rows: spliced(t.rows, Math.max(1, at), 0, { cells: t.columns.map(() => ""), extra: [], source: null, opened: [], cr: t.cr }),
});

/** Row `r` gone; the header stays (GFM has exactly one). */
export const deleteRow = (t: Table, r: number): Table => (r < 1 ? t : { ...t, rows: spliced(t.rows, r, 1) });

/** Row `from` moved to index `to`; the header stays first. */
export const moveRow = (t: Table, from: number, to: number): Table => (from < 1 || to < 1 ? t : { ...t, rows: moved(t.rows, from, to) });

/** The body rows in `order`, indices into the body (table sort and filter spec, Editor); each keeps its line. */
export const orderRows = (t: Table, order: readonly number[]): Table => ({ ...t, rows: [t.rows[0], ...order.map((r) => t.rows[r + 1])] });

/** The cells beyond the header, and the columns it would take to hold them (spec §4.1). */
export function extraCells(t: Table) {
  return { cells: t.rows.reduce((n, r) => n + r.extra.length, 0), columns: Math.max(0, ...t.rows.map((r) => r.extra.length)) };
}

/** The header widened to the longest row, with empty column names: the cells beyond it become cells. */
export function addColumnsForExtras(t: Table): Table {
  const { columns } = extraCells(t);
  const add = Array<string>(columns).fill("");
  return {
    ...t,
    columns: [...t.columns, ...add.map(() => ({ origin: null, align: "none" as const, format: "" }))],
    rows: t.rows.map((r) => ({ ...r, cells: [...r.cells, ...r.extra, ...add].slice(0, t.columns.length + columns), extra: [] })),
  };
}

/**
 * A table of `rows` (From CSV…, spec §4.6): the first the header, all as wide as the longest, every line written new in
 * the pipe style and line end of the table it replaces.
 */
export function tableFromRows(rows: string[][], old: Table): Table {
  const width = Math.max(...rows.map((r) => r.length));
  return {
    settings: old.settings,
    source: old.source,
    chart: old.chart,
    rows: rows.map((r) => ({ cells: [...r, ...Array<string>(width - r.length).fill("")], extra: [], source: null, opened: [], cr: old.cr })),
    columns: Array.from({ length: width }, () => ({ origin: null, align: "none" as const, format: "" })),
    delimiter: null,
    lead: old.lead,
    trail: old.trail,
    cr: old.cr,
  };
}

/**
 * Where Insert table writes (spec §4.3): on the caret's line when it is empty, else after it; with a blank line before
 * and after where a neighbour has text, which would otherwise run into the table.
 */
export function tableInsertion(source: string, caret: number): { target: Pick<Block, "start" | "end" | "prefix">; before: string; after: string } {
  const start = caret === 0 ? 0 : source.lastIndexOf("\n", caret - 1) + 1;
  const newline = source.indexOf("\n", caret);
  const end = newline === -1 ? source.length : source[newline - 1] === "\r" ? newline - 1 : newline;
  const blank = (line: string | undefined) => line === undefined || line.trim() === "";
  const lineBefore = (at: number) => (at === 0 ? undefined : source.slice(source.lastIndexOf("\n", at - 2) + 1, at - 1));
  const lineAfter = newline === -1 ? undefined : source.slice(newline + 1).split("\n")[0];
  const after = blank(lineAfter) ? "" : "\n";
  if (blank(source.slice(start, end))) return { target: { start, end, prefix: "" }, before: blank(lineBefore(start)) ? "" : "\n", after };
  return { target: { start: end, end, prefix: "" }, before: "\n\n", after };
}
