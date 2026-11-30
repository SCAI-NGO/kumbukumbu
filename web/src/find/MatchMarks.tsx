// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { MIRRORED } from "../note/caretOf";
import type { Found } from "./match";

/**
 * The find bar's marks, behind the textarea's (transparent) text: its text laid out again in a copy with the same box,
 * font and scroll, each match a `<mark>`. Hidden from screen readers, which hear the count and the selection.
 */
export default function MatchMarks({ area, text, found, current }: { area: HTMLTextAreaElement; text: string; found: Found[]; current: number }) {
  const mirror = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const copy = mirror.current!;
    const scroll = () => {
      copy.scrollTop = area.scrollTop;
      copy.scrollLeft = area.scrollLeft;
    };
    const fit = () => {
      const style = getComputedStyle(area);
      for (const key of MIRRORED) copy.style[key] = style[key];
      // The text's own box: inside the border and without the scrollbar.
      Object.assign(copy.style, {
        left: `${area.offsetLeft + area.clientLeft}px`,
        top: `${area.offsetTop + area.clientTop}px`,
        width: `${area.clientWidth}px`,
        height: `${area.clientHeight}px`,
      });
      scroll();
    };
    fit();
    area.addEventListener("scroll", scroll);
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    resized?.observe(area);
    return () => {
      area.removeEventListener("scroll", scroll);
      resized?.disconnect();
    };
  }, [area]);
  // New text may scroll the textarea without a scroll event reaching here first.
  useLayoutEffect(() => {
    mirror.current!.scrollTop = area.scrollTop;
  });

  const parts: ReactNode[] = [];
  let at = 0;
  found.forEach((m, i) => {
    parts.push(text.slice(at, m.start));
    parts.push(
      <mark
        key={i}
        data-current={i === current || undefined}
        className={`rounded-[2px] text-transparent ${i === current ? "bg-accent/35 outline outline-accent" : "bg-highlight"}`}
      >
        {text.slice(m.start, m.end)}
      </mark>,
    );
    at = m.end;
  });
  // A last empty line takes its height, as in the textarea.
  parts.push(`${text.slice(at)} `);

  return (
    <div ref={mirror} aria-hidden className="pointer-events-none absolute overflow-hidden break-words whitespace-pre-wrap text-transparent select-none">
      {parts}
    </div>
  );
}
