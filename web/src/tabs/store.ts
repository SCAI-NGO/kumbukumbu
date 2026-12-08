// SPDX-License-Identifier: AGPL-3.0-or-later
import { create } from "zustand";
import { keepsChoices } from "../state/deviceChoices";
import { followEditor } from "../state/editor";
import { empty, forget, forgetVaults, moved, notesOf, vaultOfUrl, type Tab, type TabsState } from "./model";

const KEY = "kumbu.tabs.";

let count = 0;
export const newTabId = () => `tab-${Date.now().toString(36)}-${++count}`;

type Stored = { tabs: Omit<Tab, "id">[]; active: number };

/** The places that may be kept on this device: none of a discreet vault (discreet spec §3.5). */
const keepable = (t: Tab) => keepsChoices(vaultOfUrl(t.url));

/**
 * The tabs of this browser tab, for the signed-in `user`, kept in local storage per user (ADR 0138). `closed` names
 * the tabs whose note went in the background, for the toast that says so.
 */
export const useTabs = create<TabsState & { user: string | null; closed: Tab[] }>()(() => ({ ...empty, user: null, closed: [] }));

/** Writes the tabs of the user to storage, the discreet vaults' left out. Storage may be blocked: they last as the page. */
function store(s: TabsState & { user: string | null }) {
  if (!s.user) return;
  const kept = s.tabs.filter(keepable);
  const stored: Stored = { tabs: kept.map(({ url, mode, side }) => ({ url, mode, side })), active: kept.findIndex((t) => t.id === s.active) };
  try {
    if (kept.length < 2) localStorage.removeItem(KEY + s.user);
    else localStorage.setItem(KEY + s.user, JSON.stringify(stored));
  } catch {
    // Kept for this page only.
  }
}

useTabs.subscribe((s, previous) => {
  if (s.tabs !== previous.tabs || s.active !== previous.active) store(s);
});

/**
 * The tabs `user` kept on this device, once per user and page: the address shown (`url`) is the active tab's place,
 * the tab that shows it already if one does, else the one active last.
 */
export function hydrate(user: string, url: string) {
  if (useTabs.getState().user === user) return;
  let stored: Stored | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(KEY + user) ?? "null") as Stored | null;
  } catch {
    stored = null;
  }
  const tabs = (stored?.tabs ?? []).filter((t) => typeof t?.url === "string" && t.url.startsWith("/")).map((t) => ({ id: newTabId(), url: t.url, mode: t.mode === "write" ? "write" : "read", side: t.side === "right" ? "right" : "left" }) as Tab);
  const same = (a: string) => {
    const [x, y] = [notesOf(a), notesOf(url)];
    return x.left ? x.left === y.left && x.right === y.right : a === url;
  };
  const active = (tabs.find((t) => same(t.url)) ?? tabs[stored?.active ?? -1] ?? null)?.id ?? null;
  useTabs.setState({ ...empty, tabs, active, user, closed: [] });
}

/** What the editor store follows, the tabs follow too (`state/editor.ts`). */
followEditor({
  moved: (from: string, to: string) => useTabs.setState((s) => moved(s, from, to)),
  forgetNote: (path: string) =>
    useTabs.setState((s) => {
      const { state, closed } = forget(s, (p) => p === path);
      return { ...state, closed };
    }),
  forgetVaults: (vaults: string[]) => useTabs.setState((s) => forgetVaults(s, new Set(vaults)).state),
  reset: () => useTabs.setState({ ...empty, user: null, closed: [] }),
});
