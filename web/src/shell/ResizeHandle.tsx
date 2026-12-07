// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { paneStep, type PaneWidth } from "../hooks/usePaneWidth";

/**
 * The drag handle on a pane's inner edge: the right edge of the sidebar, the left edge of the side panel. A separator
 * that is focusable is a window splitter (ARIA): the arrows move it, so they widen or narrow the pane depending on
 * its side; Home and End jump to the limits, a double click resets. Hidden below `md`, where there is nothing to drag.
 */
export default function ResizeHandle({
  pane,
  edge,
  label,
  onDragging,
}: {
  pane: PaneWidth;
  edge: "left" | "right";
  label: string;
  onDragging(dragging: boolean): void;
}) {
  const { width, min, max, set, store, reset } = pane;
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);
  // Moving the handle right widens a pane on the left and narrows one on the right.
  const sign = edge === "right" ? 1 : -1;

  const end = () => {
    if (!drag) return;
    setDrag(null);
    onDragging(false);
    store();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = { ArrowLeft: width - sign * paneStep, ArrowRight: width + sign * paneStep, Home: min, End: max }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    set(next);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection from the press
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ x: e.clientX, width });
    onDragging(true);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => drag && set(drag.width + sign * (e.clientX - drag.x), false)}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={reset}
      className={`absolute inset-y-0 z-10 hidden w-2 cursor-col-resize touch-none select-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none md:block ${edge === "right" ? "-right-1" : "-left-1"} ${drag ? "bg-accent/40" : ""}`}
    />
  );
}
