// SPDX-License-Identifier: AGPL-3.0-or-later
import { Banknote, CalendarDays, ChartColumn, Grid3x3, Download, FileUp, GripVertical, Hash, Highlighter, Minus, Percent, Plus, Redo2, Type, TextAlignCenter, TextAlignEnd, TextAlignStart, Undo2, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { isMac } from "../../palette/usePaletteShortcut";
import type { BlockEditorProps } from "./BlockOverlay";
import { isRawValue, parseFormat, type Format } from "./columnFormats";
import ChartView, { download } from "./ChartView";
import CsvImport from "./CsvImport";
import FormatMenu from "./FormatMenu";
import { delimiterName, delimiters, writeCsv, type Delimiter } from "./csv";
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
  newTable,
  parseTable,
  serialiseTable,
  setAlign,
  setCell,
  setFormat,
  tableFromRows,
  tableRows,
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

const csvKey = "kumbu.csvDelimiter";

// To CSV's delimiter is this browser's choice (spec §4.6), semicolon unless changed.
function readCsvDelimiter(): Delimiter {
  try {
    const stored = localStorage.getItem(csvKey);
    return delimiters.find((d) => d === stored) ?? ";";
  } catch {
    return ";";
  }
}

function writeCsvDelimiter(d: Delimiter) {
  try {
    localStorage.setItem(csvKey, d);
  } catch {
    // Not remembered; it holds while the editor is open.
  }
}

/** The table as a CSV file, saved by the browser. */
const downloadCsv = (rows: string[][], delimiter: Delimiter, name: string) =>
  download(new Blob([writeCsv(rows, delimiter)], { type: "text/csv;charset=utf-8" }), `${name} table.csv`);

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

// What a cell that isn't a raw value of its column's format should hold (spec §4.7).
const expected: Record<Format["kind"], string> = {
  text: "",
  number: "Not a number: write 1234.5",
  currency: "Not an amount: write 1234.5",
  percent: "Not a fraction: write 0.25 for 25 %",
  date: "Not a date: write 2026-11-29",
};

type History = { past: Table[]; present: Table; future: Table[] };
type Drag = { axis: "col" | "row"; from: number; to: number; at: number };

const cellSelector = (r: number, c: number) => `[data-cell="${r}:${c}"]`;

const barButton = "flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

// A strip's small control: a glyph in text-dim, its ring inside it.
const control = "flex size-4 flex-none items-center justify-center rounded-[4px] hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent";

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
export default function TableEditor({ text, name, path, onChange }: BlockEditorProps) {
  // No text is Insert table's: a new table (a blank line it goes on counts as none).
  const isNew = text.trim() === "";
  const [history, setHistory] = useState<History>(() => ({ past: [], present: isNew ? newTable() : parseTable(text), future: [] }));
  const table = history.present;
  const [highlight, setHighlight] = useState(readHighlight);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [importing, setImporting] = useState(false);
  const [formatting, setFormatting] = useState<number | null>(null);
  const [csvDelimiter, setCsvDelimiter] = useState(readCsvDelimiter);
  const [view, setView] = useState<"table" | "chart">("table");
  const grid = useRef<HTMLDivElement>(null);
  // The cell being edited: its typing is one step of Undo until the focus leaves it.
  const session = useRef<string | null>(null);
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    // A new table is nothing while every cell is empty.
    const written = isNew && isEmpty(table) ? null : serialiseTable(table);
    onChange(written === text ? null : written);
  }, [table, text, isNew, onChange]);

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
  const edit = (r: number, c: number, value: string) => {
    const key = `${r}:${c}`;
    const fresh = session.current !== key;
    session.current = key;
    setHistory((h) => {
      const present = setCell(h.present, r, c, value);
      return fresh ? { past: [...h.past, h.present].slice(-HISTORY), present, future: [] } : { ...h, present, future: [] };
    });
  };
  const undo = () => {
    session.current = null;
    setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h));
  };
  const redo = () => {
    session.current = null;
    setHistory((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h));
  };

  const columns = table.columns.length;
  const rows = table.rows.length;
  const extras = extraCells(table);
  const mod = isMac() ? "⌘" : "Ctrl";

  // Ctrl/⌘+Z and Ctrl/⌘+Shift+Z are the editor's outside a cell; in one they are the cell's own.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "z") return;
    if (importing || formatting !== null || (e.target as HTMLElement).dataset.cell !== undefined) return;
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

  return (
    <div onKeyDown={onKeyDown} className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-1 border-b border-line px-4 py-1.5">
        <button type="button" aria-label="Undo" title={`Undo (${mod}+Z)`} disabled={history.past.length === 0} onClick={undo} className="flex size-8 items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent">
          <Undo2 size={16} aria-hidden />
        </button>
        <button type="button" aria-label="Redo" title={`Redo (${mod}+Shift+Z)`} disabled={history.future.length === 0} onClick={redo} className="flex size-8 items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent">
          <Redo2 size={16} aria-hidden />
        </button>
        <div role="group" aria-label="View" className="ml-2 flex gap-1">
          {(["table", "chart"] as const).map((v) => {
            const Icon = v === "table" ? Grid3x3 : ChartColumn;
            return (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-accent ${view === v ? "bg-accent/15 text-text" : "text-muted hover:text-text"}`}>
                <Icon size={14} aria-hidden />
                {v === "table" ? "Table" : "Chart"}
              </button>
            );
          })}
        </div>
        {view === "table" && (
          <>
        <button type="button" onClick={() => setImporting(true)} className={`${barButton} ml-auto`}>
          <FileUp size={14} aria-hidden />
          From CSV…
        </button>
        <button type="button" onClick={() => downloadCsv(tableRows(table, csvDelimiter === ";"), csvDelimiter, name ?? "Note")} className={barButton}>
          <Download size={14} aria-hidden />
          To CSV
        </button>
        <select
          aria-label="CSV delimiter"
          title="CSV delimiter"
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
              {delimiterName[d]}
            </option>
          ))}
        </select>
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
          Highlight header
        </button>
          </>
        )}
      </div>
      {view === "chart" && <ChartView table={table} name={name} path={path} onChange={(next) => commit(next)} />}
      <div hidden={view !== "table"} className="min-h-0 flex-1 overflow-auto px-4 py-3">
        <div ref={grid} className="group/grid relative inline-grid gap-px border border-line bg-line" style={{ gridTemplateColumns: `auto repeat(${columns}, auto)` }}>
          <div className="bg-surface-2" />
          {table.columns.map((column, c) => {
            const name = columnName(c);
            const AlignIcon = alignIcon[column.align];
            const format = parseFormat(column.format);
            const FormatIcon = formatIcon[format.kind];
            // A format is kept by the column's name (spec §4.7): one without a name, or with another's, can't have one.
            const header = table.rows[0].cells[c].trim();
            const unnamed = header === "" ? "Name the column to give it a format" : table.rows[0].cells.some((h, i) => i !== c && h.trim() === header) ? "Another column has this name" : null;
            return (
              <div key={c} data-col={c} className="relative flex h-5 items-center gap-0.5 bg-surface-2 px-1 text-[11px] text-dim">
                {c === 0 && <Station label="Insert column before A" place="left-0 top-1/2 -translate-x-1/2 -translate-y-1/2" onClick={() => commit(insertColumn(table, 0), cellSelector(0, 0))} />}
                <button type="button" aria-label={`Move column ${name}`} title={`Move column ${name}`} data-move-col={c} onPointerDown={startDrag("col", c)} onKeyDown={onHandleKey("col", c)} className={`${control} cursor-grab touch-none`}>
                  <GripVertical size={12} aria-hidden />
                </button>
                <span className="flex-1 text-center font-medium">{name}</span>
                <button
                  type="button"
                  aria-label={`Format of column ${name}, now ${format.kind}`}
                  title={unnamed ?? `Format of column ${name}: ${format.kind}`}
                  disabled={unnamed !== null}
                  onClick={() => setFormatting(c)}
                  className={`${control} disabled:opacity-40`}
                >
                  <FormatIcon size={12} aria-hidden />
                </button>
                <button type="button" aria-label={`Align column ${name}, now ${column.align}`} title={`Align column ${name}: ${column.align}`} onClick={() => commit(setAlign(table, c, nextAlign[column.align]))} className={control}>
                  <AlignIcon size={12} aria-hidden />
                </button>
                {columns > 1 && (
                  <button type="button" aria-label={`Delete column ${name}`} title={`Delete column ${name}`} onClick={() => commit(deleteColumn(table, c))} className={control}>
                    <X size={12} aria-hidden />
                  </button>
                )}
                <Station label={`Insert column after ${name}`} place="right-0 top-1/2 translate-x-1/2 -translate-y-1/2" onClick={() => commit(insertColumn(table, c + 1), cellSelector(0, c + 1))} />
              </div>
            );
          })}
          {table.rows.map((row, r) => (
            <Fragment key={r}>
              <div data-row={r} className="relative flex items-center gap-0.5 bg-surface-2 px-1 text-[11px] text-dim">
                {r > 0 && (
                  <button type="button" aria-label={`Move row ${r + 1}`} title={`Move row ${r + 1}`} data-move-row={r} onPointerDown={startDrag("row", r)} onKeyDown={onHandleKey("row", r)} className={`${control} cursor-grab touch-none`}>
                    <GripVertical size={12} aria-hidden />
                  </button>
                )}
                <span className="min-w-3 flex-1 text-center font-medium">{r + 1}</span>
                {r > 0 && (
                  <button type="button" aria-label={`Delete row ${r + 1}`} title={`Delete row ${r + 1}`} onClick={() => commit(deleteRow(table, r))} className={control}>
                    <X size={12} aria-hidden />
                  </button>
                )}
                <Station label={`Insert row after ${r + 1}`} place="bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2" onClick={() => commit(insertRow(table, r + 1), cellSelector(r + 1, 0))} />
              </div>
              {row.cells.map((value, c) => {
                const header = r === 0 && highlight;
                const kind = parseFormat(table.columns[c].format).kind;
                const wrong = r > 0 && !isRawValue(value.trim(), table.columns[c].format);
                return (
                  <div key={c} data-highlight={header || undefined} className={`grid min-w-16 ${header ? "bg-accent/10 font-semibold text-text" : "bg-bg text-text-body"}`}>
                    <span aria-hidden className="invisible col-start-1 row-start-1 whitespace-pre px-2 py-1 text-[16px] leading-normal">
                      {value}{" "}
                    </span>
                    <input
                      aria-label={`${columnName(c)}${r + 1}`}
                      data-cell={`${r}:${c}`}
                      aria-invalid={wrong || undefined}
                      title={wrong ? expected[kind] : undefined}
                      data-autofocus={r === 0 && c === 0 ? "" : undefined}
                      value={value}
                      spellCheck={false}
                      onChange={(e) => edit(r, c, e.target.value)}
                      onBlur={() => (session.current = null)}
                      onKeyDown={onCellKey(r, c)}
                      onPaste={onPaste(r, c)}
                      className={`col-start-1 row-start-1 w-full min-w-0 bg-transparent px-2 py-1 text-[16px] leading-normal caret-accent outline-none focus:outline-2 focus:-outline-offset-2 focus:outline-accent ${alignText[table.columns[c].align]} ${wrong ? "underline decoration-dotted underline-offset-4" : ""}`}
                    />
                  </div>
                );
              })}
            </Fragment>
          ))}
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
          onClose={() => setImporting(false)}
          onImport={(rows) => {
            setImporting(false);
            commit(tableFromRows(rows, table), cellSelector(0, 0));
          }}
        />
      )}
      {extras.cells > 0 && (
        <p className="flex-none border-t border-line px-4 py-2 text-sm text-muted">
          {extras.cells === 1 ? "1 cell beyond the header is" : `${extras.cells} cells beyond the header are`} dropped from rows you change.{" "}
          <button type="button" onClick={() => commit(addColumnsForExtras(table))} className="text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            Add {extras.columns === 1 ? "1 column" : `${extras.columns} columns`} for {extras.cells === 1 ? "it" : "them"}
          </button>
        </p>
      )}
    </div>
  );
}
