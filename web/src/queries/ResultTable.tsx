// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronRight, Copy, ExternalLink } from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { inVault, isAttachment } from "../api/paths";
import type { MenuItem } from "../components/Menu";
import { PointMenu, type MenuPoint } from "../components/PointMenu";
import { formatLocale } from "../i18n/i18n";
import { useCopied } from "../shell/useCopied";
import { useInWindow } from "../windows/context";
import { alignsEnd, CellView, usePathHref } from "./cells";
import type { QueryRun, RunGroup, RunSummary, RunSort } from "./contract";
import { cellText } from "./format";

const isMenuKey = (e: KeyboardEvent) => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey);

/**
 * The rows under a header that sticks to the page (F4): CSS sticky doesn't stick to the page inside the block's own
 * sideways scroller, so a copy of the header sits above it, shown once the real one has scrolled away, its columns as
 * wide as the real ones and moved with the sideways scroll. The copy is hidden from assistive technology, which reads
 * the real header. The first column sticks to the left.
 */
export default function ResultTable(props: {
  result: QueryRun;
  rows: QueryRun["rows"];
  caption: string;
  dimmed: boolean;
  sort: RunSort | null;
  onSort(column: string): void;
  /** The groups collapsed on this device, by `groupKey`. */
  collapsed: readonly string[];
  onToggleGroup(key: string): void;
  /** The field that edits a cell in place, where it may be edited (5.6); null keeps the cell as it is. */
  editCell?(row: QueryRun["rows"][number], column: string, index: number): ReactNode | null;
}) {
  const { result, rows, caption, dimmed } = props;
  const { t } = useTranslation();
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
        { label: t("common.open"), icon: ExternalLink, onSelect: () => navigate(href(menuRow.path), { replace: inWindow }) },
        {
          label: t("queries.table.copyLink"),
          icon: Copy,
          onSelect: () => copied.copy(`[[${isAttachment(menuRow.path) ? inVault(menuRow.path) : inVault(menuRow.path).replace(/\.md$/, "")}]]`),
        },
      ]
    : [];

  const th = "border-b border-line px-3 py-1.5 text-left font-medium whitespace-nowrap text-muted";
  // The copy's buttons sort too, for a mouse, but stay out of the keyboard's way: the real header has them.
  const header = (copy: boolean) => (
    <tr>
      {cols.map((c, i) => {
        const sorted = props.sort?.column === c ? props.sort.direction : null;
        return (
          <th
            key={c}
            scope="col"
            aria-sort={copy || !sorted ? undefined : sorted === "ASC" ? "ascending" : "descending"}
            className={`${th} ${i === 0 ? "sticky left-0 z-[2] border-r bg-surface-2" : "bg-surface-2"}`}
          >
            <button
              type="button"
              tabIndex={copy ? -1 : undefined}
              data-print="keep"
              onClick={() => props.onSort(c)}
              className="-mx-1 inline-flex min-h-8 items-center gap-1 rounded-[4px] px-1 font-medium text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              {c}
              {sorted && (
                <span aria-hidden className="text-accent">
                  {sorted === "ASC" ? "↑" : "↓"}
                </span>
              )}
            </button>
          </th>
        );
      })}
    </tr>
  );

  // Rows by group (the engine gives them in display order), each group's header before its rows and its summary after.
  const groups = result.groups;
  const body: ReactNode[] = [];
  const groupEnds = (g: number | null) => {
    const group = g === null ? null : groups?.[g];
    if (group && group.summaries.length > 0 && !props.collapsed.includes(groupKey(group))) body.push(<SummaryRow key={`sum-${g}`} label={t("queries.table.summary")} cols={cols} summaries={group.summaries} />);
  };

  let group: number | null = null;
  rows.forEach((r, ri) => {
    if (groups && r.group !== group) {
      groupEnds(group);
      group = r.group;
      const g = group === null ? null : groups[group];
      if (g) {
        const key = groupKey(g);
        body.push(<GroupRow key={`group-${group}`} group={g} cols={cols} expanded={!props.collapsed.includes(key)} onToggle={() => props.onToggleGroup(key)} />);
      }
    }
    if (groups && group !== null && groups[group] && props.collapsed.includes(groupKey(groups[group]))) return;
    const name = cellText(r.cells[0]);
    const open = cols.map((_, ci) => `${ri}:${ci}`).filter((k) => errors.has(k));
    body.push(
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
                {props.editCell?.(r, cols[ci]!, ci) ?? content}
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
                <div className="sticky left-0 flex max-w-[min(100%,36rem)] flex-col gap-1 px-3 py-2.5 text-[0.8125rem]">
                  <span className="text-text-body">
                    <Trans i18nKey="queries.table.errorIn" values={{ column: cols[ci], note: name }} components={{ code: <code className="font-mono text-warning" /> }} />
                  </span>
                  <span className="text-text">{cell.t === "error" ? cell.message : ""}</span>
                </div>
              </td>
            </tr>
          );
        })}
      </Fragment>,
    );
  });
  if (groups) groupEnds(group);
  if (result.summaries.length > 0) body.push(<SummaryRow key="sum-all" label={t("queries.table.allRows")} cols={cols} summaries={result.summaries} />);

  return (
    <div className={`relative transition-opacity ${dimmed ? "opacity-50" : ""}`}>
      <div aria-hidden className="pointer-events-none sticky top-0 z-[5] h-0 print:hidden">
        <div ref={clone} className="pointer-events-auto overflow-hidden" style={{ visibility: "hidden" }}>
          <table ref={cloneTable} className="border-separate border-spacing-0">
            <thead>{header(true)}</thead>
          </table>
        </div>
      </div>
      <div ref={scroller} className="overflow-x-auto">
        <table className="min-w-full border-separate border-spacing-0">
          <caption className="sr-only">{caption}</caption>
          <thead ref={head}>{header(false)}</thead>
          <tbody>{body}</tbody>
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

/** A group's key for its collapse on this device: its property and value. */
const groupKey = (g: RunGroup) => `${g.property}=${JSON.stringify(g.value)}`;

/**
 * A group's header row (5.4): a row header that collapses its rows, sticking left as the name column does. Collapsed,
 * it takes the group's summary into its own cells, so the summary stays in sight (Chris's decision of 2026-11-29).
 */
function GroupRow({ group, cols, expanded, onToggle }: { group: RunGroup; cols: readonly string[]; expanded: boolean; onToggle(): void }) {
  const { t } = useTranslation();
  const label = group.value.t === "null" ? t("queries.table.noValue") : cellText(group.value);
  const inline = !expanded && group.summaries.length > 0;
  return (
    <tr>
      <th scope="rowgroup" colSpan={inline ? 1 : cols.length} className={`border-b border-line bg-surface-2 p-0 text-left font-normal ${inline ? "sticky left-0 z-[1]" : ""}`}>
        <button
          type="button"
          aria-expanded={expanded}
          data-print="keep"
          aria-label={t("queries.table.group", { property: group.property, value: label, count: group.count, n: group.count.toLocaleString(formatLocale()) })}
          onClick={onToggle}
          className="sticky left-0 inline-flex min-h-9 items-center gap-2 px-3 text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ChevronRight size={12} aria-hidden className={`text-muted transition-transform ${expanded ? "rotate-90" : ""}`} />
          <code className="font-mono text-[0.78125rem] text-muted">{group.property}</code>
          <span className="font-semibold">{label}</span>
          <span className="text-muted tabular-nums">{group.count}</span>
        </button>
      </th>
      {inline && <SummaryCells cols={cols} summaries={group.summaries} className="bg-surface-2" />}
    </tr>
  );
}

/** A summary row (5.4): each column's function and value, and the error values it left out. */
function SummaryRow({ label, cols, summaries }: { label: string; cols: readonly string[]; summaries: readonly RunSummary[] }) {
  return (
    <tr>
      <th scope="row" className="sticky left-0 z-[1] border-r border-b border-line bg-bg px-3 py-1.5 text-left text-[0.78125rem] font-medium text-muted">
        {label}
      </th>
      <SummaryCells cols={cols} summaries={summaries} className="bg-bg" />
    </tr>
  );
}

function SummaryCells({ cols, summaries, className }: { cols: readonly string[]; summaries: readonly RunSummary[]; className: string }) {
  const { t } = useTranslation();
  return cols.slice(1).map((c) => {
    const s = summaries.find((x) => x.column === c);
    return (
      <td key={c} className={`border-b border-line px-3 py-1.5 ${className} ${s && alignsEnd(s.value) ? "text-right tabular-nums" : ""}`}>
        {s && (
          <span className="inline-flex items-baseline gap-1.5">
            <span className="text-[0.71875rem] text-muted">{s.fn}</span>
            <span className="font-semibold text-text">{cellText(s.value)}</span>
            {s.skipped > 0 && <span className="text-[0.71875rem] text-muted">{t("queries.table.skipped", { n: s.skipped.toLocaleString(formatLocale()) })}</span>}
          </span>
        )}
      </td>
    );
  });
}
