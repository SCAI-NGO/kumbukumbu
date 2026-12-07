// SPDX-License-Identifier: AGPL-3.0-or-later
import { undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { source, SourceField, typeIn } from "../test/source";
import type { SourceArea } from "./sourceArea";

afterEach(cleanup);

describe("Write mode's CodeMirror source", () => {
  it("takes the texts it reported, coming back late, as its own: no restart, its undo and caret kept", () => {
    const area = createRef<SourceArea>();
    const field = (value: string) => <SourceField area={area} value={value} onChange={() => {}} />;
    const { rerender } = render(field("a"));
    const s = source();
    s.setSelectionRange(1, 1);
    typeIn(s, "b");
    typeIn(s, "c");
    rerender(field("ab"));
    rerender(field("abc"));
    expect(s.value).toBe("abc");
    expect([s.selectionStart, s.selectionEnd]).toEqual([3, 3]);
    expect(undoDepth(s.view.state)).toBeGreaterThan(0);
  });

  it("starts afresh on a text from outside, the caret kept as far as the text goes", () => {
    const area = createRef<SourceArea>();
    const field = (value: string) => <SourceField area={area} value={value} onChange={() => {}} />;
    const { rerender } = render(field("hello"));
    const s = source();
    s.setSelectionRange(5, 5);
    typeIn(s, "!");
    rerender(field("hi"));
    expect(s.value).toBe("hi");
    expect([s.selectionStart, s.selectionEnd]).toEqual([2, 2]);
    expect(undoDepth(s.view.state)).toBe(0);
  });

  it("keeps the caret's line near the middle in Focus mode, typewriter fashion, and stops when it ends", () => {
    const area = createRef<SourceArea>();
    const field = (typewriter: boolean) => <SourceField area={area} value={"line\n".repeat(80)} onChange={() => {}} typewriter={typewriter} />;
    const { rerender } = render(field(true));
    const { view } = source();
    const margins = () => view.state.facet(EditorView.scrollMargins).map((m) => m(view));
    vi.spyOn(view.scrollDOM, "clientHeight", "get").mockReturnValue(600);
    expect(view.dom).toHaveClass("cm-typewriter");
    expect(margins()).toEqual([expect.objectContaining({ top: 300 - view.defaultLineHeight, bottom: 300 - view.defaultLineHeight })]);
    rerender(field(false));
    expect(view.dom).not.toHaveClass("cm-typewriter");
    expect(margins()).toEqual([]);
  });
});
