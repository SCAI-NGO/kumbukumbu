// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import MarkdownView from "../note/MarkdownView";
import { slideAt, slidesOf } from "./slides";

const noop = () => {};
const control = "flex size-11 items-center justify-center rounded-full text-muted hover:text-text focus-visible:text-text";

/**
 * The note as slides, cut at its thematic breaks, full screen: one slide at a time, rendered as Read mode renders the
 * note, centred when it is shorter than the screen and scrolled when longer. Space, → and Page Down go on; ← and
 * Page Up go back; Escape (or leaving full screen) ends it. Hard cuts, no transitions. Wiki links and tags show as
 * text: a tap on one would open a note under the presentation.
 */
export default function Presentation({ path, text, line, onClose }: { path: string; text: string; line: number; onClose(): void }) {
  const { t } = useTranslation();
  const { slide, starts, mask } = useMemo(() => slidesOf(text), [text]);
  // The slide that holds `line`: 0 for the first.
  const [at, setAt] = useState(() => slideAt(starts, line));
  const ref = useDialog<HTMLDivElement>(onClose);

  useEffect(() => {
    const step = (by: number) => setAt((n) => Math.max(0, Math.min(starts.length - 1, n + by)));
    // In the capture phase: before a focused button takes Space, and before the shell's shortcuts.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === " " || e.key === "ArrowRight" || e.key === "PageDown") step(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") step(-1);
      // F5 again would reload the page under the presentation.
      else if (e.key !== "F5") return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [starts.length]);

  // Full screen, asked for by what started the presentation (only a key press or a tap may): Escape there is the
  // browser's and ends full screen only, so the presentation ends with it, and full screen ends with the presentation.
  useEffect(() => {
    let entered = !!document.fullscreenElement;
    const onChange = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) onClose();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(noop);
    };
  }, [onClose]);

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={t("present.label")} tabIndex={-1} className="fixed inset-0 z-50 flex flex-col bg-bg outline-none">
      <div key={at} className="flex min-h-0 flex-1 overflow-y-auto">
        {/* Auto margins centre a short slide and let a long one scroll from its top. */}
        <div className="m-auto w-full max-w-4xl px-6 py-10 lg:px-12 lg:[zoom:1.5]">
          {starts.length ? (
            <MarkdownView source={slide(at)} mask={mask} links={undefined} tasksDisabled onToggleTask={noop} path={path} tagsStill />
          ) : (
            <p className="text-center text-text-body">{t("present.nothing")}</p>
          )}
        </div>
      </div>
      <div className="flex flex-none items-center justify-end gap-1 px-2 pb-2 text-[0.8125rem] text-muted">
        <button type="button" aria-label={t("present.previous")} disabled={at === 0} onClick={() => setAt(at - 1)} className={`${control} disabled:opacity-40`}>
          <ChevronLeft size={20} aria-hidden />
        </button>
        <span aria-live="polite" className="min-w-12 text-center tabular-nums">
          {starts.length ? t("present.position", { at: (at + 1).toLocaleString(formatLocale()), of: starts.length.toLocaleString(formatLocale()) }) : ""}
        </span>
        <button type="button" aria-label={t("present.next")} disabled={at >= starts.length - 1} onClick={() => setAt(at + 1)} className={`${control} disabled:opacity-40`}>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button type="button" aria-label={t("present.end")} onClick={onClose} className={control}>
          <X size={20} aria-hidden />
        </button>
      </div>
    </div>
  );
}
