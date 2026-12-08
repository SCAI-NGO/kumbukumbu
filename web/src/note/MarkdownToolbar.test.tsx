// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { source, SourceField, type TestSource } from "../test/source";
import MarkdownToolbar from "./MarkdownToolbar";
import type { SourceArea } from "./sourceArea";

afterEach(cleanup);

function Harness({
  initial,
  onDone = () => {},
  onBlock = () => {},
  here = { table: false, formula: false },
  tools = true,
  dictation = null,
  spelling = false,
}: {
  initial: string;
  /** Spell checking on the bar, as the editor's `useSpelling` gives it. */
  spelling?: boolean;
  dictation?: { on: boolean; toggle(): void } | null;
  tools?: boolean;
  onDone?: () => void;
  onBlock?: (kind: "table" | "formula") => void;
  here?: { table: boolean; formula: boolean; python?: boolean };
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<SourceArea>(null);
  const [checking, setChecking] = useState(false);
  const spell = spelling ? { on: checking, toggle: () => setChecking(!checking), languages: ["en"], set: false, onLanguages: () => {} } : undefined;
  return (
    <>
      <SourceField area={ref} value={value} onChange={setValue} />
      <MarkdownToolbar textarea={ref} onDone={onDone} onTemplates={() => {}} templatesOpen={false} here={{ python: false, ...here }} onBlock={onBlock} tools={tools} dictation={dictation} spelling={spell} />
    </>
  );
}

/** Renders the editor with `text`, focuses it and selects `start`–`end`. */
function editor(text: string, start: number, end = start) {
  render(<Harness initial={text} />);
  const area = source();
  area.focus();
  area.setSelectionRange(start, end);
  return area;
}

/** The names of a toolbar's buttons, in order. */
const names = (toolbar: string) =>
  [...screen.getByRole("toolbar", { name: toolbar }).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);

const selection = (area: TestSource) => area.value.slice(area.selectionStart, area.selectionEnd);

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

  it("has Undo, Redo, the three groups, Dictate, Spell check and Done in one row", () => {
    render(<Harness initial="" dictation={{ on: false, toggle: () => {} }} spelling />);
    expect(names("Markdown")).toEqual(["Undo", "Redo", "Format", "Blocks", "Insert", "Dictate", "Spell check", "Done"]);
  });

  it("opens a group's row above the bar until the group is tapped again, or another one is", async () => {
    editor("x", 0);
    const format = screen.getByRole("button", { name: "Format" });
    expect(format).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(format);
    expect(format).toHaveAttribute("aria-expanded", "true");
    expect(names("Format")).toEqual(["Heading 1", "Heading 2", "Heading 3", "Bold", "Italic", "Strikethrough", "Highlight", "Inline code", "Link"]);
    // A tool leaves the row open: several formats in a row, one tap each.
    await userEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(screen.getByRole("toolbar", { name: "Format" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Blocks" }));
    expect(screen.queryByRole("toolbar", { name: "Format" })).toBeNull();
    expect(names("Blocks")).toEqual(["Bullet list", "Numbered list", "Checklist", "Quote", "Callout"]);
    await userEvent.click(screen.getByRole("button", { name: "Blocks" }));
    expect(screen.queryByRole("toolbar", { name: "Blocks" })).toBeNull();
  });

  it("marks a closed group whose format is on at the caret", async () => {
    const area = editor("see **plan** now\n- item", 7);
    expect(screen.getByTestId("on-format")).toBeInTheDocument();
    expect(screen.queryByTestId("on-blocks")).toBeNull();
    area.setSelectionRange(20, 20);
    expect(await screen.findByTestId("on-blocks")).toBeInTheDocument();
  });

  it.each([
    ["Link", "see plan now", 4, 8, "see [[plan]] now"],
    ["Bold", "see plan now", 4, 8, "see **plan** now"],
    ["Inline code", "see plan now", 4, 8, "see `plan` now"],
  ])("%s wraps the selection and keeps it selected", async (name, text, start, end, expected) => {
    const area = editor(text, start, end);
    await userEvent.click(screen.getByRole("button", { name: "Format" }));
    await userEvent.click(screen.getByRole("button", { name }));
    expect(area.value).toBe(expected);
    expect(selection(area)).toBe("plan");
    expect(area.el).toHaveFocus();
  });

  it("sets a heading on the caret's line, and takes it off again", async () => {
    const area = editor("first\nsecond line", 9);
    await userEvent.click(screen.getByRole("button", { name: "Format" }));
    await userEvent.click(screen.getByRole("button", { name: "Heading 2" }));
    expect(area.value).toBe("first\n## second line");
    expect(screen.getByRole("button", { name: "Heading 2" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Heading 2" }));
    expect(area.value).toBe("first\nsecond line");
  });

  it.each([
    ["Checklist", "- [ ] "],
    ["Bullet list", "- "],
    ["Quote", "> "],
  ])("%s prefixes the caret's line and moves the caret along", async (name, prefix) => {
    const area = editor("first\nsecond line\nthird", 9);
    await userEvent.click(screen.getByRole("button", { name: "Blocks" }));
    await userEvent.click(screen.getByRole("button", { name }));
    expect(area.value).toBe(`first\n${prefix}second line\nthird`);
    expect(area.selectionStart).toBe(9 + prefix.length);
    expect(area.el).toHaveFocus();
  });

  it("keeps the focus in the source: its buttons cancel pointerdown and mousedown", async () => {
    editor("x", 0);
    const check = (name: string) => {
      const button = screen.getByRole("button", { name });
      for (const make of [createEvent.pointerDown, createEvent.mouseDown]) {
        const event = make(button);
        fireEvent(button, event);
        expect(event.defaultPrevented).toBe(true);
      }
    };
    for (const name of ["Undo", "Redo", "Format", "Blocks", "Insert", "Done"]) check(name);
    await userEvent.click(screen.getByRole("button", { name: "Format" }));
    for (const name of ["Heading 1", "Bold", "Link"]) check(name);
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    for (const name of ["Code block", "Emoji", "Insert table", "Insert formula", "Insert template", "Clear formatting"]) check(name);
  });

  it("undoes and redoes with one tap each", async () => {
    const area = editor("plan", 0, 4);
    await userEvent.click(screen.getByRole("button", { name: "Format" }));
    await userEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(area.value).toBe("**plan**");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(area.value).toBe("plan");
    await userEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(area.value).toBe("**plan**");
  });

  it("offers in Insert: a table, a formula, Insert template and Clear formatting, where the caret is in no block", async () => {
    const onBlock = vi.fn();
    render(<Harness initial="" onBlock={onBlock} />);
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    expect(names("Insert")).toEqual(["Code block", "Add properties", "Emoji", "Insert table", "Insert formula", "Insert template", "Clear formatting"]);
    for (const name of ["Insert table", "Insert formula"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("aria-pressed", "false");
      expect(button).toHaveAttribute("title", name);
      expect(button.className).not.toContain("bg-accent/15");
    }
    await userEvent.click(screen.getByRole("button", { name: "Insert formula" }));
    expect(onBlock).toHaveBeenCalledWith("formula");
  });

  it("keeps Insert template and Done on a desktop, where the editor toolbar has the rest", () => {
    render(<Harness initial="" tools={false} />);
    expect(names("Markdown")).toEqual(["Insert template", "Done"]);
    expect(screen.getByRole("button", { name: "Done" })).toHaveTextContent("Done");
  });

  it("offers to edit the block the caret is in, highlighted, its title naming Alt+Enter", async () => {
    const onBlock = vi.fn();
    render(<Harness initial="" onBlock={onBlock} here={{ table: true, formula: false }} />);
    expect(screen.getByTestId("on-insert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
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
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    expect(screen.getByRole("button", { name: "Edit formula" })).toHaveAttribute("title", "Edit formula (⌥+Enter)");
    vi.unstubAllGlobals();
  });

  it("offers Edit Python block only where the caret is in one, and opens its editor", async () => {
    const onBlock = vi.fn();
    render(<Harness initial="" onBlock={onBlock} />);
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    expect(screen.queryByRole("button", { name: "Edit Python block" })).not.toBeInTheDocument();
    cleanup();
    render(<Harness initial="" onBlock={onBlock} here={{ table: false, formula: false, python: true }} />);
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    const python = screen.getByRole("button", { name: "Edit Python block" });
    expect(python).toHaveAttribute("title", "Edit Python block (Alt+Enter)");
    await userEvent.click(python);
    expect(onBlock).toHaveBeenCalledWith("python");
  });

  it("turns spell checking on from its menu, and then names the languages detected there", async () => {
    render(<Harness initial="" spelling />);
    const button = screen.getByRole("button", { name: "Spell check" });
    await userEvent.click(button);
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Spell check" }));
    const on = screen.getByRole("button", { name: "Spell check: Detected: English" });
    expect(on.className).toContain("bg-accent/15");
    await userEvent.click(on);
    expect(screen.getByRole("menuitemcheckbox", { name: "Spell check" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Detected: English")).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: "Detect among my languages" })).toBeInTheDocument();
  });

  it("has 44 px targets with accessible names, and Done as ✓", async () => {
    const onDone = vi.fn();
    render(<Harness initial="" onDone={onDone} />);
    const bar = screen.getByRole("toolbar", { name: "Markdown" });
    for (const button of bar.querySelectorAll("button")) expect(button.className).toMatch(/\b(min-h-11|h-11)\b/);
    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toHaveTextContent("");
    await userEvent.click(done);
    expect(onDone).toHaveBeenCalledOnce();
  });
});
