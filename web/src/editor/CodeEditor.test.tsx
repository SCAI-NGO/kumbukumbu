// SPDX-License-Identifier: AGPL-3.0-or-later
import { EditorView } from "@codemirror/view";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CodeEditor from "./CodeEditor";

afterEach(cleanup);

// user-event's key events carry no keyCode, which a browser's do and CodeMirror reads for Tab in tab focus mode.
const keyCodes: Record<string, number> = { Tab: 9 };
const withKeyCode = (e: KeyboardEvent) => {
  if (keyCodes[e.key]) Object.defineProperty(e, "keyCode", { value: keyCodes[e.key] });
};
beforeEach(() => document.addEventListener("keydown", withKeyCode, true));
afterEach(() => document.removeEventListener("keydown", withKeyCode, true));

const LABEL = "Python code (Ctrl+M makes Tab move focus)";

function show(props: { value?: string; onChange?: (next: string) => void; onRun?: () => void } = {}) {
  render(
    <>
      <CodeEditor value={props.value ?? "x = 1\n"} onChange={props.onChange ?? (() => {})} onRun={props.onRun} language="python" label="Python code" />
      <button type="button">After</button>
    </>,
  );
  return screen.getByRole("textbox", { name: LABEL });
}

describe("CodeEditor", () => {
  it("CodeEditor shows the value and reports changes", async () => {
    const onChange = vi.fn();
    const box = show({ onChange });
    expect(box).toHaveTextContent("x = 1");
    const view = EditorView.findFromDOM(box)!;
    act(() => view.dispatch({ changes: { from: 0, insert: "y = 2\n" } }));
    expect(onChange).toHaveBeenLastCalledWith("y = 2\nx = 1\n");
  });

  it("its textbox has the label", () => {
    const box = show();
    expect(box).toHaveAttribute("aria-multiline", "true");
    expect(box).toHaveAccessibleName(LABEL);
  });

  it("writes in 16 px, as the app's text fields, so iOS doesn't zoom in", () => {
    const box = show();
    expect(box.closest(".cm-editor")!.parentElement).toHaveClass("text-[max(1rem,16px)]");
  });

  it("Ctrl+M makes Tab leave the editor", async () => {
    const onChange = vi.fn();
    const box = show({ onChange });
    box.focus();
    // Tab indents, the focus stays.
    await userEvent.keyboard("{Tab}");
    expect(box).toHaveFocus();
    expect(onChange).toHaveBeenCalled();
    await userEvent.keyboard("{Control>}m{/Control}");
    await userEvent.keyboard("{Tab}");
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  });

  it("Shift+Enter calls onRun", async () => {
    const onRun = vi.fn();
    const onChange = vi.fn();
    const box = show({ onRun, onChange });
    box.focus();
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("follows a new value from outside", () => {
    const { rerender } = render(<CodeEditor value="a" onChange={() => {}} language="python" label="Python code" />);
    rerender(<CodeEditor value="b" onChange={() => {}} language="python" label="Python code" />);
    expect(screen.getByRole("textbox", { name: LABEL })).toHaveTextContent(/^b$/);
  });
});
