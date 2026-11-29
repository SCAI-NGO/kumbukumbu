// SPDX-License-Identifier: AGPL-3.0-or-later
import { Code, Copy, Ellipsis, ExternalLink, FilePlus, LoaderCircle, RefreshCw, Sheet, Table, Terminal } from "lucide-react";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { inVault, isAttachment, titleOf } from "../api/paths";
import { Menu, type MenuItem } from "../components/Menu";
import { PointMenu, type MenuPoint } from "../components/PointMenu";
import { useCopied } from "../shell/useCopied";
import { useInWindow } from "../windows/context";
import { alignsEnd, CellView, usePathHref } from "./cells";
import type { QueryRun, RunFailure, RunHandle, RunRequest, RunWarning } from "./contract";
import { cellText, countText, parseDate, toCsv, toMarkdown } from "./format";
import { useRunner } from "./fakeRunner";
import type { Blocked } from "./useQueryArgs";

/** Rows a block works out and shows before "Show all N" (F5). */
export const BLOCK_ROWS = 50;
/** How long a run goes before it says so, with Stop (F6): a quick one shouldn't flicker. */
const SLOW_MS = 300;
/** From this many views on, a select instead of tabs (F1). */
const SELECT_FROM = 4;

const TOO_LARGE = "This query does more work than Kumbu² allows. Narrow its filters. A limit doesn't help: every note is still checked and sorted first.";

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
  const runner = useRunner();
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
  /** A warning's position in the code, for the caret in Write (F7). */
  onGoTo?(position: number): void;
  /** Doesn't run: a parameter has no value (G4: in place of the table) or a wrong one (G7: over the last result, dimmed). */
  blocked?: Blocked | null;
}

/**
 * A base block in Read mode (5.1): the one table, in a note, a query note, an embed, the editor's preview and the
 * settings' overview. A slim header (views, count, warnings, ⋯), the cells by type, and the states of a run.
 */
export default function BaseBlock(props: BaseBlockProps) {
  const [view, setView] = useState(props.request.view);
  useEffect(() => setView(props.request.view), [props.request.view]);
  // Show all is for this screen only (F9), until the query, its view or its arguments change.
  const base = JSON.stringify({ ...props.request, view });
  const [all, setAll] = useState<{ base: string; rows: number } | null>(null);
  const shownAll = all?.base === base ? all.rows : null;
  const [refresh, setRefresh] = useState(0);
  const blocked = props.blocked ?? null;
  const run = useBlockRun({ ...props.request, view, rows: shownAll ?? BLOCK_ROWS }, refresh, blocked === null);
  const copied = useCopied("mt-2");
  const result = run.result;

  const cut = shownAll ?? Math.min(result?.limit ?? Infinity, BLOCK_ROWS);
  const rows = result ? result.rows.slice(0, cut) : [];
  const count = result && countText(result, rows.length);
  const announce = blocked ? `${blocked.verb} ${blocked.param} to see results.` : run.slow && run.running ? "Running…" : run.failure ? `Couldn't run this query: ${run.failure.message}` : run.stopped ? "Stopped" : result ? (result.total === 0 ? "No rows match" : count) : "";

  const menu: MenuItem[] = [
    { label: "Refresh", icon: RefreshCw, onSelect: () => setRefresh((n) => n + 1) },
    ...(props.onShowCode ? [{ label: "Show code", icon: Code, onSelect: () => props.onShowCode!(null) }] : []),
    ...(props.onMakeIntoQuery ? [{ label: "Make into query", icon: FilePlus, onSelect: props.onMakeIntoQuery }] : []),
    ...(props.command ? [{ label: "Copy as command", icon: Terminal, onSelect: () => copied.copy(props.command!) }] : []),
    ...(result
      ? [
          { label: "Copy as Markdown table", icon: Table, onSelect: () => copied.copy(toMarkdown({ ...result, rows })) },
          { label: "Copy as CSV", icon: Sheet, onSelect: () => copied.copy(toCsv({ ...result, rows })) },
        ]
      : []),
  ];

  const views = result?.views ?? [];
  const shownView = result?.view ?? view ?? "";

  return (
    <section
      aria-label={shownView ? `Query: ${shownView}` : "Query"}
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
        {run.slow && run.running && (
          <>
            <span className="inline-flex items-center gap-1.5 text-muted">
              <LoaderCircle size={14} aria-hidden className="animate-spin text-accent" />
              Running…
            </span>
            <button type="button" onClick={run.stop} className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2.5 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
              Stop
            </button>
          </>
        )}
        {count && result.total > 0 && <span className="px-1 text-muted tabular-nums">{count}</span>}
        {result && rows.length < result.total && (
          <button type="button" onClick={() => setAll({ base, rows: result.total })} className="min-h-8 rounded-[6px] px-1.5 text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
            Show all {result.total}
          </button>
        )}
        {result?.asOf && <span title="This device's copy is behind the latest sync" className="px-1 text-muted">· as of {clock(result.asOf)}</span>}
        {result && result.warnings.length > 0 && <Warnings warnings={result.warnings} onGoTo={props.onGoTo} />}
        <Menu label="Block menu" items={menu} placement="below" className="inline-flex size-8 items-center justify-center rounded-[6px] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
          <Ellipsis size={18} aria-hidden />
        </Menu>
      </header>

      <div role="status" className="sr-only">
        {announce}
      </div>

      {run.stopped && <p className="border-b border-line px-3 py-2 text-[13px] text-muted">Stopped. Showing the previous result.</p>}

      {blocked && (
        <p className="px-3.5 py-5 text-muted">
          {blocked.verb} <code className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 font-mono text-[13px] text-text">{blocked.param}</code> to see results.
        </p>
      )}
      {blocked?.verb === "Fill in" ? null : run.failure ? (
        <Failure failure={run.failure} onShowCode={props.onShowCode} />
      ) : result && result.total === 0 ? (
        <p className="px-3.5 py-5 text-muted">No rows match.</p>
      ) : result ? (
        <ResultTable result={result} rows={rows} caption={`${shownView} · ${count}`} dimmed={run.running || blocked !== null} />
      ) : null}
      {copied.status}
    </section>
  );
}

/** The views as tabs, the arrows moving between them (F1, §0a). */
function ViewTabs({ views, value, onChange }: { views: readonly string[]; value: string; onChange(view: string): void }) {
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
    <div role="tablist" aria-label="Views" className="flex gap-0.5">
      {views.map((v, i) => (
        <button
          key={v}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={v === value}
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
  return (
    <select aria-label="View" value={value} onChange={(e) => onChange(e.target.value)} className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
      {views.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
}

/** The warnings badge, expanding the list in place (F1); a type mismatch names its notes (T1). */
function Warnings({ warnings, onGoTo }: { warnings: readonly RunWarning[]; onGoTo?(position: number): void }) {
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
        className="min-h-8 rounded-full border border-accent/40 bg-accent/10 px-2.5 text-[13px] font-medium text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        {plural(warnings.length, "warning")}
      </button>
      {open && (
        <ul id={id} className="order-last w-full border-t border-line text-[13px]">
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
              {w.noteCount !== null && w.notes && w.noteCount > w.notes.length && <span className="text-muted">and {w.noteCount - w.notes.length} more</span>}
              {w.position !== null && onGoTo && (
                <button type="button" onClick={() => onGoTo(w.position!)} className="min-h-8 text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
                  Go to the code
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
  const offline = failure.code === "meaning-offline";
  const title = offline ? "Needs a connection" : failure.code === "too-large" ? "Too much work" : "Couldn't run this query";
  const text = offline ? "Ranking by meaning needs the server." : failure.code === "too-large" ? TOO_LARGE : failure.message;
  return (
    <div className="flex flex-col gap-2 px-3.5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-text">{title}</span>
        <code className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 font-mono text-[12px] text-muted">{failure.code}</code>
      </div>
      <p className="text-text-body">{text}</p>
      {failure.code === "syntax" && onShowCode && (
        <button type="button" onClick={() => onShowCode(failure.position)} className="min-h-9 self-start rounded-[6px] border border-line bg-surface-2 px-3 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
          Show code
        </button>
      )}
    </div>
  );
}

const isMenuKey = (e: KeyboardEvent) => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey);

/**
 * The rows under a header that sticks to the page (F4): CSS sticky doesn't stick to the page inside the block's own
 * sideways scroller, so a copy of the header sits above it, shown once the real one has scrolled away, its columns as
 * wide as the real ones and moved with the sideways scroll. The copy is hidden from assistive technology, which reads
 * the real header. The first column sticks to the left.
 */
function ResultTable({ result, rows, caption, dimmed }: { result: QueryRun; rows: QueryRun["rows"]; caption: string; dimmed: boolean }) {
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [rowMenu, setRowMenu] = useState<{ row: number; at: MenuPoint; opener: HTMLElement | null } | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  const clone = useRef<HTMLDivElement>(null);
  const cloneTable = useRef<HTMLTableElement>(null);
  const href = usePathHref();
  const navigate = useNavigate();
  const inWindow = useInWindow();
  const copied = useCopied("mx-3 mb-2");
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cols = result.columns;

  useLayoutEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const sync = () => {
      setEdges({ left: s.scrollLeft > 0, right: s.scrollLeft + s.clientWidth < s.scrollWidth - 1 });
      const c = clone.current;
      const real = head.current;
      if (!c || !real || !cloneTable.current) return;
      const stuck = real.getBoundingClientRect().top < c.getBoundingClientRect().top;
      c.style.visibility = stuck ? "visible" : "hidden";
      cloneTable.current.style.transform = `translateX(${-s.scrollLeft}px)`;
      const widths = [...real.querySelectorAll("th")].map((th) => th.getBoundingClientRect().width);
      cloneTable.current.querySelectorAll("th").forEach((th, i) => {
        th.style.minWidth = th.style.maxWidth = `${widths[i]}px`;
      });
    };
    sync();
    s.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("scroll", sync, { capture: true, passive: true });
    window.addEventListener("resize", sync);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(s);
    return () => {
      s.removeEventListener("scroll", sync);
      window.removeEventListener("scroll", sync, true);
      window.removeEventListener("resize", sync);
      observer?.disconnect();
    };
  }, [rows, cols]);

  const toggleError = (key: string) =>
    setErrors((set) => {
      const next = new Set(set);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const openMenu = (row: number, at: MenuPoint, opener: HTMLElement | null) => setRowMenu({ row, at, opener });
  const menuRow = rowMenu && rows[rowMenu.row];
  const rowItems: MenuItem[] = menuRow
    ? [
        { label: "Open", icon: ExternalLink, onSelect: () => navigate(href(menuRow.path), { replace: inWindow }) },
        {
          label: "Copy link",
          icon: Copy,
          onSelect: () => copied.copy(`[[${isAttachment(menuRow.path) ? inVault(menuRow.path) : inVault(menuRow.path).replace(/\.md$/, "")}]]`),
        },
      ]
    : [];

  const th = "border-b border-line px-3 py-1.5 text-left font-medium whitespace-nowrap text-muted";
  const header = (
    <tr>
      {cols.map((c, i) => (
        <th key={c} scope="col" className={`${th} ${i === 0 ? "sticky left-0 z-[2] border-r bg-surface-2" : "bg-surface-2"}`}>
          {c}
        </th>
      ))}
    </tr>
  );

  return (
    <div className={`relative transition-opacity ${dimmed ? "opacity-50" : ""}`}>
      <div aria-hidden className="pointer-events-none sticky top-0 z-[5] h-0">
        <div ref={clone} className="overflow-hidden" style={{ visibility: "hidden" }}>
          <table ref={cloneTable} className="border-separate border-spacing-0">
            <thead>{header}</thead>
          </table>
        </div>
      </div>
      <div ref={scroller} className="overflow-x-auto">
        <table className="min-w-full border-separate border-spacing-0">
          <caption className="sr-only">{caption}</caption>
          <thead ref={head}>{header}</thead>
          <tbody>
            {rows.map((r, ri) => {
              const name = cellText(r.cells[0]);
              const open = cols.map((_, ci) => `${ri}:${ci}`).filter((k) => errors.has(k));
              return (
                <Fragment key={r.path + ri}>
                  <tr
                    data-row-menu
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openMenu(ri, { left: e.clientX, top: e.clientY }, e.target as HTMLElement);
                    }}
                    onPointerDown={(e) => {
                      if (e.pointerType !== "touch") return;
                      const { clientX: left, clientY: top } = e;
                      press.current = setTimeout(() => openMenu(ri, { left, top }, e.target as HTMLElement), 500);
                    }}
                    onPointerUp={() => press.current && clearTimeout(press.current)}
                    onPointerCancel={() => press.current && clearTimeout(press.current)}
                  >
                    {r.cells.map((cell, ci) => {
                      const key = `${ri}:${ci}`;
                      const content = <CellView cell={cell} errorOpen={errors.has(key)} onToggleError={() => toggleError(key)} />;
                      if (ci === 0)
                        return (
                          <th
                            key={ci}
                            scope="row"
                            className="sticky left-0 z-[1] max-w-56 truncate border-r border-b border-line bg-surface px-3 py-1.5 text-left font-normal"
                            onKeyDown={(e) => {
                              if (!isMenuKey(e)) return;
                              e.preventDefault();
                              const box = (e.target as HTMLElement).getBoundingClientRect();
                              openMenu(ri, { left: box.left, top: box.top, bottom: box.bottom }, e.target as HTMLElement);
                            }}
                          >
                            {cell.t === "link" || cell.t === "file" ? content : <RowLink path={r.path}>{content}</RowLink>}
                          </th>
                        );
                      return (
                        <td key={ci} className={`border-b border-line px-3 py-1.5 align-middle ${alignsEnd(cell) ? "text-right tabular-nums" : ""}`}>
                          {content}
                        </td>
                      );
                    })}
                  </tr>
                  {open.map((k) => {
                    const ci = Number(k.split(":")[1]);
                    const cell = r.cells[ci];
                    return (
                      <tr key={k}>
                        <td colSpan={cols.length} className="border-b border-line bg-warning/5 p-0">
                          <div className="sticky left-0 flex max-w-[min(100%,36rem)] flex-col gap-1 px-3 py-2.5 text-[13px]">
                            <span className="text-text-body">
                              <code className="font-mono text-warning">{cols[ci]}</code> in {name}
                            </span>
                            <span className="text-text">{cell.t === "error" ? cell.message : ""}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {edges.left && <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-black/40 to-transparent" />}
      {edges.right && <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-black/40 to-transparent" />}
      {rowMenu && menuRow && (
        <PointMenu
          label={cellText(menuRow.cells[0])}
          items={rowItems}
          at={rowMenu.at}
          onClose={() => {
            rowMenu.opener?.focus();
            setRowMenu(null);
          }}
        />
      )}
      {copied.status}
    </div>
  );
}

/** A row whose first cell isn't a link still opens its note from that cell (F8). */
function RowLink({ path, children }: { path: string; children: ReactNode }) {
  const href = usePathHref();
  const inWindow = useInWindow();
  return (
    <Link to={href(path)} replace={inWindow} className="text-accent-text focus-visible:outline-2 focus-visible:outline-accent">
      {children}
    </Link>
  );
}
