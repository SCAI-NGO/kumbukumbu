// SPDX-License-Identifier: AGPL-3.0-or-later
import { menuText } from "../test/menu";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shortcuts } from "../shortcuts/registry";
import { serveEmojis } from "../test/emoji";
import EditorToolbar from "./EditorToolbar";

afterEach(cleanup);

function Harness({
  initial,
  onAttach = null,
  onFocus = () => {},
  here = { table: false, formula: false, python: false },
  onBlock = () => {},
  onTableFromWeb = null,
  dictation = null,
}: {
  initial: string;
  onAttach?: (() => void) | null;
  onFocus?: () => void;
  here?: Record<"table" | "formula" | "python", boolean>;
  onBlock?: (kind: "table" | "formula") => void;
  onTableFromWeb?: (() => void) | null;
  dictation?: { on: boolean; toggle(): void } | null;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const keys = useRef<((e: KeyboardEvent) => void) | null>(null);
  const onKeys = useCallback((h: (e: KeyboardEvent) => void) => void (keys.current = h), []);
  return (
    <>
      <EditorToolbar textarea={ref} onChange={setValue} onAttach={onAttach} focus={{ on: false, toggle: onFocus }} onRead={() => {}} onKeys={onKeys} here={here} onBlock={onBlock} onTableFromWeb={onTableFromWeb} dictation={dictation} />
      <textarea aria-label="Markdown source" ref={ref} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => keys.current?.(e.nativeEvent)} />
    </>
  );
}

function editor(text: string, start: number, end = start, props: Partial<Parameters<typeof Harness>[0]> = {}) {
  render(<Harness initial={text} {...props} />);
  const area = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown source" });
  area.focus();
  area.setSelectionRange(start, end);
  fireEvent.select(area);
  return area;
}

describe("the editor toolbar", () => {
  it("has the groups in the brief's order, Table and Formula last in Insert", () => {
    editor("", 0);
    const bar = screen.getByRole("toolbar", { name: "Formatting" });
    expect(within(bar).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["History", "Heading", "Inline", "Blocks", "Insert", "Cleanup"]);
    const insert = within(within(bar).getByRole("group", { name: "Insert" })).getAllByRole("button");
    expect(insert.map((b) => b.getAttribute("aria-label"))).toEqual(["Code block", "Add properties", "Emoji", "Insert table", "Insert formula"]);
    expect(within(bar).queryByRole("button", { name: /underline/i })).toBeNull();
  });

  it("offers Table from the web in Insert only where the server fetches", async () => {
    const onTableFromWeb = vi.fn();
    editor("", 0, 0, { onTableFromWeb });
    const insert = within(screen.getByRole("group", { name: "Insert" })).getAllByRole("button");
    expect(insert.map((b) => b.getAttribute("aria-label"))).toEqual(["Code block", "Add properties", "Table from the web", "Emoji", "Insert table", "Insert formula"]);
    await userEvent.click(screen.getByRole("button", { name: "Table from the web" }));
    expect(onTableFromWeb).toHaveBeenCalledOnce();
  });

  it("names every button's shortcut in its tooltip", () => {
    editor("", 0, 0, { onAttach: () => {} });
    for (const button of within(screen.getByRole("toolbar")).getAllByRole("button")) {
      if (/^Insert (table|formula)$/.test(button.getAttribute("aria-label") ?? "")) expect(button.title).toBe(button.getAttribute("aria-label"));
      else expect(button.title).toMatch(/\((Ctrl|⌘)[^)]*\)$/);
    }
  });

  it("turns Table and Formula into Edit, highlighted and with Alt+Enter, where the caret is in one, and opens its editor", async () => {
    const onBlock = vi.fn();
    editor("", 0, 0, { here: { table: true, formula: false, python: false }, onBlock });
    const table = screen.getByRole("button", { name: "Edit table" });
    expect(table).toHaveAttribute("aria-pressed", "true");
    expect(table).toHaveAttribute("aria-keyshortcuts", "Alt+Enter");
    expect(table.title).toBe("Edit table (Alt+Enter)");
    expect(screen.getByRole("button", { name: "Insert formula" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(table);
    await userEvent.click(screen.getByRole("button", { name: "Insert formula" }));
    expect(onBlock.mock.calls).toEqual([["table"], ["formula"]]);
  });

  it("offers Edit Python block only where the caret is in one, and opens its editor", async () => {
    const onBlock = vi.fn();
    editor("", 0, 0, { onBlock });
    expect(screen.queryByRole("button", { name: "Edit Python block" })).not.toBeInTheDocument();
    cleanup();
    editor("", 0, 0, { here: { table: false, formula: false, python: true }, onBlock });
    const python = screen.getByRole("button", { name: "Edit Python block" });
    expect(python).toHaveAttribute("aria-pressed", "true");
    expect(python).toHaveAttribute("aria-keyshortcuts", "Alt+Enter");
    await userEvent.click(python);
    expect(onBlock).toHaveBeenCalledWith("python");
  });

  it("has no microphone where voice isn't offered", () => {
    editor("", 0);
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  it("starts and stops dictation from the microphone and by Ctrl+Shift+D, pressed and pulsing while it runs", async () => {
    const toggle = vi.fn();
    const { rerender } = render(<Harness initial="" dictation={{ on: false, toggle }} />);
    const area = screen.getByRole("textbox", { name: "Markdown source" });
    const mic = screen.getByRole("button", { name: "Dictate" });
    expect(mic).toHaveAttribute("aria-pressed", "false");
    expect(mic).toHaveAttribute("aria-keyshortcuts", "Control+Shift+D");
    await userEvent.click(mic);
    expect(toggle).toHaveBeenCalledOnce();
    fireEvent.keyDown(area, { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(2);
    rerender(<Harness initial="" dictation={{ on: true, toggle }} />);
    expect(mic).toHaveAttribute("aria-pressed", "true");
    expect(mic).toHaveClass("animate-pulse", "motion-reduce:animate-none");
    // Ctrl+. stays the emoji picker's, Ctrl+Shift+. Quote's.
    fireEvent.keyDown(area, { key: ">", code: "Period", ctrlKey: true, shiftKey: true });
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  it("lists every button's shortcut in the app's list of shortcuts", () => {
    editor("", 0, 0, { onAttach: () => {}, dictation: { on: false, toggle: () => {} } });
    const listed = new Set(shortcuts.map((s) => s.keys.join("+").replace("Mod", "Control")));
    const headings = [...listed].find((k) => k.includes("0 … 6"));
    for (const button of within(screen.getByRole("toolbar")).getAllByRole("button")) {
      const keys = button.getAttribute("aria-keyshortcuts");
      if (keys?.match(/^Control\+\d$/)) expect(headings).toBe("Control+0 … 6");
      else if (keys) expect(listed, button.getAttribute("aria-label") ?? "").toContain(keys);
    }
  });

  it("shows bold on inside bold text, and takes it off", async () => {
    const area = editor("a **bold** b", 6);
    const bold = screen.getByRole("button", { name: "Bold" });
    expect(bold).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(bold);
    expect(area).toHaveValue("a bold b");
    expect(bold).toHaveAttribute("aria-pressed", "false");
  });

  it("adds properties to a note without them, with an empty tags list, and then gives way", async () => {
    const area = editor("# Plan\n\nText", 13);
    await userEvent.click(screen.getByRole("button", { name: "Add properties" }));
    expect(area).toHaveValue("---\ntags: []\n---\n# Plan\n\nText");
    expect(area.selectionStart).toBe(11);
    expect(screen.queryByRole("button", { name: "Add properties" })).toBeNull();
    // Its shortcut adds nothing to a note that has properties.
    await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");
    expect(area).toHaveValue("---\ntags: []\n---\n# Plan\n\nText");
  });

  it("labels Heading ▾ with the line's level and changes it", async () => {
    const area = editor("## Title", 4);
    const heading = screen.getByRole("button", { name: "Block type: Heading 2" });
    expect(heading).toHaveTextContent("H2");
    await userEvent.click(heading);
    await userEvent.click(screen.getByRole("menuitem", { name: /Heading 4/ }));
    expect(area).toHaveValue("#### Title");
    expect(screen.getByRole("button", { name: "Block type: Heading 4" })).toBeInTheDocument();
  });

  it("shows ¶ on a paragraph", () => {
    editor("text", 2);
    expect(screen.getByRole("button", { name: "Block type: Paragraph" })).toHaveTextContent("¶");
  });

  it("offers question among Obsidian's callout types and writes it as Markdown", async () => {
    const area = editor("", 0);
    await userEvent.click(screen.getByRole("button", { name: "Callout" }));
    const names = screen.getAllByRole("menuitem").map(menuText);
    for (const type of ["Note", "Question", "Tip", "Warning", "Danger", "Quote"]) expect(names.some((n) => n?.startsWith(type))).toBe(true);
    await userEvent.click(screen.getByRole("menuitem", { name: /Question/ }));
    expect(area).toHaveValue("> [!question]\n> ");
  });

  it("formats by its shortcuts while the caret is in the note", () => {
    const area = editor("word", 2);
    fireEvent.keyDown(area, { key: "b", code: "KeyB", ctrlKey: true });
    expect(area).toHaveValue("**word**");
    fireEvent.keyDown(area, { key: "*", code: "Digit8", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("- **word**");
    fireEvent.keyDown(area, { key: "*", code: "Digit8", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(area, { key: "3", code: "Digit3", ctrlKey: true });
    expect(area).toHaveValue("### **word**");
  });

  it("takes a letter by the letter typed and other keys by their place, so its shortcuts hold on every layout", () => {
    const area = editor("word", 2);
    fireEvent.keyDown(area, { key: "X", code: "KeyX", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("~~word~~");
    // Dvorak: Q sits at X's place. A letter's place doesn't count where the key types a Latin letter.
    fireEvent.keyDown(area, { key: "Q", code: "KeyX", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("~~word~~");
    // Russian: by the place, where the key types no Latin letter.
    fireEvent.keyDown(area, { key: "ч", code: "KeyX", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("word");
    // AZERTY: the digits need Shift; Ctrl+Shift on the 8 key types _.
    fireEvent.keyDown(area, { key: "_", code: "Digit8", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("- word");
    // German: Ctrl+Shift+. types :, by its place; AZERTY: . is Shift+; at another place, by its character.
    fireEvent.keyDown(area, { key: ":", code: "Period", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("> - word");
    fireEvent.keyDown(area, { key: ".", code: "Comma", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("- word");
  });

  it("toggles focus mode by its button and its shortcut", async () => {
    const onFocus = vi.fn();
    const area = editor("", 0, 0, { onFocus });
    await userEvent.click(screen.getByRole("button", { name: "Focus mode" }));
    fireEvent.keyDown(area, { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true });
    expect(onFocus).toHaveBeenCalledTimes(2);
  });

  it("offers Attachment only where files may be uploaded", () => {
    editor("", 0);
    expect(screen.queryByRole("button", { name: "Attachment" })).toBeNull();
    cleanup();
    const onAttach = vi.fn();
    editor("", 0, 0, { onAttach });
    fireEvent.click(screen.getByRole("button", { name: "Attachment" }));
    expect(onAttach).toHaveBeenCalled();
  });
});

describe("the editor toolbar where the row is narrow", () => {
  // jsdom has no ResizeObserver: this one reports the row `width` px wide as it starts observing.
  function narrow(width: number) {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: (entries: { contentRect: { width: number } }[]) => void) {}
        observe() {
          this.callback([{ contentRect: { width } }]);
        }
        disconnect() {}
      },
    );
  }
  afterEach(() => vi.unstubAllGlobals());

  it("keeps Table and Formula in Insert while Attachment and Code block go into ⋯ (1400 px with the side panel)", async () => {
    narrow(766);
    editor("", 0, 0, { onAttach: () => {} });
    const insert = within(screen.getByRole("toolbar", { name: "Formatting" })).getByRole("group", { name: "Insert" });
    expect(within(insert).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Insert table", "Insert formula"]);
    await userEvent.click(screen.getByRole("button", { name: "More formatting" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("group").map((g) => g.textContent?.match(/^(Insert|Cleanup)/)?.[0])).toEqual(["Insert", "Cleanup"]);
    expect(within(menu).getByRole("menuitem", { name: /Code block/ })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: /Insert table/ })).toBeNull();
  });

  it("puts all of Insert into one section of ⋯ once Table and Formula fold too", async () => {
    narrow(500);
    editor("", 0, 0, { onAttach: () => {} });
    expect(within(screen.getByRole("toolbar", { name: "Formatting" })).queryByRole("group", { name: "Insert" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More formatting" }));
    const menu = screen.getByRole("menu");
    const insert = within(menu).getAllByRole("group").filter((g) => g.textContent?.startsWith("Insert"));
    expect(insert).toHaveLength(1);
    expect(within(insert[0]).getAllByRole("menuitem").map((i) => i.textContent?.replace(/\(.*$|Ctrl.*$|⌘.*$|Alt.*$/, "").trim())).toEqual([
      "Attachment",
      "Code block",
      "Add properties",
      "Emoji",
      "Insert table",
      "Insert formula",
    ]);
  });
});

describe("the emoji picker in Write mode", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["by its place", { key: ".", code: "Period" }],
    ["by its character, on a layout with the full stop elsewhere", { key: ".", code: "KeyQ" }],
  ])("opens on Mod+. %s and types the emoji chosen at the caret, as one undo step", async (_, keys) => {
    serveEmojis();
    const area = editor("Hello world", 5, 5);
    fireEvent.keyDown(area, { ...keys, ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Insert an emoji" });
    await userEvent.click(await within(dialog).findByRole("gridcell", { name: "Grinning face" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(area).toHaveValue("Hello😀 world");
    expect(area.selectionStart).toBe(7);
    expect(area).toHaveFocus();
  });

  it("leaves Mod+Shift+. to Quote", () => {
    const area = editor("word", 2);
    fireEvent.keyDown(area, { key: ">", code: "Period", ctrlKey: true, shiftKey: true });
    expect(area).toHaveValue("> word");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens from Insert's Emoji, and Escape gives the text back unchanged", async () => {
    serveEmojis();
    const area = editor("Hi", 2);
    await userEvent.click(screen.getByRole("button", { name: "Emoji" }));
    await screen.findByRole("dialog", { name: "Insert an emoji" });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(area).toHaveValue("Hi");
  });
});
