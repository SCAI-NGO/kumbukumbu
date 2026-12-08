// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceArea } from "../note/sourceArea";
import type { Edit } from "../note/textEdit";
import { PaneSide } from "../shell/openInPane";
import { useEditor } from "../state/editor";
import { source as sourceOf, SourceField } from "../test/source";
import FindBar from "./FindBar";

/** The edits the bar made, each one step of the editor's undo. */
const edits: Edit[] = [];

afterEach(() => {
  cleanup();
  localStorage.clear();
  useEditor.getState().reset();
  edits.length = 0;
});

/** The source with its selection at `at`, and the bar over it. */
function Harness({
  initial,
  at = [0, 0],
  replace = false,
  onClose = () => {},
}: {
  initial: string;
  at?: [number, number];
  replace?: boolean;
  onClose?: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<SourceArea>(null);
  const [area, setArea] = useState<SourceArea | null>(null);
  useLayoutEffect(() => {
    const a = ref.current!;
    a.setSelectionRange(...at);
    const edit = a.edit.bind(a);
    a.edit = (e) => (edits.push(e), edit(e));
    setArea(a);
    // Once, as the editor is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      {area && <FindBar area={area} value={value} replace={replace} onClose={onClose} />}
      <SourceField area={ref} value={value} onChange={setValue} />
    </>
  );
}

const source = () => sourceOf();
const findField = () => screen.getByRole<HTMLInputElement>("searchbox", { name: "Find" });
const selected = () => [source().selectionStart, source().selectionEnd];
const count = () => screen.getByTestId("find-count");

describe("FindBar", () => {
  it("is a search landmark labelled Find in note, its fields labelled", () => {
    render(<Harness initial="text" replace />);
    expect(screen.getByRole("search", { name: "Find in note" })).toBeInTheDocument();
    expect(findField()).toHaveFocus();
    expect(screen.getByRole("textbox", { name: "Replace with" })).toBeInTheDocument();
  });

  it("opens with a one-line selection as the find text, selected, and not with one of several lines", () => {
    render(<Harness initial="one two one" at={[4, 7]} />);
    expect(findField()).toHaveValue("two");
    expect([findField().selectionStart, findField().selectionEnd]).toEqual([0, 3]);
    cleanup();
    render(<Harness initial={"one\ntwo"} at={[0, 7]} />);
    expect(findField()).toHaveValue("");
  });

  it('typing shows "2 of 5" from the caret on, selects the match, and announces the count once typing rests', async () => {
    const u = userEvent.setup();
    render(<Harness initial="a1 a2 a3 a4 a5" at={[3, 3]} />);
    await u.type(findField(), "a");
    expect(count()).toHaveTextContent("2 of 5");
    expect(selected()).toEqual([3, 4]);
    await waitFor(() => expect(screen.getByRole("status", { name: "Matches" })).toHaveTextContent("2 of 5"));
    await u.type(findField(), "x");
    expect(count()).toHaveTextContent("No matches");
  });

  it("Enter and Shift+Enter step and wrap; F3 and Shift+F3 too", async () => {
    const u = userEvent.setup();
    render(<Harness initial="a1 a2 a3" />);
    await u.type(findField(), "a");
    expect(count()).toHaveTextContent("1 of 3");
    await u.keyboard("{Enter}{Enter}");
    expect(count()).toHaveTextContent("3 of 3");
    expect(selected()).toEqual([6, 7]);
    await u.keyboard("{Enter}");
    expect(count()).toHaveTextContent("1 of 3");
    await u.keyboard("{Shift>}{Enter}{/Shift}");
    expect(count()).toHaveTextContent("3 of 3");
    await u.keyboard("{F3}");
    expect(count()).toHaveTextContent("1 of 3");
    await u.keyboard("{Shift>}{F3}{/Shift}");
    expect(count()).toHaveTextContent("3 of 3");
    expect(selected()).toEqual([6, 7]);
  });

  it("steps from the caret once it has left the current match", async () => {
    const u = userEvent.setup();
    render(<Harness initial="a1 a2 a3 a4" />);
    await u.type(findField(), "a");
    expect(selected()).toEqual([0, 1]);
    source().setSelectionRange(4, 4);
    fireEvent.keyDown(source().el, { key: "F3" });
    expect(selected()).toEqual([6, 7]);
    expect(count()).toHaveTextContent("3 of 4");
    source().setSelectionRange(7, 7);
    fireEvent.keyDown(source().el, { key: "F3", shiftKey: true });
    expect(selected()).toEqual([6, 7]);
    source().setSelectionRange(1, 1);
    fireEvent.keyDown(source().el, { key: "F3", shiftKey: true });
    expect(selected()).toEqual([0, 1]);
    source().setSelectionRange(0, 0);
    fireEvent.keyDown(source().el, { key: "F3", shiftKey: true });
    expect(selected()).toEqual([9, 10]);
  });

  it("toggles are buttons with aria-pressed, change the count and are remembered", async () => {
    const u = userEvent.setup();
    render(<Harness initial="Apple apple pineapple" />);
    await u.type(findField(), "apple");
    expect(count()).toHaveTextContent("1 of 3");
    const matchCase = screen.getByRole("button", { name: "Match case" });
    expect(matchCase).toHaveAttribute("aria-pressed", "false");
    await u.click(matchCase);
    expect(matchCase).toHaveAttribute("aria-pressed", "true");
    expect(count()).toHaveTextContent("1 of 2");
    expect(selected()).toEqual([6, 11]);
    await u.click(screen.getByRole("button", { name: "Whole word" }));
    expect(count()).toHaveTextContent("1 of 1");
    expect(selected()).toEqual([6, 11]);
    cleanup();
    render(<Harness initial="Apple" />);
    expect(screen.getByRole("button", { name: "Match case" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Regular expression" })).toHaveAttribute("aria-pressed", "false");
  });

  it("an invalid regex sets aria-invalid and says why; Replace and Replace all are disabled", async () => {
    const u = userEvent.setup();
    render(<Harness initial="a(b" replace />);
    await u.click(screen.getByRole("button", { name: "Regular expression" }));
    await u.type(findField(), "(");
    expect(findField()).toHaveAttribute("aria-invalid", "true");
    expect(findField()).toHaveAccessibleDescription(/./);
    expect(screen.getByRole("button", { name: "Replace all" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Replace" })).toBeDisabled();
  });

  it("Ctrl+H shows the replace row, and Ctrl+F again focuses the find field", async () => {
    const u = userEvent.setup();
    render(<Harness initial="cat" />);
    expect(screen.queryByRole("textbox", { name: "Replace with" })).toBeNull();
    expect(fireEvent.keyDown(findField(), { key: "h", code: "KeyH", ctrlKey: true })).toBe(false);
    await u.click(screen.getByRole("textbox", { name: "Replace with" }));
    expect(fireEvent.keyDown(source().el, { key: "f", code: "KeyF", ctrlKey: true })).toBe(false);
    expect(findField()).toHaveFocus();
  });

  it("leaves the keys to the other pane in split view, and to whoever took them first", async () => {
    const u = userEvent.setup();
    render(
      <PaneSide.Provider value="left">
        <Harness initial="cat" />
      </PaneSide.Provider>,
    );
    await u.click(source().el);
    useEditor.setState({ focused: "right" });
    expect(fireEvent.keyDown(document.body, { key: "f", code: "KeyF", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: "h", code: "KeyH", ctrlKey: true })).toBe(true);
    expect(findField()).not.toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "Replace with" })).toBeNull();

    useEditor.setState({ focused: "left" });
    const taken = new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true, cancelable: true });
    taken.preventDefault();
    source().el.dispatchEvent(taken);
    expect(findField()).not.toHaveFocus();
  });

  it("Replace replaces the current match and moves on, the focus where it was", async () => {
    const u = userEvent.setup();
    render(<Harness initial="cat cat cat" at={[4, 4]} replace />);
    await u.type(findField(), "cat");
    await u.type(screen.getByRole("textbox", { name: "Replace with" }), "dog");
    const replace = screen.getByRole("button", { name: "Replace" });
    await u.click(replace);
    expect(source().value).toBe("cat dog cat");
    expect(selected()).toEqual([8, 11]);
    expect(count()).toHaveTextContent("2 of 2");
    expect(replace).toHaveFocus();
    await u.click(replace);
    expect(source().value).toBe("cat dog dog");
    expect(selected()).toEqual([0, 3]);
  });

  it("Replace all is one edit, with the groups of a regular expression", async () => {
    const u = userEvent.setup();
    render(<Harness initial="x a1 b2 y" replace />);
    await u.click(screen.getByRole("button", { name: "Regular expression" }));
    await u.type(findField(), "(\\w)(\\d)");
    await u.type(screen.getByRole("textbox", { name: "Replace with" }), "$2$1");
    await u.click(screen.getByRole("button", { name: "Replace all" }));
    expect(source().value).toBe("x 1a 2b y");
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ start: 2, end: 7, text: "1a 2b" });
    expect(count()).toHaveTextContent("No matches");
  });

  it("refuses a replacement the server would refuse", async () => {
    const u = userEvent.setup();
    render(<Harness initial="a" replace />);
    await u.click(screen.getByRole("button", { name: "Regular expression" }));
    await u.type(findField(), "a");
    await u.type(screen.getByRole("textbox", { name: "Replace with" }), "${{x}");
    expect(screen.getByRole("textbox", { name: "Replace with" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Replace all" })).toBeDisabled();
  });

  it("marks every match in the text, the current one apart", async () => {
    const u = userEvent.setup();
    render(<Harness initial="a1 a2 a3" />);
    await u.type(findField(), "a");
    await u.keyboard("{Enter}");
    const marks = [...document.querySelectorAll(".cm-find-match")];
    expect(marks.map((m) => [m.textContent, m.classList.contains("cm-find-current")])).toEqual([
      ["a", false],
      ["a", true],
      ["a", false],
    ]);
  });

  it("Esc closes and focuses the source with the match selected", async () => {
    const u = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness initial="one two" onClose={onClose} />);
    await u.type(findField(), "two");
    await u.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(source().el).toHaveFocus();
    expect(selected()).toEqual([4, 7]);
  });

  it("Esc in the source closes the bar too, unless a list there took it", async () => {
    const onClose = vi.fn();
    render(<Harness initial="one two" onClose={onClose} />);
    const taken = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    taken.preventDefault();
    source().el.dispatchEvent(taken);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(source().el, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(source().el).toHaveFocus();
  });
});
