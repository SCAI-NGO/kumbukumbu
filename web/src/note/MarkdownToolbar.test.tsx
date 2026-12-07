// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownToolbar from "./MarkdownToolbar";

afterEach(cleanup);

function Harness({
  initial,
  onDone = () => {},
  onBlock = () => {},
  here = { table: false, formula: false },
  tools = true,
  dictation = null,
}: {
  initial: string;
  dictation?: { on: boolean; toggle(): void } | null;
  tools?: boolean;
  onDone?: () => void;
  onBlock?: (kind: "table" | "formula") => void;
  here?: { table: boolean; formula: boolean; python?: boolean };
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <textarea aria-label="Markdown source" ref={ref} value={value} onChange={(e) => setValue(e.target.value)} />
      <MarkdownToolbar textarea={ref} onChange={setValue} onDone={onDone} onTemplates={() => {}} templatesOpen={false} here={{ python: false, ...here }} onBlock={onBlock} tools={tools} dictation={dictation} />
    </>
  );
}

/** Renders the editor with `text`, focuses it and selects `start`–`end`. */
function editor(text: string, start: number, end = start) {
  render(<Harness initial={text} />);
  const area = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown source" });
  area.focus();
  area.setSelectionRange(start, end);
  return area;
}

const selection = (area: HTMLTextAreaElement) => area.value.slice(area.selectionStart, area.selectionEnd);

describe("the Markdown toolbar", () => {
  it("has the microphone with its tools where voice is offered, and keeps the focus in the text", async () => {
    const toggle = vi.fn();
    const { rerender } = render(<Harness initial="" dictation={{ on: false, toggle }} />);
    const area = screen.getByRole("textbox", { name: "Markdown source" });
    area.focus();
    const mic = screen.getByRole("button", { name: "Dictate" });
    expect(mic).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(mic);
    expect(toggle).toHaveBeenCalledOnce();
    expect(area).toHaveFocus();
    rerender(<Harness initial="" dictation={{ on: true, toggle }} />);
    expect(mic).toHaveAttribute("aria-pressed", "true");
  });

  it("has no microphone where voice isn't offered, nor on a desktop, where the editor toolbar has it", () => {
    render(<Harness initial="" />);
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
    cleanup();
    render(<Harness initial="" tools={false} dictation={{ on: false, toggle: () => {} }} />);
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  it.each([
    ["Wiki link", "see plan now", 4, 8, "see [[plan]] now"],
    ["Bold", "see plan now", 4, 8, "see **plan** now"],
    ["Inline code", "see plan now", 4, 8, "see `plan` now"],
  ])("%s wraps the selection and keeps it selected", async (name, text, start, end, expected) => {
    const area = editor(text, start, end);
    await userEvent.click(screen.getByRole("button", { name }));
    expect(area).toHaveValue(expected);
    expect(selection(area)).toBe("plan");
    expect(area).toHaveFocus();
  });

  it.each([
    ["Wiki link", "see ", "see [[]]", 6],
    ["Bold", "see ", "see ****", 6],
    ["Inline code", "see ", "see ``", 5],
  ])("%s without a selection inserts the pair with the caret inside", async (name, text, expected, caret) => {
    const area = editor(text, 4);
    await userEvent.click(screen.getByRole("button", { name }));
    expect(area).toHaveValue(expected);
    expect([area.selectionStart, area.selectionEnd]).toEqual([caret, caret]);
    expect(area).toHaveFocus();
  });

  it.each([
    ["Heading", "## "],
    ["Task", "- [ ] "],
    ["List item", "- "],
    ["Quote", "> "],
  ])("%s prefixes the caret's line and moves the caret along", async (name, prefix) => {
    const area = editor("first\nsecond line\nthird", 9);
    await userEvent.click(screen.getByRole("button", { name }));
    expect(area).toHaveValue(`first\n${prefix}second line\nthird`);
    expect(area.selectionStart).toBe(9 + prefix.length);
    expect(area).toHaveFocus();
  });

  it("prefixes every line the selection touches", async () => {
    const area = editor("first\nsecond\nthird", 8, 15);
    await userEvent.click(screen.getByRole("button", { name: "List item" }));
    expect(area).toHaveValue("first\n- second\n- third");
    expect(selection(area)).toBe("cond\n- th");
  });

  it("keeps the focus in the textarea: its buttons cancel pointerdown and mousedown", () => {
    editor("x", 0);
    for (const name of ["Wiki link", "Heading", "Task", "List item", "Bold", "Inline code", "Quote", "Insert table", "Insert formula", "Done"]) {
      const button = screen.getByRole("button", { name });
      for (const make of [createEvent.pointerDown, createEvent.mouseDown]) {
        const event = make(button);
        fireEvent(button, event);
        expect(event.defaultPrevented).toBe(true);
      }
    }
  });

  it("offers to insert a table and a formula before Insert template, where the caret is in neither", async () => {
    const onBlock = vi.fn();
    render(<Harness initial="" onBlock={onBlock} />);
    const names = [...screen.getByRole("toolbar", { name: "Markdown" }).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names.slice(-4)).toEqual(["Insert table", "Insert formula", "Insert template", "Done"]);
    for (const name of ["Insert table", "Insert formula"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("aria-pressed", "false");
      expect(button).toHaveAttribute("title", name);
      expect(button.className).not.toContain("bg-accent/15");
    }
    await userEvent.click(screen.getByRole("button", { name: "Insert formula" }));
    expect(onBlock).toHaveBeenCalledWith("formula");
  });

  it("leaves Table and Formula to the editor toolbar on a desktop, as the formats", () => {
    render(<Harness initial="" tools={false} />);
    const names = [...screen.getByRole("toolbar", { name: "Markdown" }).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual(["Insert template", "Done"]);
  });

  it("offers to edit the block the caret is in, highlighted, its title naming Alt+Enter", async () => {
    const onBlock = vi.fn();
    render(<Harness initial="" onBlock={onBlock} here={{ table: true, formula: false }} />);
    const table = screen.getByRole("button", { name: "Edit table" });
    expect(table).toHaveAttribute("aria-pressed", "true");
    expect(table).toHaveAttribute("title", "Edit table (Alt+Enter)");
    expect(table.className).toContain("bg-accent/15");
    expect(screen.getByRole("button", { name: "Insert formula" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(table);
    expect(onBlock).toHaveBeenCalledWith("table");
    cleanup();
    vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel" });
    render(<Harness initial="" here={{ table: false, formula: true }} />);
    expect(screen.getByRole("button", { name: "Edit formula" })).toHaveAttribute("title", "Edit formula (⌥+Enter)");
    vi.unstubAllGlobals();
  });

  it("offers Edit Python block only where the caret is in one, and opens its editor", async () => {
    const onBlock = vi.fn();
    render(<Harness initial="" onBlock={onBlock} />);
    expect(screen.queryByRole("button", { name: "Edit Python block" })).not.toBeInTheDocument();
    cleanup();
    render(<Harness initial="" onBlock={onBlock} here={{ table: false, formula: false, python: true }} />);
    const python = screen.getByRole("button", { name: "Edit Python block" });
    expect(python).toHaveAttribute("title", "Edit Python block (Alt+Enter)");
    await userEvent.click(python);
    expect(onBlock).toHaveBeenCalledWith("python");
  });

  it("has 44 px targets with accessible names, and Done", async () => {
    const onDone = vi.fn();
    render(<Harness initial="" onDone={onDone} />);
    const bar = screen.getByRole("toolbar", { name: "Markdown" });
    for (const button of bar.querySelectorAll("button")) expect(button.className).toMatch(/\b(min-h-11|h-11)\b/);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledOnce();
  });
});
