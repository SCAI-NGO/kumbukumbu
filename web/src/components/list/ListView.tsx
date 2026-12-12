// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { inputClass } from "../form";
import ListRow, { ConfirmRemoval, ItemIcon, PrimaryButton, RowTools, StatusPill, useRemoving } from "./ListRow";
import { chipsOf, filterItems, searchItems, sectionsOf, sortItems, type Chosen, type DataItem } from "./items";

/** A column of the table variant (spec §10.4). */
export type Column<T> = { key: string; label: string; render(item: T): ReactNode; sortable?: boolean };

/** A filter chip: neutral, filled while chosen. */
export const filterChipClass =
  "min-h-9 rounded-full border border-line px-3 text-[0.8125rem] text-text aria-pressed:border-text-body aria-pressed:bg-surface-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent";

const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * Every list of Kumbu² (UX package spec §10.3): a header with the title, the count and the page's action; a search,
 * always, that `/` focuses; status and tag chips where they have something to choose; the items in their sections, what
 * needs doing first; the archived ones collapsed at the end; pages above `pageSize`. With `columns`, the table variant
 * (§10.4). With `search`, the caller asks the server and the list shows what it gets, ranked as it comes. With `onOpen`,
 * a table's row is a door to a page of its own (the Vaults list, §11.4): a click on it, or Enter, opens it.
 */
export default function ListView<T extends DataItem>({
  title,
  things,
  items,
  action,
  toolbar,
  empty,
  history,
  columns,
  search: remote,
  autoFocus = false,
  searchFrom = 0,
  pageSize = 50,
  onOpen,
  groupHeading,
  tagLabel,
}: {
  title: string;
  /** The things it lists, in the plural and lower case: "users". */
  things: string;
  items: readonly T[];
  action?: ReactNode;
  /** In place of the header, where the page names and counts the list already (Access's tabs): its own row of tools. */
  toolbar?: ReactNode;
  /** One line saying what would appear here. */
  empty: string;
  /** The label of the collapsed history: "3 used · 2 expired". */
  history?: (archived: T[]) => string;
  columns?: Column<T>[];
  search?: { value: string; onChange(value: string): void };
  /** The search takes the focus when the window opens. */
  autoFocus?: boolean;
  /** The search shows from this many items on: a short list is read at a glance (§6, no name filter below about 8 people). */
  searchFrom?: number;
  pageSize?: number;
  onOpen?(item: T): void;
  /** A section's header as more than its name: What's on's Overdue in red, Tomorrow with "Day off". */
  groupHeading?(group: string): ReactNode;
  /** A tag chip's label in place of `#tag`: a callout's type with its colour dot. */
  tagLabel?(tag: string): ReactNode;
}) {
  const { t } = useTranslation();
  const [own, setOwn] = useState("");
  const query = remote ? remote.value : own;
  const setQuery = remote ? remote.onChange : setOwn;
  const [chosen, setChosen] = useState<Chosen>({ status: null, tags: [] });
  const [sort, setSort] = useState<{ key: string; direction: "ascending" | "descending" } | null>(null);
  const [page, setPage] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || editable(e.target) || e.defaultPrevented) return;
      e.preventDefault();
      searchBox.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const found = useMemo(() => (remote ? [...items] : searchItems(items, query)), [items, query, remote]);
  const chips = useMemo(() => chipsOf(found), [found]);
  // A chip whose count fell to 0 is no longer offered, nor kept chosen.
  const live: Chosen = {
    status: chips.statuses.some(([s]) => s === chosen.status) ? chosen.status : null,
    tags: chosen.tags.filter((t) => chips.tags.some(([c]) => c === t)),
  };
  const { sections, archived } = sectionsOf(filterItems(found, live));
  const shown = sections.flatMap((s) => s.items);
  const sorted = columns && sort ? sortItems(shown, sort.key, sort.direction) : null;
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const at = Math.min(page, pages - 1);
  const from = at * pageSize;
  const onPage = (sorted ?? shown).slice(from, from + pageSize);
  const visible = new Set(onPage.map((i) => i.id));

  const filterKey = [query, live.status, ...live.tags].join("\n");
  useEffect(() => setPage(0), [filterKey]);
  // A status chip only where choosing it leaves something out.
  const statusChips = chips.statuses.length > 1 || chips.statuses.some(([, n]) => n < found.length) ? chips.statuses : [];

  const choose = (next: Chosen) => setChosen(next);
  const toggleTag = (tag: string) => choose({ ...live, tags: live.tags.includes(tag) ? live.tags.filter((t) => t !== tag) : [...live.tags, tag] });

  const onRowsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...(body.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row]");
    if (!row) return;
    const i = rows.indexOf(row);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (e.target === row && e.key === "Enter") {
      e.preventDefault();
      const open = onOpen && items.find((item) => item.id === row.dataset.id);
      if (open) onOpen(open);
      else row.querySelector<HTMLButtonElement>("[data-primary]:not([disabled])")?.click();
    } else if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
      const menu = row.querySelector<HTMLButtonElement>("[data-row-actions] button");
      if (!menu) return;
      e.preventDefault();
      menu.click();
    }
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "ArrowDown") return;
    e.preventDefault();
    body.current?.querySelector<HTMLElement>("[data-row]")?.focus();
  };

  const q = query.trim();
  const nothing = shown.length === 0 && archived.length === 0;

  return (
    <section aria-label={title} className="flex flex-col gap-3">
      {toolbar ?? (
        <header className="flex flex-wrap items-center gap-3">
          <h2 className="text-[1.0625rem] font-medium text-text">
            {title} <span className="text-muted">{items.length}</span>
          </h2>
          <div className="ml-auto">{action}</div>
        </header>
      )}
      {items.length >= searchFrom && (
        <input
          ref={searchBox}
          type="search"
          aria-label={t("components.list.search", { things })}
          placeholder={t("components.list.search", { things })}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          data-autofocus={autoFocus || undefined}
          className={inputClass}
        />
      )}
      {(statusChips.length > 0 || chips.tags.length > 0) && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("components.list.filters")}>
          {statusChips.map(([status, count]) => (
            <button key={`s:${status}`} type="button" aria-pressed={live.status === status} onClick={() => choose({ ...live, status: live.status === status ? null : status })} className={filterChipClass}>
              {status} {count}
            </button>
          ))}
          {chips.tags.map(([tag, count]) => (
            <button key={`t:${tag}`} type="button" aria-pressed={live.tags.includes(tag)} onClick={() => toggleTag(tag)} className={filterChipClass}>
              {tagLabel ? tagLabel(tag) : `#${tag}`} {count}
            </button>
          ))}
        </div>
      )}
      <div ref={body} onKeyDown={onRowsKey}>
        {nothing ? (
          <p className="py-6 text-[0.875rem] text-muted">{q ? t("components.list.noMatch", { things, query: q }) : empty}</p>
        ) : columns ? (
          <Table columns={columns} items={onPage} onOpen={onOpen} sort={sort} onSort={(key) => setSort((s) => (s?.key === key ? { key, direction: s.direction === "ascending" ? "descending" : "ascending" } : { key, direction: "ascending" }))} />
        ) : (
          sections.map(({ group, items: of }) => {
            const rows = of.filter((i) => visible.has(i.id));
            if (rows.length === 0) return null;
            return (
              <div key={group ?? ""} role="group" aria-label={group ?? undefined}>
                {group && <h3 className="px-3 pb-1 pt-3 font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-muted">{groupHeading ? groupHeading(group) : group}</h3>}
                <Rows items={rows} />
              </div>
            );
          })
        )}
        {archived.length > 0 && (
          <div className="mt-2">
            <button
              type="button"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((o) => !o)}
              className="min-h-11 px-3 text-[0.875rem] text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
            >
              {history ? history(archived) : t("components.list.earlier", { count: archived.length })} {historyOpen ? "‹" : "›"}
            </button>
            {historyOpen && <Rows items={archived} />}
          </div>
        )}
      </div>
      {pages > 1 && (
        <nav aria-label={t("components.list.pages")} className="flex items-center justify-end gap-1 text-[0.8125rem] text-muted">
          <span>{t("components.list.range", { from: from + 1, to: Math.min(from + pageSize, shown.length), total: shown.length })}</span>
          <button type="button" aria-label={t("components.list.previousPage")} disabled={at === 0} onClick={() => setPage(at - 1)} className="flex size-9 items-center justify-center rounded-[8px] hover:bg-surface-2 disabled:opacity-40">
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button type="button" aria-label={t("components.list.nextPage")} disabled={at === pages - 1} onClick={() => setPage(at + 1)} className="flex size-9 items-center justify-center rounded-[8px] hover:bg-surface-2 disabled:opacity-40">
            <ChevronRight size={16} aria-hidden />
          </button>
        </nav>
      )}
    </section>
  );
}

function Rows({ items }: { items: readonly DataItem[] }) {
  return (
    <ul className="m-0 list-none divide-y divide-line p-0">
      {items.map((item) => (
        <li key={item.id} id={item.anchor} data-row tabIndex={0} aria-label={item.title} className="rounded-[10px] focus-visible:outline-2 focus-visible:outline-accent">
          <ListRow item={item} />
        </li>
      ))}
    </ul>
  );
}

function Table<T extends DataItem>({
  columns,
  items,
  onOpen,
  sort,
  onSort,
}: {
  columns: Column<T>[];
  items: readonly T[];
  onOpen?(item: T): void;
  sort: { key: string; direction: "ascending" | "descending" } | null;
  onSort(key: string): void;
}) {
  const { t } = useTranslation();
  return (
    // A phone's width scrolls the columns rather than squeezing them.
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-[0.875rem]">
        <thead>
          <tr className="border-b border-line">
            {columns.map((c) => {
              const direction = sort?.key === c.key ? sort.direction : undefined;
              return (
                <th key={c.key} scope="col" aria-sort={direction ?? (c.sortable ? "none" : undefined)} className="px-3 py-2 font-mono text-[0.6875rem] font-normal uppercase tracking-[0.08em] text-muted">
                  {c.sortable ? (
                    <button type="button" onClick={() => onSort(c.key)} className="inline-flex items-center gap-1 uppercase hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
                      {c.label}
                      {direction === "ascending" && <ArrowUp size={12} aria-hidden />}
                      {direction === "descending" && <ArrowDown size={12} aria-hidden />}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
            <th scope="col" className="w-0">
              <span className="sr-only">{t("components.list.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((item) => (
            <TableRow key={item.id} item={item} columns={columns} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Whether a click landed on one of the row's own controls, which keep it. */
const onControl = (target: EventTarget) => target instanceof Element && target.closest("button, a, input, select, textarea, [role=menu]") !== null;

function TableRow<T extends DataItem>({ item, columns, onOpen }: { item: T; columns: Column<T>[]; onOpen?(item: T): void }) {
  const { removing, setRemoving, removeRef } = useRemoving();
  return (
    <tr
      data-row
      data-id={item.id}
      tabIndex={0}
      aria-label={item.title}
      onClick={onOpen && ((e) => !onControl(e.target) && onOpen(item))}
      className={`focus-visible:outline-2 focus-visible:outline-accent${onOpen ? " cursor-pointer hover:bg-surface-2" : ""}`}
    >
      {columns.map((c, i) => (
        <td key={c.key} className="px-3 py-2 align-middle">
          {i === 0 ? (
            <span className="flex items-center gap-3">
              <ItemIcon icon={item.icon} />
              {c.render(item)}
            </span>
          ) : (
            c.render(item)
          )}
        </td>
      ))}
      <td className="px-1 py-2">
        <span className="flex items-center justify-end gap-1">
          {item.badge}
          {item.status && !columns.some((c) => c.key === "status") && <StatusPill {...item.status} />}
          {item.control}
          {item.primaryAction && !removing && <PrimaryButton action={item.primaryAction} />}
          {removing ? <ConfirmRemoval item={item} onCancel={() => setRemoving(false)} /> : <RowTools item={item} removeRef={removeRef} onRemove={() => setRemoving(true)} />}
        </span>
      </td>
    </tr>
  );
}
