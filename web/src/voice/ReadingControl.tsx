// SPDX-License-Identifier: AGPL-3.0-or-later
import { Pause, Play, Square, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { mediaQueryHook } from "../hooks/mediaQuery";
import { topDialog } from "../hooks/useDialog";

const useReducedMotion = mediaQueryHook("(prefers-reduced-motion: reduce)");

// The analyser's 32 bins grouped into five bands, low to high, where speech has its energy.
const bands = [
  [1, 3],
  [3, 5],
  [5, 8],
  [8, 12],
  [12, 18],
] as const;
// The bars at rest, and still under reduced motion: a small even shape that says "sound" without moving.
const still = [0.35, 0.6, 0.85, 0.6, 0.35];

/** Five bars from the player's analyser, drawn each frame while it plays; still under reduced motion or while paused. */
function Spectrum({ analyser, moving }: { analyser(): AnalyserNode | undefined; moving: boolean }) {
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const reduced = useReducedMotion();
  useEffect(() => {
    const draw = (levels: number[]) => levels.forEach((l, i) => bars.current[i]?.style.setProperty("transform", `scaleY(${l})`));
    if (reduced || !moving) return draw(still);
    const data = new Uint8Array(32);
    let frame = requestAnimationFrame(function step() {
      const node = analyser();
      if (node) {
        node.getByteFrequencyData(data);
        draw(bands.map(([from, to]) => Math.max(0.15, Math.min(1, data.slice(from, to).reduce((a, b) => a + b, 0) / (to - from) / 200))));
      }
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [analyser, moving, reduced]);
  return (
    <span aria-hidden className="flex h-4 items-center gap-[0.1875rem] px-1.5">
      {still.map((l, i) => (
        <span key={i} ref={(e) => void (bars.current[i] = e)} style={{ transform: `scaleY(${l})` }} className="h-full w-[0.1875rem] rounded-full bg-accent" />
      ))}
    </span>
  );
}

const buttonClass = "flex size-9 flex-none items-center justify-center rounded-full text-text-body hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent";

// Space belongs to what has the focus where that takes it: a field, a button, a link.
const takesSpace = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || !!target.closest("input, textarea, select, button, a, summary, [role=button], [contenteditable]"));

/**
 * Read-aloud's small control at the bottom of the note while it reads (voice spec, decision 12): pause or resume,
 * stop, and a spectrum of five bars. Space pauses and resumes, Escape stops. Failed, it says why in place of all that.
 */
export default function ReadingControl({
  status,
  error,
  analyser,
  onPause,
  onResume,
  onStop,
}: {
  status: "playing" | "paused" | "failed";
  /** For `failed`: the translation key of what went wrong. */
  error?: string;
  analyser(): AnalyserNode | undefined;
  onPause(): void;
  onResume(): void;
  onStop(): void;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || topDialog()) return;
      if (e.key === "Escape") onStop();
      else if (e.key === " " && status !== "failed" && !takesSpace(e.target)) (status === "playing" ? onPause : onResume)();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [status, onPause, onResume, onStop]);

  const box = "pointer-events-auto flex items-center gap-0.5 rounded-full border border-line bg-surface p-1 text-sm shadow-lg";
  if (status === "failed")
    return (
      <div role="alert" className={`${box} max-w-[min(28rem,calc(100vw-2rem))] pl-3.5 text-text`}>
        <span className="min-w-0 flex-1">{t(error as never)}</span>
        <button type="button" aria-label={t("voice.reading.close")} title={t("voice.reading.close")} onClick={onStop} className={buttonClass}>
          <X size={18} strokeWidth={1.9} aria-hidden />
        </button>
      </div>
    );
  const playing = status === "playing";
  const toggle = t(playing ? "voice.reading.pause" : "voice.reading.resume");
  return (
    <div role="region" aria-label={t("voice.reading.control")} className={box}>
      <button type="button" aria-label={toggle} title={toggle} aria-keyshortcuts="Space" onClick={playing ? onPause : onResume} className={buttonClass}>
        {playing ? <Pause size={18} strokeWidth={1.9} aria-hidden /> : <Play size={18} strokeWidth={1.9} aria-hidden />}
      </button>
      <button type="button" aria-label={t("voice.reading.stop")} title={t("voice.reading.stop")} aria-keyshortcuts="Escape" onClick={onStop} className={buttonClass}>
        <Square size={16} strokeWidth={1.9} aria-hidden />
      </button>
      <Spectrum analyser={analyser} moving={playing} />
    </div>
  );
}
