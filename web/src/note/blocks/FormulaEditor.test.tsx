// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { undoDepth } from "@codemirror/commands";
import { source, SourceField } from "../../test/source";
import type { SourceArea } from "../sourceArea";
import { blockAt } from "./blockAt";
import { useBlockEditor } from "./BlockOverlay";
import { newFormula } from "./formulaValue";
import { MathfieldElement } from "./mathliveFake";

vi.mock("mathlive", () => import("./mathliveFake"));
const caret = vi.hoisted(() => ({ left: 120, top: 200, bottom: 220 }));
vi.mock("../caretOf", async (original) => ({ ...(await original<typeof import("../caretOf")>()), caretOf: () => caret }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A window of at least `sm` (the popover at the caret), or a phone's (a sheet). */
function viewport(wide: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: wide && query.includes("min-width"), addEventListener() {}, removeEventListener() {} }));
}

/** The source and the toolbar's two ways in: Edit opens the formula at the caret, Insert a new one at the selection. */
function Harness({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const textarea = useRef<SourceArea>(null);
  const editor = useBlockEditor(textarea);
  const area = () => textarea.current!;
  return (
    <>
      <SourceField area={textarea} value={value} onChange={setValue} />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.edit("formula", blockAt(area().value, area().selectionStart, area().selectionEnd)!)}>
        Edit
      </button>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.edit("formula", newFormula(area().value, area().selectionStart, area().selectionEnd))}>
        Insert
      </button>
      {editor.overlay}
    </>
  );
}

/** Opens the editor (`how`) with the selection `from`–`to` of `text`, and waits for its field. */
async function open(text: string, from: number, to = from, how: "Edit" | "Insert" = "Edit") {
  render(
    <MemoryRouter>
      <Harness initial={text} />
    </MemoryRouter>,
  );
  const area = source();
  area.focus();
  area.setSelectionRange(from, to);
  await userEvent.click(screen.getByRole("button", { name: how }));
  const dialog = screen.getByRole("dialog", { name: "Formula" });
  const field = await waitFor(() => {
    const f = dialog.querySelector("math-field");
    if (!(f instanceof MathfieldElement)) throw new Error("No field yet");
    return f;
  });
  return { area, dialog, field };
}

const latexOf = (dialog: HTMLElement) => within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: "LaTeX" });

const display = "Before\n\n$$\n\\frac12\n$$\n\nAfter";
const inDisplay = display.indexOf("frac");

describe("the formula editor of a display", () => {
  it("opens in the overlay, the field and the text loaded from the LaTeX verbatim, the field focused", async () => {
    const { dialog, field } = await open(display, inDisplay);
    expect(dialog).toHaveAttribute("data-frame", "robust");
    expect(latexOf(dialog)).toHaveValue("\\frac12");
    expect(field.getValue()).toBe("\\frac{1}{2}");
    expect(field).toHaveFocus();
  });

  it("loads MathLive with our own fonts, an absolute URL, without sounds or links followed, and leaves Escape to Cancel", async () => {
    const opens = vi.fn();
    vi.stubGlobal("open", opens);
    const { field } = await open(display, inDisplay);
    expect(MathfieldElement.fontsDirectory).toBe(new URL(__MATHLIVE_FONTS__, window.location.origin).href);
    expect(MathfieldElement.fontsDirectory).toMatch(/\/assets\/mathlive-/);
    expect(MathfieldElement.soundsDirectory).toBeNull();
    MathfieldElement.openUrl("https://example.com/");
    expect(opens).not.toHaveBeenCalled();
    expect(field.keybindings.map((k) => k.key)).toEqual(["alt+[Equal]"]);
  });

  it("opened and done without input writes nothing, though the field reads the LaTeX otherwise", async () => {
    const { area } = await open(display, inDisplay);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(undoDepth(area.view.state)).toBe(0);
    expect(area.value).toBe(display);
  });

  it("the user's input in the field writes the field's LaTeX into the text, and Done writes it", async () => {
    const { area, dialog, field } = await open(display, inDisplay);
    field.type("\\frac12+x");
    expect(latexOf(dialog)).toHaveValue("\\frac{1}{2}+x");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(area.value).toBe("Before\n\n$$\n\\frac{1}{2}+x\n$$\n\nAfter");
  });

  it("typing in the text sets the field, and Done writes the text as typed", async () => {
    const { area, dialog, field } = await open(display, inDisplay);
    const setValue = vi.spyOn(field, "setValue");
    await userEvent.type(latexOf(dialog), " + \\frac34");
    expect(setValue).toHaveBeenLastCalledWith("\\frac12 + \\frac34", { silenceNotifications: true });
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(area.value).toBe("Before\n\n$$\n\\frac12 + \\frac34\n$$\n\nAfter");
  });

  it("a change asks before Escape throws it away", async () => {
    const { field } = await open(display, inDisplay);
    field.type("y");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard your changes to this formula?" })).toBeInTheDocument();
  });
});

const sentence = "Area $\\pi r^2$ here";
const inSentence = sentence.indexOf("pi");

describe("the formula editor of an inline formula", () => {
  it("opens in a popover below the caret's line, the text behind the LaTeX toggle", async () => {
    viewport(true);
    const { dialog, field } = await open(sentence, inSentence);
    expect(dialog).not.toHaveAttribute("data-frame");
    expect(dialog.style.top).toBe(`${caret.bottom + 4}px`);
    expect(field).toHaveFocus();
    expect(within(dialog).queryByRole("textbox", { name: "LaTeX" })).not.toBeInTheDocument();
    const toggle = within(dialog).getByRole("button", { name: "LaTeX" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(latexOf(dialog)).toHaveValue("\\pi r^2");
  });

  it("opens above the caret's line where there is no room below", async () => {
    viewport(true);
    caret.top = window.innerHeight - 20;
    caret.bottom = window.innerHeight;
    try {
      const { dialog } = await open(sentence, inSentence);
      expect(dialog.style.top).toBe("");
      expect(dialog.style.bottom).toBe(`${20 + 4}px`);
    } finally {
      caret.top = 200;
      caret.bottom = 220;
    }
  });

  it("is a sheet at the bottom on a phone", async () => {
    viewport(false);
    const { dialog } = await open(sentence, inSentence);
    expect(dialog).toHaveAttribute("data-sheet");
    expect(dialog.style.top).toBe("");
  });

  it("Enter in the field is Done: the LaTeX written, the dollars kept, the caret after it", async () => {
    const { area, field } = await open(sentence, inSentence);
    field.type("\\pi r^3");
    let taken = true;
    act(() => void (taken = field.enter()));
    expect(taken).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(area.value).toBe("Area $\\pi r^3$ here");
    expect(area.el).toHaveFocus();
    expect([area.selectionStart, area.selectionEnd]).toEqual([13, 13]);
  });

  it("Enter in the text line is Done too, Shift+Enter a new line", async () => {
    const { area, dialog } = await open(sentence, inSentence);
    await userEvent.click(within(dialog).getByRole("button", { name: "LaTeX" }));
    await userEvent.type(latexOf(dialog), "{Shift>}{Enter}{/Shift}+1{Enter}");
    expect(area.value).toBe("Area $\\pi r^2\n+1$ here");
  });

  it("a click beside it cancels, the note as it was", async () => {
    const { area } = await open(sentence, inSentence);
    await userEvent.click(document.querySelector("[data-popover-backdrop]")!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(area.value).toBe(sentence);
  });

  it("once typed into, a click beside it keeps it open (ADR 0143)", async () => {
    const { dialog } = await open(sentence, inSentence);
    await userEvent.click(within(dialog).getByRole("button", { name: "LaTeX" }));
    await userEvent.type(latexOf(dialog), "+1");
    await userEvent.click(document.querySelector("[data-popover-backdrop]")!);
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute("data-nudge");
  });

  it("Escape cancels without asking, the note as it was", async () => {
    const { area, field } = await open(sentence, inSentence);
    field.type("x");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(area.value).toBe(sentence);
    expect([area.selectionStart, area.selectionEnd]).toEqual([inSentence, inSentence]);
  });

  it("Done without input writes nothing", async () => {
    const { area, dialog } = await open("Half $\\frac12$.", 7);
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(undoDepth(area.view.state)).toBe(0);
    expect(area.value).toBe("Half $\\frac12$.");
  });
});

describe("a new formula", () => {
  it("within text opens the popover, and Done writes it between dollars", async () => {
    const { area, field } = await open("Area  here", 5, 5, "Insert");
    field.type("x^2");
    act(() => field.enter());
    expect(area.value).toBe("Area $x^2$ here");
  });

  it("takes the selection as its LaTeX, written as it is on Done", async () => {
    const { area, dialog, field } = await open("Area x^2 here", 5, 8, "Insert");
    expect(field.getValue()).toBe("x^2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(area.value).toBe("Area $x^2$ here");
  });

  it("on an empty line opens the overlay, and Done writes a display", async () => {
    const { area, dialog, field } = await open("Text\n\nMore", 5, 5, "Insert");
    expect(dialog).toHaveAttribute("data-frame", "robust");
    field.type("a^2+b^2");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(area.value).toBe("Text\n$$\na^2+b^2\n$$\nMore");
  });

  it.each([
    ["inline", "Area  here", 5],
    ["display", "Text\n\nMore", 5],
  ])("empty, as an %s formula, inserts nothing on Done", async (_, text, at) => {
    const { area } = await open(text, at, at, "Insert");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(undoDepth(area.view.state)).toBe(0);
    expect(area.value).toBe(text);
  });
});

describe("without MathLive", () => {
  it("edits the LaTeX as text, and says why", async () => {
    vi.doMock("mathlive", () => Promise.reject(new Error("offline")));
    vi.resetModules();
    const { useBlockEditor: freshEditor } = await import("./BlockOverlay");
    function Offline() {
      const [value, setValue] = useState(sentence);
      const textarea = useRef<SourceArea>(null);
      const editor = freshEditor(textarea);
      return (
        <>
          <SourceField area={textarea} value={value} onChange={setValue} />
          <button type="button" onClick={() => editor.edit("formula", blockAt(value, inSentence)!)}>
            Edit
          </button>
          {editor.overlay}
        </>
      );
    }
    render(
      <MemoryRouter>
        <Offline />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Formula" });
    expect(await within(dialog).findByText(/couldn't load/)).toBeInTheDocument();
    expect(latexOf(dialog)).toHaveValue("\\pi r^2");
    vi.doUnmock("mathlive");
  });

  it("a field that loads but won't start leaves the text too, and says why", async () => {
    vi.doMock("mathlive", async () => {
      const { MathfieldElement: Fake } = await import("./mathliveFake");
      // As MathLive 0.111 did to us, with keybindings set before the field was in the document.
      class Broken extends Fake {
        override get keybindings(): InstanceType<typeof Fake>["keybindings"] {
          throw new Error("Mathfield not mounted");
        }
        override set keybindings(_: InstanceType<typeof Fake>["keybindings"]) {
          throw new Error("Mathfield not mounted");
        }
      }
      if (!customElements.get("math-field-broken")) customElements.define("math-field-broken", Broken);
      return { MathfieldElement: Broken };
    });
    vi.resetModules();
    const { useBlockEditor: freshEditor } = await import("./BlockOverlay");
    function Broken() {
      const [value, setValue] = useState(sentence);
      const textarea = useRef<SourceArea>(null);
      const editor = freshEditor(textarea);
      return (
        <>
          <SourceField area={textarea} value={value} onChange={setValue} />
          <button type="button" onClick={() => editor.edit("formula", blockAt(value, inSentence)!)}>
            Edit
          </button>
          {editor.overlay}
        </>
      );
    }
    render(
      <MemoryRouter>
        <Broken />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Formula" });
    expect(await within(dialog).findByText(/couldn't load/)).toBeInTheDocument();
    expect(latexOf(dialog)).toHaveValue("\\pi r^2");
    expect(dialog.querySelector("math-field-broken")).toBeNull();
    vi.doUnmock("mathlive");
  });
});
