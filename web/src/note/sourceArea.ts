// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Found } from "../find/match";
import type { Edit } from "./textEdit";

/** A place on screen, as `getBoundingClientRect` gives it. */
export type Caret = { left: number; top: number; bottom: number };

/**
 * Write mode's source as CodeMirror holds it (ADR 0118), through the surface the toolbars, completions, find bar and
 * block editors use: the text and its selection as a textarea names them, and what CodeMirror does for them (an edit
 * as one step of its undo, the caret on screen, find marks).
 */
export interface SourceArea {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: "forward" | "backward" | "none";
  setSelectionRange(start: number, end: number, direction?: "forward" | "backward" | "none"): void;
  /** A replacement outside the undo, as a textarea's: the formula cells recalculated as Write mode ends. */
  setRangeText(text: string, start: number, end: number): void;
  focus(options?: FocusOptions): void;
  scrollTop: number;
  readonly clientHeight: number;
  getBoundingClientRect(): DOMRect;
  readonly isConnected: boolean;
  contains(node: Node | null): boolean;
  /** `select`, `input` and `focus`, as a textarea fires them. */
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  /** An edit as one step of the editor's undo; the editor reports the new text itself. */
  edit(edit: Edit): void;
  /** Where `at` stands on screen. */
  caret(at: number): Caret;
  undo(): void;
  redo(): void;
  /** The find bar's matches, the current one apart; none to take them away. */
  mark(found: Found[], current: number): void;
}

/** The element that scrolls Write mode's source in `root`. */
export function sourceScroller(root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>("#markdown-source")?.closest<HTMLElement>(".cm-scroller") ?? null;
}
