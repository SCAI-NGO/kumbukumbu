// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useLayoutEffect, useRef } from "react";

const focusable = 'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The open dialogs, topmost last: only the topmost answers Escape and keeps Tab inside. */
const stack: HTMLElement[] = [];

/** The topmost open dialog, if any. */
export const topDialog = (): HTMLElement | null => stack.at(-1) ?? null;

/** The dialog's controls within reach: not those under an `inert` part of it (the content under a window's open pane). */
const controlsOf = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>(focusable)].filter((el) => !el.closest("[inert]"));

/**
 * What `aria-modal` promises: focus moves in on open (to `[data-autofocus]`, else the first control), Tab stays
 * inside, Escape calls `onClose` wherever focus is, and focus goes back to the opener on close. An opener that only
 * held the focus for a moment (`data-focus-return="<id>"`, the dock's keyboard stand-in) hands it to that element;
 * without one (a deep link) or with one gone meanwhile, `fallback` names where the focus goes instead. An opener in
 * the split view's pane that is no longer the focused one leaves the focus to the focused pane, or its editor.
 *
 * A click outside closes it too, on whatever it lands (ADR 0143): `onOutside`, where the dialog closes differently from
 * Escape (a sheet's step goes back on Escape, the sheet goes on a click beside it), else `onClose`. Only a press that
 * starts and ends outside counts, so selecting text past the edge keeps it, and a click on a menu or a toast over it
 * doesn't count. Once something was typed into it (a search field aside), a click outside keeps it open and nudges it
 * instead, so a stray click loses nothing: Escape and ✕ still close it. A dialog that `asks` before a change is thrown
 * away (a block editor's Cancel) needs no nudge: the click asks as its Cancel does.
 */
export function useDialog<T extends HTMLElement>(
  onClose: () => void,
  fallback?: () => HTMLElement | null,
  { onOutside, asks = false }: { onOutside?: () => void; asks?: boolean } = {},
) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const outsideClose = useRef(onOutside);
  outsideClose.current = onOutside;
  const instead = useRef(fallback);
  instead.current = fallback;

  // The listeners in a layout effect, so a dialog answers Escape and a click beside it as soon as it can be seen: a
  // passive effect runs after the paint, and a lazily loaded window could take a click before it listened (windows #3,
  // under load). Focus moves in and back in the passive effect below, after what closed in the same render gave it back.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    stack.push(dialog);

    const onKeyDown = (e: KeyboardEvent) => {
      if (stack.at(-1) !== dialog) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
        return;
      }
      // A control that keeps Tab for itself (the console's completion) has prevented it already.
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const controls = controlsOf(dialog);
      if (controls.length === 0) return;
      const at = controls.indexOf(document.activeElement as HTMLElement);
      const outside = !dialog.contains(document.activeElement);
      // Wrap at either end; a focused heading (not a control) inside the dialog tabs on normally.
      if (e.shiftKey && (at <= 0 || outside)) {
        e.preventDefault();
        controls.at(-1)!.focus();
      } else if (!e.shiftKey && (at === controls.length - 1 || outside)) {
        e.preventDefault();
        controls[0].focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    // Typed into this dialog, not one over it inside its box (a settings window's form), and not sent off since.
    let typed = false;
    const onInput = (e: Event) => {
      if (!(e.target instanceof Element) || e.target.closest('[aria-modal="true"]') !== dialog) return;
      if (!e.target.closest('input[type="search"], [role="combobox"]')) typed = true;
    };
    const onSubmit = () => (typed = false);
    // A target gone meanwhile was inside (a control that replaced itself); what floats over the dialog is no part of
    // what lies beside it: a menu or list portalled out of it, a tooltip, a toast, MathLive's keyboard.
    const outside = (e: Event) =>
      stack.at(-1) === dialog &&
      e.target instanceof Element &&
      e.target.isConnected &&
      !dialog.contains(e.target) &&
      !e.target.closest('[role="menu"], [role="listbox"], [role="tooltip"], [role="status"], .ML__keyboard');
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => (pressedOutside = outside(e));
    const onClick = (e: MouseEvent) => {
      if (!pressedOutside || !outside(e)) return;
      pressedOutside = false;
      if (!typed || asks) return (outsideClose.current ?? close.current)();
      // Restarted on every click: off, a reflow, on; off again once the shake (or, without motion, the outline) is over.
      dialog.removeAttribute("data-nudge");
      void dialog.offsetWidth;
      dialog.setAttribute("data-nudge", "");
      clearTimeout(nudged);
      nudged = setTimeout(() => dialog.removeAttribute("data-nudge"), 600);
    };
    let nudged: ReturnType<typeof setTimeout> | undefined;
    dialog.addEventListener("input", onInput);
    dialog.addEventListener("submit", onSubmit);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      dialog.removeEventListener("input", onInput);
      dialog.removeEventListener("submit", onSubmit);
      clearTimeout(nudged);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick, true);
      stack.splice(stack.indexOf(dialog), 1);
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current!;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const opener = active?.dataset.focusReturn ? document.getElementById(active.dataset.focusReturn) : active;
    (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? controlsOf(dialog)[0] ?? dialog).focus();
    return () => {
      // In the split view, an opener in the pane that isn't focused any more (a note opened beside from the palette)
      // would take the focus back there: the focused pane takes it instead, its editor where it writes, as the keyboard's
      // pane switch gives it (`MobileShell`).
      const pane = opener?.closest("[data-pane]");
      if (pane && pane.getAttribute("aria-current") !== "true") {
        const focused = document.querySelector<HTMLElement>('[data-pane][aria-current="true"]');
        (focused?.querySelector<HTMLElement>("#markdown-source") ?? focused)?.focus();
      } else if (opener?.isConnected && opener !== document.body) opener.focus();
      else instead.current?.()?.focus();
    };
  }, []);

  return ref;
}
