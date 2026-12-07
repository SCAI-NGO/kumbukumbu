// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from "i18next";
import { ChartColumn, Code, Ellipsis, SlidersHorizontal, FilePlus, Grid3x3, LoaderCircle, RefreshCw, Sheet, Table, Terminal } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { titleOf } from "../api/paths";
import type { ChartSettings } from "../note/blocks/chartSettings";
import ChartView from "../note/blocks/ChartView";
import { Menu, type MenuItem } from "../components/Menu";
import { formatLocale } from "../i18n/i18n";
import { useCopied } from "../shell/useCopied";
import { useInWindow } from "../windows/context";
import { usePathHref } from "./cells";
import type { QueryRun, RunFailure, RunHandle, RunRequest, RunSort, RunWarning } from "./contract";
import { useDeviceState } from "./deviceState";
import { countText, parseDate, toCsv, toMarkdown } from "./format";
import ResultTable from "./ResultTable";
import { useBlockCellEditing } from "./edit/useCellEditing";
import { useRunner } from "./fakeRunner";
import { chartOf, chartTable, viewChart } from "./resultChart";
import { NOT_KEPT_OFFLINE } from "./runner";
import type { Blocked } from "./useQueryArgs";

/** Rows a block works out and shows before "Show all N" (F5). */
export const BLOCK_ROWS = 50;
/** How long a run goes before it says so, with Stop (F6): a quick one shouldn't flicker. */
const SLOW_MS = 300;
/** From this many views on, a select instead of tabs (F1). */
const SELECT_FROM = 4;

interface RunState {
  result: QueryRun | null;
  failure: RunFailure | null;
  running: boolean;
  slow: boolean;
  stopped: boolean;
}

/**
 * Runs the request, again whenever it changes (cancelling the run before) or `refresh` moves; the result before stays
 * while the next one runs (F6). `stop()` ends the run on its way, and the result before stays.
 */
function useBlockRun(request: RunRequest, refresh: number, enabled: boolean) {
  const runner = useRunner()!;
  const [state, setState] = useState<RunState>({ result: null, failure: null, running: true, slow: false, stopped: false });
  const handle = useRef<RunHandle | null>(null);
  const key = JSON.stringify(request);

  useEffect(() => {
    if (!enabled) {
      setState((s) => ({ ...s, running: false, slow: false }));
      return;
    }
    let live = true;
    const h = runner(request);
    handle.current = h;
    setState((s) => ({ ...s, running: true, slow: false, stopped: false }));
    const timer = setTimeout(() => live && setState((s) => ({ ...s, slow: true })), SLOW_MS);
    void h.result.then((outcome) => {
      if (!live) return;
      clearTimeout(timer);
      if ("run" in outcome) setState({ result: outcome.run, failure: null, running: false, slow: false, stopped: false });
      else if ("failure" in outcome) setState({ result: null, failure: outcome.failure, running: false, slow: false, stopped: false });
      else setState((s) => ({ ...s, running: false, slow: false, stopped: true }));
    });
    return () => {
      live = false;
      clearTimeout(timer);
      h.stop();
    };
    // The request by its value: a caller's new object with the same contents is the same run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runner, key, refresh, enabled]);

  return { ...state, stop: () => handle.current?.stop() };
}

/** "20:05": the time of the device's copy, when it is behind (X1). */
function clock(iso: string): string {
  const d = parseDate(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** A failure's message, the router's own one in the interface's language; the engine's and the server's stay as they are. */
const failureText = (failure: RunFailure, t: TFunction) => (failure.message === NOT_KEPT_OFFLINE ? t("queries.block.notKeptOffline") : failure.message);

const codeClass = "rounded-[4px] bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8125rem] text-text";

export interface BaseBlockProps {
  /** The query and its arguments; `view` the one shown first, else the query's first. */
  request: Omit<RunRequest, "rows">;
  /** Only `request.view`, as a label (E5: `![[Query#View]]`). */
  pinned?: boolean;
  /** Inside an embed card, which is its frame (E1). */
  bare?: boolean;
  /** The agents' command for this call, in a query note (G8). */
  command?: string;
  /** Write mode at the code, at a position when the failure names one. */
  onShowCode?(position: number | null): void;
  /** A block in a note that isn't a query: its way into one (Q7). */
  onMakeIntoQuery?(): void;
  /** Opens the "Edit query" dialog on this block (C6); only for people who may write the note. */
  onEditQuery?(): void;
  /** A warning's position in the code, for the caret in Write (F7). */
  onGoTo?(position: number): void;
  /** Writes a header's sort into the view's `sort:` (R2); only for people who may write the note. */
  onSaveSort?(view: string, sort: RunSort): void;
  /** Save's label in an embed, naming the note: "Save to Due in a month" (R2). */
  saveLabel?: string;
  /** In a query note: Show N more, in steps (R6), instead of Show all. */
  growBy?: number;
  /** Doesn't run: a parameter has no value (G4: in place of the table) or a wrong one (G7: over the last result, dimmed). */
  blocked?: Blocked | null;
  /** The base's YAML as written, where its views' charts are read (ADR 0063). */
  yaml?: string;
  /** Writes view `index`'s chart, or takes it away (null); resolves to why it couldn't, or null. Only for people who may write the note. */
  onSaveChart?(index: number, chart: ChartSettings | null): Promise<string | null>;
}

/**
 * A base block in Read mode (5.1): the one table, in a note, a query note, an embed, the editor's preview and the
 * settings' overview. A slim header (views, count, warnings, ⋯), the cells by type, and the states of a run.
 */
export default function BaseBlock(props: BaseBlockProps) {
  const { t } = useTranslation();
  const [view, setView] = useState(props.request.view);
  useEffect(() => setView(props.request.view), [props.request.view]);
  // Show all is for this screen only (F9), until the query, its view or its arguments change.
  const base = JSON.stringify({ ...props.request, view });
  const [all, setAll] = useState<{ base: string; rows: number } | null>(null);
  const shownAll = all?.base === base ? all.rows : null;
  const [refresh, setRefresh] = useState(0);
  const blocked = props.blocked ?? null;
  // The header's sort and the collapsed groups, per device, per note and view (R1, groupBy).
  const place = `${props.request.path}#${view ?? ""}`;
  const [sort, setSort] = useDeviceState<RunSort | null>(`sort:${place}`, null);
  const [collapsed, setCollapsed] = useDeviceState<string[]>(`collapsed:${place}`, []);
  const run = useBlockRun({ ...props.request, view, rows: shownAll ?? BLOCK_ROWS, ...(sort ? { sort } : {}) }, refresh, blocked === null);
  const copied = useCopied("mt-2");
  const result = run.result;
  const editCell = useBlockCellEditing(props.request.path);
  // The view's chart as written; a change to it stays on this screen until Save writes it (ADR 0063).
  const shownName = result?.view ?? view ?? "";
  const written = useMemo(() => (props.yaml === undefined ? null : viewChart(props.yaml, shownName)), [props.yaml, shownName]);
  const [draft, setDraft] = useState<{ place: string; chart: ChartSettings | null } | null>(null);
  const [chartSaving, setChartSaving] = useState<{ place: string; error: string | null; busy: boolean } | null>(null);
  const chartPlace = `${place}|${shownName}`;
  const chart = draft?.place === chartPlace ? draft.chart : (written?.chart ?? null);
  const changed = draft?.place === chartPlace && JSON.stringify(draft.chart) !== JSON.stringify(written?.chart ?? null);
  const [shownAs, setShownAs] = useDeviceState<"table" | "chart" | null>(`shown:${place}`, null);
  const asChart = (shownAs ?? (written?.chart ? "chart" : "table")) === "chart";
  const saving = chartSaving?.place === chartPlace ? chartSaving : null;
  const saveChart = async () => {
    if (!written || !props.onSaveChart) return;
    setChartSaving({ place: chartPlace, error: null, busy: true });
    const error = await props.onSaveChart(written.index, chart);
    setChartSaving({ place: chartPlace, error, busy: false });
    if (error === null) setDraft(null);
  };

  const cut = shownAll ?? Math.min(result?.limit ?? Infinity, BLOCK_ROWS);
  const rows = result ? result.rows.slice(0, cut) : [];
  const count = result && countText(result, rows.length);
  const announce = blocked
    ? t(blocked.verb === "Fill in" ? "queries.block.announceFillIn" : "queries.block.announceFix", { param: blocked.param })
    : run.slow && run.running
      ? t("queries.block.running")
      : run.failure
        ? t("queries.block.couldntRun", { message: failureText(run.failure, t) })
        : run.stopped
          ? t("queries.block.stopped")
          : result
            ? result.total === 0
              ? t("queries.block.noRows")
              : count
            : "";

  const menu: MenuItem[] = [
    { label: t("queries.block.refresh"), icon: RefreshCw, onSelect: () => setRefresh((n) => n + 1) },
    ...(props.onEditQuery ? [{ label: t("queries.block.editQuery"), icon: SlidersHorizontal, onSelect: props.onEditQuery }] : []),
    ...(props.onShowCode ? [{ label: t("queries.block.showCode"), icon: Code, onSelect: () => props.onShowCode!(null) }] : []),
    ...(props.onMakeIntoQuery ? [{ label: t("queries.block.makeIntoQuery"), icon: FilePlus, onSelect: props.onMakeIntoQuery }] : []),
    ...(props.command ? [{ label: t("queries.block.copyCommand"), icon: Terminal, onSelect: () => copied.copy(props.command!) }] : []),
    ...(result
      ? [
          { label: t("queries.block.copyMarkdown"), icon: Table, onSelect: () => copied.copy(toMarkdown({ ...result, rows })) },
          { label: t("queries.block.copyCsv"), icon: Sheet, onSelect: () => copied.copy(toCsv({ ...result, rows })) },
        ]
      : []),
  ];

  const views = result?.views ?? [];
  const shownView = shownName;

  return (
    <section
      aria-label={shownView ? t("queries.block.label", { view: shownView }) : t("queries.block.labelBare")}
      data-print-pending={run.running && blocked === null ? "" : undefined}
      className={`k-base relative text-sm ${props.bare ? "" : "my-3 rounded-[10px] border border-line bg-surface"}`}
    >
      <header className="flex flex-wrap items-center gap-1.5 border-b border-line px-2 py-1.5">
        {!props.pinned && views.length >= SELECT_FROM ? (
          <ViewSelect views={views} value={shownView} onChange={setView} />
        ) : !props.pinned && views.length > 1 ? (
          <ViewTabs views={views} value={shownView} onChange={setView} />
        ) : (
          shownView && <span className="px-1.5 py-1 font-medium text-text">{shownView}</span>
        )}
        <div className="flex-1" />
        {result && result.total > 0 && !run.failure && (
          <div role="group" aria-label={t("queries.block.showAs")} className="flex gap-0.5">
            {(["table", "chart"] as const).map((v) => {
              const Icon = v === "table" ? Grid3x3 : ChartColumn;
              const on = (v === "chart") === asChart;
              return (
                <button key={v} type="button" aria-pressed={on} onClick={() => setShownAs(v)} className={`inline-flex min-h-8 items-center gap-1.5 rounded-[6px] px-2 focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-surface-2 font-medium text-text" : "text-muted hover:text-text"}`}>
                  <Icon size={14} aria-hidden />
                  {v === "table" ? t("queries.block.table") : t("queries.block.chart")}
                </button>
              );
            })}
          </div>
        )}
        {run.slow && run.running && (
          <>
            <span className="inline-flex items-center gap-1.5 text-muted">
              <LoaderCircle size={14} aria-hidden className="animate-spin text-accent" />
              {t("queries.block.running")}
            </span>
            <button type="button" onClick={run.stop} className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2.5 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
              {t("queries.block.stop")}
            </button>
          </>
        )}
        {count && result.total > 0 && <span className="px-1 text-muted tabular-nums">{count}</span>}
        {result && rows.length < result.total && (
          <button
            type="button"
            onClick={() => setAll({ base, rows: props.growBy ? Math.min(result.total, rows.length + props.growBy) : result.total })}
            className="min-h-8 rounded-[6px] px-1.5 text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            {props.growBy ? t("queries.block.showMore", { n: Math.min(props.growBy, result.total - rows.length).toLocaleString(formatLocale()) }) : t("queries.block.showAll", { n: result.total.toLocaleString(formatLocale()) })}
          </button>
        )}
        {result?.asOf && <span title={t("queries.block.behind")} className="px-1 text-muted">{t("queries.block.asOf", { time: clock(result.asOf) })}</span>}
        {result && result.warnings.length > 0 && <Warnings warnings={result.warnings} onGoTo={props.onGoTo} />}
        <Menu label={t("queries.block.menu")} items={menu} placement="below" className="inline-flex size-8 items-center justify-center rounded-[6px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
          <Ellipsis size={18} aria-hidden />
        </Menu>
      </header>

      <div role="status" className="sr-only">
        {announce}
      </div>

      {run.stopped && <p className="border-b border-line px-3 py-2 text-[0.8125rem] text-muted">{t("queries.block.stoppedPrevious")}</p>}

      {sort && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5 text-[0.8125rem]">
          <span className="text-text-body">
            <Trans
              i18nKey="queries.block.sortedBy"
              values={{ column: sort.column, arrow: sort.direction === "ASC" ? "↑" : "↓" }}
              components={{ code: <code className="font-mono text-text" />, muted: <span className="text-muted" /> }}
            />
          </span>
          <div className="flex-1" />
          <button type="button" onClick={() => setSort(null)} className="min-h-8 px-1.5 text-text-body focus-visible:outline-2 focus-visible:outline-accent">
            {t("queries.block.reset")}
          </button>
          {props.onSaveSort && (
            <button
              type="button"
              onClick={() => {
                props.onSaveSort!(shownView, sort);
                setSort(null);
              }}
              className="min-h-8 px-1.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              {props.saveLabel ?? t("queries.block.saveToQuery")}
            </button>
          )}
        </div>
      )}
      {blocked && (
        <p className="px-3.5 py-5 text-muted">
          <Trans i18nKey={blocked.verb === "Fill in" ? "queries.block.fillIn" : "queries.block.fix"} values={{ param: blocked.param }} components={{ code: <code className={codeClass} /> }} />
        </p>
      )}
      {blocked?.verb === "Fill in" ? null : run.failure ? (
        <Failure failure={run.failure} onShowCode={props.onShowCode} />
      ) : result && result.total === 0 ? (
        <p className="px-3.5 py-5 text-muted">{t("queries.block.noRowsSentence")}</p>
      ) : result && asChart ? (
        <>
          {changed && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5 text-[0.8125rem]">
              <span className="text-text-body">
                {written && props.onSaveChart ? t("queries.block.chartNotSaved") : t("queries.block.chartOnScreen")}
                {saving?.error && <span className="ml-2 text-warning">{saving.error}</span>}
              </span>
              <div className="flex-1" />
              <button type="button" onClick={() => setDraft(null)} className="min-h-8 px-1.5 text-text-body focus-visible:outline-2 focus-visible:outline-accent">
                {t("queries.block.reset")}
              </button>
              {written && props.onSaveChart && (
                <button type="button" disabled={saving?.busy} onClick={() => void saveChart()} className="min-h-8 px-1.5 font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
                  {t("queries.block.saveToQuery")}
                </button>
              )}
            </div>
          )}
          <div className={`flex min-h-0 flex-col ${run.running || blocked !== null ? "opacity-60" : ""}`}>
            <ChartView
              table={chartTable(result, rows, chart)}
              name={titleOf(props.request.path)}
              path={props.onSaveChart ? props.request.path : undefined}
              onChange={(next) => setDraft({ place: chartPlace, chart: chartOf(next) })}
            />
          </div>
        </>
      ) : result ? (
        <ResultTable
          result={result}
          rows={rows}
          caption={`${shownView} · ${count}`}
          dimmed={run.running || blocked !== null}
          sort={sort}
          onSort={(column) => setSort(sort?.column !== column ? { column, direction: "ASC" } : sort.direction === "ASC" ? { column, direction: "DESC" } : null)}
          collapsed={collapsed}
          onToggleGroup={(label) => setCollapsed(collapsed.includes(label) ? collapsed.filter((c) => c !== label) : [...collapsed, label])}
          editCell={editCell}
        />
      ) : null}
      {copied.status}
    </section>
  );
}

/** The views as tabs, the arrows moving between them (F1, §0a). */
function ViewTabs({ views, value, onChange }: { views: readonly string[]; value: string; onChange(view: string): void }) {
  const { t } = useTranslation();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? views.length - 1 : step ? (i + step + views.length) % views.length : -1;
    if (to < 0) return;
    e.preventDefault();
    refs.current[to]?.focus();
    onChange(views[to]);
  };
  return (
    <div role="tablist" aria-label={t("queries.block.views")} className="flex gap-0.5">
      {views.map((v, i) => (
        <button
          key={v}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={v === value}
          data-print={v === value ? "keep" : undefined}
          tabIndex={v === value ? 0 : -1}
          onClick={() => onChange(v)}
          onKeyDown={(e) => onKey(e, i)}
          className={`min-h-8 rounded-[6px] px-2.5 focus-visible:outline-2 focus-visible:outline-accent ${v === value ? "bg-surface-2 font-medium text-text" : "text-muted hover:text-text"}`}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

function ViewSelect({ views, value, onChange }: { views: readonly string[]; value: string; onChange(view: string): void }) {
  const { t } = useTranslation();
  return (
    <select aria-label={t("queries.block.view")} value={value} onChange={(e) => onChange(e.target.value)} className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
      {views.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
}

/** The warnings badge, expanding the list in place (F1); a type mismatch names its notes (T1). */
function Warnings({ warnings, onGoTo }: { warnings: readonly RunWarning[]; onGoTo?(position: number): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  const href = usePathHref();
  const inWindow = useInWindow();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="min-h-8 rounded-full border border-accent/40 bg-accent/10 px-2.5 text-[0.8125rem] font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        {t("queries.block.warnings", { count: warnings.length, n: warnings.length.toLocaleString(formatLocale()) })}
      </button>
      {open && (
        <ul id={id} className="order-last w-full border-t border-line text-[0.8125rem]">
          {warnings.map((w, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1.5 py-2">
              <code className="font-mono text-accent-text">{w.code}</code>
              <span className="text-text-body">{w.message}</span>
              {w.notes?.map((n) => (
                <span key={n.path} className="inline-flex items-baseline gap-1">
                  <Link to={href(n.path)} replace={inWindow} className="text-accent-text underline decoration-accent/45 underline-offset-[3px]">
                    {titleOf(n.path)}
                  </Link>
                  <span className="text-muted">‘{n.value}’</span>
                </span>
              ))}
              {w.noteCount !== null && w.notes && w.noteCount > w.notes.length && <span className="text-muted">{t("queries.block.moreNotes", { n: (w.noteCount - w.notes.length).toLocaleString(formatLocale()) })}</span>}
              {w.position !== null && onGoTo && (
                <button type="button" onClick={() => onGoTo(w.position!)} className="min-h-8 text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
                  {t("queries.block.goToCode")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A whole-call failure, in place of the table (F6). */
function Failure({ failure, onShowCode }: { failure: RunFailure; onShowCode?(position: number | null): void }) {
  const { t } = useTranslation();
  const title = failure.code === "meaning-offline" || failure.code === "offline" ? t("queries.block.needsConnection") : failure.code === "too-large" ? t("queries.block.tooMuchWork") : t("queries.block.couldntRunTitle");
  const text = failure.code === "meaning-offline" ? t("queries.block.meaningOffline") : failure.code === "too-large" ? t("queries.block.tooLarge") : failureText(failure, t);
  return (
    <div className="flex flex-col gap-2 px-3.5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-text">{title}</span>
        <code className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 font-mono text-[0.75rem] text-muted">{failure.code}</code>
      </div>
      <p className="text-text-body">{text}</p>
      {failure.code === "syntax" && onShowCode && (
        <button type="button" onClick={() => onShowCode(failure.position)} className="min-h-9 self-start rounded-[6px] border border-line bg-surface-2 px-3 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
          {t("queries.block.showCode")}
        </button>
      )}
    </div>
  );
}
