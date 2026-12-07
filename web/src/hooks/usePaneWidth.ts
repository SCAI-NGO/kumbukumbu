// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useState } from "react";

/** A pane beside the note whose width can be dragged: its default, its limits and where its width is remembered. */
type Pane = { storageKey: string; fallback: number; min: number; absoluteMax: number; share: number };

/** The tree sidebar, on the left: at most half the viewport, never more than 560 px. */
export const sidebarPane: Pane = { storageKey: "kumbu.sidebarWidth", fallback: 318, min: 200, absoluteMax: 560, share: 1 / 2 };
/**
 * The side panel, on the right: at most a third of the viewport, never more than 480 px. It shows from 1280 px on,
 * beside the sidebar, so the two at their widest still leave the note room.
 */
export const sidePanelPane: Pane = { storageKey: "kumbu.sidePanelWidth", fallback: 300, min: 240, absoluteMax: 480, share: 1 / 3 };

export const paneStep = 16;

/** The widest the pane may be: its share of the viewport, but never more than its absolute maximum (and never below the minimum). */
export const paneMax = (pane: Pane, viewport: number) => Math.max(pane.min, Math.min(pane.absoluteMax, Math.floor(viewport * pane.share)));

const clamp = (pane: Pane, width: number, viewport: number) => Math.round(Math.min(paneMax(pane, viewport), Math.max(pane.min, width)));

// Local storage is a convenience: where it is blocked or full, the width simply isn't remembered.
function read(pane: Pane): number {
  try {
    const stored = Number(localStorage.getItem(pane.storageKey));
    return Number.isFinite(stored) && stored > 0 ? stored : pane.fallback;
  } catch {
    return pane.fallback;
  }
}

function write(pane: Pane, width: number | null) {
  try {
    if (width === null) localStorage.removeItem(pane.storageKey);
    else localStorage.setItem(pane.storageKey, String(width));
  } catch {
    // Not remembered; the width still holds for this visit.
  }
}

/**
 * A pane's width on the desktop. `set` takes a wanted width and clamps it; `persist` is false while a drag is under
 * way (the width is stored once, when it ends). The stored width is clamped again whenever the window changes.
 */
export function usePaneWidth(pane: Pane) {
  const [wanted, setWanted] = useState(() => read(pane));
  const [viewport, setViewport] = useState(() => window.innerWidth);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const width = clamp(pane, wanted, viewport);
  const set = useCallback(
    (next: number, persist = true) => {
      const clamped = clamp(pane, next, window.innerWidth);
      setWanted(clamped);
      if (persist) write(pane, clamped);
    },
    [pane],
  );
  const store = useCallback(() => write(pane, clamp(pane, wanted, window.innerWidth)), [pane, wanted]);
  const reset = useCallback(() => {
    setWanted(pane.fallback);
    write(pane, null);
  }, [pane]);

  return { width, min: pane.min, max: paneMax(pane, viewport), set, store, reset };
}

export type PaneWidth = ReturnType<typeof usePaneWidth>;
