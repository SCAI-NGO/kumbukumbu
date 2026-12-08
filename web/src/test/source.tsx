// SPDX-License-Identifier: AGPL-3.0-or-later
// Write mode's source in the tests: CodeMirror (ADR 0118), read and driven as the textarea before it was.
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, screen } from "@testing-library/react";
import type { RefObject } from "react";
import CodeMirrorSource, { type SourceEvents } from "../note/CodeMirrorSource";
import type { SourceArea } from "../note/sourceArea";

/** The editor's text and selection as a textarea's, and its element (`el`) for events and focus. */
export type TestSource = {
  readonly el: HTMLElement;
  readonly view: EditorView;
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
  focus(): void;
};

/** Write mode's source: the one on the page, or the one in `el`. */
export function source(el: HTMLElement = screen.getByRole("textbox", { name: "Markdown source" })): TestSource {
  const view = EditorView.findFromDOM(el);
  if (!view) throw new Error("Not CodeMirror's content");
  return {
    el,
    view,
    get value() {
      return view.state.doc.toString();
    },
    get selectionStart() {
      return view.state.selection.main.from;
    },
    get selectionEnd() {
      return view.state.selection.main.to;
    },
    // Clamped to the text, as a textarea's.
    setSelectionRange: (start, end) => {
      const length = view.state.doc.length;
      act(() => view.dispatch({ selection: EditorSelection.range(Math.min(start, length), Math.min(end, length)) }));
    },
    focus: () => act(() => view.focus()),
  };
}

/** Typing `text` at the selection, as CodeMirror takes it from the keyboard: one input, one step of its undo. */
export function typeIn(s: TestSource, text: string) {
  act(() => {
    const { from, to } = s.view.state.selection.main;
    s.view.dispatch({ changes: { from, to, insert: text }, selection: EditorSelection.cursor(from + text.length), userEvent: "input.type" });
  });
}

/** The whole text replaced, as a select-all and a paste would. */
export function replaceAll(s: TestSource, text: string) {
  act(() => s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: text }, selection: EditorSelection.cursor(text.length), userEvent: "input.paste" }));
}

const quiet = () => {};

/** The editor alone, as a component's test sets it beside the toolbar or the block editor it drives. */
export function SourceField({
  area,
  value,
  onChange,
  on = {},
  attributes = {},
  typewriter = false,
  spelling = null,
}: {
  area: RefObject<SourceArea | null>;
  value: string;
  onChange(value: string): void;
  on?: Partial<Omit<SourceEvents, "change">>;
  attributes?: Record<string, string | undefined>;
  typewriter?: boolean;
  spelling?: string[] | null;
}) {
  return (
    <CodeMirrorSource
      area={area}
      value={value}
      label="Markdown source"
      attributes={attributes}
      className=""
      typewriter={typewriter}
      spelling={spelling}
      on={{ select: quiet, keyDown: quiet, paste: quiet, scroll: quiet, blur: quiet, ...on, change: onChange }}
    />
  );
}

/**
 * user-event's `type` into the source, as it was into the textarea: a click first, which put the caret at the end of
 * the text (or at `at`), unless `skipClick`; then the keys, which CodeMirror takes from the keyboard as a person's.
 */
export async function typeInto(u: { keyboard(text: string): Promise<unknown> }, text: string, { skipClick = false, at }: { skipClick?: boolean; at?: number } = {}, s: TestSource = source()) {
  if (!skipClick) {
    s.focus();
    const caret = at ?? s.value.length;
    s.setSelectionRange(caret, caret);
  }
  await u.keyboard(text);
}
