// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Found } from "../find/match";
import type { Edit } from "./textEdit";

/** A place on screen, as `getBoundingClientRect` gives it. */
export type Caret = { left: number; top: number; bottom: number };

/**
 * Write mode's source as CodeMirror holds it (ADR 0085), with the part of a textarea's surface that the toolbars,
 * completions, find bar and block editors use, so they work on either; where a textarea can't do what the editor
 * does better (undo, the caret on screen, find marks), the editor says how.
 */
export interface SourceView {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: "forward" | "backward" | "none";
  setSelectionRange(start: number, end: number, direction?: "forward" | "backward" | "none"): void;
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
  /** An edit as one step of the editor's undo. */
  edit(edit: Edit): void;
  /** Where `at` stands on screen. */
  caret(at: number): Caret;
  undo(): void;
  redo(): void;
  /** The find bar's matches, the current one apart; none to take them away. */
  mark(found: Found[], current: number): void;
}

/** Write mode's source: the plain textarea, or the CodeMirror editor chosen in Settings › Editor. */
export type SourceArea = HTMLTextAreaElement | SourceView;

export const isView = (area: SourceArea): area is SourceView => !(area instanceof HTMLTextAreaElement);

/** The element that scrolls Write mode's source in `root`, as `#markdown-source` names the source in either editor. */
export function sourceScroller(root: ParentNode = document): HTMLElement | null {
  const source = root.querySelector<HTMLElement>("#markdown-source");
  return source?.closest<HTMLElement>(".cm-scroller") ?? source;
}
