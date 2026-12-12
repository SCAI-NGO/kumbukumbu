// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowLeft, ArrowRight, ListTree, Minimize2, Square, Volume2 } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { topDialog } from "../hooks/useDialog";

const noop = () => {};
const button = "flex size-11 flex-none items-center justify-center rounded-[10px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
const divider = <span aria-hidden className="mx-1 h-[1.375rem] w-px bg-line" />;
const focusable = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where the Navigation API answers it, whether the history goes on; elsewhere Forward is offered and does nothing at the end. */
const navigation = () => (window as { navigation?: { canGoForward: boolean } }).navigation;

/**
 * Zen mode's controls (zen mode spec), over the note it shows full screen in `zen`: Back and Forward through the
 * history, the outline, Read aloud where voice is offered, and the way out. Top right, on a phone at the bottom in reach
 * of the thumb; faded after three still seconds, back on any move, tap or key, and while the focus is in it.
 *
 * Mounted with zen mode, it asks for nothing itself: full screen is asked for by the press that started it, the only
 * moment a browser grants it. It ends zen mode when full screen ends (Escape there is the browser's), on Escape where
 * there is no full screen (an iPhone) and no dialog over it, and leaves full screen as zen mode ends. Tab stays in `zen`.
 */
export default function ZenBar({
  zen,
  readAloud,
  onOutline,
  onLeave,
}: {
  zen: RefObject<HTMLElement | null>;
  readAloud: { reading: boolean; toggle(): void } | null;
  onOutline(): void;
  onLeave(): void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // The first entry of the history, in the browser's router as in a memory one.
  const first = useLocation().key === "default";
  const [faded, setFaded] = useState(false);

  useEffect(() => {
    let entered = !!document.fullscreenElement;
    const onChange = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) onLeave();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(noop);
    };
  }, [onLeave]);

  useEffect(() => {
    const root = zen.current!;
    root.querySelector<HTMLElement>("[data-note-scroller]")?.focus({ preventScroll: true });
    // On window, after the document's listeners: the reading control's Escape stops reading first, and prevents this.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || topDialog()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onLeave();
      } else if (e.key === "Tab") {
        const controls = [...root.querySelectorAll<HTMLElement>(focusable)];
        if (controls.length === 0) return;
        const at = controls.indexOf(document.activeElement as HTMLElement);
        const outside = !root.contains(document.activeElement);
        if (e.shiftKey && (at <= 0 || outside)) controls.at(-1)!.focus();
        else if (!e.shiftKey && (at === controls.length - 1 || outside)) controls[0].focus();
        else return;
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zen, onLeave]);

  useEffect(() => {
    const root = zen.current!;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      setFaded(false);
      clearTimeout(timer);
      timer = setTimeout(() => setFaded(true), 3000);
    };
    wake();
    const events = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    for (const e of events) root.addEventListener(e, wake);
    return () => {
      clearTimeout(timer);
      for (const e of events) root.removeEventListener(e, wake);
    };
  }, [zen]);

  const readLabel = t(readAloud?.reading ? "voice.reading.stop" : "voice.reading.read");
  return (
    <div
      role="toolbar"
      aria-label={t("shell.zen.label")}
      data-faded={faded ? "" : undefined}
      className="absolute right-3 bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 z-10 flex items-center justify-between gap-0.5 rounded-[16px] border border-line bg-surface/95 p-1 shadow-lg transition-opacity duration-500 focus-within:opacity-100 hover:opacity-100 data-faded:opacity-15 sm:top-4 sm:right-5 sm:bottom-auto sm:left-auto sm:justify-start sm:rounded-[14px]"
    >
      <button type="button" aria-label={t("shell.zen.back")} title={t("shell.zen.back")} disabled={first} onClick={() => void navigate(-1)} className={button}>
        <ArrowLeft size={19} strokeWidth={1.8} aria-hidden />
      </button>
      <button type="button" aria-label={t("shell.zen.forward")} title={t("shell.zen.forward")} disabled={navigation()?.canGoForward === false} onClick={() => void navigate(1)} className={button}>
        <ArrowRight size={19} strokeWidth={1.8} aria-hidden />
      </button>
      {divider}
      <button type="button" aria-label={t("shell.topBar.outline")} title={t("shell.topBar.outline")} onClick={onOutline} className={button}>
        <ListTree size={19} strokeWidth={1.8} aria-hidden />
      </button>
      {readAloud && (
        <button type="button" aria-label={readLabel} title={readLabel} onClick={readAloud.toggle} className={`${button} ${readAloud.reading ? "text-accent-text" : ""}`}>
          {readAloud.reading ? <Square size={17} strokeWidth={1.9} aria-hidden /> : <Volume2 size={19} strokeWidth={1.8} aria-hidden />}
        </button>
      )}
      {divider}
      <button type="button" aria-label={t("shell.zen.leave")} title={t("shell.zen.leave")} onClick={onLeave} className={button}>
        <Minimize2 size={19} strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}
