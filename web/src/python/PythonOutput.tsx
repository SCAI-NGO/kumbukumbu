// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's output (preview spec §5.2): text as text, tables the app builds from column data, figures from PNG
// bytes. Nothing from Python is rendered as HTML or Markdown.
import { ArrowDown, ArrowUp, ArrowUpDown, ChartColumn, ChevronLeft, ChevronRight, Filter, TableProperties } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { labelClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { plotOf } from "../note/blocks/chartData";
import { ChartPicture } from "../note/blocks/ChartEmbed";
import type { ChartSettings } from "../note/blocks/chartSettings";
import ChartView from "../note/blocks/ChartView";
import type { Table as NoteTable } from "../note/blocks/tableModel";
import { NO_VIEW, nextSort, visibleRows, type Cell, type TableView } from "../note/blocks/tableView";
import type { Column, Frame } from "./columns";
import { chartFromPython, frameTable } from "./frameTable";
import type { FromWorker } from "./protocol";

export type OutputItem =
  | { kind: "text"; stream: "stdout" | "stderr" | "value"; text: string }
  | { kind: "table"; frame: Frame; total: number; totalColumns: number }
  | { kind: "figure"; url: string; png: ArrayBuffer; alt: string }
  /** `kumbu.chart()` (ADR 0113): the frame it draws, and its settings as the page took them. */
  | { kind: "chart"; frame: Frame; total: number; chart: ChartSettings }
  | { kind: "error"; traceback: string };

/** What a message of a run adds to the output, if anything: text of a stream runs on in its last item. */
function added(items: OutputItem[], m: FromWorker): OutputItem[] | null {
  if (!("kind" in m)) return null;
  switch (m.kind) {
    case "out":
    case "value": {
      const stream = m.kind === "value" ? "value" : m.stream;
      const last = items.at(-1);
      if (m.kind === "out" && last?.kind === "text" && last.stream === stream) return [...items.slice(0, -1), { ...last, text: last.text + m.text }];
      return [...items, { kind: "text", stream, text: m.text }];
    }
    case "table":
      return [...items, { kind: "table", frame: m.frame, total: m.total, totalColumns: m.totalColumns }];
    case "chart": {
      const chart = chartFromPython(m.chart, m.frame);
      return chart ? [...items, { kind: "chart", frame: m.frame, total: m.total, chart }] : null;
    }
    case "figure":
      return [...items, { kind: "figure", url: URL.createObjectURL(new Blob([m.png], { type: "image/png" })), png: m.png, alt: m.alt }];
    case "error":
      return [...items, { kind: "error", traceback: m.traceback }];
    default:
      return null;
  }
}

const revoke = (items: OutputItem[]) => {
  for (const item of items) if (item.kind === "figure") URL.revokeObjectURL(item.url);
};

/** A block's output: `take` adds a run's message, `clear` empties it; figures' URLs are revoked on clear and unmount. */
export function useOutput() {
  const [items, setItems] = useState<OutputItem[]>([]);
  const current = useRef<OutputItem[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      revoke(current.current);
      current.current = [];
    };
  }, []);
  const take = useCallback((m: FromWorker) => {
    if (!live.current) return;
    const next = added(current.current, m);
    if (!next) return;
    current.current = next;
    setItems(next);
  }, []);
  const clear = useCallback(() => {
    revoke(current.current);
    current.current = [];
    setItems([]);
  }, []);
  return { items, take, clear };
}

/** A cell as text, booleans as Python writes them. */
const cellText = (v: Column["values"][number]) => (v === null ? "" : typeof v === "boolean" ? (v ? "True" : "False") : String(v));

/** The rows a page of a block's table shows (ADR 0113). */
const PAGE = 100;

const toolButton = "flex min-h-8 items-center gap-1.5 rounded-[6px] px-2 text-[0.8125rem] text-text-body hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

/** What the output may do with a table in the note: write it below the block (Insert as table), and where to save a chart's export. */
export type TableActions = { notePath: string; onInsert?(table: NoteTable): Promise<string> };

/**
 * A DataFrame shown by a block (ADR 0113): sorted and filtered as a table's Read view (ADR 0089), not kept (the output is
 * the run's), in pages of 100 rows; Insert as table writes the rows as shown into the note, Chart… draws them. With a
 * `caption` of its own: the variables panel's first rows of a frame.
 */
export function Table({ item, n = 0, actions, caption }: { item: Extract<OutputItem, { kind: "table" }>; n?: number; actions?: TableActions; caption?: string }) {
  const { t } = useTranslation();
  const locale = formatLocale();
  const count = new Intl.NumberFormat(locale);
  const { columns, index } = item.frame;
  const rows = columns[0]?.values.length ?? 0;
  const [view, setView] = useState<TableView>(NO_VIEW);
  const [filtering, setFiltering] = useState(false);
  const [page, setPage] = useState(0);
  const [charting, setCharting] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const names = columns.map((c) => c.name);
  const cells = useMemo(
    () => Array.from({ length: rows }, (_, r) => columns.map((c): Cell => {
      const v = c.values[r] ?? null;
      return { text: cellText(v), sort: typeof v === "number" ? String(v) : cellText(v) };
    })),
    [columns, rows],
  );
  const order = useMemo(() => visibleRows(cells, names, view, locale), [cells, names, view, locale]);
  const pages = Math.max(1, Math.ceil(order.length / PAGE));
  const shownPage = Math.min(page, pages - 1);
  const onPage = order.slice(shownPage * PAGE, (shownPage + 1) * PAGE);
  const filtered = Object.values(view.filters).some((f) => f.trim() !== "");
  const shown = { rows: count.format(rows), totalRows: count.format(item.total), columns: count.format(columns.length), totalColumns: count.format(item.totalColumns) };
  const cutRows = rows < item.total;
  const cutColumns = columns.length < item.totalColumns;
  const cut = cutRows && cutColumns ? t("python.output.showingBoth", shown) : cutRows ? t("python.output.showingRows", shown) : cutColumns ? t("python.output.showingColumns", shown) : null;
  const insert = async (table: NoteTable) => {
    if (!actions?.onInsert) return;
    setSaid(null);
    setSaid(await actions.onInsert(table));
  };
  return (
    <div className="my-2">
      <div className="overflow-x-auto">
        <table className="border-collapse font-mono text-[0.78125rem] [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-0.5 [&_th]:border [&_th]:border-line [&_th]:px-2 [&_th]:py-0.5 [&_th]:text-left">
          <caption className="pb-1 text-left font-sans text-[0.8125rem] text-muted">{caption ?? t("python.output.caption", { number: n, count: item.total, n: count.format(item.total) })}</caption>
          <thead>
            <tr>
              {columns.map((c, i) => {
                const dir = view.sort?.column === c.name ? view.sort.dir : null;
                const Icon = dir === "asc" ? ArrowUp : dir === "desc" ? ArrowDown : ArrowUpDown;
                const label = dir === "asc" ? t("note.tableView.sortedUp", { column: c.name }) : dir === "desc" ? t("note.tableView.sortedDown", { column: c.name }) : t("note.tableView.sortBy", { column: c.name });
                return (
                  <th key={i} scope="col" aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined} className="font-semibold text-text">
                    <span className="inline-flex items-center gap-1">
                      {c.name}
                      <button
                        type="button"
                        aria-label={label}
                        title={label}
                        onClick={() => {
                          setView({ ...view, sort: nextSort(view.sort, c.name) });
                          setPage(0);
                        }}
                        className={`flex size-6 shrink-0 items-center justify-center rounded-[6px] font-normal hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent ${dir ? "text-accent-text" : "text-dim"}`}
                      >
                        <Icon size={13} aria-hidden />
                      </button>
                    </span>
                  </th>
                );
              })}
            </tr>
            {filtering && (
              <tr>
                {columns.map((c, i) => (
                  <td key={i} className="bg-surface-2/50 !p-1">
                    <input
                      type="search"
                      value={view.filters[c.name] ?? ""}
                      onChange={(e) => {
                        const filters = { ...view.filters, [c.name]: e.target.value };
                        if (e.target.value === "") delete filters[c.name];
                        setView({ ...view, filters });
                        setPage(0);
                      }}
                      aria-label={t("note.tableView.filterColumn", { column: c.name })}
                      placeholder={t("note.tableView.filter")}
                      className="w-full min-w-16 rounded-[6px] border border-line bg-bg px-1.5 py-0.5 font-sans text-[0.875em] font-normal text-text placeholder:text-dim focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  </td>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {onPage.map((r) => (
              <tr key={r}>
                {columns.map((c, i) =>
                  i === 0 && index !== undefined ? (
                    <th key={i} scope="row" className="font-normal text-text">
                      {cellText(c.values[r] ?? null)}
                    </th>
                  ) : (
                    <td key={i} className={c.kind === "number" ? "text-right tabular-nums" : undefined}>
                      {cellText(c.values[r] ?? null)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cut && <p className="mt-1 text-[0.8125rem] text-muted">{cut}</p>}
      {filtered && (
        <p role="status" className="mt-1 flex items-center gap-2 text-[0.8125rem] text-muted">
          {t("note.tableView.shown", { shown: count.format(order.length), total: count.format(rows), count: rows })}
          <button type="button" onClick={() => setView({ ...view, filters: {} })} className="rounded-[6px] px-1 text-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-accent">
            {t("note.tableView.clearFilters")}
          </button>
        </p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-1 font-sans">
        {pages > 1 && (
          <>
            <button type="button" aria-label={t("python.output.previousPage")} disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)} className={`${toolButton} disabled:opacity-40`}>
              <ChevronLeft size={14} aria-hidden />
            </button>
            <span className="text-[0.8125rem] text-muted tabular-nums">
              {t("python.output.pageRows", { from: count.format(shownPage * PAGE + 1), to: count.format(Math.min(order.length, (shownPage + 1) * PAGE)), total: count.format(order.length) })}
            </span>
            <button type="button" aria-label={t("python.output.nextPage")} disabled={shownPage >= pages - 1} onClick={() => setPage(shownPage + 1)} className={`${toolButton} disabled:opacity-40`}>
              <ChevronRight size={14} aria-hidden />
            </button>
          </>
        )}
        <button type="button" aria-pressed={filtering} onClick={() => setFiltering(!filtering)} className={toolButton}>
          <Filter size={14} aria-hidden />
          {t("note.tableView.filter")}
        </button>
        {actions?.onInsert && (
          <button type="button" onClick={() => void insert(frameTable(item.frame, order))} className={toolButton}>
            <TableProperties size={14} aria-hidden />
            {t("python.output.insertTable")}
          </button>
        )}
        <button type="button" onClick={() => setCharting(true)} className={toolButton}>
          <ChartColumn size={14} aria-hidden />
          {t("python.output.chart")}
        </button>
        {said && <span className="text-[0.8125rem] text-muted">{said}</span>}
      </div>
      {charting && <FrameChart frame={item.frame} rows={order} actions={actions} onClose={() => setCharting(false)} onInserted={setSaid} />}
    </div>
  );
}

/** Chart… on a block's table: the table editor's chart view over the rows as shown, in a dialog; nothing is written but by Insert. */
function FrameChart({ frame, rows, actions, onClose, onInserted }: { frame: Frame; rows: number[]; actions?: TableActions; onClose(): void; onInserted(said: string): void }) {
  const { t } = useTranslation();
  const [table, setTable] = useState(() => frameTable(frame, rows));
  const dialog = useDialog<HTMLDivElement>(onClose);
  const title = useId();
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} className="flex max-h-[92dvh] w-full max-w-5xl flex-col rounded-t-[16px] border border-line bg-surface sm:rounded-[16px]">
        <div className="flex flex-none items-center justify-between gap-2 border-b border-line py-2 pr-2 pl-4">
          <h2 id={title} className="text-[1.0625rem] font-bold text-text">
            {t("python.output.chartTitle")}
          </h2>
          <button type="button" onClick={onClose} className="min-h-9 rounded-[8px] px-3 text-sm text-text-body focus-visible:outline-2 focus-visible:outline-accent">
            {t("common.close")}
          </button>
        </div>
        <ChartView
          table={table}
          path={actions?.onInsert ? actions.notePath : undefined}
          name={actions?.notePath.split("/").pop()?.replace(/\.md$/i, "")}
          onChange={setTable}
          extra={
            actions?.onInsert && (
              <button
                type="button"
                onClick={() =>
                  void actions.onInsert!(table).then((said) => {
                    onInserted(said);
                    onClose();
                  })
                }
                className="flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-sm text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                <TableProperties size={14} aria-hidden />
                {t("python.output.insertWithChart")}
              </button>
            )
          }
        />
      </div>
    </div>
  );
}

/** `kumbu.chart()`'s chart, drawn by the renderer tables use (ADR 0113). */
function PythonChart({ item }: { item: Extract<OutputItem, { kind: "chart" }> }) {
  const { t } = useTranslation();
  const plot = useMemo(() => plotOf(frameTable(item.frame, undefined, item.chart)), [item]);
  const rows = item.frame.columns[0]?.values.length ?? 0;
  const count = new Intl.NumberFormat(formatLocale());
  return (
    <div className="my-2 font-sans">
      <ChartPicture plot={plot} />
      {rows < item.total && <p className="mt-1 text-[0.8125rem] text-muted">{t("python.output.chartCut", { rows: count.format(rows), total: count.format(item.total) })}</p>}
    </div>
  );
}

/**
 * A figure with its text shown under it, as Keep output writes it: nothing kept is hidden from the reader (spec §7.2).
 * The caption names the figure (also by aria-labelledby, which every reader follows), so the image's own alt is empty
 * and the text is read once.
 */
function Figure({ item }: { item: Extract<OutputItem, { kind: "figure" }> }) {
  const caption = useId();
  return (
    <figure aria-labelledby={caption} className="my-2">
      <img src={item.url} alt="" className="h-auto max-w-full rounded-[6px] bg-white" />
      <figcaption id={caption} className="mt-1 text-[0.8125rem] text-muted">
        {item.alt}
      </figcaption>
    </figure>
  );
}

const preClass = "my-1 overflow-x-auto font-mono text-[0.78125rem] leading-[1.6] whitespace-pre-wrap break-words";

/** The output of a run, in the order it came; `actions` where its tables may be written into the note. */
export function PythonOutput({ items, actions }: { items: OutputItem[]; actions?: TableActions }) {
  const { t } = useTranslation();
  let tables = 0;
  return (
    <div role="group" aria-label={t("python.output.label")} className="px-3.5 py-2 text-text-body">
      {items.map((item, i) => {
        switch (item.kind) {
          case "text":
            return item.stream === "stderr" ? (
              <div key={i} className="my-1">
                <span className={labelClass}>stderr</span>
                <pre className={`${preClass} mt-0 text-warning`}>{item.text.replace(/\n$/, "")}</pre>
              </div>
            ) : (
              <pre key={i} className={preClass}>
                {item.text.replace(/\n$/, "")}
              </pre>
            );
          case "error":
            return (
              <pre key={i} className={`${preClass} text-warning`}>
                {item.traceback.replace(/\n$/, "")}
              </pre>
            );
          case "table":
            return <Table key={i} item={item} n={++tables} actions={actions} />;
          case "chart":
            return <PythonChart key={i} item={item} />;
          case "figure":
            return <Figure key={i} item={item} />;
        }
      })}
    </div>
  );
}
