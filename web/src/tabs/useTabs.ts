// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigationType, type Location, type NavigateFunction } from "react-router-dom";
import { noteUrl, titleOf } from "../api/paths";
import { showToast } from "../components/Toast";
import { topDialog } from "../hooks/useDialog";
import { carryTo } from "../shell/carriedScroll";
import { useEditor, type Mode, type Side } from "../state/editor";
import { useShellNavigate } from "../windows/context";
import { useWindows } from "../windows/store";
import { activate, close, closeOthers, follow, notesOf, open, step, type Tab } from "./model";
import { hydrate, newTabId, useTabs } from "./store";

/** How far down each tab's notes were, by tab and pane, as last scrolled. */
const scrolls = new Map<string, Partial<Record<Side, { path: string; top: number }>>>();

/** Set for the moment of a Ctrl/⌘+click or a middle-click on a note opener: the note it opens goes into a new tab. */
let newTabIntent = false;

/** Whether the note being opened goes into a new tab (taken once): `useOpenNote` asks. */
export function takeNewTabIntent(): boolean {
  const intent = newTabIntent;
  newTabIntent = false;
  return intent;
}

/** The tabs follow the shell's location (ADR 0138): the shell calls this with its location, never a window's. */
export function useFollowTabs(location: Location, user: string | null) {
  const action = useNavigationType();
  const url = location.pathname + location.search;
  useLayoutEffect(() => {
    if (user) hydrate(user, url);
    useTabs.setState((s) => follow(s, { key: location.key, url, action }, newTabId));
    // Only a new entry, or the same one corrected, is a step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, url, user]);

  // Where each note of the active tab is scrolled to, for coming back to it.
  useEffect(() => {
    const onScroll = (e: Event) => {
      const box = e.target instanceof HTMLElement ? e.target : null;
      if (!box || !(box.hasAttribute("data-note-scroller") || box.classList.contains("cm-scroller")) || !box.closest("main")) return;
      const { active } = useTabs.getState();
      const { panes } = useEditor.getState();
      const side = (box.closest("[data-pane]")?.getAttribute("data-pane") as Side | null) ?? "left";
      const path = panes[side]?.path;
      if (!active || !path) return;
      scrolls.set(active, { ...scrolls.get(active), [side]: { path, top: box.scrollTop } });
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);
}

/** The editor's store first, then the address, as `useOpenNote` does: Write mode's guard saves before the place goes. */
function show(navigate: NavigateFunction, tab: Tab, options: { replace?: boolean; state?: unknown } = {}) {
  const { left, right } = notesOf(tab.url);
  for (const side of ["left", "right"] as const) {
    const kept = scrolls.get(tab.id)?.[side];
    if (kept) carryTo(side, kept.path, kept.top);
  }
  if (left) {
    const side = tab.side === "right" && right ? "right" : "left";
    useEditor.getState().openIn(side, side === "right" ? right! : left, tab.mode);
  }
  void navigate(tab.url, options);
}

/** What the tab row, the keys and the palette do to the tabs. */
export function useTabActions() {
  const navigate = useShellNavigate();
  const leaving = () => ({ mode: useEditor.getState().mode, side: useEditor.getState().focused });

  const switchTo = useCallback(
    (tab: Tab) => {
      if (tab.id === useTabs.getState().active) return;
      useTabs.setState((s) => activate(s, tab.id, leaving()));
      show(navigate, tab);
    },
    [navigate],
  );

  const closeTab = useCallback(
    (tab: Tab) => {
      const { state, next } = close(useTabs.getState(), tab.id);
      scrolls.delete(tab.id);
      useTabs.setState(state);
      if (next) show(navigate, next, { replace: true });
    },
    [navigate],
  );

  const closeActive = useCallback(() => {
    const { tabs, active } = useTabs.getState();
    const tab = tabs.find((t) => t.id === active);
    if (tab) closeTab(tab);
  }, [closeTab]);

  const closeOtherTabs = useCallback(() => {
    const { active } = useTabs.getState();
    if (active) useTabs.setState((s) => closeOthers(s, active));
  }, []);

  const stepTab = useCallback(
    (by: 1 | -1) => {
      const tab = step(useTabs.getState(), by);
      if (tab) switchTo(tab);
    },
    [switchTo],
  );

  return { switchTo, closeTab, closeActive, closeOtherTabs, stepTab };
}

/** Opens `path` in a new tab next to the active one, in front (or the tab showing it already). */
export function openInNewTab(navigate: NavigateFunction, path: string, { mode = "read", state }: { mode?: Mode; state?: unknown } = {}) {
  const ed = useEditor.getState();
  useTabs.setState((s) => open(activate(s, s.active ?? "", { mode: ed.mode, side: ed.focused }), noteUrl(path), newTabId, { mode }));
  const tab = useTabs.getState().tabs.find((t) => t.id === useTabs.getState().pending);
  if (tab) show(navigate, tab, { state });
}

/** Whether a click asks for a new tab: Ctrl/⌘ with the primary button (not with Alt: that is Open beside), or the middle one. */
const wantsNewTab = (e: MouseEvent) => (e.type === "auxclick" ? e.button === 1 : e.button === 0 && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey);

/**
 * From the laptop width on: Ctrl/⌘+click and middle-click on a note opener open it in a new tab (a link to `/notes/…`, an
 * element naming its note in `data-note-path`, or a button marked `data-opens-note`, which then opens it through
 * `useOpenNote`); Alt+PageDown / Alt+PageUp go to the next and the previous tab. Not under a window.
 */
export function useTabKeys(on: boolean) {
  const navigate = useShellNavigate();
  const { stepTab } = useTabActions();
  useEffect(() => {
    if (!on) return;
    const onClick = (e: MouseEvent) => {
      if (!wantsNewTab(e) || e.defaultPrevented || useWindows.getState().open || !(e.target instanceof Element)) return;
      const opener = e.target.closest<HTMLElement>("a[href], [data-note-path], [data-opens-note]");
      if (!opener) return;
      const href = opener instanceof HTMLAnchorElement ? opener.getAttribute("href") : null;
      const path = opener.dataset.notePath ?? (href?.startsWith("/notes/") ? notesOf(href).left : null);
      if (path) {
        e.preventDefault();
        e.stopPropagation();
        const at = opener.dataset.noteAt ? (JSON.parse(opener.dataset.noteAt) as unknown) : undefined;
        openInNewTab(navigate, path, { state: at ?? undefined });
        return;
      }
      if (!opener.hasAttribute("data-opens-note")) return;
      newTabIntent = true;
      setTimeout(() => (newTabIntent = false));
      // A middle-click doesn't click: the button is clicked for it.
      if (e.type === "auxclick") {
        e.preventDefault();
        opener.click();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
      const by = e.key === "PageDown" ? 1 : e.key === "PageUp" ? -1 : 0;
      if (!by || topDialog()) return;
      e.preventDefault();
      stepTab(by);
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [on, navigate, stepTab]);
}

/**
 * The toast for tabs closed as their note went (U10): a background tab's note deleted here, or the active tab's found
 * gone (deleted elsewhere) while other tabs are open, which then gives way to its neighbour.
 */
export function useClosedTabs(missing: string | null) {
  const { t } = useTranslation();
  const closed = useTabs((s) => s.closed);
  const { closeTab } = useTabActions();
  useEffect(() => {
    if (closed.length === 0) return;
    useTabs.setState({ closed: [] });
    const { left } = notesOf(closed[0].url);
    showToast(closed.length === 1 && left ? t("tabs.closedGone", { title: titleOf(left) }) : t("tabs.closedGoneMany", { count: closed.length }));
  }, [closed, t]);
  useEffect(() => {
    if (!missing) return;
    const s = useTabs.getState();
    const tab = s.tabs.find((x) => x.id === s.active);
    if (!tab || s.tabs.length < 2 || notesOf(tab.url).left !== missing) return;
    closeTab(tab);
    showToast(t("tabs.closedGone", { title: titleOf(missing) }));
  }, [missing, closeTab, t]);
}
