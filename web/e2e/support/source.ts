// SPDX-License-Identifier: AGPL-3.0-or-later
// Write mode's source, CodeMirror (ADR 0118), read and set as the textarea's value was. The view is found as
// CodeMirror's own `EditorView.findFromDOM` finds it, from the tile on its content element.
import type { Locator } from "@playwright/test";
import { expect } from "./test";

type View = {
  state: { doc: { toString(): string; length: number }; selection: { main: { from: number; to: number } } };
  dispatch(spec: unknown): void;
  focus(): void;
};

/** The text in the source. */
export const sourceText = (source: Locator) =>
  source.evaluate((el) => ((el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view as View).state.doc.toString());

/** The selection in the source, as a textarea's `selectionStart` and `selectionEnd`. */
export const sourceSelection = (source: Locator) =>
  source.evaluate((el) => {
    const { from, to } = ((el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view as View).state.selection.main;
    return [from, to] as [number, number];
  });

/** Selects `start`–`end` in the source, focused, as a click or the arrow keys would. */
export const selectSource = (source: Locator, start: number, end = start) =>
  source.evaluate(
    (el, [from, to]) => {
      const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view as View;
      view.focus();
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true, userEvent: "select" });
    },
    [start, end] as const,
  );

/** The whole text replaced by `text`, as a select-all and a paste would: one input, the caret at its end. */
export const fillSource = (source: Locator, text: string) =>
  source.evaluate((el, insert) => {
    const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view as View;
    view.focus();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, selection: { anchor: insert.length }, userEvent: "input.paste" });
  }, text);

/** Waits for the source to hold `expected`, as `toHaveValue` did for the textarea. */
export async function expectSource(source: Locator, expected: string | RegExp, message?: string) {
  const poll = expect.poll(() => sourceText(source), { message });
  await (typeof expected === "string" ? poll.toBe(expected) : poll.toMatch(expected));
}
