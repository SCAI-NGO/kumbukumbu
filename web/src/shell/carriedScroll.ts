// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Side } from "../state/editor";
import { sourceScroller } from "../note/sourceArea";

/**
 * How far down each note was as the panes swap, for the note view that shows it on the other side next: it mounts
 * anew there (a pane's view is its place's, keyed by its note), so without this it would start at the top.
 */
const carried = new Map<Side, { path: string; top: number }>();

/** Where each pane's note is scrolled now (Write mode's source, else Read mode's page), carried to the other side. */
export function carryScroll(panes: Record<Side, string>): void {
  carried.clear();
  for (const side of ["left", "right"] as const) {
    const box = document.querySelector(`[data-pane="${side}"]`);
    const scroller = box && (sourceScroller(box) ?? box.querySelector<HTMLElement>("[data-note-scroller]"));
    if (scroller) carried.set(side === "left" ? "right" : "left", { path: panes[side], top: scroller.scrollTop });
  }
}

/** The place carried to `side` for `path`, if any; read during a render, so it is left for `dropCarried`. */
export const carriedTo = (side: Side, path: string): number | undefined => (carried.get(side)?.path === path ? carried.get(side)!.top : undefined);

export const dropCarried = (side: Side): void => void carried.delete(side);

/** Carries a place to `side` for `path`, for the note view that shows it next (a tab coming to the front, ADR 0138). */
export const carryTo = (side: Side, path: string, top: number): void => void carried.set(side, { path, top });
