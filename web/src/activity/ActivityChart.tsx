// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ActivityDay } from "./api";

/** The three series, bottom to top, each with a flag colour of the theme: blue, yellow and purple stay apart for
 * colour-blind eyes in every scheme (activity chart design §5). */
export const series = [
  { key: "you", label: "You", colour: "var(--flag-blue)" },
  { key: "others", label: "Other people", colour: "var(--flag-yellow)" },
  { key: "agents", label: "Agents", colour: "var(--flag-purple)" },
] as const;

const plotHeight = 160;

const total = (d: ActivityDay) => d.you + d.others + d.agents;

/** The day as the chart names it: "Thu 4 Dec". */
export function dayText(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** A round top for the axis: 1, 2 or 5 times a power of ten, at least the largest day. */
export function niceMax(max: number): number {
  if (max <= 5) return 5;
  const power = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 5, 10].map((m) => m * power).find((m) => m >= max)!;
}

function summary(d: ActivityDay): string {
  return `${dayText(d.day)}: ${series.map((s) => `${s.label} ${d[s.key].toLocaleString("en-GB")}`).join(" · ")}`;
}

/**
 * Writes per day as stacked bars (activity chart design §5), oldest left, scrolled to today on the right. Pointing at a
 * day, or moving through the days with the arrow keys, names its counts in the line above the chart; every bar says
 * them to a screen reader too, so no figure rests on colour alone.
 */
export default function ActivityChart({ days }: { days: ActivityDay[] }) {
  const [chosen, setChosen] = useState(days.length - 1);
  const scroller = useRef<HTMLDivElement>(null);
  const bars = useRef<(HTMLLIElement | null)[]>([]);
  const top = niceMax(Math.max(0, ...days.map(total)));
  const shown = days[Math.min(chosen, days.length - 1)];

  // Today is on the right: start there.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [days.length]);

  function move(e: KeyboardEvent) {
    const to = { ArrowLeft: chosen - 1, ArrowRight: chosen + 1, Home: 0, End: days.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = Math.max(0, Math.min(days.length - 1, to));
    setChosen(next);
    bars.current[next]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  return (
    <figure className="flex flex-col gap-3">
      <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] text-text-body">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span aria-hidden className="inline-block size-3 rounded-[3px]" style={{ background: s.colour }} />
            {s.label}
            <span className="text-muted">{days.reduce((n, d) => n + d[s.key], 0).toLocaleString("en-GB")}</span>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="min-h-5 text-[0.8125rem] text-text">
        {shown ? summary(shown) : ""}
      </p>
      <div className="flex gap-2">
        <div aria-hidden className="flex flex-col justify-between pb-5 text-right font-mono text-[0.6875rem] text-muted" style={{ height: plotHeight + 20 }}>
          <span>{top.toLocaleString("en-GB")}</span>
          <span>0</span>
        </div>
        <div
          ref={scroller}
          tabIndex={0}
          onKeyDown={move}
          role="group"
          aria-label="Writes per day. Arrow keys move between days."
          className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden pb-5 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ol className="flex items-end gap-[0.125rem] border-b border-line" style={{ height: plotHeight }}>
            {days.map((d, i) => {
              const date = new Date(`${d.day}T00:00:00`);
              const labelled = date.getDay() === 1;
              return (
                <li
                  key={d.day}
                  ref={(el) => {
                    bars.current[i] = el;
                  }}
                  aria-label={summary(d)}
                  onMouseEnter={() => setChosen(i)}
                  className={`relative flex h-full w-[0.625rem] shrink-0 flex-col-reverse gap-[0.125rem] rounded-t-[4px] ${i === chosen ? "bg-surface-2" : ""}`}
                >
                  {series.map((s) =>
                    d[s.key] > 0 ? (
                      <span
                        key={s.key}
                        aria-hidden
                        className="block w-full shrink-0 rounded-[2px] last:rounded-t-[4px]"
                        style={{ height: Math.max(2, Math.round((d[s.key] / top) * plotHeight)), background: s.colour }}
                      />
                    ) : null,
                  )}
                  {labelled && (
                    <span aria-hidden className="absolute top-full left-0 mt-1 font-mono text-[0.6875rem] whitespace-nowrap text-muted">
                      {date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </figure>
  );
}
