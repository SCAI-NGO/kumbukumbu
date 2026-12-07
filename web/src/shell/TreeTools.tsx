// SPDX-License-Identifier: AGPL-3.0-or-later
import { historyUrl } from "../api/paths";
import {
  ArrowDownAZ,
  ArrowDownZA,
  CalendarArrowDown,
  CalendarArrowUp,
  CalendarDays,
  Check,
  ChevronsDownUp,
  ChevronRight,
  ClockArrowDown,
  ClockArrowUp,
  Ellipsis,
  FolderPlus,
  History,
  LocateFixed,
  Plus,
  Search,
  SquareKanban,
  TextSearch,
  X,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import Badge from "../calendar/Badge";
import { entry } from "../commands/registry";
import { Menu, type MenuItem } from "../components/Menu";
import type { FlagName } from "../flags/api";
import FlagChips from "../flags/FlagChips";
import { i18n } from "../i18n/i18n";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { useEditor } from "../state/editor";
import { cut, type Tool } from "./toolbarCut";
import type { FlagFilter } from "./treeFilter";
import { treeOrders, type TreeOrder } from "./treeOrder";

/** What the tree's search holds while it is open: the words typed and the flag chip pressed, if any. */
export type TreeSearch = { words: string; flag: FlagFilter | null };

/** Each order's icon, in Sort ▾ and in ⋯ alike; the button shows the order's. */
const orderIcons: Record<TreeOrder, LucideIcon> = {
  name: ArrowDownAZ,
  "name-desc": ArrowDownZA,
  changed: ClockArrowDown,
  "changed-asc": ClockArrowUp,
  created: CalendarArrowDown,
  "created-asc": CalendarArrowUp,
};
const orderLabel = (order: TreeOrder) => i18n.t(`shell.treeOrder.${order}`);
/** What Sort ▾ is called: the order shown. */
export const sortLabel = (order: TreeOrder) => i18n.t("shell.treeTools.sortBy", { order: orderLabel(order) });

const target = "flex min-h-12 items-center rounded-[8px] focus-visible:outline-2 focus-visible:outline-accent";
const iconTarget = `${target} relative size-12 flex-none justify-center text-muted disabled:opacity-40 aria-disabled:opacity-40`;

/**
 * The tree's toolbar, one row directly above the folders (UX package spec §3), the tree's tools first: + New note,
 * New folder, Sort ▾ (six orders), Show current note, Collapse all; then the vault's views: Find in this vault, its
 * Calendar (with its share of What's on), its Board, its History hub; and the vault's menu. What the
 * person can't do (`writes`) isn't offered. Where the row is too narrow (its width followed live, as the sidebar is
 * resized), `cut` moves tools by priority to the top of the menu, in two blocks, the tree's and the views. Find opens
 * the search by name and flag over the vault the tree shows; closing it (✕ or Escape) clears it and gives the full tree
 * back; Search the contents… hands the words to the search sheet, for a search by words and meaning.
 */
export default function TreeTools({
  vault,
  writes,
  onNewNote,
  onNewFolder,
  onReveal,
  onCollapse,
  onHistory,
  calendar,
  board,
  menu,
  flags,
  search,
  onSearch,
  order,
  onOrder,
  nothing,
}: {
  vault: string;
  writes: boolean;
  /** A note in the folder marked, or the open note's, else the vault's root. */
  onNewNote(): void;
  /** A folder there too. */
  onNewFolder(): void;
  /** Opens the folders down to the open note and brings it into view; null while no note of this vault is open. */
  onReveal: (() => void) | null;
  onCollapse(): void;
  /** The vault's History hub (UX package spec §4), a window of its own: the drawer around the tree closes. */
  onHistory(): void;
  calendar: { open(): void; share?: { count: number; overdue: boolean } };
  /** Null while the vault has no board. */
  board: (() => void) | null;
  /** The vault's menu: its fixed part, below the tools the row has no room for. */
  menu: MenuItem[];
  /** The flags some note of the vault carries: Find by name's chips. */
  flags: readonly FlagName[];
  /** Null while the search is closed. */
  search: TreeSearch | null;
  onSearch(search: TreeSearch | null): void;
  order: TreeOrder;
  onOrder(order: TreeOrder): void;
  /** The search found nothing. */
  nothing: boolean;
}) {
  const { t } = useTranslation();
  const badge = useId();
  // Offline, the tools that need a connection stay, dimmed, with the reason as their title (offline mode design §3a).
  const offline = useOffline();
  const reach = (title: string) => (offline ? { disabled: true, title: NEEDS_CONNECTION } : { title });
  const row = useRef<HTMLDivElement>(null);
  const newNote = useRef<HTMLButtonElement>(null);
  const [room, setRoom] = useState({ width: 0, newNote: 0 });
  const opener = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  useEffect(() => {
    if (search || !closed.current) return;
    closed.current = false;
    // Find may sit in the menu where the row is narrow: the focus goes back to the menu's button then.
    (opener.current ?? row.current?.querySelector<HTMLElement>("[aria-haspopup=menu]"))?.focus();
  }, [search]);
  // Without a layout (no ResizeObserver) the width stays unknown, and everything shows. + New note is observed too: it
  // comes and goes with `writes` (the docked sidebar stays mounted across vaults) and changes as the web font arrives.
  const open = !search;
  useLayoutEffect(() => {
    const box = row.current;
    if (!open || !box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const ofRow = entries.find((e) => e.target === box);
      setRoom((room) => ({ width: ofRow ? ofRow.contentRect.width : room.width, newNote: newNote.current?.offsetWidth ?? 0 }));
    });
    observer.observe(box);
    if (newNote.current) observer.observe(newNote.current);
    return () => observer.disconnect();
  }, [open, writes]);
  const close = () => {
    closed.current = true;
    onSearch(null);
  };
  // Escape closes the search alone: not the drawer around it, which listens on the document.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const searchContents = () => {
    useEditor.getState().setSearchQuery(search?.words.trim() ?? "");
    useEditor.getState().setOverlay("search");
  };

  if (!search) {
    const sort = sortLabel(order);
    const SortIcon = orderIcons[order];
    const share = calendar.share && calendar.share.count > 0 ? calendar.share : undefined;
    const findOpen = () => onSearch({ words: "", flag: null });
    const tools: Tool[] = [
      ...(writes ? (["newNote", "newFolder"] as const) : []),
      "sort",
      "reveal",
      "collapse",
      "find",
      "calendar",
      ...(board ? (["board"] as const) : []),
      "history",
      "menu",
    ];
    const { shown, inMenu } = cut(room.width, tools, room.newNote);
    const orderItems: MenuItem[] = treeOrders.map((o) => ({
      label: `${orderLabel(o)}${o === order ? " ✓" : ""}`,
      icon: orderIcons[o],
      onSelect: () => onOrder(o),
    }));
    const revealLabel = t(onReveal ? "commands.tree.reveal" : "shell.treeTools.revealNone");
    // In the toolbar's order, the tree's block, then the views' (spec §3); dividers come between the blocks.
    const moved: MenuItem[] = inMenu.flatMap((tool): MenuItem[] => {
      if (tool === "newFolder") return [entry("folder.new-folder", onNewFolder, { group: "tree", needsConnection: true })];
      if (tool === "sort") return [entry("tree.sort", () => {}, { render: (close) => <SortInMenu order={order} onOrder={onOrder} close={close} /> })];
      if (tool === "reveal") return [entry("tree.reveal", () => onReveal?.(), { disabled: !onReveal })];
      if (tool === "collapse") return [entry("tree.collapse", onCollapse)];
      if (tool === "find") return [entry("vault.find", findOpen)];
      if (tool === "calendar") return [entry("vault.calendar", calendar.open, { after: share && <Badge count={share.count} overdue={share.overdue} />, needsConnection: true })];
      if (tool === "board") return [entry("vault.board", () => board?.(), { needsConnection: true })];
      if (tool === "history") return [entry("vault.history", onHistory, { group: "views", needsConnection: true })];
      return [];
    });
    const items = [...moved, ...menu];
    const targets: Record<Tool, ReactNode> = {
      newNote: (
        <button ref={newNote} type="button" onClick={onNewNote} className={`${target} flex-none`}>
          <span className="flex h-9 items-center gap-1 rounded-[8px] bg-accent pr-3 pl-2.5 text-[0.875rem] font-medium whitespace-nowrap text-on-accent">
            <Plus size={16} aria-hidden />
            {t("shell.treeTools.newNote")}
          </span>
        </button>
      ),
      newFolder: (
        <button type="button" aria-label={t("shell.treeTools.newFolder")} {...reach(t("shell.treeTools.newFolder"))} onClick={onNewFolder} className={iconTarget}>
          <FolderPlus size={20} aria-hidden />
        </button>
      ),
      sort: (
        <Menu label={sort} title={sort} items={orderItems} placement="below" className={iconTarget}>
          <SortIcon size={20} aria-hidden />
        </Menu>
      ),
      reveal: (
        <button type="button" aria-label={t("commands.tree.reveal")} title={revealLabel} disabled={!onReveal} onClick={() => onReveal?.()} className={iconTarget}>
          <LocateFixed size={20} aria-hidden />
        </button>
      ),
      collapse: (
        <button type="button" aria-label={t("commands.tree.collapse")} title={t("commands.tree.collapse")} onClick={onCollapse} className={iconTarget}>
          <ChevronsDownUp size={20} aria-hidden />
        </button>
      ),
      find: (
        <button ref={opener} type="button" aria-label={t("shell.treeTools.find")} title={t("shell.treeTools.find")} onClick={findOpen} className={iconTarget}>
          <Search size={20} aria-hidden />
        </button>
      ),
      calendar: (
        <button type="button" aria-label={t("commands.vault.calendar")} {...reach(t("commands.vault.calendar"))} aria-describedby={share && badge} onClick={calendar.open} className={iconTarget}>
          <CalendarDays size={20} aria-hidden />
          {share && <Badge id={badge} count={share.count} overdue={share.overdue} className="pointer-events-none absolute top-0.5 right-0" />}
        </button>
      ),
      board: (
        <button type="button" aria-label={t("commands.vault.board")} {...reach(t("commands.vault.board"))} onClick={() => board?.()} className={iconTarget}>
          <SquareKanban size={20} aria-hidden />
        </button>
      ),
      // A link, so it can open in a tab of its own; a plain tap goes the menu's way.
      history: (
        <Link
          to={historyUrl(vault)}
          aria-label={t("shell.treeTools.history")}
          title={offline ? NEEDS_CONNECTION : t("shell.treeTools.history")}
          aria-disabled={offline || undefined}
          onClick={(e) => {
            // A link can't be disabled: offline it goes nowhere.
            if (offline) return e.preventDefault();
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onHistory();
          }}
          className={iconTarget}
        >
          <History size={20} aria-hidden />
        </Link>
      ),
      menu: (
        <div className="ml-auto flex-none">
          <Menu label={t("shell.treeTools.actionsFor", { vault })} title={t("shell.treeTools.actionsFor", { vault })} items={items} placement="below" className={iconTarget}>
            <Ellipsis size={20} aria-hidden />
          </Menu>
        </div>
      ),
    };
    return (
      <div ref={row} role="group" aria-label={t("shell.treeTools.tools")} className="flex flex-none items-center px-2 pb-2">
        {shown.map((tool) => (
          <Fragment key={tool}>{targets[tool]}</Fragment>
        ))}
      </div>
    );
  }
  return (
    <div role="search" aria-label={t("shell.treeTools.find")} onKeyDown={onKeyDown} className="flex flex-none flex-col gap-1 px-3 pb-2">
      <div className="flex items-center gap-1">
        <input
          type="search"
          aria-label={t("shell.treeTools.findByName")}
          autoFocus
          value={search.words}
          onChange={(e) => onSearch({ ...search, words: e.target.value })}
          placeholder={t("shell.treeTools.findByName")}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className="h-12 min-w-0 flex-1 rounded-full border border-line bg-bg px-4 text-[max(1rem,16px)] text-text outline-none placeholder:text-muted focus:border-accent [&::-webkit-search-cancel-button]:hidden"
        />
        <button type="button" aria-label={t("shell.treeTools.closeSearch")} onClick={close} className={`${target} size-12 flex-none justify-center text-muted`}>
          <X size={20} aria-hidden />
        </button>
      </div>
      <FlagChips flag={search.flag} onFlag={(flag) => onSearch({ ...search, flag })} shown={flags} />
      {nothing && (
        <p role="status" className="px-2.5 pt-1 text-sm text-muted">
          {t("shell.treeTools.nothing")}
        </p>
      )}
      <button type="button" onClick={searchContents} className={`${target} gap-2 px-2.5 text-left text-[0.9375rem] text-accent-text`}>
        <TextSearch size={18} aria-hidden className="flex-none" />
        {t("shell.treeTools.searchContents")}
      </button>
    </div>
  );
}

/**
 * Sort… in the vault menu (spec §3): the six orders open in place, the one shown ticked; a choice closes the menu.
 */
function SortInMenu({ order, onOrder, close }: { order: TreeOrder; onOrder(order: TreeOrder): void; close(): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const row = "-mx-2 -my-1 flex min-h-12 w-[calc(100%+1rem)] items-center gap-2.5 rounded-[8px] px-3 text-left text-[0.9375rem] text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent";
  const { icon: Icon, label } = entry("tree.sort", () => {});
  return (
    <>
      <button type="button" role="menuitem" aria-expanded={open} onClick={() => setOpen(!open)} className={row}>
        <Icon size={18} strokeWidth={1.8} aria-hidden className="text-muted" />
        {label}
        <span className="ml-auto pl-4 text-[0.8125rem] text-muted">{orderLabel(order)}</span>
        <ChevronRight size={16} aria-hidden className={`text-muted ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div role="group" aria-label={t("shell.treeTools.sort")} className="mt-1 flex flex-col">
          {treeOrders.map((o) => {
            const OrderIcon = orderIcons[o];
            return (
              <button
                key={o}
                type="button"
                role="menuitemradio"
                aria-checked={o === order}
                onClick={() => {
                  close();
                  onOrder(o);
                }}
                className={`${row} pl-8`}
              >
                <OrderIcon size={18} strokeWidth={1.8} aria-hidden className="text-muted" />
                {orderLabel(o)}
                {o === order && <Check size={18} aria-hidden className="ml-auto text-accent-text" />}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
