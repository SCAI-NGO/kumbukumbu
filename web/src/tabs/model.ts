// SPDX-License-Identifier: AGPL-3.0-or-later
import { besideOf, paneUrl } from "../api/paths";
import { movedPath, type Mode, type Side } from "../state/editor";

/**
 * One tab: a place of the editor area as its address names it (a note, the split view, a vault's calendar or board, the
 * vault list), with the mode and focused pane it had when it was left (ADR 0138).
 */
export type Tab = { id: string; url: string; mode: Mode; side: Side };

/**
 * The tabs, the one in front, the one a switch is on its way to (`pending`, until its address arrives: the editor's
 * guard may hold or refuse the navigation), and which tab each history entry happened in, by the router's entry key.
 */
export type TabsState = { tabs: Tab[]; active: string | null; pending: string | null; entries: Record<string, string> };

export const empty: TabsState = { tabs: [], active: null, pending: null, entries: {} };

/** How many history entries are remembered; older ones open in the active tab, as a closed tab's do. */
const ENTRIES = 300;

/** The notes of an address: the left pane's (`/notes/…`) and the right one's (`?beside=`), decoded. */
export function notesOf(url: string): { left: string | null; right: string | null } {
  const [pathname, search = ""] = url.split("?");
  if (!pathname.startsWith("/notes/")) return { left: null, right: null };
  const left = "/" + pathname.slice("/notes/".length).split("/").map(decodeURIComponent).join("/");
  return { left, right: besideOf(`?${search}`) };
}

/** What makes two addresses the same place: the notes decoded, else the address as it is. */
const placeOf = (url: string) => {
  const { left, right } = notesOf(url);
  return left ? `${left}|${right ?? ""}` : url.split("#")[0];
};

const remember = (entries: Record<string, string>, key: string, id: string) => {
  const kept = Object.entries(entries).filter(([k]) => k !== key);
  return Object.fromEntries([...kept.slice(-(ENTRIES - 1)), [key, id]]);
};

const withUrl = (tabs: Tab[], id: string, url: string) => tabs.map((t) => (t.id === id ? { ...t, url } : t));

/**
 * The tabs once the shell's location is `at`: a switch asked for lands; Back or Forward to an entry of an open tab
 * brings that tab to the front; a new place shown in another tab already switches to it, except on a replace (which
 * corrects the entry it is on); anything else moves the active tab along.
 */
export function follow(s: TabsState, at: { key: string; url: string; action: "POP" | "PUSH" | "REPLACE" }, newId: () => string): TabsState {
  const exists = (id: string | null | undefined): id is string => !!id && s.tabs.some((t) => t.id === id);
  let active: string | null = exists(s.active) ? s.active : null;
  const pending = s.tabs.find((t) => t.id === s.pending);
  if (pending && placeOf(pending.url) === placeOf(at.url)) active = pending.id;
  else if (at.action === "POP" && exists(s.entries[at.key])) active = s.entries[at.key];
  else if (at.action === "PUSH") active = s.tabs.find((t) => t.id !== active && placeOf(t.url) === placeOf(at.url))?.id ?? active;
  if (!active) {
    const tab: Tab = { id: newId(), url: at.url, mode: "read", side: "left" };
    return { tabs: [...s.tabs, tab], active: tab.id, pending: null, entries: remember(s.entries, at.key, tab.id) };
  }
  return { tabs: withUrl(s.tabs, active, at.url), active, pending: null, entries: remember(s.entries, at.key, active) };
}

/**
 * A new tab for `url` after the active one, the switch to it pending; a tab showing that place already is switched to
 * instead.
 */
export function open(s: TabsState, url: string, newId: () => string, { mode = "read", side = "left" }: { mode?: Mode; side?: Side } = {}): TabsState {
  const shown = s.tabs.find((t) => placeOf(t.url) === placeOf(url));
  if (shown) return { ...s, pending: shown.id };
  const tab: Tab = { id: newId(), url, mode, side };
  const at = s.tabs.findIndex((t) => t.id === s.active);
  const tabs = at < 0 ? [...s.tabs, tab] : [...s.tabs.slice(0, at + 1), tab, ...s.tabs.slice(at + 1)];
  return { ...s, tabs, pending: tab.id };
}

/** A switch to tab `id`, pending until its address arrives; the tab left keeps its mode and focused pane. */
export function activate(s: TabsState, id: string, leaving?: { mode: Mode; side: Side }): TabsState {
  const tabs = leaving ? s.tabs.map((t) => (t.id === s.active ? { ...t, ...leaving } : t)) : s.tabs;
  return { ...s, tabs, pending: id };
}

/** Closes tab `id`. The active one hands over to its right neighbour, else its left one: `next`, where the shell goes. */
export function close(s: TabsState, id: string): { state: TabsState; next: Tab | null } {
  const at = s.tabs.findIndex((t) => t.id === id);
  if (at < 0) return { state: s, next: null };
  const tabs = s.tabs.filter((t) => t.id !== id);
  if (id !== s.active) return { state: { ...s, tabs, pending: s.pending === id ? null : s.pending }, next: null };
  const next = tabs[at] ?? tabs[at - 1] ?? null;
  return { state: { ...s, tabs, pending: next?.id ?? null }, next };
}

/** Every tab but `id`. */
export const closeOthers = (s: TabsState, id: string): TabsState => ({ ...s, tabs: s.tabs.filter((t) => t.id === id), pending: null });

/** The tab `by` places after (1) or before (-1) the active one, round the ends; null with fewer than two. */
export function step(s: TabsState, by: 1 | -1): Tab | null {
  if (s.tabs.length < 2) return null;
  const at = Math.max(0, s.tabs.findIndex((t) => t.id === s.active));
  return s.tabs[(at + by + s.tabs.length) % s.tabs.length];
}

/** The tabs once a note (or a folder, `from` ending in `/`) is at `to`, as the panes follow it. */
export function moved(s: TabsState, from: string, to: string): TabsState {
  const tabs = s.tabs.map((t) => {
    const { left, right } = notesOf(t.url);
    if (!left) return t;
    const [l, r] = [movedPath(left, from, to), right && movedPath(right, from, to)];
    return l === left && r === right ? t : { ...t, url: paneUrl(l, r) };
  });
  return { ...s, tabs };
}

/**
 * The tabs once the notes `gone` names went: a tab in the background showing one closes (`closed`), or keeps its left
 * note where only its right one went. The active tab is the shell's: it shows what comes next there, and moves along.
 */
export function forget(s: TabsState, gone: (path: string) => boolean): { state: TabsState; closed: Tab[] } {
  const closed: Tab[] = [];
  const tabs = s.tabs.flatMap((t) => {
    if (t.id === s.active) return [t];
    const { left, right } = notesOf(t.url);
    if (left && gone(left)) return (closed.push(t), []);
    return right && gone(right) ? [{ ...t, url: paneUrl(left!, null) }] : [t];
  });
  return { state: { ...s, tabs, pending: closed.some((t) => t.id === s.pending) ? null : s.pending }, closed };
}

/** The vault an address is in: its left note's, or a vault's view's (`/calendar/W`, `/board/W`); null for the vault list. */
export function vaultOfUrl(url: string): string | null {
  const { left } = notesOf(url);
  if (left) return left.split("/")[1];
  const view = /^\/(?:calendar|board)\/([^/?#]+)/.exec(url);
  return view ? decodeURIComponent(view[1]) : null;
}

/** The tabs once `vaults` went from this tab (deleted, left, hidden again): as `forget`, for every place in them. */
export function forgetVaults(s: TabsState, vaults: ReadonlySet<string>): { state: TabsState; closed: Tab[] } {
  const viewsGone = s.tabs.filter((t) => t.id !== s.active && !notesOf(t.url).left && vaults.has(vaultOfUrl(t.url) ?? ""));
  const notes = forget(s, (path) => vaults.has(path.split("/")[1]));
  const tabs = notes.state.tabs.filter((t) => !viewsGone.includes(t));
  return { state: { ...notes.state, tabs, pending: viewsGone.some((t) => t.id === s.pending) ? null : notes.state.pending }, closed: [...notes.closed, ...viewsGone] };
}
