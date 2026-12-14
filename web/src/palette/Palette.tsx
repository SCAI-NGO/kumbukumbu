// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueries, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ChevronRight, Search, Star, X } from "lucide-react";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { favouriteKey, useFavourites, type Favourite, type FavouriteInput } from "../api/favourites";
import { offersSemanticSearch, treeQuery, useByok, useVaults, type TreeView } from "../api/notes";
import { useCurlEnabled } from "../routes/MayFetch";
import { crumbOf, inVault, noteUrl, titleOf, vaultOf, viewUrl } from "../api/paths";
import { usePublishEnabled } from "../api/publications";
import { useVaultIcons } from "../api/vaultIcons";
import VaultKindMark from "../vaults/VaultKindMark";
import SourceMark, { sourceLabel } from "../external/SourceMark";
import { notesOf } from "../tabs/model";
import { useTabs } from "../tabs/store";
import { useMarketplaces } from "../api/skills";
import type { MenuItem } from "../components/Menu";
import { useDesktop } from "../hooks/useDesktop";
import { useWide } from "../hooks/useWide";
import { useOpenNote } from "../shell/openInPane";
import { useDialog } from "../hooks/useDialog";
import { editedPath, useEditor, writingSide, type Side } from "../state/editor";
import { useSession } from "../state/session";
import { applyScheme } from "../theme/apply";
import { useCloseWindow } from "../windows/context";
import { useWindows } from "../windows/store";
import { isBaseFile, useQueryList, type ListedQuery } from "../queries/queryList";
import { asksFor } from "../search/QueryResults";
import type { CalloutsView } from "../callouts/api";
import { useSeen } from "../callouts/choice";
import { waiting } from "../callouts/rows";
import { crumbLabel, findRows, isSettings, noteRow, noteSections, sameLevel, settingsRow, stackOf, vaultAction, vaultSections, type Level, type Section } from "./levels";
import QueryRunForm from "./QueryRunForm";
import { commandRows, noteRows, splitRow, staleNotes, vaultRows, writeRows, type ReadTree, type Row } from "./rows";
import { withMod } from "./usePaletteShortcut";

const keepFocus = (e: SyntheticEvent) => e.preventDefault();

/** How long an action waits for its window to close; past that it is dropped, never popping up at a later close. */
const WINDOW_WAIT = 1000;

/**
 * Runs `then` once the window closing now is gone (the closing navigation goes through the router, not at once), at
 * once if it is gone already; not at all if it stays open past a second (a lock that keeps it).
 */
export function afterWindow(then: () => void) {
  if (!useWindows.getState().open) return then();
  const timer = setTimeout(() => stop(), WINDOW_WAIT);
  const stop = useWindows.subscribe((s) => {
    if (s.open) return;
    stop();
    clearTimeout(timer);
    then();
  });
}
// Structurally shared by the query: the same trees give the same array, so the rows are built again only when one changes.
// A tree whose last read failed counts as not loaded: nothing is taken as gone from it.
const treesOf = (results: UseQueryResult<TreeView>[]) => results.map((r): ReadTree | undefined => (r.isSuccess ? { tree: r.data, at: r.dataUpdatedAt } : undefined));
// Opened again within a minute, the palette takes the trees it read as they are, rather than asking for every vault's again.
const FRESH = 60_000;

/**
 * Every row the person may open: the commands she has, and the vaults and notes of the vaults the session lists; and
 * the loaded trees by vault, which say which note favourites are gone. Until something is typed only the trees of
 * vaults with a note favourite are read: the empty palette shows no other note of a tree.
 */
function useRows(typed: boolean, favourites: Favourite[]): { commands: Row[]; vaults: Row[]; notes: Row[]; trees: ReadonlyMap<string, ReadTree> } {
  // The rows carry their words: built again when the language changes.
  const { t } = useTranslation();
  const admin = useSession((s) => s.user?.role) === "admin";
  // As the Skills window decides its tabs.
  const shared = usePublishEnabled() === true;
  const marketplaces = useMarketplaces().data?.enabled === true;
  // As the settings window decides External's tabs.
  const external = offersSemanticSearch(useByok().data);
  const fetching = useCurlEnabled();
  const vaults = useVaults().data;
  const icons = useVaultIcons();
  // Each vault's tree as the drawer has it, from the cache where it was read before.
  const trees = useQueries({
    queries: (vaults ?? []).map((v) => ({
      ...treeQuery(v.name),
      staleTime: FRESH,
      enabled: typed || favourites.some((f) => f.kind === "note" && f.vault === v.name),
    })),
    combine: treesOf,
  });
  return useMemo(
    () => ({
      commands: commandRows({ admin, shared, marketplaces, external, fetching }),
      vaults: vaultRows(vaults ?? [], icons),
      notes: (vaults ?? []).flatMap((v, i) => (trees[i] ? noteRows(v.name, trees[i].tree.root) : [])),
      trees: new Map((vaults ?? []).flatMap((v, i) => (trees[i] ? [[v.name, trees[i]] as const] : []))),
    }),
    [admin, shared, marketplaces, external, fetching, vaults, icons, trees, t],
  );
}

/** The open note and its menu's items (`useNoteActions`), offered as the note's level. */
export type PaletteNote = { path: string; items: MenuItem[] };

/** How many rows a group shows before "Show all {n}" (spec §9.4); Elsewhere shows five. */
const CAP = 4;
const ELSEWHERE = 5;

/**
 * The command palette as a stack of levels (UX package spec §9): Kumbu² › a vault › the open note, and Settings. Each
 * level lists its own rows in blocks; typing filters the level first, then finds titles elsewhere, and offers the full
 * text search last. On the desktop a panel near the top with the field above the list; on the phone a sheet from below
 * with the field near the thumb. Rendered into the body, so that it is reachable over a window too (the shell under one
 * is inert). The vault level's entries are the shell's (`vault`), for the vault it is told of (`onVault`).
 */
export default function Palette({
  note = null,
  onSplit = null,
  vault = null,
  onVault,
  create = [],
  tabs = [],
}: {
  note?: PaletteNote | null;
  onSplit?: (() => void) | null;
  /** The vault menu's entries of the vault the palette stands in. */
  vault?: { name: string; items: MenuItem[] } | null;
  onVault?: (vault: string | null) => void;
  /** New note and New vault…, at the top level. */
  create?: MenuItem[];
  /** Next tab, Previous tab, Close tab, Close other tabs (ADR 0138), while two tabs or more are open. */
  tabs?: MenuItem[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const closeWindow = useCloseWindow();
  // From what Callouts or the Me window last read in this tab: asking would read every note at each Ctrl+P.
  const seen = useSeen((s) => s.seen);
  const knownCallouts = useQueryClient().getQueryData<CalloutsView>(["callouts", "open"])?.callouts;
  const discoveries = knownCallouts ? waiting(knownCallouts, seen).discoveries : 0;
  const recentPaths = useEditor((s) => s.recentPaths);
  const panes = useEditor((s) => s.panes);
  const tabList = useTabs((s) => s.tabs);
  // The note the editor writes, while one is in Write mode.
  const writing = useEditor((s) => (writingSide(s) ? editedPath(s) : null));
  const close = () => useEditor.getState().setOverlay("none");
  const [query, setQuery] = useState("");
  const typedRef = useRef("");
  typedRef.current = query;
  // Escape clears what is typed first, and closes the palette on an empty field (spec §9.3).
  const dialog = useDialog<HTMLDivElement>(() => (typedRef.current ? setQuery("") : close()), undefined, { onOutside: close });
  const desktop = useDesktop();
  // From 1280 px on, Shift+Enter (and Ctrl+Enter) opens a note row in the split view's right pane.
  const wide = useWide();
  const openNote = useOpenNote();
  const id = useId();
  const [level, setLevel] = useState<Level>(() => (useEditor.getState().paletteAt === "note" && note ? { kind: "note", path: note.path } : { kind: "top" }));
  // The vault the level stands in, for the shell to give its menu.
  const levelVault = level.kind === "vault" ? level.vault : level.kind === "note" ? vaultOf(level.path) : null;
  // At the top, the active vault's: its actions are found Everywhere ("Share Work…").
  const activeVault = useEditor((s) => s.activeVault);
  useEffect(() => onVault?.(levelVault ?? activeVault), [onVault, levelVault, activeVault]);
  // The groups shown whole: "Show all {n}" pressed.
  const [all, setAll] = useState<string[]>([]);
  // Run query… (5.7, Q2): the palette lists the vaults' queries; one that asks for something gets its small form.
  const [queriesMode, setQueriesMode] = useState(false);
  const [picked, setPicked] = useState<ListedQuery | null>(null);
  const vaultNames = useVaults().data?.map((v) => v.name);
  const queryList = useQueryList(useMemo(() => (queriesMode && vaultNames ? vaultNames : []), [queriesMode, vaultNames?.join("\n")]));
  // By its key, not its place: a star moves a row to the favourites, or off them.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const favourites = useFavourites();
  const typed = query.trim();
  const sources = useRows(typed !== "", favourites.list);
  const runQueryRow: Row = {
    key: favouriteKey({ kind: "command", id: "query.run" }),
    group: "Commands",
    name: t("palette.command.runQuery"),
    place: t("palette.place.queries"),
    favourite: { kind: "command", id: "query.run" },
    run: {
      inside: () => {
        setQueriesMode(true);
        setQuery("");
        setActiveKey(null);
      },
    },
  };
  // Each change lets go of the note favourites whose note is gone, in the same write.
  const toggle = (f: FavouriteInput) => favourites.toggle(f, staleNotes(favourites.list, sources.trees));
  const goTo = (next: Level) => {
    setLevel(next);
    setQuery("");
    setAll([]);
    setActiveKey(null);
  };

  const sections = useMemo((): Section[] => {
    const commands = [...sources.commands, runQueryRow];
    const settings = commands.filter(isSettings).map(settingsRow);
    const others = commands.filter((r) => !isSettings(r));
    const byKey = new Map([...others, ...settings, ...sources.vaults, ...sources.notes].map((r) => [r.key, r]));
    const recentRow = (path: string) => byKey.get(favouriteKey({ kind: "note", vault: vaultOf(path), path: inVault(path) })) ?? noteRow(path, `recent:${path}`, false);
    // The open note opens its level; another note opens.
    const drilled = (row: Row, path: string) => (note && path === note.path ? { ...row, drill: { kind: "note", path } as Level } : row);
    const extras = [...(writing ? writeRows(titleOf(writing)) : []), ...(onSplit ? [splitRow(onSplit)] : [])];
    const tabRows: Row[] = tabs.map((item) => ({ key: `tab:${item.label}`, group: "Commands", name: item.label, place: t("tabs.place"), run: { action: item.onSelect } }));
    const createRows: Row[] = create.map((item) => ({ key: `create:${item.label}`, group: "Commands", name: item.label, place: t("palette.place.create"), run: { action: item.onSelect } }));
    const goRows: Row[] = [
      ...(discoveries > 0
        ? [{ key: "go:discoveries", group: "Commands" as const, name: t("palette.discoveries", { count: discoveries }), place: t("palette.place.me"), run: { to: "/me/callouts" } }]
        : []),
      ...others.filter((r) => r.favourite?.kind === "command" && ["open.whatson", "open.recent"].includes(r.favourite.id ?? "")),
      { key: "level:settings", group: "Commands", name: t("palette.place.settings"), place: "", run: { inside: () => goTo({ kind: "settings" }) }, drill: { kind: "settings" } },
    ];

    let own: Section[];
    if (queriesMode) own = [{ heading: t("palette.heading.queries"), rows: queryRows(queryList ?? [], setPicked) }];
    else if (level.kind === "note" && note) own = noteSections(note.path, note.items, extras);
    else if (level.kind === "vault" || level.kind === "note") {
      const name = levelVault!;
      const views = sources.vaults.filter((r) => r.place === name);
      const recent = recentPaths.filter((p) => vaultOf(p) === name).map((p) => drilled(recentRow(p), p));
      own = vaultSections(name, views, vault?.name === name ? vault.items : [], recent);
    } else if (level.kind === "settings") own = [{ heading: t("palette.heading.settings"), rows: settings }];
    else {
      // A favourite with no row (a command this version doesn't know, a note not in its tree) isn't shown.
      const starred = favourites.list.flatMap((f) => byKey.get(favouriteKey(f)) ?? []);
      // The panes' notes, then the other tabs' (ADR 0138).
      const tabNotes = tabList.flatMap((tab) => Object.values(notesOf(tab.url)));
      const open = [...new Set([panes.left.path, panes.right?.path, ...tabNotes].filter((p): p is string => !!p))];
      const shownKeys = new Set(starred.map((r) => r.key));
      const openRows = open.map((p) => drilled(recentRow(p), p)).filter((r) => !shownKeys.has(r.key));
      openRows.forEach((r) => shownKeys.add(r.key));
      own = [
        { heading: t("palette.heading.favourites"), rows: starred },
        { heading: t("palette.heading.openNotes"), rows: openRows },
        { heading: t("palette.heading.recent"), rows: recentPaths.map(recentRow).filter((r) => !shownKeys.has(r.key)) },
        { heading: t("palette.heading.vaults"), rows: sources.vaults.filter((r) => r.drill) },
        { heading: t("tabs.place"), rows: tabRows },
        { heading: t("palette.heading.create"), rows: createRows },
        { heading: t("palette.heading.goTo"), rows: goRows },
      ];
    }
    if (!typed) return own;
    if (queriesMode) return [{ heading: t("palette.heading.queries"), rows: findRows(own[0].rows, typed) }];
    const found = own.map((sec) => ({ heading: sec.heading, rows: findRows(sec.rows, typed) }));
    const shown = new Set(found.flatMap((sec) => sec.rows.map((r) => r.key)));
    // Elsewhere: every level's rows, the open note's actions and the vault's with their object beside them.
    const elsewhere = [
      ...(level.kind !== "note" && note ? noteSections(note.path, note.items, extras).flatMap((sec) => sec.rows) : []),
      ...(level.kind === "top" || level.kind === "settings" ? (vault?.items ?? []).filter((i) => i.id !== "vault.gallery").map((i) => vaultAction(vault!.name, i)) : []),
      ...(level.kind !== "top" ? tabRows : []),
      ...others,
      ...(level.kind !== "settings" ? settings : []),
      ...sources.vaults,
      ...sources.notes.map((r) => drilled(r, `/${r.favourite!.vault}/${r.favourite!.path}`)),
    ].filter((r) => !shown.has(r.key));
    return [...found, { heading: t(level.kind === "top" ? "palette.heading.everywhere" : "palette.heading.elsewhere"), rows: findRows(elsewhere, typed) }];
  }, [sources, typed, favourites.list, recentPaths, queriesMode, queryList, level, note, vault, create, tabs, tabList, onSplit, writing, panes, discoveries, t]);

  // Found by the words typed, each group shows its first rows, the rest behind "Show all {n}" (spec §9.4).
  const capOf = (heading: string) => (heading === t("palette.heading.everywhere") || heading === t("palette.heading.elsewhere") ? ELSEWHERE : CAP);
  const shownSections = sections
    .filter((sec) => sec.rows.length)
    .map((sec) => {
      const cap = capOf(sec.heading);
      const whole = !typed || queriesMode || all.includes(sec.heading) || sec.rows.length <= cap + 1;
      return { ...sec, rows: whole ? sec.rows : sec.rows.slice(0, cap), more: whole ? 0 : sec.rows.length };
    });
  const searchLabel = t("palette.searchContents", { query: typed });
  type Entry = Row | { more: string; count: number } | null;
  const entries: Entry[] = [
    ...shownSections.flatMap((sec): Entry[] => [...sec.rows, ...(sec.more ? [{ more: sec.heading, count: sec.more }] : [])]),
    ...(typed && !queriesMode ? [null] : []),
  ];
  const keyOf = (entry: Entry) => (entry === null ? "search" : "more" in entry ? `more:${entry.more}` : entry.key);
  // The first row where none is chosen, or the chosen one is gone.
  const at = entries.length ? Math.max(0, entries.findIndex((e) => keyOf(e) === activeKey)) : -1;
  const optionId = (i: number) => `${id}-option-${i}`;

  useEffect(() => {
    if (at >= 0) document.getElementById(`${id}-option-${at}`)?.scrollIntoView?.({ block: "nearest" });
  }, [id, at]);

  const run = (entry: Entry, side?: Side) => {
    if (entry !== null && "more" in entry) {
      setAll((shown) => [...shown, entry.more]);
      return;
    }
    // A row that opens a level goes there, unless it opens beside.
    if (entry?.drill && !side) return goTo(entry.drill);
    if (entry?.disabled) return;
    // Search and the actions (the note's, Insert template, Split view) are the shell's: under a window they would be out
    // of reach, so the window closes first; an action runs once it is gone, so that what it opens isn't inert and keeps the focus.
    if (entry !== null && "inside" in entry.run) return entry.run.inside();
    const overWindow = (entry === null || "action" in entry.run) && useWindows.getState().open;
    if (overWindow) closeWindow();
    if (entry === null) {
      close();
      useEditor.getState().setSearchQuery(typed);
      useEditor.getState().setOverlay("search");
    } else if ("action" in entry.run) {
      const action = entry.run.action;
      // Gone, and its focus given back, before the action: what it opens (the find field, a question) keeps the focus.
      flushSync(close);
      if (overWindow) afterWindow(action);
      else action();
    } else {
      close();
      // A note opens in the focused pane, as from the tree, or in `side`.
      const path = entry.favourite?.kind === "note" && entry.favourite.vault && entry.favourite.path ? `/${entry.favourite.vault}/${entry.favourite.path}` : null;
      if ("scheme" in entry.run) applyScheme(entry.run.scheme);
      else if (path) openNote(path, { side });
      else if ("to" in entry.run) void navigate(entry.run.to);
    }
  };

  const stack = stackOf(level);
  const onKeyDown = (e: KeyboardEvent) => {
    // While an IME composes, Enter and the arrows are the IME's.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const entry = at >= 0 ? entries[at] : undefined;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (entries.length) setActiveKey(keyOf(entries[(at + (e.key === "ArrowDown" ? 1 : entries.length - 1)) % entries.length]));
    } else if (e.key === "Enter") {
      if (entry !== undefined) run(entry, wide && (e.shiftKey || e.ctrlKey || e.metaKey) ? "right" : undefined);
    } else if (e.key === "Tab" && !e.shiftKey) {
      // Tab goes down: the highlighted row's level, else the first row's that has one (a vault's level highlights Board,
      // its open note below), and stays in the field where none has.
      const down = entry && "key" in entry && entry.drill ? entry : entries.find((e): e is Row => !!e && "key" in e && !!e.drill);
      if (down) goTo(down.drill!);
    } else if (e.key === "Backspace" && query === "" && (stack.length > 1 || queriesMode)) {
      if (queriesMode) {
        setQueriesMode(false);
        setPicked(null);
      } else goTo(stack.at(-2)!);
    } else if (withMod(e, "d")) {
      // Caught here only, as a browser's bookmark is: the highlighted row's star.
      // The highlight goes with the row, wherever the star moves it.
      // A note's action has no star.
      if (entry && "key" in entry && entry.favourite) {
        setActiveKey(entry.key);
        toggle(entry.favourite);
      }
    } else return;
    e.preventDefault();
  };

  let index = 0;
  const option = (entry: Entry) => {
    const i = index++;
    const highlighted = i === at;
    const common = {
      key: keyOf(entry),
      id: optionId(i),
      role: "option",
      "aria-selected": highlighted,
      onPointerDown: keepFocus,
      onMouseDown: keepFocus,
      onMouseMove: () => !highlighted && setActiveKey(keyOf(entry)),
      onClick: () => run(entry),
    } as const;
    const box = `group flex min-h-11 cursor-pointer items-center gap-2 rounded-[8px] pr-1 pl-3 ${highlighted ? "bg-accent/15" : ""}`;
    if (entry === null)
      return (
        <li {...common} aria-label={searchLabel} className={box}>
          <span className="flex min-w-0 flex-1 items-center gap-2 py-1 text-[0.9375rem] text-text">
            <Search size={16} strokeWidth={1.9} aria-hidden className="flex-none text-muted" />
            <span className="truncate">{searchLabel}</span>
          </span>
        </li>
      );
    if ("more" in entry)
      return (
        <li {...common} aria-label={t("palette.showAll", { count: entry.count })} className={box}>
          <span className="py-1 text-[0.875rem] text-accent-text">{t("palette.showAll", { count: entry.count })}</span>
        </li>
      );
    const row = entry;
    const on = !!row.favourite && favourites.has(row.favourite);
    return (
      <li
        {...common}
        aria-label={[row.name, ...(row.source && sourceLabel(row.source) ? [t(sourceLabel(row.source)!)] : []), ...(row.place ? [row.place] : [])].join(", ")}
        aria-disabled={row.disabled}
        className={`${box} ${row.disabled ? "opacity-40" : ""}`}
      >
        <span className={`flex min-w-0 flex-1 ${desktop ? "items-baseline gap-3" : "flex-col py-1"}`}>
          {row.emoji || row.mark || row.source ? (
            <span className="flex min-w-0 items-baseline gap-2">
              {row.emoji && (
                <span aria-hidden data-vault-icon className="flex-none leading-none">
                  {row.emoji}
                </span>
              )}
              <span className="min-w-0 truncate text-[0.9375rem] text-text">{row.name}</span>
              {(row.mark || row.adult) && (
                <span className="flex flex-none items-center gap-2 self-center">
                  <VaultKindMark mark={row.mark ?? null} adult={row.adult} size={14} />
                </span>
              )}
              {row.source && (
                <span className="flex-none self-center">
                  <SourceMark type={row.source} />
                </span>
              )}
            </span>
          ) : (
            <span className={`min-w-0 truncate text-[0.9375rem] ${row.danger ? "text-danger" : "text-text"}`}>{row.name}</span>
          )}
          <span className={`min-w-0 truncate font-mono text-[0.75rem] text-dim ${desktop ? "ml-auto flex-none" : ""}`}>{row.place}</span>
        </span>
        {row.favourite && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t(on ? "palette.favourite.remove" : "palette.favourite.add", { name: row.name })}
            aria-pressed={on}
            onClick={(e) => {
              e.stopPropagation();
              toggle(row.favourite!);
            }}
            className={`flex size-11 flex-none items-center justify-center rounded-[10px] ${on ? "text-accent-text" : "text-muted"} ${desktop && !on && !highlighted ? "opacity-0 group-hover:opacity-100" : ""}`}
          >
            <Star size={18} strokeWidth={1.8} fill={on ? "currentColor" : "none"} aria-hidden />
          </button>
        )}
        {row.drill && <ChevronRight size={18} aria-hidden className="mr-2 flex-none text-muted" />}
      </li>
    );
  };

  // On the list, not its rows: while the trees load, a starred note has no row yet.
  const hint = level.kind === "top" && !queriesMode && !typed && favourites.ready && favourites.list.length === 0;
  const listId = `${id}-list`;
  const runPicked = (url: string) => {
    close();
    void navigate(url);
  };
  const list = picked ? (
    <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
      <QueryRunForm query={picked} onRun={runPicked} />
    </div>
  ) : (
    <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
      {queriesMode && queryList === null && <p className="px-3 py-2.5 text-sm text-muted">{t("search.queries.looking")}</p>}
      {queriesMode && queryList !== null && entries.length === 0 && <p className="px-3 py-2.5 text-sm text-muted">{t("search.queries.none")}</p>}
      {hint && <p className="px-3 py-2.5 text-sm text-muted">{t("palette.starHint")}</p>}
      <ul id={listId} role="listbox" aria-label={t("palette.title")} className="flex flex-col gap-1">
        {shownSections.map((sec) => (
          <li key={sec.heading} role="presentation">
            <ul role="group" aria-label={sec.heading}>
              <li role="presentation" aria-hidden className="px-3 pt-2 pb-1 font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">
                {sec.heading}
              </li>
              {sec.rows.map(option)}
              {sec.more > 0 && option({ more: sec.heading, count: sec.more })}
            </ul>
          </li>
        ))}
        {typed && !queriesMode && <li role="presentation">{option(null)}</li>}
      </ul>
    </div>
  );
  // The way down, as tokens in the field (spec §9.2); each goes back to its level.
  const crumbs = [...stack, ...(queriesMode ? [null] : [])];
  const field = (
    <>
      <div className="flex min-h-12 flex-none flex-wrap items-center gap-x-1.5 gap-y-1 rounded-[24px] border border-line bg-surface-2 px-4 py-1.5 focus-within:outline-2 focus-within:outline-accent">
        <Search size={20} strokeWidth={1.9} aria-hidden className="flex-none text-muted" />
        <nav aria-label={t("palette.level")} className="contents">
          {crumbs.map((crumb, i) => (
            <Fragment key={crumb ? crumbLabel(crumb) : "queries"}>
              {i > 0 && (
                <span aria-hidden className="text-[0.8125rem] text-dim">
                  ›
                </span>
              )}
              <button
                type="button"
                tabIndex={-1}
                aria-current={i === crumbs.length - 1 ? "location" : undefined}
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={() => {
                  if (crumb && sameLevel(crumb, level) && !queriesMode) return;
                  setQueriesMode(false);
                  setPicked(null);
                  if (crumb) goTo(crumb);
                }}
                className="max-w-40 truncate rounded-[6px] bg-surface px-1.5 py-0.5 text-[0.8125rem] text-text-body"
              >
                {crumb ? crumbLabel(crumb) : t("palette.place.queries")}
              </button>
            </Fragment>
          ))}
        </nav>
        <input
          type="text"
          role="combobox"
          aria-label={queriesMode ? t("palette.findQuery") : t("palette.find")}
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? optionId(at) : undefined}
          data-autofocus
          // On the field only: Enter on ✕ is ✕'s.
          onKeyDown={onKeyDown}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveKey(null);
          }}
          placeholder={queriesMode ? t("palette.findQuery") : t("palette.placeholder")}
          autoComplete="off"
          className="h-9 min-w-24 flex-1 bg-transparent text-[max(1rem,16px)] text-text outline-none placeholder:text-muted"
        />
      </div>
      {/* A star that could not be kept, until the next change. */}
      {favourites.error && (
        <p role="status" className="px-4 pt-1.5 text-sm text-muted">
          {favourites.error}
        </p>
      )}
    </>
  );
  const keys = (
    <p aria-hidden className="flex flex-none flex-wrap gap-x-4 gap-y-1 border-t border-line px-4 py-2 font-mono text-[0.6875rem] text-dim">
      <span>{t("palette.keys.move")}</span>
      <span>{t("palette.keys.run")}</span>
      <span>{t("palette.keys.level")}</span>
      {wide && <span>{t("palette.keys.beside")}</span>}
      <span>{t("palette.keys.up")}</span>
      <span>{t("palette.keys.close")}</span>
    </p>
  );

  return createPortal(
    <div className={`fixed inset-0 z-[60] flex justify-center ${desktop ? "items-start bg-black/35 pt-[12vh]" : "items-end bg-black/55"}`}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t("palette.title")}
        className={
          desktop
            ? "flex max-h-[70vh] w-[min(640px,100vw-32px)] flex-col overflow-hidden rounded-[14px] border border-line bg-surface shadow-2xl"
            : "k-sheet flex max-h-[85dvh] w-full flex-col rounded-t-[16px] border border-b-0 border-line bg-surface pb-[max(16px,env(safe-area-inset-bottom))]"
        }
      >
        {desktop ? (
          <>
            <div className="flex-none border-b border-line p-2">{field}</div>
            {list}
            {keys}
          </>
        ) : (
          <>
            <div className="flex flex-none items-center justify-between py-1 pr-2 pl-[1.125rem]">
              <h2 className="text-[1.0625rem] font-bold text-text">{t("palette.title")}</h2>
              <button
                type="button"
                aria-label={t("common.close")}
                onClick={close}
                className="flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X size={22} strokeWidth={1.9} aria-hidden />
              </button>
            </div>
            {list}
            <div className="flex-none border-t border-line px-3 pt-2.5">{field}</div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The queries as the palette's rows: one that asks for nothing opens; one that asks for something opens its form. */
function queryRows(listed: readonly ListedQuery[], pick: (q: ListedQuery) => void): Row[] {
  return listed.map((q) => {
    const vault = q.path.split("/")[1];
    const favourite: FavouriteInput = { kind: "note", vault, path: inVault(q.path) };
    const asks = asksFor(q.params.map((p) => p.name));
    return {
      key: favouriteKey(favourite),
      group: "Queries",
      name: q.title,
      place: [crumbOf(q.path), asks].filter(Boolean).join(" · "),
      favourite: isBaseFile(q.path) ? undefined : favourite,
      run: q.params.length > 0 ? { inside: () => pick(q) } : { to: isBaseFile(q.path) ? viewUrl(q.path) : noteUrl(q.path) },
    };
  });
}
