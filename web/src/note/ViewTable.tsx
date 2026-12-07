// SPDX-License-Identifier: AGPL-3.0-or-later
// A table in Read mode, sorted and filtered as a view (table sort and filter spec, ADR 0089): the note stays as it is.
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Children, cloneElement, isValidElement, useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useDeviceState } from "../queries/deviceState";
import { filteredSummary } from "./blocks/remarkTableFormats";
import { NO_VIEW, nextSort, visibleRows, type Cell, type TableView } from "./blocks/tableView";
import { TableFrame, useReadActions } from "./ReadActions";

type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };

const textOf = (node: HastNode): string => node.value ?? (node.children ?? []).map(textOf).join("");
const elements = (node: HastNode | undefined, tag: string) => (node?.children ?? []).filter((c) => c.tagName === tag);
const part = (table: HastNode | undefined, tag: string) => elements(table, tag)[0];

/** A body row's cells, each as shown and by the raw value `remarkTableFormats` left on it. */
const cellsOf = (row: HastNode): Cell[] =>
  (row.children ?? [])
    .filter((c) => c.tagName === "td" || c.tagName === "th")
    .map((cell) => {
      const text = textOf(cell).trim();
      const sort = cell.properties?.dataSort;
      return { text, sort: typeof sort === "string" ? sort : text };
    });

type Element = ReactElement<{ children?: ReactNode }>;
const childElements = (children: ReactNode) => Children.toArray(children).filter(isValidElement) as Element[];

/**
 * The table as `react-markdown` renders it, its body rows in the view's order and only those its filters let through.
 * Only in the note shown, where its Read mode buttons are: elsewhere (an embedded note, History) the table as written.
 */
export default function ViewTable({ node, path, line, children, ...props }: { node: HastNode | undefined; path: string | undefined; line: number | undefined } & ComponentPropsWithoutRef<"table">) {
  const { t } = useTranslation();
  const actions = useReadActions();
  const names = elements(part(node, "thead"), "tr")[0] ? cellsOf(elements(part(node, "thead"), "tr")[0]).map((c) => c.text) : [];
  // By the header's names: another table of the note, or this one with a column renamed, starts from the note's order.
  const [view, setView] = useDeviceState<TableView>(`table:${path ?? ""}#${names.join("\t")}`, NO_VIEW);
  const filtered = Object.values(view.filters).some((f) => f.trim() !== "");
  const [filtering, setFiltering] = useState(filtered);
  if (!actions || line === undefined || !path || names.length === 0)
    return (
      <TableFrame line={line}>
        <table {...props}>{children}</table>
      </TableFrame>
    );

  const locale = typeof navigator === "undefined" ? "en-GB" : navigator.language;
  const rows = elements(part(node, "tbody"), "tr").map(cellsOf);
  const order = visibleRows(rows, names, view, locale);
  const setFilter = (name: string, value: string) => {
    const filters = { ...view.filters, [name]: value };
    if (value === "") delete filters[name];
    setView({ ...view, filters });
  };

  const head = (thead: Element) => {
    const [titles, ...others] = childElements(thead.props.children);
    const ths = childElements(titles?.props.children);
    return cloneElement(
      thead,
      {},
      cloneElement(
        titles,
        {},
        ths.map((th, c) => {
          const name = names[c] ?? "";
          const dir = view.sort?.column === name ? view.sort.dir : null;
          const Icon = dir === "asc" ? ArrowUp : dir === "desc" ? ArrowDown : ArrowUpDown;
          const label = dir === "asc" ? t("note.tableView.sortedUp", { column: name }) : dir === "desc" ? t("note.tableView.sortedDown", { column: name }) : t("note.tableView.sortBy", { column: name });
          return cloneElement(th as ReactElement<{ children?: ReactNode; "aria-sort"?: string }>, { key: th.key ?? c, "aria-sort": dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined }, (
            <span className="group/sort inline-flex items-center gap-1">
              <span>{th.props.children}</span>
              <button
                type="button"
                aria-label={label}
                title={label}
                onClick={() => setView({ ...view, sort: nextSort(view.sort, name) })}
                className={`flex size-6 shrink-0 items-center justify-center rounded-[6px] font-normal hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent ${dir ? "text-accent-text" : "text-dim opacity-0 group-hover/actions:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-60"}`}
              >
                <Icon size={14} strokeWidth={1.9} aria-hidden />
              </button>
            </span>
          ));
        }),
      ),
      ...others,
      filtering && (
        <tr key="filters" className="print:hidden">
          {names.map((name, c) => (
            <td key={c} className="bg-surface-2/50 !p-1">
              <input
                type="search"
                value={view.filters[name] ?? ""}
                onChange={(e) => setFilter(name, e.target.value)}
                aria-label={t("note.tableView.filterColumn", { column: name })}
                placeholder={t("note.tableView.filter")}
                className="w-full min-w-16 rounded-[6px] border border-line bg-bg px-1.5 py-0.5 text-[0.875em] font-normal text-text placeholder:text-dim focus-visible:outline-2 focus-visible:outline-accent"
              />
            </td>
          ))}
        </tr>
      ),
    );
  };

  const body = (tbody: Element) => {
    const trs = childElements(tbody.props.children);
    return cloneElement(tbody, {}, order.map((r) => trs[r]));
  };

  // Under a filter the summary row sums up the rows that show, as a spreadsheet's total row does (spec, decision 7).
  const foot = (tfoot: Element) => {
    const texts = filtered ? filteredSummary(actions.content, line, [...order].sort((a, b) => a - b), locale) : null;
    if (!texts) return tfoot;
    return cloneElement(
      tfoot,
      {},
      childElements(tfoot.props.children).map((tr) =>
        cloneElement(
          tr,
          {},
          childElements(tr.props.children).map((td, c) => {
            const v = texts[c];
            return cloneElement(td, { key: td.key ?? c }, v?.error ? <span title={v.error} role="img" aria-label={t("blocks.formulas.error", { message: v.error })} className="text-warning">{v.text}</span> : (v?.text ?? null));
          }),
        ),
      ),
    );
  };

  return (
    <>
      <TableFrame line={line} filter={{ open: filtering, active: filtered, toggle: () => setFiltering(!filtering) }}>
        <table {...props}>{childElements(children).map((child) => (child.type === "thead" ? head(child) : child.type === "tbody" ? body(child) : child.type === "tfoot" ? foot(child) : child))}</table>
      </TableFrame>
      {filtered && (
        <p role="status" className="mt-1 flex items-center gap-2 text-[0.8125em] text-muted">
          {t("note.tableView.shown", { shown: order.length.toLocaleString(locale), total: rows.length.toLocaleString(locale), count: rows.length })}
          <button type="button" onClick={() => setView({ ...view, filters: {} })} className="rounded-[6px] px-1 text-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-accent">
            {t("note.tableView.clearFilters")}
          </button>
        </p>
      )}
    </>
  );
}
