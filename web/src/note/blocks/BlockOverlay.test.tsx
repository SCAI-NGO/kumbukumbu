// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blockAt } from "./blockAt";
import { kindOf, useBlockEditor } from "./BlockOverlay";

// The formula editor's field, which jsdom can't lay out.
vi.mock("mathlive", () => import("./mathliveFake"));
// The python editor's chunk, gone after an update: its import fails.
vi.mock("../../python/PythonEditor", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

afterEach(() => {
  cleanup();
  delete (document as { execCommand?: unknown }).execCommand;
});

/** jsdom has no execCommand: a stand-in that, as a browser without `insertText`, leaves `apply` to `setRangeText`. */
function stubExecCommand() {
  const exec = vi.fn(() => false);
  Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
  return exec;
}

/** A textarea and a button that opens the block at its caret, as the editor's toolbar does. */
function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editor = useBlockEditor(textarea, setValue);
  const open = () => {
    const area = textarea.current!;
    const block = blockAt(area.value, area.selectionStart, area.selectionEnd)!;
    editor.edit(kindOf(block), block);
  };
  return (
    <>
      <textarea aria-label="Markdown source" ref={textarea} value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={open}>
        Edit
      </button>
      {editor.overlay}
    </>
  );
}

/** Opens the block at `caret` of `text` and returns the source textarea and, for a formula, its LaTeX text. */
async function open(text: string, caret: number) {
  render(
    <MemoryRouter>
      <Harness initial={text} />
    </MemoryRouter>,
  );
  const area = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown source" });
  area.focus();
  area.setSelectionRange(caret, caret);
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  return { area, block: screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "LaTeX" })! };
}

const table = "Before\n\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n\nAfter";
// A display, which opens in the overlay (an inline formula opens a popover of its own).
const formula = (latex: string) => `see\n\n$$${latex}$$\n\nhere`;

describe("the block overlay", () => {
  it("opens a robust window named for the block, the block's text in its editor without the prefix", async () => {
    await open(table, 12);
    const dialog = screen.getByRole("dialog", { name: "Table" });
    expect(dialog).toHaveAttribute("data-frame", "robust");
    expect(screen.getByRole("textbox", { name: "A1" })).toHaveValue("a");
    expect(screen.getByRole("textbox", { name: "B2" })).toHaveValue("2");
    expect(screen.getByRole("textbox", { name: "A1" })).toHaveFocus();
  });

  it("says in the window that an editor didn't load, and Cancel still closes it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const text = "```python\nx = 1\n```";
    const { area } = await open(text, 12);
    const dialog = screen.getByRole("dialog", { name: "Python" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("This didn't load. Kumbu² may have been updated meanwhile. Reloading usually helps.");
    expect(within(dialog).getByRole("button", { name: "Reload" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(area).toHaveValue(text);
    vi.mocked(console.error).mockRestore();
  });

  it("names a formula's window Formula", async () => {
    await open(formula("x^2"), 7);
    expect(screen.getByRole("dialog", { name: "Formula" })).toBeInTheDocument();
  });

  it.each(["Cancel", "Escape", "Close"])("%s without a change closes at once, the caret where it was", async (how) => {
    const { area } = await open(table, 12);
    if (how === "Escape") await userEvent.keyboard("{Escape}");
    else await userEvent.click(screen.getByRole("button", { name: how }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(area).toHaveValue(table);
    expect(area).toHaveFocus();
    expect([area.selectionStart, area.selectionEnd]).toEqual([12, 12]);
  });

  it("with a change asks once: Keep editing stays with the text, Discard closes without a write", async () => {
    const { area } = await open(table, 12);
    await userEvent.type(screen.getByRole("textbox", { name: "B2" }), "x");
    await userEvent.keyboard("{Escape}");
    const question = screen.getByRole("alertdialog", { name: "Discard your changes to this table?" });
    await userEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(question).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "B2" })).toHaveValue("2x");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(area).toHaveValue(table);
    expect([area.selectionStart, area.selectionEnd]).toEqual([12, 12]);
  });

  it("asks of a formula about the formula", async () => {
    const { block } = await open(formula("x^2"), 7);
    await userEvent.type(block, "+1");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog", { name: "Discard your changes to this formula?" })).toBeInTheDocument();
  });

  it("a change undone is no change", async () => {
    const { block } = await open(formula("x^2"), 7);
    await userEvent.type(block, "+{Backspace}");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Done writes the text once, as typing, with the prefix on every line, the caret at the block's end", async () => {
    const exec = stubExecCommand();
    const { area } = await open(table, 12);
    await userEvent.click(screen.getByRole("button", { name: "Delete column B" }));
    await userEvent.type(screen.getByRole("textbox", { name: "A2" }), "3");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    const written = "Before\n\n> | a |\n> | --- |\n> | 13 |\n\nAfter";
    expect(area).toHaveValue(written);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledWith("insertText", false, "| a |\n> | --- |\n> | 13 |");
    expect(area).toHaveFocus();
    const end = written.indexOf("\n\nAfter");
    expect([area.selectionStart, area.selectionEnd]).toEqual([end, end]);
  });

  it("Ctrl+Enter is Done", async () => {
    const { area, block } = await open(formula("x^2"), 7);
    await userEvent.type(block, "+1");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(area).toHaveValue(formula("x^2+1"));
  });

  it("Done without a change writes nothing and leaves the caret at the block's end", async () => {
    const exec = stubExecCommand();
    const { area } = await open(formula("x^2"), 7);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(exec).not.toHaveBeenCalled();
    expect(area).toHaveValue(formula("x^2"));
    expect([area.selectionStart, area.selectionEnd]).toEqual([10, 10]);
  });

  it("doesn't write over text that changed in the block meanwhile", async () => {
    const { area, block } = await open(formula("x^2"), 7);
    await userEvent.type(block, "+1");
    area.value = formula("y^2");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("alert")).toHaveTextContent("changed");
    expect(area).toHaveValue(formula("y^2"));
  });
});
