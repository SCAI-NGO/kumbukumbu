// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { titleOf } from "../api/paths";
import { useGraphNode } from "../graph/api";
import { ago } from "./AgentBanner";

/** How long a pointer rests on a link, or a finger presses it, before its note shows. */
export const REST_MS = 500;
const WIDTH = 288;
const GAP = 8;
/** About a card's height, to put it above the link where there is no room below. */
const ROOM = 180;

/** Where the card goes for a link at `rect`, inside a window `width` × `height`: below it, or above where there is no room. */
export function cardAt(rect: { left: number; top: number; bottom: number }, width: number, height: number) {
  const left = Math.max(GAP, Math.min(rect.left, width - WIDTH - GAP));
  return rect.bottom + GAP + ROOM <= height || rect.top - GAP - ROOM < 0 ? { left, top: rect.bottom + GAP, width: WIDTH } : { left, bottom: height - rect.top + GAP, width: WIDTH };
}

/** The note's title, tags, first paragraph and when it changed, as the graph's hover card shows them (asked for once shown). */
function PreviewCard({ path, id, rect }: { path: string; id: string; rect: DOMRect }) {
  const { t } = useTranslation();
  const detail = useGraphNode(path, true);
  const node = detail.data?.node;
  return createPortal(
    <div
      id={id}
      role="tooltip"
      data-print="hide"
      style={cardAt(rect, window.innerWidth, window.innerHeight)}
      className="pointer-events-none fixed z-50 flex flex-col gap-1 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm shadow-lg"
    >
      <p className="truncate font-medium text-text">{node?.title ?? titleOf(path)}</p>
      {detail.isPending && <p className="text-muted">{t("common.loading")}</p>}
      {node && node.tags.length > 0 && <p className="truncate font-mono text-[0.6875rem] text-dim">{node.tags.map((tag) => `#${tag}`).join(" ")}</p>}
      {detail.data?.firstParagraph && <p className="line-clamp-5 text-muted">{detail.data.firstParagraph}</p>}
      {detail.data?.changed && <p className="text-[0.75rem] text-dim">{t("graph.preview.changed", { ago: ago(detail.data.changed) })}</p>}
    </div>,
    document.body,
  );
}

/**
 * A preview of the note a link leads to (W4): after the pointer rests on the link for half a second, at once with
 * Ctrl or ⌘ held, and on a phone after a long press, which then doesn't follow the link. It goes when the pointer
 * leaves, on Escape, and on a phone with the next touch elsewhere. Returns what the link spreads, and the card.
 */
export function useHoverPreview(path: string) {
  const id = useId();
  const [rect, setRect] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A long press showed the card: the click that ends it doesn't follow the link.
  const pressed = useRef(false);
  // A finger is on the link.
  const pressing = useRef(false);
  const stop = () => clearTimeout(timer.current);
  const show = (el: Element) => {
    stop();
    setRect(el.getBoundingClientRect());
  };
  const hide = () => {
    stop();
    setRect(null);
  };
  const later = (el: Element) => {
    stop();
    timer.current = setTimeout(() => show(el), REST_MS);
  };
  useEffect(() => stop, []);

  // Shown after a long press, the next touch anywhere takes it away; and Escape, wherever the focus is.
  useEffect(() => {
    if (!rect) return;
    const away = (e: globalThis.PointerEvent) => e.pointerType !== "mouse" && hide();
    const escape = (e: globalThis.KeyboardEvent) => e.key === "Escape" && hide();
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape);
    };
  }, [rect]);

  const linkProps = {
    "aria-describedby": rect ? id : undefined,
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      if (e.ctrlKey || e.metaKey) show(e.currentTarget);
      else later(e.currentTarget);
    },
    // Ctrl or ⌘ pressed while resting there.
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && (e.ctrlKey || e.metaKey) && !rect) show(e.currentTarget);
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse") hide();
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      pressed.current = false;
      if (e.pointerType === "mouse") return hide();
      const el = e.currentTarget;
      pressing.current = true;
      stop();
      timer.current = setTimeout(() => {
        pressed.current = true;
        show(el);
      }, REST_MS);
    },
    onPointerUp: () => {
      pressing.current = false;
      stop();
    },
    onPointerCancel: () => {
      pressing.current = false;
      stop();
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (!pressed.current) return;
      pressed.current = false;
      e.preventDefault();
    },
    // The phone's own menu for a long-pressed link would cover the card.
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (pressing.current || pressed.current) e.preventDefault();
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === "Escape" && rect) hide();
    },
  };
  return { linkProps, card: rect && <PreviewCard path={path} id={id} rect={rect} /> };
}
