// SPDX-License-Identifier: AGPL-3.0-or-later
// Printing a note, and saving it as PDF through the browser's print dialog (ADR 0094): the note shown in Read mode,
// without the app around it, light, with everything drawn that waits on screen until it is scrolled to or asked for.
import { create } from "zustand";

/**
 * Whether a print is being made: blocks that wait to be scrolled to run, every Mermaid diagram draws (light), folded
 * images unfold. Set by Print… before the dialog, and by the browser's own print (its menu) as it starts.
 */
export const usePrinting = create<{ printing: boolean }>(() => ({ printing: false }));

/** The element printed, marked: index.css hides everything of the page but it and the elements around it. */
export const ROOT = "data-print-root";
/** On a placeholder still waiting for its content (a diagram drawing, a note or image loading, a query running). */
export const PENDING = "data-print-pending";

/** How long Print… waits for the note's blocks before printing what there is. */
const WAIT_MS = 10_000;
const STEP_MS = 100;

/** On what shows over the notes and prints instead of them while it is open: a manuscript (ADR 0131). */
export const SHOWN = "data-print-shown";

/** What prints: a manuscript open over the notes, else the note in Read mode of the pane that has the focus, or of the only one. */
function noteShown(): HTMLElement | null {
  const over = document.querySelector<HTMLElement>(`[${SHOWN}]`);
  if (over) return over;
  const pane = document.querySelector('[data-pane][aria-current="true"]') ?? document;
  return pane.querySelector<HTMLElement>("[data-note-scroller]");
}

/** A string for CSS's `content`, with nothing that could end it. */
const cssString = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, " ")}"`;

let made: { page: HTMLStyleElement; opened: HTMLDetailsElement[] } | null = null;

/**
 * Marks the note to print (`given`, or the one shown), opens its folded callouts (their text is the note's, as a picture is) and puts its title at
 * the top of every page, the page's number at its foot. False where no note is shown in Read mode: the page prints as
 * it is then, only light.
 */
function begin(title: string | null, given?: HTMLElement): boolean {
  end();
  const root = given ?? noteShown();
  if (!root) return false;
  root.setAttribute(ROOT, "");
  const opened = [...root.querySelectorAll<HTMLDetailsElement>("details:not([open])")];
  opened.forEach((d) => (d.open = true));
  const page = document.createElement("style");
  // Margin boxes (Chromium 131 on): elsewhere the browser's own header and footer, as the dialog sets them.
  page.textContent = `@page { @top-center { content: ${cssString(title ?? document.title)}; } @bottom-center { content: counter(page) " / " counter(pages); } }`;
  document.head.append(page);
  made = { page, opened };
  usePrinting.setState({ printing: true });
  return true;
}

function end() {
  document.querySelectorAll(`[${ROOT}]`).forEach((e) => e.removeAttribute(ROOT));
  if (made) {
    made.page.remove();
    made.opened.forEach((d) => (d.open = false));
    made = null;
  }
  usePrinting.setState({ printing: false });
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether anything in the note still waits for its content: a placeholder that says so, or an image not yet loaded. */
export const waiting = (root: Element) => !!root.querySelector(`[${PENDING}]`) || [...root.querySelectorAll("img")].some((i) => !i.complete);

/** Waits until nothing in the note has waited for two looks in a row, or until `limit`; then for the fonts. */
export async function settle(root: Element, limit = WAIT_MS) {
  const until = Date.now() + limit;
  for (let calm = 0; calm < 2 && Date.now() < until; ) {
    await pause(STEP_MS);
    calm = waiting(root) ? 0 : calm + 1;
  }
  await document.fonts?.ready;
}

/**
 * Print…: the note shown (or `root`, a manuscript), drawn in full first, then the browser's dialog, which saves it as
 * PDF too.
 */
export async function printNote(title: string, root?: HTMLElement) {
  if (!begin(title, root)) return window.print();
  await settle(document.querySelector(`[${ROOT}]`)!);
  window.print();
  // Where print() waits for the dialog (most browsers) its end comes with afterprint; where it doesn't, afterprint
  // comes later still, and the marks stay until then.
}

/**
 * The note shown (or `root`, a manuscript), drawn in full as for print, handed to `use` while it is, then let go: Export
 * as Word (ADR 0142) reads the same note print does. Null where no note is shown in Read mode.
 */
export async function whileDrawn<T>(root: HTMLElement | undefined, use: (root: HTMLElement) => Promise<T>): Promise<T | null> {
  if (!begin(null, root)) return null;
  try {
    const marked = document.querySelector<HTMLElement>(`[${ROOT}]`)!;
    await settle(marked);
    return await use(marked);
  } finally {
    end();
  }
}

/** The browser's own print, from its menu, prints the same note: marked as it starts, with what is drawn by then. */
export function listenForPrint() {
  addEventListener("beforeprint", () => !made && begin(null));
  addEventListener("afterprint", end);
}
