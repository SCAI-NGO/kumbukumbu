// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowDown, ArrowUp, ArrowUpDown, Banknote, CalendarDays, ChartColumn, Globe, Grid3x3, Download, FileUp, FolderDown, GripVertical, Hash, Highlighter, Minus, Percent, Plus, RefreshCw, Redo2, Type, TextAlignCenter, TextAlignEnd, TextAlignStart, Undo2, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { folderOf, inVault, vaultOf } from "../../api/paths";
import { formatLocale } from "../../i18n/i18n";
import { isMac } from "../../palette/usePaletteShortcut";
import { isKey } from "../../shortcuts/keys";
import type { BlockEditorProps } from "./BlockOverlay";
import { isRawValue, parseFormat, type Format } from "./columnFormats";
import { chartBlock, embedTarget, eventRowsOf, newBlockId } from "./chartBlock";
import ChartView, { download } from "./ChartView";
import CsvImport from "./CsvImport";
import TableSourceDialog, { fetchRows } from "./TableSourceDialog";
import { updatedTable } from "./tableSource";
import { SaveCsvToVault } from "./CsvVault";
import { Menu } from "../../components/Menu";
import FormatMenu from "./FormatMenu";
import { delimiterName, delimiters, readCsvDelimiter, writeCsv, writeCsvDelimiter, type Delimiter } from "./csv";
import { csvRows } from "./csvFormulas";
import { localTime } from "eidolon-core/read/queries";
import { visibleRows } from "./tableView";
import { computeTables, noteTables, rawOf, referencesColumn, renameInFormula, renameReferences, tableSource, writeValues } from "./tableFormulas";
import {
  addColumnsForExtras,
  deleteColumn,
  deleteRow,
  extraCells,
  insertColumn,
  insertRow,
  isEmpty,
  moveColumn,
  moveRow,
  orderRows,
  newTable,
  parseTable,
  serialiseTable,
  setAlign,
  setCell,
  setFormat,
  setFormula,
  setSummary,
  tableFromRows,
  type Align,
  type Table,
} from "./tableModel";

/** Steps the editor's Undo keeps. */
const HISTORY = 200;

const highlightKey = "kumbu.tableHeaderHighlight";

// The header's highlight is this browser's view (spec §4), on unless switched off; where storage is blocked it stays on.
function readHighlight() {
  try {
    return localStorage.getItem(highlightKey) !== "off";
  } catch {
    return true;
  }
}

function writeHighlight(on: boolean) {
  try {
    if (on) localStorage.removeItem(highlightKey);
    else localStorage.setItem(highlightKey, "off");
  } catch {
    // Not remembered; it holds while the editor is open.
  }
}

/** What To CSV says of the formulas it wrote as their values, if any. */
const asValuesText = (t: TFunction, n: number) => (n > 0 ? t("blocks.table.asValues", { count: n, n: n.toLocaleString(formatLocale()) }) : null);

/** A, B, …, Z, AA, AB, …: a column's name in the strip and in the cells' addresses. */
function columnName(index: number) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const nextAlign: Record<Align, Align> = { none: "left", left: "centre", centre: "right", right: "none" };
const alignIcon = { none: Minus, left: TextAlignStart, centre: TextAlignCenter, right: TextAlignEnd };
const alignText: Record<Align, string> = { none: "", left: "text-left", centre: "text-center", right: "text-right" };

const formatIcon: Record<Format["kind"], typeof Type> = { text: Type, number: Hash, currency: Banknote, percent: Percent, date: CalendarDays };

type History = { past: Table[]; present: Table; future: Table[] };

// A summary row's choices (table formulas spec §6): Bases' summaries; anything else is a formula over the column's values.
const SUMMARY_NAMES = ["Sum", "Average", "Min", "Max", "Median", "Range", "Stddev", "Earliest", "Latest", "Empty", "Filled", "Unique", "Checked", "Unchecked"] as const;
type Drag = { axis: "col" | "row"; from: number; to: number; at: number };

const cellSelector = (r: number, c: number) => `[data-cell="${r}:${c}"]`;

const barButton = "flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

// A strip's small control: a glyph in text-dim, its ring inside it. Above the + stations, whose larger targets reach
// over the controls beside a boundary: there the control is what the finger or pointer meant.
const control = "relative z-20 flex size-4 flex-none items-center justify-center rounded-[4px] hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent";

/**
 * An insert station on a boundary between two columns or rows: small and round, with a larger target for a finger;
 * shown on hover and keyboard focus, and always where nothing hovers (spec §4.4).
 */
function Station({ label, onClick, place }: { label: string; onClick(): void; place: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`absolute z-10 flex size-4 items-center justify-center rounded-full bg-flag-blue text-bg opacity-0 transition-opacity before:absolute before:-inset-2 before:content-[''] group-hover/grid:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent [@media(hover:none)]:opacity-100 ${place}`}
    >
      <Plus size={12} strokeWidth={2.5} aria-hidden />
    </button>
  );
}

/**
 * The table editor (block editors spec §4): the table as a grid of its cells' Markdown source, a strip of column
 * letters above it and of row numbers beside it with the controls, + stations on every boundary, its own Undo and
 * Redo. The Markdown side is `tableModel`; this is its first view.
 */
export default function TableEditor({ text, name, path, note, start, fromSource, fetches = false, onChange }: BlockEditorProps) {
  const { t } = useTranslation();
  // No text is Insert table's: a new table (a blank line it goes on counts as none).
  const isNew = text.trim() === "";
  const [history, setHistory] = useState<History>(() => ({ past: [], present: isNew ? newTable() : parseTable(text), future: [] }));
  const table = history.present;
  const [highlight, setHighlight] = useState(readHighlight);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [importing, setImporting] = useState(false);
  // From a source… (update tables from source spec §5.2): only where the server fetches, for a note in a vault.
  const curl = fetches;
  const [sourcing, setSourcing] = useState(fromSource === true && path !== undefined);
  const [updating, setUpdating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formatting, setFormatting] = useState<number | null>(null);
  const [csvDelimiter, setCsvDelimiter] = useState(readCsvDelimiter);
  // To CSV's options (table formulas spec §8): values and no summary row unless asked.
  const [csvSummary, setCsvSummary] = useState(false);
  const [csvFormulas, setCsvFormulas] = useState(false);
  const [view, setView] = useState<"table" | "chart">("table");
  const [focused, setFocused] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  // A header cell's name as its focus found it: a rename carries the formulas' references along when the focus leaves.
  const renaming = useRef<{ c: number; from: string } | null>(null);
  const [now] = useState(() => localTime(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone));

  // The note's other tables, which formulas read by block id, and this one's place among them (spec §3, §4).
  const tables = useMemo(() => (note === undefined ? [] : noteTables(note)), [note]);
  const own = tables.findIndex((t) => t.block.start === start);
  const id = own >= 0 ? tables[own].id : null;
  // The block id Copy chart block gave a table without one (ADR 0091), written below it with the table.
  const [addedId, setAddedId] = useState<string | null>(null);
  const result = useMemo(() => {
    if (!table.columns.some((c) => c.formula !== undefined || c.summary)) return null;
    const sources = tables.map((t, i) => (i === own ? tableSource(table, id) : tableSource(t.table, t.id)));
    if (own < 0) sources.push(tableSource(table, null));
    return computeTables(sources, { content: note ?? "", now })[own < 0 ? sources.length - 1 : own];
  }, [table, tables, own, id, note, now]);
  // The cell being edited: its typing is one step of Undo until the focus leaves it.
  const session = useRef<string | null>(null);
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    // A new table is nothing while every cell is empty.
    // The formula columns' cells hold their computed values (spec §5).
    const eol = table.cr ? "\r\n" : "\n";
    const written = isNew && isEmpty(table) ? null : serialiseTable(result ? writeValues(table, result) : table) + (addedId ? `${eol}${eol}^${addedId}` : "");
    onChange(written === text ? null : written);
  }, [table, result, text, isNew, onChange, addedId]);

  const copyBlock = () => {
    const blockId = id ?? addedId ?? newBlockId(note ?? "");
    if (id === null && addedId === null) setAddedId(blockId);
    return { text: chartBlock(embedTarget(path!), blockId, table), added: id === null ? blockId : null };
  };

  useLayoutEffect(() => {
    if (!focusAfter.current) return;
    grid.current?.querySelector<HTMLElement>(focusAfter.current)?.focus();
    focusAfter.current = null;
  });

  const commit = (next: Table, focus?: string) => {
    session.current = null;
    if (next === table) return;
    focusAfter.current = focus ?? null;
    setHistory((h) => ({ past: [...h.past, h.present].slice(-HISTORY), present: next, future: [] }));
  };
  // Typing in one place is one step of Undo until the focus leaves it.
  const editWith = (key: string, change: (t: Table) => Table) => {
    const fresh = session.current !== key;
    session.current = key;
    setHistory((h) => {
      const present = change(h.present);
      return fresh ? { past: [...h.past, h.present].slice(-HISTORY), present, future: [] } : { ...h, present, future: [] };
    });
  };
  const edit = (r: number, c: number, value: string) => editWith(`${r}:${c}`, (t) => setCell(t, r, c, value));
  // What a body cell's typing does (spec §6): `=` makes its column a formula column, `'=` writes a text that starts with
  // `=`, and a formula cell without its `=` turns the column back into values, the computed ones kept as data.
  const type = (r: number, c: number, typed: string) => {
    const key = `${r}:${c}`;
    if (r === 0) return edit(r, c, typed);
    if (table.columns[c].formula !== undefined) {
      if (typed.startsWith("=")) return editWith(key, (t) => setFormula(t, c, typed.slice(1)));
      return editWith(key, (t) => setCell(setFormula(result ? writeValues(t, result) : t, c, null), r, c, typed));
    }
    if (typed.startsWith("'=")) return edit(r, c, typed.slice(1));
    if (typed.startsWith("=")) return editWith(key, (t) => setFormula(t, c, typed.slice(1)));
    edit(r, c, typed);
  };
  // Update from source in the editor (spec §5.2): into the grid, one step of Undo; Done writes it.
  const updateFromSource = async () => {
    if (!table.source || path === undefined) return;
    setUpdating(true);
    setMessage(t("blocks.source.updating"));
    const fetched = await fetchRows(t, vaultOf(path), table.source);
    setUpdating(false);
    if (!("rows" in fetched)) return setMessage(fetched.link ? `${fetched.text} ${fetched.link.label}: ${fetched.link.href}` : fetched.text);
    commit(updatedTable(table, fetched.rows));
    setMessage(t("blocks.source.updated", { count: fetched.rows.length - 1, n: (fetched.rows.length - 1).toLocaleString(formatLocale()) }));
  };
  // In the step of the header's typing: a rename carries its references along, or is refused where they would point
  // elsewhere (spec §7).
  const finishRename = (c: number) => {
    const from = renaming.current?.c === c ? renaming.current.from : null;
    renaming.current = null;
    const to = table.rows[0].cells[c].trim();
    if (from === null || from === "" || from === to) return;
    const column = table.columns[c];
    const read = table.columns.some((col) => col.formula !== undefined && renameInFormula(col.formula, from, "x") !== col.formula);
    if (!read && column.formula === undefined && !column.summary && !column.format) return;
    const clash = to === "" ? "blocks.table.keepsNameUnnamed" : table.rows[0].cells.some((h, i) => i !== c && h.trim() === to) ? "blocks.table.keepsNameTaken" : null;
    if (clash) {
      setHistory((h) => ({ ...h, present: setCell(h.present, 0, c, from) }));
      setMessage(t(clash, { column: columnName(c), from, to }));
      return;
    }
    setHistory((h) => ({ ...h, present: renameReferences(h.present, from, to) }));
    const elsewhere = id !== null && tables.some((t, i) => i !== own && t.table.columns.some((col) => col.formula !== undefined && referencesColumn(col.formula, id, from)));
    setMessage(elsewhere ? t("blocks.table.readElsewhere", { from }) : null);
  };
  const undo = () => {
    session.current = null;
    setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h));
  };
  const redo = () => {
    session.current = null;
    setHistory((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h));
  };

  // To CSV's and Save to vault…'s text, with how many formulas went out as values.
  const exported = (delimiter: Delimiter) => {
    const { rows: csv, asValues } = csvRows(table, result, { decimalComma: delimiter === ";", summary: csvSummary, formulas: csvFormulas });
    return { csv: writeCsv(csv, delimiter), asValues };
  };

  const columns = table.columns.length;
  const rows = table.rows.length;
  const extras = extraCells(table);
  const mod = isMac() ? "⌘" : "Ctrl";

  // Ctrl/⌘+Z and Ctrl/⌘+Shift+Z are the editor's outside a cell; in one they are the cell's own.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !isKey(e, "Z", "KeyZ")) return;
    if (importing || saving || formatting !== null || (e.target as HTMLElement).dataset.cell !== undefined) return;
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  };

  const onCellKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      // Down a row; on the last one, a new row (spec §4.2).
      e.preventDefault();
      if (r < rows - 1) grid.current?.querySelector<HTMLElement>(cellSelector(r + 1, c))?.focus();
      else commit(insertRow(table, rows), cellSelector(r + 1, c));
    } else if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // To the next or previous cell; past the last or the first one, the focus moves on as Tab moves it (to Done).
      const at = r * columns + c + (e.shiftKey ? -1 : 1);
      if (at < 0 || at >= rows * columns) return;
      e.preventDefault();
      grid.current?.querySelector<HTMLElement>(cellSelector(Math.floor(at / columns), at % columns))?.focus();
    }
  };

  // A cell holds one line: a pasted line break becomes a space.
  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text/plain");
    if (!/[\r\n]/.test(pasted)) return;
    e.preventDefault();
    const flat = pasted.replace(/\r\n|\r|\n/g, " ");
    if (typeof document.execCommand === "function" && document.execCommand("insertText", false, flat)) return;
    const input = e.currentTarget;
    const start = input.selectionStart ?? input.value.length;
    edit(r, c, input.value.slice(0, start) + flat + input.value.slice(input.selectionEnd ?? start));
  };

  // A row or column dragged by its handle (pointer events, so by touch too): the slot it goes to is the number of
  // columns (rows) whose middle the pointer has passed; a row never goes above the header.
  const startDrag = (axis: "col" | "row", from: number) => (e: ReactPointerEvent) => {
    if (e.button !== 0 || !grid.current) return;
    e.preventDefault();
    const area = grid.current;
    const slotAt = (x: number, y: number) => {
      const rects = [...area.querySelectorAll<HTMLElement>(axis === "col" ? "[data-col]" : "[data-row]")].map((el) => el.getBoundingClientRect());
      const origin = area.getBoundingClientRect();
      let to = rects.filter((r) => (axis === "col" ? x > r.left + r.width / 2 : y > r.top + r.height / 2)).length;
      if (axis === "row") to = Math.max(1, to);
      const edge = to < rects.length ? (axis === "col" ? rects[to].left : rects[to].top) : axis === "col" ? rects[to - 1].right : rects[to - 1].bottom;
      return { to, at: edge - (axis === "col" ? origin.left : origin.top) };
    };
    const move = (ev: PointerEvent) => setDrag({ axis, from, ...slotAt(ev.clientX, ev.clientY) });
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDrag(null);
      if (ev.type !== "pointerup") return;
      const { to } = slotAt(ev.clientX, ev.clientY);
      if (to === from || to === from + 1) return;
      const index = to > from ? to - 1 : to;
      commit(axis === "col" ? moveColumn(table, from, index) : moveRow(table, from, index), `[data-move-${axis}="${index}"]`);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // The handle's keys: a column left and right, a row up and down (the header stays first).
  const onHandleKey = (axis: "col" | "row", from: number) => (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (step === undefined || (axis === "col") !== (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
    e.preventDefault();
    const to = from + step;
    if (axis === "col" ? to < 0 || to >= columns : to < 1 || to >= rows) return;
    commit(axis === "col" ? moveColumn(table, from, to) : moveRow(table, from, to), `[data-move-${axis}="${to}"]`);
  };

  // Sort rows for good (table sort and filter spec, Editor): by the values Read mode shows, a formula column's computed
  // ones; as one step of Undo. Columns by their place, as two may share a name.
  const sortRows = (c: number, dir: "asc" | "desc") => {
    const cells = table.rows.slice(1).map((row, r) =>
      row.cells.map((raw, cc) => {
        const v = table.columns[cc].formula !== undefined ? result?.cells[r]?.[cc] : undefined;
        const text = v ? rawOf(v) : raw.trim();
        return { text, sort: text };
      }),
    );
    const order = visibleRows(cells, table.columns.map((_, i) => String(i)), { sort: { column: String(c), dir }, filters: {} }, formatLocale());
    commit(orderRows(table, order));
    setMessage(table.columns.some((col) => col.formula !== undefined && /\bprev\b/.test(col.formula)) ? t("blocks.table.sortedPrev") : null);
  };

  return (
    <div onKeyDown={onKeyDown} className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-1 border-b border-line px-4 py-1.5">
        <button type="button" aria-label={t("blocks.table.undo")} title={t("blocks.table.undoTitle", { keys: `${mod}+Z` })} disabled={history.past.length === 0} onClick={undo} className="flex size-8 items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent">
          <Undo2 size={16} aria-hidden />
        </button>
        <button type="button" aria-label={t("blocks.table.redo")} title={t("blocks.table.redoTitle", { keys: `${mod}+Shift+Z` })} disabled={history.future.length === 0} onClick={redo} className="flex size-8 items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent">
          <Redo2 size={16} aria-hidden />
        </button>
        <div role="group" aria-label={t("blocks.table.view")} className="ml-2 flex gap-1">
          {(["table", "chart"] as const).map((v) => {
            const Icon = v === "table" ? Grid3x3 : ChartColumn;
            return (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-accent ${view === v ? "bg-accent/15 text-text" : "text-muted hover:text-text"}`}>
                <Icon size={14} aria-hidden />
                {t(`blocks.table.views.${v}`)}
              </button>
            );
          })}
        </div>
        {view === "table" && (
          <>
            <button
              type="button"
              aria-pressed={highlight}
              onClick={() => {
                setHighlight(!highlight);
                writeHighlight(!highlight);
              }}
              className={`flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent ${highlight ? "bg-accent/15" : "text-muted"}`}
            >
              <Highlighter size={14} aria-hidden />
              {t("blocks.table.highlightHeader")}
            </button>
            {table.source && path !== undefined && curl && (
              <button type="button" disabled={updating} onClick={() => void updateFromSource()} title={table.source.note} className={`${barButton} ml-auto disabled:opacity-60`}>
                <RefreshCw size={14} aria-hidden />
                {t("blocks.source.update")}
              </button>
            )}
            <button type="button" onClick={() => setImporting(true)} className={`${barButton} ${table.source && path !== undefined && curl ? "" : "ml-auto"}`}>
              <FileUp size={14} aria-hidden />
              {t("blocks.table.fromCsv")}
            </button>
            {path !== undefined && curl && (
              <button type="button" onClick={() => setSourcing(true)} className={barButton}>
                <Globe size={14} aria-hidden />
                {t("blocks.sourcePicker.open")}
              </button>
            )}
            {/* What goes out, and how, in one frame: the summary row and the formulas change the file only, never the table. */}
            <div role="group" aria-label={t("blocks.table.csvExport")} className="flex flex-wrap items-center gap-1 rounded-[10px] border border-line py-0.5 pr-1 pl-2.5">
              <span aria-hidden className="text-[0.6875rem] font-semibold tracking-wide text-dim uppercase">
                {t("blocks.table.export")}
              </span>
              <button
                type="button"
                onClick={() => {
                  const { csv, asValues } = exported(csvDelimiter);
                  download(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${name ?? "Note"} table.csv`);
                  setMessage(asValuesText(t, asValues));
                }}
                className={barButton}
              >
                <Download size={14} aria-hidden />
                {t("blocks.table.toCsv")}
              </button>
              {path !== undefined && (
                <button type="button" onClick={() => setSaving(true)} className={barButton}>
                  <FolderDown size={14} aria-hidden />
                  {t("blocks.table.saveToVault")}
                </button>
              )}
              <select
                aria-label={t("blocks.table.csvDelimiter")}
                title={t("blocks.table.csvDelimiter")}
                value={csvDelimiter}
                onChange={(e) => {
                  const d = e.target.value as Delimiter;
                  setCsvDelimiter(d);
                  writeCsvDelimiter(d);
                }}
                className="h-8 rounded-[8px] border border-line bg-surface-2 px-1.5 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                {delimiters.map((d) => (
                  <option key={d} value={d}>
                    {t(`blocks.csv.delimiters.${delimiterName[d]}`)}
                  </option>
                ))}
              </select>
              {table.columns.some((c) => c.summary) && (
                <label className={`${barButton} cursor-pointer`}>
                  <input type="checkbox" checked={csvSummary} onChange={(e) => setCsvSummary(e.target.checked)} className="accent-accent" />
                  {t("blocks.table.summaryRow")}
                </label>
              )}
              {table.columns.some((c) => c.formula !== undefined || c.summary) && (
                <label className={`${barButton} cursor-pointer`} title={t("blocks.table.spreadsheetRuns")}>
                  <input
                    type="checkbox"
                    checked={csvFormulas}
                    onChange={(e) => {
                      setCsvFormulas(e.target.checked);
                      setMessage(e.target.checked ? t("blocks.table.spreadsheetRunsSentence") : null);
                    }}
                    className="accent-accent"
                  />
                  {t("blocks.table.asSpreadsheetFormulas")}
                </label>
              )}
            </div>
          </>
        )}
      </div>
      {view === "chart" && <ChartView table={table} name={name} path={path} onChange={(next) => commit(next)} copyBlock={path ? copyBlock : undefined} eventRows={eventRowsOf(note ?? "", (table.chart ?? null)?.eventsFrom)} />}
      <div hidden={view !== "table"} className="min-h-0 flex-1 overflow-auto px-4 py-3">
        <div ref={grid} className="group/grid relative inline-grid min-w-max gap-px border border-line bg-line" style={{ gridTemplateColumns: `auto repeat(${columns}, auto)` }}>
          <div className="bg-surface-2" />
          {table.columns.map((column, c) => {
            const name = columnName(c);
            const AlignIcon = alignIcon[column.align];
            const format = parseFormat(column.format);
            const FormatIcon = formatIcon[format.kind];
            // A format is kept by the column's name (spec §4.7): one without a name, or with another's, can't have one.
            const header = table.rows[0].cells[c].trim();
            const unnamed = header === "" ? t("blocks.table.unnamed") : table.rows[0].cells.some((h, i) => i !== c && h.trim() === header) ? t("blocks.table.nameTaken") : null;
            return (
              <div key={c} data-col={c} className="relative flex h-5 items-center gap-0.5 bg-surface-2 px-1 text-[0.6875rem] text-dim">
                {c === 0 && <Station label={t("blocks.table.insertColumnBefore", { column: "A" })} place="left-0 top-1/2 -translate-x-1/2 -translate-y-1/2" onClick={() => commit(insertColumn(table, 0), cellSelector(0, 0))} />}
                <button type="button" aria-label={t("blocks.table.moveColumn", { column: name })} title={t("blocks.table.moveColumn", { column: name })} data-move-col={c} onPointerDown={startDrag("col", c)} onKeyDown={onHandleKey("col", c)} className={`${control} cursor-grab touch-none`}>
                  <GripVertical size={12} aria-hidden />
                </button>
                <span className="flex-1 text-center font-medium">{name}</span>
                {column.formula !== undefined && (
                  <span role="img" aria-label={t("blocks.table.formulaColumn")} title={t("blocks.table.formulaOf", { column: name, formula: column.formula })} className="font-serif italic text-text">
                    ƒ
                  </span>
                )}
                <button
                  type="button"
                  aria-label={t("blocks.table.formatNow", { column: name, format: t(`blocks.table.kinds.${format.kind}`) })}
                  title={unnamed ?? t("blocks.table.formatIs", { column: name, format: t(`blocks.table.kinds.${format.kind}`) })}
                  disabled={unnamed !== null}
                  onClick={() => setFormatting(c)}
                  className={`${control} disabled:opacity-40`}
                >
                  <FormatIcon size={12} aria-hidden />
                </button>
                <Menu
                  label={t("blocks.table.sortBy", { column: name })}
                  title={t("blocks.table.sortBy", { column: name })}
                  placement="below"
                  className={control}
                  items={[
                    { label: t("blocks.table.ascending"), icon: ArrowUp, onSelect: () => sortRows(c, "asc") },
                    { label: t("blocks.table.descending"), icon: ArrowDown, onSelect: () => sortRows(c, "desc") },
                  ]}
                >
                  <ArrowUpDown size={12} aria-hidden />
                </Menu>
                <button type="button" aria-label={t("blocks.table.alignNow", { column: name, align: t(`blocks.table.aligns.${column.align}`) })} title={t("blocks.table.alignIs", { column: name, align: t(`blocks.table.aligns.${column.align}`) })} onClick={() => commit(setAlign(table, c, nextAlign[column.align]))} className={control}>
                  <AlignIcon size={12} aria-hidden />
                </button>
                {columns > 1 && (
                  <button type="button" aria-label={t("blocks.table.deleteColumn", { column: name })} title={t("blocks.table.deleteColumn", { column: name })} onClick={() => commit(deleteColumn(table, c))} className={control}>
                    <X size={12} aria-hidden />
                  </button>
                )}
                <Station label={t("blocks.table.insertColumnAfter", { column: name })} place="right-0 top-1/2 translate-x-1/2 -translate-y-1/2" onClick={() => commit(insertColumn(table, c + 1), cellSelector(0, c + 1))} />
              </div>
            );
          })}
          {table.rows.map((row, r) => (
            <Fragment key={r}>
              <div data-row={r} className="relative flex items-center gap-0.5 bg-surface-2 px-1 text-[0.6875rem] text-dim">
                {r > 0 && (
                  <button type="button" aria-label={t("blocks.table.moveRow", { row: r + 1 })} title={t("blocks.table.moveRow", { row: r + 1 })} data-move-row={r} onPointerDown={startDrag("row", r)} onKeyDown={onHandleKey("row", r)} className={`${control} cursor-grab touch-none`}>
                    <GripVertical size={12} aria-hidden />
                  </button>
                )}
                <span className="min-w-3 flex-1 text-center font-medium">{r + 1}</span>
                {r > 0 && (
                  <button type="button" aria-label={t("blocks.table.deleteRow", { row: r + 1 })} title={t("blocks.table.deleteRow", { row: r + 1 })} onClick={() => commit(deleteRow(table, r))} className={control}>
                    <X size={12} aria-hidden />
                  </button>
                )}
                <Station label={t("blocks.table.insertRowAfter", { row: r + 1 })} place="bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2" onClick={() => commit(insertRow(table, r + 1), cellSelector(r + 1, 0))} />
              </div>
              {row.cells.map((value, c) => {
                const header = r === 0 && highlight;
                const kind = parseFormat(table.columns[c].format).kind;
                const formula = r > 0 ? table.columns[c].formula : undefined;
                const computed = formula !== undefined ? result?.cells[r - 1]?.[c] : undefined;
                const failed = computed?.kind === "error" ? computed.message : null;
                // A formula cell shows its value, and its column's formula while it has the focus; a text that starts
                // with = shows its escape.
                const shown = formula !== undefined ? (focused === `${r}:${c}` ? `=${formula}` : failed !== null ? "⚠" : computed ? rawOf(computed) : value) : r > 0 && value.startsWith("=") ? `'${value}` : value;
                const wrong = r > 0 && formula === undefined && !isRawValue(value.trim(), table.columns[c].format);
                return (
                  <div key={c} data-highlight={header || undefined} className={`grid min-w-16 ${header ? "bg-accent/10 font-semibold text-text" : "bg-bg text-text-body"}`}>
                    <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-pre px-2 py-1 text-[max(1rem,16px)] leading-normal">
                      {shown}{" "}
                    </span>
                    <input
                      aria-label={`${columnName(c)}${r + 1}`}
                      data-cell={`${r}:${c}`}
                      aria-invalid={wrong || failed !== null || undefined}
                      title={wrong ? (kind === "text" ? "" : t(`blocks.table.expected.${kind}`)) : (failed ?? undefined)}
                      data-autofocus={r === 0 && c === 0 ? "" : undefined}
                      value={shown}
                      spellCheck={false}
                      onChange={(e) => type(r, c, e.target.value)}
                      onFocus={() => {
                        setFocused(`${r}:${c}`);
                        if (r === 0) renaming.current = { c, from: value.trim() };
                      }}
                      onBlur={() => {
                        session.current = null;
                        setFocused(null);
                        if (r === 0) finishRename(c);
                      }}
                      onKeyDown={onCellKey(r, c)}
                      onPaste={onPaste(r, c)}
                      className={`col-start-1 row-start-1 w-full min-w-0 bg-transparent px-2 py-1 text-[max(1rem,16px)] leading-normal caret-accent outline-none focus:outline-2 focus:-outline-offset-2 focus:outline-accent ${alignText[table.columns[c].align]} ${wrong ? "underline decoration-dotted underline-offset-4" : ""}`}
                    />
                  </div>
                );
              })}
            </Fragment>
          ))}
          <div className="flex items-center justify-center bg-surface-2 px-1 text-[0.6875rem] font-medium text-dim" title={t("blocks.table.summaryRow")}>
            Σ
          </div>
          {table.columns.map((column, c) => {
            const summary = column.summary;
            const custom = summary !== undefined && !(SUMMARY_NAMES as readonly string[]).includes(summary);
            const v = result?.summary[c] ?? null;
            
            return (
              <div key={c} data-summary={c} className="flex min-w-16 flex-col gap-1 border-t-2 border-line bg-surface px-1.5 py-1 text-sm">
                <select
                  aria-label={t("blocks.table.summaryOf", { column: columnName(c) })}
                  value={summary === undefined ? "" : custom ? "custom" : summary}
                  onChange={(e) => commit(setSummary(table, c, e.target.value === "" ? null : e.target.value === "custom" ? "values.last()" : e.target.value))}
                  className="h-7 rounded-[6px] border border-line bg-surface-2 px-1 text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <option value="">{t("blocks.table.none")}</option>
                  {SUMMARY_NAMES.map((n) => (
                    <option key={n} value={n}>
                      {t(`blocks.table.summaries.${n}`)}
                    </option>
                  ))}
                  <option value="custom">{t("blocks.table.custom")}</option>
                </select>
                {custom && (
                  <input
                    aria-label={t("blocks.table.summaryFormula", { column: columnName(c) })}
                    data-cell={`s:${c}`}
                    value={summary}
                    spellCheck={false}
                    onChange={(e) => editWith(`s:${c}`, (t) => setSummary(t, c, e.target.value))}
                    onBlur={() => (session.current = null)}
                    className="h-7 min-w-0 rounded-[6px] border border-line bg-bg px-1.5 font-mono text-xs text-text outline-none focus:outline-2 focus:-outline-offset-2 focus:outline-accent"
                  />
                )}
                {v !== null && (
                  <span data-summary-value className="px-0.5 font-semibold text-text" title={v.kind === "error" ? v.message : undefined}>
                    {v.kind === "error" ? "⚠" : rawOf(v)}
                  </span>
                )}
              </div>
            );
          })}
          {drag && (
            <div
              data-testid="drop-indicator"
              aria-hidden
              className={`pointer-events-none absolute z-20 bg-flag-blue ${drag.axis === "col" ? "inset-y-0 -ml-px w-0.5" : "inset-x-0 -mt-px h-0.5"}`}
              style={drag.axis === "col" ? { left: drag.at } : { top: drag.at }}
            />
          )}
        </div>
      </div>
      {(() => {
        const [r, c] = (focused ?? "").split(":").map(Number);
        const formula = focused !== null && r > 0 ? table.columns[c]?.formula : undefined;
        const failed = formula !== undefined ? result?.cells[r - 1]?.[c] : undefined;
        // Where a formula or summary is kept, said while the table has one: a Custom… summary is no cell, so it isn't
        // looked for among them.
        const kept = table.columns.some((col) => col.formula !== undefined || col.summary !== undefined) ? t("blocks.table.whereKept") : null;
        const hint = formula !== undefined ? (failed?.kind === "error" ? t("blocks.table.formulaHintError", { column: columnName(c), error: failed.message }) : t("blocks.table.formulaHint", { column: columnName(c) })) : (message ?? kept);
        return hint && view === "table" ? (
          <p role="status" className="flex-none border-t border-line px-4 py-2 text-sm text-muted">
            {hint}
          </p>
        ) : null;
      })()}
      {formatting !== null && (
        <FormatMenu
          column={columnName(formatting)}
          entry={table.columns[formatting].format}
          onClose={() => setFormatting(null)}
          onDone={(entry) => {
            const c = formatting;
            setFormatting(null);
            commit(setFormat(table, c, entry));
          }}
        />
      )}
      {importing && (
        <CsvImport
          vault={path === undefined ? undefined : vaultOf(path)}
          folder={path === undefined ? undefined : folderOf(path)}
          onClose={() => setImporting(false)}
          onImport={(rows) => {
            setImporting(false);
            commit(tableFromRows(rows, table), cellSelector(0, 0));
          }}
        />
      )}
      {sourcing && path !== undefined && (
        <TableSourceDialog
          vault={vaultOf(path)}
          folder={folderOf(path)}
          current={table.source ?? null}
          onClose={() => setSourcing(false)}
          onStop={() => {
            setSourcing(false);
            commit({ ...table, source: null });
          }}
          onFetched={(source, rows) => {
            setSourcing(false);
            commit({ ...updatedTable(table, rows), source }, cellSelector(0, 0));
            setMessage(t("blocks.source.updated", { count: rows.length - 1, n: (rows.length - 1).toLocaleString(formatLocale()) }));
          }}
        />
      )}
      {saving && path !== undefined && (
        <SaveCsvToVault
          vault={vaultOf(path)}
          file={inVault(`${folderOf(path)}/${name ?? "Note"} table.${csvDelimiter === "\t" ? "tsv" : "csv"}`)}
          csv={(tsv) => exported(tsv ? "\t" : csvDelimiter).csv}
          onClose={() => setSaving(false)}
          onSaved={(file) => {
            setSaving(false);
            const { asValues } = exported(csvDelimiter);
            setMessage(asValues > 0 ? t("blocks.table.savedAsWith", { file, values: asValuesText(t, asValues) ?? "" }) : t("blocks.table.savedAs", { file }));
          }}
        />
      )}
      {extras.cells > 0 && (
        <p className="flex-none border-t border-line px-4 py-2 text-sm text-muted">
          {t("blocks.table.extras", { count: extras.cells, n: extras.cells.toLocaleString(formatLocale()) })}{" "}
          <button type="button" onClick={() => commit(addColumnsForExtras(table))} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            {t(extras.cells === 1 ? "blocks.table.addColumnsForIt" : "blocks.table.addColumnsForThem", { count: extras.columns, n: extras.columns.toLocaleString(formatLocale()) })}
          </button>
        </p>
      )}
    </div>
  );
}
